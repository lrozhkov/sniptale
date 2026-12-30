import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cx } from './shared';
import { useOverflowHintScope, useOverflowTitle } from './overflow-hint';

const InspectorLayoutContext = React.createContext(false);
type RowMeasurement = () => (() => void) | null;

/** Use the same option minimum before stacking and before replacing segments with a menu. */
export function measureSegmentWidth(context: CanvasRenderingContext2D, labels: readonly string[]) {
  return (
    labels.reduce(
      (width, label) => width + Math.max(32, context.measureText(label).width + 12),
      0
    ) +
    2 * (labels.length - 1)
  );
}

/** One mounted inspector batches connected layout reads before row writes. */
function createInspectorRowFitting(invalidate: () => void) {
  const pending = new Set<RowMeasurement>();
  let frame: number | null = null;
  let mounted = false;
  let requested = false;
  const flush = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    requested = false;
    const jobs = [...pending];
    pending.clear();
    const changes = jobs.map((measure) => measure());
    for (const apply of changes) apply?.();
  };
  return {
    beforePaint(measure: RowMeasurement) {
      pending.add(measure);
      // Descendant-only mounts do not run this provider's layout effect by themselves.
      if (mounted && !requested) {
        requested = true;
        invalidate();
      }
    },
    schedule(measure: RowMeasurement) {
      pending.add(measure);
      if (frame === null) frame = requestAnimationFrame(flush);
    },
    cancel(measure: RowMeasurement) {
      pending.delete(measure);
      if (!pending.size && frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
    },
    commit() {
      mounted = true;
      flush();
    },
    dispose() {
      mounted = false;
      pending.clear();
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      requested = false;
    },
  };
}
const InspectorRowFittingContext = React.createContext<ReturnType<
  typeof createInspectorRowFitting
> | null>(null);

/** Plot and slider positions share the same horizontal axis, including its endpoints. */
export function InspectorCurve({
  label,
  children,
  level = 0.5,
  separation = 1,
}: {
  label: string;
  children: React.ReactNode;
  /** Vertical position from the top of the plot, as a fraction of its height. */
  level?: number;
  /** Distance between the two slider centres, as a fraction of plot width. */
  separation?: number;
}) {
  const style = {
    '--curve-level': level,
    '--curve-separation': 100 * separation + 'cqi',
  } as React.CSSProperties;
  return (
    <div role="group" aria-label={label} className="sniptale-inspector-curve" style={style}>
      {children}
    </div>
  );
}

/** Fractional position follows the plotted axis. Keyboard input edits the actual value. */
export function InspectorCurveSlider({
  label,
  value,
  valueText,
  max,
  step,
  position,
  onAdjust,
  ...button
}: Pick<
  React.ComponentProps<'button'>,
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onLostPointerCapture'
  | 'onDoubleClick'
  | 'disabled'
  | 'className'
> & {
  label: string;
  value: number;
  valueText: string;
  max: number;
  step: number;
  position: number;
  onAdjust(next: number): void;
}) {
  return (
    <button
      {...button}
      type="button"
      role="slider"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuetext={valueText}
      title={label + ' · ' + valueText}
      style={{ left: 100 * position + '%' }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        const delta = event.shiftKey ? step * 10 : step;
        const { key } = event;
        let next: number;
        if (key === 'Home') next = 0;
        else if (key === 'End') next = max;
        else if (key === 'ArrowRight' || key === 'ArrowUp') next = value + delta;
        else if (key === 'ArrowLeft' || key === 'ArrowDown') next = value - delta;
        else return;
        event.preventDefault();
        event.stopPropagation();
        onAdjust(Math.max(0, Math.min(next, max)));
      }}
    />
  );
}

/** Keep dependent groups in reading order and independent of the neighbouring stack. */
export function InspectorColumn({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cx('sniptale-inspector-column', className)}>{children}</div>;
}

/** Enables the canonical parameter construction for a migrated inspector owner. */
export function InspectorLayout({ children }: { children: React.ReactNode }) {
  const [, invalidate] = React.useReducer((revision: number) => revision + 1, 0);
  const [fitting] = React.useState(() => createInspectorRowFitting(invalidate));
  React.useLayoutEffect(() => fitting.commit());
  React.useLayoutEffect(() => () => fitting.dispose(), [fitting]);
  return (
    <InspectorLayoutContext value>
      <InspectorRowFittingContext value={fitting}>{children}</InspectorRowFittingContext>
    </InspectorLayoutContext>
  );
}

/** Opts a surface into canonical inspector geometry and pointer-aware keyboard focus. */
type SurfaceProps<T extends HTMLElement> = React.HTMLAttributes<T> & {
  children: React.ReactNode;
  ref?: React.Ref<T>;
};

export function InspectorSurface(props: SurfaceProps<HTMLDivElement>) {
  const surface = useInspectorSurface(props);
  return (
    <InspectorLayout>
      <div {...surface} />
    </InspectorLayout>
  );
}

export function InspectorAside(props: SurfaceProps<HTMLElement>) {
  const surface = useInspectorSurface(props);
  return (
    <InspectorLayout>
      <aside {...surface} />
    </InspectorLayout>
  );
}

function useInspectorSurface<T extends HTMLElement>({
  className,
  onPointerDownCapture,
  onMouseDownCapture,
  onKeyDownCapture,
  onFocusCapture,
  onBlurCapture,
  ...props
}: SurfaceProps<T>): SurfaceProps<T> & { 'data-focus-modality': 'keyboard' | 'pointer' } {
  const [modality, setModality] = React.useState<'pointer' | 'keyboard'>('pointer');
  const pointerFocus = React.useRef(false);
  const markPointerInput = () => {
    pointerFocus.current = true;
    setModality('pointer');
  };
  return {
    ...props,
    className: cx('sniptale-compact-workspace sniptale-inspector-surface', className),
    'data-focus-modality': modality,
    onPointerDownCapture(event) {
      markPointerInput();
      onPointerDownCapture?.(event);
    },
    onMouseDownCapture(event) {
      markPointerInput();
      onMouseDownCapture?.(event);
    },
    onKeyDownCapture(event) {
      pointerFocus.current = false;
      setModality('keyboard');
      onKeyDownCapture?.(event);
    },
    onFocusCapture(event) {
      if (!pointerFocus.current && event.target.matches(':focus-visible')) setModality('keyboard');
      onFocusCapture?.(event);
    },
    onBlurCapture(event) {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      ) {
        pointerFocus.current = false;
      }
      onBlurCapture?.(event);
    },
  };
}

export function useInspectorLayout() {
  return React.useContext(InspectorLayoutContext);
}

/** Internal measurement port for controls in this mounted inspector. */
export function useInspectorFitting() {
  return React.useContext(InspectorRowFittingContext);
}

/** Keep the value in its column unless the field declares a stacked layout. */
export function InspectorParameterRow(props: {
  label: string;
  labelId?: string | undefined;
  hideLabel?: boolean | undefined;
  labelAccessory?: React.ReactNode;
  labelModified?: boolean | undefined;
  overflowTitle?: boolean | undefined;
  children: React.ReactNode;
  stacked?: boolean;
  className?: string | undefined;
  dataUi?: string;
  onActivate?(): void;
}) {
  const scopedOverflow = useOverflowHintScope();
  const useOverflow = props.overflowTitle === true || scopedOverflow;
  const labelOverflow = useOverflowTitle<HTMLSpanElement>(
    props.hideLabel ? undefined : props.label,
    {
      enabled: useOverflow && !props.hideLabel,
    }
  );
  const isActivation = (target: EventTarget) =>
    target instanceof Element && !target.closest('button,input,textarea,select,a,[role="slider"]');
  return (
    <div
      data-ui={props.dataUi}
      data-compact-select-menu-bounds="parameter"
      data-layout={props.stacked ? 'stacked' : 'inline'}
      data-activates={props.onActivate ? 'true' : undefined}
      className={cx('sniptale-parameter-row', props.className)}
      onPointerDown={(event) => {
        if (props.onActivate && event.button === 0 && isActivation(event.target))
          event.preventDefault();
      }}
      onClick={(event) => {
        const activate = props.onActivate;
        if (activate && isActivation(event.target)) {
          event.stopPropagation();
          activate();
        }
      }}
    >
      <span
        id={props.labelId}
        data-compact-select-menu-label=""
        title={props.hideLabel || useOverflow ? undefined : props.label}
        aria-hidden={props.hideLabel || undefined}
        className={cx(
          'sniptale-parameter-name',
          props.labelModified && '!text-[var(--sniptale-color-accent)]'
        )}
      >
        <span ref={labelOverflow.ref} title={useOverflow ? labelOverflow.title : undefined}>
          {props.hideLabel ? null : props.label}
        </span>
        {props.labelAccessory ? (
          <span data-parameter-label-accessory className="ml-1 inline-flex shrink-0">
            {props.labelAccessory}
          </span>
        ) : null}
      </span>
      <div className="sniptale-parameter-value">{props.children}</div>
    </div>
  );
}

export interface InspectorPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function InspectorPanel({ children, className, ...props }: InspectorPanelProps) {
  return (
    <div
      {...props}
      className={cx(
        'rounded-[var(--sniptale-radius-lg)] border p-3 font-[family-name:var(--sniptale-font-interface)]',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[color:var(--sniptale-color-surface-panel)]',
        'text-[color:var(--sniptale-color-text-primary)]',
        className
      )}
    >
      {children}
    </div>
  );
}

export interface PanelHeaderProps extends React.HTMLAttributes<HTMLHeadingElement> {
  children: React.ReactNode;
}

export function PanelHeader({ children, className, ...props }: PanelHeaderProps) {
  return (
    <h3
      {...props}
      className={cx(
        'm-0 font-[family-name:var(--sniptale-font-interface)] text-[12px] font-medium leading-4',
        'text-[color:var(--sniptale-color-text-secondary)]',
        className
      )}
    >
      {children}
    </h3>
  );
}

export interface PanelSectionProps extends React.HTMLAttributes<HTMLElement> {
  children?: React.ReactNode;
  label: React.ReactNode;
  value?: React.ReactNode;
}

export function PanelSection({ children, className, label, value, ...props }: PanelSectionProps) {
  return (
    <section
      {...props}
      className={cx(
        'sniptale-panel-section rounded-[var(--sniptale-radius-md)] border px-3 py-2',
        'font-[family-name:var(--sniptale-font-interface)]',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[color:var(--sniptale-color-field)]',
        className
      )}
    >
      <div className="flex min-h-6 items-center justify-between gap-3">
        <span className="min-w-0 text-[12px] font-medium text-[color:var(--sniptale-color-text-secondary)]">
          {label}
        </span>
        {value === undefined ? null : (
          <span
            className={[
              'shrink-0 text-right text-[12px] font-medium',
              'text-[color:var(--sniptale-color-text-primary)]',
            ].join(' ')}
          >
            {value}
          </span>
        )}
      </div>
      {children ? <div className="mt-2">{children}</div> : null}
    </section>
  );
}

export interface CollapsibleSectionProps extends Omit<PanelSectionProps, 'children'> {
  children: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function CollapsibleSection({
  children,
  defaultOpen = true,
  label,
  onOpenChange,
  open,
  value,
  ...props
}: CollapsibleSectionProps) {
  const [localOpen, setLocalOpen] = React.useState(defaultOpen);
  const resolvedOpen = open ?? localOpen;
  const toggleOpen = () => {
    const nextOpen = !resolvedOpen;
    setLocalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  return (
    <section {...props} className={cx('space-y-2', props.className)}>
      <button
        type="button"
        aria-expanded={resolvedOpen}
        className={cx(
          'flex min-h-[var(--sniptale-control-height)] w-full items-center justify-between gap-3',
          'rounded-[var(--sniptale-control-radius)] border px-3',
          'border-[color:var(--sniptale-control-edge)]',
          'bg-[color:var(--sniptale-color-field)]',
          'font-[family-name:var(--sniptale-font-interface)] text-left transition',
          'hover:border-[color:var(--sniptale-control-focus-edge)] hover:bg-[color:var(--sniptale-color-field-hover)]'
        )}
        onClick={toggleOpen}
      >
        <span className="flex min-w-0 items-center gap-2 text-[color:var(--sniptale-color-text-primary)]">
          {resolvedOpen ? (
            <ChevronDown
              size={15}
              strokeWidth={1.75}
              className="shrink-0 text-[color:var(--sniptale-color-text-secondary)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              size={15}
              strokeWidth={1.75}
              className="shrink-0 text-[color:var(--sniptale-color-text-secondary)]"
              aria-hidden="true"
            />
          )}
          <span className="truncate text-[13px] font-semibold leading-5">{label}</span>
        </span>
        {value === undefined ? null : (
          <span className="shrink-0 text-[12px] font-medium text-[color:var(--sniptale-color-accent)]">
            {value}
          </span>
        )}
      </button>
      {resolvedOpen ? <div className="space-y-2">{children}</div> : null}
    </section>
  );
}
