import { RotateCw } from 'lucide-react';
import { translate } from '../../../../platform/i18n';
import type React from 'react';
import { projectQuickEditPoint } from '../../../../features/video/composition/motion/spatial-geometry';
import type {
  VideoProject,
  VideoProjectClip,
} from '../../../../features/video/project/types/index';
import {
  getCompositionRectStageStyle,
  resolvePreviewEffectSourceProjection,
  getCompositionPointStageStyle,
  mapClientPointToCompositionPoint,
  previewClipCamera,
  shouldLockPreviewClipToViewport,
} from './geometry';
import { resolvePreviewClipTransform } from './clip-layout';
import {
  getPreviewTransformResizeCursor,
  getPreviewTransformHandlePoint,
  isPointInsidePreviewTransform,
  type PreviewTransformResizeHandle,
} from './transform/geometry';
import type { PreviewStageCanvasProps, PreviewStageInteractionMode } from '../types';

const PREVIEW_SELECTION_HANDLE_CLASS_NAME =
  'pointer-events-auto absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border';

const PREVIEW_SELECTION_HANDLE_SURFACE_CLASS_NAME =
  'border-[color:var(--sniptale-color-text-primary-strong)] bg-[var(--sniptale-color-accent-emphasis)]';

const PREVIEW_SELECTION_HANDLE_SHADOW_CLASS_NAME =
  'shadow-[0_0_0_3px_var(--sniptale-color-surface-panel)]';

function getSelectionHandleStyle(
  handle: PreviewTransformResizeHandle,
  rotation: number
): React.CSSProperties {
  return {
    cursor: getPreviewTransformResizeCursor(handle, rotation),
    left: handle.includes('e') ? '100%' : '0%',
    top: handle.includes('s') ? '100%' : '0%',
  };
}

export function handleStagePointerDown(
  event: React.PointerEvent<HTMLDivElement>,
  params: Pick<
    PreviewStageCanvasProps,
    'activeClips' | 'beginInteraction' | 'camera' | 'onSelectClip' | 'project' | 'stageRef'
  > & { currentTime?: number }
): void {
  if (event.button === 2) return;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    target !== event.currentTarget &&
    target.dataset['previewStageCanvas'] === undefined
  ) {
    return;
  }

  const stage = params.stageRef.current;
  if (!stage) {
    params.onSelectClip(null);
    return;
  }

  const clip = clipsAtPointer(
    params.activeClips,
    event,
    stage,
    params.project,
    params.camera,
    params.currentTime ?? 0
  ).next().value;
  if (!clip) {
    params.onSelectClip(null);
    return;
  }

  params.beginInteraction(event, clip, 'move');
}

export function* clipsAtPointer(
  activeClips: VideoProjectClip[],
  event: React.MouseEvent<HTMLDivElement>,
  stage: HTMLDivElement,
  project: VideoProject,
  camera: PreviewStageCanvasProps['camera'],
  currentTime: number
): Generator<VideoProjectClip, void> {
  for (const clip of [...activeClips].reverse()) {
    if (!isClipCanvasEditable(project, clip)) {
      continue;
    }
    const point = mapClientPointToCompositionPoint({
      camera,
      clip,
      currentTime,
      clientX: event.clientX,
      clientY: event.clientY,
      lockToViewport: shouldLockPreviewClipToViewport(clip, camera, project),
      project,
      stage,
    });
    if (!point) {
      continue;
    }
    const transform = resolvePreviewClipTransform(project, clip, currentTime);

    if (isPointInsidePreviewTransform({ point, transform })) {
      yield clip;
    }
  }
}

function isClipCanvasEditable(project: VideoProject, clip: VideoProjectClip): boolean {
  const track = project.tracks.find((candidate) => candidate.id === clip.trackId);
  return Boolean(track?.visible && !track.locked);
}

export function PreviewStageSelectionOverlay(
  params: Pick<
    PreviewStageCanvasProps,
    'beginInteraction' | 'camera' | 'project' | 'selectedClip' | 'selectedClipLocked' | 'stageRef'
  > & { currentTime?: number }
) {
  const stage = params.stageRef.current;
  const { project, selectedClip } = params;
  if (!selectedClip || !stage) return null;
  const camera = previewClipCamera(selectedClip, params.camera, project);
  const attached = selectedClip.type === 'EFFECT' && selectedClip.attachment?.kind === 'source';
  const projection = attached
    ? resolvePreviewEffectSourceProjection(project, selectedClip, camera, params.currentTime ?? 0)
    : null;
  if (attached && !projection) return null;
  const transform = resolvePreviewClipTransform(project, selectedClip, params.currentTime);
  const lockToViewport = shouldLockPreviewClipToViewport(selectedClip, camera, project);
  const projected = !!projection || (camera.spatial && !lockToViewport);
  const outline = getCompositionRectStageStyle(
    project,
    transform,
    camera,
    lockToViewport,
    stage,
    projection ?? undefined
  );
  const rotationAnchor = getPreviewTransformHandlePoint(
    { ...transform, width: 0, x: transform.x + transform.width / 2 },
    'ne'
  );
  const rotationPoint = projection
    ? projectQuickEditPoint(projection, rotationAnchor)
    : rotationAnchor;
  const rotationStyle =
    rotationPoint &&
    getCompositionPointStageStyle(project, rotationPoint, camera, lockToViewport, stage);
  const handles = params.selectedClipLocked
    ? null
    : (['nw', 'ne', 'sw', 'se'] as const satisfies PreviewStageInteractionMode[]).map((handle) => {
        let style = getSelectionHandleStyle(handle, transform.rotation);
        if (projected) {
          const corner = getPreviewTransformHandlePoint(transform, handle);
          const point = projection ? projectQuickEditPoint(projection, corner) : corner;
          if (!point || outline.display === 'none') return null;
          style = {
            ...getCompositionPointStageStyle(project, point, camera, lockToViewport, stage),
            cursor: style.cursor,
          };
        }
        return (
          <button
            key={handle}
            type="button"
            data-preview-selection-handle={handle}
            className={[
              PREVIEW_SELECTION_HANDLE_CLASS_NAME,
              PREVIEW_SELECTION_HANDLE_SURFACE_CLASS_NAME,
              PREVIEW_SELECTION_HANDLE_SHADOW_CLASS_NAME,
            ].join(' ')}
            style={style}
            onPointerDown={(event) => params.beginInteraction(event, selectedClip, handle)}
          />
        );
      });

  return (
    <>
      <div
        className={[
          'pointer-events-none absolute border-2',
          params.selectedClipLocked
            ? 'border-dotted border-[color:var(--sniptale-color-border-strong)]'
            : 'border-dashed border-[color:var(--sniptale-color-border-accent-strong)]',
        ].join(' ')}
        data-preview-selection-state={params.selectedClipLocked ? 'locked' : 'editable'}
        style={{
          ...outline,
          transform: outline.transform ?? `rotate(${transform.rotation}deg)`,
          transformOrigin: outline.transformOrigin ?? 'center center',
        }}
      >
        {projected ? null : handles}
      </div>
      {projected ? handles : null}
      {!params.selectedClipLocked && rotationStyle && outline.display !== 'none' ? (
        <button
          type="button"
          aria-label={translate('videoEditor.sidebar.rotationLabel')}
          data-preview-rotation-handle="true"
          className={[
            'pointer-events-auto absolute grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab',
            'place-items-center rounded-full border text-[var(--sniptale-color-text-primary-strong)]',
            PREVIEW_SELECTION_HANDLE_SURFACE_CLASS_NAME,
            PREVIEW_SELECTION_HANDLE_SHADOW_CLASS_NAME,
          ].join(' ')}
          style={{ ...rotationStyle, top: `clamp(15px, ${rotationStyle.top}, calc(100% - 15px))` }}
          onPointerDown={(event) => params.beginInteraction(event, selectedClip, 'rotate')}
        >
          <RotateCw size={14} aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}
