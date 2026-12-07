import { forwardRef, useCallback, useContext, useRef } from 'react';
import { CommandPressScope, useCommandPress } from '../control-language/press';
import {
  useToolbarKeyboardNavigation,
  type ToolbarNavigationOrientation,
  type UseToolbarKeyboardNavigationOptions,
} from '../floating-interactions/toolbar-navigation';
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

function cx(...classNames: Array<string | false | null | undefined>): string {
  return classNames.filter(Boolean).join(' ');
}

/** Adapts a delay accessory to the existing toolbar button size. */
export function ContentToolbarDelayIndicator({
  children,
  value,
  dataUi,
}: {
  children: ReactNode;
  value: number;
  dataUi?: string;
}) {
  return (
    <span
      className="sniptale-toolbar-delay"
      data-has-value={value > 0 ? 'true' : undefined}
      aria-hidden="true"
    >
      <span className="sniptale-toolbar-delay-icon">{children}</span>
      {value > 0 ? (
        <span className="sniptale-toolbar-delay-value" data-ui={dataUi}>
          {value}
        </span>
      ) : null}
    </span>
  );
}

export type ContentToolbarKeyboardNavigationOptions = Omit<
  UseToolbarKeyboardNavigationOptions,
  'containerRef' | 'enabled'
>;

export interface ContentToolbarShellProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  dragging?: boolean;
  dataUi?: string;
  keyboardNavigation?: boolean | ContentToolbarKeyboardNavigationOptions;
}

export const ContentToolbarShell = forwardRef<HTMLDivElement, ContentToolbarShellProps>(
  function ContentToolbarShell(
    {
      children,
      className,
      dragging = false,
      dataUi,
      keyboardNavigation = false,
      role,
      'aria-orientation': ariaOrientation,
      ...props
    },
    ref
  ) {
    const shellRef = useRef<HTMLDivElement | null>(null);
    const setNode = useCallback(
      (node: HTMLDivElement | null) => {
        shellRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );

    const keyboardConfig = typeof keyboardNavigation === 'object' ? keyboardNavigation : null;
    const keyboardEnabled = Boolean(keyboardNavigation);
    const resolvedOrientation: ToolbarNavigationOrientation =
      keyboardConfig?.orientation ?? (ariaOrientation === 'vertical' ? 'vertical' : 'horizontal');

    useToolbarKeyboardNavigation({
      containerRef: shellRef,
      enabled: keyboardEnabled,
      orientation: resolvedOrientation,
      ...(keyboardConfig?.itemSelector === undefined
        ? {}
        : { itemSelector: keyboardConfig.itemSelector }),
      ...(keyboardConfig?.loop === undefined ? {} : { loop: keyboardConfig.loop }),
      ...(keyboardConfig?.openTriggerOnArrow === undefined
        ? {}
        : { openTriggerOnArrow: keyboardConfig.openTriggerOnArrow }),
      ...(keyboardConfig?.onOpenTriggerMenu === undefined
        ? {}
        : { onOpenTriggerMenu: keyboardConfig.onOpenTriggerMenu }),
    });

    return (
      <div
        {...props}
        ref={setNode}
        role={role ?? (keyboardEnabled ? 'toolbar' : undefined)}
        aria-orientation={ariaOrientation ?? (keyboardEnabled ? resolvedOrientation : undefined)}
        data-ui={dataUi ?? 'shared.ui.content-toolbar'}
        className={cx(
          'sniptale-glass-toolbar',
          'sniptale-toolbar-root sniptale-toolbar',
          dragging && 'sniptale-toolbar-dragging',
          className
        )}
      >
        {children}
      </div>
    );
  }
);

export interface ContentToolbarDragHandleProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  dataUi?: string;
}

export const ContentToolbarDragHandle = forwardRef<HTMLDivElement, ContentToolbarDragHandleProps>(
  function ContentToolbarDragHandle({ children, className, dataUi, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        data-ui={dataUi ?? 'shared.ui.content-toolbar-drag-handle'}
        className={cx('sniptale-drag-handle', className)}
      >
        {children}
      </div>
    );
  }
);

export interface ContentToolbarGroupProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  utilities?: boolean;
  dataUi?: string;
}

export const ContentToolbarGroup = forwardRef<HTMLDivElement, ContentToolbarGroupProps>(
  function ContentToolbarGroup({ children, className, utilities = false, dataUi, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        data-ui={dataUi ?? 'shared.ui.content-toolbar-group'}
        className={cx('sniptale-group', utilities && 'sniptale-group-utilities', className)}
      >
        {children}
      </div>
    );
  }
);

export interface ContentToolbarDividerProps extends HTMLAttributes<HTMLDivElement> {
  dataUi?: string;
}

export const ContentToolbarDivider = forwardRef<HTMLDivElement, ContentToolbarDividerProps>(
  function ContentToolbarDivider({ className, dataUi, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        data-ui={dataUi ?? 'shared.ui.content-toolbar-divider'}
        className={cx('sniptale-glass-toolbar-divider', 'sniptale-divider', className)}
      />
    );
  }
);

export interface ContentToolbarSpacerProps extends HTMLAttributes<HTMLDivElement> {
  dataUi?: string;
}

export const ContentToolbarSpacer = forwardRef<HTMLDivElement, ContentToolbarSpacerProps>(
  function ContentToolbarSpacer({ className, dataUi, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        data-ui={dataUi ?? 'shared.ui.content-toolbar-spacer'}
        className={cx('sniptale-spacer', className)}
      />
    );
  }
);

export interface ContentToolbarButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  active?: boolean;
  menuIndicator?: boolean;
  tone?: 'default' | 'danger' | 'close' | 'utility' | 'outline' | 'property';
  size?: 'default' | 'compact' | 'narrow';
  dataUi?: string;
}

export const ContentToolbarButton = forwardRef<HTMLButtonElement, ContentToolbarButtonProps>(
  function ContentToolbarButton(
    {
      children,
      className,
      active = false,
      menuIndicator = false,
      tone = 'default',
      size = 'default',
      dataUi,
      title,
      'aria-label': ariaLabel,
      ...props
    },
    ref
  ) {
    const scoped = useContext(CommandPressScope);
    const press = useCommandPress({ ...props, enabled: scoped });
    const selected = active || props['aria-pressed'] === true || props['aria-pressed'] === 'true';
    const dataActive = selected ? 'true' : undefined;
    const resolvedAriaLabel = ariaLabel ?? (typeof title === 'string' ? title : undefined);

    return (
      <button
        {...props}
        {...press.props}
        data-command-press={scoped ? '' : undefined}
        data-command-property={scoped && tone === 'property' ? 'true' : undefined}
        data-pressing={press.pressed ? 'true' : undefined}
        data-command-chrome={
          scoped && (tone === 'utility' || tone === 'close') ? 'true' : undefined
        }
        ref={ref}
        title={typeof title === 'string' ? title : undefined}
        aria-label={resolvedAriaLabel}
        data-ui={dataUi ?? 'shared.ui.content-toolbar-button'}
        data-active={dataActive}
        data-menu-indicator={menuIndicator ? 'true' : undefined}
        className={cx(
          'sniptale-glass-toolbar-button',
          'sniptale-btn',
          selected &&
            tone !== 'utility' &&
            tone !== 'outline' &&
            tone !== 'close' &&
            tone !== 'property' &&
            'sniptale-glass-toolbar-button--active',
          tone === 'danger' && 'sniptale-glass-toolbar-button--danger',
          tone === 'danger' && 'sniptale-btn-danger',
          tone === 'close' && 'sniptale-btn-close',
          tone === 'default' && 'sniptale-toggle',
          (tone === 'utility' || tone === 'close') && 'sniptale-btn-utility',
          tone === 'outline' && 'sniptale-btn-outline',
          size === 'compact' && 'sniptale-btn-compact',
          size === 'narrow' && 'sniptale-btn-narrow',
          className
        )}
      >
        {scoped ? <span className="sniptale-command-content">{children}</span> : children}
      </button>
    );
  }
);
