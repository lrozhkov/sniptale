import type React from 'react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { resolveCompactGridClassName } from '@sniptale/ui/compact-inspector-controls/grid';
import { cx } from './shared';
import {
  InspectorParameterRow,
  measureSegmentWidth,
  useInspectorFitting,
  useInspectorLayout,
} from './layout';
import { TextWithOverflowHint, useOverflowHintScope } from './overflow-hint';
import { CompactSelect } from './select';

type SegmentedChoiceOption<T extends string> = {
  disabled?: boolean;
  description?: string;
  icon?: React.ReactNode;
  label: string;
  value: T;
};

/** The selector and its labelled row use the same choice values and presentation. */
export interface SegmentedChoiceProps<T extends string> {
  ariaLabel: string;
  placeholder?: string | undefined;
  showOptionLabels?: boolean | 'auto' | undefined;
  options: SegmentedChoiceOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function CompactSegmentedSelector<T extends string>(
  props: SegmentedChoiceProps<T> & { columns: 1 | 2 | 3 | 4 | 5 }
) {
  const inspector = useInspectorLayout();
  if (inspector) return <InspectorSegments {...props} />;
  return (
    <div
      role="group"
      data-ui="shared.ui.compact-inspector.segmented-row"
      data-property-segments=""
      aria-label={props.ariaLabel}
      className={cx('grid min-w-0 flex-1 gap-1.5', resolveCompactGridClassName(props.columns))}
    >
      {props.options.map((option) => (
        <SegmentedOption
          key={option.value}
          active={option.value === props.value}
          onChange={props.onChange}
          option={option}
          showLabel={props.showOptionLabels === true}
        />
      ))}
    </div>
  );
}

/** Segments use intrinsic minimum widths before a full-width fit failure changes representation. */
function InspectorSegments<T extends string>(
  props: Parameters<typeof CompactSegmentedSelector<T>>[0]
) {
  const host = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [tooNarrow, setTooNarrow] = useState(false);
  const fitting = useInspectorFitting();
  const lifetime = useRef(0);
  const hasIcons = props.options.every((option) => option.icon != null);
  const adaptive = props.showOptionLabels === 'auto' && hasIcons;
  const iconOnly = !props.showOptionLabels && hasIcons;
  const dropdown = tooNarrow && !adaptive;
  const segmentMin = iconOnly || (adaptive && tooNarrow) ? '0' : 'max-content';
  const labelKey = JSON.stringify(
    props.options.map((option) => (!props.showOptionLabels && option.icon ? '' : option.label))
  );
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const token = ++lifetime.current;
    let context: CanvasRenderingContext2D | null | undefined;
    let disposed = false;
    const current = () => token === lifetime.current && !disposed && element.isConnected;
    const measure = () => {
      if (
        !current() ||
        (!adaptive && element.matches(':focus-within')) ||
        element.querySelector('[aria-expanded="true"]')
      )
        return null;
      let next = false;
      if (!iconOnly) {
        const available = element.clientWidth;
        if (!available) return null;
        if (context === undefined)
          context = element.ownerDocument.createElement('canvas').getContext('2d');
        if (!context) return null;
        const style = getComputedStyle(element);
        context.font = style.font;
        const labels: unknown = JSON.parse(labelKey);
        if (
          !Array.isArray(labels) ||
          !labels.every((value): value is string => typeof value === 'string')
        )
          return null;
        // A 16px icon, a 4px gap and the frame share the width with the text.
        const icons = adaptive ? labels.length * 20 + 6 : 0;
        next = measureSegmentWidth(context, labels) + icons > available;
      }
      return () => {
        if (current()) setTooNarrow(next);
      };
    };
    const fit = () => {
      if (!current()) return;
      if (fitting) fitting.schedule(measure);
      else measure()?.();
    };
    if (fitting) fitting.beforePaint(measure);
    else measure()?.();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(element);
    element
      .querySelectorAll('.sniptale-property-segments > button')
      .forEach((button) => observer?.observe(button));
    const fonts = element.ownerDocument.fonts;
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(fit);
    const afterBlur = () => queueMicrotask(fit);
    element.addEventListener('focusout', afterBlur);
    return () => {
      disposed = true;
      lifetime.current = token + 1;
      fitting?.cancel(measure);
      observer?.disconnect();
      element.removeEventListener('focusout', afterBlur);
    };
  }, [adaptive, fitting, iconOnly, labelKey]);
  const useOverflow = useOverflowHintScope();
  const hints = props.options.map(({ description, label }) =>
    description && description.trim() !== label.trim() ? description : undefined
  );
  const selectedIndex = props.options.findIndex((option) => option.value === props.value);
  const selectedHint = hints[selectedIndex];
  return (
    <div ref={host} className="sniptale-property-choice">
      {dropdown ? (
        <CompactSelect
          aria-label={props.ariaLabel}
          aria-describedby={selectedHint ? hintId + '-' + selectedIndex : undefined}
          title={selectedHint}
          value={props.value}
          {...(props.placeholder !== undefined && { placeholder: props.placeholder })}
          disabled={props.options.every((option) => option.disabled)}
          options={props.options}
          appearance="plain"
          onChange={props.onChange}
        />
      ) : (
        <div
          role="group"
          aria-label={props.ariaLabel}
          data-ui="shared.ui.compact-inspector.segmented-row"
          data-property-segments=""
          data-icon-only={iconOnly ? 'true' : undefined}
          data-adaptive-icons={adaptive ? '' : undefined}
          data-visible-icons={
            props.showOptionLabels === true && props.options.some((option) => option.icon)
              ? ''
              : undefined
          }
          className={'sniptale-property-segments sniptale-framed-segments'}
          style={{
            gridTemplateColumns: `repeat(${props.options.length}, minmax(${segmentMin}, 1fr))`,
          }}
        >
          {props.options.map((option, index) => {
            const showsLabel =
              !option.icon || (adaptive ? !tooNarrow : Boolean(props.showOptionLabels));
            const extraDescription = hints[index];
            const buttonTitle =
              !useOverflow || !showsLabel || extraDescription
                ? (extraDescription ?? option.label)
                : undefined;
            return (
              <button
                key={option.value}
                type="button"
                data-segment-face=""
                aria-label={option.label}
                aria-describedby={extraDescription ? hintId + '-' + index : undefined}
                title={buttonTitle}
                aria-pressed={option.value === props.value}
                disabled={option.disabled}
                onClick={() => props.onChange(option.value)}
              >
                {option.icon}
                {showsLabel &&
                  (useOverflow && !extraDescription ? (
                    <TextWithOverflowHint
                      className="sniptale-interface-label"
                      text={option.label}
                    />
                  ) : (
                    <span className="sniptale-interface-label">{option.label}</span>
                  ))}
              </button>
            );
          })}
        </div>
      )}
      {hints.map((hint, index) =>
        hint ? (
          <span key={props.options[index]!.value} hidden id={hintId + '-' + index}>
            {hint}
          </span>
        ) : null
      )}
    </div>
  );
}

function SegmentedOption<T extends string>(props: {
  active: boolean;
  showLabel?: boolean | undefined;
  option: SegmentedChoiceOption<T>;
  onChange: (value: T) => void;
}) {
  const useOverflow = useOverflowHintScope();
  const showsLabel = !props.option.icon || Boolean(props.showLabel);
  const extraDescription =
    props.option.description && props.option.description.trim() !== props.option.label.trim()
      ? props.option.description
      : undefined;
  const buttonTitle =
    !useOverflow || !showsLabel || extraDescription
      ? (extraDescription ?? props.option.label)
      : undefined;
  return (
    <ProductActionButton
      compact
      tone="toggle"
      active={props.active}
      data-segment-face=""
      className={[
        'min-w-0 !h-auto !min-h-10 !whitespace-normal !px-2 py-2 text-center',
        '!text-[length:var(--sniptale-compact-font-size,11px)] !leading-tight',
      ].join(' ')}
      aria-label={props.option.label}
      aria-description={extraDescription}
      aria-pressed={props.active}
      disabled={props.option.disabled === true}
      title={buttonTitle}
      onClick={() => props.onChange(props.option.value)}
    >
      {props.option.icon}
      {showsLabel &&
        (useOverflow && !extraDescription ? (
          <TextWithOverflowHint
            className="sniptale-interface-label min-w-0 break-normal"
            text={props.option.label}
          />
        ) : (
          <span className="sniptale-interface-label min-w-0 break-normal">
            {props.option.label}
          </span>
        ))}
    </ProductActionButton>
  );
}

type CompactIconRadioOption<T extends string | number> = {
  value: T;
  label: string;
  title?: string | undefined;
  content: React.ReactNode;
  disabled?: boolean | undefined;
};

/** Handles vertical arrow, Home, and End navigation for custom radio button lists. */
export function handleRadioChoiceKeyDown<T extends string>(
  event: React.KeyboardEvent<HTMLButtonElement>,
  options: {
    disabled?: boolean | undefined;
    index: number;
    items: readonly { value: T }[];
    current: T | '';
    onSelect(value: T): void;
  }
): void {
  if (options.disabled) return;
  const count = options.items.length;
  const next = {
    Home: 0,
    End: count - 1,
    ArrowDown: (options.index + 1) % count,
    ArrowUp: (options.index + count - 1) % count,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  const target = event.currentTarget.parentElement?.children[next];
  if (target instanceof HTMLElement) target.focus();
  const nextOption = options.items[next];
  if (nextOption && nextOption.value !== options.current) options.onSelect(nextOption.value);
}

/** Parameter row hosting a typed segmented selector that supports an empty mixed state. */
export function CompactSegmentedChoiceRow<T extends string>(props: {
  label: string;
  stacked?: boolean | undefined;
  columns: 1 | 2 | 3 | 4 | 5;
  value: T | '';
  options: Array<{ value: T; label: string }>;
  onChange(value: T): void;
}) {
  return (
    <InspectorParameterRow label={props.label} stacked={!!props.stacked}>
      <CompactSegmentedSelector
        ariaLabel={props.label}
        value={props.value}
        columns={props.columns}
        options={props.options}
        onChange={(value) => {
          const selected = props.options.find((option) => option.value === value);
          if (selected) props.onChange(selected.value);
        }}
      />
    </InspectorParameterRow>
  );
}

/** Keeps arrow, Home, and End navigation within enabled radios of the group. */
function handleRadioGroupKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
  const key = event.key;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  ].filter((button) => !button.disabled);
  const index = buttons.findIndex((button) => button === event.target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? buttons.length - 1
        : (index + (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1) + buttons.length) %
          buttons.length;
  buttons[next]!.focus();
  buttons[next]!.click();
}

/** Framed icon or compact-glyph radio group with roving tabIndex and keyboard navigation. */
export function CompactIconRadioGroup<T extends string | number>(props: {
  ariaLabel: string;
  options: readonly CompactIconRadioOption<T>[];
  value: T;
  disabled?: boolean | undefined;
  iconOnly?: boolean | undefined;
  onChange: (value: T) => void;
}) {
  const iconOnly = props.iconOnly ?? true;
  const isOptionDisabled = (option: CompactIconRadioOption<T>) =>
    Boolean(props.disabled || option.disabled);
  const selectedFocusableIndex = props.options.findIndex(
    (option) => !isOptionDisabled(option) && option.value === props.value
  );
  const tabStopIndex =
    selectedFocusableIndex >= 0
      ? selectedFocusableIndex
      : props.options.findIndex((option) => !isOptionDisabled(option));

  return (
    <div className="sniptale-property-choice">
      <div
        role="radiogroup"
        aria-label={props.ariaLabel}
        data-property-segments=""
        data-icon-only={iconOnly ? 'true' : undefined}
        className="sniptale-property-segments sniptale-framed-segments"
        style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}
        onKeyDown={handleRadioGroupKeyDown}
      >
        {props.options.map((option, index) => {
          const optionDisabled = isOptionDisabled(option);
          const selected = option.value === props.value;
          return (
            <button
              type="button"
              key={String(option.value)}
              data-segment-face=""
              aria-label={option.label}
              title={option.title ?? option.label}
              disabled={optionDisabled}
              role="radio"
              aria-checked={selected}
              tabIndex={!optionDisabled && index === tabStopIndex ? 0 : -1}
              onClick={() => {
                if (!optionDisabled) props.onChange(option.value);
              }}
            >
              {option.content}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function OptionRowValue({ value }: { value?: React.ReactNode | undefined }) {
  if (!value) {
    return null;
  }

  return (
    <span
      className={[
        'text-[length:var(--sniptale-compact-font-size,12px)] font-semibold',
        'text-[color:var(--sniptale-color-text-muted)]',
      ].join(' ')}
    >
      {value}
    </span>
  );
}

export function OptionToggleIndicator({ active }: { active: boolean }) {
  return (
    <Check
      size={15}
      data-state={active ? 'active' : 'inactive'}
      aria-hidden="true"
      className={active ? 'shrink-0 text-[var(--sniptale-color-accent)]' : 'invisible shrink-0'}
    />
  );
}
