import { InspectorGroupReset } from '../../ui/compact-inspector-controls/disclosure';
import { Gauge, RotateCcw, type LucideIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { SpeedSpacing } from '../../features/video/review/montage/speed-layout';
import { MIN_SEQUENCE_RATE, MAX_SEQUENCE_RATE } from '../../features/video/review/speed';
import {
  SpeedRamp,
  movingTimeAt,
  sourceAtMovingTime,
  type StoredSpeedRamp,
} from '../../features/video/review/speed-ramp';
import { formatNumber, getCurrentLocale, translate } from '../../platform/i18n';
import { SegmentedRow, NumericRow } from '../../ui/compact-inspector-controls';
import { InspectorCurve, InspectorCurveSlider } from '../../ui/compact-inspector-controls/layout';
import { ReviewButton, ReviewDetails, reviewTextButtonClassName } from './controls';
import { ReviewSpeedOptions } from './edit-actions';
import './speed-ramp.css';

type Edge = 'inSeconds' | 'outSeconds';
type Hold = { at: number; duration: number };
type Lane = { source: boolean; extent: number };
type Slot = { id: string; node: HTMLDivElement };
type Range = { sourceStart: number; sourceEnd: number };
const edges = ['inSeconds', 'outSeconds'] as const;
const Target = createContext<Slot | null>(null);
const Register = createContext<React.Dispatch<React.SetStateAction<Slot | null>> | null>(null);

/** Only the selected lane receives the inspector's gesture controls. */
export function SpeedRampProvider({ children }: { children: ReactNode }) {
  const [target, set] = useState<Slot | null>(null);
  return (
    <Register.Provider value={set}>
      <Target.Provider value={target}>{children}</Target.Provider>
    </Register.Provider>
  );
}

export function SpeedRampSlot({ id }: { id: string }) {
  const set = useContext(Register);
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) set?.({ id, node });
      else set?.((current) => (current?.id === id ? null : current));
    },
    [set, id]
  );
  return set ? <div ref={ref} className="review-ramp-slot" /> : null;
}

function sourceLength(motion: SpeedRamp) {
  return motion.profile.sourceEnd - motion.profile.sourceStart;
}

export function speedMotion(range: Range, rate: number, stored?: StoredSpeedRamp) {
  if (stored) {
    const parent = SpeedRamp.restore(stored, rate, range.sourceStart, range.sourceEnd);
    if (
      !stored.coverage &&
      stored.sourceStart === range.sourceStart &&
      stored.sourceEnd === range.sourceEnd
    )
      return parent;
    // A later retiming of a split piece owns only that piece, never its siblings.
    const duration = stored.windowEnd - stored.windowStart;
    const average = Math.max(
      MIN_SEQUENCE_RATE,
      Math.min(MAX_SEQUENCE_RATE, (range.sourceEnd - range.sourceStart) / duration)
    );
    return SpeedRamp.create(
      { ...range, curve: stored.curve, inSeconds: 0, outSeconds: 0 },
      { mode: 'speed', rate: average }
    ).lock(stored.mode);
  }
  return SpeedRamp.create(
    { ...range, curve: 'smooth', inSeconds: 0, outSeconds: 0 },
    { mode: 'speed', rate }
  ).lock('duration');
}

function hasRamp(motion: SpeedRamp) {
  const { inSeconds, outSeconds } = motion.requested;
  return motion.profile.rate !== 1 && (inSeconds > 0 || outSeconds > 0);
}

/** Keep disabled edges as ordinary constant motion whenever the caller supports that rate. */
export function storedMotion(motion: SpeedRamp) {
  return hasRamp(motion) ? motion.store() : undefined;
}

const concise = (value: number) => String(Number(value.toFixed(4)));
const seconds = (value: number) => concise(value) + ' ' + translate('common.units.seconds');

function edgeLabel(edge: Edge) {
  return translate(
    edge === 'inSeconds' ? 'gallery.videoReview.rampIn' : 'gallery.videoReview.rampOut'
  );
}

function edgeTime(motion: SpeedRamp, edge: Edge) {
  return edge === 'inSeconds'
    ? motion.profile.inSeconds
    : motion.profile.seconds - motion.profile.outSeconds;
}

function axis(motion: SpeedRamp, time: number, source: boolean, holds: readonly Hold[]) {
  const p = motion.profile;
  const window = motion.window(p.sourceStart, p.sourceEnd);
  if (source) return sourceAtMovingTime(window, time - window.offset) - p.sourceStart;
  let result = time;
  for (const hold of holds) {
    if (
      hold.at >= p.sourceStart &&
      hold.at <= p.sourceEnd &&
      window.offset + movingTimeAt(window, hold.at) <= time
    )
      result += hold.duration;
  }
  return result;
}

function edgeMaximum(motion: SpeedRamp, edge: Edge) {
  return motion.drag(edge, Number.MAX_SAFE_INTEGER).profile[edge];
}

// The lane keeps its original scale. The inspector fits each candidate, including its holds.
function atPosition(
  origin: SpeedRamp,
  edge: Edge,
  position: number,
  holds: readonly Hold[],
  lane?: Lane
) {
  let lo = 0,
    hi = edgeMaximum(origin, edge);
  const project = (motion: SpeedRamp) => {
    const offset = axis(motion, edgeTime(motion, edge), lane?.source ?? false, holds);
    return lane ? offset : offset / axis(motion, motion.profile.seconds, false, holds);
  };
  const nearer = (a: number, b: number) => (edge === 'inSeconds' ? a < b : a > b);
  if (!nearer(project(origin.drag(edge, 0)), position)) return origin.drag(edge, 0);
  if (!nearer(position, project(origin.drag(edge, hi)))) return origin.drag(edge, hi);
  while (hi - lo > 0.0001) {
    const mid = lo + (hi - lo) / 2;
    if (nearer(project(origin.drag(edge, mid)), position)) lo = mid;
    else hi = mid;
  }
  return origin.drag(edge, Math.round((hi + lo) * 500) / 1000);
}

type Controls = {
  motion: SpeedRamp;
  disabled: boolean;
  onPreview(motion: SpeedRamp | null): void;
  onChange(motion: SpeedRamp): void;
  holds: readonly Hold[];
};

function graphY(rate: number, centre: number) {
  return 16 - ((rate - 1) * 12) / Math.max(0.25, Math.abs(centre - 1));
}

function ProfileGraph({
  motion,
  holds,
  source = false,
  slice,
}: Pick<Controls, 'motion' | 'holds'> & { source?: boolean; slice?: StoredSpeedRamp }) {
  const p = motion.profile;
  const start = slice?.windowStart ?? 0;
  const end = slice?.windowEnd ?? p.seconds;
  const origin = axis(motion, start, source, []);
  const total = axis(motion, end, source, holds) - origin;
  const points = [
    ...new Set([
      start,
      p.inSeconds,
      p.seconds - p.outSeconds,
      end,
      ...Array.from({ length: 63 }, (_, i) => start + ((end - start) * (i + 1)) / 64),
    ]),
  ]
    .filter((t) => t >= start && t <= end)
    .sort((a, b) => a - b);
  return (
    <svg viewBox="0 0 200 32" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M0 16 H200"
        stroke="currentColor"
        strokeDasharray="3 3"
        opacity=".55"
        vectorEffect="non-scaling-stroke"
      />
      {holds.map((hold, i) => {
        if (source || hold.at < p.sourceStart || hold.at > p.sourceEnd) return null;
        const end = axis(motion, motion.window(hold.at, hold.at).offset, false, holds);
        return (
          <rect
            key={i}
            x={(200 * (end - origin - hold.duration)) / total}
            width={(200 * hold.duration) / total}
            height="32"
            fill="currentColor"
            opacity=".2"
          />
        );
      })}
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        points={points
          .map(
            (t) =>
              (200 * (axis(motion, t, source, holds) - origin)) / total +
              ',' +
              graphY(motion.rateAt(t), p.rate)
          )
          .join(' ')}
      />
    </svg>
  );
}

type Gesture = {
  id: number;
  origin: SpeedRamp;
  edge: Edge;
  scale: number;
  dx: number;
  next?: SpeedRamp;
};

function useHandleGesture(disabled: boolean, onPreview: Controls['onPreview']) {
  const gesture = useRef<Gesture | null>(null);
  const cancel = useCallback(() => {
    if (!gesture.current) return;
    gesture.current = null;
    onPreview(null);
  }, [onPreview]);
  const cancelCurrent = useEffectEvent(cancel);
  useEffect(() => {
    if (disabled) cancelCurrent();
  }, [disabled]);
  useEffect(() => {
    function blur() {
      cancelCurrent();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && gesture.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelCurrent();
      }
    }
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const cancelPointer = (event: React.PointerEvent) => {
    if (gesture.current?.id === event.pointerId) cancel();
  };
  return { gesture, cancelPointer };
}

type HandleControls = Controls & ReturnType<typeof useHandleGesture>;

function Handles({
  motion,
  disabled,
  onPreview,
  onChange,
  holds,
  lane,
  gesture,
  cancelPointer,
}: HandleControls & { lane?: Lane }) {
  const source = lane?.source ?? false;
  const total = axis(motion, motion.profile.seconds, source, holds);
  const graphLabel = translate('gallery.videoReview.keySpeedGraph');
  const offsets = {
    inSeconds: axis(motion, edgeTime(motion, 'inSeconds'), source, holds),
    outSeconds: axis(motion, edgeTime(motion, 'outSeconds'), source, holds),
  };
  const inactive = disabled || motion.profile.rate === 1;
  const graph = (
    <>
      <ProfileGraph motion={motion} holds={holds} source={source} />
      {(lane || motion.profile.rate !== 1) &&
        edges.map((edge) => {
          const value = motion.profile[edge];
          const max = edgeMaximum(motion, edge);
          const label = edgeLabel(edge);
          const offset = offsets[edge];
          const change = (n: number) => {
            if (gesture.current || inactive) return;
            const next = motion.drag(edge, n);
            if (next.profile[edge] !== value || next.requested[edge] !== motion.requested[edge])
              onChange(next);
          };
          return (
            <InspectorCurveSlider
              key={edge}
              className={lane ? 'review-ramp-handle' : undefined}
              data-ramp-edge={lane ? edge : undefined}
              label={lane ? label : label + ' · ' + graphLabel}
              value={value}
              max={max}
              step={0.01}
              valueText={seconds(value)}
              disabled={inactive}
              position={offset / total}
              onAdjust={change}
              onPointerDown={(event) => {
                if (event.button !== 0 || gesture.current || inactive) return;
                event.stopPropagation();
                const rect = event.currentTarget.parentElement!.getBoundingClientRect();
                if (!rect.width) return;
                const scale = total / rect.width;
                gesture.current = {
                  id: event.pointerId,
                  edge,
                  origin: motion,
                  scale,
                  dx: event.clientX - rect.left - offset / scale,
                };
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const g = gesture.current;
                if (!g || g.id !== event.pointerId) return;
                event.stopPropagation();
                const rect = event.currentTarget.parentElement!.getBoundingClientRect();
                if (!rect.width) return;
                const x = event.clientX - rect.left - g.dx;
                const position = lane ? x * g.scale : x / rect.width;
                g.next = atPosition(g.origin, g.edge, position, holds, lane);
                onPreview(g.next);
              }}
              onPointerUp={(event) => {
                const g = gesture.current;
                if (!g || g.id !== event.pointerId) return;
                event.stopPropagation();
                gesture.current = null;
                if (g.next && g.next.profile[edge] !== g.origin.profile[edge]) onChange(g.next);
                else onPreview(null);
              }}
              onPointerCancel={cancelPointer}
              onLostPointerCapture={cancelPointer}
              onDoubleClick={(event) => {
                event.stopPropagation();
                change(0);
              }}
            />
          );
        })}
    </>
  );
  return lane ? (
    <div className="review-ramp-band" style={{ width: (100 * total) / lane.extent + '%' }}>
      {graph}
    </div>
  ) : (
    <InspectorCurve
      label={graphLabel}
      level={graphY(motion.profile.rate, motion.profile.rate) / 32}
      separation={(offsets.outSeconds - offsets.inSeconds) / total}
    >
      {graph}
    </InspectorCurve>
  );
}

type ProfileProps = {
  id: string;
  motion: SpeedRamp;
  extent: number;
  start: number;
  sourceAxis?: boolean;
  lane?: { element: HTMLElement; duration: number } | undefined;
  holdSeconds?: number;
  spacing?: ReactNode;
  spacingMode?: SpeedSpacing;
  cropped?: { motion: SpeedRamp; slice: StoredSpeedRamp } | undefined;
  holds?: readonly Hold[];
  disabled: boolean;
  audio: 'speed' | 'mute';
  audible: boolean;
  audioDisabled?: boolean;
  onAudio(value: 'speed' | 'mute'): void;
  onPreview?(motion: SpeedRamp | null): void;
  onChange(next: SpeedRamp): void | Promise<boolean | void>;
};

function withRate(motion: SpeedRamp, rate: number) {
  if (rate === 1) return speedMotion(motion.profile, 1).lock(motion.mode);
  return motion.resize(
    motion.mode === 'speed'
      ? { mode: 'speed', rate }
      : { mode: 'duration', duration: sourceLength(motion) / rate }
  );
}

/** Each action removes its own button. Keep keyboard focus in the same disclosure. */
function RampAction(props: {
  label: string;
  icon: LucideIcon;
  disabled: boolean;
  onClick(): void;
}) {
  return (
    <ReviewButton
      label={props.label}
      leadingIcon={props.icon}
      className={`${reviewTextButtonClassName} justify-self-start`}
      disabled={props.disabled}
      onClick={(event) => {
        const button = event.currentTarget;
        if (button === button.ownerDocument.activeElement)
          button.closest('details')?.querySelector('summary')?.focus({ preventScroll: true });
        props.onClick();
      }}
    />
  );
}

function RampGraphFields({
  current,
  controls,
  holdSeconds,
}: {
  current: SpeedRamp;
  controls: HandleControls;
  holdSeconds: number;
}) {
  const { motion, disabled, onPreview, onChange } = controls;
  const p = motion.profile;
  const locked = motion.mode === 'duration';
  const curve = translate('gallery.videoReview.rampCurve');
  const speed = locked ? p.rate : sourceLength(motion) / p.seconds;
  const multiplier = (precision: number) =>
    formatNumber(speed, { maximumFractionDigits: precision }, getCurrentLocale()) + '×';
  const exact = multiplier(4);
  const rounded = multiplier(2);
  const caption = rounded === '1×' ? exact : rounded;
  return (
    <>
      <div
        className="review-ramp-graph"
        data-ramp-duration={p.seconds + holdSeconds}
        data-ramp-rate={p.rate}
      >
        <Handles {...controls} />
        <div className="flex items-center justify-between gap-1">
          <span>1×</span>
          <span title={caption === exact ? undefined : exact}>
            {translate(
              locked ? 'gallery.videoReview.rampCenterAuto' : 'gallery.videoReview.rampAverage'
            )}{' '}
            {caption}
          </span>
        </div>
      </div>
      {edges.map((edge) => (
        <NumericRow
          key={edge}
          appearance="plain"
          className="w-full"
          label={edgeLabel(edge)}
          unit="s"
          precision={3}
          min={0}
          step={0.01}
          max={edgeMaximum(current, edge)}
          value={p[edge]}
          disabled={disabled}
          onPreviewValue={(value) => onPreview(current.drag(edge, value))}
          onCancelValue={() => onPreview(null)}
          onCommitValue={(value) => onChange(current.drag(edge, value))}
        />
      ))}
      <SegmentedRow
        ariaLabel={curve}
        label={curve}
        columns={2}
        value={p.curve}
        options={[
          { value: 'smooth', label: translate('gallery.videoReview.rampSmooth'), disabled },
          { value: 'linear', label: translate('gallery.videoReview.rampLinear'), disabled },
        ]}
        onChange={(next) => onChange(motion.withCurve(next))}
      />
    </>
  );
}

type RampPreferences = {
  mode: SpeedRamp['mode'];
  curve: SpeedRamp['profile']['curve'];
};

/** Constant clips store only the rate. Keep local choices across changes to neighbour spacing. */
export function SpeedRampInspector(props: ProfileProps) {
  const [preferences, setPreferences] = useState<RampPreferences>();
  const current =
    preferences && !hasRamp(props.motion)
      ? props.motion.lock(preferences.mode).withCurve(preferences.curve)
      : props.motion;
  return (
    <RampEditor
      {...props}
      key={props.spacingMode}
      motion={current}
      onPreferences={setPreferences}
    />
  );
}

/** A drag, replacement or preview belongs to one placement policy. */
function RampEditor(props: ProfileProps & { onPreferences(value: RampPreferences): void }) {
  const target = useContext(Target);
  const [draft, setDraft] = useState<SpeedRamp | null>(null);
  const [replace, setReplace] = useState(false);
  const current = props.motion;
  const motion = draft ?? current;
  const p = motion.profile;
  const { disabled, id, sourceAxis = false, extent, holds = [], holdSeconds = 0 } = props;
  const preview = (next: SpeedRamp | null) => {
    setDraft(next);
    props.onPreview?.(next);
  };
  const cropped = replace ? undefined : props.cropped;
  const handles = useHandleGesture(disabled || !!cropped, preview);
  const inactive = p.rate === 1;
  const locked = motion.mode === 'duration';
  const submit = (next: SpeedRamp) => {
    if (disabled) return preview(null);
    if (!hasRamp(next)) {
      props.onPreferences({ mode: next.mode, curve: next.profile.curve });
      if (!hasRamp(props.motion) && next.profile.rate === props.motion.profile.rate)
        return preview(null);
    }
    const change = props.onChange(next);
    if (!change) return preview(null);
    // Drop the placement overlay, but keep the released position until the
    // editor accepts or refuses this change. A later gesture owns its own draft.
    props.onPreview?.(null);
    setDraft(next);
    const settle = () => setDraft((shown) => (shown === next ? null : shown));
    void change.then(settle, settle);
  };
  const controls = { motion, disabled, holds, onPreview: preview, onChange: submit, ...handles };
  const graphic = cropped ? <ProfileGraph {...cropped} holds={holds} /> : null;
  const band = graphic ? (
    <div className="review-ramp-band">{graphic}</div>
  ) : (
    <Handles {...controls} lane={{ source: sourceAxis, extent }} />
  );
  const lock = translate('gallery.videoReview.rampLock');
  const rateLabel = translate(
    locked ? 'gallery.videoReview.rampAverage' : 'gallery.videoReview.rampCenter'
  );
  const rateHint = inactive ? translate('gallery.videoReview.rampNeutral') : undefined;
  const showGraph = (cropped?.motion.profile.rate ?? p.rate) !== 1;
  return (
    <div data-review-ramp={id} className="sniptale-inspector-column">
      <ReviewDetails
        preferenceId="speed:rate"
        label={translate('gallery.videoReview.speedMode')}
        initiallyOpen
      >
        {cropped ? (
          <RampAction
            icon={Gauge}
            label={translate('gallery.videoReview.rampReplace')}
            disabled={disabled}
            onClick={() => setReplace(true)}
          />
        ) : (
          <>
            <div role="group" aria-label={rateHint} title={rateHint}>
              <ReviewSpeedOptions
                layout="inspector"
                rateLabel={rateLabel}
                rate={locked ? sourceLength(motion) / p.seconds : p.rate}
                audio={props.audio}
                busy={disabled}
                audioUnavailable={!props.audible || inactive}
                audioDisabled={!!props.audioDisabled}
                onAudio={props.onAudio}
                onRate={(rate) => submit(withRate(current, rate))}
                onNormal={() => submit(withRate(current, 1))}
                onDraft={(rate) => preview(rate === null ? null : withRate(current, rate))}
                onExactRate={(rate) => submit(withRate(current, rate))}
              />
            </div>
            <SegmentedRow
              ariaLabel={lock}
              label={lock}
              columns={2}
              value={motion.mode}
              options={[
                {
                  value: 'duration',
                  label: translate('gallery.videoReview.rampDuration'),
                  disabled,
                },
                { value: 'speed', label: translate('gallery.videoReview.rampSpeed'), disabled },
              ]}
              onChange={(mode) => submit(current.lock(mode))}
            />
          </>
        )}
        {props.spacing}
        {!cropped && !inactive && (
          <RampAction
            icon={RotateCcw}
            label={translate('gallery.videoReview.rampNormal')}
            disabled={disabled}
            onClick={() => submit(withRate(current, 1))}
          />
        )}
      </ReviewDetails>
      {cropped ? (
        <p className="text-xs">{translate('gallery.videoReview.rampSlice')}</p>
      ) : edges.some((edge) => motion.requested[edge] > p[edge]) ? (
        <p className="text-xs tabular-nums" role="status">
          {translate('gallery.videoReview.rampLimited')}{' '}
          {edges.map((edge) => seconds(motion.requested[edge])).join(' / ')}
        </p>
      ) : null}
      {showGraph && (
        <ReviewDetails
          preferenceId="speed:graph"
          label={translate('gallery.videoReview.keySpeedGraph')}
          initiallyOpen
          actions={
            <InspectorGroupReset
              label={translate('gallery.videoReview.rampReset')}
              disabled={disabled || !!graphic || draft !== null || !hasRamp(current)}
              onClick={() => submit(current.drag('inSeconds', 0).drag('outSeconds', 0))}
            />
          }
        >
          {graphic ? (
            <div className="review-ramp-graph">{graphic}</div>
          ) : (
            <RampGraphFields current={current} controls={controls} holdSeconds={holdSeconds} />
          )}
        </ReviewDetails>
      )}
      {props.lane && props.lane.duration > 0
        ? createPortal(
            <div
              className="review-ramp-slot"
              style={{
                left: (100 * props.start) / props.lane.duration + '%',
                width: (100 * extent) / props.lane.duration + '%',
              }}
            >
              {band}
            </div>,
            props.lane.element
          )
        : target?.id === id
          ? createPortal(band, target.node)
          : null}
    </div>
  );
}
