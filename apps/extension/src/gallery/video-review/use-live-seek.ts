import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  createReviewPresentationMain,
  type ReviewPresentationMainInput,
} from '../../workflows/video-review/presentation-main';
import { createReviewRecordingRenderSource } from '../../workflows/video-review/recording-render';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import { createReviewTimeMap } from '../../features/video/review/timeline';
import { resolveOverlayComments } from '../../features/video/review/comments';
import {
  resolvePresentationSettings,
  createNeutralPresentationSettings,
} from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import type { LoadedReview } from './use-session';
import type { useReviewEditorState } from './use-editor-state';
import {
  createReviewPreviewPresentation,
  ReviewObsoletePresentation,
} from '../../workflows/video/preview-presentation';
import { resolveGalleryPreviewRollout } from './preview-rollout';

type Frame = Pick<
  Awaited<
    ReturnType<Awaited<ReturnType<typeof createReviewPresentationMain>>['renderAdvisoryAtTime']>
  >,
  'canvas' | 'release'
>;
type Renderer = {
  renderAtTime(time: number, signal: AbortSignal): Promise<Frame>;
  dispose(): void;
};

/** Advisory samples use the presentation scheduler without driving the transport clock. */
export function createReviewLiveSeekQueue(
  open: (signal: AbortSignal) => Promise<Renderer>,
  present: (frame: Frame, time: number) => boolean | void,
  clear: () => void
) {
  const controller = new AbortController();
  let renderer: Renderer | null = null;
  let opening: Promise<Renderer> | null = null;
  let pass = 0;
  let previous: number | null = null;
  let direction = 0;
  let disposed = false;
  let nextTick = 0;
  const ticks = new Set<number>();
  const scheduler = createReviewPreviewPresentation<
    number,
    Renderer,
    number,
    { frame: Frame; retained: boolean }
  >({
    coalescePausedSamples: true,
    allowImmediateInteractionFrames: true,
    // Pointer events provide demand; no continuous playback clock is needed.
    requestTick(callback) {
      const id = ++nextTick;
      ticks.add(id);
      queueMicrotask(() => {
        if (ticks.delete(id)) callback();
      });
      return id;
    },
    cancelTick(id) {
      ticks.delete(id);
    },
    now: () => performance.now(),
    sampleTime: (request) => request?.time ?? 0,
    async prepare() {
      if (!renderer) {
        if (!opening) {
          const pending: Promise<Renderer> = open(controller.signal).then(
            (opened) => {
              if (opening === pending) opening = null;
              if (disposed) {
                opened.dispose();
                throw new ReviewObsoletePresentation();
              }
              renderer = opened;
              return opened;
            },
            (error) => {
              if (opening === pending) opening = null;
              throw error;
            }
          );
          opening = pending;
        }
        await opening;
      }
      if (disposed || !renderer) throw new ReviewObsoletePresentation();
      return { value: renderer, release() {} };
    },
    capture(_renderer, time) {
      return { value: time, release() {} };
    },
    async render(owner, time, _request, signal) {
      const frame = await owner.renderAtTime(time, signal);
      const value = { frame, retained: false };
      return {
        value,
        release: () => {
          if (!value.retained) frame.release();
        },
      };
    },
    publish(value, request) {
      value.retained = present(value.frame, request.time) === true;
    },
    onError() {
      renderer?.dispose();
      renderer = null;
      previous = null;
      direction = 0;
      pass++;
      if (!disposed) clear();
    },
  });
  const update = (time: number | null) => {
    scheduler.update({
      scene: pass,
      generation: String(pass),
      visible: time !== null,
      playing: false,
      interacting: false,
      frameRate: null,
      detailedPaused: false,
      pausedTime: time ?? 0,
    });
  };
  return {
    request(time: number | null) {
      if (disposed) return;
      if (time === null || !Number.isFinite(time) || time < 0) {
        if (previous === null) return;
        previous = null;
        direction = 0;
        pass++;
        update(null);
        clear();
        return;
      }
      if (previous !== null) {
        const next = Math.sign(time - previous);
        if (next !== 0) {
          if (direction !== 0 && next !== direction) pass++;
          direction = next;
        }
      }
      previous = time;
      update(time);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scheduler.dispose();
      controller.abort();
      renderer?.dispose();
      renderer = null;
      clear();
    },
  };
}

type EditorState = ReturnType<typeof useReviewEditorState>;
type LiveSeekState = {
  advanced: EditorState['advanced'];
  source: EditorState['source'];
  resultTime: number | null;
  snapshot: {
    document: Pick<EditorState['snapshot']['document'], 'edits' | 'annotations' | 'canvasComments'>;
    snapshot: {
      workspace: Pick<EditorState['snapshot']['snapshot']['workspace'], 'effectSnapshots'>;
    };
  };
  exporter: Pick<EditorState['exporter'], 'index' | 'renderSettings'>;
  keyCues: EditorState['keyCues'];
  clickCues: EditorState['clickCues'];
};
type LiveSeekResource = Pick<LoadedReview, 'file' | 'url' | 'telemetry' | 'historyProject'> & {
  session: Pick<LoadedReview['session'], 'readAnnotationResource'>;
};

/** A separate source/compositor lifetime shares production image rules without seeking or playing the main media. */
export function useReviewLiveSeek(
  resource: LiveSeekResource,
  state: LiveSeekState,
  preferences: QuickPreviewPreferences,
  raster: { width: number; height: number } | null,
  blocked: boolean,
  preference?: { enabled: boolean; onChange(enabled: boolean): void }
) {
  const [localEnabled, setLocalEnabled] = useState(true);
  const enabled = preference?.enabled ?? localEnabled;
  const setEnabled = preference?.onChange ?? setLocalEnabled;
  const host = useRef<HTMLDivElement>(null);
  const front = useRef<Frame | null>(null);
  const queue = useRef<ReturnType<typeof createReviewLiveSeekQueue> | null>(null);
  const shown = useRef<{
    input: object;
    anchor: number | null;
    time: number;
  } | null>(null);
  const mainFrame = useRef<{ resource: LiveSeekResource; time: number } | null>(null);
  const handoff = useRef<{
    frame: NonNullable<typeof shown.current>;
    target: number | null;
    resource: LiveSeekResource;
  } | null>(null);
  const latest = useRef<{
    time: number | null;
    enabled: boolean;
    blocked: boolean;
    resource: LiveSeekResource;
    input: object | null;
  }>({ time: state.resultTime, enabled, blocked, resource, input: null });
  const visibilityListeners = useRef(new Set<() => void>());
  const lastVisible = useRef(false);
  const computeVisible = useCallback(() => {
    const presented = shown.current;
    const current = latest.current;
    return (
      !!presented &&
      current.enabled &&
      !current.blocked &&
      ((handoff.current?.frame === presented && handoff.current.resource === current.resource) ||
        (presented.input === current.input && presented.anchor === current.time))
    );
  }, []);
  const syncVisibility = useCallback(() => {
    const next = computeVisible();
    if (host.current) host.current.hidden = !next;
    if (lastVisible.current === next) return;
    lastVisible.current = next;
    for (const listener of visibilityListeners.current) listener();
  }, [computeVisible]);
  const subscribeVisible = useCallback((listener: () => void) => {
    visibilityListeners.current.add(listener);
    return () => {
      visibilityListeners.current.delete(listener);
    };
  }, []);
  const releaseFront = useCallback(() => {
    const previous = front.current;
    front.current = null;
    if (host.current) {
      host.current.replaceChildren();
      delete host.current.dataset['time'];
    }
    previous?.release();
  }, []);
  useLayoutEffect(() => releaseFront, [releaseFront]);
  const dismiss = useCallback(() => {
    if (handoff.current || !shown.current) return;
    shown.current = null;
    releaseFront();
    syncVisibility();
  }, [releaseFront, syncVisibility]);
  const cancelHandoff = useCallback(() => {
    if (!handoff.current && !shown.current) return;
    handoff.current = null;
    shown.current = null;
    releaseFront();
    syncVisibility();
  }, [releaseFront, syncVisibility]);
  const { advanced, snapshot, source, exporter, keyCues, clickCues } = state;
  const edits = useMemo(
    () => resolveQuickEditEffectiveEdits(snapshot.document.edits, advanced.ui.mode),
    [snapshot.document.edits, advanced.ui.mode]
  );
  const map = useMemo(() => createReviewTimeMap(source.duration, edits), [source.duration, edits]);
  const input = useMemo(() => {
    if (!enabled || blocked || !exporter.index || !raster) return null;
    try {
      const effective = resolveQuickEditEffectiveState(advanced, {
        facts: resource.telemetry,
        source,
      });
      const size = computeQuickEditSceneSize({
        source,
        canvas: effective.canvas,
        background: effective.background,
        windowHeader: effective.windowHeader,
      });
      const profile = resolveReviewOutputProfile(exporter.index, advanced, exporter.renderSettings);
      const planned = planReviewPresentationSequence({
        settings: resolvePresentationSettings(
          effective.presentation ?? createNeutralPresentationSettings()
        ),
        mainDuration: map.getDuration(),
        fragmentOffset: 0,
        includeBookends: true,
        rate: profile.rate,
      });
      return {
        file: resource.file,
        ...(resolveGalleryPreviewRollout().preparedScene
          ? { advisorySourceUrl: resource.url, preparedScene: true, prepareTransitions: true }
          : {}),
        index: exporter.index,
        edits,
        effective,
        effectSnapshots: snapshot.snapshot.workspace.effectSnapshots ?? [],
        comments: effective.overlaysVisible ? resolveOverlayComments(snapshot.document) : [],
        keyCues,
        clickCues,
        fragmentOffset: 0,
        renderer: preferences.renderer,
        fps: exporter.index.frameRate ?? 30,
        dimensions: { canonical: { width: size.width, height: size.height }, backing: raster },
        ...(planned.ok ? { outerFadePlan: planned.plan } : {}),
      } satisfies Omit<ReviewPresentationMainInput, 'signal' | 'readAsset'>;
    } catch {
      return null;
    }
  }, [
    enabled,
    blocked,
    resource,
    advanced,
    source,
    exporter.index,
    exporter.renderSettings,
    edits,
    map,
    raster,
    preferences.renderer,
    snapshot.document,
    snapshot.snapshot.workspace.effectSnapshots,
    keyCues,
    clickCues,
  ]);
  latest.current = { time: state.resultTime, enabled, blocked, resource, input };
  useLayoutEffect(syncVisibility, [
    enabled,
    blocked,
    resource,
    input,
    state.resultTime,
    syncVisibility,
  ]);
  const anchorTime = enabled && !blocked ? state.resultTime : null;
  const hoverAnchor = useRef<{ value: number | null } | null>(null);
  const previousAnchor = useRef(anchorTime);
  useEffect(() => {
    hoverAnchor.current = null;
    if (!handoff.current) dismiss();
    if (!enabled || blocked || !input) return;
    const owner = createReviewLiveSeekQueue(
      async (signal) => {
        const history =
          resource.historyProject && resource.telemetry
            ? createReviewRecordingRenderSource({
                project: resource.historyProject,
                telemetry: resource.telemetry,
                source,
                advanced,
                edits,
                previewRetention: true,
              })
            : null;
        try {
          const main = await createReviewPresentationMain({
            ...input,
            signal,
            readAsset: async (id) => {
              signal.throwIfAborted();
              const local = await resource.session.readAnnotationResource(id, signal);
              signal.throwIfAborted();
              return local ?? resolveReviewAssetBytes(id);
            },
            ...(history ? { recordingHistory: history } : {}),
          });
          return {
            renderAtTime: (time, interest) =>
              main.renderAdvisoryAtTime(time, interest, (canvas) => {
                if (!host.current) throw new ReviewObsoletePresentation();
                canvas.hidden = true;
                canvas.className = 'absolute inset-0 h-full w-full';
                host.current.append(canvas);
              }),
            dispose() {
              main.dispose();
              history?.dispose();
            },
          };
        } catch (error) {
          history?.dispose();
          throw error;
        }
      },
      (frame, time) => {
        const anchor = hoverAnchor.current;
        if (handoff.current || !anchor || anchor.value !== latest.current.time) return;
        const node = host.current;
        if (!node) return;
        frame.canvas.className = 'absolute inset-0 h-full w-full';
        frame.canvas.hidden = false;
        node.replaceChildren(frame.canvas);
        node.dataset['time'] = String(time);
        const previousFront = front.current;
        front.current = frame;
        previousFront?.release();
        shown.current = { input, anchor: anchor.value, time };
        // Coordinates and completed pixels advance independently of editor React commits.
        syncVisibility();
        return true;
      },
      dismiss
    );
    queue.current = owner;
    const leave = () => {
      hoverAnchor.current = null;
      cancelHandoff();
      owner.request(null);
    };
    window.addEventListener('blur', leave);
    return () => {
      hoverAnchor.current = null;
      window.removeEventListener('blur', leave);
      if (queue.current === owner) queue.current = null;
      owner.dispose();
    };
  }, [
    input,
    enabled,
    blocked,
    resource,
    source,
    advanced,
    edits,
    dismiss,
    cancelHandoff,
    syncVisibility,
  ]);
  useEffect(() => {
    if (previousAnchor.current === anchorTime) return;
    previousAnchor.current = anchorTime;
    hoverAnchor.current = null;
    if (!handoff.current) {
      queue.current?.request(null);
      dismiss();
    }
  }, [anchorTime, dismiss]);
  useLayoutEffect(() => {
    mainFrame.current = null;
    if (handoff.current && handoff.current.frame.input !== input) cancelHandoff();
  }, [input, cancelHandoff]);
  useLayoutEffect(() => {
    if (!enabled || blocked || (handoff.current && handoff.current.resource !== resource))
      cancelHandoff();
  }, [enabled, blocked, resource, cancelHandoff]);
  const hover = useCallback(
    (time: number | null, resultTime?: number) => {
      if (handoff.current && time !== null) return;
      hoverAnchor.current = time === null ? null : { value: latest.current.time };
      const result = time === null ? null : (resultTime ?? map.sourceToTimeline(time));
      const end = map.getDuration();
      queue.current?.request(
        result === null
          ? null
          : Math.min(result, Math.max(0, end - Number.EPSILON * Math.max(1, end) * 4))
      );
    },
    [map]
  );
  const clear = useCallback(() => {
    hoverAnchor.current = null;
    cancelHandoff();
    queue.current?.request(null);
  }, [cancelHandoff]);
  const hold = useCallback(() => {
    if (handoff.current) return;
    const frame = shown.current;
    const current = latest.current;
    if (!frame || !current.enabled || current.blocked || frame.anchor !== current.time) return;
    hoverAnchor.current = null;
    handoff.current = { frame, target: null, resource: current.resource };
    queue.current?.request(null);
    syncVisibility();
  }, [syncVisibility]);
  // Handoff targets and completion receipts use result time: one freeze raster can show distinct effects.
  const commit = useCallback(
    (time: number) => {
      const pending = handoff.current;
      if (!pending) return;
      pending.target = time;
      const ready = mainFrame.current;
      if (ready?.resource === pending.resource && Math.abs(ready.time - time) <= 0.000002)
        cancelHandoff();
    },
    [cancelHandoff]
  );
  const finishIntent = useCallback(
    (readTime: () => number | undefined) => {
      const pending = handoff.current;
      if (!pending || pending.target !== null) return;
      // Track selection and seeking can be separate handlers of the same pointer event.
      queueMicrotask(() => {
        if (handoff.current !== pending || pending.target !== null) return;
        const time = readTime();
        if (
          time !== undefined &&
          (pending.frame.anchor === null || Math.abs(time - pending.frame.anchor) > 0.000002)
        )
          commit(time);
        else cancelHandoff();
      });
    },
    [cancelHandoff, commit]
  );
  const onPresentedTime = useCallback(
    (time: number) => {
      mainFrame.current = { resource: latest.current.resource, time };
      const target = handoff.current?.target;
      if (target !== null && target !== undefined && Math.abs(time - target) <= 0.000002)
        cancelHandoff();
    },
    [cancelHandoff]
  );
  return {
    enabled,
    setEnabled,
    host,
    hover,
    clear,
    hold,
    commit,
    finishIntent,
    onPresentedTime,
    available: exporter.index !== null && raster !== null,
    subscribeVisible,
    readVisible: computeVisible,
    get visible() {
      return computeVisible();
    },
  };
}
