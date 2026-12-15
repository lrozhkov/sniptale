import { expandAudioProcessing } from '../audio/effects/catalog';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { EditingOperation, EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import type { CameraSpatialSettings } from '../project/motion/spatial';
import { heldVoiceoverDisplay, refitHeldAudioPlacement } from './held-audio-edit';
import { audioClipFields, type QuickEditAdvancedContent } from './advanced/types';
import { placeReviewGraphic, movedRectangle } from './annotation-effects/shape';
import type { ReviewShapeClip, ReviewAnnotationTextClip } from './annotation-effects/types';
import { equalAdvancedContentValue } from './document';
import type { ReviewDocument } from './types';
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
  const draft = structuredClone(content);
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
  }
  const after = loadQuickEditAdvancedContentState(candidate);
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
        : patchTrackValue(before, edit.changes);
  if (
    (edit.kind === 'duplicate' || edit.kind === 'update') &&
    isPlainRecord(after) &&
    before &&
    'kind' in before
  ) {
    if (after['id'] !== before.id) throw Error('invalid-item');
    after['id'] = id;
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
  const operation = parseReviewOperation(
    {
      id: crypto.randomUUID(),
      at: Date.now(),
      target,
      before: edit.kind === 'duplicate' ? null : before,
      after,
    },
    duration
  );
  if (!operation || !('after' in operation) || !equalAdvancedContentValue(operation.after, after))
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
