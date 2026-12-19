import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import {
  projectQuickEditSourceStyles,
  resolveQuickEditSourceAppearanceAtTime,
  type QuickEditSourceAppearance,
} from '../../features/video/review/advanced/source-style';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';
import type {
  QuickEditCameraSceneInput,
  QuickEditSourceStyle,
} from '../../features/video/review/advanced/types';
import {
  drawReviewSceneBackground,
  drawReviewSceneFrame,
} from '../../workflows/video-review/scene-frame';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  cameraSplitPanels,
  type CameraPanel,
  type CameraSplitFraming,
  type CameraSplitSide,
} from '../../features/video/project/camera/split';
import { translate } from '../../platform/i18n';
import { PreviewLoadingOverlay } from './preview-loading-overlay';
import { ReviewButton } from './controls';
import { useZoomPreviewFrame, useZoomPreviewSource } from './use-zoom-preview-source';

interface ShiftPreviewProps {
  file: ReviewOriginal;
  time: number;
  resultTime: number;
  playing: boolean;
  sourceStyles?: readonly QuickEditSourceStyle[] | undefined;
  segments: readonly ReviewTimeSegment[];
  sourceLayout: QuickEditCameraSceneInput & QuickEditSourceAppearance;
  scene: { width: number; height: number };
  side: CameraSplitSide;
  framing: CameraSplitFraming;
  camera(time: number): ReactNode;
  onPan(axis: 'x' | 'y', value: number): void;
}

function panelStyle(panel: CameraPanel): CSSProperties {
  return {
    left: `${panel.x * 100}%`,
    top: `${panel.y * 100}%`,
    width: `${panel.width * 100}%`,
    height: `${panel.height * 100}%`,
  };
}

function scaledShiftBackground(
  background: QuickEditSourceAppearance['background'],
  sceneScale: number
): QuickEditSourceAppearance['background'] {
  return background.enabled
    ? {
        ...background,
        layout: {
          ...background.layout,
          cornerRadius: background.layout.cornerRadius * sceneScale,
          ...(background.layout.blur === undefined
            ? {}
            : { blur: background.layout.blur * sceneScale }),
        },
      }
    : background;
}

/** Both framing controls use the same pane geometry as the Gallery renderer. */
export function ReviewWebcamShiftPreview(props: ShiftPreviewProps) {
  const { sourceLayout, sourceStyles, segments } = props;
  const [paused, setPaused] = useState({ time: props.time, resultTime: props.resultTime });
  const backgroundCanvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!props.playing) setPaused({ time: props.time, resultTime: props.resultTime });
  }, [props.playing, props.time, props.resultTime]);
  const { time, resultTime } = props.playing ? paused : props;
  const layout = useMemo(() => {
    if (!sourceStyles?.length) return sourceLayout;
    const styles = projectQuickEditSourceStyles(sourceStyles, segments, sourceLayout);
    const appearance = resolveQuickEditSourceAppearanceAtTime(sourceLayout, styles, resultTime);
    return {
      ...sourceLayout,
      background: appearance.background,
      windowHeader: appearance.windowHeader,
    };
  }, [sourceLayout, sourceStyles, segments, resultTime]);
  const { width: sceneWidth, height: sceneHeight } = props.scene;
  useLayoutEffect(() => {
    const target = backgroundCanvas.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    const scale = Math.min(1, 640 / Math.max(sceneWidth, sceneHeight));
    const output = {
      width: Math.max(1, Math.round(sceneWidth * scale)),
      height: Math.max(1, Math.round(sceneHeight * scale)),
    };
    target.width = output.width;
    target.height = output.height;
    const sceneLayout = computeQuickEditSceneLayout({
      ...layout,
      output,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    });
    const sceneScale = output.width / sceneWidth;
    drawReviewSceneBackground(context, {
      canvas: output,
      layout: sceneLayout,
      background: scaledShiftBackground(layout.background, sceneScale),
      image: null,
      currentTime: resultTime,
    });
  }, [layout, resultTime, sceneHeight, sceneWidth]);
  const { camera, screen } = cameraSplitPanels(props.side, 'shift', props.framing);

  return (
    <div
      data-ui="gallery.videoReview.webcamShift"
      className="review-webcam-shift-preview"
      style={{
        aspectRatio: `${props.scene.width} / ${props.scene.height}`,
        maxWidth: `${Math.min(460, (200 * props.scene.width) / props.scene.height)}px`,
      }}
    >
      <canvas
        ref={backgroundCanvas}
        data-ui="gallery.videoReview.webcamShiftBackground"
        className="pointer-events-none absolute inset-0 size-full"
      />
      <ShiftSourcePane
        file={props.file}
        time={time}
        scene={props.scene}
        sourceLayout={layout}
        side={props.side}
        framing={props.framing}
        clip={screen.clip!}
        onPan={props.onPan}
      />
      <div
        className="absolute"
        data-ui="gallery.videoReview.webcamShiftCamera"
        style={panelStyle(camera)}
      >
        {props.camera(time)}
      </div>
    </div>
  );
}

type SourceGesture = {
  node: HTMLButtonElement;
  pointer: number;
  coordinate: number;
  origin: number;
  halfTravel: number;
  value: number;
};

function cancelSourceGesture(ref: { current: SourceGesture | null }) {
  const active = ref.current;
  ref.current = null;
  if (active?.node.hasPointerCapture(active.pointer))
    active.node.releasePointerCapture(active.pointer);
  return active;
}

function ShiftSourcePane({
  file,
  time,
  side,
  framing,
  scene,
  sourceLayout,
  clip,
  onPan,
}: Omit<ShiftPreviewProps, 'playing' | 'camera' | 'sourceStyles' | 'segments' | 'resultTime'> & {
  clip: CameraPanel;
}) {
  const load = useZoomPreviewSource(file);
  const { frame, status, retry } = useZoomPreviewFrame(load, time);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<SourceGesture | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const axis = side === 'left' || side === 'right' ? 'x' : 'y';
  const horizontal = axis === 'x';
  const pan = framing.screenPan[axis];
  const { screen } = cameraSplitPanels(side, 'shift', {
    ...framing,
    screenPan: { ...framing.screenPan, [axis]: draft ?? pan },
  });
  const sceneInPane = {
    x: (screen.x - clip.x) / clip.width,
    y: (screen.y - clip.y) / clip.height,
    width: screen.width / clip.width,
    height: screen.height / clip.height,
  };
  const cancel = () => {
    cancelSourceGesture(gesture);
    setDraft(null);
  };
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      cancelSourceGesture(gesture);
    };
  }, []);
  useEffect(() => {
    if (gesture.current) cancel();
  }, [side, framing.ratio]);
  const { width: sceneWidth, height: sceneHeight } = scene;
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context || !frame) return;
    const scale = Math.min(1, 640 / Math.max(sceneWidth, sceneHeight));
    const output = {
      width: Math.max(1, Math.round(sceneWidth * scale)),
      height: Math.max(1, Math.round(sceneHeight * scale)),
    };
    target.width = output.width;
    target.height = output.height;
    const layout = computeQuickEditSceneLayout({
      ...sourceLayout,
      output,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    });
    const sceneScale = output.width / sceneWidth;
    context.clearRect(0, 0, output.width, output.height);
    drawReviewSceneFrame(context, {
      canvas: output,
      layout,
      background: scaledShiftBackground(sourceLayout.background, sceneScale),
      sceneScale,
      planeOnly: true,
      image: null,
      sample: {
        draw(context, x, y, width, height) {
          context.drawImage(frame.image, x, y, width, height);
        },
      },
    });
  }, [frame, sceneWidth, sceneHeight, sourceLayout]);
  const clamp = (value: number) => Math.max(-1, Math.min(1, value));

  return (
    <div className="absolute overflow-hidden" style={panelStyle(clip)}>
      <button
        type="button"
        className="review-webcam-shift-source"
        style={{ background: 'transparent' }}
        data-ui="gallery.videoReview.webcamShiftScreen"
        aria-label={translate('gallery.videoReview.webcamShiftScreen')}
        disabled={!frame}
        data-axis={axis}
        data-dragging={draft !== null || undefined}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const node = event.currentTarget;
          const rect = node.getBoundingClientRect();
          const share = horizontal ? clip.width : clip.height;
          const halfTravel = ((horizontal ? rect.width : rect.height) * (1 / share - 1)) / 2;
          if (halfTravel < 1) return;
          event.preventDefault();
          node.focus({ preventScroll: true });
          gesture.current = {
            node,
            pointer: event.pointerId,
            coordinate: horizontal ? event.clientX : event.clientY,
            origin: pan,
            halfTravel,
            value: pan,
          };
          setDraft(pan);
          node.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const active = gesture.current;
          if (active?.pointer !== event.pointerId) return;
          const coordinate = horizontal ? event.clientX : event.clientY;
          active.value = clamp(
            active.origin + (coordinate - active.coordinate) / active.halfTravel
          );
          setDraft(active.value);
        }}
        onPointerUp={(event) => {
          if (gesture.current?.pointer !== event.pointerId) return;
          const accepted = cancelSourceGesture(gesture)!;
          setDraft(null);
          if (accepted.value !== accepted.origin) onPan(axis, accepted.value);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && gesture.current) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            return;
          }
          const positive = horizontal ? 'ArrowRight' : 'ArrowDown';
          const negative = horizontal ? 'ArrowLeft' : 'ArrowUp';
          if (event.key !== positive && event.key !== negative) return;
          event.preventDefault();
          event.stopPropagation();
          const value = clamp(pan + (event.key === positive ? 0.1 : -0.1));
          if (value !== pan) onPan(axis, value);
        }}
      >
        <canvas
          ref={canvas}
          className="pointer-events-none absolute"
          style={panelStyle(sceneInPane)}
          hidden={!frame}
        />
        <PreviewLoadingOverlay
          active={status === 'loading' || status === 'unavailable'}
          label={translate('videoEditor.sidebar.framingPreviewLoading')}
        />
      </button>
      {status === 'failed' ? (
        <div className="absolute inset-0 grid place-items-center">
          <ReviewButton label={translate('gallery.videoReview.retry')} onClick={retry} />
        </div>
      ) : null}
    </div>
  );
}
