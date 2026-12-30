import { CANVAS_ROTATE_DOT_PATH } from '../../ui/drawing-tools/selection-chrome';
import { createContext, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Focus, Move, RotateCcw, RotateCw, Scan } from 'lucide-react';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import {
  resolveReviewSpatialFocusGeometry,
  type ReviewSpatialControlGeometryInput,
  type ReviewSpatialControlPoint,
} from './spatial-control-geometry';
import { useSpatialGesture, type SpatialTool, type SpatialAxis } from './spatial-gesture';
import { ReviewButton, reviewIconButtonClassName, reviewTextButtonClassName } from './controls';
import './spatial-controls.css';

const toolLabels = {
  position: 'gallery.videoReview.spatialToolPosition',
  tilt: 'gallery.videoReview.spatialToolTilt',
  rotation: 'gallery.videoReview.spatialToolRotation',
  focus: 'gallery.videoReview.spatialToolFocus',
} as const;
const toolIcons = { position: Move, tilt: Scan, rotation: RotateCw, focus: Focus };

/** The inspector owns navigation; its preview and numeric fields share this disposable choice. */
export const ReviewSpatialToolContext = createContext<{
  tool: SpatialTool;
  onTool(tool: SpatialTool): void;
  resetTarget: HTMLElement | null;
  contextualToolbar?: boolean | undefined;
  focusTarget?: HTMLDivElement | null;
  setFocusTarget?(node: HTMLDivElement | null): void;
} | null>(null);

function SpatialAxisSwitch({
  axis,
  disabled,
  onAxis,
}: {
  axis: SpatialAxis;
  disabled: boolean;
  onAxis(axis: SpatialAxis): void;
}) {
  return (
    <SegmentedRow<SpatialAxis>
      ariaLabel={translate('gallery.videoReview.spatialAxis')}
      value={axis}
      options={[
        {
          value: 'both',
          label: translate('gallery.videoReview.spatialAxisBoth'),
          disabled,
        },
        { value: 'x', label: 'X', disabled },
        { value: 'y', label: 'Y', disabled },
      ]}
      onChange={onAxis}
    />
  );
}

/** Navigation stays outside the canvas capture scope and never mutates the selected target. */
export function ReviewSpatialToolbar(props: {
  effect?: '3d' | undefined;
  tool: SpatialTool;
  axis: SpatialAxis;
  disabled: boolean;
  contextual?: boolean | undefined;
  separateFocus?: boolean;
  onTool(tool: SpatialTool): void;
  onAxis(axis: SpatialAxis): void;
  onReset(): void;
  /** Undefined retains standalone placement; null waits for the inspector destination. */
  resetTarget?: HTMLElement | null | undefined;
  children?: ReactNode;
}) {
  const resetLabel = translate(
    props.tool === 'position'
      ? 'gallery.videoReview.spatialResetPosition'
      : props.tool === 'tilt'
        ? 'gallery.videoReview.spatialResetTilt'
        : props.tool === 'rotation'
          ? 'gallery.videoReview.spatialResetRotation'
          : 'gallery.videoReview.spatialResetFocus'
  );
  const compact = props.contextual && props.effect === '3d';
  const tools =
    props.effect === '3d' ? (
      <div
        className="review-spatial-tools"
        role="group"
        aria-label={translate('gallery.videoReview.spatialTools')}
      >
        {(['tilt', 'rotation', 'focus'] as const).map((tool) => {
          if (tool === 'focus' && props.separateFocus) return null;
          const Icon = toolIcons[tool];
          const active = props.tool === tool;
          const label = translate(toolLabels[tool]);
          return (
            <ReviewButton
              key={tool}
              label={label}
              aria-pressed={active}
              title={compact || !active ? label : undefined}
              disabled={props.disabled}
              className={
                compact
                  ? reviewIconButtonClassName
                  : `${reviewTextButtonClassName} review-spatial-tool ${
                      active ? 'review-spatial-tool-active' : '!gap-0 !px-0'
                    }`
              }
              onClick={() => props.onTool(tool)}
            >
              <Icon size={16} aria-hidden />
              {!compact && (
                <span aria-hidden="true" className="review-spatial-tool-label">
                  {label}
                </span>
              )}
            </ReviewButton>
          );
        })}
      </div>
    ) : null;
  const axis =
    props.tool === 'tilt' ? (
      <SpatialAxisSwitch axis={props.axis} disabled={props.disabled} onAxis={props.onAxis} />
    ) : null;
  if (compact) {
    return (
      <div
        className="review-spatial-toolbar"
        data-ui="gallery.videoReview.spatialTools"
        data-contextual="true"
      >
        <div className="review-spatial-context-bar" data-ui="gallery.videoReview.spatialContext">
          {tools}
          <div className="review-spatial-context-actions">
            {axis && <div className="review-spatial-axis-wrap">{axis}</div>}
            <ReviewButton
              type="button"
              className={reviewIconButtonClassName}
              label={resetLabel}
              title={resetLabel}
              disabled={props.disabled}
              onClick={props.onReset}
            >
              <RotateCcw size={16} aria-hidden />
            </ReviewButton>
          </div>
        </div>
      </div>
    );
  }
  const reset = (
    <div className="review-spatial-reset">
      <ReviewButton
        type="button"
        leadingIcon={RotateCcw}
        className={reviewTextButtonClassName + ' min-w-0'}
        label={resetLabel}
        disabled={props.disabled}
        onClick={props.onReset}
      />
    </div>
  );
  return (
    <div className="review-spatial-toolbar" data-ui="gallery.videoReview.spatialTools">
      {tools}
      <div className="review-spatial-context">{axis ?? props.children}</div>
      {props.resetTarget === undefined
        ? reset
        : props.resetTarget
          ? createPortal(reset, props.resetTarget)
          : null}
    </div>
  );
}

type SpatialControlsProps = {
  region: QuickEditZoomRegion;
  renderedRegion: QuickEditZoomRegion;
  revision: string;
  tool: SpatialTool;
  axis: SpatialAxis;
  geometry: ReviewSpatialControlGeometryInput | null;
  output: { width: number; height: number };
  bounds: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  onPreview(patch: QuickEditZoomRegionPatch | null): void;
  onCommit(revision: string, patch: QuickEditZoomRegionPatch): void;
  onInteract(): void;
};
type FocusGeometry = ReturnType<typeof resolveReviewSpatialFocusGeometry>;
type Gesture = ReturnType<typeof useSpatialGesture>;
type Output = SpatialControlsProps['output'];

function pointPosition(point: ReviewSpatialControlPoint, output: Output) {
  return {
    left: `${(point.x / output.width) * 100}%`,
    top: `${(point.y / output.height) * 100}%`,
  };
}

function visiblePoint(point: ReviewSpatialControlPoint, output: Output) {
  return point.x >= 0 && point.x <= output.width && point.y >= 0 && point.y <= output.height;
}

/** Owns CSS measurement so the complete roll hit target stays inside the preview. */
function useRollRadius(bounds: SpatialControlsProps['bounds'], output: Output) {
  const { width, height } = output;
  const [cssWidth, setCssWidth] = useState(width);
  useLayoutEffect(() => {
    const node = bounds.current;
    if (!node) return;
    const measure = () => {
      const measured = node.getBoundingClientRect().width;
      if (measured > 0) setCssWidth(measured);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [bounds]);
  return Math.max(
    0,
    Math.min(Math.min(width, height) * 0.36, Math.min(width, height) / 2 - (16 * width) / cssWidth)
  );
}

function SpatialGuides({
  output,
  tool,
  radius,
  focus,
}: {
  output: Output;
  tool: SpatialTool;
  radius: number;
  focus: FocusGeometry;
}) {
  const paths = (contours: ReviewSpatialControlPoint[][]) =>
    contours.map((points, index) => (
      <polyline key={index} points={points.map((p) => `${p.x},${p.y}`).join(' ')} />
    ));
  return (
    <svg
      viewBox={`0 0 ${output.width} ${output.height}`}
      aria-hidden
      className="review-spatial-guides"
    >
      {tool === 'rotation' ? (
        <circle cx={output.width / 2} cy={output.height / 2} r={radius} />
      ) : null}
      {focus ? (
        <>
          <g>{paths(focus.sharp)}</g>
          <g className="review-spatial-soft-guide">{paths(focus.soft)}</g>
        </>
      ) : null}
    </svg>
  );
}

function SpatialRotationHandles({
  tool,
  output,
  radius,
  roll,
  bind,
}: {
  tool: SpatialTool;
  output: Output;
  radius: number;
  roll: number;
  bind: Gesture['bind'];
}) {
  if (tool === 'tilt')
    return (
      <button
        type="button"
        {...bind('tilt')}
        data-spatial-handle="tilt"
        className="review-spatial-tilt"
        aria-label={translate('gallery.videoReview.spatialDragTilt')}
        title={translate('gallery.videoReview.spatialDragTilt')}
      >
        <Scan size={20} aria-hidden />
      </button>
    );
  if (tool !== 'rotation') return null;
  const angle = ((roll - 90) * Math.PI) / 180;
  const point = {
    x: output.width / 2 + radius * Math.cos(angle),
    y: output.height / 2 + radius * Math.sin(angle),
  };
  return (
    <button
      type="button"
      {...bind('rotation')}
      data-spatial-handle="rotation"
      className="review-spatial-handle"
      style={pointPosition(point, output)}
      aria-label={translate('gallery.videoReview.spatialDragRotation')}
      title={translate('gallery.videoReview.spatialDragRotation')}
    >
      <svg
        width={24}
        height={24}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d={CANVAS_ROTATE_DOT_PATH} />
      </svg>
    </button>
  );
}

function SpatialFocusHandles({
  focus,
  output,
  bind,
}: {
  focus: FocusGeometry;
  output: Output;
  bind: Gesture['bind'];
}) {
  if (!focus) return null;
  return (
    <>
      {visiblePoint(focus.center, output) ? (
        <button
          type="button"
          {...bind('center')}
          data-spatial-handle="center"
          className="review-spatial-handle"
          style={pointPosition(focus.center, output)}
          aria-label={translate('gallery.videoReview.spatialFocusCenter')}
          title={translate('gallery.videoReview.spatialFocusCenter')}
        >
          <Focus size={14} aria-hidden />
        </button>
      ) : null}
      {focus.handles
        .filter((handle) => visiblePoint(handle.point, output))
        .map((handle) => {
          const label = translate(
            handle.kind === 'width'
              ? 'gallery.videoReview.depthWidth'
              : 'gallery.videoReview.depthSoftness'
          );
          return (
            <button
              key={`${handle.kind}-${handle.side}`}
              type="button"
              {...bind(handle.kind, handle.side)}
              data-spatial-handle={handle.kind}
              className="review-spatial-handle review-spatial-boundary-handle"
              style={pointPosition(handle.point, output)}
              aria-label={label}
              title={label}
            >
              <span />
            </button>
          );
        })}
    </>
  );
}

function SpatialControlStatus({
  flat,
  active,
  tool,
  region,
}: {
  flat: boolean;
  active: Gesture['active'];
  tool: SpatialTool;
  region: QuickEditZoomRegion;
}) {
  const locale = useAppLocale();
  const angleLabel = (value: number) =>
    formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale);
  if (flat)
    return (
      <span className="review-spatial-status">
        {translate('gallery.videoReview.spatialFlatDepth')}
      </span>
    );
  if (!active || tool === 'focus') return null;
  const perspective = region.perspective;
  const label =
    tool === 'rotation'
      ? `${angleLabel(perspective?.rotateZ ?? 0)}°`
      : `X ${angleLabel(perspective?.rotateX ?? 0)}° · Y ${angleLabel(perspective?.rotateY ?? 0)}°`;
  return <span className="review-spatial-status">{label}</span>;
}

/** UI contours share the renderer's plane; the gesture hook retains sole transaction authority. */
export function ReviewSpatialControls(props: SpatialControlsProps) {
  const gesture = useSpatialGesture(props);
  const radius = useRollRadius(props.bounds, props.output);
  const focus =
    props.tool === 'focus' && props.geometry
      ? resolveReviewSpatialFocusGeometry(props.geometry)
      : null;
  return (
    <div
      className="review-spatial-controls"
      data-tool={props.tool}
      data-active={gesture.active ?? undefined}
      data-ui="gallery.videoReview.spatialControls"
    >
      <SpatialGuides output={props.output} tool={props.tool} radius={radius} focus={focus} />
      <SpatialRotationHandles
        tool={props.tool}
        output={props.output}
        radius={radius}
        roll={props.renderedRegion.perspective?.rotateZ ?? 0}
        bind={gesture.bind}
      />
      <SpatialFocusHandles focus={focus} output={props.output} bind={gesture.bind} />
      <SpatialControlStatus
        flat={focus?.flat ?? false}
        active={gesture.active}
        tool={props.tool}
        region={props.renderedRegion}
      />
    </div>
  );
}
