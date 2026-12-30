import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import {
  pendingVisualSequence,
  editSequenceVisuals,
} from '../../features/video/review/montage/materials';
import { lockedReviewChange } from '../../features/video/review/advanced/track-controls';
import { mergeReviewContent } from '../../workflows/video-review/content-merge';
import { parseSourceImageFilterStack } from '../../features/image-filters/contract';
import { parseQuickEditCursorAppearance } from '../../features/video/review/advanced/cursor-appearance';
import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from '../../features/video/review/advanced/types';
import { authoredCursorFocusPath } from '../../features/video/project/cursor-focus-path/authoring';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import type { VideoWorkspace } from '../persistence/review-workspaces/contracts';
import { useRecoveryLifecycle } from './use-recovery-lifecycle';
import type { ReviewTextTypingTarget } from '../../features/video/review/text-types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../features/video/review/advanced/types';

type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
type ContentMutation = (content: QuickEditAdvancedContent) => QuickEditAdvancedContent;
type TypingAction = { id: string; target: ReviewTextTypingTarget; continuation: boolean };

/** Exact accepted history checkpoint (`null` represents the initial pre-history cursor 0). */
export type ReviewContentCheckpoint = string | null;

type ReviewContentCaptureOutcome =
  | { status: 'accepted'; checkpoint: ReviewContentCheckpoint }
  | { status: 'abandoned' };

/** Owner-issued identity for an observed or staged content capture in the ordered autosave queue. */
export interface ReviewContentCapture {
  readonly id: number;
  readOutcome(): ReviewContentCaptureOutcome | null;
  readBaseline?(): string | null;
  subscribe(listener: (outcome: ReviewContentCaptureOutcome) => void): () => void;
}

/** Observed session history transition for mapping in-memory UI identities across compaction. */
export type ReviewContentHistoryTransition =
  | {
      kind: 'compacted';
      workspaceKey: string;
      fromBaseline: string;
      compactedIds: readonly string[];
      toBaseline: string;
      retainedIds: ReadonlySet<string>;
    }
  | {
      kind: 'replaced';
      workspaceKey: string;
      toBaseline: string;
      retainedIds: ReadonlySet<string>;
    }
  | {
      kind: 'branch';
      workspaceKey: string;
      baseline: string;
      retainedIds: ReadonlySet<string>;
    };

type MutableContentCapture = ReviewContentCapture & {
  settle(outcome: ReviewContentCaptureOutcome, baseline?: string | null): void;
};

function sameReviewValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameReviewValue(item, right[index]))
    );
  }
  if (
    typeof left !== 'object' ||
    left === null ||
    typeof right !== 'object' ||
    right === null ||
    Array.isArray(left) ||
    Array.isArray(right)
  ) {
    return false;
  }
  const leftEntries = Object.entries(left);
  const rightRecord = right as Record<string, unknown>;
  let leftCount = 0;
  for (const [key, value] of leftEntries) {
    if (value === undefined) continue;
    leftCount += 1;
    if (!sameReviewValue(value, rightRecord[key])) return false;
  }
  let rightCount = 0;
  for (const [, value] of Object.entries(rightRecord)) {
    if (value !== undefined) rightCount += 1;
  }
  return leftCount === rightCount;
}

function workspaceHistoryKey(workspace: VideoWorkspace): string {
  return `${workspace.aggregateId}:${workspace.sourceAssetId}`;
}

function classifyWorkspaceHistoryTransition(
  previous: VideoWorkspace,
  next: VideoWorkspace,
  previousBaseline: string,
  allocateBaseline: () => string
): { baselineToken: string; transition: ReviewContentHistoryTransition | null } {
  if (
    previous.history === next.history &&
    previous.baseline === next.baseline &&
    previous.cursor === next.cursor &&
    previous.aggregateId === next.aggregateId &&
    previous.sourceAssetId === next.sourceAssetId &&
    previous.generation === next.generation
  ) {
    return { baselineToken: previousBaseline, transition: null };
  }
  const sameIdentity =
    previous.aggregateId === next.aggregateId &&
    previous.sourceAssetId === next.sourceAssetId &&
    previous.generation === next.generation;
  if (
    sameIdentity &&
    previous.baseline === next.baseline &&
    (previous.baseline !== undefined || previous.advanced === next.advanced)
  ) {
    // Pure cursor movement or prefix-preserving append on the same baseline cannot drop or compact history.
    if (previous.history === next.history) {
      return { baselineToken: previousBaseline, transition: null };
    }
    if (next.history.length >= previous.history.length) {
      let prefixPreserved = true;
      for (let index = 0; index < previous.history.length; index++) {
        if (next.history[index]!.id !== previous.history[index]!.id) {
          prefixPreserved = false;
          break;
        }
      }
      if (prefixPreserved) {
        return { baselineToken: previousBaseline, transition: null };
      }
    }
  }
  const workspaceKey = workspaceHistoryKey(next);
  const retainedIds = new Set(next.history.map((operation) => operation.id));
  if (!sameIdentity) {
    const toBaseline = allocateBaseline();
    return {
      baselineToken: toBaseline,
      transition: { kind: 'replaced', workspaceKey, toBaseline, retainedIds },
    };
  }
  const previousDocBaseline = reviewDocumentBaseline(previous);
  const nextDocBaseline = reviewDocumentBaseline(next);
  if (next.baseline !== undefined && next.history.length > 0) {
    const firstId = next.history[0]!.id;
    const start = previous.history.findIndex((operation) => operation.id === firstId);
    if (start > 0 && start <= previous.cursor) {
      const replayed = replayReviewHistory(
        previous.history,
        start,
        previous.source,
        previousDocBaseline
      );
      if (sameReviewValue(replayed, nextDocBaseline)) {
        const toBaseline = allocateBaseline();
        return {
          baselineToken: toBaseline,
          transition: {
            kind: 'compacted',
            workspaceKey,
            fromBaseline: previousBaseline,
            compactedIds: previous.history.slice(0, start).map((operation) => operation.id),
            toBaseline,
            retainedIds,
          },
        };
      }
    } else if (start === -1 && previous.cursor > 0) {
      const replayed = replayReviewHistory(
        previous.history,
        previous.cursor,
        previous.source,
        previousDocBaseline
      );
      if (sameReviewValue(replayed, nextDocBaseline)) {
        const toBaseline = allocateBaseline();
        return {
          baselineToken: toBaseline,
          transition: {
            kind: 'compacted',
            workspaceKey,
            fromBaseline: previousBaseline,
            compactedIds: previous.history
              .slice(0, previous.cursor)
              .map((operation) => operation.id),
            toBaseline,
            retainedIds,
          },
        };
      }
    }
  }
  const sameBaselinePresence = (previous.baseline === undefined) === (next.baseline === undefined);
  const sameFirstOperation =
    next.history.length > 0 &&
    previous.history.length > 0 &&
    next.history[0]!.id === previous.history[0]!.id;
  const appendFromStart = previous.cursor === 0 && next.history.length > 0;
  const bothEmpty = previous.history.length === 0 && next.history.length === 0;
  if (
    sameBaselinePresence &&
    (sameFirstOperation || appendFromStart || bothEmpty) &&
    sameReviewValue(previousDocBaseline, nextDocBaseline)
  ) {
    const droppedHistory = previous.history.some((operation) => !retainedIds.has(operation.id));
    return {
      baselineToken: previousBaseline,
      transition: droppedHistory
        ? { kind: 'branch', workspaceKey, baseline: previousBaseline, retainedIds }
        : null,
    };
  }
  const toBaseline = allocateBaseline();
  return {
    baselineToken: toBaseline,
    transition: { kind: 'replaced', workspaceKey, toBaseline, retainedIds },
  };
}

function createAcceptedCapture(
  id: number,
  checkpoint: ReviewContentCheckpoint,
  baseline: string
): ReviewContentCapture {
  const outcome: ReviewContentCaptureOutcome = { status: 'accepted', checkpoint };
  return {
    id,
    readOutcome: () => outcome,
    readBaseline: () => baseline,
    subscribe: () => () => undefined,
  };
}

function createPendingCapture(id: number): MutableContentCapture {
  let outcome: ReviewContentCaptureOutcome | null = null;
  let settledBaseline: string | null = null;
  const listeners = new Set<(result: ReviewContentCaptureOutcome) => void>();
  return {
    id,
    readOutcome: () => outcome,
    readBaseline: () => settledBaseline,
    subscribe(listener) {
      if (outcome) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    settle(next, baseline = null) {
      if (outcome) return;
      outcome = next;
      settledBaseline = baseline;
      const current = [...listeners];
      listeners.clear();
      for (const listener of current) listener(next);
    },
  };
}

type PendingContent = {
  videoTrackId?: string;
  revision: number;
  value: QuickEditAdvancedContent;
  mutations: ContentMutation[];
  group: string;
  action?: TypingAction;
  captures: Array<{ revision: number; capture: MutableContentCapture }>;
};

// Each group captures its destination at creation. Subsequent groups carry
// the whole document, including edits that still belong to an earlier group.
function pendingFocusOwners(saved: QuickEditAdvancedContent, groups: readonly PendingContent[]) {
  const latest = groups.at(-1)?.value.zoom;
  if (!latest || latest === saved.zoom) return;
  const accepted = new Set(saved.zoom.regions.map((region) => region.id));
  const created = new Set(
    latest.regions.filter((region) => !accepted.has(region.id)).map((region) => region.id)
  );
  if (!created.size) return;
  const owners = new Map<string, string>();
  for (const group of groups) {
    for (const region of group.value.zoom.regions) {
      if (created.delete(region.id) && group.videoTrackId)
        owners.set(region.id, group.videoTrackId);
    }
    if (!created.size) break;
  }
  return owners.size ? owners : undefined;
}

/** Rebases newer mutations of this group without consuming a later closed-group capture. */
function pendingAfterAcknowledgement(
  current: PendingContent,
  sent: PendingContent
): PendingContent | null {
  if (current.group !== sent.group) throw new Error('Review content capture changed.');
  if (current.revision === sent.revision) return null;
  const mutations = current.mutations.slice(sent.mutations.length);
  const value = mutations.reduce((content, mutate) => mutate(content), sent.value);
  const captures = current.captures.filter((item) => item.revision > sent.revision);
  return { ...current, value, mutations, captures };
}

/** The UI owns unsaved field captures; the session owns their ordered durable publication. */
export function useReviewAdvancedContent(
  session: Session,
  documentContent: QuickEditAdvancedContent,
  beforeEdit?: () => void,
  onLocked?: () => void,
  videoTrackId?: string
) {
  const [, setVersion] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const pending = useRef<PendingContent[]>([]);
  const action = useRef<TypingAction | null>(null);
  const checkpointEdit = useRef<(() => void) | null>(null);
  const commandGroup = useRef<string | null>(null);
  const generation = useRef(0);
  const nextRevision = useRef(0);
  const drainUntilRevision = useRef(0);
  const nextCaptureId = useRef(0);
  const optimistic = useRef<PendingContent | null>(null);
  const mounted = useRef(true);
  const failedCapture = useRef<ReturnType<Parameters<Session['stageAutosave']>[1]> | null>(null);
  const nextBaselineSeq = useRef(0);
  const transitionListeners = useRef(
    new Set<(transition: ReviewContentHistoryTransition) => void>()
  );
  const historyState = useRef<{
    session: Session;
    workspace: VideoWorkspace;
    baselineToken: string;
  } | null>(null);
  const allocateBaseline = useCallback(() => `baseline:${++nextBaselineSeq.current}`, []);
  const syncHistory = useCallback((): string => {
    const workspace = session.getSnapshot().snapshot.workspace;
    const current = historyState.current;
    if (!current || current.session !== session) {
      const baselineToken = allocateBaseline();
      historyState.current = { session, workspace, baselineToken };
      return baselineToken;
    }
    const { baselineToken, transition } = classifyWorkspaceHistoryTransition(
      current.workspace,
      workspace,
      current.baselineToken,
      allocateBaseline
    );
    historyState.current = { session, workspace, baselineToken };
    if (transition) {
      for (const listener of transitionListeners.current) listener(transition);
    }
    return baselineToken;
  }, [session, allocateBaseline]);
  useEffect(() => {
    syncHistory();
    const unsubscribe = session.subscribe(() => {
      syncHistory();
    });
    return () => {
      unsubscribe();
    };
  }, [session, syncHistory]);
  useEffect(
    () => () => {
      transitionListeners.current.clear();
    },
    []
  );
  const readAcceptedCheckpoint = useCallback((): {
    checkpoint: ReviewContentCheckpoint;
    baseline: string;
  } => {
    const baseline = syncHistory();
    const workspace = session.getSnapshot().snapshot.workspace;
    const checkpoint =
      workspace.cursor > 0 ? (workspace.history[workspace.cursor - 1]?.id ?? null) : null;
    return { checkpoint, baseline };
  }, [session, syncHistory]);
  const readCurrentCapture = useCallback((): ReviewContentCapture => {
    const tail = pending.current.at(-1)?.captures.at(-1)?.capture;
    if (tail) return tail;
    const { checkpoint, baseline } = readAcceptedCheckpoint();
    return createAcceptedCapture(++nextCaptureId.current, checkpoint, baseline);
  }, [readAcceptedCheckpoint]);
  const readPendingCaptures = useCallback(
    (): readonly ReviewContentCapture[] =>
      pending.current.flatMap((entry) => entry.captures.map((item) => item.capture)),
    []
  );
  const subscribeHistoryTransitions = useCallback(
    (listener: (transition: ReviewContentHistoryTransition) => void) => {
      transitionListeners.current.add(listener);
      return () => {
        transitionListeners.current.delete(listener);
      };
    },
    []
  );
  const abandonPending = useCallback(() => {
    const abandoned = pending.current.flatMap((entry) =>
      entry.captures.map((item) => item.capture)
    );
    pending.current = [];
    optimistic.current = null;
    failedCapture.current = null;
    drainUntilRevision.current = 0;
    for (const capture of abandoned) capture.settle({ status: 'abandoned' });
  }, []);
  const schedule = useCallback(
    (policy: Parameters<Session['stageAutosave']>[2] = EDITOR_AUTOSAVE_POLICY) => {
      const first = pending.current[0];
      if (!first) return;
      const epoch = generation.current;
      session.stageAutosave(
        'content',
        () => {
          if (failedCapture.current) return failedCapture.current;
          const sent = pending.current[0];
          if (!sent) throw new Error('Review content buffer is unavailable.');
          const tail = pending.current.at(-1);
          if (tail && drainUntilRevision.current < sent.revision) {
            drainUntilRevision.current = tail.revision;
          }
          const captured = {
            change: {
              kind: 'content' as const,
              content: sent.value,
              ...(sent.videoTrackId ? { videoTrackId: sent.videoTrackId } : {}),
              ...(sent.action
                ? {
                    typing: {
                      actionId: sent.action.id,
                      target: sent.action.target,
                      continuation: sent.action.continuation,
                      writeId: crypto.randomUUID(),
                    },
                  }
                : {}),
            },
            acknowledge: (receipt?: {
              checkpoint: string | null;
              version: string;
              rebased?: boolean;
            }) => {
              if (epoch !== generation.current) return;
              const current = pending.current[0];
              if (!current) throw new Error('Review content capture is unavailable.');
              const rest = pendingAfterAcknowledgement(current, sent);
              const tail = [...(rest ? [rest] : []), ...pending.current.slice(1)];
              if (receipt?.rebased && tail.length) {
                if (receipt.checkpoint !== readAcceptedCheckpoint().checkpoint)
                  throw Error('conflict');
                const accepted = session.getSnapshot().document.advancedContent;
                pending.current = tail.map((item) => ({
                  ...item,
                  value: mergeReviewContent(sent.value, item.value, accepted),
                }));
              } else pending.current = tail;
              if (sent.action) sent.action.continuation = true;
              failedCapture.current = null;
              optimistic.current = pending.current.at(-1) ?? null;
              const currentStep = readAcceptedCheckpoint();
              const checkpoint = receipt ? receipt.checkpoint : currentStep.checkpoint;
              const baseline =
                receipt && checkpoint !== currentStep.checkpoint
                  ? 'detached:' + receipt.version
                  : currentStep.baseline;
              for (const item of current.captures) {
                if (item.revision <= sent.revision) {
                  item.capture.settle({ status: 'accepted', checkpoint }, baseline);
                }
              }
              if (mounted.current) {
                setSaveFailed(false);
                setVersion((version) => version + 1);
              }
              const next = pending.current[0];
              if (next) {
                schedule(
                  next.revision <= drainUntilRevision.current
                    ? { delay: 0 }
                    : EDITOR_AUTOSAVE_POLICY
                );
              } else {
                drainUntilRevision.current = 0;
              }
            },
            fail: () => {
              if (epoch === generation.current) {
                drainUntilRevision.current = 0;
                if (mounted.current) setSaveFailed(true);
              }
            },
          };
          if (sent.action) failedCapture.current = captured;
          return captured;
        },
        policy
      );
    },
    [session, readAcceptedCheckpoint]
  );
  const flush = useCallback(async (): Promise<void> => {
    while (pending.current.length) await session.flushAutosave(['content']);
  }, [session]);
  const drainLocal = useCallback(async (): Promise<void> => {
    while (pending.current.length) await session.drainAutosave(['content']);
  }, [session]);
  const flushLifecycle = useCallback(async (): Promise<void> => {
    while (pending.current.length || session.getSnapshot().dirty) {
      const before = pending.current[0];
      const beforeRevision = before?.revision;
      const beforeSnapshot = session.getSnapshot().snapshot;
      await session.flush();
      const after = session.getSnapshot();
      if (
        pending.current[0] === before &&
        pending.current[0]?.revision === beforeRevision &&
        (!after.dirty || after.snapshot === beforeSnapshot)
      )
        break;
    }
  }, [session]);
  const hasPending = useCallback(() => pending.current.length > 0, []);
  const endTyping = useCallback(() => {
    action.current = null;
    checkpointEdit.current?.();
    checkpointEdit.current = null;
    // Keep malformed captures open for correction. Close valid groups at the interaction boundary.
    const tail = pending.current.at(-1);
    if (!tail || loadQuickEditAdvancedContentState(tail.value, readSpeedRamps))
      commandGroup.current = null;
  }, []);
  const stage = useCallback(
    (mutate: ContentMutation, target?: ReviewTextTypingTarget): ReviewContentCapture => {
      beforeEdit?.();
      const previous = pending.current.at(-1);
      const { sequence, advancedContent } = session.getSnapshot().document;
      const base = previous?.value ?? advancedContent;
      const value = editSequenceVisuals(
        pendingVisualSequence(sequence, advancedContent, base),
        base,
        mutate
      );
      if (lockedReviewChange(session.getSnapshot().snapshot.workspace.advanced.ui, base, value)) {
        onLocked?.();
        return readCurrentCapture();
      }
      if (JSON.stringify(value) === JSON.stringify(base)) return readCurrentCapture();
      if (!target) {
        action.current = null;
        checkpointEdit.current?.();
        checkpointEdit.current = null;
      } else {
        commandGroup.current = null;
        if (!action.current || action.current.target.fragmentId !== target.fragmentId) {
          checkpointEdit.current?.();
          checkpointEdit.current = session.beginCheckpointEdit();
          action.current = { id: crypto.randomUUID(), target, continuation: false };
        }
      }
      const active = action.current;
      if (previous && previous.videoTrackId !== videoTrackId) commandGroup.current = null;
      const group = active?.id ?? (commandGroup.current ??= crypto.randomUUID());
      const sameGroup = previous?.group === group;
      const revision = ++nextRevision.current;
      const capture = createPendingCapture(++nextCaptureId.current);
      const entry: PendingContent = {
        ...(videoTrackId ? { videoTrackId } : {}),
        revision,
        value,
        mutations: [...(sameGroup && previous ? previous.mutations : []), mutate],
        group,
        ...(active ? { action: active } : {}),
        captures: [...(sameGroup && previous ? previous.captures : []), { revision, capture }],
      };
      pending.current = sameGroup
        ? [...pending.current.slice(0, -1), entry]
        : [...pending.current, entry];
      optimistic.current = entry;
      setVersion((version) => version + 1);
      setSaveFailed(false);
      schedule();
      return capture;
    },
    [session, schedule, beforeEdit, onLocked, readCurrentCapture, videoTrackId]
  );
  useRecoveryLifecycle(flushLifecycle, mounted);
  useEffect(
    () => () => {
      checkpointEdit.current?.();
      checkpointEdit.current = null;
    },
    [session]
  );
  useEffect(() => {
    if (!pending.current.length && optimistic.current !== null) {
      optimistic.current = null;
      setVersion((version) => version + 1);
    }
  }, [documentContent]);
  const reset = useCallback(() => {
    generation.current += 1;
    session.cancelAutosave('content');
    abandonPending();
    action.current = null;
    checkpointEdit.current?.();
    checkpointEdit.current = null;
    commandGroup.current = null;
    if (mounted.current) {
      setSaveFailed(false);
      setVersion((version) => version + 1);
    }
  }, [session, abandonPending]);
  const readCurrent = useCallback(
    () => optimistic.current?.value ?? session.getSnapshot().document.advancedContent,
    [session]
  );
  const groups = pending.current;
  const focusOwners = useMemo(
    () => pendingFocusOwners(documentContent, groups),
    [documentContent, groups]
  );
  const pendingActions = useMemo(() => {
    let previous = documentContent;
    const steps = groups.filter(({ value }) => {
      const changed =
        value.interactionTimeline !== previous.interactionTimeline ||
        value.clickAnimations !== previous.clickAnimations ||
        value.keyAnimations !== previous.keyAnimations ||
        value.actionsEnabled !== previous.actionsEnabled;
      previous = value;
      return changed;
    });
    return steps.length
      ? steps.map(({ videoTrackId, value }) => ({ videoTrackId, value }))
      : undefined;
  }, [documentContent, groups]);
  return {
    pendingActions,
    pendingFocusOwners: focusOwners,
    content: optimistic.current?.value ?? documentContent,
    readCurrent,
    saveFailed,
    pending: pending.current.length > 0,
    hasPending,
    flush,
    drainLocal,
    endTyping,
    reset,
    commands: reviewContentCommands(
      session,
      (mutation, typing) => {
        stage(mutation, typing);
      },
      stage,
      endTyping,
      readCurrentCapture,
      readPendingCaptures,
      syncHistory,
      subscribeHistoryTransitions
    ),
  };
}

/** Authored mutations share the debounced history writer, independent of its React lifecycle. */
function reviewContentCommands(
  session: Session,
  stage: (mutation: ContentMutation, typing?: ReviewTextTypingTarget) => void,
  stageWithCapture: (
    mutation: ContentMutation,
    typing?: ReviewTextTypingTarget
  ) => ReviewContentCapture,
  endTyping: () => void,
  readContentCapture: () => ReviewContentCapture,
  readPendingContentCaptures: () => readonly ReviewContentCapture[],
  readContentBaseline: () => string,
  subscribeContentHistoryTransitions: (
    listener: (transition: ReviewContentHistoryTransition) => void
  ) => () => void
) {
  return {
    readContentCapture,
    readPendingContentCaptures,
    readContentBaseline,
    subscribeContentHistoryTransitions,
    setCameraFollowDefaults: (
      cameraFollowDefaults: QuickEditAdvancedContent['cameraFollowDefaults']
    ) =>
      stage((content) => {
        const { cameraFollowDefaults: _previous, ...rest } = content;
        return cameraFollowDefaults ? { ...rest, cameraFollowDefaults } : rest;
      }),
    setCursorFocusPath: (cursorFocusPath: QuickEditAdvancedContent['cursorFocusPath']) =>
      stage((content) => {
        const { cursorFocusPath: _previous, ...rest } = content;
        return cursorFocusPath
          ? { ...rest, cursorFocusPath: authoredCursorFocusPath(cursorFocusPath) }
          : rest;
      }),
    setAnnotationEffects: (
      update: (
        lane: QuickEditAdvancedContent['annotationEffects']
      ) => QuickEditAdvancedContent['annotationEffects'],
      discrete = false
    ): ReviewContentCapture => {
      if (discrete) endTyping();
      const capture = stageWithCapture((content) => {
        const { annotationEffects: previous, ...rest } = content;
        const annotationEffects = update(previous);
        return annotationEffects ? { ...rest, annotationEffects } : rest;
      });
      if (discrete) endTyping();
      return capture;
    },
    setText: (
      update: (text: QuickEditAdvancedContent['text']) => QuickEditAdvancedContent['text'],
      typing?: ReviewTextTypingTarget
    ) =>
      stage((content) => {
        const { text: previous, ...rest } = content;
        const text = update(previous);
        return text ? { ...rest, text } : rest;
      }, typing),
    setCaptions: (captions: QuickEditAdvancedContent['captions']) =>
      stage((content) => {
        const { captions: _previous, ...rest } = content;
        return captions ? { ...rest, captions } : rest;
      }),
    setActionsEnabled: (actionsEnabled: boolean) =>
      stage((content) => ({ ...content, actionsEnabled })),
    setActionAudio: (
      update: (
        current: NonNullable<QuickEditAdvancedContent['actionAudio']>
      ) => NonNullable<QuickEditAdvancedContent['actionAudio']>
    ) =>
      stage((content) => {
        const next = update(content.actionAudio ?? []);
        if (!next.length) {
          const { actionAudio: _previous, ...rest } = content;
          return rest;
        }
        return { ...content, actionAudio: next };
      }),
    setInteractionTimeline: (
      update: (
        current: NonNullable<QuickEditAdvancedContent['interactionTimeline']>
      ) => NonNullable<QuickEditAdvancedContent['interactionTimeline']>
    ) =>
      stage((content) => ({
        ...content,
        interactionTimeline: update(content.interactionTimeline ?? { presses: [], overrides: [] }),
      })),
    setKeyAnimations: (
      update: (
        current: NonNullable<QuickEditAdvancedContent['keyAnimations']>
      ) => NonNullable<QuickEditAdvancedContent['keyAnimations']>
    ) => stage((content) => ({ ...content, keyAnimations: update(content.keyAnimations ?? []) })),
    setClickAnimations: (
      update: (
        current: NonNullable<QuickEditAdvancedContent['clickAnimations']>
      ) => NonNullable<QuickEditAdvancedContent['clickAnimations']>
    ) =>
      stage((content) => ({ ...content, clickAnimations: update(content.clickAnimations ?? []) })),
    setZoom: (update: (zoom: QuickEditAdvancedState['zoom']) => QuickEditAdvancedState['zoom']) =>
      stage((content) => ({ ...content, zoom: update(content.zoom) })),
    setBackground: (
      update: (
        background: QuickEditAdvancedState['background']
      ) => QuickEditAdvancedState['background']
    ) => stage((content) => ({ ...content, background: update(content.background) })),
    setWatermark: (watermark: QuickEditAdvancedState['watermark']) =>
      stage((content) => {
        const { watermark: _previous, ...rest } = content;
        return watermark ? { ...rest, watermark } : rest;
      }),
    setPresentation: (presentation: QuickEditAdvancedState['presentation']) =>
      stage((content) => {
        const { presentation: _previous, ...rest } = content;
        return presentation ? { ...rest, presentation } : rest;
      }),
    setCursorAppearance: (value: QuickEditAdvancedContent['cursorAppearance']) => {
      const cursorAppearance =
        value === undefined ? undefined : parseQuickEditCursorAppearance(value);
      if (cursorAppearance === null) return;
      stage((content) => {
        const { cursorAppearance: _previous, ...rest } = content;
        return cursorAppearance
          ? { ...rest, schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION, cursorAppearance }
          : rest;
      });
    },
    setCursorMotionEnabled: (cursorMotionEnabled: boolean) =>
      stage((content) => ({
        ...content,
        schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
        cursorMotionEnabled,
      })),
    setCursorMotions: (cursorMotions: NonNullable<QuickEditAdvancedContent['cursorMotions']>) =>
      stage((content) => ({
        ...content,
        schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
        cursorMotions,
      })),
    setSourceFilters: (value: QuickEditAdvancedState['sourceFilters']) => {
      const sourceFilters = value === undefined ? undefined : parseSourceImageFilterStack(value);
      if (sourceFilters === null) return;
      stage((content) => {
        const { sourceFilters: _previous, ...rest } = content;
        return sourceFilters ? { ...rest, sourceFilters } : rest;
      });
    },
    setSourceStyles: (
      update: (
        sourceStyles: NonNullable<QuickEditAdvancedContent['sourceStyles']>
      ) => NonNullable<QuickEditAdvancedContent['sourceStyles']>,
      discrete = false
    ) => {
      if (discrete) endTyping();
      stage((content) => ({
        ...content,
        schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
        sourceStyles: update(content.sourceStyles ?? []),
      }));
      if (discrete) endTyping();
    },
    setWindowHeader: (windowHeader: QuickEditAdvancedState['windowHeader']) =>
      stage((content) => {
        if (session.getSnapshot().document.sequence) return content;
        const { windowHeader: _previous, ...rest } = content;
        return windowHeader ? { ...rest, windowHeader } : rest;
      }),
    setWebcam: (
      update: (webcam: QuickEditAdvancedState['webcam']) => QuickEditAdvancedState['webcam']
    ) =>
      stage((content) => {
        const { webcam: previous, ...rest } = content;
        const webcam = update(previous);
        return webcam ? { ...rest, webcam } : rest;
      }),
    setCanvas: (canvas: QuickEditAdvancedState['canvas']) =>
      stage((content) => {
        const { canvas: _previous, ...rest } = content;
        return canvas ? { ...rest, canvas } : rest;
      }),
    setAudio: (
      update: (audio: QuickEditAdvancedState['audio']) => QuickEditAdvancedState['audio'],
      discrete = false
    ) => {
      if (discrete) endTyping();
      stage((content) => ({ ...content, audio: update(content.audio) }));
      if (discrete) endTyping();
    },
  };
}
