import { parseWorkspaceProject } from './project-metadata';
import { isDiscardedHeaderChange, replayStoredReviewHistory } from './legacy-header-history';
import { parseVideoWorkspaceTyping, withoutVideoWorkspaceTyping } from './typing';
import { pruneReviewAnnotationEffectSnapshots } from './asset-refs';
import {
  parseReviewAnnotationEffectSnapshots,
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
  reviewAnnotationTextWorkFitsSegments,
} from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  ReviewHistoryError,
  createReviewAdvancedContentOperation,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { createQuickEditAdvancedContent } from '../../../features/video/review/advanced/defaults';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import {
  parseReviewAnnotation,
  parseReviewOperation,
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
import type { VideoWorkspace, VideoWorkspaceDraft, VideoWorkspaceProject } from './contracts';
import { sameReviewWorkspaceValue } from './history-retention';

const admittedWorkspaces = new WeakMap<object, VideoWorkspace>();
const admittedDocuments = new WeakMap<object, ReviewDocument>();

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
    case 'timelineDeleteBatch':
      return operation.edits.some(({ before }) => hasIndependentFreezeSettings(before));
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
    operation.target !== 'timelineDeleteBatch'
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

/** Safe parser location and invariant codes; no retained document values. */
export type VideoWorkspaceDiagnostic = {
  check:
    | 'workspace-envelope'
    | 'project-metadata'
    | 'source-metadata'
    | 'history-operation'
    | 'history-replay'
    | 'advanced-state'
    | 'effect-snapshots'
    | 'timeline'
    | 'workspace-identity'
    | 'draft';
  reason: 'invalid' | 'duplicate-operation' | ReviewHistoryError['reason'];
  operationIndex?: number | undefined;
  target?: ReviewOperation['target'] | undefined;
  cursor?: number | undefined;
  historyLength?: number | undefined;
};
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

function parseWorkspaceHistory(
  raw: unknown[],
  source: ReviewSource,
  report: Report,
  operationLifetime: ReviewOperationLifetime,
  alignedHistory?: readonly ReviewOperation[]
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
      : parseReviewOperation(value, source.duration, operationLifetime);
    if (!operation || ids.has(operation.id)) {
      report({
        check: 'history-operation',
        reason: operation ? 'duplicate-operation' : 'invalid',
        operationIndex: index,
      });
      return null;
    }
    ids.add(operation.id);
    if (!matched && operation !== value && isDiscardedHeaderChange(value, operation))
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
  completeBaseline?: ReviewDocument;
  discardedHeaderChanges: ReadonlySet<number>;
  report: Report;
}): {
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  history: ReviewOperation[];
  cursor: number;
} | null {
  const currentAdvanced = loadQuickEditAdvancedState(args.rawAdvanced);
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
  duration: number
): boolean {
  const documents = new Map(
    snapshots.map((snapshot) => [
      snapshot.id,
      readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256),
    ])
  );
  const content = [
    advanced,
    ...history.flatMap((operation) =>
      operation.target === 'advancedContent' || operation.target === 'timelineDeleteBatch'
        ? [operation.before, operation.after]
        : []
    ),
  ];
  return content.every((state) =>
    (state.annotationEffects?.instances ?? []).every((instance) => {
      const document = documents.get(instance.snapshotId);
      return (
        document !== undefined &&
        document !== null &&
        (instance.timeDomain === 'result' || instance.end <= duration) &&
        reviewAnnotationEffectMatchesDocument(instance, document)
      );
    })
  );
}

/** Rejects corrupt history, including invalid operations in the unapplied redo suffix. */
function parseWorkspace(
  value: unknown,
  report: Report,
  operationLifetime: ReviewOperationLifetime,
  retainAdmittedSnapshot = false,
  alignWith?: unknown
): { workspace: VideoWorkspace; document: ReviewDocument } | null {
  if (
    !isRecord(value) ||
    'historyLength' in value ||
    'historyStart' in value ||
    (value['formatVersion'] !== 1 &&
      value['formatVersion'] !== 2 &&
      value['formatVersion'] !== 3 &&
      value['formatVersion'] !== 4) ||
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
  const hasProject = value['formatVersion'] === 3 || value['formatVersion'] === 4;
  const project = hasProject ? parseWorkspaceProject(value['project']) : undefined;
  if (project === null || (!hasProject && 'project' in value)) {
    report({ check: 'project-metadata', reason: 'invalid' });
    return null;
  }
  const complete = value['formatVersion'] === 2 || value['formatVersion'] === 4;
  const source = parseReviewSource(value['source']);
  if (!source) {
    report({ check: 'source-metadata', reason: 'invalid' });
    return null;
  }
  const completeBaseline = complete
    ? parseReviewDocumentBaseline(value['baseline'], source.duration)
    : undefined;
  if (completeBaseline === null || (!complete && 'baseline' in value)) return null;
  const alignedReference =
    operationLifetime === 'transient' &&
    value['formatVersion'] === 4 &&
    completeBaseline !== undefined
      ? getAdmittedVideoWorkspaceSnapshot(alignWith)
      : null;
  const alignedHistory =
    alignedReference &&
    alignedReference.formatVersion === 4 &&
    alignedReference.baseline !== undefined &&
    alignedReference.source.duration === source.duration
      ? alignedReference.history
      : undefined;
  const admitted = parseWorkspaceHistory(
    value['history'],
    source,
    report,
    operationLifetime,
    alignedHistory
  );
  if (!admitted) return null;
  const isEditOperation = (
    operation: ReviewOperation
  ): operation is Extract<
    ReviewOperation,
    { target: 'edit' | 'editBatch' | 'timelineDeleteBatch' }
  > =>
    operation.target === 'edit' ||
    operation.target === 'editBatch' ||
    operation.target === 'timelineDeleteBatch';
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
    ...(completeBaseline ? { completeBaseline } : {}),
    report,
  });
  if (!parsed) return null;
  const { advanced, history, cursor } = parsed;
  const effectSnapshots =
    value['effectSnapshots'] === undefined
      ? undefined
      : parseReviewAnnotationEffectSnapshots(value['effectSnapshots']);
  if (
    effectSnapshots === null ||
    !validEffectSnapshotClosure(effectSnapshots ?? [], advanced, history, source.duration)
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
    admittedWorkspaces.set(workspace, snapshot);
    admittedDocuments.set(workspace, parsed.document);
    admittedDocuments.set(snapshot, parsed.document);
  }
  return { workspace, document: parsed.document };
}

/** Admits complete history and its selected document without storage writes; rejected values retain only a bounded diagnostic. */
export function inspectVideoWorkspace(
  value: unknown,
  operationLifetime: ReviewOperationLifetime = 'retained',
  alignWith?: unknown
) {
  let failure: VideoWorkspaceDiagnostic = { check: 'workspace-envelope', reason: 'invalid' };
  const admitted = parseWorkspace(
    value,
    (detail) => {
      failure = detail;
    },
    operationLifetime,
    false,
    alignWith
  );
  if (admitted) return { ...admitted, failure: null };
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
  return inspectVideoWorkspace(value).workspace;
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
      operation.target === 'advancedContent' || operation.target === 'timelineDeleteBatch'
        ? [operation]
        : [],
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
    admitted.formatVersion !== 4 ||
    admitted.baseline === undefined ||
    workspace.formatVersion !== 4 ||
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
    base.formatVersion !== 4 ||
    base.baseline === undefined ||
    args.previous.aggregateId !== base.aggregateId ||
    args.previous.generation !== base.generation ||
    args.previous.sourceAssetId !== base.sourceAssetId ||
    args.previous.sourceMediaId !== base.sourceMediaId ||
    !sameReviewWorkspaceValue(args.previous.source, base.source) ||
    args.previous.formatVersion !== 4 ||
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
    if (baseDocument) {
      admittedDocuments.set(nextSnapshot, baseDocument);
      admittedDocuments.set(next, baseDocument);
    }
    return next;
  };
}
