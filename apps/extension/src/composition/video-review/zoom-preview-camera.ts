import {
  evaluateQuickEditFocusPhase,
  evaluateQuickEditZoomKeyAtPhase,
  type QuickEditZoomFocusKey,
} from '../../features/video/review/advanced/focus-keyframes';
import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveQuickEditFocusLink } from '../../features/video/review/advanced/focus-layout';

import { evaluateReviewFollowCursor } from '../../features/video/review/advanced/cursor-focus-path';
import { quickEditSpatialTargetCamera } from '../../features/video/review/advanced/spatial';
import {
  resolveReviewCameraGeometry,
  resolveReviewSceneCameraPlan,
  resolveReviewCameraConflicts,
  quickEditCropCamera,
} from '../../features/video/review/advanced/scene';
import type {
  QuickEditBackgroundSettings,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import type { SpatialAxis } from './spatial-gesture';
import type { ZoomPreviewFrameLoader } from './use-zoom-preview-source';
import {
  createReviewPreviewPresentation,
  createReviewPresentationPaintClock,
} from '../../workflows/video/preview-presentation';

/** Selected framing data and commands; the caller retains authoring ownership. */
export type ZoomPreviewProps = {
  media?: { pending: boolean; failed: boolean; retry(): void } | undefined;
  region: QuickEditZoomRegion;
  selectedKeyId?: string | undefined;
  cursorFollowing?: boolean;
  /** Keep completed follow geometry while the inspector owns a transient gesture. */
  previewing?: boolean;
  spatialEdit?: {
    region: QuickEditZoomRegion;
    revision: string;
    enabled?: boolean;
    axis?: SpatialAxis | undefined;
    onAxis?: ((axis: SpatialAxis) => void) | undefined;
    onCommit(revision: string, patch: QuickEditZoomRegionPatch): void;
  };
  focus?: { regions: readonly QuickEditZoomRegion[]; time: number } | undefined;
  background: QuickEditBackgroundSettings;
  sourceFilters?:
    | import('../../features/image-filters/contract').SourceImageFilterStack
    | undefined;
  source: { width: number; height: number };
  canvas?: { width: number; height: number } | undefined;
  windowHeader?:
    | import('../../features/video/review/advanced/types').QuickEditWindowHeader
    | undefined;
  /** Result-time region midpoint mapped through cuts/speed; null while it has no frame. */
  sourceTime: number | null;
  loadFrame: ZoomPreviewFrameLoader | null;
  /** Read-only transport sample while playing; paused editing retains the selected target. */
  playback?:
    | {
        video: HTMLVideoElement;
        camera: QuickEditZoomRegion['transform'];
        source?: {
          readonly url: string;
          readonly time: number;
          readonly seekRevision: number;
          readonly segmentStart?: number | null;
        };
      }
    | undefined;
  onInteract?: ((sourceTime: number) => void) | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  disabled?: boolean;
};

type ZoomCameraScene = {
  region: ZoomPreviewProps['region'];
  selectedKeyId: ZoomPreviewProps['selectedKeyId'];
  focus: ZoomPreviewProps['focus'];
  background: ZoomPreviewProps['background'];
  source: ZoomPreviewProps['source'];
  sourceFilters: ZoomPreviewProps['sourceFilters'];
  canvas: ZoomPreviewProps['canvas'];
  windowHeader: ZoomPreviewProps['windowHeader'];
  sourceTime: ZoomPreviewProps['sourceTime'];
  loadFrame: ZoomPreviewProps['loadFrame'];
  playback: ZoomPreviewProps['playback'];
};

function resolvePreviewCameraAdmission(props: ZoomCameraScene) {
  const region = props.region;
  const followRegion =
    !region.border && !region.spotlight
      ? props.focus?.regions.find(
          (item) => item.id === region.id || item.id.startsWith(`${region.id}:slice:`)
        )
      : undefined;
  const followGeometry =
    followRegion &&
    resolveReviewCameraGeometry(props.focus?.regions ?? [followRegion], followRegion, {
      source: props.source,
      canvas: props.canvas,
      windowHeader: props.windowHeader,
      background: props.background,
    });
  const followPlan =
    followRegion && followGeometry
      ? resolveReviewSceneCameraPlan(props.focus?.regions ?? [followRegion], followRegion, {
          source: props.source,
          canvas: props.canvas,
          windowHeader: props.windowHeader,
          background: props.background,
        })
      : null;

  const topology = props.focus?.regions ?? [region];
  const outgoing = resolveQuickEditFocusLink(topology, followRegion?.id ?? region.id);
  const incoming = topology.find(
    (item) =>
      resolveQuickEditFocusLink(topology, item.id)?.target.id === (followRegion?.id ?? region.id)
  );
  const cameraConflicts = topology.some((item) => item.cursorFocus)
    ? resolveReviewCameraConflicts(
        topology,
        {
          source: props.source,
          canvas: props.canvas,
          windowHeader: props.windowHeader,
          background: props.background,
        },
        { start: incoming?.end ?? region.start, end: outgoing?.target.start ?? region.end }
      )
    : [];
  return { followPlan, cameraConflicts };
}

function needsPreviewCameraPlan(scene: ZoomCameraScene) {
  return (
    !scene.region.border &&
    !scene.region.spotlight &&
    scene.region.effect !== '3d' &&
    (scene.focus?.regions ?? [scene.region]).some(
      (region) =>
        (region.id === scene.region.id || region.id.startsWith(`${scene.region.id}:slice:`)) &&
        region.cursorFocus?.path.mode === 'follow'
    )
  );
}

/** One completed camera preparation binds its geometry and admission status to its scene. */
export type PreparedZoomCamera = {
  snapshot: ZoomCameraScene;
  camera: ReturnType<typeof resolvePreviewCamera>;
  admission: ReturnType<typeof resolvePreviewCameraAdmission>;
};

/** The existing presentation owner admits planning after a paint and replaces pending snapshots. */
export function usePreparedZoomCamera(props: ZoomPreviewProps) {
  const {
    region,
    selectedKeyId,
    focus,
    background,
    source,
    sourceFilters,
    canvas,
    windowHeader,
    sourceTime,
    loadFrame,
    playback,
  } = props;
  const snapshot = useMemo(
    () => ({
      region,
      selectedKeyId,
      focus,
      background,
      source,
      sourceFilters,
      canvas,
      windowHeader,
      sourceTime,
      loadFrame,
      playback,
    }),
    [
      region,
      selectedKeyId,
      focus,
      background,
      source,
      sourceFilters,
      canvas,
      windowHeader,
      sourceTime,
      loadFrame,
      playback,
    ]
  );
  const sourceLifetime = useMemo(
    () => ({ loadFrame, width: source.width, height: source.height }),
    [loadFrame, source.width, source.height]
  );
  const lifetime = useMemo(
    () => ({ selectionId: region.id, source: sourceLifetime }),
    [region.id, sourceLifetime]
  );
  const needsPlan = needsPreviewCameraPlan(snapshot);
  const [completed, setCompleted] = useState<{
    owner: typeof lifetime;
    value: PreparedZoomCamera;
  } | null>(null);
  const [failed, setFailed] = useState<object | null>(null);
  const schedulerRef = useRef<ReturnType<
    typeof createReviewPreviewPresentation<
      ZoomCameraScene,
      PreparedZoomCamera,
      null,
      PreparedZoomCamera
    >
  > | null>(null);
  useEffect(() => {
    const identity = lifetime;
    const lease = <T>(value: T) => ({ value, release() {} });
    const scheduler = createReviewPreviewPresentation<
      ZoomCameraScene,
      PreparedZoomCamera,
      null,
      PreparedZoomCamera
    >({
      ...createReviewPresentationPaintClock(),
      now: () => performance.now(),
      sampleTime: () => 0,
      prepare: async ({ scene }, signal) => {
        signal.throwIfAborted();
        const camera = resolvePreviewCamera(scene);
        const admission = needsPreviewCameraPlan(scene)
          ? resolvePreviewCameraAdmission(scene)
          : { followPlan: null, cameraConflicts: [] };
        signal.throwIfAborted();
        return lease({ snapshot: scene, camera, admission });
      },
      capture: () => lease(null),
      render: (prepared) => lease(prepared),
      publish: (value) => {
        setCompleted({ owner: identity, value });
        setFailed(null);
      },
      onError: () => setFailed(identity),
    });
    schedulerRef.current = scheduler;
    return () => {
      schedulerRef.current = null;
      scheduler.dispose();
    };
  }, [lifetime]);
  const holdFollowDraft = props.previewing === true && props.cursorFollowing === true;
  const current = completed?.owner === lifetime ? completed.value : null;
  // A warm selection can remain visible only within the same decoded source lifetime.
  const retained = completed?.owner.source === sourceLifetime ? completed.value : null;
  useEffect(() => {
    schedulerRef.current?.update({
      scene: snapshot,
      generation: 'selected-preview',
      visible: needsPlan ? !holdFollowDraft : !current,
      playing: false,
      interacting: false,
      frameRate: null,
      detailedPaused: false,
      pausedTime: 0,
    });
  }, [lifetime, snapshot, needsPlan, holdFollowDraft, current]);
  return {
    value: !current
      ? retained
      : needsPlan
        ? current
        : {
            snapshot,
            camera: resolvePreviewCamera(snapshot),
            admission: { followPlan: null, cameraConflicts: [] },
          },
    pending: !current || (needsPlan && (holdFollowDraft || current.snapshot !== snapshot)),
    failed: failed === lifetime,
    retry: () => schedulerRef.current?.invalidate(),
  };
}

/** Overlay framing stays unzoomed; Zoom follows the sampled playback camera. */
function resolvePreviewCamera(props: ZoomCameraScene) {
  if (props.region.spotlight || props.region.border)
    return { scale: 1, centerX: 0.5, centerY: 0.5 };
  if (props.playback) return props.playback.camera;
  const time = props.focus?.time ?? (props.region.start + props.region.end) / 2;
  const matchesRegion = (region: QuickEditZoomRegion) =>
    region.id === props.region.id || region.id.startsWith(`${props.region.id}:slice:`);
  const effective = props.focus?.regions.find(
    (region) => matchesRegion(region) && time >= region.start && time < region.end
  );
  if (props.region.effect === '3d') {
    const projected =
      effective ??
      props.focus?.regions.find((region) => matchesRegion(region) && time === region.end) ??
      props.focus?.regions.find(matchesRegion);
    const region = projected
      ? {
          ...props.region,
          start: projected.start,
          end: projected.end,
          ...(projected.phaseClock ? { phaseClock: projected.phaseClock } : {}),
          ...(projected.spatialClock ? { spatialClock: projected.spatialClock } : {}),
          ...(projected.cursorFocus ? { cursorFocus: projected.cursorFocus } : {}),
        }
      : props.region;
    const sampleTime = projected ? Math.max(projected.start, Math.min(projected.end, time)) : time;
    const key = props.selectedKeyId
      ? props.region.keys?.find(({ id }) => id === props.selectedKeyId)
      : undefined;
    return quickEditCropCamera(quickEditSpatialTargetCamera(region, sampleTime, key?.at), props);
  }
  const resolvedRegion = effective ?? props.region;
  const phase = evaluateQuickEditFocusPhase(resolvedRegion, time);
  const zoomRegion = props.region.keys?.[0]?.family === 'zoom' ? props.region : resolvedRegion;
  const selectedZoomKey = props.selectedKeyId
    ? zoomRegion.keys?.find(
        (key): key is QuickEditZoomFocusKey =>
          key.family === 'zoom' && key.id === props.selectedKeyId
      )
    : undefined;
  const zoomTransform =
    zoomRegion.keys?.[0]?.family === 'zoom'
      ? (selectedZoomKey?.transform ?? evaluateQuickEditZoomKeyAtPhase(zoomRegion, phase))
      : resolvedRegion.transform;
  const target = quickEditCropCamera(
    quickEditSpatialTargetCamera({ ...resolvedRegion, transform: zoomTransform }, time),
    props
  );
  return effective?.cursorFocus?.path.mode === 'follow'
    ? evaluateReviewFollowCursor(
        effective,
        time,
        target,
        resolveReviewCameraGeometry(props.focus?.regions ?? [effective], effective, {
          source: props.source,
          canvas: props.canvas,
          windowHeader: props.windowHeader,
          background: props.background,
        }),
        resolveReviewSceneCameraPlan(props.focus?.regions ?? [effective], effective, {
          source: props.source,
          canvas: props.canvas,
          windowHeader: props.windowHeader,
          background: props.background,
        }) ?? undefined
      )
    : target;
}
