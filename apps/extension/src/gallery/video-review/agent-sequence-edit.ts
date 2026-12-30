import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import {
  previewRecordingSpeed,
  previewMicrophoneSpeed,
} from '../../features/video/review/montage/recording-group';
import {
  publicSpeedEdit,
  speedRampFields,
  sourceSpeedBounds,
  type SpeedView,
} from '../../features/video/review/track-editing';
import { editSequence, type SequenceCommand } from '../../features/video/review/montage/commands';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import {
  clipEnd,
  endsAt,
  spanSegments,
  sequenceDuration,
} from '../../features/video/review/montage/clock';
import { sameReviewValue } from '../../features/video/review/history-value';
import {
  mapReviewAnchor,
  sourceToReviewResult,
  buildReviewTimeMap,
} from '../../features/video/review/timeline';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type {
  EditingOperation,
  EditingRequest,
  EditingSpeedEffects,
} from '@sniptale/runtime-contracts/video/editing';
import type {
  AppearanceOverride,
  CompositionScene,
  FragmentMontage,
  ReviewSequence,
  SequenceClip,
  SequenceJoin,
  SequenceRange,
  SequenceSound,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type {
  ReviewDocument,
  ReviewEdit,
  ReviewOperation,
  ReviewTimelineStep,
} from '../../features/video/review/types';

/** Resolve a source-clock request without an explicit clip only when every second is unambiguous. */
export function addressableTrack(sequence: ReviewSequence) {
  const tracks = sequence.tracks.filter((track) => track.clips.length);
  const track = tracks[0];
  const first = track?.clips[0];
  if (!track || !first || tracks.length !== 1) return;
  for (const [index, clip] of track.clips.entries()) {
    const previous = track.clips[index - 1];
    if (
      clip.occurrenceId !== first.occurrenceId ||
      clip.sourceId !== first.sourceId ||
      clip.syncOffset ||
      (previous && (previous.sourceEnd !== clip.sourceStart || !endsAt(previous, clip.start)))
    )
      return;
  }
  return track;
}

function edges(id: string, start: number, end: number) {
  return { id, start, end, requestedStart: start, requestedEnd: end };
}

/** Project source-domain CLI inserts onto the accepted result before authoring their content. */
export function sequenceInterval(
  document: ReviewDocument,
  range: {
    start: number;
    end: number;
    timeDomain: 'source' | 'result';
  }
) {
  if (!document.sequence || range.timeDomain === 'result') return range;
  const track = addressableTrack(document.sequence);
  if (!track) throw Error('choose-source');
  const material = document.sequence.sources.find((s) => s.id === track.clips[0]?.sourceId);
  if (!material || range.end > material.duration || range.start >= range.end)
    throw Error('invalid-range');
  const { ranges } = mapReviewAnchor(
    { kind: 'range', start: range.start, end: range.end },
    track.clips.flatMap((clip) => (clip.cut ? [] : spanSegments(clip)))
  );
  const first = ranges[0],
    last = ranges.at(-1);
  if (!first || !last) throw Error('removed-range');
  return { start: first.start, end: last.end, timeDomain: 'result' as const };
}

export function sequenceContentOperations(
  document: ReviewDocument,
  operations: EditingOperation[]
) {
  if (!document.sequence) return operations;
  return operations.map((input): EditingOperation => {
    if ('timeDomain' in input) return { ...input, ...sequenceInterval(document, input) };
    if ('range' in input && input.range)
      return { ...input, range: sequenceInterval(document, input.range) };
    return input;
  });
}

function transitionId(rightId: string) {
  return 'join:' + rightId;
}

function transitionEdit(right: SequenceClip, settings: SequenceJoin['settings']): ReviewEdit {
  const { before, after, ...effect } = settings;
  const split = right.sourceStart;
  return {
    ...edges(transitionId(right.id), split - before, split + after),
    kind: 'transition',
    split,
    effect,
  };
}

// Only a continuous split has a single source clock. Cross-material joins use montage commands.
function splitPair(track: SequenceTrack, index: number, join: SequenceJoin) {
  const left = track.clips[index - 1];
  const right = track.clips[index];
  if (
    left &&
    right &&
    left.id === join.leftId &&
    right.id === join.rightId &&
    left.sourceId === right.sourceId &&
    left.occurrenceId === right.occurrenceId &&
    left.sourceEnd === right.sourceStart
  )
    return { left, right };
}

function splitTransitions(track: SequenceTrack) {
  const incoming = new Map(track.joins.map((join) => [join.rightId, join]));
  const transitions = new Map<string, { leftId: string; edit: ReviewEdit }>();
  for (const [index, right] of track.clips.entries()) {
    const join = incoming.get(right.id);
    if (join && splitPair(track, index, join))
      transitions.set(right.id, {
        leftId: join.leftId,
        edit: transitionEdit(right, join.settings),
      });
  }
  return transitions;
}

function backgroundView(value: NonNullable<AppearanceOverride['background']>) {
  const { rememberedImage, ...background } = value;
  const remembered = rememberedImage && { rememberedImage: { imageFit: rememberedImage.imageFit } };
  if (background.enabled && background.type === 'image') {
    const { assetId: _asset, ...image } = background;
    return { ...image, ...remembered };
  }
  return { ...background, ...remembered };
}

function headerView(value: NonNullable<AppearanceOverride['windowHeader']>) {
  const { url: _url, faviconDataUrl: _icon, ...header } = value;
  return header;
}

function appearanceView({
  background,
  windowHeader,
  sourceFilters,
}: AppearanceOverride | SequenceTrack['appearance']) {
  return {
    ...(background && { background: backgroundView(background) }),
    ...(windowHeader !== undefined && {
      windowHeader: windowHeader && headerView(windowHeader),
    }),
    ...(sourceFilters !== undefined && { sourceFilters }),
  };
}

function montageView(montage: FragmentMontage) {
  return {
    ...montage,
    clips: montage.clips.map((clip) => {
      const { ramp: _ramp, ...fields } = clip;
      return { ...fields, ...profileView(clip) };
    }),
  };
}
function sceneView<T extends CompositionScene>({ background, items, ...scene }: T) {
  return {
    ...scene,
    items: items.map((item) => {
      const { fragment } = item;
      return fragment?.montage
        ? { ...item, fragment: { ...fragment, montage: montageView(fragment.montage) } }
        : item;
    }),
    ...(background && { background: backgroundView(background) }),
  };
}

function profileView(value: Pick<SequenceClip, 'ramp' | 'holds'>): SpeedView {
  if (!value.ramp) return {};
  const { windowStart: start, windowEnd: end, requested } = value.ramp;
  const holdSeconds = value.holds.reduce((sum, h) => sum + h.duration, 0);
  return {
    ramp: speedRampFields(value.ramp, holdSeconds),
    window: { start, end },
    ...(requested && { requested }),
  };
}
function clipView(value: SequenceClip) {
  const { cut, appearance, ramp: _ramp, ...clip } = value;
  return {
    ...clip,
    ...profileView(value),
    end: clipEnd(value),
    ...(cut && {
      cut: { id: cut.id, mode: cut.mode, ...(cut.requested && { requested: cut.requested }) },
    }),
    ...(appearance && { appearance: appearanceView(appearance) }),
  };
}

/** Project the admitted montage before path selection. Storage, capture and recovery stay local. */
export function agentSequenceView(sequence: ReviewSequence) {
  const { sources, tracks, sounds, structure, backgrounds, composition, unplaced } = sequence;
  return {
    defaultFit: sequence.defaultFit ?? 'auto',
    canvasLayout: !!sequence.canvasLayout,
    sources: sources.map(({ id, duration, width, height, hasAudio, mimeType, recording }) => ({
      id,
      ...(recording && { role: recording.role }),
      duration,
      width,
      height,
      hasAudio,
      mimeType: mimeType.split(';', 1)[0]!,
    })),
    tracks: tracks.map(({ clips, appearance, styles, ...track }) => ({
      ...track,
      clips: clips.map(clipView),
      appearance: appearanceView(appearance),
      styles: styles.map(({ appearance, ...style }) => ({
        ...style,
        appearance: appearanceView(appearance),
      })),
    })),
    sounds: sounds.map((sound) => {
      const { ramp: _ramp, ...visible } = sound;
      return { ...visible, ...profileView(sound), end: clipEnd(sound) };
    }),
    backgrounds,
    ...(structure && { structure }),
    ...(composition && {
      composition: {
        ...(composition.slots && { slots: composition.slots }),
        initial: sceneView(composition.initial),
        points: composition.points.map(sceneView),
      },
    }),
    ...(unplaced && { unplaced }),
  };
}

function restoreBackground(
  owner: Record<string, unknown>,
  previous: AppearanceOverride['background']
) {
  const background = owner['background'];
  if (!isPlainRecord(background)) return owner;
  const remembered = background['rememberedImage'];
  if ('assetId' in background || (isPlainRecord(remembered) && 'assetId' in remembered))
    throw Error('invalid-request');
  if (
    background['enabled'] === true &&
    background['type'] === 'image' &&
    previous?.enabled &&
    previous.type === 'image'
  )
    return { ...owner, background: { ...background, assetId: previous.assetId } };
  if (isPlainRecord(remembered) && previous?.rememberedImage)
    return {
      ...owner,
      background: {
        ...background,
        rememberedImage: { ...remembered, assetId: previous.rememberedImage.assetId },
      },
    };
  return owner;
}

function restoreAppearance(
  value: unknown,
  previous: AppearanceOverride | SequenceTrack['appearance'] | undefined
) {
  if (!isPlainRecord(value)) return value;
  const restored = restoreBackground(value, previous?.background);
  const header = value['windowHeader'];
  if (!isPlainRecord(header)) return restored;
  if ('url' in header || 'faviconDataUrl' in header) throw Error('invalid-request');
  if (!previous?.windowHeader) return restored;
  const { url, faviconDataUrl } = previous.windowHeader;
  return {
    ...restored,
    windowHeader: { ...header, url, ...(faviconDataUrl !== undefined && { faviconDataUrl }) },
  };
}

// Fragment timing is a captured clock. Accept an unchanged public projection only
// on the same scene and item. Never reconstruct a parent from user-supplied fields.
function restoreScene(scene: Record<string, unknown>, previous?: CompositionScene) {
  const restored = restoreBackground(scene, previous?.background);
  const items = scene['items'];
  if (!Array.isArray(items)) return restored;
  const originals = new Map(previous?.items.map((item) => [item.id, item.fragment]));
  return {
    ...restored,
    items: items.map((item: unknown) => {
      if (!isPlainRecord(item) || typeof item['id'] !== 'string') return item;
      const fragment = item['fragment'];
      if (!isPlainRecord(fragment) || !isPlainRecord(fragment['montage'])) return item;
      const prior = originals.get(item['id']);
      const montage = prior?.montage;
      if (!montage?.clips.some((clip) => clip.ramp)) return item;
      if (
        fragment['sourceId'] !== prior?.sourceId ||
        !sameReviewValue(fragment['montage'], montageView(montage))
      )
        throw Error('invalid-speed-ramp');
      return { ...item, fragment: { ...fragment, montage } };
    }),
  };
}

function restoreComposition(value: unknown, previous: ReviewSequence['composition']) {
  if (!isPlainRecord(value)) return value;
  const initial = value['initial'];
  const points = value['points'];
  if (!isPlainRecord(initial) || !Array.isArray(points)) return value;
  const scenes = new Map(previous?.points.map((point) => [point.id, point]));
  return {
    ...value,
    initial: restoreScene(initial, previous?.initial),
    points: points.map((point: unknown) => {
      if (!isPlainRecord(point)) return point;
      const id = point['id'];
      return restoreScene(point, typeof id === 'string' ? scenes.get(id) : undefined);
    }),
  };
}

type MontageEdit = Extract<EditingRequest, { type: 'montage.edit' }>['edit'];

/** Rejoin hidden fields from the addressed object at the checked version before strict parsing. */
export function restoreSequenceFields(sequence: ReviewSequence, edit: MontageEdit): MontageEdit {
  if (edit.kind === 'composition')
    return { ...edit, value: restoreComposition(edit.value, sequence.composition) };
  if (edit.kind !== 'appearance' && edit.kind !== 'style') return edit;
  const track = sequence.tracks.find(({ id }) => id === edit.trackId);
  if (edit.kind === 'style') {
    const { style } = edit;
    if (!isPlainRecord(style)) return edit;
    const previous = track?.styles.find(({ id }) => id === style['id']);
    const appearance = restoreAppearance(style['appearance'], previous?.appearance);
    return { ...edit, style: { ...style, appearance } };
  }
  const previous =
    edit.clipId === undefined
      ? track?.appearance
      : track?.clips.find(({ id }) => id === edit.clipId)?.appearance;
  return { ...edit, value: restoreAppearance(edit.value, previous) };
}

/** Project-local addresses for CLI editing, without any backing storage identifiers. */
export function sequenceClipTargets(sequence: ReviewSequence) {
  return sequence.tracks.flatMap((track) => {
    const incoming = splitTransitions(track);
    return track.clips.map((clip) => {
      const edits = editsOnTrack({ clips: [clip], joins: [] });
      const transition = incoming.get(clip.id);
      if (transition) edits.unshift(transition.edit);
      return {
        id: clip.id,
        trackId: track.id,
        sourceId: clip.sourceId,
        occurrenceId: clip.occurrenceId,
        sourceStart: clip.sourceStart,
        sourceEnd: clip.sourceEnd,
        start: clip.start,
        end: clipEnd(clip),
        rate: clip.rate,
        syncOffset: clip.syncOffset ?? 0,
        ...(clip.cut && { cut: clip.cut.mode }),
        ...profileView(clip),
        edits: edits.map((edit) => publicSpeedEdit(edit, edits)),
      };
    });
  });
}

/** Bind outgoing edits to one original clip, including its descendants within a batch. */
export function sequenceEditTarget(sequence: ReviewSequence, clipId?: string) {
  if (clipId === undefined) {
    const track = addressableTrack(sequence);
    if (!track) throw Error('choose-source');
    return { track };
  }
  for (const track of sequence.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (!clip) continue;
    if (clip.cut && track.clips.some((item) => item !== clip && item.cut?.id === clip.cut?.id))
      throw Error('shared-cut');
    return {
      track,
      clip,
      excluded: new Set(track.clips.filter((other) => other !== clip).map((other) => other.id)),
    };
  }
  throw Error('missing-item');
}

/** Present source-clock CLI objects without storing any second timeline in the project. */
export function sequenceEdits(
  document: ReviewDocument,
  target?: ReturnType<typeof sequenceEditTarget>
): ReviewEdit[] {
  if (!document.sequence) return document.edits;
  const track = target?.track ?? addressableTrack(document.sequence);
  if (!track) return [];
  const clip = target?.clip;
  if (!clip) return editsOnTrack(track);
  const edits = editsOnTrack({ clips: [clip], joins: [] });
  for (const [rightId, { leftId, edit }] of splitTransitions(track)) {
    if (leftId === clip.id || rightId === clip.id) edits.push(edit);
  }
  return edits;
}

export function publicSequenceEdits(document: ReviewDocument) {
  const edits = sequenceEdits(document);
  return edits.map((edit) => publicSpeedEdit(edit, edits));
}

function editsOnTrack(track: Pick<SequenceTrack, 'clips' | 'joins'>): ReviewEdit[] {
  const edits: ReviewEdit[] = [];
  const incoming = new Map(track.joins.map((join) => [join.rightId, join.settings]));
  let cut: Extract<ReviewEdit, { kind: 'cut' }> | undefined;
  for (const clip of track.clips) {
    if (clip.cut?.mode === 'ripple') {
      if (cut?.id === clip.cut.id) {
        cut.end = cut.requestedEnd = clip.sourceEnd;
      } else {
        cut = { kind: 'cut', ...edges(clip.cut.id, clip.sourceStart, clip.sourceEnd) };
        edits.push(cut);
      }
      continue;
    }
    const join = incoming.get(clip.id);
    if (join && cut) cut.transition = join;
    else if (join) edits.push(transitionEdit(clip, join));
    cut = undefined;
    if (clip.cut) continue;
    if (clip.rate !== 1 || clip.ramp)
      edits.push({
        ...edges(clip.id, clip.sourceStart, clip.sourceEnd),
        kind: 'speed',
        rate: clip.rate,
        ...(clip.ramp && { ramp: clip.ramp }),
        audio: clip.audio?.speedMode ?? 'speed',
      });
    for (const {
      id,
      at,
      duration,
      frameTime,
      frameDuration,
      shiftAudio,
      shiftCamera,
    } of clip.holds)
      edits.push({
        ...edges(id, at, at),
        kind: 'freeze',
        duration,
        frameTime,
        frameDuration,
        shiftAudio,
        shiftCamera,
      });
  }
  return edits;
}

function visibleClip(track: SequenceTrack, at: number) {
  const clip = track.clips.find((c) => !c.cut && c.sourceStart <= at && at < c.sourceEnd);
  if (!clip) throw Error('removed-range');
  return clip;
}

function rangeOnTrack(track: SequenceTrack, edit: ReviewEdit) {
  const left = visibleClip(track, edit.start);
  const right = track.clips.find(
    (c) => !c.cut && c.sourceStart < edit.end && edit.end <= c.sourceEnd
  );
  if (!right) throw Error('removed-range');
  const parts = spanSegments(left);
  const hold =
    edit.kind === 'speed'
      ? parts.find((p) => p.kind === 'freeze' && p.sourceStart === edit.start)
      : undefined;
  const start = hold?.resultStart ?? sourceToReviewResult(edit.start, parts);
  const tail = spanSegments(right);
  const endHold =
    edit.kind === 'speed'
      ? tail.find((p) => p.kind === 'freeze' && p.sourceStart === edit.end)
      : undefined;
  const end = endHold?.resultStart ?? sourceToReviewResult(edit.end, tail);
  if (start === null || end === null || start >= end) throw Error('invalid-range');
  return { start, end };
}

type SequenceOperation = Extract<ReviewOperation, { target: 'sequence' }>;

/** Apply physical coordinates to the current clips after each preceding command. */
export function planSequenceSteps(
  sequence: ReviewSequence,
  steps: readonly ReviewTimelineStep[],
  target = sequenceEditTarget(sequence),
  content?: ReviewDocument['advancedContent'],
  locks?: Locks
) {
  let advanced = content;
  const trackId = target.track.id;
  let next = sequence;
  const currentTrack = () => next.tracks.find((item) => item.id === trackId)!;
  const track = () => {
    const current = currentTrack();
    const { excluded } = target;
    return excluded
      ? { ...current, clips: current.clips.filter((c) => !excluded.has(c.id)) }
      : current;
  };
  let action: SequenceOperation['action'] | undefined;
  const run = (command: SequenceCommand) => {
    action ??= command.kind;
    if (command.kind === 'speed') {
      const planned = planOnSequence(next, command, advanced, locks);
      if (!planned) return;
      next = planned.after;
      advanced = planned.content?.after ?? advanced;
    } else next = editSequence(next, command, () => crypto.randomUUID());
  };
  const withoutCut = () => track().clips.filter((clip) => !clip.cut);
  // A revision owns the original pair even after the batch removes the old effect.
  function transitionPair(id: string) {
    const join = target.track.joins.find((item) => transitionId(item.rightId) === id);
    if (!join || (target.clip && target.clip.id !== join.leftId && target.clip.id !== join.rightId))
      throw Error('missing-item');
    const current = currentTrack();
    const index = current.clips.findIndex((clip) => clip.id === join.rightId);
    const pair = splitPair(current, index, join);
    if (!pair) throw Error('invalid-transition');
    return pair;
  }
  function moveSplit(left: SequenceClip, right: SequenceClip, split: number) {
    if (left.rate !== right.rate) throw Error('invalid-transition');
    // Write the same physical second on both sides, even on a translated result clock.
    const start = () =>
      run({ kind: 'trim', trackId, clipId: right.id, edge: 'start', sourceTime: split });
    const end = () =>
      run({ kind: 'trim', trackId, clipId: left.id, edge: 'end', sourceTime: split });
    for (const trim of split < right.sourceStart ? [end, start] : [start, end]) trim();
  }
  function remove(before: ReviewEdit) {
    switch (before.kind) {
      case 'cut':
        run({ kind: 'restore', trackId, cutId: before.id });
        break;
      case 'speed':
        run({
          kind: 'speed',
          trackIds: [trackId],
          range: rangeOnTrack(track(), before),
          rate: 1,
          audio: 'speed',
        });
        break;
      case 'freeze': {
        const owner = track().clips.find((c) => c.holds.some((h) => h.id === before.id));
        if (!owner) throw Error('missing-item');
        run({ kind: 'update-hold', trackId, clipId: owner.id, holdId: before.id, patch: null });
        break;
      }
      case 'transition': {
        const { left, right } = transitionPair(before.id);
        run({ kind: 'join', trackId, leftId: left.id, rightId: right.id, settings: null });
        break;
      }
    }
  }
  function apply(edit: ReviewEdit, previous?: ReviewEdit) {
    if (
      target.clip &&
      previous?.kind !== 'transition' &&
      (edit.start < target.clip.sourceStart || edit.end > target.clip.sourceEnd)
    )
      throw Error('invalid-range');
    switch (edit.kind) {
      case 'freeze': {
        const clip = visibleClip(track(), edit.start);
        run({
          kind: 'hold',
          trackId,
          clipId: clip.id,
          hold: {
            id: edit.id,
            at: edit.start,
            duration: edit.duration,
            frameTime: edit.frameTime,
            frameDuration: edit.frameDuration,
            shiftCamera: edit.shiftCamera ?? true,
            shiftAudio: edit.shiftAudio ?? true,
          },
        });
        return edit;
      }
      case 'speed': {
        run({
          kind: 'speed',
          trackIds: [trackId],
          range: rangeOnTrack(track(), edit),
          rate: edit.rate,
          ...(edit.ramp && { ramp: edit.ramp }),
          audio: edit.audio,
        });
        return { ...edit, id: visibleClip(track(), edit.start).id };
      }
      case 'cut': {
        const range = rangeOnTrack(track(), edit);
        run({ kind: 'cut', trackId, range, mode: 'ripple', requested: range });
        const cut = track().clips.find((c) => c.cut && c.sourceStart === edit.start);
        if (!cut?.cut) throw Error('invalid-range');
        if (edit.transition) {
          const left = withoutCut().find((c) => endsAt(c, cut.start));
          const right = withoutCut().find((c) => c.start === cut.start);
          if (!left || !right) throw Error('invalid-transition');
          run({
            kind: 'join',
            trackId,
            leftId: left.id,
            rightId: right.id,
            settings: edit.transition,
          });
        }
        return { ...edit, id: cut.cut.id };
      }
      case 'transition': {
        const split = edit.split;
        if (edit.freezeStart || edit.displaySourceStart !== undefined)
          throw Error('invalid-transition');
        let left: SequenceClip | undefined;
        let right: SequenceClip;
        if (previous?.kind === 'transition') {
          ({ left, right } = transitionPair(previous.id));
          if (edit.start < left.sourceStart || edit.end > right.sourceEnd)
            throw Error('invalid-range');
          if (previous.split !== split) moveSplit(left, right, split);
        } else {
          const clip = visibleClip(track(), split);
          if (clip.sourceStart !== split) {
            const time = sourceToReviewResult(split, spanSegments(clip));
            if (time === null) throw Error('invalid-transition');
            run({ kind: 'split', trackId, clipId: clip.id, time });
          }
          // A translated split can round to a neighboring source instant. The left ID survives.
          const visible = withoutCut();
          const index = visible.findIndex((item) => item.id === clip.id);
          const edge = index + (clip.sourceStart === split ? 0 : 1);
          const incoming = visible[edge];
          left = visible[edge - 1];
          if (
            !incoming ||
            !left ||
            left.sourceEnd !== incoming.sourceStart ||
            !endsAt(left, incoming.start)
          )
            throw Error('invalid-transition');
          right = incoming;
        }
        if (!left || clipEnd(left) <= left.start) throw Error('invalid-transition');
        run({
          kind: 'join',
          trackId,
          leftId: left.id,
          rightId: right.id,
          settings: { ...edit.effect, before: split - edit.start, after: edit.end - split },
        });
        return { ...edit, id: transitionId(right.id) };
      }
    }
  }
  for (const step of steps) {
    if (step.kind !== 'replace') continue;
    if (
      step.before.kind === 'speed' &&
      step.after?.kind === 'speed' &&
      step.before.start === step.after.start &&
      step.before.end === step.after.end
    )
      continue;
    remove(step.before);
  }
  const applied = steps.map((step) =>
    step.kind === 'replace'
      ? { ...step, after: step.after ? apply(step.after, step.before) : null }
      : apply(step)
  );
  if (!action || sameReviewValue(next, sequence)) throw Error('no-change');
  const operation: SequenceOperation = {
    id: crypto.randomUUID(),
    at: Date.now(),
    target: 'sequence',
    action,
    change: differenceOfSequence(sequence, next),
    ...(advanced &&
      content &&
      !sameReviewValue(content, advanced) && { content: { before: content, after: advanced } }),
  };
  return { sequence: next, operation, steps: applied };
}

type SpeedCommand = Extract<SequenceCommand, { kind: 'speed' }>;
type Locks = Parameters<typeof planSequenceEdit>[5];

function planOnSequence(
  sequence: ReviewSequence,
  command: SequenceCommand,
  content?: ReviewDocument['advancedContent'],
  locks?: Locks
) {
  const audio = new Set((['voiceover', 'music'] as const).filter((lane) => locks?.[lane]));
  return planSequenceEdit(
    sequence,
    command,
    () => crypto.randomUUID(),
    audio,
    content,
    locks,
    readSpeedRamps
  );
}

/** Use the same planned change (including followers) for both admission and the returned view. */
export function planMontageSpeed(document: ReviewDocument, command: SpeedCommand, locks: Locks) {
  const sequence = document.sequence!;
  const plan = planOnSequence(sequence, command, document.advancedContent, locks);
  const projected = plan
    ? {
        ...document,
        sequence: plan.after,
        advancedContent: plan.content?.after ?? document.advancedContent,
      }
    : document;
  const operation: SequenceOperation | undefined = plan
    ? {
        target: 'sequence',
        action: 'speed',
        id: crypto.randomUUID(),
        at: Date.now(),
        change: plan.change,
        ...(plan.content && { content: plan.content }),
      }
    : undefined;
  return { operation, projected };
}

function report(resultDuration: number): EditingSpeedEffects {
  return { profiles: [], moved: [], removed: [], lostTransitions: [], linked: [], resultDuration };
}

function oldProfile(step: ReviewTimelineStep) {
  return step.kind === 'replace' && step.before.kind === 'speed' && !!step.before.ramp;
}
function speedStep(step: ReviewTimelineStep) {
  if (step.kind !== 'replace') return step.kind === 'speed';
  return step.before.kind === 'speed' || step.after?.kind === 'speed';
}
export function changesSpeedProfile(steps: readonly ReviewTimelineStep[]) {
  return steps.some((step) => {
    const edit = step.kind === 'replace' ? step.after : step;
    return oldProfile(step) || (edit?.kind === 'speed' && !!edit.ramp);
  });
}

function sourceEffects(
  before: ReviewDocument,
  after: ReviewDocument,
  duration: number,
  steps: readonly ReviewTimelineStep[]
) {
  const original = buildReviewTimeMap(duration, before.edits);
  const result = buildReviewTimeMap(duration, after.edits);
  const effects = report(result.at(-1)?.resultEnd ?? 0);
  function interval(edit: ReviewEdit, clock: typeof result) {
    const ranges = mapReviewAnchor(
      { kind: 'range', start: edit.start, end: edit.end },
      clock
    ).ranges;
    if (ranges.length) return { start: ranges[0]!.start, end: ranges.at(-1)!.end };
  }
  const touched = new Set(
    steps.filter(speedStep).map((step) => (step.kind === 'replace' ? step.before.id : step.id))
  );
  const previous = new Map(before.edits.map((edit) => [edit.id, edit]));
  for (const edit of after.edits) {
    const old = previous.get(edit.id);
    const from = old && interval(old, original);
    const to = interval(edit, result);
    if (from && to && !sameReviewValue(from, to))
      effects.moved.push({ id: edit.id, before: from, after: to });
    if (!to || edit.kind !== 'speed' || !touched.has(edit.id)) continue;
    const { holdSeconds } = sourceSpeedBounds(edit, after.edits);
    const { ramp, rate, id, start, end } = edit;
    const seconds = to.end - to.start;
    effects.profiles.push({
      id,
      rate,
      source: { start, end },
      result: to,
      duration: seconds,
      holdSeconds,
      movingSeconds: seconds - holdSeconds,
      ...(ramp && {
        ramp: speedRampFields(ramp, holdSeconds),
        window: { start: ramp.windowStart, end: ramp.windowEnd },
        ...(ramp.requested && { requested: ramp.requested }),
      }),
    });
  }
  return effects;
}

function extent(clip: SequenceClip | SequenceSound) {
  return { start: clip.start, end: clipEnd(clip) };
}
function spanReport(clip: SequenceClip | SequenceSound, trackId?: string) {
  const result = extent(clip);
  const holdSeconds = clip.holds.reduce((sum, h) => sum + h.duration, 0);
  const duration = result.end - result.start;
  return {
    id: clip.id,
    ...(trackId && { trackId }),
    source: { start: clip.sourceStart, end: clip.sourceEnd },
    result,
    rate: clip.rate,
    duration,
    movingSeconds: duration - holdSeconds,
    holdSeconds,
    ...profileView(clip),
  };
}

function overlaps(clip: SequenceClip | SequenceSound, range: SequenceRange) {
  return clip.start < range.end && clipEnd(clip) > range.start && !endsAt(clip, range.start);
}

export function montageHasProfile(sequence: ReviewSequence, command: SpeedCommand) {
  return !!(
    command.ramp ||
    command.microphoneSourceIds ||
    sequence.tracks.some(
      (track) =>
        command.trackIds.includes(track.id) &&
        track.clips.some((clip) => clip.ramp && overlaps(clip, command.range))
    )
  );
}

/** All loss IDs belong to the accepted revision. A split in a layout preview has no public identity. */
export function speedConsequences(
  before: ReviewDocument,
  after: ReviewDocument,
  duration: number,
  steps: readonly ReviewTimelineStep[],
  command?: SpeedCommand
) {
  const initial = before.sequence,
    final = after.sequence;
  if (!initial || !final) return sourceEffects(before, after, duration, steps);
  const effects = report(sequenceDuration(final, after.advancedContent.audio));
  const linked = new Set<string>();
  const touched = new Set(
    steps
      .filter(speedStep)
      .map((step) => (step.kind === 'replace' ? (step.after ?? step.before).id : step.id))
  );
  const primary = initial.tracks.find((track) => track.id === command?.trackIds[0]);
  const finalTracks = new Map(final.tracks.map((track) => [track.id, track]));
  for (const track of initial.tracks) {
    const next = finalTracks.get(track.id);
    if (!next) continue;
    const trackId = track.id;
    let selection: SequenceRange | undefined;
    if (command && primary && command.trackIds.includes(trackId)) {
      const { layout, range } = previewRecordingSpeed(initial, primary, track, command);
      selection = { start: layout.map(range.start, 'start'), end: layout.map(range.end, 'end') };
      for (const { start, end } of layout.removed) {
        const owner = track.clips.find((clip) => overlaps(clip, { start, end }));
        if (!owner) throw Error('invalid-range');
        effects.removed.push({ id: owner.id, trackId, start, end });
      }
    }
    const previous = new Map(track.clips.map((clip) => [clip.id, clip]));
    const retained = new Map(next.clips.map((clip) => [clip.id, clip]));
    const joins = new Map(next.joins.map((join) => [join.rightId, join]));
    for (const { leftId, rightId } of track.joins) {
      const current = joins.get(rightId);
      const oldLeft = previous.get(leftId);
      const newLeft = current && retained.get(current.leftId);
      if (
        current &&
        (current.leftId === leftId ||
          (oldLeft &&
            newLeft &&
            oldLeft.occurrenceId === newLeft.occurrenceId &&
            oldLeft.sourceEnd === newLeft.sourceEnd))
      )
        continue;
      effects.lostTransitions.push({ trackId, leftId, rightId });
    }
    let affected = false;
    for (const clip of next.clips) {
      const old = previous.get(clip.id);
      if (old && !sameReviewValue(extent(old), extent(clip)))
        effects.moved.push({ id: clip.id, trackId, before: extent(old), after: extent(clip) });
      const selected = selection
        ? overlaps(clip, selection)
        : !command &&
          (touched.has(clip.id) || (!!clip.ramp && !sameReviewValue(clip.ramp, old?.ramp)));
      if (!clip.cut && selected) effects.profiles.push(spanReport(clip, trackId));
      if (old && sameReviewValue(old, clip)) continue;
      affected = true;
      for (const binding of [...(clip.bindings ?? []), ...(clip.followers ?? [])])
        linked.add(binding.itemId);
    }
    if (affected) for (const binding of track.bindings ?? []) linked.add(binding.itemId);
  }
  const sounds = new Map(initial.sounds.map((sound) => [sound.id, sound]));
  const microphones = new Map<string, SequenceRange>();
  if (command && primary)
    for (const id of command.microphoneSourceIds ?? []) {
      const { map, range } = previewMicrophoneSpeed(initial, primary, id, command);
      microphones.set(id, { start: map(range.start, 'start'), end: map(range.end, 'end') });
    }
  for (const sound of final.sounds) {
    const range = microphones.get(sound.sourceId);
    if (range && overlaps(sound, range)) effects.profiles.push(spanReport(sound));
    const old = sounds.get(sound.id);
    if (old && !sameReviewValue(extent(old), extent(sound)))
      effects.moved.push({ id: sound.id, before: extent(old), after: extent(sound) });
    if (!sameReviewValue(old, sound)) linked.add(sound.id);
  }
  effects.linked = [...linked];
  return effects;
}
