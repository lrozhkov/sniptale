import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { reviewHistoryContent } from '../../../features/video/review/history-value';
import { parseWorkspaceProject } from './project-metadata';
import { isDiscardedHeaderChange, replayStoredReviewHistory } from './legacy-header-history';
import {
  parseVideoWorkspaceTyping,
  prepareVideoWorkspaceTyping,
  withoutVideoWorkspaceTyping,
  type VideoWorkspaceTypingChange,
} from './typing';
import { hasAddedContentResourceBinding, pruneReviewAnnotationEffectSnapshots } from './asset-refs';
import {
  parseReviewAnnotationEffectSnapshots,
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
  reviewAnnotationTextWorkFitsSegments,
} from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  applyReviewOperation,
  ReviewHistoryError,
  isReviewPlacementFailure,
  createReviewAdvancedContentOperation,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { createQuickEditAdvancedContent } from '../../../features/video/review/advanced/defaults';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import {
  getAdmittedReviewOperation,
  parseReviewAnnotation,
  parseReviewOperation,
  reviewOperationEncodedBytes,
  type ReviewOperationLifetime,
  parseReviewSource,
  parseReviewDocumentBaseline,
} from '../../../features/video/review/validation';
import {
  loadQuickEditAdvancedState,
  supportsAdvancedSchema,
} from '../../../features/video/review/advanced/validation';
import type {
  ReviewDocument,
  ReviewEdit,
  ReviewOperation,
  ReviewSource,
} from '../../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../../features/video/review/advanced/types';
import type {
  RampWorkspace,
  VideoWorkspace,
  VideoWorkspaceDiagnostic,
  VideoWorkspaceDraft,
  VideoWorkspaceProject,
  VideoWorkspaceTyping,
} from './contracts';
import { sameReviewWorkspaceValue } from './history-retention';

const admittedWorkspaces = new WeakMap<object, VideoWorkspace>();
const admittedDocuments = new WeakMap<object, ReviewDocument>();
const admittedEffectSnapshotsReferenced = new WeakMap<object, boolean>();
const admittedHistoryBytes = new WeakMap<object, number>();
const MAX_LOCAL_NARROW_COMPACT_OPS = 16;

function getAdmittedHistoryBytes(admitted: VideoWorkspace): number {
  const cached = admittedHistoryBytes.get(admitted);
  if (cached !== undefined) return cached;
  let bytes = 0;
  for (const entry of admitted.history) bytes += reviewOperationEncodedBytes(entry) + 1;
  admittedHistoryBytes.set(admitted, bytes);
  return bytes;
}

function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value) || seen.has(value))
    return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item, seen);
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key], seen);
    }
  }
  return Object.freeze(value);
}
export { deepFreeze as deepFreezeReviewWorkspaceValue };

function createAdmittedWorkspaceSnapshot(workspace: VideoWorkspace): VideoWorkspace {
  const snapshot: VideoWorkspace = {
    aggregateId: workspace.aggregateId,
    ...(workspace.generation !== undefined ? { generation: workspace.generation } : {}),
    ...(workspace.sourceMediaId !== undefined ? { sourceMediaId: workspace.sourceMediaId } : {}),
    formatVersion: workspace.formatVersion,
    ...(workspace.project !== undefined
      ? { project: deepFreeze(structuredClone(workspace.project)) }
      : {}),
    ...(workspace.baseline !== undefined
      ? { baseline: deepFreeze(structuredClone(workspace.baseline)) }
      : {}),
    source: deepFreeze(structuredClone(workspace.source)),
    sourceAssetId: workspace.sourceAssetId,
    ...(workspace.effectSnapshots !== undefined
      ? { effectSnapshots: deepFreeze(structuredClone(workspace.effectSnapshots)) }
      : {}),
    revision: workspace.revision,
    // Retained operations are already detached and deeply frozen by parseReviewOperation.
    history: Object.freeze([...workspace.history]) as ReviewOperation[],
    cursor: workspace.cursor,
    advanced: deepFreeze(structuredClone(workspace.advanced)),
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    ...(workspace.typing !== undefined
      ? { typing: deepFreeze(structuredClone(workspace.typing)) }
      : {}),
  };
  return Object.freeze(snapshot);
}

function hasIndependentFreezeSettings(edit: ReviewEdit | null): boolean {
  return (
    edit?.kind === 'freeze' && (edit.shiftCamera !== undefined || edit.shiftAudio !== undefined)
  );
}

function usesIndependentFreezeSettings(operation: ReviewOperation): boolean {
  switch (operation.target) {
    case 'edit':
      return (
        hasIndependentFreezeSettings(operation.before) ||
        hasIndependentFreezeSettings(operation.after)
      );
    case 'editBatch':
      return operation.operations.some(({ before }) => hasIndependentFreezeSettings(before));
    case 'timelineInsertBatch':
      return operation.edits.some((step) =>
        step.kind === 'replace'
          ? hasIndependentFreezeSettings(step.before) || hasIndependentFreezeSettings(step.after)
          : hasIndependentFreezeSettings(step)
      );
    case 'timelineDeleteBatch':
      return operation.edits.some(({ before }) => hasIndependentFreezeSettings(before));
    case 'sequence':
    case 'advancedContent':
    case 'annotation':
    case 'canvasComment':
    case 'sourceAudio':
      return false;
  }
}

/** Exact legacy behavior-flag schema thresholds shared by full and Format 6 narrow admission. */
export function reviewOperationSupportsBaselineSchema(
  operation: ReviewOperation,
  baselineSchemaVersion: unknown
): boolean {
  if (
    operation.target !== 'edit' &&
    operation.target !== 'editBatch' &&
    operation.target !== 'timelineDeleteBatch' &&
    operation.target !== 'timelineInsertBatch'
  )
    return true;
  if (
    operation.preserveAnnotationTextAnchors === true &&
    !supportsAdvancedSchema(baselineSchemaVersion, 43)
  )
    return false;
  if (operation.preserveAudioAnchors === true && !supportsAdvancedSchema(baselineSchemaVersion, 44))
    return false;
  if (
    operation.preserveInteractionAnchors === true &&
    !supportsAdvancedSchema(baselineSchemaVersion, 45)
  )
    return false;
  if (
    operation.preserveWebcamAnchors === true &&
    !supportsAdvancedSchema(baselineSchemaVersion, 46)
  )
    return false;
  if (
    operation.preserveHeldAudioAnchors === true &&
    !supportsAdvancedSchema(baselineSchemaVersion, 48)
  )
    return false;
  if (
    usesIndependentFreezeSettings(operation) &&
    !supportsAdvancedSchema(baselineSchemaVersion, 49)
  )
    return false;
  return true;
}

export type { VideoWorkspaceDiagnostic };
type Report = (failure: VideoWorkspaceDiagnostic) => void;
const replayFailure = (error: unknown): VideoWorkspaceDiagnostic =>
  error instanceof ReviewHistoryError
    ? {
        check: 'history-replay',
        reason: error.reason,
        operationIndex: error.operationIndex,
        target: error.target,
      }
    : { check: 'history-replay', reason: 'unexpected-replay-failure' };

const revision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const aggregateId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}

/** Exact raw-to-admitted equality for pre-parse reuse; any prototype/sparsity/key mismatch falls back. */
function matchesAdmittedOperationValue(raw: unknown, admitted: unknown): boolean {
  if (Object.is(raw, admitted)) return true;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    typeof admitted !== 'object' ||
    admitted === null
  ) {
    return false;
  }
  if (Array.isArray(raw)) {
    if (
      !Array.isArray(admitted) ||
      Object.getPrototypeOf(raw) !== Array.prototype ||
      Object.getPrototypeOf(admitted) !== Array.prototype ||
      raw.length !== admitted.length
    ) {
      return false;
    }
    for (let index = 0; index < raw.length; index++) {
      if (
        !Object.hasOwn(raw, index) ||
        !Object.hasOwn(admitted, index) ||
        !matchesAdmittedOperationValue(raw[index], admitted[index])
      ) {
        return false;
      }
    }
    return Object.keys(raw).length === raw.length;
  }
  if (!isPlainObject(raw) || !isPlainObject(admitted)) {
    return false;
  }
  const rawKeys = Object.keys(raw);
  const admittedKeys = Object.keys(admitted);
  if (rawKeys.length !== admittedKeys.length) return false;
  for (let index = 0; index < rawKeys.length; index++) {
    const key = rawKeys[index]!;
    if (!Object.hasOwn(admitted, key) || !matchesAdmittedOperationValue(raw[key], admitted[key])) {
      return false;
    }
  }
  return true;
}

/** A sequence can grow past the opening file. Replay checks each note on its actual revision. */
export function workspaceOperationDuration(
  format: VideoWorkspace['formatVersion'],
  sourceDuration: number,
  operation: unknown
): number {
  return (format === 5 || format === 7) &&
    isRecord(operation) &&
    (operation['target'] === 'annotation' || operation['target'] === 'canvasComment')
    ? Number.MAX_SAFE_INTEGER
    : sourceDuration;
}

function parseWorkspaceHistory(
  raw: unknown[],
  format: VideoWorkspace['formatVersion'],
  source: ReviewSource,
  report: Report,
  operationLifetime: ReviewOperationLifetime,
  alignedHistory?: readonly ReviewOperation[],
  reader?: RampFormat
): { history: ReviewOperation[]; discardedHeaderChanges: Set<number> } | null {
  const history: ReviewOperation[] = [];
  const ids = new Set<string>();
  const discardedHeaderChanges = new Set<number>();
  const alignedById =
    alignedHistory && alignedHistory.length > 0
      ? new Map(alignedHistory.map((operation) => [operation.id, operation]))
      : null;
  for (const [index, value] of raw.entries()) {
    const candidate =
      alignedById && isPlainObject(value) && typeof value['id'] === 'string'
        ? alignedById.get(value['id'])
        : undefined;
    const matched = candidate !== undefined && matchesAdmittedOperationValue(value, candidate);
    const operation = matched
      ? candidate
      : parseReviewOperation(
          value,
          workspaceOperationDuration(format, source.duration, value),
          operationLifetime,
          reader
        );
    if (!operation || ids.has(operation.id)) {
      report({
        check: 'history-operation',
        reason: operation ? 'duplicate-operation' : 'invalid',
        operationIndex: index,
      });
      return null;
    }
    ids.add(operation.id);
    if (
      format !== 5 &&
      !matched &&
      operation !== value &&
      isDiscardedHeaderChange(value, operation)
    )
      discardedHeaderChanges.add(index);
    history.push(operation);
  }
  return { history, discardedHeaderChanges };
}

/** Replays current and legacy baselines, returning only a fixed-point workspace state. */
function parseWorkspaceDocument(args: {
  history: readonly ReviewOperation[];
  cursor: number;
  source: ReviewSource;
  rawAdvanced: unknown;
  reader: RampFormat | undefined;
  completeBaseline?: ReviewDocument;
  discardedHeaderChanges: ReadonlySet<number>;
  report: Report;
}): {
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  history: ReviewOperation[];
  cursor: number;
} | null {
  const currentAdvanced = loadQuickEditAdvancedState(args.rawAdvanced, undefined, args.reader);
  const baseline = currentAdvanced
    ? reviewAdvancedContentBaseline(currentAdvanced)
    : createQuickEditAdvancedContent();
  if (
    args.completeBaseline &&
    (!currentAdvanced ||
      JSON.stringify(baseline) !==
        JSON.stringify(reviewAdvancedContentBaseline(args.completeBaseline.advancedContent)))
  ) {
    args.report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  let replayed: ReturnType<typeof replayStoredReviewHistory>;
  try {
    replayed = replayStoredReviewHistory({ ...args, baseline: args.completeBaseline ?? baseline });
  } catch (error) {
    args.report(replayFailure(error));
    return null;
  }
  if (args.completeBaseline?.sequence && currentAdvanced)
    return { ...replayed, advanced: currentAdvanced };
  let segments;
  try {
    segments = buildReviewTimeMap(args.source.duration, replayed.document.edits);
  } catch {
    args.report({ check: 'timeline', reason: 'invalid' });
    return null;
  }
  const advanced = currentAdvanced ?? loadQuickEditAdvancedState(args.rawAdvanced, segments);
  if (!advanced) {
    args.report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  if (!currentAdvanced) {
    const migratedBaseline = reviewAdvancedContentBaseline(advanced);
    try {
      replayed = replayStoredReviewHistory({ ...args, baseline: migratedBaseline });
    } catch (error) {
      args.report(replayFailure(error));
      return null;
    }
  }
  return { ...replayed, advanced };
}

/** Checks baseline and before/after effect bindings; raw registry admission remains separate. */
function validEffectSnapshotClosure(
  snapshots: readonly ReviewAnnotationEffectSnapshot[],
  advanced: QuickEditAdvancedState,
  history: readonly ReviewOperation[],
  duration: number,
  referencedIds?: Set<string>
): boolean {
  const documents = new Map(
    snapshots.map((snapshot) => [
      snapshot.id,
      readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256),
    ])
  );
  const content = [
    advanced,
    ...history.flatMap((operation) => {
      const pair = reviewHistoryContent(operation);
      return pair ? [pair.before, pair.after] : [];
    }),
  ];
  return content.every((state) =>
    (state.annotationEffects?.instances ?? []).every((instance) => {
      const document = documents.get(instance.snapshotId);
      if (
        document === undefined ||
        document === null ||
        (instance.timeDomain !== 'result' && instance.end > duration) ||
        !reviewAnnotationEffectMatchesDocument(instance, document)
      ) {
        return false;
      }
      referencedIds?.add(instance.snapshotId);
      return true;
    })
  );
}

/** Rejects corrupt history, including invalid operations in the unapplied redo suffix. */
function parseWorkspace(
  value: unknown,
  report: Report,
  operationLifetime: ReviewOperationLifetime,
  retainAdmittedSnapshot = false,
  alignWith?: unknown,
  reader?: RampFormat
): { workspace: VideoWorkspace; document: ReviewDocument } | null {
  if (
    !isRecord(value) ||
    'historyLength' in value ||
    'historyStart' in value ||
    (value['formatVersion'] !== 1 &&
      value['formatVersion'] !== 2 &&
      value['formatVersion'] !== 3 &&
      value['formatVersion'] !== 4 &&
      value['formatVersion'] !== 5) ||
    !aggregateId(value['aggregateId']) ||
    (value['generation'] !== undefined && !aggregateId(value['generation'])) ||
    !aggregateId(value['sourceAssetId']) ||
    (value['sourceMediaId'] !== undefined && !aggregateId(value['sourceMediaId'])) ||
    !revision(value['revision']) ||
    !timestamp(value['createdAt']) ||
    !timestamp(value['updatedAt']) ||
    value['updatedAt'] < value['createdAt'] ||
    !Array.isArray(value['history']) ||
    typeof value['cursor'] !== 'number' ||
    !Number.isSafeInteger(value['cursor']) ||
    value['cursor'] < 0 ||
    value['cursor'] > value['history'].length
  )
    return null;
  const format = value['formatVersion'];
  const hasProject = format === 3 || format === 4 || format === 5;
  const project = hasProject ? parseWorkspaceProject(value['project']) : undefined;
  if (project === null || (!hasProject && 'project' in value)) {
    report({ check: 'project-metadata', reason: 'invalid' });
    return null;
  }
  const complete = format === 2 || format === 4 || format === 5;
  const source = parseReviewSource(value['source']);
  if (!source) {
    report({ check: 'source-metadata', reason: 'invalid' });
    return null;
  }
  const completeBaseline = complete
    ? parseReviewDocumentBaseline(value['baseline'], source.duration, reader)
    : undefined;
  if (
    completeBaseline === null ||
    (!complete && 'baseline' in value) ||
    (format === 5) !== (completeBaseline?.sequence !== undefined)
  )
    return null;
  const alignedReference =
    operationLifetime === 'transient' &&
    (format === 4 || format === 5) &&
    completeBaseline !== undefined
      ? getAdmittedVideoWorkspaceSnapshot(alignWith)
      : null;
  const alignedHistory =
    alignedReference &&
    alignedReference.formatVersion === format &&
    alignedReference.baseline !== undefined &&
    alignedReference.source.duration === source.duration
      ? alignedReference.history
      : undefined;
  const admitted = parseWorkspaceHistory(
    value['history'],
    format,
    source,
    report,
    operationLifetime,
    alignedHistory,
    reader
  );
  if (!admitted) return null;
  const isEditOperation = (
    operation: ReviewOperation
  ): operation is Extract<
    ReviewOperation,
    { target: 'edit' | 'editBatch' | 'timelineDeleteBatch' | 'timelineInsertBatch' }
  > =>
    operation.target === 'edit' ||
    operation.target === 'editBatch' ||
    operation.target === 'timelineDeleteBatch' ||
    operation.target === 'timelineInsertBatch';
  if (
    admitted.history.some(
      (operation) => isEditOperation(operation) && operation.preserveAnnotationTextAnchors === true
    ) &&
    (!isRecord(value['advanced']) ||
      !supportsAdvancedSchema(value['advanced']['schemaVersion'], 43) ||
      (complete &&
        (!isRecord(value['baseline']) ||
          !isRecord(value['baseline']['advancedContent']) ||
          !supportsAdvancedSchema(value['baseline']['advancedContent']['schemaVersion'], 43))))
  ) {
    report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  if (
    admitted.history.some(
      (operation) => isEditOperation(operation) && operation.preserveAudioAnchors === true
    ) &&
    (!isRecord(value['advanced']) ||
      !supportsAdvancedSchema(value['advanced']['schemaVersion'], 44) ||
      (complete &&
        (!isRecord(value['baseline']) ||
          !isRecord(value['baseline']['advancedContent']) ||
          !supportsAdvancedSchema(value['baseline']['advancedContent']['schemaVersion'], 44))))
  ) {
    report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  if (
    admitted.history.some(
      (operation) => isEditOperation(operation) && operation.preserveInteractionAnchors === true
    ) &&
    (!isRecord(value['advanced']) ||
      !supportsAdvancedSchema(value['advanced']['schemaVersion'], 45) ||
      (complete &&
        (!isRecord(value['baseline']) ||
          !isRecord(value['baseline']['advancedContent']) ||
          !supportsAdvancedSchema(value['baseline']['advancedContent']['schemaVersion'], 45))))
  ) {
    report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  if (
    admitted.history.some(
      (operation) => isEditOperation(operation) && operation.preserveWebcamAnchors === true
    ) &&
    (!isRecord(value['advanced']) ||
      !supportsAdvancedSchema(value['advanced']['schemaVersion'], 46) ||
      (complete &&
        (!isRecord(value['baseline']) ||
          !isRecord(value['baseline']['advancedContent']) ||
          !supportsAdvancedSchema(value['baseline']['advancedContent']['schemaVersion'], 46))))
  ) {
    report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  const companionClock =
    completeBaseline?.edits.some(hasIndependentFreezeSettings) ||
    admitted.history.some(usesIndependentFreezeSettings);
  const heldAudio = admitted.history.some(
    (operation) => isEditOperation(operation) && operation.preserveHeldAudioAnchors === true
  );
  const freezeSchema = companionClock ? 49 : 48;
  if (
    (companionClock || heldAudio) &&
    (!isRecord(value['advanced']) ||
      !supportsAdvancedSchema(value['advanced']['schemaVersion'], freezeSchema) ||
      (complete &&
        (!isRecord(value['baseline']) ||
          !isRecord(value['baseline']['advancedContent']) ||
          !supportsAdvancedSchema(
            value['baseline']['advancedContent']['schemaVersion'],
            freezeSchema
          ))))
  ) {
    report({ check: 'advanced-state', reason: 'invalid' });
    return null;
  }
  const parsed = parseWorkspaceDocument({
    ...admitted,
    cursor: value['cursor'],
    source,
    rawAdvanced: value['advanced'],
    reader,
    ...(completeBaseline ? { completeBaseline } : {}),
    report,
  });
  if (!parsed) return null;
  const { advanced, history, cursor } = parsed;
  const effectSnapshots =
    value['effectSnapshots'] === undefined
      ? undefined
      : parseReviewAnnotationEffectSnapshots(value['effectSnapshots']);
  const referencedEffectSnapshotIds =
    retainAdmittedSnapshot && operationLifetime === 'retained' ? new Set<string>() : undefined;
  if (
    effectSnapshots === null ||
    !validEffectSnapshotClosure(
      effectSnapshots ?? [],
      advanced,
      history,
      source.duration,
      referencedEffectSnapshotIds
    )
  ) {
    report({ check: 'effect-snapshots', reason: 'invalid' });
    return null;
  }
  const workspace: VideoWorkspace = {
    aggregateId: value['aggregateId'],
    ...(typeof value['generation'] === 'string' ? { generation: value['generation'] } : {}),
    ...(typeof value['sourceMediaId'] === 'string'
      ? { sourceMediaId: value['sourceMediaId'] }
      : {}),
    formatVersion: value['formatVersion'],
    ...(project ? { project } : {}),
    ...(completeBaseline ? { baseline: completeBaseline } : {}),
    source,
    sourceAssetId: value['sourceAssetId'],
    ...(effectSnapshots ? { effectSnapshots } : {}),
    revision: value['revision'],
    history,
    cursor,
    advanced,
    createdAt: value['createdAt'],
    updatedAt: value['updatedAt'],
  };
  if (value['typing'] !== undefined) {
    const typing = parseVideoWorkspaceTyping(value['typing'], workspace, parsed.document);
    if (!typing) return null;
    workspace.typing = typing;
  }
  if (retainAdmittedSnapshot && operationLifetime === 'retained') {
    const snapshot = createAdmittedWorkspaceSnapshot(workspace);
    const allEffectSnapshotsReferenced = (effectSnapshots ?? []).every((entry) =>
      referencedEffectSnapshotIds!.has(entry.id)
    );
    admittedWorkspaces.set(workspace, snapshot);
    admittedDocuments.set(workspace, parsed.document);
    admittedDocuments.set(snapshot, parsed.document);
    admittedEffectSnapshotsReferenced.set(snapshot, allEffectSnapshotsReferenced);
  }
  return { workspace, document: parsed.document };
}

type WorkspaceInspection<T> =
  | { workspace: T; document: ReviewDocument; failure: null }
  | { workspace: null; document: null; failure: VideoWorkspaceDiagnostic };

/** Full snapshot read. These versions never enter incremental admission. */
export type RampWorkspaceInspection = WorkspaceInspection<RampWorkspace>;

/** Check the whole retained history. The ramp reader never issues a reusable save admission. */
export function inspectVideoWorkspace(value: unknown, reader: RampFormat): RampWorkspaceInspection;
export function inspectVideoWorkspace(
  value: unknown,
  operationLifetime?: ReviewOperationLifetime,
  alignWith?: unknown
): WorkspaceInspection<VideoWorkspace>;
export function inspectVideoWorkspace(
  value: unknown,
  operationLifetime: ReviewOperationLifetime | RampFormat = 'retained',
  alignWith?: unknown
): WorkspaceInspection<VideoWorkspace | RampWorkspace> {
  let failure: VideoWorkspaceDiagnostic = { check: 'workspace-envelope', reason: 'invalid' };
  const report: Report = (detail) => {
    failure = detail;
  };
  if (operationLifetime === readSpeedRamps) {
    if (isRecord(value)) {
      const version = value['formatVersion'];
      if (version === 6 || version === 7) {
        // Reuse the complete Review / Sequence layout only inside this transient check.
        const checked = parseWorkspace(
          { ...value, formatVersion: version === 6 ? 4 : 5 },
          report,
          'transient',
          false,
          undefined,
          readSpeedRamps
        );
        if (checked)
          return {
            workspace: { ...checked.workspace, formatVersion: version },
            document: checked.document,
            failure: null,
          };
      }
    }
  } else {
    const admitted = parseWorkspace(
      value,
      report,
      operationLifetime,
      operationLifetime === 'retained',
      alignWith
    );
    if (admitted) return { ...admitted, failure: null };
  }
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? Math.min(value, 1_000_000)
      : undefined;
  return {
    workspace: null,
    document: null,
    failure: {
      ...failure,
      cursor: isRecord(value) ? count(value['cursor']) : undefined,
      historyLength:
        isRecord(value) && Array.isArray(value['history'])
          ? count(value['history'].length)
          : undefined,
    },
  };
}

/** Compatibility parser for callers that only need strict admission. */
export function parseVideoWorkspace(value: unknown): VideoWorkspace | null {
  return inspectVideoWorkspace(value, 'retained').workspace;
}

/** Full parser admission that retains a private immutable snapshot for warm save reuse. */
export function parseAdmittedVideoWorkspace(value: unknown): VideoWorkspace | null {
  return parseWorkspace(value, () => {}, 'retained', true)?.workspace ?? null;
}

/** Parses field recovery without promoting its text into committed annotation content. */
export function parseVideoWorkspaceDraft(
  value: unknown,
  duration: number
): VideoWorkspaceDraft | null {
  if (
    !isRecord(value) ||
    !aggregateId(value['aggregateId']) ||
    !revision(value['revision']) ||
    !timestamp(value['updatedAt'])
  )
    return null;
  const annotation = parseReviewAnnotation(value['annotation'], duration, true);
  const before = value['before'] === null ? null : parseReviewAnnotation(value['before'], duration);
  if (
    !annotation ||
    (!before && value['before'] !== null) ||
    (before && before.id !== annotation.id)
  )
    return null;
  return {
    aggregateId: value['aggregateId'],
    revision: value['revision'],
    annotation,
    before,
    updatedAt: value['updatedAt'],
  };
}

/** Prepares an append from the current mutation's fresh admitted values; it owns no durable authority. */
export function prepareCanonicalVideoWorkspaceAppend(
  previous: VideoWorkspace,
  operation: ReviewOperation,
  merged: readonly ReviewAnnotationEffectSnapshot[] | undefined,
  document: ReviewDocument
): VideoWorkspace | null {
  const history = previous.history.slice(0, previous.cursor);
  const revision = previous.revision + 1;
  const updatedAt = Math.max(Date.now(), previous.updatedAt);
  if (
    !Number.isSafeInteger(revision) ||
    !Number.isFinite(updatedAt) ||
    history.some((retained) => retained.id === operation.id)
  )
    return null;
  if ((previous.formatVersion === 5) !== (document.sequence !== undefined)) return null;
  if (!document.sequence) {
    let segments;
    try {
      segments = buildReviewTimeMap(previous.source.duration, document.edits);
    } catch {
      return null;
    }
    if (
      document.advancedContent.annotationEffects?.textClips?.some((clip) => clip.visualAnchor) &&
      !reviewAnnotationTextWorkFitsSegments(
        document.advancedContent.annotationEffects.textClips,
        segments
      )
    )
      return null;
  }
  const candidate = pruneReviewAnnotationEffectSnapshots(
    withoutVideoWorkspaceTyping({
      ...previous,
      ...(merged ? { effectSnapshots: [...merged] } : {}),
      revision,
      updatedAt,
      cursor: history.length + 1,
      history: [...history, operation],
    })
  );
  if (
    !validEffectSnapshotClosure(
      candidate.effectSnapshots ?? [],
      candidate.advanced,
      reviewHistoryContent(operation) ? [operation] : [],
      previous.source.duration
    )
  )
    return null;
  if (operation.target === 'advancedContent')
    candidate.history[candidate.history.length - 1] =
      createReviewAdvancedContentOperation(operation) ?? operation;
  return candidate;
}

/** Returns the immutable parser-admitted snapshot if this workspace was admitted by this parser. */
export function getAdmittedVideoWorkspaceSnapshot(workspace: unknown): VideoWorkspace | null {
  if (!isRecord(workspace)) return null;
  return admittedWorkspaces.get(workspace) ?? null;
}

/** Consumes the admitted document built by `parseAdmittedVideoWorkspace` without re-replaying. */
export function takeAdmittedVideoWorkspaceDocument(workspace: unknown): ReviewDocument | null {
  if (!isRecord(workspace)) return null;
  const document = admittedDocuments.get(workspace) ?? null;
  if (document) admittedDocuments.delete(workspace);
  return document;
}

/** Returns the parser-admitted document for an admitted workspace or internal snapshot. */
export function getAdmittedVideoWorkspaceDocument(workspace: unknown): ReviewDocument | null {
  if (!isRecord(workspace)) return null;
  return admittedDocuments.get(workspace) ?? null;
}

/** Aligns freshly parsed transient operations with an immutable parser-admitted workspace. */
export function alignWorkspaceHistoryOperations(
  workspace: VideoWorkspace,
  reference: unknown
): ReadonlyMap<number, ReviewOperation> | null {
  const admitted = getAdmittedVideoWorkspaceSnapshot(reference);
  if (
    !admitted ||
    (admitted.formatVersion !== 4 && admitted.formatVersion !== 5) ||
    admitted.baseline === undefined ||
    workspace.formatVersion !== admitted.formatVersion ||
    workspace.baseline === undefined ||
    workspace.source.duration !== admitted.source.duration
  )
    return null;
  const admittedById = new Map(admitted.history.map((operation) => [operation.id, operation]));
  const alignedByIndex = new Map<number, ReviewOperation>();
  for (let index = 0; index < workspace.history.length; index++) {
    const operation = workspace.history[index];
    if (!operation) continue;
    const candidate = admittedById.get(operation.id);
    if (candidate && sameReviewWorkspaceValue(operation, candidate)) {
      workspace.history[index] = candidate;
      alignedByIndex.set(index, candidate);
    }
  }
  return alignedByIndex;
}

/** Prepares an immutable canonical warm format4 save from fresh parser-admitted values. */
export function prepareCanonicalWarmVideoWorkspaceSave(args: {
  previous: VideoWorkspace;
  captured: VideoWorkspace;
  updatedAt: number;
  project: VideoWorkspaceProject;
}): ((allocatedRevision: number) => VideoWorkspace | null) | null {
  const base = admittedWorkspaces.get(args.captured);
  if (
    !base ||
    (base.formatVersion !== 4 && base.formatVersion !== 5) ||
    base.baseline === undefined ||
    args.previous.aggregateId !== base.aggregateId ||
    args.previous.generation !== base.generation ||
    args.previous.sourceAssetId !== base.sourceAssetId ||
    args.previous.sourceMediaId !== base.sourceMediaId ||
    !sameReviewWorkspaceValue(args.previous.source, base.source) ||
    args.previous.formatVersion !== base.formatVersion ||
    args.previous.baseline === undefined ||
    !timestamp(args.previous.createdAt) ||
    !timestamp(args.updatedAt) ||
    args.updatedAt < args.previous.createdAt
  )
    return null;
  const project = parseWorkspaceProject(args.project);
  if (!project) return null;
  const unchanged = new Map(args.previous.history.map((operation) => [operation.id, operation]));
  const encodedHistory: ReviewOperation[] = [];
  for (const operation of base.history) {
    if (operation.target !== 'advancedContent') {
      encodedHistory.push(operation);
      continue;
    }
    const existing = unchanged.get(operation.id);
    if (existing && sameReviewWorkspaceValue(existing, operation)) {
      encodedHistory.push(operation);
      continue;
    }
    const compact = createReviewAdvancedContentOperation(operation);
    if (compact?.target !== 'sourceAudio') {
      encodedHistory.push(operation);
      continue;
    }
    const parsed = parseReviewOperation(compact, base.source.duration);
    if (!parsed) return null;
    encodedHistory.push(parsed);
  }
  const frozenProject = deepFreeze(project);
  const frozenHistory = Object.freeze([...encodedHistory]) as ReviewOperation[];
  const pruned = pruneReviewAnnotationEffectSnapshots({
    ...base,
    project: frozenProject,
    createdAt: args.previous.createdAt,
    updatedAt: args.updatedAt,
    history: encodedHistory,
  });
  const frozenSnapshots =
    pruned.effectSnapshots === undefined
      ? undefined
      : (Object.freeze([...pruned.effectSnapshots]) as ReviewAnnotationEffectSnapshot[]);
  const baseDocument = admittedDocuments.get(base) ?? null;
  const { effectSnapshots: _previousSnapshots, ...baseWithoutSnapshots } = base;
  return (allocatedRevision: number): VideoWorkspace | null => {
    if (!revision(allocatedRevision)) return null;
    const nextSnapshot: VideoWorkspace = Object.freeze({
      ...baseWithoutSnapshots,
      project: frozenProject,
      ...(frozenSnapshots === undefined ? {} : { effectSnapshots: frozenSnapshots }),
      revision: allocatedRevision,
      createdAt: args.previous.createdAt,
      updatedAt: args.updatedAt,
      history: frozenHistory,
    });
    const next: VideoWorkspace = {
      ...nextSnapshot,
      history: [...encodedHistory],
      ...(frozenSnapshots === undefined ? {} : { effectSnapshots: [...frozenSnapshots] }),
    };
    admittedWorkspaces.set(next, nextSnapshot);
    admittedEffectSnapshotsReferenced.set(nextSnapshot, true);
    if (baseDocument) {
      admittedDocuments.set(nextSnapshot, baseDocument);
      admittedDocuments.set(next, baseDocument);
    }
    return next;
  };
}

function matchesAdmittedWorkspace(workspace: VideoWorkspace, admitted: VideoWorkspace): boolean {
  if (
    'historyLength' in workspace ||
    'historyStart' in workspace ||
    workspace.aggregateId !== admitted.aggregateId ||
    workspace.generation !== admitted.generation ||
    workspace.sourceMediaId !== admitted.sourceMediaId ||
    workspace.formatVersion !== admitted.formatVersion ||
    workspace.sourceAssetId !== admitted.sourceAssetId ||
    workspace.revision !== admitted.revision ||
    workspace.cursor !== admitted.cursor ||
    workspace.createdAt !== admitted.createdAt ||
    workspace.updatedAt !== admitted.updatedAt
  ) {
    return false;
  }
  const hasProject =
    admitted.formatVersion === 3 || admitted.formatVersion === 4 || admitted.formatVersion === 5;
  if (
    hasProject
      ? !sameReviewWorkspaceValue(workspace.project, admitted.project)
      : 'project' in workspace
  ) {
    return false;
  }
  const complete =
    admitted.formatVersion === 2 || admitted.formatVersion === 4 || admitted.formatVersion === 5;
  if (
    complete
      ? !sameReviewWorkspaceValue(workspace.baseline, admitted.baseline)
      : 'baseline' in workspace
  ) {
    return false;
  }
  if (
    admitted.typing === undefined
      ? workspace.typing !== undefined
      : !sameReviewWorkspaceValue(workspace.typing, admitted.typing)
  ) {
    return false;
  }
  if (
    !sameReviewWorkspaceValue(workspace.source, admitted.source) ||
    !sameReviewWorkspaceValue(workspace.advanced, admitted.advanced) ||
    (admitted.effectSnapshots === undefined
      ? workspace.effectSnapshots !== undefined
      : !sameReviewWorkspaceValue(workspace.effectSnapshots, admitted.effectSnapshots))
  ) {
    return false;
  }
  if (!Array.isArray(workspace.history) || workspace.history.length !== admitted.history.length) {
    return false;
  }
  for (let index = 0; index < admitted.history.length; index++) {
    if (workspace.history[index] !== admitted.history[index]) return false;
  }
  return true;
}

/**
 * Materializes a fresh workspace envelope and history array while reusing already-detached,
 * deeply frozen metadata (`project`, `baseline`, `source`, `effectSnapshots`, `advanced`,
 * `typing`) owned by the admitted snapshot.
 */
function materializeWorkspaceEnvelopeFromAdmitted(
  admitted: VideoWorkspace,
  history: ReviewOperation[],
  cursor: number,
  revisionValue = admitted.revision,
  updatedAtValue = admitted.updatedAt
): VideoWorkspace {
  return {
    aggregateId: admitted.aggregateId,
    ...(admitted.generation !== undefined ? { generation: admitted.generation } : {}),
    ...(admitted.sourceMediaId !== undefined ? { sourceMediaId: admitted.sourceMediaId } : {}),
    formatVersion: admitted.formatVersion,
    ...(admitted.project !== undefined ? { project: admitted.project } : {}),
    ...(admitted.baseline !== undefined ? { baseline: admitted.baseline } : {}),
    source: admitted.source,
    sourceAssetId: admitted.sourceAssetId,
    ...(admitted.effectSnapshots !== undefined
      ? { effectSnapshots: admitted.effectSnapshots }
      : {}),
    revision: revisionValue,
    history,
    cursor,
    advanced: admitted.advanced,
    createdAt: admitted.createdAt,
    updatedAt: updatedAtValue,
    ...(admitted.typing !== undefined ? { typing: admitted.typing } : {}),
  };
}

/** Clones an unmodified parser-admitted workspace envelope and history while retaining its deeply frozen metadata, local provenance, and document. */
export function cloneAdmittedVideoWorkspace(workspace: VideoWorkspace): VideoWorkspace | null {
  const admitted = admittedWorkspaces.get(workspace);
  const document = admitted ? admittedDocuments.get(admitted) : undefined;
  if (!admitted || !document || !matchesAdmittedWorkspace(workspace, admitted)) {
    return null;
  }
  const cloned = materializeWorkspaceEnvelopeFromAdmitted(
    admitted,
    [...admitted.history],
    admitted.cursor
  );
  admittedWorkspaces.set(cloned, admitted);
  admittedDocuments.set(cloned, document);
  return cloned;
}

/** Preserves local admitted provenance and deeply frozen admitted metadata when only durable revision and updatedAt advance. */
export function advanceAdmittedVideoWorkspaceMetadata(
  previous: VideoWorkspace,
  revisionValue: number,
  updatedAtValue: number
): VideoWorkspace | null {
  const admitted = admittedWorkspaces.get(previous);
  const document = admitted ? admittedDocuments.get(admitted) : undefined;
  if (
    !admitted ||
    !document ||
    !matchesAdmittedWorkspace(previous, admitted) ||
    !revision(revisionValue) ||
    !timestamp(updatedAtValue) ||
    updatedAtValue < admitted.createdAt
  ) {
    return null;
  }
  const nextSnapshot: VideoWorkspace = Object.freeze({
    ...admitted,
    revision: revisionValue,
    updatedAt: updatedAtValue,
  });
  const next = materializeWorkspaceEnvelopeFromAdmitted(
    admitted,
    [...admitted.history],
    admitted.cursor,
    revisionValue,
    updatedAtValue
  );
  admittedWorkspaces.set(next, nextSnapshot);
  admittedDocuments.set(next, document);
  admittedDocuments.set(nextSnapshot, document);
  if (admittedEffectSnapshotsReferenced.has(admitted)) {
    admittedEffectSnapshotsReferenced.set(
      nextSnapshot,
      admittedEffectSnapshotsReferenced.get(admitted)!
    );
  }
  if (admittedHistoryBytes.has(admitted)) {
    admittedHistoryBytes.set(nextSnapshot, admittedHistoryBytes.get(admitted)!);
  }
  return next;
}

export type LocalAdvancedContentAppendAdmission =
  | { status: 'admitted'; workspace: VideoWorkspace }
  | {
      status: 'invalid';
      reason?: 'audio-outside-timeline' | 'focus-outside-timeline' | 'focus-binding-conflict';
    }
  | { status: 'fallback' };

function invalidLocalAppend(error: unknown): LocalAdvancedContentAppendAdmission {
  return error instanceof ReviewHistoryError && isReviewPlacementFailure(error.reason)
    ? { status: 'invalid', reason: error.reason }
    : { status: 'invalid' };
}

/**
 * Narrow local fast path for a single ordinary `advancedContent` append on an unmodified
 * parser-admitted workspace at the end of history. Returns a fresh workspace envelope and
 * history array retaining deeply frozen admitted metadata; when history hits retention limits
 * on a format 4 workspace with a complete baseline, folds up to 16 oldest prefix operations
 * incrementally without full replay. Any untrusted, branched, resource-adding, legacy-header,
 * unpruned-snapshot, or large-compaction case falls back to full admission.
 */
export function tryAdmitLocalAdvancedContentAppend(args: {
  workspace: VideoWorkspace;
  rawOperation: unknown;
  operation: Extract<ReviewOperation, { target: 'advancedContent' }>;
}): LocalAdvancedContentAppendAdmission {
  const { workspace, rawOperation, operation } = args;
  const admitted = admittedWorkspaces.get(workspace);
  const currentDocument = admitted ? admittedDocuments.get(admitted) : undefined;
  if (
    !admitted ||
    !currentDocument ||
    admittedEffectSnapshotsReferenced.get(admitted) !== true ||
    !matchesAdmittedWorkspace(workspace, admitted) ||
    admitted.cursor !== admitted.history.length ||
    getAdmittedReviewOperation(operation, admitted.source.duration) !== operation ||
    isDiscardedHeaderChange(rawOperation, operation) ||
    hasAddedContentResourceBinding(operation.before, operation.after)
  ) {
    return { status: 'fallback' };
  }
  if (admitted.history.some((entry) => entry.id === operation.id)) {
    return { status: 'invalid' };
  }
  let nextDocument: ReviewDocument;
  try {
    nextDocument = applyReviewOperation(currentDocument, operation, admitted.source);
  } catch (error) {
    return invalidLocalAppend(error);
  }
  if (
    !validEffectSnapshotClosure(
      admitted.effectSnapshots ?? [],
      admitted.advanced,
      [operation],
      admitted.source.duration
    )
  ) {
    return { status: 'invalid' };
  }
  return admitLocalHistoryTail(
    admitted,
    [...admitted.history, operation],
    nextDocument,
    getAdmittedHistoryBytes(admitted) + reviewOperationEncodedBytes(operation) + 1
  );
}

/** Source edit commits use the same canonical reconciliation as a full history replay. */
export function tryAdmitLocalSourceEditAppend(
  workspace: VideoWorkspace,
  operation: Extract<ReviewOperation, { target: 'edit' | 'editBatch' }>
): LocalAdvancedContentAppendAdmission {
  const admitted = admittedWorkspaces.get(workspace);
  const currentDocument = admitted ? admittedDocuments.get(admitted) : undefined;
  if (
    !admitted ||
    !currentDocument ||
    admitted.formatVersion !== 4 ||
    admitted.baseline === undefined ||
    admittedEffectSnapshotsReferenced.get(admitted) !== true ||
    !matchesAdmittedWorkspace(workspace, admitted) ||
    admitted.cursor !== admitted.history.length ||
    getAdmittedReviewOperation(operation, admitted.source.duration) !== operation ||
    !reviewOperationSupportsBaselineSchema(
      operation,
      admitted.baseline.advancedContent.schemaVersion
    ) ||
    !reviewOperationSupportsBaselineSchema(operation, admitted.advanced.schemaVersion)
  )
    return { status: 'fallback' };

  if (admitted.history.some((entry) => entry.id === operation.id)) return { status: 'invalid' };

  let nextDocument: ReviewDocument;
  try {
    nextDocument = applyReviewOperation(currentDocument, operation, admitted.source);
    buildReviewTimeMap(admitted.source.duration, nextDocument.edits);
  } catch (error) {
    return invalidLocalAppend(error);
  }
  if (hasAddedContentResourceBinding(currentDocument.advancedContent, nextDocument.advancedContent))
    return { status: 'fallback' };

  return admitLocalHistoryTail(
    admitted,
    [...admitted.history, operation],
    nextDocument,
    getAdmittedHistoryBytes(admitted) + reviewOperationEncodedBytes(operation) + 1
  );
}

/** Reuses the already admitted prefix for an explicitly validated text typing group. */
export function tryAdmitLocalTypingChange(
  workspace: VideoWorkspace,
  change: VideoWorkspaceTypingChange
): LocalAdvancedContentAppendAdmission {
  const admitted = admittedWorkspaces.get(workspace);
  const currentDocument = admitted ? admittedDocuments.get(admitted) : undefined;
  if (
    !admitted ||
    !currentDocument ||
    (admitted.formatVersion !== 4 && admitted.formatVersion !== 5) ||
    admitted.baseline === undefined ||
    admittedEffectSnapshotsReferenced.get(admitted) !== true ||
    !matchesAdmittedWorkspace(workspace, admitted) ||
    admitted.cursor !== admitted.history.length ||
    (change.continuation && admitted.typing?.operationId === null)
  )
    return { status: 'fallback' };

  // The canonical typing owner proves the current content and group identity.
  const prepared = prepareVideoWorkspaceTyping(admitted, currentDocument, change);
  const rawOperation = prepared.history.at(-1);
  const tail = change.continuation ? admitted.history.at(-1) : undefined;
  if (!rawOperation || rawOperation.target !== 'advancedContent') return { status: 'fallback' };
  if (!change.continuation && admitted.history.some((entry) => entry.id === rawOperation.id))
    return { status: 'invalid' };

  const operation = parseReviewOperation(rawOperation, admitted.source.duration);
  if (!operation || operation.target !== 'advancedContent') return { status: 'invalid' };
  if (
    isDiscardedHeaderChange(rawOperation, operation) ||
    hasAddedContentResourceBinding(operation.before, operation.after) ||
    !sameReviewWorkspaceValue(prepared.baseline, admitted.baseline)
  )
    return { status: 'fallback' };

  let nextDocument: ReviewDocument;
  try {
    // Continuation replaces the retained tail, but the live document is already past its start.
    nextDocument = applyReviewOperation(
      currentDocument,
      { ...operation, before: change.before },
      admitted.source
    );
  } catch (error) {
    return invalidLocalAppend(error);
  }
  const nextHistory = [...prepared.history.slice(0, -1), operation];
  const typing = parseVideoWorkspaceTyping(
    prepared.typing,
    { ...prepared, history: nextHistory },
    nextDocument
  );
  if (
    !typing ||
    !validEffectSnapshotClosure(
      admitted.effectSnapshots ?? [],
      admitted.advanced,
      [operation],
      admitted.source.duration
    )
  )
    return { status: 'invalid' };

  const nextBytes =
    getAdmittedHistoryBytes(admitted) +
    reviewOperationEncodedBytes(operation) +
    1 -
    (tail ? reviewOperationEncodedBytes(tail) + 1 : 0);
  return admitLocalHistoryTail(admitted, nextHistory, nextDocument, nextBytes, deepFreeze(typing));
}

/** Retains the proved history prefix and folds only the bounded oldest prefix when necessary. */
function admitLocalHistoryTail(
  admitted: VideoWorkspace,
  nextHistory: ReviewOperation[],
  nextDocument: ReviewDocument,
  nextBytes: number,
  typing?: VideoWorkspaceTyping
): LocalAdvancedContentAppendAdmission {
  const { typing: _previousTyping, ...base } = admitted;
  const nextCursor = nextHistory.length;
  const maxBytes = EDITOR_HISTORY_LIMITS.maxBytes - 1;
  if (nextHistory.length <= EDITOR_HISTORY_LIMITS.maxActions && nextBytes <= maxBytes) {
    const nextSnapshot: VideoWorkspace = Object.freeze({
      ...base,
      history: Object.freeze([...nextHistory]) as ReviewOperation[],
      cursor: nextCursor,
      ...(typing ? { typing } : {}),
    });
    const nextWorkspace = materializeWorkspaceEnvelopeFromAdmitted(
      nextSnapshot,
      nextHistory,
      nextCursor
    );
    admittedWorkspaces.set(nextWorkspace, nextSnapshot);
    admittedDocuments.set(nextWorkspace, nextDocument);
    admittedDocuments.set(nextSnapshot, nextDocument);
    admittedEffectSnapshotsReferenced.set(nextSnapshot, true);
    admittedHistoryBytes.set(nextSnapshot, nextBytes);
    return { status: 'admitted', workspace: nextWorkspace };
  }
  if (
    (admitted.formatVersion !== 4 && admitted.formatVersion !== 5) ||
    admitted.baseline === undefined
  ) {
    return { status: 'fallback' };
  }
  let foldedBaseline: ReviewDocument = admitted.baseline;
  let remainingLength = nextHistory.length;
  let remainingBytes = nextBytes;
  let foldedCount = 0;
  while (remainingLength > EDITOR_HISTORY_LIMITS.maxActions || remainingBytes > maxBytes) {
    if (foldedCount >= MAX_LOCAL_NARROW_COMPACT_OPS || foldedCount >= nextHistory.length - 1) {
      return { status: 'fallback' };
    }
    const oldestOp = nextHistory[foldedCount]!;
    try {
      foldedBaseline = applyReviewOperation(foldedBaseline, oldestOp, admitted.source);
    } catch {
      return { status: 'invalid' };
    }
    remainingLength -= 1;
    remainingBytes -= reviewOperationEncodedBytes(oldestOp) + 1;
    foldedCount += 1;
  }
  if (
    foldedBaseline.advancedContent.schemaVersion <
      admitted.baseline.advancedContent.schemaVersion ||
    !supportsAdvancedSchema(foldedBaseline.advancedContent.schemaVersion, 2)
  ) {
    return { status: 'fallback' };
  }
  const frozenBaseline = deepFreeze(foldedBaseline);
  const frozenAdvanced = deepFreeze({
    ...foldedBaseline.advancedContent,
    ui: admitted.advanced.ui,
    ...(admitted.advanced.recoveryV1 ? { recoveryV1: admitted.advanced.recoveryV1 } : {}),
  });
  let allEffectSnapshotsReferenced = true;
  if (admitted.effectSnapshots?.length) {
    const provenIds = new Set<string>();
    for (const instance of frozenBaseline.advancedContent.annotationEffects?.instances ?? []) {
      provenIds.add(instance.snapshotId);
    }
    for (const instance of nextDocument.advancedContent.annotationEffects?.instances ?? []) {
      provenIds.add(instance.snapshotId);
    }
    allEffectSnapshotsReferenced = admitted.effectSnapshots.every((snapshot) =>
      provenIds.has(snapshot.id)
    );
  }
  const remainingHistory = nextHistory.slice(foldedCount);
  const remainingCursor = nextCursor - foldedCount;
  const nextSnapshot: VideoWorkspace = Object.freeze({
    ...base,
    baseline: frozenBaseline,
    advanced: frozenAdvanced,
    history: Object.freeze([...remainingHistory]) as ReviewOperation[],
    cursor: remainingCursor,
    ...(typing ? { typing } : {}),
  });
  const nextWorkspace = materializeWorkspaceEnvelopeFromAdmitted(
    nextSnapshot,
    remainingHistory,
    remainingCursor
  );
  admittedWorkspaces.set(nextWorkspace, nextSnapshot);
  admittedDocuments.set(nextWorkspace, nextDocument);
  admittedDocuments.set(nextSnapshot, nextDocument);
  admittedEffectSnapshotsReferenced.set(nextSnapshot, allEffectSnapshotsReferenced);
  admittedHistoryBytes.set(nextSnapshot, remainingBytes);
  return { status: 'admitted', workspace: nextWorkspace };
}

/**
 * Sequence drafts survive Undo and can point past the original or the restored timeline.
 * Validate new writes separately against the current editable duration.
 */
export function parseRetainedVideoWorkspaceDraft(
  value: unknown,
  workspace: Pick<VideoWorkspace | RampWorkspace, 'formatVersion' | 'source'> | null | undefined
) {
  return workspace
    ? parseVideoWorkspaceDraft(
        value,
        workspace.formatVersion === 5 || workspace.formatVersion === 7
          ? Number.MAX_SAFE_INTEGER
          : workspace.source.duration
      )
    : null;
}
