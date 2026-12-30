import { expandAudioProcessing } from '../audio/effects/catalog';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isPortableLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { ReviewCaptionStyle } from './text-types';
import {
  editingSpeedRamp,
  type EditingOperation,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import type { CameraSpatialSettings } from '../project/motion/spatial';
import { heldVoiceoverDisplay, refitHeldAudioPlacement } from './held-audio-edit';
import { moveQuickEditAudioClip } from './advanced/audio';
import { audioClipFields, type QuickEditAdvancedContent } from './advanced/types';
import { placeReviewGraphic, movedRectangle } from './annotation-effects/shape';
import {
  remainingGraphicGroups,
  type ReviewShapeClip,
  type ReviewAnnotationTextClip,
} from './annotation-effects/types';
import { equalAdvancedContentValue } from './document';
import type { ReviewDocument, ReviewEdit } from './types';
import { readSpeedRamps } from './speed-ramp-storage';
import { SpeedRamp, type StoredSpeedRamp } from './speed-ramp';
import { isReviewSpeedRate, isSequenceRate } from './speed';
import { createReviewSpeed } from './cuts';
import {
  addReviewTextFragment,
  createReviewTextDocument,
  editReviewTextFragment,
} from './text-document';
import { bindReviewFocus, placeReviewFocus, projectReviewFocus } from './focus-edits';
import { audioBindingBudget, bindReviewAudioClip } from './voiceover-edits';
import { buildReviewAudioTimeMap, buildReviewTimeMap, type ReviewTimeSegment } from './timeline';
import { parseReviewOperation } from './validation';

type Changes = Extract<EditingOperation, { type: 'track.patch' }>['changes'];
type Path = Changes[number]['path'];
type Patch = Omit<Changes[number], 'value'> & { value?: unknown };

function field(key: string | number) {
  if (typeof key !== 'string' || ['__proto__', 'prototype', 'constructor'].includes(key))
    throw new Error('invalid-path');
  return key;
}

export function trackMemberKey(value: unknown) {
  if (!isPlainRecord(value)) return null;
  if (typeof value['id'] === 'string') return '@' + value['id'];
  const ref = value['ref'];
  if (isPlainRecord(ref) && typeof ref['kind'] === 'string' && typeof ref['id'] === 'string')
    return '#' + ref['kind'] + ':' + ref['id'];
  return null;
}

function position(list: unknown[], key: string | number) {
  if (typeof key === 'number' && key >= 0 && key < list.length) return key;
  if (typeof key === 'string' && (key.startsWith('@') || key.startsWith('#'))) {
    const index = list.findIndex((v) => trackMemberKey(v) === key);
    if (index >= 0) return index;
  }
  throw new Error('missing-item');
}

type CaptionFields = Pick<QuickEditAdvancedContent, 'captions' | 'text'>;

// Selectors and patches must see the same fields, including when a whole row is replaced.
export function publicCaptionStyle(style: ReviewCaptionStyle): ReviewCaptionStyle {
  const result = { ...style };
  if (result.font && !isPortableLibraryFont(result.font)) delete result.font;
  return result;
}

export function publicCaptionTracks({ captions, text }: CaptionFields): CaptionFields {
  const visible: CaptionFields = {};
  if (captions) visible.captions = { ...captions, style: publicCaptionStyle(captions.style) };
  if (text) {
    visible.text = {
      ...text,
      fragments: text.fragments.map((cue) =>
        cue.style?.font ? { ...cue, style: publicCaptionStyle(cue.style) } : cue
      ),
    };
  }
  return visible;
}

export function effectiveCueStyles({ text, captions }: CaptionFields) {
  return new Map(text?.fragments.map((cue) => [cue.id, cue.style ?? captions?.style]));
}

function restoreCaptionFont(previous?: ReviewCaptionStyle, next?: ReviewCaptionStyle) {
  if (!next) return;
  if (next.font && !isPortableLibraryFont(next.font)) throw Error('protected-field');
  if (!next.font && previous?.font && !isPortableLibraryFont(previous.font))
    next.font = previous.font;
}

export function readTrackValue(root: unknown, path: Path): unknown {
  let item = root;
  for (const key of path) {
    if (Array.isArray(item)) item = item[position(item, key)];
    else if (isPlainRecord(item) && Object.hasOwn(item, field(key))) item = item[field(key)];
    else throw new Error('missing-field');
  }
  return item;
}

type ExplicitEdges = WeakMap<object, string[]>;

// Remember the resolved object so later list inserts cannot redirect a numeric path.
function rememberEdge(edges: ExplicitEdges | undefined, target: object, name: string) {
  if (!edges || (name !== 'start' && name !== 'end' && name !== 'timelineStart')) return;
  const fields = edges.get(target) ?? ['start', 'end', 'timelineStart'];
  if (!fields.includes(name)) fields.push(name);
  edges.set(target, fields);
}

function changeValue(root: unknown, { path, action, value }: Patch, edges?: ExplicitEdges) {
  if ((action === 'remove') !== (value === undefined)) throw new Error('invalid-value');
  const parent = readTrackValue(root, path.slice(0, -1));
  const key = path.at(-1)!;
  if (action === 'merge') {
    const target = readTrackValue(parent, [key]);
    if (!isPlainRecord(target) || !isPlainRecord(value)) throw new Error('object-required');
    for (const [name, next] of Object.entries(value)) {
      target[field(name)] = next;
      rememberEdge(edges, target, name);
    }
  } else if (action === 'insert') {
    if (Array.isArray(parent) && typeof key === 'number' && key <= parent.length)
      parent.splice(key, 0, value);
    else {
      const list = readTrackValue(parent, [key]);
      if (!Array.isArray(list)) throw new Error('list-required');
      list.push(value);
    }
  } else if (Array.isArray(parent)) {
    const index = position(parent, key);
    if (action === 'remove') parent.splice(index, 1);
    else parent[index] = value;
  } else if (isPlainRecord(parent)) {
    const name = field(key);
    if (action === 'remove') {
      if (!Object.hasOwn(parent, name)) throw new Error('missing-field');
      delete parent[name];
    } else {
      parent[name] = value;
      rememberEdge(edges, parent, name);
    }
  } else throw new Error('invalid-path');
}

export class TrackChangeError extends Error {
  readonly change: number;
  constructor(change: number, cause: Error) {
    super(cause.message, { cause });
    this.change = change;
  }
}

export function patchTrackValue(
  root: unknown,
  changes: Patch[],
  audioRoot = false,
  onChain?: (change: Patch) => void
) {
  return applyTrackChanges(structuredClone(root), changes, audioRoot, onChain);
}

function applyTrackChanges(
  result: unknown,
  changes: Patch[],
  audioRoot: boolean,
  onChain?: (change: Patch) => void,
  edges?: ExplicitEdges
) {
  for (const [index, change] of structuredClone(changes).entries()) {
    try {
      // A new document omits unity gains. Materialize only the requested mix parent.
      const path = change.path;
      const parent = path.at(-2);
      if (
        change.action === 'set' &&
        (parent === 'laneVolumes' || parent === 'roleModes' || parent === 'roleProcessing') &&
        isPlainRecord(result)
      ) {
        const audio =
          audioRoot && path.length === 2
            ? result
            : path.length === 3 && path[0] === 'audio'
              ? result['audio']
              : undefined;
        if (isPlainRecord(audio) && !Object.hasOwn(audio, parent))
          audio[parent] = parent === 'laneVolumes' ? { voiceover: 1, music: 1 } : {};
      }
      if (
        change.action === 'set' &&
        (parent === 'roleProcessing' || path.at(-1) === 'audioProcessing') &&
        isPlainRecord(change.value) &&
        !Object.hasOwn(change.value, 'version')
      ) {
        const resolved = { ...change, value: expandAudioProcessing(change.value) };
        onChain?.(structuredClone(resolved));
        changeValue(result, resolved);
      } else {
        changeValue(result, change, edges);
        if (change.action === 'remove') onChain?.(change);
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new TrackChangeError(index, error);
    }
  }
  return result;
}

// A property edit cannot grant access to new media or an effect from another project.
function references(value: unknown, ids = new Set<string>()) {
  if (Array.isArray(value)) for (const item of value) references(item, ids);
  else if (isPlainRecord(value))
    for (const [key, item] of Object.entries(value)) {
      if (key === 'assetId' && typeof item === 'string') ids.add(item);
      else references(item, ids);
    }
  return ids;
}

function resourceIds(content: QuickEditAdvancedContent) {
  const { audio, background, sourceStyles, webcam, watermark, presentation } = content;
  return references([audio, background, sourceStyles, webcam, watermark, presentation]);
}

// The parser already checked row identities. Only permute raw rows so the final
// comparison still rejects extra fields, missing entries and changed values.
function alignParsedRows(raw: unknown, parsed: unknown, field: string) {
  if (!isPlainRecord(raw) || !isPlainRecord(parsed)) return;
  const before = raw[field],
    after = parsed[field];
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return;
  function identity(row: unknown) {
    if (!isPlainRecord(row)) return;
    const ref = row['ref'];
    return field === 'actionAudio' && isPlainRecord(ref)
      ? JSON.stringify([ref['kind'], ref['id']])
      : row['id'];
  }
  const positions = new Map(after.map((row, i) => [identity(row), i]));
  const ordered: unknown[] = [];
  for (const row of before) {
    const index = positions.get(identity(row));
    if (index === undefined || index in ordered) return;
    ordered[index] = row;
  }
  raw[field] = ordered;
}

function canonicalizeColors(raw: unknown, parsed: unknown) {
  if (raw === parsed) return;
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    raw.forEach((value, i) => canonicalizeColors(value, parsed[i]));
  } else if (isPlainRecord(raw) && isPlainRecord(parsed)) {
    for (const [key, value] of Object.entries(raw)) {
      if (key === 'gradient') alignParsedRows(value, parsed[key], 'stops');
      if (
        /color$/i.test(key) &&
        typeof value === 'string' &&
        (value.length === 7 || value.length === 9) &&
        /^#[a-f0-9]+$/i.test(value) &&
        normalizePaintColor(value) === parsed[key]
      )
        raw[key] = parsed[key];
      else if (typeof value === 'object') canonicalizeColors(value, parsed[key]);
    }
  }
}

function checkFocusPose(previous: CameraSpatialSettings | undefined, next: CameraSpatialSettings) {
  if (!next.depthOfField?.enabled) return;
  const prior = previous?.depthOfField?.enabled ? previous : undefined;
  const blur = next.perspective?.camera?.blur;
  const endBlur = next.spatialMotion?.enabled && next.spatialMotion.end.camera?.blur;
  if (
    (blur && prior?.perspective?.camera?.blur !== blur) ||
    (endBlur &&
      (!prior?.spatialMotion?.enabled || prior.spatialMotion.end.camera?.blur !== endBlur))
  )
    throw new Error('conflicting-camera-focus');
}

/** Validate the final poses by identity for all addressing forms, including edits through a parent. */
function checkFocusChanges(
  before: QuickEditAdvancedContent['zoom'],
  after: QuickEditAdvancedContent['zoom'],
  copies?: ReadonlyMap<string, string>
) {
  const regions = new Map(before.regions.map((region) => [region.id, region]));
  for (const region of after.regions) {
    if (region.effect !== '3d') continue;
    const previous = regions.get(copies?.get(region.id) ?? region.id);
    checkFocusPose(previous, region);
    if (!region.keys?.length) continue;
    const keys = new Map(previous?.keys?.map((key) => [key.id, key]));
    for (const key of region.keys) {
      if (key.family !== '3d') continue;
      const prior = keys.get(copies?.get(key.id) ?? key.id);
      checkFocusPose(prior?.family === '3d' ? prior : undefined, key);
    }
  }
}

type EditClock = { duration: number; edits: ReviewDocument['edits']; audioStartExplicit?: boolean };

function bindPatchedAudio(
  content: QuickEditAdvancedContent,
  candidate: unknown,
  clock: EditClock,
  edges: ExplicitEdges,
  copies?: ReadonlyMap<string, string>
) {
  if (!isPlainRecord(candidate) || !isPlainRecord(candidate['audio'])) return;
  const audio = candidate['audio'];
  const budget = audioBindingBudget();
  let map: readonly ReviewTimeSegment[] | undefined;
  let segments: ReviewTimeSegment[] | undefined;
  for (const lane of ['music', 'voiceover'] as const) {
    const clips = audio[lane];
    if (!Array.isArray(clips)) continue;
    const originals = new Map(content.audio[lane].map((c) => [c.id, c]));
    for (const raw of clips) {
      if (!isPlainRecord(raw) || typeof raw['id'] !== 'string') continue;
      const previous = originals.get(copies?.get(raw['id']) ?? raw['id']);
      const binding = raw['binding'];
      // Object moves derive a new anchor only after the caller's patch has passed validation.
      if (
        lane === 'voiceover' &&
        clock.audioStartExplicit &&
        previous?.sourceAnchor &&
        binding !== 'timeline'
      ) {
        const requested = raw['timelineStart'];
        if (typeof requested === 'number' && requested !== previous.timelineStart) {
          if (requested < 0 || requested > clock.duration) throw Error('invalid-range');
          const moved = moveQuickEditAudioClip(
            previous,
            requested,
            clock.duration,
            content.audio.voiceoverSegments
          );
          raw['sourceAnchor'] = moved.sourceAnchor;
          raw['timelineStart'] = moved.timelineStart;
        }
      }
      if (
        !previous ||
        binding === (previous.binding ?? 'recording') ||
        (binding !== 'timeline' && binding !== 'recording')
      )
        continue;
      segments ??= buildReviewTimeMap(clock.duration, clock.edits);
      map ??= buildReviewAudioTimeMap(clock.duration, clock.edits, segments) ?? segments;
      const start = raw['timelineStart'];
      if (typeof start !== 'number' || !Number.isFinite(start) || start < 0)
        throw Error('invalid-track');
      const duration = raw['duration'];
      const tempo = raw['tempo'] ?? 1;
      if (
        typeof duration !== 'number' ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        typeof tempo !== 'number' ||
        !Number.isFinite(tempo) ||
        tempo < audioClipFields.tempo.min ||
        tempo > audioClipFields.tempo.max
      )
        throw Error('invalid-track');
      const explicit =
        clock.audioStartExplicit ?? edges.get(raw)?.includes('timelineStart') ?? true;
      const changed = bindReviewAudioClip(
        binding === 'recording' ? { ...previous, duration, tempo } : previous,
        binding,
        map,
        lane,
        explicit ? start : undefined,
        budget
      );
      for (const field of [
        'sourceAnchor',
        'freezePlacement',
        'dormant',
        'timeDomain',
        'timelineStart',
      ] as const) {
        if (changed[field] === undefined) delete raw[field];
        else raw[field] = changed[field];
      }
      if (changed.sourceAnchor || changed.freezePlacement) audio['voiceoverSegments'] ??= segments;
    }
  }
}

function refitPatchedVoiceovers(
  content: QuickEditAdvancedContent,
  candidate: unknown,
  clock: EditClock,
  copies?: ReadonlyMap<string, string>
) {
  if (!isPlainRecord(candidate) || !isPlainRecord(candidate['audio'])) return;
  const clips: unknown = candidate['audio']['voiceover'];
  if (!Array.isArray(clips)) return;
  const held = new Map(
    content.audio.voiceover.filter((c) => c.freezePlacement).map((c) => [c.id, c])
  );
  if (!held.size) return;
  let display: ReturnType<typeof heldVoiceoverDisplay> | undefined;
  for (const clip of clips) {
    if (!isPlainRecord(clip) || typeof clip['id'] !== 'string') continue;
    const previous = held.get(copies?.get(clip['id']) ?? clip['id']);
    if (!previous || clip['binding'] === 'timeline') continue;
    const tempo = clip['tempo'] === undefined ? 1 : clip['tempo'];
    if (
      tempo === (previous.tempo ?? 1) ||
      typeof tempo !== 'number' ||
      !Number.isFinite(tempo) ||
      tempo < audioClipFields.tempo.min ||
      tempo > audioClipFields.tempo.max
    )
      continue;
    if (!equalAdvancedContentValue(clip['freezePlacement'], previous.freezePlacement)) continue;
    const duration = clip['duration'];
    if (
      typeof duration !== 'number' ||
      !Number.isFinite(duration) ||
      duration < audioClipFields.duration.min ||
      duration > audioClipFields.duration.max
    )
      continue;
    if (clip['timelineStart'] !== previous.timelineStart) throw Error('conflicting-voice-timing');
    display ??= heldVoiceoverDisplay(clock.duration, clock.edits);
    const fitted = refitHeldAudioPlacement({ ...previous, tempo, duration }, display);
    if (!fitted) throw Error('invalid-track');
    clip['timelineStart'] = fitted.timelineStart;
    clip['freezePlacement'] = fitted.freezePlacement;
  }
}

const cueMetadata = [
  'revision',
  'timingRevision',
  'originalText',
  'alignment',
  'words',
  'sourceAnchor',
  'origin',
  'origins',
  'derivedFrom',
  'variantId',
] as const;

export function isCueMetadata(field: string) {
  return cueMetadata.some((key) => key === field);
}

// Recompute derived fields before validation. The old word times can fall outside a new range.
function updatePatchedCues(
  content: QuickEditAdvancedContent,
  candidate: unknown,
  copies?: ReadonlyMap<string, string>
) {
  if (!isPlainRecord(candidate) || !isPlainRecord(candidate['text'])) return;
  const fragments: unknown = candidate['text']['fragments'];
  if (!Array.isArray(fragments)) return;
  const originals = new Map(content.text?.fragments.map((c) => [c.id, c]));
  for (const raw of fragments) {
    if (!isPlainRecord(raw) || typeof raw['id'] !== 'string') continue;
    const id = raw['id'];
    const { text, start, end, timeDomain } = raw;
    if (
      typeof text !== 'string' ||
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      (timeDomain !== 'result' && timeDomain !== 'source')
    )
      throw Error('invalid-track');
    let current = originals.get(copies?.get(id) ?? id);
    if (!current) {
      const created = addReviewTextFragment(createReviewTextDocument(), {
        id,
        text,
        start,
        end,
        timeDomain,
      });
      if (!created.ok) throw Error('invalid-track');
      current = created.document.fragments[0]!;
    }
    for (const field of cueMetadata) {
      if (!equalAdvancedContentValue(current[field], raw[field])) throw Error('protected-field');
    }
    if (
      current.text === text &&
      current.start === start &&
      current.end === end &&
      current.timeDomain === timeDomain
    )
      continue;
    const edit = editReviewTextFragment({ version: 1, fragments: [current] }, current.id, {
      text,
      start,
      end,
      timeDomain,
    });
    if (!edit.ok) throw Error('invalid-track');
    const updated = edit.document.fragments[0]!;
    for (const key of cueMetadata) {
      if (updated[key] === undefined) delete raw[key];
      else raw[key] = updated[key];
    }
  }
}

function checkTakeSnapshots(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  copies?: ReadonlyMap<string, string>
) {
  for (const lane of ['music', 'voiceover'] as const) {
    const snapshots = new Map(before.audio[lane].map((clip) => [clip.id, clip.textSnapshot]));
    for (const clip of after.audio[lane]) {
      if (
        !equalAdvancedContentValue(
          clip.textSnapshot,
          snapshots.get(copies?.get(clip.id) ?? clip.id)
        )
      )
        throw Error('protected-field');
    }
  }
}

/** Use projected boundaries when a patch changes just one edge of an anchored region. */
export function placePatchedFocus(
  current: QuickEditAdvancedContent['zoom']['regions'][number],
  raw: Record<string, unknown>,
  segments: readonly ReviewTimeSegment[],
  explicit?: readonly string[]
) {
  const startChanged = raw['start'] !== current.start || explicit?.includes('start');
  const endChanged = raw['end'] !== current.end || explicit?.includes('end');
  const binding = raw['binding'] ?? 'recording';
  const rebind = binding !== (current.binding ?? 'recording');
  if (binding !== 'timeline' && binding !== 'recording') throw Error('invalid-track');
  if (!startChanged && !endChanged && !rebind) return;
  const slices = startChanged && endChanged ? [] : projectReviewFocus([current], segments);
  const start = startChanged ? raw['start'] : (slices[0]?.start ?? current.start);
  const end = endChanged ? raw['end'] : (slices.at(-1)?.end ?? current.end);
  if (typeof start !== 'number' || typeof end !== 'number') throw Error('invalid-range');
  const moved = rebind
    ? bindReviewFocus(current, binding, segments, {
        ...(startChanged ? { start } : {}),
        ...(endChanged ? { end } : {}),
      })
    : placeReviewFocus(current, { start, end }, segments);
  if (!moved) throw Error('invalid-range');
  delete raw['sourceAnchor'];
  delete raw['visualAnchor'];
  delete raw['dormant'];
  raw['timeDomain'] = moved.timeDomain;
  raw['start'] = moved.start;
  raw['end'] = moved.end;
  if (moved.visualAnchor) raw['visualAnchor'] = moved.visualAnchor;
  if (equalAdvancedContentValue(current.enter, raw['enter'])) raw['enter'] = moved.enter;
  if (equalAdvancedContentValue(current.exit, raw['exit'])) raw['exit'] = moved.exit;
}

export function placePatchedGraphic(
  clip: ReviewShapeClip | ReviewAnnotationTextClip,
  raw: Record<string, unknown>,
  segments: readonly ReviewTimeSegment[],
  fields: readonly string[]
) {
  const next = placeReviewGraphic(
    clip,
    raw['binding'] === undefined ? 'recording' : raw['binding'],
    segments,
    {
      ...(fields.includes('start') || raw['start'] !== clip.start ? { start: raw['start'] } : {}),
      ...(fields.includes('end') || raw['end'] !== clip.end ? { end: raw['end'] } : {}),
    }
  );
  if (!next) throw Error('invalid-range');
  delete raw['visualAnchor'];
  Object.assign(raw, next);
  if (clip.binding === undefined && raw['binding'] === 'recording' && !fields.includes('binding'))
    delete raw['binding'];
  if (!clip.visualAnchor && clip.binding !== 'timeline') delete raw['visualAnchor'];
  if ('kind' in clip) Object.assign(raw, movedRectangle(clip, raw));
}

function placeTrackGraphics(
  content: QuickEditAdvancedContent,
  lane: Record<string, unknown>,
  clock: EditClock,
  edges: ExplicitEdges
) {
  let map: ReviewTimeSegment[] | undefined;
  for (const name of ['shapeClips', 'textClips'] as const) {
    const rows = lane[name];
    const previous = content.annotationEffects?.[name];
    if (!Array.isArray(rows) || !previous) continue;
    const originals = new Map(previous.map((c) => [c.id, c]));
    for (const row of rows) {
      if (!isPlainRecord(row) || typeof row['id'] !== 'string') continue;
      const clip = originals.get(row['id']);
      const fields = edges.get(row);
      if (
        !clip ||
        (!fields?.length &&
          row['binding'] === clip.binding &&
          row['start'] === clip.start &&
          row['end'] === clip.end)
      )
        continue;
      map ??= buildReviewTimeMap(clock.duration, clock.edits);
      placePatchedGraphic(clip, row, map, fields ?? ['start', 'end']);
    }
  }
}

function placeTrackFocus(
  content: QuickEditAdvancedContent,
  candidate: unknown,
  clock: EditClock,
  edges: ExplicitEdges
) {
  if (!isPlainRecord(candidate) || !isPlainRecord(candidate['zoom'])) return;
  const regions: unknown = candidate['zoom']['regions'];
  if (!Array.isArray(regions)) return;
  const originals = new Map(content.zoom.regions.map((item) => [item.id, item]));
  let map: ReviewTimeSegment[] | undefined;
  for (const raw of regions) {
    if (!isPlainRecord(raw) || typeof raw['id'] !== 'string') continue;
    const current = originals.get(raw['id']);
    const fields = edges.get(raw);
    if (
      !current ||
      (!fields?.length &&
        raw['binding'] === current.binding &&
        raw['start'] === current.start &&
        raw['end'] === current.end)
    )
      continue;
    map ??= buildReviewTimeMap(clock.duration, clock.edits);
    placePatchedFocus(current, raw, map, fields ?? ['start', 'end']);
  }
}

/** A patch can move or copy an item. Only the placement code below can replace its
 * captured clock. Check the original identities, including edits through a parent. */
function protectCapturedClocks(
  before: unknown,
  after: unknown,
  copies?: ReadonlyMap<string, string>
) {
  if (Array.isArray(after)) {
    const old: unknown[] = Array.isArray(before) ? before : [];
    const byId = new Map<string, unknown>();
    for (const entry of old)
      if (isPlainRecord(entry) && typeof entry['id'] === 'string') byId.set(entry['id'], entry);
    for (const [index, entry] of after.entries()) {
      const id = isPlainRecord(entry) && typeof entry['id'] === 'string' ? entry['id'] : undefined;
      protectCapturedClocks(id ? byId.get(copies?.get(id) ?? id) : old[index], entry, copies);
    }
    return;
  }
  if (!isPlainRecord(after)) return;
  const previous = isPlainRecord(before) ? before : {};
  const hasMotion = (rows: unknown) =>
    Array.isArray(rows) && rows.some((row) => isPlainRecord(row) && 'ramp' in row);
  for (const field of [
    'visualAnchor',
    'transitionAnchor',
    'sourceAnchor',
    'voiceoverSegments',
    'freezePlacement',
  ]) {
    if (
      (hasMotion(previous[field]) || hasMotion(after[field])) &&
      !equalAdvancedContentValue(previous[field], after[field])
    )
      throw Error('protected-field');
  }
  for (const [key, value] of Object.entries(after))
    if (value && typeof value === 'object') protectCapturedClocks(previous[key], value, copies);
}

export function patchTrackContent(
  content: QuickEditAdvancedContent,
  changes: Patch[],
  copies?: ReadonlyMap<string, string>,
  clock?: EditClock,
  unlinkShapeId?: string
) {
  const focus = clock && changes.some((c) => c.path[0] === 'zoom');
  const audio = clock && changes.some((c) => c.path[0] === 'audio');
  const edges = new WeakMap<object, string[]>();
  const captionEdit = changes.some(
    (change) => change.path[0] === 'captions' || change.path[0] === 'text'
  );
  const draft = structuredClone(
    captionEdit ? { ...content, ...publicCaptionTracks(content) } : content
  );
  // Only original rows can omit a boundary. A replacement keeps both edges across later patches.
  const graphics = clock && changes.some((c) => c.path[0] === 'annotationEffects');
  if (graphics)
    for (const rows of [draft.annotationEffects?.shapeClips, draft.annotationEffects?.textClips])
      for (const row of rows ?? []) edges.set(row, []);
  if (focus) for (const region of draft.zoom.regions) edges.set(region, []);
  if (audio)
    for (const lane of [draft.audio.voiceover, draft.audio.music])
      for (const clip of lane) edges.set(clip, []);
  const candidate = applyTrackChanges(draft, changes, false, undefined, edges);
  if (clock && isPlainRecord(candidate))
    for (const key of new Set(changes.map((change) => change.path[0]))) {
      if (typeof key === 'string')
        protectCapturedClocks(Reflect.get(content, key), candidate[key], copies);
    }
  if (clock && focus) placeTrackFocus(content, candidate, clock, edges);
  if (changes.some((c) => c.path[0] === 'text')) updatePatchedCues(content, candidate, copies);
  if (clock && audio) {
    bindPatchedAudio(content, candidate, clock, edges, copies);
    refitPatchedVoiceovers(content, candidate, clock, copies);
  }
  if (isPlainRecord(candidate) && isPlainRecord(candidate['annotationEffects'])) {
    const lane = candidate['annotationEffects'];
    if (graphics && clock) placeTrackGraphics(content, lane, clock, edges);
    if (Array.isArray(lane['textClips']) && content.annotationEffects?.shapeClips) {
      const remaining = new Set(
        Array.isArray(lane['shapeClips'])
          ? lane['shapeClips'].filter(isPlainRecord).map((c) => c['id'])
          : []
      );
      const removed = new Set(
        content.annotationEffects.shapeClips.filter((c) => !remaining.has(c.id)).map((c) => c.id)
      );
      const parents = new Map(
        content.annotationEffects.textClips?.map((clip) => [clip.id, clip.parent?.id])
      );
      for (const clip of lane['textClips']) {
        if (!isPlainRecord(clip)) continue;
        const previous = typeof clip['id'] === 'string' ? parents.get(clip['id']) : undefined;
        if (previous && removed.has(previous) && previous !== unlinkShapeId)
          throw new Error('shape-has-titles');
        if (!isPlainRecord(clip['parent'])) continue;
        const id = clip['parent']['id'];
        if (typeof id === 'string' && removed.has(id)) {
          if (id !== unlinkShapeId) throw new Error('shape-has-titles');
          delete clip['parent'];
          clip['clipToBox'] = true;
        }
      }
    }
    if (Array.isArray(lane['shapeClips']) && !lane['shapeClips'].length) delete lane['shapeClips'];
    if (Array.isArray(lane['textClips']) && !lane['textClips'].length) delete lane['textClips'];
    const groups = content.annotationEffects?.graphicGroups;
    if (
      groups?.length &&
      changes.some(
        (change) => change.action === 'remove' && change.path[0] === 'annotationEffects'
      ) &&
      equalAdvancedContentValue(lane['graphicGroups'], groups)
    ) {
      const removed = new Set(groups.flatMap((group) => group.members));
      for (const list of [lane['shapeClips'], lane['textClips'], lane['instances']])
        if (Array.isArray(list))
          for (const clip of list)
            if (isPlainRecord(clip) && typeof clip['id'] === 'string') removed.delete(clip['id']);
      if (removed.size) {
        const remaining = remainingGraphicGroups(groups, removed);
        if (remaining.length) lane['graphicGroups'] = remaining;
        else delete lane['graphicGroups'];
      }
    }
  }
  const after = loadQuickEditAdvancedContentState(candidate, readSpeedRamps);
  if (after) {
    for (const field of ['clickAnimations', 'keyAnimations', 'actionAudio'])
      if (changes.some((change) => change.path[0] === field))
        alignParsedRows(candidate, after, field);
    canonicalizeColors(candidate, after);
  }
  if (
    !after ||
    after.schemaVersion !== content.schemaVersion ||
    !equalAdvancedContentValue(candidate, after)
  )
    throw new Error('invalid-track');
  if (captionEdit) {
    restoreCaptionFont(content.captions?.style, after.captions?.style);
    const previous = effectiveCueStyles(content);
    for (const cue of after.text?.fragments ?? [])
      restoreCaptionFont(previous.get(copies?.get(cue.id) ?? cue.id), cue.style);
  }
  if (changes.some((change) => change.path[0] === 'annotationEffects')) {
    // An object edit or whole-lane replacement can otherwise turn a cover into a normal shape.
    const protectedShapes = new Map(
      content.annotationEffects?.shapeClips
        ?.filter((clip) => clip.privacy)
        .map((clip) => [clip.id, clip])
    );
    for (const clip of after.annotationEffects?.shapeClips ?? []) {
      const before = protectedShapes.get(copies?.get(clip.id) ?? clip.id);
      if (before && (!clip.privacy || (before.graphicTrack && !clip.graphicTrack)))
        throw Error('protected-field');
    }
  }
  if (changes.some((change) => change.path[0] === 'zoom'))
    checkFocusChanges(content.zoom, after.zoom, copies);
  if (changes.some((c) => c.path[0] === 'audio')) checkTakeSnapshots(content, after, copies);
  const allowed = resourceIds(content);
  for (const ref of resourceIds(after)) if (!allowed.has(ref)) throw new Error('asset-required');
  const snapshots = new Set(content.annotationEffects?.instances.map((item) => item.snapshotId));
  if (after.annotationEffects?.instances.some((item) => !snapshots.has(item.snapshotId)))
    throw new Error('asset-required');
  return after;
}

type Edit = Extract<EditingRequest, { type: 'timeline.edit' }>['edit'];

type SourceSpeed = Extract<ReviewEdit, { kind: 'speed' }>;
type SpeedBounds = { sourceStart: number; sourceEnd: number; holdSeconds: number };

export function sourceSpeedBounds(
  { start, end }: { start: number; end: number },
  edits: readonly ReviewEdit[]
): SpeedBounds {
  let holdSeconds = 0;
  for (const entry of edits) {
    if (entry.kind !== 'freeze' || entry.start < start || entry.start >= end) continue;
    if (
      !edits.some(
        (item) => item.kind === 'cut' && item.start <= entry.start && item.end > entry.start
      )
    )
      holdSeconds += entry.duration;
  }
  return { sourceStart: start, sourceEnd: end, holdSeconds };
}

/** Only the goal and its transition controls can be sent back as an authored change. */
export function speedRampFields(ramp: StoredSpeedRamp, holdSeconds: number) {
  const { curve, inSeconds, outSeconds } = ramp;
  const edges = { curve, inSeconds, outSeconds };
  return ramp.mode === 'duration'
    ? { ...edges, mode: ramp.mode, duration: ramp.windowEnd - ramp.windowStart + holdSeconds }
    : { ...edges, mode: ramp.mode };
}

function speedSetting(motion: SpeedRamp, source: boolean) {
  const { rate } = motion.profile;
  const { inSeconds, outSeconds } = motion.requested;
  const keep =
    (rate !== 1 && (inSeconds > 0 || outSeconds > 0)) || (source && !isReviewSpeedRate(rate));
  return { rate, ...(keep && { ramp: motion.store() }) };
}

/** The command carries one target. Only a trusted projection supplies holds and physical endpoints. */
export function resolveSpeedSetting(
  bounds: SpeedBounds,
  input: { rate?: unknown; ramp?: unknown },
  source: boolean,
  previous?: SpeedRamp
) {
  const { sourceStart, sourceEnd, holdSeconds } = bounds;
  if (input.ramp === undefined) {
    if (!isSequenceRate(input.rate) || (source && !isReviewSpeedRate(input.rate)))
      throw Error('unsupported-rate');
    return { rate: input.rate };
  }
  const parsed = editingSpeedRamp.safeParse(input.ramp);
  if (!parsed.success) throw Error('invalid-speed-ramp');
  const { curve, inSeconds, outSeconds } = parsed.data;
  const { rate } = input;
  const mode = parsed.data.mode;
  if (mode === 'duration' ? rate !== undefined : !isSequenceRate(rate))
    throw Error('invalid-speed-goal');
  const target =
    parsed.data.mode === 'duration'
      ? { mode: parsed.data.mode, duration: parsed.data.duration, holdSeconds }
      : { mode: parsed.data.mode, rate: Number(rate) };
  const edges = { sourceStart, sourceEnd, curve, inSeconds, outSeconds };
  if (previous) {
    const p = previous.profile;
    const sameRange = sourceStart === p.sourceStart && sourceEnd === p.sourceEnd && !p.coverage;
    const sameTarget =
      target.mode === 'duration'
        ? p.seconds + holdSeconds === target.duration
        : p.rate === target.rate;
    if (sameRange && sameTarget) {
      const updated = previous.lock(mode).withCurve(curve);
      if (inSeconds === p.inSeconds && outSeconds === p.outSeconds)
        return speedSetting(updated, source);
      if (inSeconds === p.inSeconds || outSeconds === p.outSeconds) {
        const edge = inSeconds === p.inSeconds ? 'outSeconds' : 'inSeconds';
        const motion = updated.drag(edge, edges[edge]);
        if (motion.profile[edge] !== edges[edge]) throw Error('invalid-speed-ramp');
        return speedSetting(motion, source);
      }
    }
    if (inSeconds === p.inSeconds && outSeconds === p.outSeconds && !p.coverage)
      return speedSetting(
        previous.withCurve(curve).resize(target, { sourceStart, sourceEnd }),
        source
      );
  }
  return speedSetting(SpeedRamp.create(edges, target), source);
}

export type SpeedView = {
  ramp?: ReturnType<typeof speedRampFields>;
  window?: { start: number; end: number };
  requested?: { inSeconds: number; outSeconds: number };
};
type PublicEdit = Exclude<ReviewEdit, SourceSpeed> | (Omit<SourceSpeed, 'ramp'> & SpeedView);
export function publicSpeedEdit(edit: ReviewEdit, edits: ReviewEdit[]): PublicEdit {
  if (edit.kind !== 'speed') return edit;
  const { ramp, ...fields } = edit;
  if (!ramp) return fields;
  const { windowStart: start, windowEnd: end, requested } = ramp;
  return {
    ...fields,
    ramp: speedRampFields(ramp, sourceSpeedBounds(edit, edits).holdSeconds),
    window: { start, end },
    ...(requested && { requested }),
  };
}

function speedPatchInput(edit: SourceSpeed, edits: ReviewEdit[]) {
  if (!edit.ramp) return edit;
  const { holdSeconds } = sourceSpeedBounds(edit, edits);
  return { ...edit, ramp: speedRampFields(edit.ramp, holdSeconds) };
}

function resolveSpeedPatch(
  before: SourceSpeed,
  after: Record<string, unknown>,
  changes: Changes,
  document: ReviewDocument,
  duration: number
) {
  const start = after['start'],
    end = after['end'];
  if (typeof start !== 'number' || typeof end !== 'number') throw Error('invalid-range');
  const rateChanged = changes.some((change) => change.path[0] === 'rate');
  const rampChanged = changes.some((change) => change.path[0] === 'ramp');
  if (!rampChanged && !rateChanged) {
    if (!before.ramp) return;
    if (start === before.start && end === before.end) {
      after['ramp'] = before.ramp;
      return;
    }
    const moved = createReviewSpeed({
      id: before.id,
      previous: before,
      rate: before.rate,
      audio: before.audio,
      selection: { kind: 'range', start, end },
      boundaries: [0, duration],
      snapToKeyframes: false,
      duration,
      edits: [],
    });
    if (moved?.kind !== 'speed' || !moved.ramp) throw Error('invalid-speed-ramp');
    after['ramp'] = moved.ramp;
    after['rate'] = moved.rate;
    return;
  }
  const bounds = sourceSpeedBounds({ start, end }, document.edits);
  const old = before.ramp && SpeedRamp.restore(before.ramp, before.rate, before.start, before.end);
  let ramp = after['ramp'];
  if (ramp === undefined && before.ramp && !rateChanged) {
    const goal =
      before.ramp.mode === 'duration'
        ? {
            mode: 'duration',
            duration: before.ramp.windowEnd - before.ramp.windowStart + bounds.holdSeconds,
          }
        : { mode: 'speed' };
    ramp = { ...goal, curve: before.ramp.curve, inSeconds: 0, outSeconds: 0 };
  }
  const switchOnly =
    changes.some((change) => change.path[0] === 'ramp' && change.path[1] === 'mode') &&
    !changes.some(
      (change) =>
        change.path[0] === 'ramp' && (change.path.length === 1 || change.path[1] === 'duration')
    );
  if (isPlainRecord(ramp) && switchOnly && old) {
    if (ramp['mode'] === 'duration')
      ramp['duration'] = old.window(before.start, before.end).duration + bounds.holdSeconds;
    else delete ramp['duration'];
    if (
      !rateChanged &&
      start === before.start &&
      end === before.end &&
      changes.every((change) => change.path[0] !== 'ramp' || change.path[1] === 'mode')
    ) {
      const accepted = editingSpeedRamp.safeParse(ramp);
      if (!accepted.success) throw Error('invalid-speed-ramp');
      after['ramp'] = old.lock(accepted.data.mode).store(start, end);
      return;
    }
  }
  const byTime = isPlainRecord(ramp) && ramp['mode'] === 'duration';
  if (byTime && rateChanged) throw Error('invalid-speed-goal');
  const goal = resolveSpeedSetting(
    bounds,
    { ramp, rate: byTime ? undefined : after['rate'] },
    true,
    old
  );
  delete after['ramp'];
  Object.assign(after, goal);
}

// A stretched sequence clip can have a non-preset constant rate. Use an equivalent
// zero-edge motion for source-parser admission only, never store it on that clip.
function checkedSequenceInput(edit: unknown) {
  if (
    !isPlainRecord(edit) ||
    edit['kind'] !== 'speed' ||
    'ramp' in edit ||
    !isSequenceRate(edit['rate']) ||
    isReviewSpeedRate(edit['rate'])
  )
    return edit;
  const start = edit['start'],
    end = edit['end'];
  if (typeof start !== 'number' || typeof end !== 'number') throw Error('invalid-range');
  const motion = SpeedRamp.create(
    { sourceStart: start, sourceEnd: end, curve: 'smooth', inSeconds: 0, outSeconds: 0 },
    { mode: 'speed', rate: edit['rate'] }
  );
  return { ...edit, ramp: motion.store() };
}
function constantEdit(edit: ReviewEdit | null) {
  if (edit?.kind !== 'speed') return edit;
  const { ramp: _ramp, ...constant } = edit;
  return constant;
}

export function planExistingEdit(
  document: ReviewDocument,
  duration: number,
  edit: Extract<Edit, { kind: 'delete' | 'update' | 'duplicate' | 'overlay' }>
) {
  const target = edit.kind === 'overlay' ? edit.lane : 'edit';
  const items = target === 'canvasComment' ? document.canvasComments : document.edits;
  const key =
    target === 'edit' && edit.id?.startsWith('edits/@')
      ? edit.id.slice(7).replaceAll('~1', '/').replaceAll('~0', '~')
      : edit.id;
  const before = items.find((item) => item.id === key) ?? null;
  if (edit.id && !before) throw new Error('missing-item');
  const id = edit.kind === 'duplicate' ? crypto.randomUUID() : (before?.id ?? crypto.randomUUID());
  const after =
    edit.kind === 'overlay'
      ? edit.value && { ...edit.value, id }
      : edit.kind === 'delete'
        ? null
        : patchTrackValue(
            before && 'kind' in before && before.kind === 'speed'
              ? speedPatchInput(before, document.edits)
              : before,
            edit.changes
          );
  if (
    (edit.kind === 'duplicate' || edit.kind === 'update') &&
    isPlainRecord(after) &&
    before &&
    'kind' in before
  ) {
    if (after['id'] !== before.id) throw Error('invalid-item');
    after['id'] = id;
    if (before.kind === 'speed') resolveSpeedPatch(before, after, edit.changes, document, duration);
    const touched = new Set(edit.changes.map((c) => c.path[0]));
    if (before.kind === 'freeze' && touched.has('start') && !touched.has('end'))
      after['end'] = after['start'];
    for (const [edge, requested] of [
      ['start', 'requestedStart'],
      ['end', 'requestedEnd'],
    ] as const) {
      if (before[edge] !== after[edge] && !touched.has(requested)) after[requested] = after[edge];
    }
  }
  if (target === 'edit') normalizeEditScope(after);
  const previousEdit = edit.kind === 'duplicate' ? null : before;
  const checkedBefore = document.sequence ? checkedSequenceInput(previousEdit) : previousEdit;
  const checkedAfter = document.sequence ? checkedSequenceInput(after) : after;
  const operation = parseReviewOperation(
    {
      id: crypto.randomUUID(),
      at: Date.now(),
      target,
      before: checkedBefore,
      after: checkedAfter,
    },
    duration,
    'retained',
    readSpeedRamps
  );
  if (
    !operation ||
    !('after' in operation) ||
    !equalAdvancedContentValue(operation.after, checkedAfter)
  )
    throw new Error('invalid-item');
  if (operation.target === 'edit' && operation.after) {
    const next = operation.after;
    const previous = before && 'kind' in before ? before : null;
    if (!previous || next.kind !== previous.kind) throw new Error('invalid-kind');
    if (
      next.kind === 'freeze' &&
      previous.kind === 'freeze' &&
      (next.frameTime !== previous.frameTime || next.frameDuration !== previous.frameDuration)
    )
      throw new Error('invalid-frame');
  }
  if (operation.target === 'edit' && (checkedAfter !== after || checkedBefore !== previousEdit)) {
    return {
      id,
      previous: before,
      operation: {
        ...operation,
        before: checkedBefore === previousEdit ? operation.before : constantEdit(operation.before),
        after: checkedAfter === after ? operation.after : constantEdit(operation.after),
      },
    };
  }
  return { id, operation, previous: before };
}

/** The parser stores whole-scene scope by omission. Only canonicalize this explicit alias on a private patch. */
export function normalizeEditScope(edit: unknown) {
  if (!isPlainRecord(edit)) return;
  const effect =
    edit['kind'] === 'cut'
      ? edit['transition']
      : edit['kind'] === 'transition'
        ? edit['effect']
        : null;
  if (isPlainRecord(effect) && effect['scope'] === 'scene') delete effect['scope'];
}
