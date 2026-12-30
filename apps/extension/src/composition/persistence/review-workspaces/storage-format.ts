import { sequenceDuration } from '../../../features/video/review/montage/clock';
import { reviewHistoryContent } from '../../../features/video/review/history-value';
import { collectSequenceReferences } from '../../../features/video/review/montage/references';
import type { ReviewSequence } from '../../../features/video/review/montage/model';
import {
  usesCameraLens,
  usesFocusSpeed,
} from '../../../features/video/project/motion/focus-keyframes';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  applyReviewOperation,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
} from '../../../features/video/review/document';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import {
  hasReviewCaptionMargins,
  hasReviewLibraryFonts,
  loadQuickEditAdvancedState,
  supportsAdvancedSchema,
  usesGraphicGroupsSchema,
} from '../../../features/video/review/advanced/validation';
import {
  deriveReviewAnnotationEffectSchemaDescriptor,
  parseReviewAnnotationEffectSchemaDescriptors,
  type ReviewAnnotationEffectSchemaDescriptor,
} from '../../../features/video/review/annotation-effects/validation';
import {
  reviewOperationEncodedBytes,
  type ReviewOperationLifetime,
} from '../../../features/video/review/validation';
import type { ReviewDocument, ReviewOperation } from '../../../features/video/review/types';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { rowReferenceKey } from '../infrastructure/indexed-db/row-index-contract';
import { collectReviewAssetReferences } from './asset-refs';
import {
  isRampStorageVersion,
  type RampWorkspace,
  type VideoWorkspace,
  type VideoWorkspaceLastDeltaReceipt,
  type VideoWorkspaceStorageFormatVersion,
  type VideoWorkspaceTyping,
} from './contracts';
import { compactVideoWorkspaceHistory, sameReviewWorkspaceValue } from './history-retention';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  getAdmittedVideoWorkspaceDocument,
  inspectVideoWorkspace,
  type RampWorkspaceInspection,
} from './parser';

const EMPTY_ADVANCED_FOR_REFS = createQuickEditAdvancedState();

/** Strictly validates mutable UI metadata using the existing advanced-state owner. */
export function parseWorkspaceUiState(value: unknown): VideoWorkspace['advanced']['ui'] | null {
  return loadQuickEditAdvancedState({ ...EMPTY_ADVANCED_FOR_REFS, ui: value })?.ui ?? null;
}

export function projectAssetRowKeys(refs: ReadonlySet<string>): string[] {
  const keys = new Set<string>();
  for (const ref of refs) {
    if (ref.startsWith('project-asset:'))
      keys.add(rowReferenceKey('project-asset', ref.slice('project-asset:'.length)));
  }
  return [...keys];
}

/** Exact encoded history byte sum matching retention compaction policy. */
export function computeWorkspaceHistoryBytes(history: readonly ReviewOperation[]): number {
  let bytes = 0;
  for (const operation of history) bytes += reviewOperationEncodedBytes(operation) + 1;
  return bytes;
}

/** Per-row project-asset reference counts across ordinal -2 (format 7), baseline (ordinal 0), and positive op rows. */
export function computeWorkspaceReferenceCounts(
  workspace: Pick<VideoWorkspace, 'advanced' | 'baseline' | 'history' | 'effectSnapshots'>,
  separateEffectSnapshotsRow = true
): Record<string, number> {
  const counts: Record<string, number> = {};
  const addKeys = (keys: readonly string[]) => {
    for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
  };
  const recoveryV1 = workspace.advanced.recoveryV1;
  addKeys(
    projectAssetRowKeys(
      collectReviewAssetReferences({
        advanced:
          recoveryV1 === undefined
            ? EMPTY_ADVANCED_FOR_REFS
            : { ...EMPTY_ADVANCED_FOR_REFS, recoveryV1 },
        ...(workspace.baseline ? { baseline: workspace.baseline } : {}),
        history: [],
        ...(!separateEffectSnapshotsRow && workspace.effectSnapshots !== undefined
          ? { effectSnapshots: workspace.effectSnapshots }
          : {}),
      })
    )
  );
  if (separateEffectSnapshotsRow && workspace.effectSnapshots !== undefined) {
    addKeys(
      projectAssetRowKeys(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_FOR_REFS,
          history: [],
          effectSnapshots: workspace.effectSnapshots,
        })
      )
    );
  }
  for (const operation of workspace.history) {
    if (
      operation.target !== 'advancedContent' &&
      operation.target !== 'sequence' &&
      operation.target !== 'timelineDeleteBatch' &&
      operation.target !== 'timelineInsertBatch'
    )
      continue;
    addKeys(
      projectAssetRowKeys(
        collectReviewAssetReferences({
          advanced: EMPTY_ADVANCED_FOR_REFS,
          history: [operation],
        })
      )
    );
  }
  return counts;
}

/** Per-row annotation effect snapshot reference counts across baseline (ordinal 0) and positive op rows. */
export function computeWorkspaceEffectSnapshotReferenceCounts(
  workspace: Pick<VideoWorkspace, 'advanced' | 'baseline' | 'history'>
): Record<string, number> {
  const counts: Record<string, number> = {};
  const addIds = (ids: ReadonlySet<string>) => {
    for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
  };
  const baselineIds = new Set<string>();
  for (const instance of (workspace.baseline?.advancedContent ?? workspace.advanced)
    .annotationEffects?.instances ?? []) {
    baselineIds.add(instance.snapshotId);
  }
  addIds(baselineIds);
  for (const operation of workspace.history) {
    const content = reviewHistoryContent(operation);
    if (!content) continue;
    const rowIds = new Set<string>();
    for (const instance of content.before.annotationEffects?.instances ?? []) {
      rowIds.add(instance.snapshotId);
    }
    for (const instance of content.after.annotationEffects?.instances ?? []) {
      rowIds.add(instance.snapshotId);
    }
    addIds(rowIds);
  }
  return counts;
}

const TYPING_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function canonicalReviewJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalReviewJson(item))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalReviewJson(v)}`).join(',')}}`;
}

/** Sync deterministic canonical SHA-256 digest binding the Format 6 ordinal -1 row to its head. */
export function computeReviewDocumentDigest(document: unknown): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonicalReviewJson(document))));
}

/** Bind the replay to the stored schema before comparing immutable row evidence. */
export function reviewDocumentAtStoredSchema(
  raw: unknown,
  parsed: ReviewDocument,
  reader?: RampFormat
): unknown {
  const content = parsed.advancedContent;
  if (!isRecord(raw) || !isRecord(raw['advancedContent'])) return parsed;
  const schemaVersion = raw['advancedContent']['schemaVersion'];
  const shapes = content.annotationEffects?.shapeClips;
  const gains = content.audio.laneVolumes;
  const previous =
    schemaVersion === 55 ||
    (!content.audio.music.some((c) => c.gainPoints !== undefined) &&
      !content.audio.voiceover.some((c) => c.gainPoints !== undefined) &&
      (schemaVersion === 54 ||
        (!content.audio.roleProcessing &&
          (schemaVersion === 53 ||
            (!content.audio.roleModes &&
              (schemaVersion === 52 ||
                (gains?.sfx === undefined &&
                  gains?.ambience === undefined &&
                  !content.audio.music.some((clip) => clip.role !== undefined) &&
                  (schemaVersion === 51 ||
                    (schemaVersion === 49 && !shapes?.length) ||
                    (schemaVersion === 50 && !shapes?.some((c) => c.sourceX !== undefined))))))))));
  if (content.schemaVersion !== 69 || schemaVersion === 69 || hasReviewCaptionMargins(content))
    return parsed;
  if (schemaVersion === 68) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  // Ramp snapshots first shipped with schema 68. Earlier shapes belong to legacy storage only.
  if (reader === readSpeedRamps || shapes?.some((c) => c.privacy)) return parsed;
  if (schemaVersion === 67) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (content.audio.peakReduction !== undefined) return parsed;
  if (schemaVersion === 66) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (usesGraphicGroupsSchema(content.annotationEffects)) return parsed;
  if (schemaVersion === 65) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (content.audio.normalization !== undefined || content.audio.speechEnhancement !== undefined)
    return parsed;
  if (schemaVersion === 64) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (hasReviewLibraryFonts(content)) return parsed;
  if (schemaVersion === 63) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (
    content.annotationEffects?.shapeClips?.some((c) => c.binding !== undefined) ||
    content.annotationEffects?.textClips?.some((c) => c.binding !== undefined)
  )
    return parsed;
  if (schemaVersion === 62) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (content.zoom.regions.some(usesFocusSpeed)) return parsed;
  if (schemaVersion === 61) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (content.zoom.regions.some((r) => r.binding !== undefined)) return parsed;
  if (schemaVersion === 60) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (
    content.audio.music.some((c) => c.binding !== undefined) ||
    content.audio.voiceover.some((c) => c.binding !== undefined)
  )
    return parsed;
  if (schemaVersion === 59) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  if (content.annotationEffects?.textClips?.some((c) => c.parent || c.clipToBox)) return parsed;
  if (schemaVersion === 58) return { ...parsed, advancedContent: { ...content, schemaVersion } };
  return !content.zoom.regions.some(usesCameraLens) &&
    (schemaVersion === 57 ||
      (!shapes?.some((c) => c.kind !== 'rectangle') &&
        (schemaVersion === 56 ||
          (previous &&
            !content.audio.music.some((c) => c.beatMarkers !== undefined) &&
            !content.audio.voiceover.some((c) => c.beatMarkers !== undefined)))))
    ? { ...parsed, advancedContent: { ...content, schemaVersion } }
    : parsed;
}

/** Keep the head bound to the exact baseline row even after schema admission. */
export function matchesStoredBaselineSchema(
  raw: unknown,
  expected: number,
  parsed: number | undefined
): boolean {
  return (
    isRecord(raw) &&
    isRecord(raw['advancedContent']) &&
    raw['advancedContent']['schemaVersion'] === expected &&
    (expected === parsed ||
      ((expected === 49 ||
        expected === 50 ||
        expected === 51 ||
        expected === 52 ||
        expected === 53 ||
        expected === 54 ||
        expected === 55 ||
        expected === 56 ||
        expected === 57 ||
        expected === 58 ||
        expected === 59 ||
        expected === 60 ||
        expected === 61 ||
        expected === 62 ||
        expected === 63 ||
        expected === 64 ||
        expected === 65 ||
        expected === 66 ||
        expected === 67 ||
        expected === 68) &&
        parsed === 69))
  );
}

/** Structural guard for Format 6 currentDocumentDigest. */
export function isValidCurrentDocumentDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** Structural guard for Format 6 ordered unique historyOperationIds. */
export function isValidHistoryOperationIds(
  value: unknown,
  expectedLength: number
): value is string[] {
  if (!Array.isArray(value) || value.length !== expectedLength) return false;
  const seen = new Set<string>();
  for (const id of value) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 256 || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

/** Structural guard for Format 6 baselineSchemaVersion. */
export function isValidBaselineSchemaVersion(value: unknown): value is number {
  return typeof value === 'number' && supportsAdvancedSchema(value, 2);
}

/** Compact per-head effect schema descriptors derived from admitted effect snapshots. */
export function computeWorkspaceEffectSchemas(
  effectSnapshots: VideoWorkspace['effectSnapshots']
): ReviewAnnotationEffectSchemaDescriptor[] {
  if (!effectSnapshots?.length) return [];
  const descriptors: ReviewAnnotationEffectSchemaDescriptor[] = [];
  for (const snapshot of effectSnapshots) {
    const descriptor = deriveReviewAnnotationEffectSchemaDescriptor(snapshot);
    if (!descriptor) throw new Error('Invalid admitted annotation effect snapshot.');
    descriptors.push(descriptor);
  }
  return descriptors.sort((a, b) => a.snapshotId.localeCompare(b.snapshotId));
}

/** Strict Format 6 head typing shape and operationId constraint guard. */
export function parseFormat6HeadTyping(
  value: unknown,
  cursor: number,
  historyLength: number,
  historyOperationIds: readonly string[]
): VideoWorkspaceTyping | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 4 ||
    typeof value['actionId'] !== 'string' ||
    !TYPING_UUID_RE.test(value['actionId']) ||
    typeof value['writeId'] !== 'string' ||
    !TYPING_UUID_RE.test(value['writeId']) ||
    cursor !== historyLength
  )
    return null;
  const target = value['target'];
  if (
    !isRecord(target) ||
    Object.keys(target).length !== 3 ||
    target['kind'] !== 'text' ||
    target['field'] !== 'text' ||
    typeof target['fragmentId'] !== 'string' ||
    target['fragmentId'].length === 0 ||
    target['fragmentId'].length > 256
  )
    return null;
  const operationId = value['operationId'];
  if (operationId === null) {
    if (historyLength !== 0) return null;
  } else if (
    operationId !== value['actionId'] ||
    historyLength <= 0 ||
    historyOperationIds[historyLength - 1] !== operationId
  ) {
    return null;
  }
  return {
    actionId: value['actionId'],
    writeId: value['writeId'],
    target: { kind: 'text', fragmentId: target['fragmentId'], field: 'text' },
    operationId,
  };
}

/** Structural guard for Format 6 per-resource reference counts. */
export function isValidReferenceCounts(value: unknown): value is Record<string, number> {
  if (!isRecord(value)) return false;
  for (const [key, count] of Object.entries(value)) {
    if (
      !key.startsWith('project-asset:') ||
      key.length <= 'project-asset:'.length ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count <= 0
    )
      return false;
  }
  return true;
}

/** Structural guard for optional Format 6 per-row effect snapshot reference counts. */
export function isValidEffectSnapshotReferenceCounts(
  value: unknown,
  effectSchemas?: readonly ReviewAnnotationEffectSchemaDescriptor[]
): value is Record<string, number> {
  if (!isRecord(value)) return false;
  const allowedIds = effectSchemas
    ? new Set(effectSchemas.map((schema) => schema.snapshotId))
    : null;
  for (const [key, count] of Object.entries(value)) {
    if (
      key.length === 0 ||
      key.length > 256 ||
      key.trim() !== key ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype' ||
      (allowedIds !== null && !allowedIds.has(key)) ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count <= 0
    )
      return false;
  }
  return true;
}

/** Structural guard for persisted Format 6 idempotency receipt. */
export function isValidLastDeltaReceipt(
  value: unknown,
  aggregateId: string,
  expectedHead?: {
    revision: number;
    cursor: number;
    historyLength: number;
    historyStart: number;
    updatedAt: number;
  }
): value is VideoWorkspaceLastDeltaReceipt {
  if (!isRecord(value) || !isRecord(value['ack'])) return false;
  const ack = value['ack'];
  const validShape =
    typeof value['requestToken'] === 'string' &&
    value['requestToken'].length > 0 &&
    value['requestToken'].length <= 256 &&
    typeof value['requestDigest'] === 'string' &&
    /^[0-9a-f]{64}$/.test(value['requestDigest']) &&
    ack['aggregateId'] === aggregateId &&
    ack['requestToken'] === value['requestToken'] &&
    typeof ack['revision'] === 'number' &&
    Number.isSafeInteger(ack['revision']) &&
    ack['revision'] >= 1 &&
    (ack['draftRevision'] === null ||
      (typeof ack['draftRevision'] === 'number' &&
        Number.isSafeInteger(ack['draftRevision']) &&
        ack['draftRevision'] >= 1)) &&
    typeof ack['cursor'] === 'number' &&
    Number.isSafeInteger(ack['cursor']) &&
    ack['cursor'] >= 0 &&
    typeof ack['historyLength'] === 'number' &&
    Number.isSafeInteger(ack['historyLength']) &&
    ack['historyLength'] >= 0 &&
    typeof ack['historyStart'] === 'number' &&
    Number.isSafeInteger(ack['historyStart']) &&
    ack['historyStart'] >= 0 &&
    typeof ack['updatedAt'] === 'number' &&
    Number.isFinite(ack['updatedAt']) &&
    ack['updatedAt'] >= 0;
  if (!validShape) return false;
  if (!expectedHead) return true;
  return (
    ack['revision'] === expectedHead.revision &&
    ack['cursor'] === expectedHead.cursor &&
    ack['historyLength'] === expectedHead.historyLength &&
    ack['historyStart'] === expectedHead.historyStart &&
    ack['updatedAt'] === expectedHead.updatedAt
  );
}

/** Reserved history ordinal storing immutable effectSnapshots in physical formats 7 and 8. */
export const WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL = -2;

/** Reserved history ordinal storing the materialized current ReviewDocument in physical formats 6 and 7. */
export const WORKSPACE_CURRENT_DOCUMENT_ORDINAL = -1;

/**
 * Physical 2/3 stores logical 1/2. Physical 4/5 stores logical 3/4.
 * Physical 6 stores logical 4 with an ordinal -1 materialized current document.
 * Physical 7 splits immutable effectSnapshots into an optional ordinal -2 row.
 */
// The catalogue reads the head only. The history rows remain authoritative for resource retention.
function sequenceSummary(sequence: ReviewSequence, audio: Parameters<typeof sequenceDuration>[1]) {
  const active = collectSequenceReferences(sequence).active;
  const media = new Map<
    string,
    { mediaId: string; assetId: string; clips: number; sounds: number }
  >();
  for (const source of sequence.sources) {
    if (!source.mediaId) continue;
    const counts = active.get(source.mediaId);
    if (!counts) continue;
    media.set(source.mediaId, { mediaId: source.mediaId, assetId: source.assetId, ...counts });
  }
  return { duration: sequenceDuration(sequence, audio), media: [...media.values()] };
}

export type VideoWorkspaceHead = Omit<
  VideoWorkspace,
  'formatVersion' | 'history' | 'advanced' | 'effectSnapshots' | 'baseline'
> & {
  formatVersion: VideoWorkspaceStorageFormatVersion;
  ui?: VideoWorkspace['advanced']['ui'];
  hasEffectSnapshotsRow?: boolean;
  historyStart?: number;
  historyLength: number;
  historyBytes?: number;
  historyOperationIds?: string[];
  effectSchemas?: ReviewAnnotationEffectSchemaDescriptor[];
  baselineSchemaVersion?: number;
  currentDocumentDigest?: string;
  referenceCounts?: Record<string, number>;
  effectSnapshotReferenceCounts?: Record<string, number>;
  lastDelta?: VideoWorkspaceLastDeltaReceipt;
  usageReferenceKeys: string[];
  sequenceSummary?: ReturnType<typeof sequenceSummary>;
};

export type VideoWorkspaceEffectSnapshotsRow = {
  aggregateId: string;
  ordinal: typeof WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL;
  effectSnapshots: NonNullable<VideoWorkspace['effectSnapshots']>;
};

export type VideoWorkspaceCurrentDocumentRow = {
  aggregateId: string;
  ordinal: typeof WORKSPACE_CURRENT_DOCUMENT_ORDINAL;
  document: ReviewDocument;
};

/**
 * Ordinal -2 retains immutable effectSnapshots (format 7); ordinal -1 retains the
 * materialized current document (formats 6 and 7); ordinal 0 retains the baseline;
 * positive ordinals retain immutable operations.
 */
export type VideoWorkspaceHistoryRow =
  | VideoWorkspaceEffectSnapshotsRow
  | VideoWorkspaceCurrentDocumentRow
  | {
      aggregateId: string;
      ordinal: 0;
      advanced: VideoWorkspace['advanced'];
      effectSnapshots?: VideoWorkspace['effectSnapshots'];
    }
  | {
      aggregateId: string;
      ordinal: 0;
      baseline: NonNullable<VideoWorkspace['baseline']>;
      ui?: VideoWorkspace['advanced']['ui'];
      recoveryV1?: VideoWorkspace['advanced']['recoveryV1'];
      effectSnapshots?: VideoWorkspace['effectSnapshots'];
    }
  | { aggregateId: string; ordinal: number; operation: VideoWorkspace['history'][number] };

// Earlier editors allocated temporary links while a visual crossed empty time.
// A different generated ID is safe only if the old replay proves the exact row
// and renaming that one material link yields the full canonical document.
function legacyBindingEvidence(workspace: VideoWorkspace, current: ReviewDocument, raw: unknown) {
  const baseline = workspace.baseline;
  if (!baseline?.sequence || !current.sequence || workspace.cursor !== workspace.history.length)
    return null;
  for (const mode of ['empty', 'focus', 'none'] as const) {
    let prior = baseline;
    try {
      for (const op of workspace.history)
        prior = applyReviewOperation(prior, op, workspace.source, mode);
    } catch {
      continue;
    }
    const evidence = reviewDocumentAtStoredSchema(raw, prior);
    if (!prior.sequence || !sameReviewWorkspaceValue(raw, evidence)) continue;
    for (const [t, track] of prior.sequence.tracks.entries()) {
      for (const [c, clip] of track.clips.entries()) {
        for (const [b, link] of (clip.bindings ?? []).entries()) {
          const canonical = current.sequence.tracks[t]?.clips[c]?.bindings?.[b];
          if (!canonical || link.id === canonical.id) continue;
          if (
            !link.anchor ||
            !/^visual-[1-9]\d*$/.test(link.id) ||
            !/^visual-[1-9]\d*$/.test(canonical.id)
          )
            return null;
          const normalized = structuredClone(prior);
          normalized.sequence!.tracks[t]!.clips[c]!.bindings![b]!.id = canonical.id;
          return sameReviewWorkspaceValue(normalized, current) ? evidence : null;
        }
      }
    }
  }
  return null;
}

// Report only known schema fields and array indices, never document values or dynamic keys.
function documentDifferences(stored: unknown, replayed: unknown) {
  const fields = new Set([
    'sequence',
    'tracks',
    'clips',
    'bindings',
    'anchor',
    'position',
    'positionTrackId',
    'unplaced',
    'id',
    'itemId',
    'kind',
    'time',
    'start',
    'end',
    'sourceStart',
    'sourceEnd',
    'composition',
    'points',
    'appearance',
    'gaps',
    'visible',
    'hiddenLanes',
    'sources',
    'advancedContent',
    'schemaVersion',
    'zoom',
    'regions',
    'annotationEffects',
    'shapeClips',
    'textClips',
    'instances',
    'audio',
    'cursorMotions',
    'interactionTimeline',
    'presses',
    'annotations',
    'canvasComments',
    'edits',
    'binding',
    'visualAnchor',
    'sourceAnchor',
  ]);
  const paths: string[] = [];
  function visit(a: unknown, b: unknown, path: string, depth: number) {
    if (paths.length >= 5 || sameReviewWorkspaceValue(a, b)) return;
    if (depth < 10 && Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) paths.push(path + '.length');
      for (let i = 0; i < Math.min(a.length, b.length) && paths.length < 5; i++)
        visit(a[i], b[i], path + '[' + i + ']', depth + 1);
    } else if (depth < 10 && isRecord(a) && isRecord(b) && !Array.isArray(a) && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (paths.length >= 5) break;
        visit(a[key], b[key], path + '.' + (fields.has(key) ? key : '?'), depth + 1);
      }
    } else {
      paths.push(
        path + (a === undefined ? ':replayed-only' : b === undefined ? ':stored-only' : ':changed')
      );
    }
  }
  visit(stored, replayed, 'document', 0);
  return paths;
}

function isNonRampStorageVersion(
  version: unknown
): version is Exclude<VideoWorkspaceStorageFormatVersion, 9 | 10> {
  return (
    version === 2 ||
    version === 3 ||
    version === 4 ||
    version === 5 ||
    version === 6 ||
    version === 7 ||
    version === 8
  );
}

function observedStorageVersion(version: unknown): VideoWorkspaceStorageFormatVersion | undefined {
  return isNonRampStorageVersion(version) || isRampStorageVersion(version) ? version : undefined;
}

/** A logical inline workspace has no physical row version to report. */
export function readPhysicalStorageFormatVersion(head: unknown) {
  if (!isRecord(head) || !('historyLength' in head)) return undefined;
  return observedStorageVersion(head['formatVersion']);
}

/** Reads the writer's transient acknowledgement without admitting any rows. */
export function readTransientStorageFormat(value: unknown) {
  return isRecord(value) ? observedStorageVersion(value['storageFormatVersion']) : undefined;
}

/** Shared row placement checks for materialization and a streaming retention scan. */
export function parseWorkspaceStorageLayout(head: Record<string, unknown>) {
  const version = head['formatVersion'];
  if (!isNonRampStorageVersion(version)) return null;
  const logicalVersion: VideoWorkspace['formatVersion'] =
    version === 8 ? 5 : version >= 5 ? 4 : version === 4 ? 3 : version === 3 ? 2 : 1;
  return rowLayout(head, version, logicalVersion);
}

function rowLayout<
  V extends VideoWorkspaceStorageFormatVersion | 9 | 10,
  L extends VideoWorkspace['formatVersion'] | 6 | 7,
>(head: Record<string, unknown>, version: V, logicalVersion: L) {
  const count = head['historyLength'];
  const separateEffects = version >= 7;
  const hasCurrentDocument = version >= 6;
  const complete = version === 3 || version === 5 || hasCurrentDocument;
  const hasProject = version >= 4;
  const start = complete ? head['historyStart'] : 0;
  if (
    separateEffects
      ? typeof head['hasEffectSnapshotsRow'] !== 'boolean'
      : 'hasEffectSnapshotsRow' in head
  )
    return null;
  const hasEffectSnapshotsRow = separateEffects && head['hasEffectSnapshotsRow'] === true;
  if (
    typeof head['aggregateId'] !== 'string' ||
    typeof count !== 'number' ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    typeof start !== 'number' ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(start + count) ||
    'history' in head ||
    'advanced' in head ||
    'effectSnapshots' in head ||
    'baseline' in head ||
    (hasCurrentDocument ? !('ui' in head) : 'ui' in head) ||
    'document' in head
  )
    return null;
  const acceptsRow = (row: unknown): row is Record<string, unknown> & { ordinal: number } => {
    if (
      !isRecord(row) ||
      row['aggregateId'] !== head['aggregateId'] ||
      typeof row['ordinal'] !== 'number' ||
      !Number.isSafeInteger(row['ordinal'])
    )
      return false;
    const ordinal = row['ordinal'];
    if (ordinal === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) {
      if (
        !hasEffectSnapshotsRow ||
        !Array.isArray(row['effectSnapshots']) ||
        !Object.keys(row).every(
          (key) => key === 'aggregateId' || key === 'ordinal' || key === 'effectSnapshots'
        )
      )
        return false;
    } else if (ordinal === WORKSPACE_CURRENT_DOCUMENT_ORDINAL) {
      if (
        !hasCurrentDocument ||
        !isRecord(row['document']) ||
        !Object.keys(row).every(
          (key) => key === 'aggregateId' || key === 'ordinal' || key === 'document'
        )
      )
        return false;
    } else if (ordinal < 0 || (ordinal !== 0 && (ordinal <= start || ordinal > start + count))) {
      return false;
    } else if (
      ordinal === 0
        ? (complete
            ? !('baseline' in row) ||
              (hasCurrentDocument ? 'ui' in row : !('ui' in row)) ||
              (separateEffects && 'effectSnapshots' in row) ||
              'advanced' in row
            : !('advanced' in row) || 'baseline' in row || 'ui' in row) ||
          'operation' in row ||
          'document' in row
        : !('operation' in row) ||
          'advanced' in row ||
          'effectSnapshots' in row ||
          'baseline' in row ||
          'ui' in row ||
          'document' in row
    ) {
      return false;
    }
    return true;
  };
  return {
    version,
    logicalVersion,
    aggregateId: head['aggregateId'],
    count,
    start,
    complete,
    hasCurrentDocument,
    hasEffectSnapshotsRow,
    hasProject,
    separateEffects,
    rowCount: count + (hasCurrentDocument ? 2 : 1) + (hasEffectSnapshotsRow ? 1 : 0),
    acceptsRow,
  };
}

type StorageInspection<T> = { logical: unknown; inspected: T | null };
type Inspection = ReturnType<typeof inspectVideoWorkspace>;

/** Only full inspection may opt into 9/10. Streaming and point reads keep their existing versions. */
export function materializeAndInspectWorkspaceStorage(
  head: unknown,
  rows: readonly unknown[],
  reader: RampFormat
): StorageInspection<RampWorkspaceInspection>;
export function materializeAndInspectWorkspaceStorage(
  head: unknown,
  rows: readonly unknown[],
  operationLifetime?: ReviewOperationLifetime,
  alignWith?: unknown
): StorageInspection<Inspection>;
export function materializeAndInspectWorkspaceStorage(
  head: unknown,
  rows: readonly unknown[],
  operationLifetime: ReviewOperationLifetime | RampFormat = 'retained',
  alignWith?: unknown
): StorageInspection<Inspection | RampWorkspaceInspection> {
  const physical = isRecord(head) ? head['formatVersion'] : undefined;
  const isolated = operationLifetime === readSpeedRamps;
  if (isolated && physical !== 9 && physical !== 10) return { logical: null, inspected: null };
  if (!isRecord(head) || (!isolated && !isNonRampStorageVersion(physical))) {
    const logical = rows.length
      ? { aggregateId: isRecord(head) ? head['aggregateId'] : undefined }
      : head;
    return { logical, inspected: null };
  }
  // Logical 5 must never be accepted as an inline fallback for a malformed legacy head.
  if (head['formatVersion'] === 5 && 'history' in head)
    return { logical: { aggregateId: head['aggregateId'] }, inspected: null };
  const layout =
    physical === 9 || physical === 10
      ? rowLayout(head, physical, physical === 9 ? 6 : 7)
      : parseWorkspaceStorageLayout(head);
  if (!layout || rows.length !== layout.rowCount) return { logical: head, inspected: null };
  const {
    version,
    count,
    start,
    complete,
    hasCurrentDocument,
    hasEffectSnapshotsRow,
    separateEffects,
  } = layout;
  const ordered = new Map<number, Record<string, unknown>>();
  for (const row of rows) {
    if (!layout.acceptsRow(row) || ordered.has(row.ordinal))
      return { logical: head, inspected: null };
    ordered.set(row.ordinal, row);
  }
  const history: unknown[] = [];
  for (let ordinal = start + 1; ordinal <= start + count; ordinal++) {
    const row = ordered.get(ordinal);
    if (!row) return { logical: head, inspected: null };
    history.push(row['operation']);
  }
  const baseline = ordered.get(0);
  if (!baseline) return { logical: head, inspected: null };
  const currentRow = hasCurrentDocument
    ? ordered.get(WORKSPACE_CURRENT_DOCUMENT_ORDINAL)
    : undefined;
  if (hasCurrentDocument && !currentRow) return { logical: head, inspected: null };
  const effectSnapshotsRow = hasEffectSnapshotsRow
    ? ordered.get(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
    : undefined;
  if (hasEffectSnapshotsRow && !effectSnapshotsRow) return { logical: head, inspected: null };
  const {
    historyLength: _count,
    historyStart: _start,
    historyBytes: _bytes,
    historyOperationIds: _opIds,
    effectSchemas: _effectSchemas,
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    baselineSchemaVersion: _baselineSchemaVersion,
    currentDocumentDigest: _currentDocumentDigest,
    referenceCounts: _refCounts,
    effectSnapshotReferenceCounts: _effectSnapshotReferenceCounts,
    lastDelta: _lastDelta,
    ui: headUi,
    sequenceSummary: _sequenceSummary,
    ...envelope
  } = head;
  const document = baseline['baseline'];
  if (complete && (!isRecord(document) || !isRecord(document['advancedContent'])))
    return { logical: head, inspected: null };
  const assembledEffectSnapshots = separateEffects
    ? effectSnapshotsRow?.['effectSnapshots']
    : baseline['effectSnapshots'];
  const assembled = {
    ...envelope,
    formatVersion: layout.logicalVersion,
    advanced:
      complete && isRecord(document) && isRecord(document['advancedContent'])
        ? {
            ...document['advancedContent'],
            ui: hasCurrentDocument ? headUi : baseline['ui'],
            ...(baseline['recoveryV1'] === undefined ? {} : { recoveryV1: baseline['recoveryV1'] }),
          }
        : baseline['advanced'],
    ...(complete ? { baseline: document } : {}),
    ...(assembledEffectSnapshots === undefined
      ? {}
      : { effectSnapshots: assembledEffectSnapshots }),
    history,
  };
  if (hasCurrentDocument && currentRow) {
    const headRev = head['revision'];
    const headCursor = head['cursor'];
    const headUpdatedAt = head['updatedAt'];
    const headOpIds = head['historyOperationIds'];
    const headEffectSchemas = head['effectSchemas'];
    const headBaselineSchema = head['baselineSchemaVersion'];
    const headCurrentDigest = head['currentDocumentDigest'];
    const parsedEffectSchemas = parseReviewAnnotationEffectSchemaDescriptors(headEffectSchemas);
    if (
      typeof head['historyBytes'] !== 'number' ||
      !Number.isSafeInteger(head['historyBytes']) ||
      head['historyBytes'] < 0 ||
      !isValidHistoryOperationIds(headOpIds, count) ||
      !parsedEffectSchemas ||
      (separateEffects && parsedEffectSchemas.length > 0 && !hasEffectSnapshotsRow) ||
      !isValidBaselineSchemaVersion(headBaselineSchema) ||
      (isolated && !supportsAdvancedSchema(headBaselineSchema, 68)) ||
      !isValidCurrentDocumentDigest(headCurrentDigest) ||
      !parseWorkspaceUiState(headUi) ||
      !isValidReferenceCounts(head['referenceCounts']) ||
      (head['effectSnapshotReferenceCounts'] !== undefined &&
        !isValidEffectSnapshotReferenceCounts(
          head['effectSnapshotReferenceCounts'],
          parsedEffectSchemas
        )) ||
      typeof headRev !== 'number' ||
      typeof headCursor !== 'number' ||
      typeof headUpdatedAt !== 'number' ||
      (head['typing'] !== undefined &&
        !parseFormat6HeadTyping(head['typing'], headCursor, count, headOpIds)) ||
      (head['lastDelta'] !== undefined &&
        !isValidLastDeltaReceipt(head['lastDelta'], layout.aggregateId, {
          revision: headRev,
          cursor: headCursor,
          historyLength: count,
          historyStart: start,
          updatedAt: headUpdatedAt,
        }))
    ) {
      return { logical: head, inspected: null };
    }
    const inspected = isolated
      ? inspectVideoWorkspace(assembled, readSpeedRamps)
      : inspectVideoWorkspace(assembled, operationLifetime, alignWith);
    // Inspecting the storage header alone would obscure the failing history entry.
    if (!inspected.workspace || !inspected.document) return { logical: head, inspected };
    const raw = currentRow['document'];
    const replayed = reviewDocumentAtStoredSchema(
      raw,
      inspected.document,
      isolated ? readSpeedRamps : undefined
    );
    const storedDocument = sameReviewWorkspaceValue(raw, replayed)
      ? replayed
      : version === 8 &&
          inspected.workspace.formatVersion === 5 &&
          headCurrentDigest === computeReviewDocumentDigest(raw)
        ? legacyBindingEvidence(inspected.workspace, inspected.document, raw)
        : null;
    if (!storedDocument) {
      return {
        logical: head,
        inspected: {
          workspace: null,
          document: null,
          failure: {
            check: 'history-replay',
            reason: 'invalid',
            cursor: headCursor,
            historyLength: count,
            differences: documentDifferences(raw, replayed),
          },
        },
      };
    }
    if (
      (version === 8 || version === 10
        ? !inspected.document.sequence ||
          !sameReviewWorkspaceValue(
            head['sequenceSummary'],
            sequenceSummary(inspected.document.sequence, inspected.document.advancedContent.audio)
          )
        : 'sequenceSummary' in head) ||
      (separateEffects &&
        hasEffectSnapshotsRow !== (inspected.workspace.effectSnapshots !== undefined)) ||
      headCurrentDigest !== computeReviewDocumentDigest(currentRow['document']) ||
      headCurrentDigest !== computeReviewDocumentDigest(storedDocument) ||
      head['historyBytes'] !== computeWorkspaceHistoryBytes(inspected.workspace.history) ||
      !sameReviewWorkspaceValue(
        headOpIds,
        inspected.workspace.history.map((operation) => operation.id)
      ) ||
      !sameReviewWorkspaceValue(
        headEffectSchemas,
        computeWorkspaceEffectSchemas(inspected.workspace.effectSnapshots)
      ) ||
      !matchesStoredBaselineSchema(
        document,
        headBaselineSchema,
        inspected.workspace.baseline?.advancedContent.schemaVersion
      ) ||
      !sameReviewWorkspaceValue(
        head['referenceCounts'],
        computeWorkspaceReferenceCounts(inspected.workspace, separateEffects)
      ) ||
      (head['effectSnapshotReferenceCounts'] !== undefined &&
        !sameReviewWorkspaceValue(
          head['effectSnapshotReferenceCounts'],
          computeWorkspaceEffectSnapshotReferenceCounts(inspected.workspace)
        ))
    ) {
      return { logical: head, inspected: null };
    }
    return { logical: isolated ? inspected.workspace : assembled, inspected };
  }
  return { logical: assembled, inspected: null };
}

/** Reconstructs unknown logical input without admitting history or repairing stored evidence. */
export function materializeWorkspaceStorage(head: unknown, rows: readonly unknown[]): unknown {
  return materializeAndInspectWorkspaceStorage(head, rows, 'transient').logical;
}

type SnapshotWorkspace = VideoWorkspace | RampWorkspace;

function writableStorageVersion(version: VideoWorkspace['formatVersion']): 2 | 3 | 4 | 7 | 8 {
  switch (version) {
    case 1:
      return 2;
    case 2:
      return 3;
    case 3:
      return 4;
    case 4:
      return 7;
    case 5:
      return 8;
    case 6:
    case 7:
    default:
      throw new Error('Unsupported writable workspace version.');
  }
}

type SnapshotVersion = ReturnType<typeof writableStorageVersion> | 9 | 10;

/** Build only a complete in-memory snapshot. Inspect every operation before dropping any prefix. */
export function prepareRampWorkspaceStorage(
  input: RampWorkspace,
  usageKeysFor: (workspace: RampWorkspace, current: ReviewDocument) => readonly string[]
) {
  const inspected = inspectVideoWorkspace(input, readSpeedRamps);
  if (!inspected.workspace) return null;
  const { workspace } = compactVideoWorkspaceHistory(inspected.workspace);
  const version = workspace.formatVersion === 6 ? 9 : 10;
  // Compute usage from the retained baseline and operations after compaction.
  const keys = usageKeysFor(workspace, inspected.document);
  return {
    head: encodeHead(workspace, version, [...keys], 0, inspected.document),
    rows: encodeRows(workspace, version, 0, inspected.document),
  };
}

/** Encodes already admitted state; reference keys are derived by the existing logical owner. */
export function workspaceStorageHead(
  workspace: VideoWorkspace,
  usageReferenceKeys: string[],
  historyStart = 0,
  currentDocument?: ReviewDocument
): VideoWorkspaceHead {
  return encodeHead(
    workspace,
    writableStorageVersion(workspace.formatVersion),
    usageReferenceKeys,
    historyStart,
    currentDocument
  );
}

function encodeHead<V extends SnapshotVersion>(
  workspace: SnapshotWorkspace,
  formatVersion: V,
  usageReferenceKeys: string[],
  historyStart: number,
  currentDocument?: ReviewDocument
): Omit<VideoWorkspaceHead, 'formatVersion'> & { formatVersion: V } {
  const {
    history,
    advanced: _baseline,
    effectSnapshots: _snapshots,
    formatVersion: _format,
    baseline: _document,
    ...envelope
  } = workspace;
  const separateEffects = formatVersion >= 7;
  const resolvedCurrent = separateEffects
    ? (currentDocument ??
      getAdmittedVideoWorkspaceDocument(workspace) ??
      (workspace.baseline
        ? replayReviewHistory(
            workspace.history,
            workspace.cursor,
            workspace.source,
            workspace.baseline
          )
        : undefined))
    : undefined;
  return {
    ...envelope,
    formatVersion,
    ...(workspace.formatVersion === 2 || separateEffects ? { historyStart } : {}),
    historyLength: history.length,
    ...(resolvedCurrent?.sequence
      ? {
          sequenceSummary: sequenceSummary(
            resolvedCurrent.sequence,
            resolvedCurrent.advancedContent.audio
          ),
        }
      : {}),
    ...(separateEffects
      ? {
          ui: workspace.advanced.ui,
          hasEffectSnapshotsRow: workspace.effectSnapshots !== undefined,
          historyBytes: computeWorkspaceHistoryBytes(history),
          historyOperationIds: history.map((operation) => operation.id),
          effectSchemas: computeWorkspaceEffectSchemas(workspace.effectSnapshots),
          baselineSchemaVersion:
            workspace.baseline?.advancedContent.schemaVersion ?? workspace.advanced.schemaVersion,
          ...(resolvedCurrent
            ? { currentDocumentDigest: computeReviewDocumentDigest(resolvedCurrent) }
            : {}),
          referenceCounts: computeWorkspaceReferenceCounts(workspace, true),
          effectSnapshotReferenceCounts: computeWorkspaceEffectSnapshotReferenceCounts(workspace),
        }
      : {}),
    usageReferenceKeys,
  };
}

/** Encodes immutable effectSnapshots at reserved ordinal -2 for physical formats 7 and 8. */
export function workspaceStorageEffectSnapshotsRow(
  workspace: VideoWorkspace
): VideoWorkspaceEffectSnapshotsRow | null {
  return workspace.formatVersion === 4 || workspace.formatVersion === 5
    ? effectRow(workspace)
    : null;
}

function effectRow(workspace: SnapshotWorkspace): VideoWorkspaceEffectSnapshotsRow | null {
  if (workspace.effectSnapshots === undefined) return null;
  return {
    aggregateId: workspace.aggregateId,
    ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
    effectSnapshots: workspace.effectSnapshots,
  };
}

/** Encodes the materialized current document at reserved ordinal -1 for physical formats 7 and 8. */
export function workspaceStorageCurrentDocumentRow(
  workspace: VideoWorkspace,
  document?: ReviewDocument
): VideoWorkspaceCurrentDocumentRow {
  if (workspace.formatVersion !== 4 && workspace.formatVersion !== 5)
    throw new Error('Current document requires a complete project baseline.');
  return currentRow(workspace, document);
}

function currentRow(
  workspace: SnapshotWorkspace,
  document?: ReviewDocument
): VideoWorkspaceCurrentDocumentRow {
  if (!workspace.baseline)
    throw new Error('Current document requires a complete project baseline.');
  return {
    aggregateId: workspace.aggregateId,
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document:
      document ??
      replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        workspace.baseline
      ),
  };
}

/** Explicit replacement writes effectSnapshots, current state, baseline, and every retained operation. */
export function workspaceStorageRows(
  workspace: VideoWorkspace,
  historyStart = 0,
  currentDocument?: ReviewDocument
): VideoWorkspaceHistoryRow[] {
  return encodeRows(
    workspace,
    writableStorageVersion(workspace.formatVersion),
    historyStart,
    currentDocument
  );
}

function encodeRows(
  workspace: SnapshotWorkspace,
  formatVersion: SnapshotVersion,
  historyStart: number,
  currentDocument?: ReviewDocument
): VideoWorkspaceHistoryRow[] {
  const effects = formatVersion >= 7 ? effectRow(workspace) : null;
  return [
    ...(effects ? [effects] : []),
    ...(formatVersion >= 7 ? [currentRow(workspace, currentDocument)] : []),
    baselineRow(workspace, formatVersion),
    ...workspace.history.map((operation, index) =>
      operationRow(workspace.aggregateId, historyStart + index + 1, operation, formatVersion < 9)
    ),
  ];
}

/** Encodes the complete baseline independently of unchanged immutable history rows. */
export function workspaceStorageBaselineRow(workspace: VideoWorkspace): VideoWorkspaceHistoryRow {
  return baselineRow(workspace, writableStorageVersion(workspace.formatVersion));
}

function baselineRow(
  workspace: SnapshotWorkspace,
  formatVersion: SnapshotVersion
): VideoWorkspaceHistoryRow {
  return {
    aggregateId: workspace.aggregateId,
    ordinal: 0,
    ...((formatVersion === 3 || formatVersion >= 7) && workspace.baseline
      ? {
          baseline: workspace.baseline,
          ...(workspace.formatVersion === 2 ? { ui: workspace.advanced.ui } : {}),
          ...(workspace.advanced.recoveryV1 === undefined
            ? {}
            : { recoveryV1: workspace.advanced.recoveryV1 }),
        }
      : { advanced: workspace.advanced }),
    ...(formatVersion < 7 && workspace.effectSnapshots !== undefined
      ? { effectSnapshots: workspace.effectSnapshots }
      : {}),
  };
}

/** Encodes only a selected row that the admitted delta will actually write. */
export function workspaceStorageOperationRow(
  workspace: VideoWorkspace,
  index: number,
  historyStart = 0
): VideoWorkspaceHistoryRow {
  writableStorageVersion(workspace.formatVersion);
  const operation = workspace.history[index];
  if (!operation) throw new Error('Missing retained operation row.');
  return operationRow(workspace.aggregateId, historyStart + index + 1, operation, true);
}

function operationRow(
  aggregateId: string,
  ordinal: number,
  operation: ReviewOperation,
  compactGain: boolean
): VideoWorkspaceHistoryRow {
  return {
    aggregateId,
    ordinal,
    // Preserve the exact operation whose bytes and references were counted for a ramp snapshot.
    operation:
      compactGain && operation.target === 'advancedContent'
        ? (createReviewAdvancedContentOperation(operation) ?? operation)
        : operation,
  };
}
