import {
  screenSequence,
  webcamTrack,
  moveWebcamWindow,
} from '../../features/video/review/montage/webcam';
import { trackName } from './sequence-position';
import { cardSpatial } from '../../features/video/review/montage/carousel';
import {
  quickEditPlaneProjection,
  quickEditProjectionCss,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  cameraSilhouette,
  cameraWindowFrame,
  DEFAULT_CAMERA_APPEARANCE,
} from '../../features/video/project/camera/appearance';
import { computeCompositionLayout } from '../../features/video/review/advanced/scene';
import type {
  ReviewSequenceExecution,
  SequenceFrame,
} from '../../workflows/video-review/sequence-frames';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { prepareTrackClock } from '../../features/video/review/montage/clock';
import type { SequencePosition, SequenceTrack } from '../../features/video/review/montage/model';
import {
  compositionBounds,
  compositionItem,
  compositionOf,
  compositionTrack,
  updateCompositionPosition,
} from '../../features/video/review/montage/composition';
import { translate } from '../../platform/i18n';
import { ReviewFocusArea } from './focus-area';
import type { Controls } from './use-sequence-controls';
import type { WindowPreview } from './sequence-styles';
import { ReviewSequencePaint, useSequenceExecution } from './use-sequence';

type Plane = { host: HTMLDivElement; width: number; height: number; time?: number | undefined };
const WindowPlane = createContext<Plane | null>(null);
const SetPlane = createContext<Dispatch<SetStateAction<Plane | null>> | null>(null);

/** The mounted editor owns its own gesture surface, including fullscreen. */
export function SequenceWindowProvider({ children }: { children: ReactNode }) {
  const [plane, setPlane] = useState<Plane | null>(null);
  return (
    <SetPlane.Provider value={setPlane}>
      <WindowPlane.Provider value={plane}>{children}</WindowPlane.Provider>
    </SetPlane.Provider>
  );
}

export function SequenceWindowPlane({
  width,
  height,
  x = 0,
  y = 0,
  time,
}: Omit<Plane, 'host'> & { x?: number; y?: number }) {
  const set = useContext(SetPlane);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!set || !host || width <= 0 || height <= 0) return;
    set({ host, width, height, time });
    return () => set((value) => (value?.host === host ? null : value));
  }, [set, width, height, time]);
  return set ? (
    <div
      className="pointer-events-none absolute"
      style={{ left: x, top: y, width, height }}
      ref={ref}
      data-review-window-plane=""
    />
  ) : null;
}

export function useWindowPlane() {
  return useContext(WindowPlane);
}

export function SequenceWindowHandles({
  track,
  controls,
  value,
}: {
  track: SequenceTrack;
  controls: Controls;
  value: SequencePosition;
}) {
  const plane = useWindowPlane();
  const execution = useSequenceExecution();
  const paint = useContext(ReviewSequencePaint);
  const draft = useRef<WindowPreview | undefined>(undefined);
  const { time, sequence } = controls;
  const key = track.positions.findLast((point) => point.time <= time);
  const composition = compositionOf(sequence);
  const scene = composition.points.findLast((point) => point.time <= time) ?? composition.initial;
  const item = compositionItem(composition, scene, track.id);
  const original = sequence.tracks.find((entry) => entry.id === track.id);
  const webcam = original?.webcam?.enabled ? original.webcam : undefined;
  if (
    !original ||
    (!webcam && item.hidden) ||
    !plane ||
    !paint ||
    track.locked ||
    !track.visible ||
    controls.blocked ||
    value !== (key ?? track.position) ||
    value.layout.kind !== 'window' ||
    track.hidden.some((section) => section.start <= time && time < section.end) ||
    !(webcam || item.fragment
      ? execution?.projection.frameAt(time).layers.some((layer) => layer.trackId === track.id)
      : prepareTrackClock(track.clips).sample(time))
  )
    return null;
  // Pointer capture ends before the history command settles. Keep the handle on the
  // same draft as the displayed image, including a failed command's rollback.
  const rendered =
    execution &&
    (webcam
      ? webcamTrack(execution.sequence.tracks.find((entry) => entry.id === track.id) ?? original)
      : compositionTrack(compositionOf(screenSequence(execution.sequence)), original));
  const panel = webcam ? undefined : execution?.projection.frameAt(time).screen;
  const bounds = webcam
    ? { x: 0, y: 0, width: 1, height: 1 }
    : compositionBounds(
        { x: 0, y: 0, width: 1, height: 1 },
        plane,
        scene.edges ??
          scene.padding ??
          composition.initial.edges ??
          composition.initial.padding ??
          0,
        0
      );
  const video = {
    x: ((panel?.x ?? 0) + bounds.x * (panel?.width ?? 1)) * plane.width,
    y: ((panel?.y ?? 0) + bounds.y * (panel?.height ?? 1)) * plane.height,
    width: bounds.width * plane.width * (panel?.width ?? 1),
    height: bounds.height * plane.height * (panel?.height ?? 1),
  };
  const displayed = key
    ? rendered?.positions.find((item) => item.id === key.id)
    : rendered?.position;
  const preview = (placement: SequencePosition['placement']): WindowPreview => ({
    track: original,
    basis: sequence,
    placement,
    ...(key ? { keyId: key.id } : {}),
  });
  return createPortal(
    <ReviewFocusArea
      key={track.id + ':' + (key?.id ?? '')}
      area={displayed?.placement ?? value.placement}
      aspectRatio={
        (item.decoration ?? track.decoration)
          ? undefined
          : (value.placement.width * video.width) / (value.placement.height * video.height)
      }
      output={plane}
      video={video}
      label={translate('gallery.videoReview.sequenceLayoutWindow')}
      alwaysVisible
      onPreview={(placement) => {
        if (placement) {
          draft.current = preview(placement);
          paint(draft.current);
        } else {
          const previous = draft.current;
          draft.current = undefined;
          paint((current) => (current === previous ? undefined : current));
        }
      }}
      onChange={(placement) =>
        controls.apply(
          webcam
            ? {
                kind: 'webcam-layout',
                trackId: track.id,
                value: moveWebcamWindow(webcam, key?.id, placement),
              }
            : {
                kind: 'composition',
                value: updateCompositionPosition(sequence, track.id, {
                  ...(key ?? value),
                  placement,
                }),
              },
          undefined,
          preview(placement)
        )
      }
    />,
    plane.host
  );
}

function windowGeometry(
  canvas: ReviewSequenceExecution['canvas'],
  layer: SequenceFrame['layers'][number]
) {
  const box = layer.placement;
  const panel = cameraWindowFrame(
    {
      x: box.x * canvas.width,
      y: box.y * canvas.height,
      width: box.width * canvas.width,
      height: box.height * canvas.height,
    },
    layer.decoration?.appearance.shape ?? 'rounded'
  );
  const layout = computeCompositionLayout(
    {
      source: layer.source,
      canvas: panel,
      output: panel,
      background: layer.appearance.background,
      windowHeader: layer.appearance.windowHeader,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    { ...layer.crop, fit: layer.element?.fit ?? (layer.decoration ? 'cover' : 'contain') }
  );
  const outer = layout.windowRect;
  const clip = box.clip;
  const left = Math.max(panel.x + outer.x, (clip?.x ?? 0) * canvas.width);
  const top = Math.max(panel.y + outer.y, (clip?.y ?? 0) * canvas.height);
  const right = Math.min(
    panel.x + outer.x + outer.width,
    (clip ? clip.x + clip.width : 1) * canvas.width
  );
  const bottom = Math.min(
    panel.y + outer.y + outer.height,
    (clip ? clip.y + clip.height : 1) * canvas.height
  );
  return {
    rect: {
      x: left / canvas.width,
      y: top / canvas.height,
      width: Math.max(0, right - left) / canvas.width,
      height: Math.max(0, bottom - top) / canvas.height,
    },
    panel,
    video: layout.visibleVideoRect ?? layout.videoRect,
  };
}

export function useCompositionVideoSize(time: number, trackId: string) {
  const execution = useSequenceExecution();
  const layer = execution?.projection
    .frameAt(Math.max(0, time))
    .layers.find((item) => item.trackId === trackId);
  return execution && layer ? windowGeometry(execution.canvas, layer).video : undefined;
}

/** Target only the visible cell. A selected free window keeps its drag handles above the targets. */
export function CompositionTargets({ controls }: { controls: Controls }) {
  const plane = useWindowPlane();
  const execution = useSequenceExecution();
  if (!plane || !execution || controls.blocked || controls.sequence.tracks.length < 2) return null;
  const frame = execution.projection.frameAt(Math.max(0, plane.time ?? controls.time));
  return createPortal(
    <>
      {frame.layers.map((layer) => {
        const { rect, panel } = windowGeometry(execution.canvas, layer);
        const spatial = cardSpatial(layer.card);
        const local = {
          x: (panel.x / execution.canvas.width - rect.x) * plane.width,
          y: (panel.y / execution.canvas.height - rect.y) * plane.height,
          width: (panel.width * plane.width) / execution.canvas.width,
          height: (panel.height * plane.height) / execution.canvas.height,
        };
        if (!rect.width || !rect.height) return null;
        const index = controls.sequence.tracks.findIndex((entry) => entry.id === layer.trackId);
        if (index < 0 || !layer.opacity) return null;
        const selected = layer.trackId === controls.track?.id;
        const appearance = layer.decoration?.appearance ?? DEFAULT_CAMERA_APPEARANCE;
        const width = rect.width * execution.canvas.width;
        const height = rect.height * execution.canvas.height;
        const radius = (Math.min(width, height) * appearance.roundness) / 200;
        const contour =
          appearance.shape === 'rounded' ? undefined : cameraSilhouette(width, height, appearance);
        const clipPath = contour
          ? 'polygon(' +
            contour.map((p) => (p.x / width) * 100 + '% ' + (p.y / height) * 100 + '%').join(',') +
            ')'
          : undefined;
        return (
          <button
            key={layer.trackId}
            type="button"
            aria-label={trackName(controls, layer.trackId)}
            aria-pressed={selected}
            className={
              'group/cell pointer-events-auto absolute overflow-hidden border-0 ' +
              'bg-transparent p-0 text-[var(--sniptale-color-canvas-selection)]'
            }
            style={{
              clipPath,
              transformOrigin: '0 0',
              transform: spatial
                ? quickEditProjectionCss(quickEditPlaneProjection(local, local, spatial))
                : undefined,
              borderRadius: contour
                ? undefined
                : `${(radius / width) * 100}% / ${(radius / height) * 100}%`,
              left: rect.x * 100 + '%',
              top: rect.y * 100 + '%',
              width: rect.width * 100 + '%',
              height: rect.height * 100 + '%',
            }}
            onClick={() =>
              controls.select({
                trackId: layer.trackId,
                positionId: controls.focus.positionId ?? null,
              })
            }
          >
            <svg
              aria-hidden
              className={
                'pointer-events-none absolute inset-0 h-full w-full opacity-0 ' +
                'group-hover/cell:opacity-100 group-aria-pressed/cell:opacity-100 ' +
                'group-focus-visible/cell:opacity-100'
              }
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
              fill="none"
              stroke="currentColor"
              strokeWidth={selected ? 2.5 : 2}
            >
              {contour ? (
                <polygon
                  points={contour.map((p) => p.x + ',' + p.y).join(' ')}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <rect width={width} height={height} rx={radius} vectorEffect="non-scaling-stroke" />
              )}
            </svg>
          </button>
        );
      })}
    </>,
    plane.host
  );
}
