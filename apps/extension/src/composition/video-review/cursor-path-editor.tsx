import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { ChevronLeft, ChevronRight, MousePointer2, RotateCcw, Trash2 } from 'lucide-react';
import {
  CameraFollowMovementChoice,
  CameraFollowZoneChoice,
} from '../../ui/camera-follow-segment-controls';
import { Fragment, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  resolveCameraFollowPolicy,
  type CameraFollowSettings,
} from '../../features/video/project/camera/cursor-policy';
import {
  reviewCursorFocusTimelineKeys,
  adjacentCursorFocusKey,
} from '../../features/video/project/cursor-focus-path/timeline';
import { cursorFocusKeyControls } from '../../features/video/project/cursor-focus-path/evaluator';
import { translate, formatNumber } from '../../platform/i18n';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import {
  addReviewCursorFocusKey,
  deleteCursorFocusKey,
  updateCursorFocusKey,
  cursorFocusOverrideId,
  compareCursorFocusKeys,
} from '../../features/video/project/cursor-focus-path/authoring';
import { evaluateReviewCursorFocus } from '../../features/video/review/advanced/cursor-focus-path';
import { SegmentedRow, ToggleField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { ReviewInspectorSections } from './inspector-sections';
import {
  ReviewButton,
  ReviewDetails,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
} from './controls';

/** Source-time inspector; each canvas gesture commits only its final authored path. */
interface CursorPathEditorProps {
  path: CursorFocusPath;
  time: number;
  duration?: number;
  onSeek?(time: number): void;
  selectedKeyId?: string;
  recordedKey?:
    | import('../../features/video/project/cursor-focus-path/timeline').CursorFocusTimelineKey
    | undefined;
  onSelect?(id: string, time: number): void;
  disabled: boolean;
  onChange(path: CursorFocusPath | undefined): void;
}

function cursorEditorState(props: CursorPathEditorProps) {
  const keys = reviewCursorFocusTimelineKeys(props.path).filter(
    (key) => key.anchor === 'manual' || key.authored || key.id === props.selectedKeyId
  );
  if (props.recordedKey && !keys.some((key) => key.id === props.recordedKey!.id))
    keys.push(props.recordedKey);
  const select = (id: string, time: number) =>
    props.onSelect ? props.onSelect(id, time) : props.onSeek?.(time);
  const segment =
    props.path.segments.find((item) => item.keys.some((key) => key.id === props.selectedKeyId)) ??
    props.path.segments.find((item) => props.time >= item.start && props.time <= item.end);
  const selected =
    props.recordedKey ?? segment?.keys.find((key) => key.id === props.selectedKeyId) ?? undefined;
  const constrained = evaluateReviewCursorFocus(props.path, props.time)?.constrained;
  const controls =
    selected && segment
      ? cursorFocusKeyControls(segment, selected.id, props.path.smoothing)
      : { incoming: undefined, outgoing: undefined };
  const editable = selected !== undefined;
  const change = (patch: Parameters<typeof updateCursorFocusKey>[2]) => {
    if (!selected) return;
    const base =
      segment && !segment.keys.some((key) => key.id === selected.id)
        ? {
            ...props.path,
            segments: props.path.segments.map((item) =>
              item.id === segment.id
                ? { ...item, keys: [...item.keys, selected].sort(compareCursorFocusKeys) }
                : item
            ),
          }
        : props.path;
    const next = updateCursorFocusKey(base, selected.id, patch);
    props.onChange(next);
    if (patch.time !== undefined || patch.x !== undefined || patch.y !== undefined) {
      const key =
        next.segments
          .flatMap((item) => item.keys)
          .find((item) => item.id === cursorFocusOverrideId(selected.id)) ??
        next.segments.flatMap((item) => item.keys).find((item) => item.id === selected.id);
      if (key) select(key.id, key.time);
    }
  };
  const field = (
    label: string,
    value: number,
    onChange: (value: number) => void,
    disabled = false,
    bounds: { min?: number | undefined; max?: number | undefined } = {}
  ) => (
    <ReviewNumberRow
      label={label}
      value={value}
      onChange={onChange}
      disabled={disabled || props.disabled}
      min={bounds.min ?? 0}
      max={bounds.max ?? 1}
      step={0.01}
      precision={4}
      rangePresentation="field"
    />
  );
  return { keys, select, segment, selected, constrained, controls, editable, change, field };
}
type CursorEditorState = ReturnType<typeof cursorEditorState>;

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Projects normalized [0, 1] cursor coordinates into the 184x72 schematic SVG space. */
function projectCursorSchematicPoint(point: { x: number; y: number }): {
  x: number;
  y: number;
} {
  return {
    x: 12 + 160 * clampUnit(point.x),
    y: 8 + 56 * clampUnit(point.y),
  };
}

// Match readCoords across the full viewport while keeping marker radii in CSS pixels.
function schematicPosition(point: { x: number; y: number }) {
  const { x, y } = projectCursorSchematicPoint(point);
  return { x: `${(x / 184) * 100}%`, y: `${(y / 72) * 100}%` };
}

/** Shared interactive 2D point schematic for cursor focus and cursor motion inspectors. */
export function CursorPointSchematic({
  x,
  y,
  prev,
  next,
  disabled,
  dataUi,
  onCommit,
}: {
  x: number;
  y: number;
  prev?: { x: number; y: number } | undefined;
  next?: { x: number; y: number } | undefined;
  disabled: boolean;
  dataUi: string;
  onCommit(point: { x: number; y: number }): void;
}) {
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    current: { x: number; y: number };
  } | null>(null);
  useEffect(() => {
    setDraft(null);
    dragRef.current = null;
  }, [x, y, disabled]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dragRef.current) {
        event.preventDefault();
        event.stopPropagation();
        dragRef.current = null;
        setDraft(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  const readCoords = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const svgX = ((event.clientX - rect.left) / rect.width) * 184;
    const svgY = ((event.clientY - rect.top) / rect.height) * 72;
    return {
      x: Math.round(clampUnit((svgX - 12) / 160) * 1000) / 1000,
      y: Math.round(clampUnit((svgY - 8) / 56) * 1000) / 1000,
    };
  };
  const active = schematicPosition(draft ?? { x, y });
  const from = prev ? schematicPosition(prev) : null;
  const to = next ? schematicPosition(next) : null;
  return (
    <svg
      aria-hidden="true"
      data-ui={dataUi}
      className={[
        'block h-[66px] w-full rounded-[var(--sniptale-editor-radius,6px)]',
        'bg-[var(--sniptale-color-field)] text-[var(--sniptale-color-accent)]',
        disabled ? '' : 'cursor-grab active:cursor-grabbing',
      ]
        .filter(Boolean)
        .join(' ')}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        const point = readCoords(event);
        if (!point) return;
        dragRef.current = { startX: x, startY: y, current: point };
        setDraft(point);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragRef.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const point = readCoords(event);
        if (!point) return;
        dragRef.current.current = point;
        setDraft(point);
      }}
      onPointerUp={(event) => {
        const activeDrag = dragRef.current;
        if (!activeDrag) return;
        dragRef.current = null;
        setDraft(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        if (
          activeDrag.current.x !== activeDrag.startX ||
          activeDrag.current.y !== activeDrag.startY
        ) {
          onCommit(activeDrag.current);
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDraft(null);
      }}
    >
      <g stroke="currentColor" strokeWidth="2" strokeDasharray="4 3">
        {from ? <line x1={from.x} y1={from.y} x2={active.x} y2={active.y} /> : null}
        {to ? <line x1={active.x} y1={active.y} x2={to.x} y2={to.y} /> : null}
      </g>
      {from ? <circle cx={from.x} cy={from.y} r="3" fill="currentColor" opacity="0.6" /> : null}
      {to ? <circle cx={to.x} cy={to.y} r="3" fill="currentColor" opacity="0.6" /> : null}
      <circle
        cx={active.x}
        cy={active.y}
        r="5.5"
        fill="currentColor"
        stroke="var(--sniptale-color-surface-panel)"
        strokeWidth="2"
      />
    </svg>
  );
}

const SMOOTH_CURVE_MID_Y = (() => {
  // Exact y at x = 100 for M4 50 Q18 6 196 6: 164t^2 + 28t - 96 = 0 => 41t^2 + 7t - 24 = 0.
  const t = (-7 + Math.sqrt(3985)) / 82;
  return 6 + 44 * (1 - t) * (1 - t);
})();

/** Shared interpolation curve schematic for cursor focus and cursor motion inspectors. */
export function CursorCurveSchematic({ curve }: { curve: 'linear' | 'smooth' | 'hold' }) {
  const pathD =
    curve === 'linear' ? 'M4 50 L196 6' : curve === 'hold' ? 'M4 50 H196 V6' : 'M4 50 Q18 6 196 6';
  const dotY = curve === 'linear' ? 28 : curve === 'hold' ? 50 : SMOOTH_CURVE_MID_Y;
  return (
    <div
      aria-hidden="true"
      className={[
        'relative h-[52px] w-full rounded-[var(--sniptale-editor-radius,6px)]',
        'bg-[var(--sniptale-color-field)] text-[var(--sniptale-color-accent)]',
      ].join(' ')}
    >
      <svg viewBox="0 0 200 56" preserveAspectRatio="none" className="block h-full w-full">
        <path
          d="M4 50 L196 6"
          stroke="currentColor"
          opacity="0.28"
          strokeDasharray="3 3"
          strokeWidth="1.2"
          fill="none"
        />
        <path
          d={pathD}
          vectorEffect="non-scaling-stroke"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="none"
        />
      </svg>
      <span
        className={[
          'pointer-events-none absolute box-border -translate-x-1/2 -translate-y-1/2',
          'rounded-full border-solid bg-current',
        ].join(' ')}
        style={{
          left: '50%',
          top: `${(dotY / 56) * 100}%`,
          width: '10.8px',
          height: '10.8px',
          borderWidth: '1.8px',
          borderColor: 'var(--sniptale-color-surface-panel)',
        }}
      />
    </div>
  );
}

export function ReviewCursorPathEditor(props: CursorPathEditorProps) {
  const state = cursorEditorState(props);
  return (
    <fieldset
      disabled={props.disabled}
      className="m-0 min-w-0 border-0 p-0"
      data-ui="cursorFocusPath.inspector"
    >
      <ReviewInspectorSections
        sections={[
          {
            id: 'position',
            label: translate('videoEditor.sidebar.cursorFocusKey'),
            icon: MousePointer2,
            content: <CursorPositionFields state={state} props={props} />,
          },
        ]}
      />
    </fieldset>
  );
}

function CursorKeyActions({
  state,
  props,
}: {
  state: CursorEditorState;
  props: CursorPathEditorProps;
}) {
  const { keys, selected, segment, select } = state;
  const previous = adjacentCursorFocusKey(
    keys.filter((key) => key.anchor === 'manual' || key.authored),
    selected?.id,
    props.time,
    -1
  );
  const next = adjacentCursorFocusKey(
    keys.filter((key) => key.anchor === 'manual' || key.authored),
    selected?.id,
    props.time,
    1
  );
  return (
    <div className="grid grid-cols-4 gap-1">
      <ReviewButton
        className={`${reviewTextButtonClassName} !w-full justify-center`}
        label={translate('videoEditor.sidebar.cursorFocusPrevious')}
        disabled={!previous || props.disabled}
        onClick={() => previous && select(previous.id, previous.sourceTime)}
      >
        <ChevronLeft size={15} aria-hidden="true" />
      </ReviewButton>
      <ReviewButton
        className={`${reviewTextButtonClassName} !w-full justify-center`}
        label={translate('videoEditor.sidebar.cursorFocusAdd')}
        disabled={props.disabled || (!segment && props.duration === undefined)}
        onClick={() => {
          const id = crypto.randomUUID();
          const duration =
            props.duration ?? Math.max(props.time, ...props.path.segments.map((item) => item.end));
          props.onChange(addReviewCursorFocusKey(props.path, props.time, duration, id));
          select(id, props.time);
        }}
      >
        <InspectorAddIcon />
      </ReviewButton>
      <ReviewButton
        className={`${reviewDeleteButtonClassName} !w-full justify-center`}
        label={translate('common.actions.delete')}
        disabled={props.disabled || selected?.anchor !== 'manual'}
        onClick={() => selected && props.onChange(deleteCursorFocusKey(props.path, selected.id))}
      >
        <Trash2 size={15} aria-hidden="true" />
      </ReviewButton>
      <ReviewButton
        className={`${reviewTextButtonClassName} !w-full justify-center`}
        label={translate('videoEditor.sidebar.cursorFocusNext')}
        disabled={!next || props.disabled}
        onClick={() => next && select(next.id, next.sourceTime)}
      >
        <ChevronRight size={15} aria-hidden="true" />
      </ReviewButton>
    </div>
  );
}
function CursorPositionFields({
  state,
  props,
}: {
  state: CursorEditorState;
  props: CursorPathEditorProps;
}) {
  const { selected, keys, select, field, editable, change, constrained, controls } = state;
  const segmentKeys = props.recordedKey
    ? props.path.segments.find((segment) => segment.id === props.recordedKey?.segmentId)?.keys
    : state.segment?.keys;
  const prevKey = selected && segmentKeys?.findLast((key) => key.time < selected.time);
  const nextTime = selected && segmentKeys?.find((key) => key.time > selected.time)?.time;
  // At coincident times the last key is the effective endpoint on both sides.
  const nextKey =
    nextTime === undefined ? undefined : segmentKeys?.findLast((key) => key.time === nextTime);
  return (
    <div className="sniptale-parameter-stack">
      <ReviewDetails
        level="group"
        preferenceId="cursor-focus-position"
        label={translate('videoEditor.sidebar.cursorFocusKey')}
        initiallyOpen
      >
        {selected ? (
          <div className="sniptale-parameter-stack">
            <CursorPointSchematic
              x={selected.x}
              y={selected.y}
              prev={prevKey}
              next={nextKey}
              disabled={!editable || props.disabled}
              dataUi="cursorFocusPath.pointSchematic"
              onCommit={(point) => change(point)}
            />
            {field('X', selected.x, (x) => change({ x }), !editable)}
            {field('Y', selected.y, (y) => change({ y }), !editable)}
            <CursorCurveSchematic curve={selected.interpolation} />
            <SegmentedRow<'linear' | 'smooth' | 'hold'>
              columns={3}
              ariaLabel={translate('videoEditor.sidebar.cursorFocusCurve')}
              label={translate('videoEditor.sidebar.cursorFocusCurve')}
              value={selected.interpolation}
              options={(['linear', 'smooth', 'hold'] as const).map((value) => ({
                value,
                label: translate(
                  value === 'linear'
                    ? 'videoEditor.sidebar.cursorFocusLinear'
                    : value === 'smooth'
                      ? 'videoEditor.sidebar.cursorFocusSmooth'
                      : 'videoEditor.sidebar.cursorFocusHold'
                ),
              }))}
              onChange={(interpolation) => change({ interpolation })}
            />
            {constrained ? (
              <p role="status" className="review-inspector-notice">
                {translate('videoEditor.sidebar.cursorFocusConstrained')}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="review-inspector-notice">
            {translate('videoEditor.sidebar.cursorFocusUnavailable')}
          </p>
        )}
      </ReviewDetails>
      <ReviewDetails
        level="group"
        preferenceId="cursor-focus-keys"
        label={translate('gallery.videoReview.focusPoints')}
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <CursorKeyActions state={state} props={props} />
          {keys.length > 0 ? (
            <div
              className="flex max-h-[168px] flex-col gap-1 overflow-y-auto"
              role="group"
              aria-label={translate('videoEditor.sidebar.cursorFocusKey')}
            >
              {keys.map((key, index) => {
                const kind = translate(
                  key.anchor === 'manual' || key.authored
                    ? 'videoEditor.sidebar.cursorFocusManualKey'
                    : 'videoEditor.sidebar.cursorFocusRecordedKey'
                );
                const isSelected = selected?.id === key.id;
                return (
                  <button
                    key={key.id}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={props.disabled}
                    onClick={() => select(key.id, key.sourceTime)}
                    className={[
                      'flex min-h-8 w-full items-center justify-between gap-2',
                      'rounded-[var(--sniptale-radius-sm)] px-2 py-1 text-left text-xs',
                      'tabular-nums transition-colors',
                      ...(isSelected
                        ? [
                            'bg-[var(--sniptale-color-accent-soft,var(--sniptale-color-surface-hover))]',
                            'font-medium text-[var(--sniptale-color-accent)]',
                          ]
                        : [
                            'text-[var(--sniptale-color-text-primary)]',
                            'hover:bg-[var(--sniptale-color-surface-hover)]',
                          ]),
                    ].join(' ')}
                  >
                    <span className="truncate">
                      {index + 1} · {kind} ·{' '}
                      {formatNumber(key.sourceTime, { maximumFractionDigits: 3 })}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </ReviewDetails>
      {selected ? (
        <ReviewDetails
          level="group"
          preferenceId="cursor-focus-handles"
          label={translate('videoEditor.sidebar.cursorFocusHandles')}
        >
          {(['incoming', 'outgoing'] as const).map((handle) => (
            <div key={handle} className="sniptale-parameter-stack">
              {(['x', 'y'] as const).map((axis) => (
                <Fragment key={axis}>
                  {field(
                    [
                      translate(
                        handle === 'incoming'
                          ? 'videoEditor.sidebar.cursorFocusIncoming'
                          : 'videoEditor.sidebar.cursorFocusOutgoing'
                      ),
                      axis.toUpperCase(),
                    ].join(' '),
                    controls[handle]?.[axis] ?? selected[axis],
                    (value) =>
                      change({
                        [handle]: {
                          ...(controls[handle] ?? { x: selected.x, y: selected.y }),
                          [axis]: value,
                        },
                      }),
                    false,
                    { min: -4, max: 5 }
                  )}
                </Fragment>
              ))}
            </div>
          ))}
        </ReviewDetails>
      ) : null}
    </div>
  );
}

/** Scene owns policy for the entire path; selected-point geometry is contextual. */
export function ReviewCursorPathSettings(props: {
  cameraFollowDefaults?: CameraFollowSettings | undefined;
  onPolicyChange?(settings: CameraFollowSettings | undefined): void;
  path: CursorFocusPath;
  disabled: boolean;
  onChange(path: CursorFocusPath | undefined): void;
}) {
  return (
    <fieldset
      disabled={props.disabled}
      className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
      data-ui="cursorFocusPath.settings"
    >
      <SegmentedRow
        label={translate('videoEditor.sidebar.cursorFocusMode')}
        columns={2}
        ariaLabel={translate('videoEditor.sidebar.cursorFocusMode')}
        value={props.path.mode}
        options={[
          { value: 'fixed', label: translate('videoEditor.sidebar.cursorFocusFixed') },
          {
            value: 'follow',
            label: translate('videoEditor.sidebar.cursorFocusFollow'),
          },
        ]}
        onChange={(mode) => props.onChange({ ...props.path, mode })}
      />
      <ReviewCameraFollowSettings
        global
        settings={
          resolveCameraFollowPolicy({
            legacySensitivity: props.path.sensitivity,
            ...(props.cameraFollowDefaults ? { defaults: props.cameraFollowDefaults } : {}),
          }).settings
        }
        inherited={!props.cameraFollowDefaults}
        disabled={props.disabled || !props.onPolicyChange}
        legacySensitivity={props.path.sensitivity}
        onChange={(settings) => props.onPolicyChange?.(settings)}
        onReset={() => props.onPolicyChange?.(undefined)}
      >
        <ReviewNumberRow
          label={translate('videoEditor.sidebar.cursorFocusSmoothing')}
          rangePresentation="field"
          unit=""
          value={props.path.smoothing}
          min={0}
          max={1}
          step={0.01}
          precision={2}
          disabled={props.disabled}
          onChange={(smoothing) => props.onChange({ ...props.path, smoothing })}
        />
      </ReviewCameraFollowSettings>

      <ReviewButton
        leadingIcon={RotateCcw}
        label={translate('videoEditor.sidebar.cursorFocusReset')}
        className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
        disabled={props.disabled}
        onClick={() => props.onChange(undefined)}
      />
    </fieldset>
  );
}

/** Policy controls reuse the review inspector's numeric, select, switch, and disclosure owners. */
export function ReviewCameraFollowSettings(props: {
  global?: boolean;
  children?: ReactNode;
  settings: CameraFollowSettings;
  inherited: boolean;
  disabled?: boolean;
  legacySensitivity: number;
  onChange(settings: CameraFollowSettings): void;
  onReset?(): void;
}) {
  const settings = props.settings;
  const label = (key: Parameters<typeof translate>[0]) => translate(key);
  const update = (patch: Partial<CameraFollowSettings>) =>
    props.onChange({ ...settings, ...patch });
  const number = (
    name:
      | 'zoneSize'
      | 'transitionDuration'
      | 'marginFraction'
      | 'minimumHoldDuration'
      | 'minimumScale',
    key: Parameters<typeof translate>[0],
    min: number,
    max: number,
    factor = 1,
    unit: '' | '%' | 's' = ''
  ) => (
    <ReviewNumberRow
      key={name}
      label={label(key)}
      value={settings[name] * factor}
      min={min}
      max={max}
      step={factor === 100 ? 1 : 0.05}
      precision={factor === 100 ? 0 : 2}
      rangePresentation="field"
      unit={unit}
      disabled={props.disabled ?? false}
      onChange={(value) => update({ [name]: value / factor })}
    />
  );
  const toggle = (
    name: 'preservePointer' | 'allowExpansion',
    key: Parameters<typeof translate>[0]
  ) => (
    <ToggleField
      key={name}
      presentation="segments"
      label={label(key)}
      value={settings[name]}
      disabled={props.disabled}
      onChange={(value) => update({ [name]: value })}
    />
  );
  return (
    <fieldset
      className="sniptale-parameter-stack m-0 border-0 p-0"
      data-ui={props.global ? 'cameraFollow.settings' : undefined}
    >
      <CameraFollowZoneChoice
        settings={settings}
        disabled={props.disabled}
        onChange={props.onChange}
        showLabel
      />
      <CameraFollowMovementChoice
        settings={settings}
        disabled={props.disabled}
        onChange={props.onChange}
        showLabel
      />
      <ReviewDetails
        level="group"
        label={label('videoEditor.sidebar.framingFineTune')}
        preferenceId="camera-follow-advanced"
      >
        {props.children}
        <ReviewNumberRow
          label={label('videoEditor.sidebar.cameraZoneSize')}
          value={settings.zoneSize * 100}
          unit="%"
          min={10}
          max={100}
          step={1}
          rangePresentation="field"
          disabled={props.disabled ?? false}
          onChange={(value) => update({ zoneSize: value / 100 })}
        />
        {toggle('preservePointer', 'videoEditor.sidebar.cameraPreservePointer')}
        {toggle('allowExpansion', 'videoEditor.sidebar.cameraAllowExpansion')}

        {number(
          'transitionDuration',
          'videoEditor.sidebar.cameraTransitionDuration',
          0.05,
          5,
          1,
          's'
        )}
        {number('marginFraction', 'videoEditor.sidebar.cameraMargin', 0, 30, 100, '%')}
        {number('minimumHoldDuration', 'videoEditor.sidebar.cameraMinimumHold', 0, 5, 1, 's')}
        {settings.allowExpansion
          ? number('minimumScale', 'videoEditor.sidebar.cameraMinimumScale', 1, 4)
          : null}
      </ReviewDetails>
      {props.global && props.onReset && !props.inherited && (
        <ReviewButton
          leadingIcon={RotateCcw}
          label={label('videoEditor.sidebar.cameraResetDefaults')}
          className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
          disabled={props.inherited || props.disabled}
          onClick={props.onReset}
        />
      )}
    </fieldset>
  );
}
