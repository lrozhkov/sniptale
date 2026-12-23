import { Check, MoreHorizontal, Plus, type LucideIcon } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useImperativeHandle,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import {
  ProductDropdownItem,
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewCompactTrackButtonClassName } from './controls';

export type TrackMenuCommand = {
  preview?: (event: { currentTarget: HTMLElement }) => void;
  label: string;
  section?: string;
  shortcut?: string;
  checked?: boolean;
  icon: LucideIcon;
  run(onSettlement?: (settlement: PromiseLike<unknown>) => void): void | PromiseLike<unknown>;
  disabled?: boolean;
  restoreFocus?: boolean;
};

type TrackMenuDismissReason = 'outside-pointer' | 'escape' | 'tab' | 'empty';

type TrackMenuActivate = (
  trigger: HTMLButtonElement | null
) => ((settlement: PromiseLike<unknown>) => void) | void;

function menuButtons(menu: HTMLElement | null) {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
}

function activeElementFor(node: Node | null) {
  const root = node?.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : document.activeElement;
}

function isLostOrWithinMenu(active: Element | null, menu: HTMLElement | null) {
  return (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    (active instanceof Node && !!menu?.contains(active))
  );
}

function followMenuKey(event: KeyboardEvent<HTMLDivElement>, buttons: HTMLButtonElement[]) {
  if (!buttons.length) return;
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

/** Shared portaled dropdown primitive for compact track gutter menus. */
export function ReviewTrackControlsDropdown(props: {
  busy: boolean;
  disabled?: boolean | undefined;
  label: string;
  triggerDataUi?: string;
  contextTrigger?: {
    anchor: RefObject<HTMLDivElement | null>;
    open: RefObject<(() => void) | null>;
  };
  menuDataUi: string;
  icon: LucideIcon;
  items: readonly (TrackMenuCommand | undefined)[];
  onItemActivate?: TrackMenuActivate | undefined;
  onFocusOwner?: ((trigger: HTMLButtonElement | null) => void) | undefined;
  onOpenMenu?: ((trigger: HTMLButtonElement | null) => void) | undefined;
  onDismiss?: ((reason: TrackMenuDismissReason) => void) | undefined;
}) {
  const id = useId();
  const ownAnchor = useRef<HTMLDivElement>(null);
  const anchor = props.contextTrigger?.anchor ?? ownAnchor;
  const menu = useRef<HTMLDivElement>(null);
  const enterLast = useRef(false);
  const wasOpen = useRef(false);
  const menuOwnedFocus = useRef(false);
  const focusedIndex = useRef(0);
  const onFocusOwnerRef = useRef(props.onFocusOwner);
  onFocusOwnerRef.current = props.onFocusOwner;
  const onDismissRef = useRef(props.onDismiss);
  onDismissRef.current = props.onDismiss;
  const [requested, setRequested] = useState(false);
  const blocked = props.busy || !!props.disabled;
  const open = requested && !blocked;
  const theme = useResolvedPortalTheme(anchor.current);
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: open,
    containerRef: anchor,
    menuRef: menu,
    menuWidth: props.items.some((item) => item?.section) ? 296 : 268,
    avoidTriggerOverlap: true,
  });
  const { onOpenMenu } = props;
  const close = useCallback(
    (restoreFocus = true) => {
      menuOwnedFocus.current = false;
      setRequested(false);
      if (restoreFocus) anchor.current?.querySelector('button')?.focus({ preventScroll: true });
    },
    [anchor]
  );
  useEffect(() => {
    if (blocked) setRequested(false);
  }, [blocked]);
  useLayoutEffect(() => {
    if (!open) {
      wasOpen.current = false;
      menuOwnedFocus.current = false;
      focusedIndex.current = 0;
      return;
    }
    const buttons = menuButtons(menu.current);
    if (!wasOpen.current) {
      wasOpen.current = true;
      if (!buttons.length) {
        close();
        onDismissRef.current?.('empty');
        return;
      }
      const index = enterLast.current ? buttons.length - 1 : 0;
      const target = buttons[index];
      onOpenMenu?.(anchor.current?.querySelector('button') ?? null);
      menuOwnedFocus.current = true;
      focusedIndex.current = index;
      target?.focus({ preventScroll: true });
      if (target && activeElementFor(menu.current) === target) {
        onFocusOwnerRef.current?.(anchor.current?.querySelector('button') ?? null);
      }
      return;
    }
    const active = activeElementFor(menu.current);
    const activeIndex = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
    if (activeIndex !== -1) {
      menuOwnedFocus.current = true;
      focusedIndex.current = activeIndex;
      return;
    }
    if (!menuOwnedFocus.current) return;
    if (!isLostOrWithinMenu(active, menu.current)) {
      menuOwnedFocus.current = false;
      return;
    }
    if (!buttons.length) {
      close();
      onDismissRef.current?.('empty');
      return;
    }
    const nextIndex = Math.min(focusedIndex.current, buttons.length - 1);
    focusedIndex.current = nextIndex;
    buttons[nextIndex]?.focus({ preventScroll: true });
  }, [open, props.items, onOpenMenu, anchor, close]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (
        !isComposedEventWithinElement(event, anchor.current) &&
        !isComposedEventWithinElement(event, menu.current)
      ) {
        menuOwnedFocus.current = false;
        setRequested(false);
        onDismissRef.current?.('outside-pointer');
      }
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, anchor]);
  useImperativeHandle(
    props.contextTrigger?.open,
    () => () => {
      if (!blocked) setRequested(true);
    },
    [blocked]
  );
  const Icon = props.icon;
  return (
    <div ref={ownAnchor} className="shrink-0">
      {!props.contextTrigger && (
        <ReviewButton
          data-ui={props.triggerDataUi}
          data-local-space-activation="true"
          label={props.label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={props.disabled}
          className={`${reviewCompactTrackButtonClassName} !h-6 !min-h-6 !w-6 !px-1`}
          onClick={() => {
            enterLast.current = false;
            setRequested((value) => !value);
          }}
          onFocus={(event) => {
            if (!open) props.onFocusOwner?.(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (blocked) return;
            if (open && (event.key === 'Escape' || event.key === 'Tab')) {
              if (event.key === 'Escape') event.preventDefault();
              event.stopPropagation();
              close(event.key === 'Escape');
              props.onDismiss?.(event.key === 'Escape' ? 'escape' : 'tab');
              return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            event.stopPropagation();
            enterLast.current = event.key === 'ArrowUp';
            if (open) {
              const buttons = menuButtons(menu.current);
              if (!buttons.length) {
                close();
                props.onDismiss?.('empty');
                return;
              }
              const index = enterLast.current ? buttons.length - 1 : 0;
              menuOwnedFocus.current = true;
              focusedIndex.current = index;
              buttons[index]?.focus({ preventScroll: true });
              return;
            }
            setRequested(true);
          }}
        >
          <Icon size={14} aria-hidden />
        </ReviewButton>
      )}
      {open
        ? createPortal(
            <div
              ref={menu}
              onPointerOver={(event) => {
                const button =
                  event.target instanceof Element ? event.target.closest('button') : null;
                if (
                  !button ||
                  button.disabled ||
                  (event.relatedTarget instanceof Node && button.contains(event.relatedTarget))
                )
                  return;
                const index = Array.from(
                  event.currentTarget.querySelectorAll('button[role^="menuitem"]')
                ).indexOf(button);
                props.items.filter(Boolean)[index]?.preview?.({ currentTarget: button });
              }}
              data-floating-ui-root="true"
              data-theme={theme ?? undefined}
              style={{ ...portalStyle, colorScheme: theme ?? undefined }}
              onFocus={(event) => {
                const buttons = menuButtons(menu.current);
                const index =
                  event.target instanceof HTMLButtonElement ? buttons.indexOf(event.target) : -1;
                if (index !== -1) {
                  menuOwnedFocus.current = true;
                  focusedIndex.current = index;
                  const button = buttons[index]!;
                  const all = Array.from(
                    event.currentTarget.querySelectorAll('button[role^="menuitem"]')
                  );
                  props.items
                    .filter(Boolean)
                    [all.indexOf(button)]?.preview?.({ currentTarget: button });
                  props.onFocusOwner?.(anchor.current?.querySelector('button') ?? null);
                }
              }}
              onBlur={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  !menu.current?.contains(event.relatedTarget)
                ) {
                  menuOwnedFocus.current = false;
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' || event.key === 'Tab') {
                  if (event.key === 'Escape') event.preventDefault();
                  event.stopPropagation();
                  close();
                  props.onDismiss?.(event.key === 'Escape' ? 'escape' : 'tab');
                  return;
                }
                followMenuKey(event, menuButtons(menu.current));
              }}
            >
              <ProductDropdownMenu
                id={id}
                className="review-utility-menu review-track-menu"
                role="menu"
                aria-label={props.label}
                data-ui={props.menuDataUi}
                style={{ position: 'relative', top: 'auto', left: 'auto', width: '100%' }}
              >
                {props.items.map((command) =>
                  command ? (
                    <Fragment key={command.label}>
                      {command.section && (
                        <ProductDropdownSectionLabel className="review-menu-section">
                          {command.section}
                        </ProductDropdownSectionLabel>
                      )}
                      <ProductDropdownItem
                        role={command.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                        aria-checked={command.checked}
                        aria-keyshortcuts={command.shortcut}
                        disabled={command.disabled ?? false}
                        onClick={() => {
                          const trigger = anchor.current?.querySelector('button') ?? null;
                          if (command.checked !== undefined) {
                            command.run();
                            return;
                          }
                          close(command.restoreFocus);
                          let tracked = false;
                          const rawTrack = props.onItemActivate?.(trigger) ?? undefined;
                          const trackSettlement = rawTrack
                            ? (settlement: PromiseLike<unknown>) => {
                                if (tracked) return;
                                tracked = true;
                                rawTrack(settlement);
                              }
                            : undefined;
                          const result = command.run(trackSettlement);
                          if (result && typeof result.then === 'function')
                            trackSettlement?.(result);
                        }}
                      >
                        <command.icon size={16} aria-hidden />
                        {command.label}
                        {command.shortcut && (
                          <kbd className="ml-auto text-xs opacity-70">{command.shortcut}</kbd>
                        )}
                        {command.checked && <Check size={14} className="ml-auto" aria-hidden />}
                      </ProductDropdownItem>
                    </Fragment>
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

/** Owns the compact track commands' placement, dismissal and keyboard focus. */
export function ReviewTrackControlsMenu(props: {
  busy: boolean;
  items: readonly (TrackMenuCommand | undefined)[];
}) {
  return (
    <ReviewTrackControlsDropdown
      busy={props.busy}
      label={translate('gallery.videoReview.moreActions')}
      triggerDataUi="gallery.videoReview.trackControlsMore"
      menuDataUi="gallery.videoReview.trackControlsMenu"
      icon={MoreHorizontal}
      items={props.items}
    />
  );
}

/** Lists excluded available tracks for one-step re-enable from the track gutter. */
export function ReviewTrackControlsAddMenu(props: {
  busy: boolean;
  disabled?: boolean | undefined;
  items: readonly TrackMenuCommand[];
  onItemActivate?: TrackMenuActivate | undefined;
  onFocusOwner?: ((trigger: HTMLButtonElement | null) => void) | undefined;
  onDismiss?: ((reason: TrackMenuDismissReason) => void) | undefined;
}) {
  return (
    <ReviewTrackControlsDropdown
      busy={props.busy}
      disabled={props.disabled}
      label={translate('gallery.videoReview.enableTrack')}
      triggerDataUi="gallery.videoReview.trackControlsAdd"
      menuDataUi="gallery.videoReview.trackControlsAddMenu"
      icon={Plus}
      items={props.items}
      onItemActivate={props.onItemActivate}
      onFocusOwner={props.onFocusOwner}
      onDismiss={props.onDismiss}
    />
  );
}
