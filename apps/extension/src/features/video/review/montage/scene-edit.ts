import type {
  QuickEditAdvancedContent,
  QuickEditAudioClip,
  QuickEditAudioState,
  QuickEditOriginalAudioMute,
} from '../advanced/types';
import {
  parseSpeechEnhancements,
  speechLevelsInRange,
  withSpeechEnhancement,
} from '../speech-enhancement';
import type { ReviewDocument } from '../types';
import { movedRectangle } from '../annotation-effects/shape';
import { removeReviewGraphics } from '../annotation-effects/types';
import { anchorReviewVisualSource, phaseAt, phaseEnd } from '../visual-anchor';
import { SpeedRamp } from '../speed-ramp';
import { indexSequenceOwners, sequenceBindingsFit } from './anchors';
import { copyOwners } from './occurrences';
import { parkRemovedTargets, type VisualItem, type VisualKind } from './links';
import { retainValidJoins } from './appearance';
import { sequenceSpeechClocks, soundAdvance } from './audio';
import { divideClip, splitAt } from './clips';
import { clipEnd, endsAt, sequenceDuration } from './clock';
import { mapVisuals } from './materials';
import type {
  ReviewSequence,
  SequenceRange,
  SequenceIds,
  SequenceTrack,
  SequenceClip,
  SequenceSound,
  SequencePositionKey,
} from './model';
import type { SceneOperation } from './structure';
import { emptyStructure } from './structure';

type Window = SequenceRange & { shift: number; copy: boolean };
const epsilon = 1e-6;
/** Reuse the same source windows for pictures, keys, sounds, text and navigation. */
function windows({ start: a, end: b, mode, at }: SceneOperation, duration: number) {
  if (!(a >= 0 && b > a && b <= duration + epsilon && at >= 0 && at <= duration + epsilon))
    throw new RangeError('invalid-range');
  const length = b - a;
  const output: Window[] = [];
  function add(start: number, end: number, shift = 0, copy = false) {
    if (end > start) output.push({ start, end, shift, copy });
  }
  if (mode === 'duplicate') {
    add(0, b);
    add(a, b, length, true);
    add(b, Infinity, length);
  } else if (mode === 'delete') {
    add(0, a);
    add(b, Infinity, -length);
  } else if (at < a) {
    add(0, at);
    add(a, b, at - a);
    add(at, a, length);
    add(b, Infinity);
  } else if (at > b) {
    add(0, a);
    add(b, at, -length);
    add(a, b, at - b);
    add(at, Infinity);
  } else throw new RangeError('invalid-range');
  return output;
}
function contains(w: Window, t: number) {
  return t >= w.start && t < w.end;
}
function slice(r: SequenceRange, w: Window) {
  const start = Math.max(r.start, w.start),
    end = Math.min(r.end, w.end);
  return end - start > epsilon
    ? { start: start + w.shift, end: end + w.shift, head: start - r.start, tail: r.end - end }
    : undefined;
}
function ranges<T extends SequenceRange & { id?: string; phaseIn?: number; phaseOut?: number }>(
  items: readonly T[],
  ws: Window[],
  ids: SequenceIds,
  phase = false
): T[] {
  let previousEnd = 0;
  const seen = new Set<string>();
  return ws.flatMap((w) =>
    items.flatMap((item) => {
      const part = slice(item, w);
      if (!part) return [];
      const value = { ...item, start: part.start, end: part.end };
      if (Math.abs(value.start - previousEnd) < 1e-9) value.start = previousEnd;
      previousEnd = value.end;
      if (item.id) {
        if (w.copy || seen.has(item.id)) value.id = ids();
        if (!w.copy) seen.add(item.id);
      }
      if (phase && part.head) value.phaseIn = (item.phaseIn ?? 0) + part.head;
      if (phase && part.tail) value.phaseOut = (item.phaseOut ?? 0) + part.tail;
      return [value];
    })
  );
}
function keyframes<
  T extends { id: string; time: number; transition: SequencePositionKey['transition'] },
>(
  initial: Omit<T, 'id' | 'time' | 'transition'>,
  points: readonly T[],
  ws: Window[],
  ids: SequenceIds
) {
  if (!points.length) return { initial, points };
  function state(time: number) {
    const last = points.filter((p) => p.time <= time).at(-1);
    if (!last) return initial;
    const { id: _id, time: _at, transition: _transition, ...value } = last;
    Reflect.deleteProperty(value, 'backgroundTransition');
    return value;
  }
  const keys = ws.flatMap((w, i) => {
    const visible = points
      .filter((p) => contains(w, p.time))
      .map((p) => ({ ...p, id: w.copy ? ids() : p.id, time: p.time + w.shift }));
    if (i && visible[0]?.time !== w.start + w.shift)
      visible.unshift({
        ...state(w.start),
        id: ids(),
        time: w.start + w.shift,
        transition: { type: 'none', duration: 0 },
      } as T);
    return visible;
  });
  return { initial: ws[0]!.start ? state(ws[0]!.start) : initial, points: keys };
}
type SceneAudioParts<T> = { parts: T[]; split: boolean };

function retimeAudio(
  items: QuickEditAudioClip[],
  ws: Window[],
  ids: SequenceIds,
  destinations?: Map<string, SceneAudioParts<QuickEditAudioClip>>
) {
  const seen = new Set<string>();
  function collect(id: string, clip: QuickEditAudioClip, split = false) {
    if (destinations) {
      const group = destinations.get(id);
      if (group) group.parts.push(clip);
      else destinations.set(id, { parts: [clip], split });
    }
    return [clip];
  }
  return ws.flatMap((w) =>
    items.flatMap((item) => {
      const start = item.timelineStart,
        rate = item.tempo ?? 1;
      const part = slice({ start, end: start + item.duration / rate }, w);
      if (!part) return [];
      if (!w.copy && !part.head && !part.tail && !w.shift) return collect(item.id, item);
      const value = {
        ...item,
        id: w.copy || seen.has(item.id) ? ids() : item.id,
        timelineStart: part.start,
        sourceOffset: item.sourceOffset + part.head * rate,
        duration: (part.end - part.start) * rate,
      };
      if (!w.copy) seen.add(item.id);
      if (item.sourceAnchor || item.freezePlacement) {
        delete value.sourceAnchor;
        delete value.freezePlacement;
        value.binding = 'timeline';
        value.timeDomain = 'result';
      }
      value.fadeIn = part.head ? 0 : Math.min(value.fadeIn, value.duration / rate);
      value.fadeOut = Math.min(value.fadeOut, value.duration / rate);
      if (part.tail) value.fadeOut = 0;
      return collect(item.id, value, !!(part.head || part.tail));
    })
  );
}

function audioAdvance(sound: SequenceSound) {
  return soundAdvance(sound, sound.audioAdvance ?? 0);
}

function speechFileRange(
  part: SequenceSound | QuickEditAudioClip,
  durations: ReadonlyMap<string, number>
) {
  if ('sourceOffset' in part)
    return { start: part.sourceOffset, end: part.sourceOffset + part.duration };
  const limit = Math.min(part.audioEnd ?? part.sourceEnd, part.sourceEnd + audioAdvance(part));
  return {
    start: Math.max(0, part.sourceStart + (part.audioAdvance ?? 0) - part.offset),
    end: Math.min(durations.get(part.sourceId)!, limit - part.offset),
  };
}

/** A partial copy needs only the phrases heard on the new occurrence, once across split clips. */
function sceneCopySource(
  content: QuickEditAdvancedContent,
  sequence: ReviewSequence,
  copies: ReadonlyMap<string, string>
) {
  const speech = content.audio.speechEnhancement;
  if (!speech?.some((edit) => edit.kind === 'occurrence' && copies.has(edit.id))) return content;
  const clocks = sequenceSpeechClocks(sequence);
  const edits = speech.flatMap((edit) => {
    const id = edit.kind === 'occurrence' && copies.get(edit.id);
    if (!id) return [];
    const spans = clocks.get(id)?.segments;
    if (!spans) return [];
    spans.sort((a, b) => a.sourceStart - b.sourceStart);
    let index = 0;
    const phrases = edit.phrases.filter(({ start, end }) => {
      while (index < spans.length && spans[index]!.sourceEnd <= start) index++;
      return index < spans.length && spans[index]!.sourceStart < end;
    });
    return phrases.length ? [{ ...edit, phrases }] : [];
  });
  return { ...content, audio: withSpeechEnhancement(content.audio, edits) };
}

function sceneSpeech(
  audio: QuickEditAudioState,
  sequence: ReviewSequence,
  takes: ReadonlyMap<string, SceneAudioParts<SequenceSound>>,
  voices: ReadonlyMap<string, SceneAudioParts<QuickEditAudioClip>>
) {
  if (!audio.speechEnhancement) return audio;
  const attached = new Set<string>();
  for (const track of sequence.tracks)
    for (const clip of track.clips) if (!clip.audio?.detached) attached.add(clip.occurrenceId);
  const durations = new Map(sequence.sources.map((source) => [source.id, source.duration]));
  const edits = audio.speechEnhancement.flatMap((edit) => {
    if (edit.kind === 'original') return [edit];
    if (edit.kind === 'occurrence') return attached.has(edit.id) ? [edit] : [];
    const group = edit.kind === 'sound' ? takes.get(edit.id) : voices.get(edit.id);
    if (!group) return [];
    return group.parts.flatMap((part) => {
      // An intact original can reveal phrases behind a temporary trim when its edge is extended.
      if (!group.split && part.id === edit.id) return [edit];
      const { start, end } = speechFileRange(part, durations);
      const phrases = start < end ? speechLevelsInRange(edit.phrases, start, end) : [];
      return phrases.length || edit.denoise ? [{ ...edit, id: part.id, phrases }] : [];
    });
  });
  const checked = edits.length ? parseSpeechEnhancements(edits) : [];
  if (!checked) throw new RangeError('invalid-speech-enhancement');
  return withSpeechEnhancement(audio, checked);
}

export function editScenes(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  action: SceneOperation,
  ids: SequenceIds
) {
  const ws = windows(action, sequenceDuration(sequence, content.audio));
  const boundaries = [...new Set(ws.flatMap((w) => [w.start, w.end]))]
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const copies = new Map<string, string>();
  function copy(id: string) {
    let key = copies.get(id);
    if (!key) {
      key = ids();
      copies.set(id, key);
    }
    return key;
  }
  const structure = sequence.structure ?? emptyStructure;
  const pairs: { source: SequenceClip; copy: SequenceClip }[] = [];
  const material = new Set<string>(sequence.unplaced?.map((v) => v.itemId));
  for (const t of sequence.tracks)
    for (const c of t.clips) for (const b of c.bindings ?? []) material.add(b.itemId);
  const indices = new Map<
    string,
    { clip: SequenceClip; window: Window; original: SequenceClip }[]
  >();
  function trackEdit(input: SequenceTrack) {
    let track = input;
    for (const time of boundaries) {
      const c = track.clips.find((c) => c.start < time && clipEnd(c) > time && !endsAt(c, time));
      if (c?.cut) throw new RangeError('saved-cut');
      if (c) track = divideClip(track, c.id, time, ids);
    }
    const clips: SequenceClip[] = ws.flatMap((w) =>
      track.clips
        // A collapsed cut is a recovery point on the original, with no playable span.
        .filter((c) => contains(w, c.start) && !(w.copy && c.cut?.mode === 'ripple'))
        .map((c) => {
          const clip = { ...c, start: c.start + w.shift };
          if (w.copy) {
            if (c.cut) throw new RangeError('saved-cut');
            clip.id = copy(c.id);
            clip.occurrenceId = copy(c.occurrenceId);
            clip.holds = c.holds.map((h) => ({
              ...h,
              id: copy(h.id),
              origin: h.origin ?? { id: h.id, offset: 0 },
            }));
            if (c.bindings) clip.bindings = c.bindings.map((b) => ({ ...b, id: copy(b.id) }));
            pairs.push({ source: c, copy: clip });
            delete clip.followers;
          }
          const original = input.clips.find(
            (old) =>
              old.id === c.id ||
              (old.occurrenceId === c.occurrenceId &&
                old.start <= c.start &&
                c.start < clipEnd(old))
          )!;
          if (original) {
            const entries = indices.get(original.id) ?? [];
            entries.push({ clip, window: w, original: c });
            indices.set(original.id, entries);
          }
          return clip;
        })
    );
    // Subtracting a large window offset can lose precision at the new origin.
    // Only reconcile overlapping edges within the rounding budget of the edit coordinates.
    const roundoff = 4 * Number.EPSILON * Math.max(action.start, action.end, action.at);
    for (let i = 1; i < clips.length; i++) {
      const clip = clips[i]!;
      const end = clipEnd(clips[i - 1]!);
      if (clip.start < end && end - clip.start <= roundoff) clip.start = end;
    }
    const positions = keyframes(track.position, track.positions, ws, ids);
    const webcam = track.webcam;
    const camera = webcam && keyframes(webcam.position, webcam.positions, ws, ids);
    const joins = track.joins.flatMap((j) =>
      copies.has(j.leftId) && copies.has(j.rightId)
        ? [j, { ...j, leftId: copy(j.leftId), rightId: copy(j.rightId) }]
        : [j]
    );
    const gaps = ranges(track.gaps ?? [], ws, ids);
    const next: SequenceTrack = {
      ...track,
      clips,
      joins,
      position: positions.initial,
      positions: positions.points,
      ...(webcam && camera
        ? { webcam: { ...webcam, position: camera.initial, positions: camera.points } }
        : {}),
      styles: ranges(track.styles, ws, ids, true),
      hidden: ranges(track.hidden, ws, ids),
      gains: ranges(track.gains, ws, ids, true),
    };
    if (gaps.length) next.gaps = gaps;
    else delete next.gaps;
    return retainValidJoins(next);
  }
  const tracks = sequence.tracks.map(trackEdit);
  const takes = new Map<string, SceneAudioParts<SequenceSound>>();
  const sounds: SequenceSound[] = sequence.sounds.flatMap((sound) => {
    if (!action.music && sound.lane === 'music') return [sound];
    let pieces = [sound];
    for (const t of boundaries)
      pieces = pieces.flatMap((s) => {
        if (!(s.start < t && clipEnd(s) > t && !endsAt(s, t))) return [s];
        const [first, last] = splitAt(s, t, ids);
        const advance = audioAdvance(first);
        if (advance) {
          first.audioEnd = s.audioEnd ?? s.sourceEnd;
          last.audioAdvance = advance;
        }
        delete first.fadeOut;
        delete last.fadeIn;
        return [first, last];
      });
    const output = ws.flatMap((w) =>
      pieces
        .filter((s) => contains(w, s.start))
        .map((s) => ({
          ...s,
          id: w.copy ? copy(s.id) : s.id,
          start: s.start + w.shift,
          gains: ranges(
            s.gains,
            [
              {
                ...w,
                start: Math.max(w.start, s.start),
                end: Math.min(w.end, clipEnd(s)),
                copy: w.copy || s.id !== sound.id,
              },
            ],
            ids,
            true
          ),
        }))
    );
    if (sound.lane === 'voiceover')
      takes.set(sound.id, { parts: output, split: pieces.length > 1 });
    return output;
  });
  function relink<T extends SequenceTrack | SequenceSound>(owner: T): T {
    if (!owner.audio.mutes?.some((m) => m.kind === 'take')) return owner;
    const mutes = owner.audio.mutes.flatMap<QuickEditOriginalAudioMute>((m) =>
      m.kind !== 'take'
        ? [m]
        : (takes.get(m.clipId)?.parts ?? []).map(({ id: clipId }) =>
            clipId === m.clipId ? m : { ...m, id: ids(), clipId }
          )
    );
    return { ...owner, audio: { ...owner.audio, mutes } };
  }
  const scenes = ranges(structure.scenes, ws, ids);
  const markers = ws.flatMap((w) =>
    structure.markers
      .filter((m) => contains(w, m.time))
      .map(({ clipId, ...m }) => {
        const next =
          clipId &&
          indices
            .get(clipId)
            ?.find(
              (entry) =>
                entry.window === w &&
                entry.original.start <= m.time &&
                m.time < clipEnd(entry.original)
            );
        return {
          ...m,
          id: w.copy ? ids() : m.id,
          time: m.time + w.shift,
          ...(next ? { clipId: next.clip.id } : {}),
        };
      })
  );
  function fixed(kind: VisualKind, item: VisualItem) {
    return (
      !action.graphics &&
      (kind === 'shape' || kind === 'label' || kind === 'effect') &&
      item.graphicTrack === null
    );
  }
  const extra: { kind: VisualKind; itemId: string }[] = [];
  const duplicate = ws.find((w) => w.copy);
  if (duplicate)
    mapVisuals(content, (kind, list) => {
      for (const item of list)
        if (
          !material.has(item.id) &&
          !fixed(kind, item) &&
          (item.visualAnchor ?? [item]).some((span) => slice(span, duplicate))
        )
          extra.push({ kind, itemId: item.id });
      return list;
    });
  const from = duplicate ? sceneCopySource(content, { ...sequence, tracks }, copies) : content;
  const owners = copyOwners(content, pairs, ids, extra, from);
  const materialCopies = new Set<string>();
  const projectCopies = new Set(extra.map((e) => owners.lookup(e.kind, e.itemId)));
  for (const clip of owners.clips.values())
    for (const b of clip.bindings ?? []) materialCopies.add(b.itemId);
  const linked = tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => owners.clips.get(c.id) ?? c),
  }));
  const next: ReviewSequence = parkRemovedTargets(sequence, {
    ...sequence,
    tracks: linked.map(relink),
    sounds: sounds.map(relink),
    backgrounds: ranges(sequence.backgrounds, ws, ids),
    structure: { scenes, markers },
  });
  if (sequence.composition) {
    const { initial, points } = sequence.composition;
    next.composition = { ...sequence.composition, ...keyframes(initial, points, ws, ids) };
  }
  // The project clock can jump backwards in authored animation time at a new seam.
  // Layer bindings require both clocks to increase, so give each run its own owner.
  type Anchor = NonNullable<VisualItem['visualAnchor']>;
  const shared = new Map(
    sequence.tracks.flatMap((t) => (t.bindings ?? []).map((link) => [link.itemId, link] as const))
  );
  const anchors = new Map<string, Anchor>();
  const layers = new Map<string, string[]>();
  const splits: { kind: VisualKind; itemId: string; layer: string; anchor: Anchor }[][] = [];
  mapVisuals(owners.content, (kind, list) => {
    for (const item of list) {
      if (material.has(item.id) || materialCopies.has(item.id) || fixed(kind, item)) continue;
      const duplicate = projectCopies.has(item.id);
      const original = duplicate
        ? extra.find((e) => e.kind === kind && owners.lookup(kind, e.itemId) === item.id)?.itemId
        : item.id;
      const link = original && shared.get(original);
      const spans: readonly Anchor[number][] =
        (link && link.anchor) || item.visualAnchor || anchorReviewVisualSource(item);
      const parts = ws
        .filter((w) => w.copy === duplicate)
        .flatMap((w) =>
          spans.flatMap((span) => {
            const part = slice(span, w);
            return part
              ? [
                  {
                    ...span,
                    start: part.start,
                    end: part.end,
                    offset: phaseAt(span, Math.max(span.start, w.start)),
                    ...(span.ramp && {
                      ramp: SpeedRamp.restore(span.ramp, span.rate, span.start, span.end)
                        .translate(w.shift)
                        .store(part.start, part.end),
                    }),
                  },
                ]
              : [];
          })
        );
      if (!link && item.binding !== 'timeline') {
        anchors.set(
          item.id,
          parts.sort((a, b) => a.offset - b.offset)
        );
        continue;
      }
      const runs: Anchor[] = [];
      for (const part of parts) {
        const last = runs.at(-1)?.at(-1);
        if (item.binding === 'timeline' || !last || part.offset < phaseEnd(last) - 1e-7)
          runs.push([]);
        runs.at(-1)!.push(part);
      }
      anchors.set(item.id, runs[0] ?? []);
      const key = link ? link.itemId : item.id;
      const layer = layers.get(key) ?? [];
      layers.set(key, layer);
      if (runs.length) layer.push(item.id);
      runs.slice(1).forEach((anchor, i) => {
        splits[i] ??= [];
        splits[i].push({ kind, itemId: item.id, layer: key, anchor });
      });
    }
    return list;
  });
  let expanded = owners.content;
  for (const split of splits) {
    const cloned = copyOwners(expanded, [], ids, split, expanded, 'split');
    expanded = cloned.content;
    for (const entry of split) {
      const id = cloned.lookup(entry.kind, entry.itemId)!;
      anchors.set(id, entry.anchor);
      layers.get(entry.layer)!.push(id);
    }
  }
  const removedGraphics = new Set<string>();
  let advanced = mapVisuals(expanded, (kind, list) =>
    list.flatMap((item) => {
      const anchor = anchors.get(item.id);
      if (!anchor) return [item];
      if (!anchor.length) {
        if (kind === 'shape' || kind === 'label' || kind === 'effect') removedGraphics.add(item.id);
        return [];
      }
      // Timeline items own literal result ranges. A source anchor would invalidate history.
      if (item.binding === 'timeline') {
        const { start, end, offset } = anchor[0]!;
        const tail = item.end - item.start - offset - (end - start);
        const trimmed =
          kind === 'shape'
            ? movedRectangle(item, {
                ...item,
                start: item.start + offset,
                end: item.end - Math.max(0, tail),
              })
            : item;
        const value = { ...trimmed, start, end };
        if (kind === 'label') {
          const title = value as VisualItem & { phaseIn?: number; phaseOut?: number };
          if (offset > epsilon) title.phaseIn = (title.phaseIn ?? 0) + offset;
          if (tail > epsilon) title.phaseOut = (title.phaseOut ?? 0) + tail;
        }
        return [value];
      }
      if (
        !item.visualAnchor &&
        anchor.length === 1 &&
        anchor[0]!.offset === 0 &&
        Math.abs(anchor[0]!.end - anchor[0]!.start - (item.end - item.start)) < epsilon
      )
        return [{ ...item, start: anchor[0]!.start, end: anchor[0]!.end }];
      return [{ ...item, visualAnchor: anchor }];
    })
  );
  const lane = advanced.annotationEffects;
  if (lane?.graphicGroups?.length && removedGraphics.size)
    advanced = { ...advanced, annotationEffects: removeReviewGraphics(lane, removedGraphics) };
  const text = owners.content.text;
  if (text) {
    const fragments = text.fragments.flatMap((f) => {
      if (
        material.has(f.id) ||
        materialCopies.has(f.id) ||
        (f.timeDomain === 'source' && f.origin?.occurrenceId)
      )
        return [f];
      return ws.flatMap((w) => {
        const part = slice(f, w);
        if (!part) return [];
        const { sourceAnchor: _sourceAnchor, words, ...rest } = f;
        const shifted = words
          ?.filter((word) => word.start >= part.start - w.shift && word.end <= part.end - w.shift)
          .map((word) => ({ ...word, start: word.start + w.shift, end: word.end + w.shift }));
        return [
          {
            ...rest,
            start: part.start,
            end: part.end,
            id: w.copy || part.head ? ids() : f.id,
            ...(shifted?.length ? { words: shifted } : {}),
          },
        ];
      });
    });
    advanced = { ...advanced, text: { ...text, fragments } };
  }
  const voices = new Map<string, SceneAudioParts<QuickEditAudioClip>>();
  const audio = {
    ...advanced.audio,
    voiceover: retimeAudio(advanced.audio.voiceover, ws, ids, voices),
    music: action.music ? retimeAudio(advanced.audio.music, ws, ids) : advanced.audio.music,
  };
  advanced = { ...advanced, audio: sceneSpeech(audio, next, takes, voices) };
  // Shared layer links can span gaps. Keep each surviving owner on its original layer.
  const findOwner = indexSequenceOwners(advanced);
  next.tracks = next.tracks.map((track) => {
    if (!track.bindings) return track;
    const bindings = track.bindings.flatMap((link) => {
      const pieces = layers.get(link.itemId);
      if (pieces)
        return pieces.map((itemId) => ({
          ...link,
          itemId,
          id: itemId === link.itemId ? link.id : ids(),
          ...(findOwner({ ...link, itemId })?.binding === 'timeline'
            ? {}
            : { anchor: anchors.get(itemId)! }),
        }));
      const itemId = owners.lookup(link.kind, link.itemId);
      const result = findOwner(link) ? [link] : [];
      if (itemId && projectCopies.has(itemId) && findOwner({ kind: link.kind, itemId }))
        result.push({ ...link, id: ids(), itemId });
      return result;
    });
    const updated = { ...track };
    if (bindings.length) updated.bindings = bindings;
    else delete updated.bindings;
    return updated;
  });
  const unplaced = next.unplaced?.filter((v) => !!findOwner(v));
  if (unplaced?.length) next.unplaced = unplaced;
  else delete next.unplaced;
  if (!sequenceBindingsFit(next, advanced)) throw new RangeError('invalid-binding');
  return { sequence: next, content: advanced };
}

/** Build an ephemeral export document. Never store exclusions as destructive edits. */
export function includedDocument(input: ReviewDocument) {
  let doc = input;
  for (const s of [...(input.sequence?.structure?.scenes ?? [])].reverse()) {
    if (!s.excluded || !doc.sequence) continue;
    const end = Math.min(s.end, sequenceDuration(doc.sequence, doc.advancedContent.audio));
    if (end <= s.start) continue;
    const result = editScenes(
      doc.sequence,
      doc.advancedContent,
      { start: s.start, end, mode: 'delete', at: s.start, graphics: true, music: true },
      () => crypto.randomUUID()
    );
    doc = { ...doc, sequence: result.sequence, advancedContent: result.content };
  }
  return doc;
}
