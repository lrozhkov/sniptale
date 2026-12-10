import {
  useEffect,
  useRef,
  type CSSProperties,
  type FocusEventHandler,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import {
  focusFirstMenuItem,
  isKeyboardInputModalityActive,
  useMenuKeyboardNavigation,
} from '../../floating-interactions/toolbar-navigation';
import { useFloatingSurfaceWheelContainment } from '../../floating-interactions/wheel';

export type ProductToolbarMenuPlacement = 'down' | 'up' | 'side';
export type ProductToolbarMenuListRole = 'menu' | 'group' | 'dialog';
export type ProductToolbarMenuItemRole = 'menuitem' | 'menuitemradio' | 'menuitemcheckbox';

export interface ProductToolbarMenuProps {
  children: ReactNode;
  title?: ReactNode;
  className?: string;
  style?: CSSProperties;
  compact?: boolean;
  placement?: ProductToolbarMenuPlacement;
  variant?: 'default' | 'viewport' | 'capture' | 'drawing';
  ariaLabel?: string;
  ariaLabelledBy?: string;
  listRole?: ProductToolbarMenuListRole;
  enableKeyboardNavigation?: boolean;
  autoFocusFirst?: boolean;
  onTabOut?: (event: KeyboardEvent) => void;
}

export interface ProductToolbarMenuItemProps {
  children: ReactNode;
  className?: string;
  dataUi?: string;
  ariaChecked?: boolean;
  ariaDescribedBy?: string;
  ariaDisabled?: boolean;
  ariaPressed?: boolean;
  disabled?: boolean;
  role?: ProductToolbarMenuItemRole;
  selected?: boolean;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onMouseDown?: MouseEventHandler<HTMLButtonElement>;
  onMouseEnter?: MouseEventHandler<HTMLButtonElement>;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  type?: 'button' | 'submit' | 'reset';
}

export interface ProductToolbarMenuItemCopyProps {
  label: ReactNode;
  hint?: ReactNode;
  showHintInCompact?: boolean;
}

export interface ProductToolbarMenuBadgeProps {
  children: ReactNode;
  className?: string;
}

export interface ProductToolbarMenuGroupLabelProps {
  children: ReactNode;
}

export interface ProductToolbarMenuGroupCopyProps {
  hint?: ReactNode;
  label: ReactNode;
}

/**
 * Canonical toolbar popover menu used for viewport and capture quick-switch flows.
 */
export function ProductToolbarMenu({
  children,
  title,
  className = '',
  style,
  compact = false,
  placement = 'down',
  variant = 'default',
  ariaLabel,
  ariaLabelledBy,
  listRole = 'menu',
  enableKeyboardNavigation = true,
  autoFocusFirst,
  onTabOut,
}: ProductToolbarMenuProps) {
  const menuRef = useFloatingSurfaceWheelContainment<HTMLDivElement>();
  const listRef = useRef<HTMLDivElement | null>(null);
  useMenuKeyboardNavigation({
    containerRef: listRef,
    enabled: enableKeyboardNavigation && listRole === 'menu',
    ...(onTabOut === undefined ? {} : { onTabOut }),
  });

  useEffect(() => {
    const list = listRef.current;
    if (!enableKeyboardNavigation || listRole !== 'menu' || autoFocusFirst === false || !list) {
      return;
    }
    if (autoFocusFirst === true || isKeyboardInputModalityActive(list)) {
      focusFirstMenuItem(list);
    }
  }, [autoFocusFirst, enableKeyboardNavigation, listRole]);

  const resolvedClassName = [
    'sniptale-popover-menu',
    'sniptale-toolbar-menu',
    compact ? 'sniptale-toolbar-menu--compact' : '',
    placement === 'up' ? 'sniptale-popover-up' : '',
    placement === 'side' ? 'sniptale-popover-side' : '',
    variant === 'viewport' ? 'sniptale-viewport-menu' : '',
    variant === 'capture' ? 'sniptale-capture-menu' : '',
    variant === 'drawing' ? 'sniptale-drawing-options-menu' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={menuRef}
      className={resolvedClassName}
      style={style}
      data-sniptale-activation-bridge="defer"
    >
      {title ? <div className="sniptale-toolbar-menu-title">{title}</div> : null}
      <div
        ref={listRef}
        className="sniptale-toolbar-menu-list"
        role={listRole}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
      >
        {children}
      </div>
    </div>
  );
}

export function ProductToolbarMenuItem({
  children,
  className = '',
  dataUi,
  ariaChecked,
  ariaDescribedBy,
  ariaDisabled = false,
  ariaPressed,
  disabled = false,
  role,
  selected,
  onFocus,
  onMouseDown,
  onMouseEnter,
  onClick,
  type = 'button',
}: ProductToolbarMenuItemProps) {
  const isSelectableRadio = selected !== undefined && ariaPressed === undefined;
  const resolvedRole: ProductToolbarMenuItemRole =
    role ?? (ariaChecked !== undefined || isSelectableRadio ? 'menuitemradio' : 'menuitem');
  const resolvedAriaChecked =
    resolvedRole === 'menuitemradio' || resolvedRole === 'menuitemcheckbox'
      ? (ariaChecked ?? Boolean(selected))
      : undefined;

  const resolvedClassName = [
    'sniptale-popover-item',
    'sniptale-toolbar-menu-item',
    selected ? 'sniptale-popover-item-selected' : '',
    disabled || ariaDisabled ? 'opacity-50 cursor-not-allowed' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      role={resolvedRole}
      data-ui={dataUi}
      aria-checked={resolvedAriaChecked}
      aria-describedby={ariaDescribedBy}
      aria-disabled={ariaDisabled || undefined}
      aria-pressed={ariaPressed}
      disabled={disabled}
      className={resolvedClassName}
      onFocus={onFocus}
      onMouseDown={onMouseDown}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function ProductToolbarMenuGroupLabel({ children }: ProductToolbarMenuGroupLabelProps) {
  return <div className="sniptale-toolbar-menu-title">{children}</div>;
}

export function ProductToolbarMenuGroupCopy({ hint, label }: ProductToolbarMenuGroupCopyProps) {
  return (
    <span className="sniptale-toolbar-menu-group-copy">
      <span>{label}</span>
      {hint ? <span className="sniptale-toolbar-menu-group-hint">{hint}</span> : null}
    </span>
  );
}

export function ProductToolbarMenuItemMeta({ children }: { children: ReactNode }) {
  return <span className="sniptale-toolbar-menu-item-meta">{children}</span>;
}

export function ProductToolbarMenuDetail({ children, id }: { children: ReactNode; id: string }) {
  return (
    <div id={id} className="sniptale-toolbar-menu-detail" role="status">
      {children}
    </div>
  );
}

export function ProductToolbarMenuItemCopy({
  label,
  hint,
  showHintInCompact = false,
}: ProductToolbarMenuItemCopyProps) {
  return (
    <span className="sniptale-toolbar-menu-item-copy">
      <span className="sniptale-toolbar-menu-item-label">{label}</span>
      {hint ? (
        <span
          className={[
            'sniptale-toolbar-menu-item-hint',
            showHintInCompact ? 'sniptale-toolbar-menu-item-hint--show-compact' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {hint}
        </span>
      ) : null}
    </span>
  );
}

export function ProductToolbarMenuBadge({
  children,
  className = '',
}: ProductToolbarMenuBadgeProps) {
  return (
    <span className={['sniptale-toolbar-menu-item-badge', className].filter(Boolean).join(' ')}>
      {children}
    </span>
  );
}

export function ProductToolbarMenuDivider() {
  return <div className="sniptale-popover-divider" />;
}
