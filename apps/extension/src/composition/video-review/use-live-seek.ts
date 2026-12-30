import { clipResizeTime } from '../../workflows/video-review/sequence-frames';
import { useSequenceExecution } from './use-sequence';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  createReviewPresentationMain,
  type ReviewAdvisorySceneOverride,
  type ReviewPresentationMainInput,
} from '../../workflows/video-review/presentation-main';
import { createReviewRecordingRenderSource } from '../../workflows/video-review/recording-render';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import { buildReviewTimeMap, createReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import {
  resolvePresentationSettings,
  createNeutralPresentationSettings,
} from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import type { LoadedReview } from './use-session';
import type { useReviewEditorState } from './use-editor-state';
import type {
  ReviewBoundaryDraft,
  ReviewKeyDragDraft,
  ReviewKeyDropHandle,
} from './timeline-resize-guide';
import type { ReviewPresentedFrameReceipt, ReviewPresentedStatus } from './stage';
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
  readonly readingSource?: boolean;
  renderAtTime(
    time: number,
    signal: AbortSignal,
    override?: ReviewAdvisorySceneOverride
  ): Promise<Frame>;
  dispose(): void;
};
type CapturedSample = {
  time: number;
  override?: ReviewAdvisorySceneOverride | undefined;
};
type EffectiveState = ReturnType<typeof resolveQuickEditEffectiveState>;

function sameEffectiveValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === undefined || right === undefined) return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

function buildAdvisorySceneOverride(
  base: EffectiveState,
  next: EffectiveState,
  snapshots: NonNullable<ReviewPresentationMainInput['effectSnapshots']>,
  segments: readonly ReviewTimeSegment[]
): ReviewAdvisorySceneOverride | undefined {
  const override: ReviewAdvisorySceneOverride = {};
  let changed = false;
  if (!sameEffectiveValue(base.zoomRegions, next.zoomRegions)) {
    override.zoomRegions = next.zoomRegions;
    changed = true;
  }
  if (!sameEffectiveValue(base.annotationEffects, next.annotationEffects)) {
    override.annotationEffects = next.annotationEffects
      ? { lane: next.annotationEffects, snapshots, segments }
      : undefined;
    changed = true;
  }
  if (!sameEffectiveValue(base.cursorMotions, next.cursorMotions)) {
    override.cursorMotions = next.cursorMotions;
    changed = true;
  }
  if (!sameEffectiveValue(base.webcam, next.webcam)) {
    override.webcam = next.webcam;
    changed = true;
  }
  return changed ? override : undefined;
}

function clampLiveSeekResultTime(result: number, duration: number): number {
  return Math.min(result, Math.max(0, duration - Number.EPSILON * Math.max(1, duration) * 4));
}

const NOOP_KEY_DROP: ReviewKeyDropHandle = {
  accept() {},
  reject() {},
};

function canCompleteHandoff(
  pending: {
    target: number | null;
    keyDrop?: boolean;
    committedInput?: object | null;
    minGeneration?: number | undefined;
  },
  time: number,
  generation?: number,
  currentScene?: boolean
): boolean {
  const target = pending.target;
  if (target === null || target === undefined || Math.abs(time - target) > 0.000002) return false;
  if (currentScene === false) return false;
  if (!pending.keyDrop) return true;
  if (pending.committedInput === null || pending.committedInput === undefined) return false;
  if (
    generation !== undefined &&
    pending.minGeneration !== undefined &&
    generation <= pending.minGeneration
  )
    return false;
  return true;
}

function canFailHandoff(
  pending: {
    target: number | null;
    resource: LiveSeekResource;
    keyDrop?: boolean;
    committedInput?: object | null;
    minGeneration?: number | undefined;
  },
  currentResource: LiveSeekResource,
  status: ReviewPresentedStatus,
  sourceIdentity?: string
): boolean {
  if (status.phase !== 'failed') return false;
  if (sourceIdentity !== undefined && sourceIdentity !== currentResource.url) return false;
  if (pending.resource !== currentResource) return false;
  if (pending.target === null) return false;
  if (pending.keyDrop && (pending.committedInput === null || pending.committedInput === undefined))
    return false;
  if (status.currentScene === false) return false;
  if (
    status.generation !== undefined &&
    pending.minGeneration !== undefined &&
    status.generation <= pending.minGeneration
  )
    return false;
  return true;
}

/** Advisory samples use the presentation scheduler without driving the transport clock. */
export function createReviewLiveSeekQueue(
  open: (signal: AbortSignal, idle: boolean) => Promise<Renderer>,
  present: (frame: Frame, time: number) => boolean | void,
  clear: () => void,
  onDispose: () => void = clear
) {
  const controller = new AbortController();
  let renderer: Renderer | null = null;
  let opening: Promise<Renderer> | null = null;
  let pass = 0;
  let previous: number | null = null;
  let previousOverride: ReviewAdvisorySceneOverride | undefined;
  let admittedTime: number | null = null;
  const overrides = new Map<number, ReviewAdvisorySceneOverride | undefined>();
  let direction = 0;
  let disposed = false;
  let nextTick = 0;
  let retargetUntil = 0;
  const ticks = new Set<number>();
  const ensureOpen = async (idle = false) => {
    if (disposed || renderer) return;
    if (!opening) {
      opening = open(controller.signal, idle)
        .then((opened) => {
          if (disposed) {
            opened.dispose();
            throw new ReviewObsoletePresentation();
          }
          renderer = opened;
          return opened;
        })
        .finally(() => {
          opening = null;
        });
    }
    await opening;
  };
  const scheduler = createReviewPreviewPresentation<
    number,
    Renderer,
    CapturedSample,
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
    async prepare(request) {
      admittedTime = request.time;
      if (!renderer) await ensureOpen();
      if (disposed || !renderer) throw new ReviewObsoletePresentation();
      return { value: renderer, release() {} };
    },
    requestObsolete(request) {
      // Only skip a distant, unfinished decode at the start of a sweep.
      // Never interrupt a composed picture or a draft on the same pass.
      return (
        previous !== null &&
        !previousOverride &&
        Math.abs(request.time - previous) >= 0.25 &&
        performance.now() < retargetUntil &&
        renderer?.readingSource === true
      );
    },
    canCapture(request) {
      // Opening can span several pointer moves. Leave the latest request and its
      // override in the scheduler.
      if (request.time === previous) return true;
      overrides.delete(request.time);
      return false;
    },
    capture(_renderer, time) {
      const override = overrides.get(time);
      if (time !== previous) overrides.delete(time);
      return { value: { time, override }, release() {} };
    },
    async render(owner, sample, _request, signal) {
      const frame = await (sample.override
        ? owner.renderAtTime(sample.time, signal, sample.override)
        : owner.renderAtTime(sample.time, signal));
      const value = { frame, retained: false };
      return {
        value,
        release: () => {
          if (!value.retained) frame.release();
        },
      };
    },
    publish(value, request) {
      retargetUntil = 0;
      value.retained = present(value.frame, request.time) === true;
    },
    onError() {
      renderer?.dispose();
      renderer = null;
      previous = null;
      previousOverride = undefined;
      admittedTime = null;
      overrides.clear();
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
    prime() {
      // A speculative failure does not dismiss a valid picture. Demand can retry.
      void ensureOpen(true).catch(() => undefined);
    },
    request(time: number | null, override?: ReviewAdvisorySceneOverride) {
      if (disposed) return;
      if (time === null || !Number.isFinite(time) || time < 0) {
        if (previous === null) return;
        previous = null;
        previousOverride = undefined;
        admittedTime = null;
        overrides.clear();
        direction = 0;
        pass++;
        update(null);
        clear();
        return;
      }
      let invalidated = false;
      // Spend at most one third of the 200 ms interaction budget retargeting.
      // Do not extend this window on each move, even during a long sweep.
      if (previous === null) retargetUntil = performance.now() + 200 / 3;
      if (previous !== null) {
        const next = Math.sign(time - previous);
        if (next !== 0) {
          if (direction !== 0 && next !== direction) {
            pass++;
            invalidated = true;
          }
          direction = next;
        } else if (override !== previousOverride) {
          pass++;
          invalidated = true;
        }
        if ((override !== undefined) !== (previousOverride !== undefined) && !invalidated) {
          pass++;
          invalidated = true;
        }
      }
      if (invalidated) {
        admittedTime = null;
        overrides.clear();
      } else if (previous !== null && previous !== admittedTime && previous !== time) {
        overrides.delete(previous);
      }
      previous = time;
      previousOverride = override;
      if (override !== undefined) overrides.set(time, override);
      else overrides.delete(time);
      update(time);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      previousOverride = undefined;
      admittedTime = null;
      overrides.clear();
      scheduler.dispose();
      controller.abort();
      renderer?.dispose();
      renderer = null;
      onDispose();
    },
  };
}

type EditorState = ReturnType<typeof useReviewEditorState>;
type LiveSeekTransportIdentity = {
  navigationRevision: number;
  mapRevision: number;
  sourceTime: number | null;
};
type LiveSeekAnchor = {
  resultTime: number | null;
  navigationRevision: number | null;
  mapRevision: number | null;
  sourceTime: number | null;
};
const SOURCE_RECEIPT_TOLERANCE = 1 / 48000;

function sameSourceTime(left: number | null, right: number | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return Math.abs(left - right) <= SOURCE_RECEIPT_TOLERANCE;
}

function sameExactAnchor(left: LiveSeekAnchor, right: LiveSeekAnchor): boolean {
  if (left.navigationRevision !== null || right.navigationRevision !== null) {
    return (
      left.navigationRevision === right.navigationRevision &&
      left.mapRevision === right.mapRevision &&
      left.resultTime === right.resultTime &&
      sameSourceTime(left.sourceTime, right.sourceTime)
    );
  }
  return left.resultTime === right.resultTime;
}

function sameExactAnchorOrNull(left: LiveSeekAnchor | null, right: LiveSeekAnchor | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return sameExactAnchor(left, right);
}

function matchesResizeAnchor(saved: LiveSeekAnchor, current: LiveSeekAnchor): boolean {
  if (sameExactAnchor(saved, current)) return true;
  if (
    saved.navigationRevision === null ||
    current.navigationRevision === null ||
    saved.navigationRevision !== current.navigationRevision
  )
    return false;
  if (
    saved.mapRevision === null ||
    current.mapRevision === null ||
    saved.mapRevision === current.mapRevision
  )
    return false;
  return (
    saved.sourceTime !== null &&
    current.sourceTime !== null &&
    current.resultTime !== null &&
    sameSourceTime(saved.sourceTime, current.sourceTime)
  );
}

type LiveSeekState = {
  actionPreview?: EditorState['actionPreview'] | undefined;
  advanced: EditorState['advanced'];
  source: EditorState['source'];
  resultTime: number | null;
  transport?: LiveSeekTransportIdentity | undefined;
  snapshot: {
    document: Pick<EditorState['snapshot']['document'], 'edits' | 'annotations'>;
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
  preference?: { enabled: boolean; onChange(enabled: boolean): void },
  resizeBusy = false
) {
  const saved = useSequenceExecution();
  const montage = state.actionPreview ?? saved;
  const [localEnabled, setLocalEnabled] = useState(true);
  const enabled = preference?.enabled ?? localEnabled;
  const setEnabled = preference?.onChange ?? setLocalEnabled;
  const navRevision = state.transport?.navigationRevision ?? null;
  const mapRevision = state.transport?.mapRevision ?? null;
  const sourceTime = state.transport?.sourceTime ?? null;
  const currentAnchor: LiveSeekAnchor = {
    resultTime: state.resultTime,
    navigationRevision: navRevision,
    mapRevision,
    sourceTime,
  };
  const host = useRef<HTMLDivElement>(null);
  const front = useRef<Frame | null>(null);
  const queue = useRef<ReturnType<typeof createReviewLiveSeekQueue> | null>(null);
  const shown = useRef<{
    input: Omit<ReviewPresentationMainInput, 'signal' | 'readAsset'>;
    anchor: LiveSeekAnchor;
    time: number;
    fps: number;
  } | null>(null);
  const mainFrame = useRef<{
    resource: LiveSeekResource;
    time: number;
    generation?: number | undefined;
    currentScene?: boolean | undefined;
  } | null>(null);
  const lastPublishedGeneration = useRef<{
    resource: LiveSeekResource;
    generation: number;
  } | null>(null);
  const handoff = useRef<{
    frame: NonNullable<typeof shown.current>;
    target: number | null;
    resource: LiveSeekResource;
    keyDrop?: boolean;
    committedInput?: object | null;
    minGeneration?: number | undefined;
  } | null>(null);
  const resizeContinuity = useRef<{
    frame: NonNullable<typeof shown.current>;
    resource: LiveSeekResource;
    anchor: LiveSeekAnchor;
    pending: { time: number; resultTime?: number | undefined };
  } | null>(null);
  const latest = useRef<{
    anchor: LiveSeekAnchor;
    enabled: boolean;
    blocked: boolean;
    resizeBusy: boolean;
    resource: LiveSeekResource;
    input: Omit<ReviewPresentationMainInput, 'signal' | 'readAsset'> | null;
    advanced: EditorState['advanced'];
    source: EditorState['source'];
    documentSegments: readonly ReviewTimeSegment[] | null;
    mapDuration: number;
  }>({
    anchor: currentAnchor,
    enabled,
    blocked,
    resizeBusy,
    resource,
    input: null,
    advanced: state.advanced,
    source: state.source,
    documentSegments: null,
    mapDuration: 0,
  });
  const visibilityListeners = useRef(new Set<() => void>());
  const lastVisible = useRef(false);
  const computeVisible = useCallback(() => {
    const presented = shown.current;
    if (!presented) return false;
    const current = latest.current;
    const resizeHeld =
      (resizeContinuity.current?.frame === presented &&
        resizeContinuity.current.resource === current.resource &&
        matchesResizeAnchor(resizeContinuity.current.anchor, current.anchor)) ||
      (resizeActive.current &&
        resizeResource.current === current.resource &&
        matchesResizeAnchor(presented.anchor, current.anchor));
    return (
      current.enabled &&
      !current.blocked &&
      (current.resizeBusy
        ? resizeHeld
        : (handoff.current?.frame === presented && handoff.current.resource === current.resource) ||
          resizeHeld ||
          (presented.input === current.input && sameExactAnchor(presented.anchor, current.anchor)))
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
    if (handoff.current || resizeContinuity.current || resizeActive.current || !shown.current)
      return;
    shown.current = null;
    releaseFront();
    syncVisibility();
  }, [releaseFront, syncVisibility]);
  const clearQueue = useCallback(() => {
    if (handoff.current) return;
    resizeContinuity.current = null;
    if (!shown.current) return;
    shown.current = null;
    releaseFront();
    syncVisibility();
  }, [releaseFront, syncVisibility]);
  const clearContinuity = useCallback(() => {
    if (!resizeContinuity.current) return;
    resizeContinuity.current = null;
    if (!handoff.current && shown.current) {
      shown.current = null;
      releaseFront();
    }
    syncVisibility();
  }, [releaseFront, syncVisibility]);
  const cancelHandoff = useCallback(() => {
    if (!handoff.current && !resizeContinuity.current && !shown.current) return;
    handoff.current = null;
    resizeContinuity.current = null;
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
  const documentSegments = useMemo(
    () => (exporter.index ? buildReviewTimeMap(exporter.index.duration, edits) : null),
    [exporter.index, edits]
  );
  const input = useMemo(() => {
    if (!enabled || blocked || !exporter.index || !raster) return null;
    try {
      const effective = resolveQuickEditEffectiveState(advanced, {
        facts: montage?.layerContext ? null : resource.telemetry,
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
        ...(montage ? { montage } : {}),
        ...(resolveGalleryPreviewRollout().preparedScene
          ? { advisorySourceUrl: resource.url, preparedScene: true, prepareTransitions: true }
          : {}),
        index: exporter.index,
        edits,
        effective,
        effectSnapshots: snapshot.snapshot.workspace.effectSnapshots ?? [],
        comments: [],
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
    montage,
    advanced,
    source,
    exporter.index,
    exporter.renderSettings,
    edits,
    map,
    raster,
    preferences.renderer,
    snapshot.snapshot.workspace.effectSnapshots,
    keyCues,
    clickCues,
  ]);
  latest.current = {
    anchor: currentAnchor,
    enabled,
    blocked,
    resizeBusy,
    resource,
    input,
    advanced,
    source,
    documentSegments,
    mapDuration: map.getDuration(),
  };
  useLayoutEffect(syncVisibility, [
    enabled,
    blocked,
    resizeBusy,
    resource,
    input,
    state.resultTime,
    navRevision,
    mapRevision,
    sourceTime,
    syncVisibility,
  ]);
  const hoverAnchor = useRef<{ value: LiveSeekAnchor } | null>(null);
  const resizeActive = useRef(false);
  const heldTime = useRef<{
    time: number;
    resultTime: number | undefined;
    anchor: LiveSeekAnchor;
  } | null>(null);
  const resizeResource = useRef<LiveSeekResource | null>(null);
  const previousAnchor = useRef<LiveSeekAnchor | null>(enabled && !blocked ? currentAnchor : null);
  useEffect(() => {
    hoverAnchor.current = null;
    if (!enabled || blocked || !input) {
      resizeActive.current = false;
      resizeResource.current = null;
      cancelHandoff();
      return;
    }
    if (!handoff.current && !resizeContinuity.current) dismiss();
    const owner = createReviewLiveSeekQueue(
      async (signal, idlePreparation) => {
        const history =
          !input.montage?.layerContext && resource.historyProject && resource.telemetry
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
            idlePreparation,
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
            get readingSource() {
              return main.readingAdvisorySource;
            },
            renderAtTime: (time, interest, override) =>
              main.renderAdvisoryAtTime(
                time,
                interest,
                (canvas) => {
                  if (!host.current) throw new ReviewObsoletePresentation();
                  canvas.hidden = true;
                  canvas.className = 'absolute inset-0 h-full w-full';
                  host.current.append(canvas);
                },
                ...(override ? [override] : [])
              ),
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
        if (handoff.current || !anchor || !sameExactAnchor(anchor.value, latest.current.anchor))
          return;
        if (latest.current.resizeBusy && !resizeActive.current) return;
        const node = host.current;
        if (!node) return;
        frame.canvas.className = 'absolute inset-0 h-full w-full';
        frame.canvas.hidden = false;
        node.replaceChildren(frame.canvas);
        node.dataset['time'] = String(time);
        const previousFront = front.current;
        front.current = frame;
        previousFront?.release();
        resizeContinuity.current = null;
        shown.current = { input, anchor: anchor.value, time, fps: input.fps };
        // Coordinates and completed pixels advance independently of editor React commits.
        syncVisibility();
        return true;
      },
      clearQueue,
      dismiss
    );
    queue.current = owner;
    // A cold editor may finish building the presentation queue after the
    // pointer stops. Reissue only a still-held time, never an old edit draft.
    const held = heldTime.current;
    if (
      held &&
      resizeActive.current &&
      resizeResource.current === resource &&
      matchesResizeAnchor(held.anchor, latest.current.anchor)
    ) {
      const result = held.resultTime ?? map.sourceToTimeline(held.time);
      if (result !== null) {
        hoverAnchor.current = { value: latest.current.anchor };
        owner.request(clampLiveSeekResultTime(result, map.getDuration()));
      }
    }
    const continuity = resizeContinuity.current;
    if (continuity) {
      if (
        continuity.resource !== resource ||
        !matchesResizeAnchor(continuity.anchor, latest.current.anchor)
      ) {
        clearContinuity();
      } else {
        const { time, resultTime } = continuity.pending;
        const result = resultTime ?? map.sourceToTimeline(time);
        const end = map.getDuration();
        if (result === null) {
          clearContinuity();
        } else {
          hoverAnchor.current = { value: latest.current.anchor };
          owner.request(clampLiveSeekResultTime(result, end));
        }
      }
    }
    const leave = () => {
      resizeActive.current = false;
      resizeResource.current = null;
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
    map,
    dismiss,
    clearQueue,
    clearContinuity,
    cancelHandoff,
    syncVisibility,
  ]);
  useEffect(() => {
    // Let the player publish first. Never start a camera, archive or caption
    // reader speculatively, or reopen devices throughout an edit gesture.
    const owner = queue.current;
    if (
      !owner ||
      !input?.advisorySourceUrl ||
      input.renderer !== 'gpu' ||
      !navigator.gpu ||
      typeof window.requestIdleCallback !== 'function' ||
      resizeBusy ||
      input.effective.webcam ||
      input.effective.captions ||
      (!input.montage?.layerContext && resource.historyProject && resource.telemetry)
    )
      return;
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback(() => {
        const frame = mainFrame.current;
        if (
          queue.current === owner &&
          frame?.resource === resource &&
          frame.currentScene === true &&
          !document.hidden &&
          !latest.current.blocked &&
          !latest.current.resizeBusy
        )
          owner.prime();
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [input, resource, resizeBusy]);
  useEffect(() => {
    const nextAnchor = enabled && !blocked ? latest.current.anchor : null;
    if (sameExactAnchorOrNull(previousAnchor.current, nextAnchor)) return;
    const prev = previousAnchor.current;
    previousAnchor.current = nextAnchor;
    const pending = handoff.current;
    if (!pending) {
      const continuity = resizeContinuity.current;
      const keepContinuity =
        nextAnchor !== null &&
        continuity !== null &&
        continuity.resource === latest.current.resource &&
        matchesResizeAnchor(continuity.anchor, nextAnchor);
      const keepActiveResize =
        nextAnchor !== null &&
        resizeActive.current &&
        resizeResource.current === latest.current.resource &&
        (shown.current
          ? matchesResizeAnchor(shown.current.anchor, nextAnchor)
          : prev !== null && matchesResizeAnchor(prev, nextAnchor));
      if (keepContinuity || keepActiveResize) {
        if (hoverAnchor.current && !sameExactAnchor(hoverAnchor.current.value, nextAnchor)) {
          hoverAnchor.current = null;
        }
        return;
      }
      hoverAnchor.current = null;
      resizeActive.current = false;
      resizeResource.current = null;
      resizeContinuity.current = null;
      queue.current?.request(null);
      dismiss();
    } else if (
      pending.target !== null &&
      (nextAnchor === null ||
        nextAnchor.resultTime === null ||
        Math.abs(nextAnchor.resultTime - pending.target) > 0.000002)
    ) {
      hoverAnchor.current = null;
      cancelHandoff();
    } else {
      hoverAnchor.current = null;
    }
  }, [
    enabled,
    blocked,
    state.resultTime,
    navRevision,
    mapRevision,
    sourceTime,
    dismiss,
    cancelHandoff,
  ]);
  useLayoutEffect(() => {
    mainFrame.current = null;
    const pending = handoff.current;
    if (!pending) return;
    if (!input) {
      cancelHandoff();
      return;
    }
    if (!pending.keyDrop) {
      // Selecting a different video track rebuilds the inspector's effective
      // settings, sometimes on pointerdown before the click has a seek target.
      // Keep the published composite while the same montage owns the picture.
      const held = pending.frame.input;
      if (held !== input && (!held.montage || held.montage !== input.montage)) cancelHandoff();
      return;
    }
    if (pending.frame.input === input) return;
    if (pending.committedInput === null) {
      const currentGen =
        lastPublishedGeneration.current?.resource === pending.resource
          ? lastPublishedGeneration.current.generation
          : undefined;
      if (currentGen !== undefined) {
        pending.minGeneration =
          pending.minGeneration === undefined
            ? currentGen
            : Math.max(pending.minGeneration, currentGen);
      }
    }
    // Optimistic staging and autosave/document settlement can refresh input more than once.
    pending.committedInput = input;
  }, [input, cancelHandoff]);
  useLayoutEffect(() => {
    if (lastPublishedGeneration.current && lastPublishedGeneration.current.resource !== resource) {
      lastPublishedGeneration.current = null;
    }
    if (
      !enabled ||
      blocked ||
      (handoff.current && handoff.current.resource !== resource) ||
      (resizeContinuity.current && resizeContinuity.current.resource !== resource) ||
      (resizeActive.current && resizeResource.current !== resource)
    ) {
      resizeActive.current = false;
      resizeResource.current = null;
      cancelHandoff();
    } else if (resizeBusy && !resizeActive.current && !resizeContinuity.current) {
      hoverAnchor.current = null;
      cancelHandoff();
      queue.current?.request(null);
    }
  }, [enabled, blocked, resizeBusy, resource, cancelHandoff]);
  const resolveDraftOverride = useCallback(
    (draft: ReviewKeyDragDraft): ReviewAdvisorySceneOverride | undefined => {
      const current = latest.current;
      if (!current.input || !current.documentSegments) return undefined;
      try {
        const patched = draft(current.advanced);
        if (patched === current.advanced) return undefined;
        const nextEffective = resolveQuickEditEffectiveState(patched, {
          facts: current.resource.telemetry,
          source: current.source,
        });
        return buildAdvisorySceneOverride(
          current.input.effective,
          nextEffective,
          current.input.effectSnapshots ?? [],
          current.documentSegments
        );
      } catch {
        return undefined;
      }
    },
    []
  );
  const requestSample = useCallback(
    (time: number | null, resultTime?: number, override?: ReviewAdvisorySceneOverride) => {
      hoverAnchor.current = time === null ? null : { value: latest.current.anchor };
      if (time !== null && override?.clipResize && latest.current.input?.montage) {
        queue.current?.request(clipResizeTime(override.clipResize), override);
        return;
      }
      const result = time === null ? null : (resultTime ?? map.sourceToTimeline(time));
      const end = map.getDuration();
      if (result === null) {
        hoverAnchor.current = null;
        resizeContinuity.current = null;
        queue.current?.request(null);
        clearQueue();
        return;
      }
      const clamped = clampLiveSeekResultTime(result, end);
      if (override) queue.current?.request(clamped, override);
      else queue.current?.request(clamped);
    },
    [map, clearQueue]
  );
  const hover = useCallback(
    (time: number | null, resultTime?: number) => {
      if (resizeActive.current) return;
      if (handoff.current && time !== null) return;
      if (time !== null && latest.current.resizeBusy) return;
      if (time === null) {
        resizeContinuity.current = null;
      } else if (resizeContinuity.current) {
        resizeContinuity.current.pending = { time, resultTime };
      }
      requestSample(time, resultTime);
    },
    [requestSample]
  );
  const resizePreview = useCallback(
    (time: number | null, resultTime?: number, draft?: ReviewBoundaryDraft) => {
      if (time === null) {
        if (!resizeActive.current) return;
        resizeActive.current = false;
        resizeResource.current = null;
        resizeContinuity.current = null;
        hoverAnchor.current = null;
        queue.current?.request(null);
        dismiss();
        return;
      }
      if (latest.current.resizeBusy) return;
      heldTime.current = draft ? null : { time, resultTime, anchor: latest.current.anchor };
      resizeActive.current = true;
      resizeResource.current = latest.current.resource;
      resizeContinuity.current = null;
      if (handoff.current) {
        handoff.current = null;
        syncVisibility();
      }
      const override =
        typeof draft === 'function' ? resolveDraftOverride(draft) : draft && { clipResize: draft };
      requestSample(time, resultTime, override);
    },
    [dismiss, requestSample, resolveDraftOverride, syncVisibility]
  );
  const releaseResize = useCallback(
    (time: number, resultTime?: number) => {
      if (!resizeActive.current) return;
      const heldResource = resizeResource.current;
      resizeActive.current = false;
      resizeResource.current = null;
      const frame = shown.current;
      const current = latest.current;
      if (!current.enabled || current.blocked) {
        resizeContinuity.current = null;
        hoverAnchor.current = null;
        queue.current?.request(null);
        dismiss();
        return;
      }
      const result = current.resizeBusy ? time : (resultTime ?? map.sourceToTimeline(time));
      if (result === null) {
        resizeContinuity.current = null;
        hoverAnchor.current = null;
        queue.current?.request(null);
        dismiss();
        return;
      }
      if (
        frame &&
        heldResource === current.resource &&
        matchesResizeAnchor(frame.anchor, current.anchor)
      ) {
        resizeContinuity.current = {
          frame,
          resource: current.resource,
          anchor: current.anchor,
          pending: { time, resultTime },
        };
        syncVisibility();
      }
      if (!current.resizeBusy) requestSample(time, resultTime);
    },
    [map, dismiss, requestSample, syncVisibility]
  );
  useEffect(() => {
    if (resizeBusy || blocked || !enabled) return;
    const continuity = resizeContinuity.current;
    if (!continuity || hoverAnchor.current) return;
    if (
      continuity.resource !== resource ||
      !matchesResizeAnchor(continuity.anchor, latest.current.anchor)
    ) {
      clearContinuity();
      return;
    }
    requestSample(continuity.pending.time, continuity.pending.resultTime);
  }, [resizeBusy, blocked, enabled, resource, clearContinuity, requestSample]);
  const clear = useCallback(() => {
    resizeActive.current = false;
    resizeResource.current = null;
    hoverAnchor.current = null;
    cancelHandoff();
    queue.current?.request(null);
  }, [cancelHandoff]);
  const hold = useCallback(() => {
    if (handoff.current || resizeActive.current) return;
    const frame = shown.current;
    const current = latest.current;
    if (!frame || !current.enabled || current.blocked || current.resizeBusy) return;
    if (resizeContinuity.current) {
      if (frame.input !== current.input || !sameExactAnchor(frame.anchor, current.anchor)) {
        clearContinuity();
        return;
      }
    } else if (!sameExactAnchor(frame.anchor, current.anchor)) {
      return;
    }
    resizeContinuity.current = null;
    hoverAnchor.current = null;
    handoff.current = { frame, target: null, resource: current.resource };
    queue.current?.request(null);
    syncVisibility();
  }, [clearContinuity, syncVisibility]);
  // Handoff targets and completion receipts use result time: one freeze raster can show distinct effects.
  const completeHandoffTarget = useCallback(
    (pending: NonNullable<typeof handoff.current>, time: number) => {
      pending.target = time;
      const ready = mainFrame.current;
      if (
        ready?.resource === pending.resource &&
        canCompleteHandoff(pending, ready.time, ready.generation, ready.currentScene)
      )
        cancelHandoff();
    },
    [cancelHandoff]
  );
  const commit = useCallback(
    (time: number) => {
      const pending = handoff.current;
      if (!pending) return;
      if (pending.keyDrop) {
        cancelHandoff();
        return;
      }
      completeHandoffTarget(pending, time);
    },
    [cancelHandoff, completeHandoffTarget]
  );
  const beginKeyDrop = useCallback((): ReviewKeyDropHandle => {
    if (!resizeActive.current) return NOOP_KEY_DROP;
    resizeActive.current = false;
    resizeResource.current = null;
    resizeContinuity.current = null;
    hoverAnchor.current = null;
    const frame = shown.current;
    const current = latest.current;
    if (
      !frame ||
      !current.enabled ||
      current.blocked ||
      current.resizeBusy ||
      frame.input !== current.input ||
      !sameExactAnchor(frame.anchor, current.anchor)
    ) {
      queue.current?.request(null);
      dismiss();
      return NOOP_KEY_DROP;
    }
    const baselineGeneration =
      lastPublishedGeneration.current?.resource === current.resource
        ? lastPublishedGeneration.current.generation
        : undefined;
    const pending: NonNullable<typeof handoff.current> = {
      frame,
      target: null,
      resource: current.resource,
      keyDrop: true,
      committedInput: null,
      minGeneration: baselineGeneration,
    };
    handoff.current = pending;
    queue.current?.request(null);
    syncVisibility();
    return {
      accept(resultTime: number) {
        if (handoff.current !== pending || pending.target !== null) return;
        if (!Number.isFinite(resultTime)) {
          cancelHandoff();
          return;
        }
        completeHandoffTarget(pending, resultTime);
      },
      reject() {
        if (handoff.current !== pending) return;
        cancelHandoff();
      },
    };
  }, [cancelHandoff, completeHandoffTarget, dismiss, syncVisibility]);
  const finishIntent = useCallback(
    (readTime: () => number | undefined, awaitSelectionClick = false) => {
      const pending = handoff.current;
      if (!pending || pending.target !== null || pending.keyDrop) return;
      // Timeline items can seek on click, after the pointerup microtask checkpoint.
      // A committed seek owns the frame until presentation. If click was suppressed,
      // release the unclaimed frame before the next paint.
      const finish = () => {
        if (handoff.current !== pending || pending.target !== null) return;
        const time = readTime();
        if (
          time !== undefined &&
          (pending.frame.anchor.resultTime === null ||
            Math.abs(time - pending.frame.anchor.resultTime) > 0.000002)
        )
          commit(time);
        else cancelHandoff();
      };
      if (awaitSelectionClick) requestAnimationFrame(finish);
      else queueMicrotask(finish);
    },
    [cancelHandoff, commit]
  );
  const onPresentedTime = useCallback(
    (time: number, receipt?: ReviewPresentedFrameReceipt) => {
      const currentResource = latest.current.resource;
      const generation = receipt?.generation;
      const currentScene = receipt?.currentScene;
      if (generation !== undefined) {
        const previous = lastPublishedGeneration.current;
        if (previous?.resource !== currentResource || generation > previous.generation) {
          lastPublishedGeneration.current = { resource: currentResource, generation };
        }
      }
      mainFrame.current = {
        resource: currentResource,
        time,
        generation,
        currentScene,
      };
      const pending = handoff.current;
      if (pending && canCompleteHandoff(pending, time, generation, currentScene)) cancelHandoff();
    },
    [cancelHandoff]
  );
  const onPresentationStatus = useCallback(
    (status: ReviewPresentedStatus, sourceIdentity?: string) => {
      const pending = handoff.current;
      if (pending && canFailHandoff(pending, latest.current.resource, status, sourceIdentity))
        cancelHandoff();
    },
    [cancelHandoff]
  );
  return {
    enabled,
    setEnabled,
    host,
    hover,
    resizePreview,
    releaseResize,
    beginKeyDrop,
    clear,
    hold,
    commit,
    finishIntent,
    onPresentedTime,
    onPresentationStatus,
    available: exporter.index !== null && raster !== null,
    subscribeVisible,
    readVisible: computeVisible,
    get visible() {
      return computeVisible();
    },
  };
}
