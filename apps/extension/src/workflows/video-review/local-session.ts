import {
  isRampWorkspace,
  isSequenceWorkspace,
} from '../../composition/persistence/review-workspaces/contracts';
import { materializeVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/project-metadata';
import { readSpeedRamps, type RampFormat } from '../../features/video/review/speed-ramp-storage';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createSequence } from '../../features/video/review/montage/clips';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import {
  moveReviewWorkspaceCursor,
  resolveReviewWorkspaceHistoryCursor,
} from '../../composition/persistence/review-workspaces/history-cursor';
import type { ReviewSpeechTarget } from '../../contracts/ai/audio';
import { parseReviewOriginalSpeechTranscript } from '../../features/video/review/original-speech';
import { parseReviewSpeechTranscript } from '../../features/video/review/speech-validation';
import type { ReviewSpeechTranscript } from '../../features/video/review/speech-transcript';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { pruneReviewAnnotationEffectSnapshots } from '../../composition/persistence/review-workspaces/asset-refs';
import { mergeReviewAnnotationEffectSnapshots } from '../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { compactVideoWorkspaceHistory } from '../../composition/persistence/review-workspaces/history-retention';
import {
  parseVideoWorkspaceTypingChange,
  prepareVideoWorkspaceTyping,
  withoutVideoWorkspaceTyping,
  type VideoWorkspaceTypingChange,
} from '../../composition/persistence/review-workspaces/typing';
import {
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
  isReviewPlacementFailure,
} from '../../features/video/review/document';
import { parseReviewOperation } from '../../features/video/review/validation';
import {
  inspectVideoWorkspace,
  getAdmittedVideoWorkspaceDocument,
  parseVideoWorkspace,
  parseVideoWorkspaceDraft,
  tryAdmitLocalAdvancedContentAppend,
  tryAdmitLocalTypingChange,
  tryAdmitLocalSourceEditAppend,
  workspaceOperationDuration,
} from '../../composition/persistence/review-workspaces/parser';
import type {
  ReviewAnnotation,
  ReviewHistoryMove,
  ReviewOperation,
} from '../../features/video/review/types';

/** Page-local operations use the same canonical snapshot validation as durable recovery. */
export type LocalReviewChange =
  | { kind: 'reset'; sourceId?: string }
  | { kind: 'typing'; change: VideoWorkspaceTypingChange }
  | { kind: 'advanced'; advanced: unknown }
  | { kind: 'draft'; annotation: ReviewAnnotation | null; before: ReviewAnnotation | null }
  | {
      kind: 'commit';
      operation: ReviewOperation;
      consumeDraft: boolean;
      effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[];
    }
  | { kind: 'history'; direction: ReviewHistoryMove };

/** Prepares only the content change; the session retains queue, identity and commit ownership. */
export function prepareReviewSpeechTranscriptChange(
  before: Extract<ReviewOperation, { target: 'advancedContent' }>['before'],
  target: ReviewSpeechTarget,
  sourceAssetId: string,
  expectedAssetId: string,
  captured: ReviewSpeechTranscript
): Omit<Extract<ReviewOperation, { target: 'advancedContent' }>, 'id' | 'at'> | null {
  const clip =
    target.kind === 'voiceover'
      ? before.audio.voiceover.find((entry) => entry.id === target.clipId)
      : undefined;
  const assetId = target.kind === 'original' ? sourceAssetId : clip?.assetId;
  if (assetId !== expectedAssetId) throw new Error('Speech target changed.');
  const previous =
    target.kind === 'original' ? before.audio.originalSpeech?.transcript : clip?.transcript;
  if (
    JSON.stringify(
      target.kind === 'original'
        ? parseReviewOriginalSpeechTranscript(previous)
        : parseReviewSpeechTranscript(previous)
    ) === JSON.stringify(captured)
  )
    return null;
  const original =
    target.kind === 'original' ? parseReviewOriginalSpeechTranscript(captured) : null;
  if (target.kind === 'original' && !original) throw new Error('Invalid original transcript.');
  const audio = original
    ? {
        ...before.audio,
        originalSpeech: {
          enabled: before.audio.originalSpeech?.enabled ?? true,
          transcript: original,
        },
      }
    : {
        ...before.audio,
        voiceover: before.audio.voiceover.map((entry) =>
          target.kind === 'voiceover' && entry.id === target.clipId
            ? { ...entry, transcript: captured }
            : entry
        ),
      };
  return { target: 'advancedContent', before, after: { ...before, audio } };
}

/** A missing choice is recoverable without suspending autosave or discarding a draft. */
export class ReviewResetRefusal extends RangeError {}

/** Reset and New project must use the same explicit choice on a multi-source cursor. */
export function selectReviewOriginal(sequence: ReviewSequence, sourceId?: string) {
  const sources = sequence.sources.filter(isSequenceVideo);
  if (sources.length > 1 && sourceId === undefined) throw new ReviewResetRefusal('choose-source');
  const source =
    sourceId === undefined ? sources[0] : sources.find((entry) => entry.id === sourceId);
  if (!source) throw new ReviewResetRefusal('missing-source');
  return source;
}

function currentSequence({ workspace }: VideoWorkspaceSnapshot) {
  const document =
    getAdmittedVideoWorkspaceDocument(workspace) ??
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
  if (!document.sequence) throw new Error('Invalid sequence workspace');
  return { sequence: document.sequence, audio: document.advancedContent.audio };
}

function draftDuration(snapshot: VideoWorkspaceSnapshot) {
  if (!isSequenceWorkspace(snapshot.workspace)) return snapshot.workspace.source.duration;
  const { sequence, audio } = currentSequence(snapshot);
  return sequenceDuration(sequence, audio);
}

/** Derives an editable buffer without advancing either durable revision. */
export function applyLocalReviewChange(
  snapshot: VideoWorkspaceSnapshot,
  change: LocalReviewChange
): VideoWorkspaceSnapshot {
  let { workspace, draft } = snapshot;
  let reader: RampFormat | undefined = isRampWorkspace(workspace) ? readSpeedRamps : undefined;
  if (change.kind === 'reset') {
    const { baseline: _baseline, ...withoutBaseline } = withoutVideoWorkspaceTyping(workspace);
    const { review, ...preferences } = workspace.advanced.ui;
    const ui = review ? { ...preferences, review: { clock: review.clock, jobs: [] } } : preferences;
    const advanced = { ...createQuickEditAdvancedState(), ui };
    const reset = {
      ...withoutBaseline,
      history: [],
      cursor: 0,
      advanced,
    };
    if (isSequenceWorkspace(workspace)) {
      const source = selectReviewOriginal(currentSequence(snapshot).sequence, change.sourceId);
      workspace = {
        ...reset,
        formatVersion: reader ? 7 : 5,
        baseline: {
          annotations: [],
          edits: [],
          canvasComments: [],
          advancedContent: reviewAdvancedContentBaseline(advanced),
          sequence: createSequence(source, {
            trackId: crypto.randomUUID(),
            clipId: crypto.randomUUID(),
            occurrenceId: crypto.randomUUID(),
          }),
        },
      };
    } else {
      if (change.sourceId !== undefined) throw new ReviewResetRefusal('missing-source');
      workspace = reader
        ? {
            ...reset,
            formatVersion: 6,
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(advanced),
            },
          }
        : { ...reset, formatVersion: workspace.project ? 3 : 1 };
    }
    draft = null;
  } else if (change.kind === 'typing') {
    const parsedTyping = parseVideoWorkspaceTypingChange(change.change, reader);
    if (!parsedTyping) throw new Error('Invalid typing capture.');
    const fast = tryAdmitLocalTypingChange(workspace, parsedTyping);
    if (fast.status === 'invalid') throw new Error(fast.reason ?? 'Invalid review workspace');
    if (fast.status === 'admitted') return { workspace: fast.workspace, draft };
    const document = replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
    workspace = prepareVideoWorkspaceTyping(workspace, document, parsedTyping);
  } else if (change.kind === 'advanced') {
    const candidate = { ...workspace, advanced: change.advanced };
    const next = reader
      ? inspectVideoWorkspace(candidate, reader).workspace
      : parseVideoWorkspace(candidate);
    if (!next) throw new Error('Invalid review state');
    workspace = next;
  } else if (change.kind === 'draft') {
    draft =
      change.annotation === null
        ? null
        : parseVideoWorkspaceDraft(
            {
              aggregateId: workspace.aggregateId,
              revision: draft?.revision ?? 1,
              annotation: change.annotation,
              before: change.before,
              updatedAt: Date.now(),
            },
            draftDuration(snapshot)
          );
    if (change.annotation !== null && !draft) throw new Error('Invalid review draft');
  } else if (change.kind === 'history') {
    const cursor = resolveReviewWorkspaceHistoryCursor(workspace, change.direction);
    if (typeof change.direction === 'object' && cursor === workspace.cursor) return snapshot;
    workspace = moveReviewWorkspaceCursor(workspace, cursor);
  } else {
    const merged = change.effectSnapshots
      ? mergeReviewAnnotationEffectSnapshots(
          workspace.effectSnapshots ?? [],
          change.effectSnapshots
        )
      : undefined;
    if (
      merged === null ||
      (change.effectSnapshots && change.operation.target !== 'advancedContent')
    )
      throw new Error('Invalid immutable annotation sources');
    if (
      change.consumeDraft &&
      (!draft ||
        change.operation.target !== 'annotation' ||
        JSON.stringify(change.operation.after) !== JSON.stringify(draft.annotation) ||
        JSON.stringify(change.operation.before) !== JSON.stringify(draft.before))
    ) {
      throw new Error('Review draft is unavailable');
    }
    const duration = workspaceOperationDuration(
      workspace.formatVersion,
      workspace.source.duration,
      change.operation
    );
    let parsedOp = parseReviewOperation(
      change.operation,
      duration,
      reader ? 'transient' : 'retained',
      reader
    );
    if (!parsedOp && !reader) {
      // A new operation can require the complete format even when only a retained binding uses it.
      parsedOp = parseReviewOperation(change.operation, duration, 'transient', readSpeedRamps);
      if (parsedOp) {
        const previous = reviewDocumentBaseline(workspace);
        const baseline =
          'advancedContent' in previous
            ? previous
            : { annotations: [], edits: [], canvasComments: [], advancedContent: previous };
        workspace = {
          ...materializeVideoWorkspaceProject(workspace, ''),
          baseline,
          formatVersion: isSequenceWorkspace(workspace) ? 7 : 6,
        };
        reader = readSpeedRamps;
      }
    }
    if (!parsedOp) throw new Error('Invalid review workspace');
    const canonicalOp =
      parsedOp.target === 'edit' ||
      parsedOp.target === 'editBatch' ||
      parsedOp.target === 'timelineDeleteBatch' ||
      parsedOp.target === 'timelineInsertBatch'
        ? { ...parsedOp, ...CANONICAL_REVIEW_EDIT_FLAGS }
        : parsedOp;
    const compactOp =
      canonicalOp.target === 'advancedContent'
        ? createReviewAdvancedContentOperation(canonicalOp)
        : null;
    const operation =
      compactOp?.target === 'sourceAudio'
        ? (parseReviewOperation(compactOp, workspace.source.duration, 'retained', reader) ??
          canonicalOp)
        : canonicalOp;
    if (
      !change.consumeDraft &&
      change.effectSnapshots === undefined &&
      !reader &&
      operation.target === 'advancedContent'
    ) {
      const fast = tryAdmitLocalAdvancedContentAppend({
        workspace,
        rawOperation: change.operation,
        operation,
      });
      if (fast.status === 'invalid') throw new Error(fast.reason ?? 'Invalid review workspace');
      if (fast.status === 'admitted') return { workspace: fast.workspace, draft };
    }
    if (
      !change.consumeDraft &&
      change.effectSnapshots === undefined &&
      !reader &&
      (operation.target === 'edit' || operation.target === 'editBatch')
    ) {
      const canonicalEdit = parseReviewOperation(operation, workspace.source.duration);
      if (
        !canonicalEdit ||
        (canonicalEdit.target !== 'edit' && canonicalEdit.target !== 'editBatch')
      )
        throw new Error('Invalid review workspace');
      const fast = tryAdmitLocalSourceEditAppend(workspace, canonicalEdit);
      if (fast.status === 'invalid') throw new Error(fast.reason ?? 'Invalid review workspace');
      if (fast.status === 'admitted') return { workspace: fast.workspace, draft };
    }
    workspace = {
      ...withoutVideoWorkspaceTyping(workspace),
      ...(merged ? { effectSnapshots: merged } : {}),
      history: [...workspace.history.slice(0, workspace.cursor), operation],
      cursor: workspace.cursor + 1,
    };
    if (change.consumeDraft) draft = null;
  }
  const candidate =
    change.kind === 'history' ? workspace : pruneReviewAnnotationEffectSnapshots(workspace);
  const { workspace: parsed, failure } = reader
    ? inspectVideoWorkspace(candidate, reader)
    : inspectVideoWorkspace(candidate);
  if (!parsed)
    throw new Error(
      isReviewPlacementFailure(failure.reason) ? failure.reason : 'Invalid review workspace'
    );
  const compacted = compactVideoWorkspaceHistory(parsed).workspace;
  if (compacted === parsed) return { workspace: parsed, draft };
  const admitted = reader
    ? inspectVideoWorkspace(compacted, reader).workspace
    : parseVideoWorkspace(compacted);
  if (!admitted) throw new Error('Invalid review workspace');
  return { workspace: admitted, draft };
}
