import type { ZoomPreviewGpuInput } from './zoom-preview-gpu';
import { useZoomPreviewCanvasPaint } from './zoom-preview-canvas';
import {
  quickEditMotionBlurCameras,
  sameQuickEditCamera,
} from '../../features/video/review/advanced/motion-blur';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { ReviewMotionBlurPreview } from './motion-blur-preview';
import { useRef, useState } from 'react';
import { ReviewRegionFocusArea } from './region-focus-area';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import { evaluateQuickEditBordersAtTime } from '../../features/video/review/advanced/border';
import {
  computeQuickEditSceneCamera,
  computeQuickEditSourceWindowTransform,
} from '../../features/video/review/advanced/scene';
import type {
  QuickEditBackgroundSettings,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { previewBackgroundPaint, type ZoomPreviewLayout } from './zoom-preview-paint';
import type { ZoomPreviewFrame } from './use-zoom-preview-source';
import { ReviewSpotlightOverlay } from './spotlight-overlay';
import { ReviewBorderOverlay } from './border-overlay';
import { type SceneSpotlightLayer } from '../../features/video/composition/draw/spotlight';

/** Overlay framing and result share source geometry; local drafts commit once. */
export function ReviewSpotlightPreview(props: {
  region: QuickEditZoomRegion;
  focus?: { regions: readonly QuickEditZoomRegion[]; time: number } | undefined;
  sourceFilters?: ZoomPreviewGpuInput['sourceFilters'];
  sourceSize?: ZoomPreviewGpuInput['sourceSize'];
  frame: ZoomPreviewFrame | null;
  live?: boolean;
  liveSource?: ZoomPreviewGpuInput['liveSource'];
  auxiliary?: ZoomPreviewGpuInput['auxiliary'];
  presented?: ZoomPreviewGpuInput | null;
  onPresented?: ((input: ZoomPreviewGpuInput) => void) | undefined;
  imageUrl?: string | null | undefined;
  headerImage?: CanvasImageSource | null | undefined;
  output: { width: number; height: number };
  layout: ZoomPreviewLayout;
  cornerRadius: number;
  background?: QuickEditBackgroundSettings;
  scale: number;
  camera: QuickEditZoomRegion['transform'];
  view: 'area' | 'result';
  disabled: boolean;
  onPaintReady?: ((ready: boolean, failed?: boolean) => void) | undefined;
  onChange(value: QuickEditZoomRegionPatch): void;
  onPreview?: ((value: QuickEditZoomRegionPatch | null) => void) | undefined;
}) {
  const [gpuActive, setGpuActive] = useState(
    () => typeof navigator !== 'undefined' && !!navigator.gpu
  );
  const [draft, setDraft] = useState<NonNullable<QuickEditZoomRegion['spotlight']>['area'] | null>(
    null
  );
  const region: QuickEditZoomRegion = { ...props.region };
  if (draft && region.border) region.border = { ...region.border, area: draft };
  if (draft && region.spotlight) region.spotlight = { ...region.spotlight, area: draft };
  const overlay = region.spotlight ?? region.border;
  const framing = props.view === 'area';
  const framingRegion = {
    ...region,
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
  };
  delete framingRegion.keys;
  delete framingRegion.borderClock;
  delete framingRegion.phaseClock;
  delete framingRegion.spatialClock;
  if (framingRegion.border) framingRegion.border = { ...framingRegion.border, loop: false };
  const regions = framing ? [framingRegion] : (props.focus?.regions ?? [region]);
  const args = {
    regions,
    time: framing ? region.start : (props.focus?.time ?? (region.start + region.end) / 2),
    output: props.output,
    video: computeQuickEditSourceWindowTransform(props.layout),
    scale: props.scale * props.camera.scale,
  };
  const motion = computeQuickEditSceneCamera(props.layout, props.background ?? { enabled: false });
  const spotlights = evaluateQuickEditSpotlightsAtTime(args);
  const borders = evaluateQuickEditBordersAtTime(args);
  const clip = { rect: motion.windowClip, radius: props.cornerRadius * motion.scale };
  const { presented: acceptedSnapshot, ...paintProps } = props;
  const accepted = props.live ? acceptedSnapshot : null;
  const shownMotion = accepted
    ? computeQuickEditSceneCamera(accepted.layout, accepted.background)
    : motion;
  const shownClip = accepted
    ? { rect: shownMotion.windowClip, radius: accepted.cornerRadius * shownMotion.scale }
    : clip;
  const shownSpotlights = accepted?.spotlightFrames ?? spotlights;
  const shownBorders = accepted?.borderFrames ?? borders;
  return (
    <div className="relative">
      {!gpuActive ? (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: previewBackgroundPaint(
              accepted?.background ?? props.background ?? { enabled: false },
              accepted?.currentTime ?? args.time
            ),
            transformOrigin: '0 0',
            transform: `translate(${motion.x}px, ${motion.y}px) scale(${motion.backgroundScale})`,
          }}
        >
          {props.imageUrl && props.background?.enabled && props.background.type === 'image' ? (
            <img
              src={props.imageUrl}
              alt=""
              className="absolute inset-0 h-full w-full"
              style={{ objectFit: props.background.imageFit }}
            />
          ) : null}
        </div>
      ) : null}
      <SpotlightSourceFrame
        {...paintProps}
        lensFrames={spotlights.filter((frame) => frame.lens).map((frame) => ({ ...frame, clip }))}
        spotlightFrames={spotlights.map((frame) => ({ ...frame, clip }))}
        borderFrames={borders}
        currentTime={args.time}
        onBackend={setGpuActive}
      />
      {!gpuActive && !framing ? (
        <ReviewMotionBlurPreview
          sourceFilters={accepted ? accepted.sourceFilters : props.sourceFilters}
          sourceSize={accepted?.sourceSize ?? props.sourceSize}
          scene={accepted?.auxiliary?.scene}
          focus={accepted ? accepted.auxiliary?.focus : props.focus}
          camera={accepted?.camera ?? props.camera}
          layout={accepted?.layout ?? props.layout}
          output={accepted?.output ?? props.output}
          background={accepted?.background ?? props.background ?? { enabled: false }}
          imageUrl={accepted ? accepted.imageUrl : props.imageUrl}
          headerImage={accepted ? accepted.headerImage : props.headerImage}
          sceneScale={accepted?.previewScale ?? props.scale}
          getFrame={() => (props.live ? accepted?.frame?.image : props.frame?.image) ?? null}
        />
      ) : null}
      {!gpuActive ? (
        <ReviewSpotlightOverlay
          output={accepted?.output ?? props.output}
          frames={shownSpotlights.filter((frame) => frame.dim > 0 || frame.blur > 0)}
          clip={shownClip}
        />
      ) : null}
      {!gpuActive ? (
        <ReviewBorderOverlay
          output={accepted?.output ?? props.output}
          frames={shownBorders}
          clip={shownClip}
        />
      ) : null}
      {overlay && framing ? (
        <ReviewRegionFocusArea
          alwaysVisible
          region={props.region}
          output={props.output}
          video={args.video}
          disabled={props.disabled}
          onChange={props.onChange}
          onPreview={(patch) => {
            setDraft(patch?.spotlight?.area ?? patch?.border?.area ?? null);
            props.onPreview?.(patch);
          }}
        />
      ) : null}
    </div>
  );
}

/** Inspector overlay framing uses the same bounded GPU source owner as camera framing. */
function SpotlightSourceFrame(
  props: Parameters<typeof ReviewSpotlightPreview>[0] & {
    lensFrames: readonly SceneSpotlightLayer[];
    spotlightFrames: readonly SceneSpotlightLayer[];
    borderFrames: ReturnType<typeof evaluateQuickEditBordersAtTime>;
    currentTime: number;
    onBackend(gpu: boolean): void;
  }
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const evaluated = props.focus
    ? evaluateQuickEditCameraAtTime(props.focus.regions, props.focus.time)
    : null;
  const exposures =
    props.focus && evaluated && sameQuickEditCamera(props.camera, evaluated)
      ? quickEditMotionBlurCameras(props.focus.regions, props.focus.time)
      : undefined;
  useZoomPreviewCanvasPaint(canvas, {
    ...props,
    background: props.background ?? { enabled: false },
    imageUrl: props.imageUrl ?? null,
    previewScale: props.scale,
    view: 'result',
    exposures,
    authoringRevision: JSON.stringify([
      props.region.id,
      props.region.transform,
      props.region.spotlight,
      props.region.border,
      props.region.perspective,
      props.region.depthOfField,
      props.region.motionBlur,
    ]),
  });
  return (
    <canvas
      ref={canvas}
      width={props.output.width}
      height={props.output.height}
      data-ui="gallery.videoReview.spotlightFrame"
      className="relative block w-full"
    />
  );
}
