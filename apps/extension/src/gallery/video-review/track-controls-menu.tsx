import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import { ProductDropdownItem, ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewCompactTrackButtonClassName } from './controls';

type TrackMenuCommand = {
  label: string;
  icon: LucideIcon;
  run(): void;
  disabled?: boolean;
  restoreFocus?: boolean;
};

function menuButtons(menu: HTMLElement | null) {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
}

function followMenuKey(event: KeyboardEvent<HTMLDivElement>, buttons: HTMLButtonElement[]) {
  const current = buttons.findIndex((button) => button === document.activeElement);
  const next: Partial<Record<string, number>> = {
    ArrowDown: (current + 1) % buttons.length,
    ArrowUp: (current + buttons.length - 1) % buttons.length,
    Home: 0,
    End: buttons.length - 1,
  };
  const index = next[event.key];
  if (index === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  buttons[index]?.focus({ preventScroll: true });
}

/** Owns the compact track commands' placement, dismissal and keyboard focus. */
export function ReviewTrackControlsMenu(props: {
  busy: boolean;
  items: readonly (TrackMenuCommand | undefined)[];
}) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const enterLast = useRef(false);
  const [requested, setRequested] = useState(false);
  const open = requested && !props.busy;
  const label = translate('gallery.videoReview.moreActions');
  const theme = useResolvedPortalTheme(anchor.current);
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: open,
    containerRef: anchor,
    menuRef: menu,
    menuWidth: 268,
  });
  const close = (restoreFocus = true) => {
    setRequested(false);
    if (restoreFocus) anchor.current?.querySelector('button')?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (props.busy) setRequested(false);
  }, [props.busy]);
  useEffect(() => {
    if (!open) return;
    const buttons = menuButtons(menu.current);
    (enterLast.current ? buttons.at(-1) : buttons[0])?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (
        !isComposedEventWithinElement(event, anchor.current) &&
        !isComposedEventWithinElement(event, menu.current)
      )
        setRequested(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  return (
    <div ref={anchor} className="shrink-0">
      <ReviewButton
        data-ui="gallery.videoReview.trackControlsMore"
        data-local-space-activation="true"
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={`${reviewCompactTrackButtonClassName} !h-6 !min-h-6 !w-6 !px-1`}
        onClick={() => {
          enterLast.current = false;
          setRequested((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          enterLast.current = event.key === 'ArrowUp';
          setRequested(true);
        }}
      >
        <MoreHorizontal size={14} aria-hidden />
      </ReviewButton>
      {open
        ? createPortal(
            <div
              ref={menu}
              data-floating-ui-root="true"
              data-theme={theme ?? undefined}
              style={{ ...portalStyle, colorScheme: theme ?? undefined }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' || event.key === 'Tab') {
                  if (event.key === 'Escape') event.preventDefault();
                  event.stopPropagation();
                  close();
                  return;
                }
                followMenuKey(event, menuButtons(menu.current));
              }}
            >
              <ProductDropdownMenu
                id={id}
                className="review-utility-menu"
                role="menu"
                aria-label={label}
                data-ui="gallery.videoReview.trackControlsMenu"
                style={{ position: 'relative', top: 'auto', left: 'auto', width: '100%' }}
              >
                {props.items.map((command) =>
                  command ? (
                    <ProductDropdownItem
                      key={command.label}
                      role="menuitem"
                      disabled={command.disabled ?? false}
                      onClick={() => {
                        close(command.restoreFocus);
                        command.run();
                      }}
                    >
                      <command.icon size={16} aria-hidden />
                      {command.label}
                    </ProductDropdownItem>
                  ) : null
                )}
              </ProductDropdownMenu>
            </div>,
            resolveThemeSafePortalTarget(anchor.current)
          )
        : null}
    </div>
  );
}
