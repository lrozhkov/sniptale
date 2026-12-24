import type { CSSProperties, ReactNode } from 'react';
import {
  INSPECTOR_SHELL_COLLAPSED_WIDTH_CLASS,
  INSPECTOR_SHELL_EXPANDED_WIDTH_CLASS,
} from './tokens';
import {
  INSPECTOR_ACTION_BACKGROUND_CLASS_NAME,
  INSPECTOR_PANEL_BACKGROUND_CLASS_NAME,
} from './styles.constants';

function cx(...classNames: Array<string | false | null | undefined>): string {
  return classNames.filter(Boolean).join(' ');
}

export interface InspectorShellFrameProps {
  children: ReactNode;
  collapsed?: boolean;
  expandedWidthClassName?: string;
  collapsedWidthClassName?: string;
  className?: string;
  dataUi?: string;
}

export function InspectorShellFrame({
  children,
  collapsed = false,
  expandedWidthClassName = INSPECTOR_SHELL_EXPANDED_WIDTH_CLASS,
  collapsedWidthClassName = INSPECTOR_SHELL_COLLAPSED_WIDTH_CLASS,
  className,
  dataUi,
}: InspectorShellFrameProps) {
  return (
    <aside
      data-ui={dataUi ?? 'shared.ui.inspector-shell-frame'}
      className={cx(
        'flex min-h-0 shrink-0 border-r',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[var(--sniptale-color-surface-canvas)]',
        'font-[family-name:var(--sniptale-font-interface)]',
        'transition-[width,border-color,background-color] duration-200',
        collapsed ? collapsedWidthClassName : expandedWidthClassName,
        className
      )}
    >
      {children}
    </aside>
  );
}

export interface InspectorShellPanelProps {
  children: ReactNode;
  id?: string;
  style?: CSSProperties;
  className?: string;
  dataUi?: string;
}

export function InspectorShellPanel({
  children,
  id,
  style,
  className,
  dataUi,
}: InspectorShellPanelProps) {
  return (
    <div
      id={id}
      data-ui={dataUi ?? 'shared.ui.inspector-shell-panel'}
      style={style}
      className={cx(
        'flex min-h-0 w-full flex-col',
        'font-[family-name:var(--sniptale-font-interface)]',
        [
          INSPECTOR_PANEL_BACKGROUND_CLASS_NAME,
          'shadow-[inset_-1px_0_0_color-mix(in_srgb,var(--sniptale-color-border-subtle)_28%,transparent)]',
        ].join(' '),
        className
      )}
    >
      {children}
    </div>
  );
}

export interface InspectorShellHeaderActionProps {
  title: string;
  onClick: () => void;
  children: ReactNode;
  variant?: 'compact' | 'surface';
  disabled?: boolean;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  className?: string;
  dataUi?: string;
}

export function InspectorShellHeaderAction({
  title,
  onClick,
  children,
  variant = 'compact',
  disabled,
  'aria-expanded': ariaExpanded,
  'aria-controls': ariaControls,
  className,
  dataUi,
}: InspectorShellHeaderActionProps) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      disabled={disabled}
      onClick={onClick}
      data-ui={dataUi ?? 'shared.ui.inspector-shell-header-action'}
      className={cx(
        [
          'inline-flex h-[var(--sniptale-control-height)] w-[var(--sniptale-control-height)]',
          'shrink-0 cursor-pointer items-center justify-center',
          'rounded-[var(--sniptale-control-radius)] outline-none',
          'font-[family-name:var(--sniptale-font-interface)]',
          'transition-[background-color,border-color,color,opacity] duration-150',
          'focus-visible:border-[color:var(--sniptale-control-focus-edge)]',
          'focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2',
          'focus-visible:outline-[color:var(--sniptale-color-focus-ring)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
        ].join(' '),
        variant === 'compact'
          ? [
              'border border-transparent bg-transparent text-[var(--sniptale-color-text-secondary)]',
              'hover:border-[color:var(--sniptale-control-edge)]',
              'hover:bg-[var(--sniptale-color-surface-hover)]',
              'hover:text-[var(--sniptale-color-text-primary)]',
            ].join(' ')
          : [
              'border border-[color:var(--sniptale-control-edge)]',
              INSPECTOR_ACTION_BACKGROUND_CLASS_NAME,
              'text-[var(--sniptale-color-text-secondary)]',
              'hover:border-[color:var(--sniptale-control-focus-edge)]',
              'hover:bg-[var(--sniptale-color-field-hover)]',
              'hover:text-[var(--sniptale-color-text-primary)]',
            ].join(' '),
        className
      )}
    >
      {children}
    </button>
  );
}
