import { useSequenceLayout } from './use-sequence';
import {
  pendingVisualSequence,
  projectSequenceVisuals,
} from '../../features/video/review/montage/materials';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { effectiveSequence } from '../../features/video/review/montage/output';
import {
  ReviewTrackLocked,
  lockedReviewChange,
  withReviewTrackOutputVisible,
} from '../../features/video/review/advanced/track-controls';
import {
  buildReviewAudioTimeMap,
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
} from '../../features/video/review/timeline';
import type { ReviewDocument } from '../../features/video/review/types';
import { useTrackControlRequests, type TrackControlRequest } from './use-track-control-requests';
import { useRecoveryLifecycle } from './use-recovery-lifecycle';
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  QuickEditAdvancedState,
  QuickEditAdvancedContent,
  QuickEditTrack,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import { useReviewAdvancedContent } from './use-advanced-content';
import { useReviewEditorSnapshot } from './use-session';

type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
type PendingSave = { revision: number; value: QuickEditAdvancedState };

/** The mounted transport and the inspector read the same UI buffer before autosave. */
export function useReviewUiBuffer() {
  return useState<PendingSave | null>(null);
}

export const ReviewUiBufferContext = createContext<ReturnType<typeof useReviewUiBuffer> | null>(
  null
);

/** UI chrome autosave remains outside user history; rendered content uses the history owner. */
export function useReviewAdvanced(
  session: Session,
  beforeEdit?: () => void,
  onLocked?: () => void,
  videoTrackId?: string
) {
  const snapshot = useReviewEditorSnapshot(session, true);
  const persisted = snapshot.snapshot.workspace.advanced;
  const rawEdits = snapshot.document.edits;
  const previousEdits = useRef<{ session: Session; value: ReviewDocument['edits'] } | null>(null);
  const edits = useMemo(() => {
    const previous =
      previousEdits.current?.session === session ? previousEdits.current.value : undefined;
    const value =
      previous &&
      (Object.is(previous, rawEdits) || JSON.stringify(previous) === JSON.stringify(rawEdits))
        ? previous
        : rawEdits;
    previousEdits.current = { session, value };
    return value;
  }, [session, rawEdits]);
  const currentDuration = (
    document: ReviewDocument,
    mode: 'basic' | 'advanced',
    fallback: number
  ) =>
    document.sequence
      ? sequenceDuration(
          effectiveSequence(document.sequence, mode),
          document.advancedContent.audio
        ) || fallback
      : fallback;
  const contentState = useReviewAdvancedContent(
    session,
    snapshot.document.advancedContent,
    beforeEdit,
    onLocked,
    videoTrackId
  );
  const { hasPending: hasPendingContent } = contentState;
  const [backgroundGesture, setBackgroundGesture] = useState<{
    session: Session;
    base: QuickEditAdvancedState['background'];
    value: QuickEditAdvancedState['background'];
  } | null>(null);
  const local = useReviewUiBuffer();
  const [optimistic, setOptimistic] = useContext(ReviewUiBufferContext) ?? local;
  const [saveFailed, setSaveFailed] = useState(false);
  const currentRef = useRef(persisted);
  const pending = useRef<PendingSave | null>(null);
  const nextRevision = useRef(0);
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    if (!optimistic) currentRef.current = persisted;
  }, [persisted, optimistic]);
  const flush = useCallback(async (): Promise<void> => {
    while (pending.current) await session.flushAutosave(['advanced']);
  }, [session]);
  const drainStaged = useCallback(async (): Promise<void> => {
    while (pending.current || hasPendingContent()) {
      await session.drainAutosave(['advanced', 'content']);
    }
  }, [session, hasPendingContent]);
  const flushLifecycle = useCallback(async (): Promise<void> => {
    while (pending.current || session.getSnapshot().dirty) {
      const before = pending.current;
      const beforeSnapshot = session.getSnapshot().snapshot;
      await session.flush();
      const after = session.getSnapshot();
      if (pending.current === before && (!after.dirty || after.snapshot === beforeSnapshot)) break;
    }
  }, [session]);
  const stage = useCallback(
    (update: (current: QuickEditAdvancedState) => QuickEditAdvancedState) => {
      beforeEdit?.();
      const next = update(currentRef.current);
      if (
        lockedReviewChange(
          session.getSnapshot().snapshot.workspace.advanced.ui,
          currentRef.current,
          next
        )
      ) {
        onLocked?.();
        return;
      }
      currentRef.current = next;
      const entry: PendingSave = {
        revision: ++nextRevision.current,
        value: structuredClone(next),
      };
      pending.current = entry;
      setOptimistic(entry);
      const epoch = generation.current;
      session.stageAutosave(
        'advanced',
        () => {
          const sent = pending.current;
          if (!sent) throw new Error('Review UI buffer is unavailable.');
          return {
            change: { kind: 'advanced', advanced: sent.value },
            acknowledge: () => {
              if (epoch !== generation.current || pending.current?.revision !== sent.revision)
                return;
              pending.current = null;
              if (mounted.current) {
                setSaveFailed(false);
                setOptimistic(null);
              }
            },
            fail: () => {
              if (epoch === generation.current && mounted.current) setSaveFailed(true);
            },
          };
        },
        EDITOR_AUTOSAVE_POLICY
      );
    },
    [session, beforeEdit, onLocked, setOptimistic]
  );
  const controls = useTrackControlRequests({
    prepare: async () => {
      contentState.endTyping();
      await drainStaged();
    },
    execute: async (...request) => {
      try {
        await session.setTrackControl(...request);
      } catch (error) {
        if (!(error instanceof ReviewTrackLocked)) throw error;
        onLocked?.();
        return;
      }
      currentRef.current = session.getSnapshot().snapshot.workspace.advanced;
    },
    mounted,
  });
  useRecoveryLifecycle(flushLifecycle, mounted);
  const reset = useCallback(() => {
    generation.current += 1;
    controls.reset();
    session.cancelAutosave('advanced');
    pending.current = null;
    currentRef.current = session.getSnapshot().snapshot.workspace.advanced;
    contentState.reset();
    setBackgroundGesture(null);
    if (mounted.current) {
      setOptimistic(null);
      setSaveFailed(false);
    }
  }, [contentState, controls, session, setOptimistic]);
  const layout = useSequenceLayout(snapshot.document.sequence);
  const content = useMemo(
    () =>
      projectSequenceVisuals(
        pendingVisualSequence(layout, snapshot.document.advancedContent, contentState.content),
        contentState.content
      ),
    [layout, snapshot.document.advancedContent, contentState.content]
  );
  const ui = optimistic?.value.ui ?? persisted.ui;
  const duration = currentDuration(
    snapshot.document,
    ui.mode,
    snapshot.snapshot.workspace.source.duration
  );
  const focusTimeline = useMemo(() => buildReviewTimeMap(duration, edits), [duration, edits]);
  const audioTimeline = useMemo(
    () => (ui.mode === 'advanced' ? buildReviewAudioTimeMap(duration, edits) : undefined),
    [ui.mode, duration, edits]
  );
  const hasWebcam = Boolean(content.webcam);
  const cameraTimeline = useMemo(
    () => (hasWebcam ? buildReviewCameraTimeMap(duration, edits) : undefined),
    [hasWebcam, duration, edits]
  );
  const previousAdvanced = useRef<{ session: Session; value: QuickEditAdvancedState } | null>(null);
  const advanced = useMemo<QuickEditAdvancedState>(() => {
    const next = projectTrackControlRequests(
      composeReviewAdvanced(persisted, content, ui, edits, duration, {
        focusTimeline,
        audioTimeline,
        cameraTimeline,
      }),
      controls.queued
    );
    const previous =
      previousAdvanced.current?.session === session ? previousAdvanced.current.value : undefined;
    if (previous) {
      next.ui = retainReviewFields(previous.ui, next.ui);
      next.zoom = retainReviewFields(previous.zoom, next.zoom);
      next.audio = retainReviewFields(previous.audio, {
        ...next.audio,
        original: retainReviewFields(previous.audio.original, next.audio.original),
      });
      if (previous.annotationEffects && next.annotationEffects)
        next.annotationEffects = retainReviewFields(
          previous.annotationEffects,
          next.annotationEffects
        );
      if (previous.webcam && next.webcam)
        next.webcam = retainReviewFields(previous.webcam, next.webcam);
    }
    const value = previous ? retainReviewFields(previous, next) : next;
    previousAdvanced.current = { session, value };
    return value;
  }, [
    persisted,
    ui,
    content,
    session,
    edits,
    duration,
    focusTimeline,
    audioTimeline,
    cameraTimeline,
    controls.queued,
  ]);
  const readCurrentContent = contentState.readCurrent;
  const { readQueued } = controls;
  const readCurrent = useCallback(() => {
    const current = session.getSnapshot();
    const workspace = current.snapshot.workspace;
    const authored = readCurrentContent();
    return projectTrackControlRequests(
      composeReviewAdvanced(
        workspace.advanced,
        projectSequenceVisuals(
          pendingVisualSequence(
            current.document.sequence,
            current.document.advancedContent,
            authored
          ),
          authored
        ),
        pending.current?.value.ui ?? workspace.advanced.ui,
        current.document.edits,
        currentDuration(
          current.document,
          pending.current?.value.ui.mode ?? workspace.advanced.ui.mode,
          workspace.source.duration
        )
      ),
      readQueued()
    );
  }, [session, readCurrentContent, readQueued]);
  return {
    ...contentState.commands,
    advanced,
    readCurrent,
    readCurrentContent,
    pendingGraphics:
      contentState.pending &&
      contentState.content.annotationEffects !== snapshot.document.advancedContent.annotationEffects
        ? contentState.content.annotationEffects
        : undefined,
    pendingActions: contentState.pendingActions,
    pendingFocusOwners: contentState.pendingFocusOwners,
    pendingZoom:
      contentState.pending && contentState.content.zoom !== snapshot.document.advancedContent.zoom
        ? contentState.content.zoom
        : undefined,
    backgroundPreview:
      backgroundGesture?.session === session && backgroundGesture.base === content.background
        ? backgroundGesture.value
        : null,
    previewBackground: (value: QuickEditAdvancedState['background'] | null) =>
      setBackgroundGesture(value ? { session, base: content.background, value } : null),
    saveFailed: saveFailed || contentState.saveFailed || controls.failed,
    pending: optimistic !== null || contentState.pending || controls.pending,
    endTyping: contentState.endTyping,
    retry: async () => {
      if (controls.failed) await controls.retry();
      else {
        await controls.drain();
        await Promise.all([flush(), contentState.flush()]);
      }
      const current = session.getSnapshot();
      if (current.error === 'storage' && current.dirty) await session.saveBuffered();
    },
    ...reviewAdvancedUiCommands(stage, () => currentRef.current, contentState.commands),
    setTrackLocked: (track: ReviewTimelineTrack, locked: boolean) =>
      controls.change(track, { locked }),
    setTrackVisibility: (track: Exclude<QuickEditTrack, 'source'> | 'audio', enabled: boolean) =>
      controls.change(track, { enabled }),
    setTrackOutputVisibility: (track: QuickEditTrack, visible: boolean) =>
      controls.change(track, { outputVisible: visible }),
    drainLocal: async () => {
      await controls.drain();
      contentState.endTyping();
      await drainStaged();
    },
    flush: async () => {
      await controls.drain();
      contentState.endTyping();
      await flush();
      await contentState.flush();
    },
    reset,
  };
}

/** Projects in-flight output-visibility requests onto the view without altering unsettled inclusion or lock state. */
function projectTrackControlRequests(
  state: QuickEditAdvancedState,
  queued: readonly { request: TrackControlRequest }[]
): QuickEditAdvancedState {
  if (!queued.length) return state;
  let next = state;
  for (const {
    request: [track, control],
  } of queued) {
    if (
      !('outputVisible' in control) ||
      track === 'audio' ||
      track === 'canvasGraphics' ||
      track === 'composition' ||
      track === 'style'
    )
      continue;
    const candidate = withReviewTrackOutputVisible(next, track, control.outputVisible);
    if (candidate !== next && lockedReviewChange(next.ui, next, candidate, candidate.ui)) continue;
    next = candidate;
  }
  return next;
}

function composeReviewAdvanced(
  persisted: QuickEditAdvancedState,
  content: QuickEditAdvancedContent,
  ui: QuickEditAdvancedState['ui'],
  edits: ReviewDocument['edits'],
  duration: number,
  timelines?: {
    focusTimeline: QuickEditAdvancedState['focusTimeline'];
    audioTimeline: QuickEditAdvancedState['audioTimeline'];
    cameraTimeline: QuickEditAdvancedState['cameraTimeline'];
  }
): QuickEditAdvancedState {
  const {
    sourceFilters: _baselineSourceFilters,
    sourceStyles: _baselineSourceStyles,
    cursorFocusPath: _baselineCursorFocusPath,
    cursorAppearance: _baselineCursorAppearance,
    cursorMotions: _baselineCursorMotions,
    cursorMotionEnabled: _baselineCursorMotionEnabled,
    annotationEffects: _baselineAnnotationEffects,
    actionsEnabled: _baselineActionsEnabled,
    interactionTimeline: _baselineInteractionTimeline,
    keyAnimations: _baselineKeys,
    clickAnimations: _baselineClicks,
    actionAudio: _baselineActionAudio,
    canvas: _baselineCanvas,
    windowHeader: _baselineHeader,
    watermark: _baselineWatermark,
    presentation: _baselinePresentation,
    webcam: _baselineWebcam,
    text: _baselineText,
    captions: _baselineCaptions,
    ...workspaceState
  } = persisted;
  const focusTimeline = timelines?.focusTimeline ?? buildReviewTimeMap(duration, edits);
  const cameraTimeline = content.webcam
    ? (timelines?.cameraTimeline ?? buildReviewCameraTimeMap(duration, edits))
    : undefined;
  const audioTimeline =
    ui.mode === 'advanced'
      ? (timelines?.audioTimeline ?? buildReviewAudioTimeMap(duration, edits))
      : undefined;
  return {
    ...workspaceState,
    ui,
    ...content,
    focusTimeline,
    ...(cameraTimeline ? { cameraTimeline } : {}),
    ...(audioTimeline ? { audioTimeline } : {}),
  };
}

/** Persistence parsing clones JSON branches; equal branches must not restart unrelated consumers. */
function retainReviewFields<T extends object>(previous: T, next: T): T {
  const fields = new Map<string, unknown>(Object.entries(previous));
  const entries = Object.entries(next);
  let equal = fields.size === entries.length;
  const result = { ...next };
  for (const [key, value] of entries) {
    const prior = fields.get(key);
    if (
      fields.has(key) &&
      (Object.is(prior, value) ||
        (key !== 'audioTimeline' && JSON.stringify(prior) === JSON.stringify(value)))
    )
      Reflect.set(result, key, prior);
    else equal = false;
  }
  return equal ? previous : result;
}

/** Coordinates lane visibility with authored application without dropping stored settings. */
function reviewAdvancedUiCommands(
  stage: (update: (state: QuickEditAdvancedState) => QuickEditAdvancedState) => void,
  current: () => QuickEditAdvancedState,
  commands: ReturnType<typeof useReviewAdvancedContent>['commands']
) {
  return {
    setMode: (mode: 'basic' | 'advanced') => {
      const firstEntry =
        mode === 'advanced' &&
        current().ui.mode === 'basic' &&
        !current().ui.advancedTracksInitialized;
      if (firstEntry) commands.setZoom((zoom) => ({ ...zoom, enabled: true }));
      stage((current) => ({
        ...current,
        ui: {
          ...current.ui,
          mode,
          ...(current.ui.modeSelectionPending === undefined ? {} : { modeSelectionPending: false }),
          advancedTracksInitialized:
            current.ui.advancedTracksInitialized ||
            current.ui.mode === 'advanced' ||
            mode === 'advanced',
          tracks: firstEntry
            ? { ...current.ui.tracks, zoom: true, audio: true }
            : current.ui.tracks,
        },
      }));
    },
    setTimelinePreferences: (
      preferences: Partial<
        Pick<QuickEditAdvancedState['ui'], 'liveSeekEnabled' | 'annotationMagnetEnabled'>
      >
    ) => stage((current) => ({ ...current, ui: { ...current.ui, ...preferences } })),
    setWorkspaceColor: (theme: 'light' | 'dark', color: string | null) =>
      stage((current) => {
        const workspaceColors = { ...current.ui.workspaceColors };
        if (color === null) delete workspaceColors[theme];
        else workspaceColors[theme] = color;
        return { ...current, ui: { ...current.ui, workspaceColors } };
      }),
    setOverlaysVisible: (visible: boolean) =>
      stage((current) => ({ ...current, ui: { ...current.ui, overlaysVisible: visible } })),
  };
}
