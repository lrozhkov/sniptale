import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { InspectorParameterRow, useInspectorFitting } from './layout';

export type StateChoiceLabels = readonly [off: string, on: string];

type StateChoiceProps = {
  label: string;
  labelAccessory?: React.ReactNode;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean | undefined;
  labels: StateChoiceLabels;
  shortLabels?: StateChoiceLabels | undefined;
  hideLabel?: boolean | undefined;
  description?: string | undefined;
  compact?: ((props: { labelledBy?: string; describedBy?: string }) => React.ReactNode) | undefined;
};

export function StateChoiceField(props: StateChoiceProps) {
  const { label, labels, value, disabled, onChange, description, hideLabel } = props;
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const display = useStateChoiceDisplay(host, labels, props.shortLabels, Boolean(props.compact));
  const visibleLabels = display === 'short' && props.shortLabels ? props.shortLabels : labels;
  const select = (next: boolean) => {
    if (!disabled && next !== value) onChange(next);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let next: boolean;
    if (event.key === 'Home') next = false;
    else if (event.key === 'End') next = true;
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) next = !value;
    else return;
    event.preventDefault();
    select(next);
    buttons.current[Number(next)]?.focus();
  };
  const labelledBy = hideLabel ? undefined : `${id}-label`;
  const describedBy = description ? `${id}-description` : undefined;

  return (
    <InspectorParameterRow
      label={label}
      labelId={labelledBy}
      labelAccessory={props.labelAccessory}
      hideLabel={hideLabel}
      className="sniptale-state-choice-parameter"
      dataUi="shared.ui.compact-inspector.state-choice"
    >
      <div ref={host} className="sniptale-state-choice" data-display={display}>
        {display === 'switch' && props.compact ? (
          props.compact({ ...(labelledBy && { labelledBy }), ...(describedBy && { describedBy }) })
        ) : (
          <div
            role="radiogroup"
            aria-label={hideLabel ? label : undefined}
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            className="sniptale-state-choice-segments"
            data-property-segments=""
            onKeyDown={handleKeyDown}
          >
            {labels.map((option, index) => {
              const next = index === 1;
              const selected = value === next;
              return (
                <button
                  key={String(next)}
                  ref={(button) => {
                    buttons.current[index] = button;
                  }}
                  type="button"
                  role="radio"
                  data-segment-face=""
                  aria-checked={selected}
                  aria-label={option}
                  title={display === 'short' ? option : undefined}
                  tabIndex={selected ? 0 : -1}
                  disabled={disabled}
                  onClick={() => select(next)}
                >
                  {visibleLabels[index]}
                </button>
              );
            })}
          </div>
        )}
        {description && (
          <span className="sr-only" id={describedBy}>
            {description}
          </span>
        )}
      </div>
    </InspectorParameterRow>
  );
}

type StateChoiceDisplay = 'full' | 'short' | 'switch';

function useStateChoiceDisplay(
  host: React.RefObject<HTMLDivElement | null>,
  labels: StateChoiceLabels,
  shortLabels: StateChoiceLabels | undefined,
  canUseSwitch: boolean
) {
  const fitting = useInspectorFitting();
  const [display, setDisplay] = useState<StateChoiceDisplay>('full');
  const [off, on] = labels;
  const [shortOff, shortOn] = shortLabels ?? [];

  useLayoutEffect(() => {
    const node = host.current;
    if (!node || (!canUseSwitch && !shortOff && !shortOn)) return;
    let disposed = false;
    const context = node.ownerDocument.createElement('canvas').getContext('2d');
    const measure = () => {
      if (disposed || !context || !node.clientWidth || node.matches(':focus-within')) return null;
      const style = getComputedStyle(node);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const fits = (first: string, second: string) => {
        const longest = Math.max(
          context.measureText(first).width,
          context.measureText(second).width
        );
        return node.clientWidth >= 2 * Math.max(32, Math.ceil(longest) + 14) + 2;
      };
      if (fits(off, on)) return () => setDisplay('full');
      if (shortOff && shortOn && fits(shortOff, shortOn)) return () => setDisplay('short');
      return () => setDisplay(canUseSwitch ? 'switch' : 'full');
    };
    const refresh = () => {
      if (disposed) return;
      if (fitting) fitting.schedule(measure);
      else queueMicrotask(() => measure()?.());
    };
    if (fitting) fitting.beforePaint(measure);
    else measure()?.();
    const observer = globalThis.ResizeObserver ? new ResizeObserver(refresh) : null;
    observer?.observe(node);
    const fonts = node.ownerDocument.fonts;
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(refresh);
    node.addEventListener('focusout', refresh);
    return () => {
      disposed = true;
      observer?.disconnect();
      node.removeEventListener('focusout', refresh);
      fitting?.cancel(measure);
    };
  }, [canUseSwitch, fitting, host, off, on, shortOff, shortOn]);

  return !canUseSwitch && !shortLabels ? 'full' : display;
}
