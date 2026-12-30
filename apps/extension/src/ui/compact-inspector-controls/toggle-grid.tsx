import type React from 'react';
import { resolveCompactGridClassName } from '@sniptale/ui/compact-inspector-controls/grid';
import { cx } from './shared';

const TOGGLE_GRID_TEXT_CLASS_NAME = [
  'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
  'font-[family-name:var(--sniptale-font-interface)] text-[12px] font-medium leading-none',
].join(' ');

export function ToggleGrid(props: {
  ariaLabel: string;
  appearance?: 'grid' | 'segments';
  columns?: 1 | 2 | 3 | 4 | 5;
  optionClassName?: string | undefined;
  showLabelsWithIcons?: boolean | undefined;
  options: Array<{
    active: boolean;
    icon?: React.ReactNode | undefined;
    label: string;
    onToggle: () => void;
  }>;
}) {
  const columns = props.columns ?? 4;

  // Independent text styles use the same compact frame as a single-choice icon row.
  if (
    props.appearance === 'segments' &&
    !props.showLabelsWithIcons &&
    props.options.every((option) => option.icon)
  ) {
    return (
      <div className="sniptale-property-choice">
        <div
          data-ui="shared.ui.compact-inspector.toggle-grid"
          role="group"
          aria-label={props.ariaLabel}
          data-property-segments=""
          data-icon-only="true"
          className={cx(
            'sniptale-property-segments sniptale-framed-segments',
            resolveCompactGridClassName(columns)
          )}
        >
          {props.options.map(({ label, active, icon, onToggle }) => (
            <button
              type="button"
              key={label}
              data-segment-face=""
              title={label}
              aria-pressed={active}
              aria-label={label}
              onClick={onToggle}
            >
              {icon}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div
      data-ui="shared.ui.compact-inspector.toggle-grid"
      role="group"
      aria-label={props.ariaLabel}
      className={cx('grid gap-1.5', resolveCompactGridClassName(columns))}
      style={
        props.showLabelsWithIcons ? { gridTemplateColumns: `repeat(${columns}, auto)` } : undefined
      }
    >
      {props.options.map((option) => (
        <ToggleGridOption
          key={option.label}
          option={option}
          className={props.optionClassName}
          showLabelWithIcon={props.showLabelsWithIcons}
        />
      ))}
    </div>
  );
}

function ToggleGridOption({
  className,
  option,
  showLabelWithIcon,
}: {
  className?: string | undefined;
  showLabelWithIcon?: boolean | undefined;
  option: {
    active: boolean;
    icon?: React.ReactNode | undefined;
    label: string;
    onToggle: () => void;
  };
}) {
  return (
    <button
      type="button"
      aria-label={option.label}
      aria-pressed={option.active}
      title={option.label}
      onClick={option.onToggle}
      className={cx(
        'flex min-h-[var(--sniptale-control-height)] min-w-0 items-center justify-center',
        'rounded-[var(--sniptale-control-radius)] border px-2 transition',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[color:var(--sniptale-color-field)]',
        'text-[color:var(--sniptale-color-text-secondary)]',
        'hover:border-[color:var(--sniptale-control-focus-edge)]',
        'hover:bg-[color:var(--sniptale-color-field-hover)]',
        'hover:text-[color:var(--sniptale-color-text-primary)]',
        option.active &&
          [
            'border-[color:var(--sniptale-control-focus-edge)]',
            'bg-[color:var(--sniptale-color-surface-hover)]',
            'text-[color:var(--sniptale-color-text-primary)]',
          ].join(' '),
        showLabelWithIcon && 'gap-1.5',
        className
      )}
    >
      {option.icon ? <ToggleGridIcon>{option.icon}</ToggleGridIcon> : null}
      {!option.icon || showLabelWithIcon ? (
        <span className={TOGGLE_GRID_TEXT_CLASS_NAME}>{option.label}</span>
      ) : null}
    </button>
  );
}

function ToggleGridIcon({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center [&_svg]:!h-4 [&_svg]:!w-4"
    >
      {children}
    </span>
  );
}
