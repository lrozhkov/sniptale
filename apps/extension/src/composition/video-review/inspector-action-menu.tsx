import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../frame-annotation-controls/popover/hooks';
import { translate } from '../../platform/i18n';

/** Authored commands stay mounted while the header owns menu dismissal and focus. */
export function ReviewInspectorActionMenu({
  onHost,
  scope,
  disabled = false,
  templates,
}: {
  onHost?(host: HTMLDivElement | null): void;
  templates?: {
    label: string;
    icon: ReactNode;
    children: ReactNode;
    trigger: RefObject<HTMLButtonElement | null>;
    level: string;
    reset(): void;
  };
  scope: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const focusOwner = useFloatingFocusOwner();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const fallbackTrigger = useRef<HTMLButtonElement>(null);
  const trigger = templates?.trigger ?? fallbackTrigger;
  const level = templates?.level;
  const reset = templates?.reset;
  const label = templates?.label ?? translate('gallery.videoReview.actionActions');
  const menu = useRef<HTMLDivElement>(null);
  const branchIndex = useRef(0);
  useEffect(() => setOpen(false), [scope]);
  useEffect(() => {
    if (!open) return;
    const buttons = () => [
      ...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ];
    const close = (restore = true, mode?: 'pointer' | 'keyboard') => {
      setOpen(false);
      reset?.();
      if (restore) {
        restoreFloatingFocus(trigger.current, focusOwner, mode ? { mode } : undefined);
      }
    };
    const items = buttons();
    const initial = items.at(level ? 0 : branchIndex.current) ?? items[0];
    if (initial) restoreFloatingFocus(initial, focusOwner, { preventScroll: false });
    const outside = (event: PointerEvent) => {
      if (!isComposedEventWithinElement(event, root.current)) close(false);
    };
    const focusOutside = (event: FocusEvent) => {
      if (level === '' && event.target instanceof HTMLButtonElement) {
        const index = items.indexOf(event.target);
        if (index >= 0) branchIndex.current = index;
      }
      if (event.target instanceof Node && root.current && !root.current.contains(event.target)) {
        close(false);
      }
    };
    const panel = menu.current;
    const key = (event: KeyboardEvent) => {
      if (level && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
        event.preventDefault();
        event.stopPropagation();
        reset?.();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (event.key === 'Tab') {
        // Hide the menu before the browser computes the next Tab stop from the trigger.
        if (panel) {
          panel.hidden = true;
          panel.style.display = 'none';
        }
        close(true, 'keyboard');
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const items = buttons();
        const current = items.findIndex((button) => button === document.activeElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    };
    const activate = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('button[aria-haspopup="menu"]'))
        return;
      if (event.target instanceof Element && event.target.closest('button:not(:disabled)')) {
        close(true, event.detail === 0 ? 'keyboard' : 'pointer');
      }
    };
    // Authored commands are React portals; native listeners follow their actual menu placement.
    document.addEventListener('keydown', key, true);
    document.addEventListener('focusin', focusOutside, true);
    if (level === undefined) panel?.addEventListener('click', activate);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', focusOutside, true);
      document.removeEventListener('keydown', key, true);
      panel?.removeEventListener('click', activate);
    };
  }, [open, focusOwner, level, reset, trigger]);
  return (
    <div ref={root} className="review-inspector-action-menu-root relative shrink-0">
      <ContentToolbarButton
        ref={trigger}
        tone="utility"
        size="compact"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        dataUi={
          templates
            ? 'gallery.videoReview.templateMenuTrigger'
            : 'gallery.videoReview.inspectorActionMenuTrigger'
        }
        onClick={() => {
          branchIndex.current = 0;
          reset?.();
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          branchIndex.current = event.key === 'ArrowUp' ? -1 : 0;
          setOpen(true);
        }}
      >
        {templates?.icon ?? <MoreHorizontal size={16} aria-hidden="true" />}
      </ContentToolbarButton>
      <div ref={menu} hidden={!open} style={{ display: open ? undefined : 'none' }}>
        <ProductDropdownMenu
          id={id}
          role="menu"
          aria-label={label}
          className="review-inspector-action-menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            right: 0,
            left: 'auto',
            width: 248,
            maxWidth: 'calc(100vw - 24px)',
            maxHeight: 'min(60vh, 320px)',
            overflowY: 'auto',
            zIndex: 60,
          }}
        >
          <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
            {templates ? (
              <div
                className="review-template-menu"
                data-ui="gallery.videoReview.templateMenu"
                onClick={(event) => {
                  // Collapse only after React delivers the command to the active submenu.
                  if (!(event.target instanceof Element)) return;
                  const button = event.target.closest('button:not(:disabled)');
                  if (!button || button.getAttribute('aria-haspopup') === 'menu') return;
                  setOpen(false);
                  reset?.();
                  restoreFloatingFocus(trigger.current, focusOwner, {
                    mode: event.detail === 0 ? 'keyboard' : 'pointer',
                  });
                }}
              >
                {open && templates.children}
              </div>
            ) : (
              <div ref={onHost} data-ui="gallery.videoReview.inspectorActionMenu" />
            )}
          </fieldset>
        </ProductDropdownMenu>
      </div>
    </div>
  );
}
