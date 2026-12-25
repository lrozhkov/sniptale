import { resolveGalleryPreviewRollout } from './preview-rollout';
import { useRef } from 'react';
import { resolveQuickEditLensArea } from '../../features/video/project/scene/focus-appearance';
import { hasCursorComposition } from '../../features/video/project/motion/spatial';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import type { QuickEditRect } from '../../features/video/review/advanced/scene';
import {
  computeQuickEditSourceWindowTransform,
  computeQuickEditSceneCamera,
  quickEditCropCamera,
} from '../../features/video/review/advanced/scene';
import type {
  QuickEditCameraTransform,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { translate } from '../../platform/i18n';
import { ReviewRegionFocusArea } from './region-focus-area';
import { ReviewSpatialControls } from './spatial-controls';
import type { SpatialAxis, SpatialTool } from './spatial-gesture';
import { useReviewCameraGesture } from './camera-gesture';
import { resolveSpatialControlGeometry } from './zoom-preview';
import type { ZoomPreviewLayout } from './zoom-preview-paint';

/** Disposable preview and committed change stay separate on both editing surfaces. */
export type ReviewStageFocus = {
  region: QuickEditZoomRegion;
  projectedRegionIds?: readonly string[] | undefined;
  selectedKeyId?: string | undefined;
  unreachable?: boolean | undefined;
  followCursor?: boolean | undefined;
  spatialTool?: SpatialTool | undefined;
  spatialAxis?: SpatialAxis | undefined;
  revision?: string | undefined;
  onPreview(patch: QuickEditZoomRegionPatch | null): void;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onCommit?(revision: string, patch: QuickEditZoomRegionPatch): void;
  onInteract(): void;
};

/** Direct scene manipulation uses the same normalized area and camera gesture as the inspector. */
export function ReviewStageFocusControl(props: {
  scene?:
    | import('../../features/video/review/advanced/types').QuickEditCameraSceneInput
    | undefined;
  camera?: QuickEditCameraTransform | undefined;
  projection?: QuickEditHomography | undefined;
  focus: ReviewStageFocus;
  layout: ZoomPreviewLayout;
  output: { width: number; height: number };
  behindTargets?: boolean;
}) {
  const { focus, layout, output } = props;
  const spatialBounds = useRef<HTMLDivElement>(null);
  const camera = quickEditCropCamera(focus.region.transform, props.scene);
  const authored = (patch: QuickEditZoomRegionPatch) => {
    const mapped = quickEditCropCamera({ ...camera, ...patch }, props.scene, true);
    return { ...patch, centerX: mapped.centerX, centerY: mapped.centerY };
  };
  const gesture = useReviewCameraGesture({
    pointerProjection: props.projection ? { matrix: props.projection, output } : undefined,
    camera,
    videoRect: { ...layout.windowRect, x: 0, y: 0 },
    output: layout.windowRect,
    view: 'result',
    onCommit: (patch) => focus.onChange(authored(patch)),
    onPreview: (patch) => focus.onPreview(patch ? authored(patch) : null),
    onInteract: focus.onInteract,
  });
  if (focus.unreachable) return null;
  if (focus.region.effect === '3d' && focus.selectedKeyId) {
    if (hasCursorComposition(focus.region.cursorComposition)) return null;
    const background = props.scene?.background ?? { enabled: false };
    const tool: SpatialTool =
      focus.spatialTool && focus.spatialTool !== 'position' ? focus.spatialTool : 'tilt';
    const axis: SpatialAxis = focus.spatialAxis ?? 'both';
    const geometry = resolveSpatialControlGeometry(
      focus.region,
      props.camera ?? focus.region.transform,
      layout,
      background
    );
    const revision =
      focus.revision ??
      JSON.stringify([
        focus.region.id,
        focus.selectedKeyId,
        focus.region.perspective,
        focus.region.depthOfField,
        focus.region.keys,
      ]);
    return (
      <div
        ref={spatialBounds}
        data-ui="gallery.videoReview.stageSpatialTarget"
        className={`pointer-events-none absolute inset-0 ${props.behindTargets ? 'z-[8]' : 'z-10'}`}
      >
        <ReviewSpatialControls
          region={focus.region}
          renderedRegion={focus.region}
          revision={revision}
          tool={tool}
          axis={axis}
          geometry={geometry}
          output={output}
          bounds={spatialBounds}
          enabled
          onPreview={focus.onPreview}
          onCommit={(committedRevision, patch) =>
            focus.onCommit ? focus.onCommit(committedRevision, patch) : focus.onChange(patch)
          }
          onInteract={focus.onInteract}
        />
      </div>
    );
  }
  const clip = layout.sourceCrop
    ? computeQuickEditSceneCamera(layout, props.scene?.background ?? { enabled: false }).windowClip
    : undefined;
  const clipPath = clip
    ? `inset(${clip.y}px ${output.width - clip.x - clip.width}px ${output.height - clip.y - clip.height}px ${clip.x}px)`
    : undefined;
  const overlay = focus.region.spotlight ?? focus.region.border;
  if (overlay)
    return (
      <div className="pointer-events-none absolute inset-0" style={{ clipPath }}>
        <ReviewRegionFocusArea
          alwaysVisible
          region={focus.region}
          projection={props.projection}
          output={output}
          video={computeQuickEditSourceWindowTransform(layout)}
          previewOnPointerMove={
            resolveGalleryPreviewRollout().preparedScene &&
            (!!focus.region.border || focus.region.spotlight?.effect === 'magnify')
          }
          onInteract={focus.onInteract}
          onPreview={focus.onPreview}
          onChange={focus.onChange}
        />
      </div>
    );
  if (focus.followCursor) {
    if (!focus.selectedKeyId) return null;
    const ghostX = layout.windowRect.x + camera.centerX * layout.windowRect.width;
    const ghostY = layout.windowRect.y + camera.centerY * layout.windowRect.height;
    return (
      <div
        className={`pointer-events-none absolute inset-0 ${props.behindTargets ? 'z-[8]' : 'z-10'}`}
      >
        <div
          data-ui="gallery.videoReview.manualKeyGhost"
          aria-label={translate('gallery.videoReview.focusManualGhost')}
          title={translate('gallery.videoReview.focusManualGhost')}
          className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full
            border border-dashed border-[var(--sniptale-color-canvas-selection)]
            bg-[color-mix(in_srgb,var(--sniptale-color-canvas-selection)_18%,transparent)]"
          style={{ left: ghostX, top: ghostY }}
        />
      </div>
    );
  }
  return (
    <div
      className={`pointer-events-none absolute inset-0 ${props.behindTargets ? 'z-[8]' : 'z-10'}`}
    >
      <div
        data-ui="gallery.videoReview.zoomTarget"
        role="group"
        tabIndex={0}
        aria-label={translate('gallery.videoReview.zoomStageTarget')}
        title={translate('gallery.videoReview.zoomPanHint')}
        className="pointer-events-auto absolute cursor-grab outline-none active:cursor-grabbing
          focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-canvas-selection)]"
        style={{ ...rectStyle(layout.windowRect), touchAction: 'none' }}
        {...gesture.handlers}
      />
    </div>
  );
}

function rectStyle(rect: ZoomPreviewLayout['videoRect']) {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

/** Picks retain authored identities even when cuts/speed split the displayed region into slices. */
export function reviewStagePickRegions(
  regions: readonly QuickEditZoomRegion[],
  segments: readonly ReviewTimeSegment[],
  time: number
): QuickEditZoomRegion[] {
  return regions.filter((region) =>
    projectReviewFocus([region], segments).some((part) => time >= part.start && time < part.end)
  );
}

export type ReviewStageFocusPicker = {
  regions: readonly QuickEditZoomRegion[];
  onSelect(id: string): void;
};

/** Picking precedes dragging: selection can seek/change camera without losing an active capture. */
export function ReviewStageFocusTargets(props: {
  picker: ReviewStageFocusPicker;
  selectedId?: string | undefined;
  video: QuickEditRect;
  clip?: { rect: QuickEditRect; radius: number } | undefined;
  output: { width: number; height: number };
}) {
  const { clip, output } = props;
  const insets = clip
    ? [
        clip.rect.y,
        output.width - clip.rect.x - clip.rect.width,
        output.height - clip.rect.y - clip.rect.height,
        clip.rect.x,
      ]
        .map((value) => `${value}px`)
        .join(' ')
    : null;
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[9]"
      style={clip && insets ? { clipPath: `inset(${insets} round ${clip.radius}px)` } : undefined}
    >
      {props.picker.regions
        .filter((region) => region.id !== props.selectedId)
        .toSorted(
          (a, b) => Number(!!(a.border || a.spotlight)) - Number(!!(b.border || b.spotlight))
        )
        .map((region) => {
          const area = region.border?.area ??
            (region.spotlight
              ? resolveQuickEditLensArea(region.spotlight, props.video)
              : undefined) ?? {
              x: 0,
              y: 0,
              width: 1,
              height: 1,
            };
          const label = translate(
            region.border
              ? 'gallery.videoReview.focusBorder'
              : region.spotlight?.effect === 'magnify'
                ? 'gallery.videoReview.focusLens'
                : region.spotlight
                  ? 'gallery.videoReview.focusSpotlight'
                  : 'gallery.videoReview.zoomRegionLabel'
          );
          return (
            <button
              key={region.id}
              type="button"
              data-ui="gallery.videoReview.focusPick"
              aria-label={label}
              title={label}
              className="pointer-events-auto absolute cursor-pointer border-0 bg-transparent p-0 outline-none
                hover:ring-1 hover:ring-inset hover:ring-[var(--sniptale-color-canvas-selection)]
                focus-visible:ring-1 focus-visible:ring-inset
                focus-visible:ring-[var(--sniptale-color-canvas-selection)]"
              style={{
                left: props.video.x + props.video.width * area.x,
                top: props.video.y + props.video.height * area.y,
                width: props.video.width * area.width,
                height: props.video.height * area.height,
              }}
              onClick={() => props.picker.onSelect(region.id)}
            />
          );
        })}
    </div>
  );
}
