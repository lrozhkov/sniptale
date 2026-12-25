import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Plus } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useGlassSelectDismiss } from '@sniptale/ui/glass-select/dismiss';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { useGuideMenuHover } from './menu-hover';
import { useGuideInsertLayout } from './insert-layout';

type InsertAction = {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  pressed?: boolean;
};

function useInsertDisclosure(disabled: boolean, width: number) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const focus = useRef<'first' | 'last' | 'trigger' | null>(null);
  const hoverSuppressed = useRef(false);
  const dismissedBounds = useRef<DOMRect[]>([]);
  const dismiss = useCallback((value: boolean) => {
    if (!value && (anchor.current?.matches(':hover') || row.current?.matches(':hover'))) {
      hoverSuppressed.current = true;
      dismissedBounds.current = [anchor.current, row.current]
        .filter((node): node is HTMLDivElement => node !== null)
        .map((node) => node.getBoundingClientRect());
    }
    setOpen(value);
  }, []);
  useEffect(() => {
    if (open || !hoverSuppressed.current) return;
    const releaseHover = (event: MouseEvent) => {
      if (
        hoverSuppressed.current &&
        dismissedBounds.current.every(
          (rect) =>
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
        )
      )
        hoverSuppressed.current = false;
    };
    document.addEventListener('mousemove', releaseHover, true);
    return () => document.removeEventListener('mousemove', releaseHover, true);
  }, [open]);
  const { cancel, enter, leave } = useGuideMenuHover(true, disabled, row, setOpen, true);
  const close = useCallback(
    (restore: boolean) => {
      cancel();
      focus.current = restore ? 'trigger' : null;
      dismiss(false);
    },
    [dismiss, cancel]
  );
  const setOpenFromDismiss = useCallback(
    (value: boolean) => {
      if (value) setOpen(true);
      else close(false);
    },
    [close]
  );
  useGlassSelectDismiss({
    isOpen: open,
    setIsOpen: setOpenFromDismiss,
    containerRef: anchor,
    menuRef: row,
    onEscapeDismiss: () => close(true),
  });
  const style = useGuideInsertLayout({
    open,
    anchorRef: anchor,
    menuRef: row,
    width,
    close: setOpenFromDismiss,
  });
  const focusRowEdge = (edge: 'first' | 'last') => {
    const buttons = [
      ...(row.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ];
    const target = edge === 'last' ? buttons.at(-1) : buttons[0];
    target?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (open && (focus.current === 'first' || focus.current === 'last'))
      focusRowEdge(focus.current);
    if (!open && focus.current === 'trigger') trigger.current?.focus({ preventScroll: true });
    focus.current = null;
  }, [open]);
  useEffect(() => {
    if (!disabled) return;
    cancel();
    hoverSuppressed.current = false;
    setOpen(false);
  }, [disabled, cancel]);
  function enterRow(edge: 'first' | 'last' = 'first') {
    if (disabled) return;
    cancel();
    if (open) focusRowEdge(edge);
    else {
      focus.current = edge;
      setOpen(true);
    }
  }
  const boundaryHover = {
    cancel,
    enter: () => {
      if (hoverSuppressed.current) return;
      if (document.activeElement === trigger.current) enterRow();
      else enter();
    },
    leave: () => {
      hoverSuppressed.current = false;
      leave();
    },
  };
  return { open, anchor, row, trigger, hover: boundaryHover, style, enterRow, close, setOpen };
}

/** Owns the trigger-to-icon-row interaction at one stable document insertion boundary. */
export function GuideInsertActions({
  label,
  icon,
  items,
  disabled,
}: {
  label: string;
  icon?: ReactNode;
  items: InsertAction[];
  disabled: boolean;
}) {
  const width = Math.max(136, 8 + items.length * 40);
  const ui = useInsertDisclosure(disabled, width);
  const id = useId();
  const theme = useResolvedPortalTheme(ui.anchor.current);
  const paper = ui.open && ui.anchor.current ? getComputedStyle(ui.anchor.current) : null;
  const menuStyle: CSSProperties = {
    ...ui.style,
    '--guide-paper':
      paper?.getPropertyValue('--guide-paper').trim() || 'var(--sniptale-color-surface-panel)',
    '--guide-ink':
      paper?.getPropertyValue('--guide-ink').trim() || 'var(--sniptale-color-text-primary)',
  } as CSSProperties;
  return (
    <div
      ref={ui.anchor}
      className="guide-action-menu-anchor guide-insert-anchor"
      style={{ width }}
      onMouseEnter={ui.hover.enter}
      onClick={(event) => {
        if (event.target instanceof Node && event.currentTarget.contains(event.target))
          ui.enterRow();
      }}
      data-insert-open={ui.open || undefined}
      onMouseLeave={ui.hover.leave}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (
          next instanceof Node &&
          (ui.anchor.current?.contains(next) || ui.row.current?.contains(next))
        )
          return;
        ui.close(false);
      }}
    >
      <ContentToolbarButton
        ref={ui.trigger}
        type="button"
        title={label}
        disabled={disabled}
        aria-expanded={ui.open}
        aria-controls={ui.open ? id : undefined}
        aria-hidden={ui.open || undefined}
        tabIndex={ui.open ? -1 : undefined}
        onKeyDown={(event) => {
          if (
            event.key !== 'ArrowDown' &&
            event.key !== 'ArrowRight' &&
            event.key !== 'ArrowUp' &&
            event.key !== 'ArrowLeft'
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          ui.enterRow(event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? 'last' : 'first');
        }}
      >
        {icon ?? <Plus size={16} aria-hidden="true" />}
      </ContentToolbarButton>
      {ui.open &&
        createPortal(
          <div
            ref={ui.row}
            id={id}
            data-theme={theme ?? undefined}
            className={[
              'sniptale-compact-workspace sniptale-scenario-workspace sniptale-ai-modal-root',
              'guide-action-menu guide-action-menu--insert',
            ].join(' ')}
            style={menuStyle}
            onMouseEnter={ui.hover.cancel}
            onMouseLeave={ui.hover.leave}
            onMouseDown={(event) => {
              if (event.target instanceof Element && !event.target.closest('button:not(:disabled)'))
                event.preventDefault();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                ui.close(true);
                return;
              }
              if (event.key === 'Tab') {
                if (ui.row.current) ui.row.current.hidden = true;
                if (ui.trigger.current) {
                  ui.trigger.current.removeAttribute('tabindex');
                  ui.trigger.current.focus({ preventScroll: true });
                }
                ui.close(false);
                return;
              }
              const buttons = [
                ...(ui.row.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ??
                  []),
              ];
              if (!buttons.length) return;
              if (event.key === 'Home') {
                event.preventDefault();
                event.stopPropagation();
                buttons[0]?.focus({ preventScroll: true });
                return;
              }
              if (event.key === 'End') {
                event.preventDefault();
                event.stopPropagation();
                buttons.at(-1)?.focus({ preventScroll: true });
                return;
              }
              if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              const current = buttons.findIndex((button) => button === event.target);
              const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
              const next =
                current === -1
                  ? forward
                    ? 0
                    : buttons.length - 1
                  : (current + (forward ? 1 : -1) + buttons.length) % buttons.length;
              buttons[next]?.focus({ preventScroll: true });
            }}
          >
            <div role="group" aria-label={label} className="guide-insert-actions">
              {items.map((item) => (
                <ContentToolbarButton
                  key={item.label}
                  type="button"
                  title={item.label}
                  aria-pressed={item.pressed}
                  disabled={item.disabled ?? false}
                  onClick={(event) => {
                    ui.close(event.detail === 0);
                    item.onSelect();
                  }}
                >
                  {item.icon}
                </ContentToolbarButton>
              ))}
            </div>
          </div>,
          resolveThemeSafePortalTarget(ui.anchor.current)
        )}
    </div>
  );
}
