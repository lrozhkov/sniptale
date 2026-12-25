import { ArrowRight } from 'lucide-react';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  ProductDropdownDivider,
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import { useGlassSelectOverlay } from '@sniptale/ui/glass-select/overlay-state';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { useGuideMenuHover } from './menu-hover';

type GuideMenuItem = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  accent?: boolean;
  navigate?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  dividerBefore?: boolean;
  opensDialog?: boolean | undefined;
  section?: string;
};

function GuideMenuItems({
  label,
  items,
  close,
  primary,
}: {
  primary: boolean;
  label: string;
  items: GuideMenuItem[];
  close: (restoreFocus?: boolean) => void;
}) {
  return (
    <ProductDropdownMenu
      variant="commands"
      role={primary ? 'menu' : 'group'}
      aria-label={label}
      style={{ maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
    >
      {items.map((item, index) => {
        const showDivider =
          !item.section &&
          index > 0 &&
          (item.dividerBefore === true ||
            (Boolean(item.danger) && !items[index - 1]?.danger && item.dividerBefore !== false));
        return (
          <Fragment key={item.label}>
            {item.section ? (
              <ProductDropdownSectionLabel>{item.section}</ProductDropdownSectionLabel>
            ) : showDivider ? (
              <ProductDropdownDivider />
            ) : null}
            <GuideMenuCommand primary={primary} item={item} close={close} />
          </Fragment>
        );
      })}
    </ProductDropdownMenu>
  );
}

function GuideMenuCommand({
  item,
  close,
  primary,
}: {
  primary: boolean;
  item: GuideMenuItem;
  close: (restoreFocus?: boolean) => void;
}) {
  const press = useCommandPress({
    disabled: item.disabled,
    onClick: () => {
      close(!item.opensDialog);
      item.onSelect();
    },
  });
  return (
    <button
      type="button"
      {...press.props}
      role={primary ? 'menuitem' : undefined}
      disabled={item.disabled ?? false}
      aria-pressed={item.pressed}
      data-accent={item.accent || undefined}
      data-navigate={item.navigate || undefined}
      className={`sniptale-dropdown-item${item.danger ? ' danger' : ''}`}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
    >
      <span className="sniptale-command-content guide-action-menu-content">
        {item.icon ? (
          <span className="guide-action-menu-icon" aria-hidden="true">
            {item.icon}
          </span>
        ) : null}
        <span className="guide-action-menu-label">{item.label}</span>
        {item.navigate && <ArrowRight size={15} aria-hidden="true" />}
      </span>
    </button>
  );
}

function focusMenuEdge(menu: HTMLDivElement | null, edge: 'first' | 'last') {
  const buttons = [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  const target = edge === 'last' ? buttons.at(-1) : buttons[0];
  target?.focus({ preventScroll: true });
}

/** Owns a compact command disclosure with shared placement, dismissal and theme surfaces. */
export function GuideActionMenu({
  label,
  icon,
  items,
  disabled = false,
  tone = 'default',
  openOnHover = false,
  triggerRef,
  primary = false,
}: {
  label: string;
  icon: ReactNode;
  items: GuideMenuItem[];
  disabled?: boolean;
  tone?: 'default' | 'utility';
  openOnHover?: boolean;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  primary?: boolean | undefined;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const setTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      trigger.current = node;
      if (typeof triggerRef === 'function') triggerRef(node);
      else if (triggerRef && 'current' in triggerRef)
        (triggerRef as { current: HTMLButtonElement | null }).current = node;
    },
    [triggerRef]
  );
  const focusEdge = useRef<'first' | 'last' | null>(null);
  const id = useId();
  const theme = useResolvedPortalTheme(containerRef.current);
  const { cancel, enter, leave } = useGuideMenuHover(openOnHover, disabled, menuRef, setOpen);
  const close = useCallback(
    (restoreFocus = true) => {
      cancel();
      setOpen(false);
      if (restoreFocus) trigger.current?.focus({ preventScroll: true });
    },
    [cancel]
  );
  const setOpenFromOverlay = useCallback(
    (value: boolean | ((current: boolean) => boolean)) => {
      cancel();
      setOpen(value);
    },
    [cancel]
  );
  const { portalStyle, menuPosition } = useGlassSelectOverlay({
    portal: true,
    isOpen: open,
    setIsOpen: setOpenFromOverlay,
    containerRef,
    menuRef,
    menuWidth: 232,
    onEscapeDismiss: () => close(true),
  });
  useEffect(() => {
    if (open && focusEdge.current) focusMenuEdge(menuRef.current, focusEdge.current);
    focusEdge.current = null;
  }, [open]);
  useEffect(() => {
    if (disabled) close(false);
  }, [close, disabled]);
  return (
    <div
      ref={containerRef}
      className="guide-action-menu-anchor"
      onMouseLeave={leave}
      onBlurCapture={(event) => {
        if (!open) return;
        const next = event.relatedTarget;
        if (
          next instanceof Node &&
          (containerRef.current?.contains(next) || menuRef.current?.contains(next))
        )
          return;
        close(false);
      }}
    >
      <ContentToolbarButton
        ref={setTrigger}
        tone={tone}
        type="button"
        title={label}
        data-primary-menu={primary ? '' : undefined}
        aria-haspopup={primary ? 'menu' : undefined}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onMouseEnter={enter}
        onClick={() => {
          cancel();
          focusEdge.current = 'first';
          if (open && openOnHover) {
            focusMenuEdge(menuRef.current, 'first');
            return;
          }
          setOpen((value) => (openOnHover ? true : !value));
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          cancel();
          const edge = event.key === 'ArrowUp' ? 'last' : 'first';
          if (open) {
            focusMenuEdge(menuRef.current, edge);
            return;
          }
          focusEdge.current = edge;
          setOpen(true);
        }}
      >
        {icon}
      </ContentToolbarButton>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={id}
            data-theme={theme ?? undefined}
            data-placement={menuPosition}
            className={[
              'sniptale-compact-workspace sniptale-scenario-workspace sniptale-ai-modal-root',
              'guide-action-menu',
            ].join(' ')}
            style={portalStyle}
            onMouseEnter={cancel}
            onMouseLeave={leave}
            onMouseDown={(event) => {
              if (event.target instanceof Element && !event.target.closest('button:not(:disabled)'))
                event.preventDefault();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                close();
                return;
              }
              if (event.key === 'Tab') {
                if (menuRef.current) menuRef.current.hidden = true;
                close(true);
                return;
              }
              const buttons = [
                ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ??
                  []),
              ];
              if (!buttons.length) return;
              const current = buttons.findIndex((button) => button === document.activeElement);
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                const next =
                  current === -1
                    ? event.key === 'ArrowUp'
                      ? buttons.length - 1
                      : 0
                    : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
                      buttons.length;
                buttons[next]?.focus();
              } else if (event.key === 'Home') {
                event.preventDefault();
                event.stopPropagation();
                buttons[0]?.focus();
              } else if (event.key === 'End') {
                event.preventDefault();
                event.stopPropagation();
                buttons.at(-1)?.focus();
              }
            }}
          >
            <GuideMenuItems primary={primary} label={label} items={items} close={close} />
          </div>,
          resolveThemeSafePortalTarget(containerRef.current)
        )}
    </div>
  );
}
