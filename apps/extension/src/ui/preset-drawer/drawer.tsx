import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ComponentType,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, LayoutGrid, Plus } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../platform/i18n';
import { PreviewNumericIdleEscapeContext } from '../compact-inspector-controls/numeric-preview';
import {
  TextWithOverflowHint,
  useOverflowHintScope,
} from '../compact-inspector-controls/overflow-hint';
import { ReviewPresetDrawerList, type ReviewPresetOption } from './list';
import './preset-drawer.css';

type DrawerHeaderCommands = {
  headerActions?: ReactNode;
  sectionHeaderActions?: ReactNode;
};
type Slot = {
  target: HTMLDivElement | null;
  active: symbol | null;
  nested: symbol | null;
  open(owner: symbol): void;
  close(owner: symbol, restoreFocus?: () => HTMLElement | null): void;
  openNested(owner: symbol): void;
  closeNested(owner: symbol, restoreFocus?: () => HTMLElement | null): void;
  setScope(scope: string): void;
  setTarget(target: HTMLDivElement | null): void;
};
export const DrawerHeaderContext = createContext<DrawerHeaderCommands>({});

/** Custom library headers keep the host actions even when opened from the timeline. */
export function PresetDrawerHeaderActions(props: { hasSections?: boolean | undefined }) {
  const { headerActions, sectionHeaderActions } = useContext(DrawerHeaderContext);
  const sections = props.hasSections ? sectionHeaderActions : null;
  if (!headerActions && !sections) return null;
  return (
    <div className="review-preset-header-actions">
      {sections}
      {headerActions}
    </div>
  );
}

type DetailDrawerSlots = {
  chrome: HTMLDivElement | null;
  footer: HTMLElement | null;
};
const DrawerSlot = createContext<Slot | null>(null);
const DetailParentTitleContext = createContext<string | undefined>(undefined);
const DetailDrawerParentContext = createContext(false);
const DetailDrawerSlotsContext = createContext<DetailDrawerSlots | null>(null);
const DetailDrawerBackDisabledContext = createContext<((disabled: boolean) => void) | null>(null);

/** Synchronizes an embedded form's back-disabled state with its enclosing detail drawer. */
export function useReviewDetailDrawerBackDisabled(disabled: boolean) {
  const setDisabled = useContext(DetailDrawerBackDisabledContext);
  useLayoutEffect(() => {
    if (!setDisabled) return;
    setDisabled(disabled);
    return () => setDisabled(false);
  }, [setDisabled, disabled]);
}

/** Places fixed sub-header chrome inside the enclosing detail drawer, or inline when standalone. */
export function ReviewDetailDrawerChrome(props: { children: ReactNode }) {
  const slots = useContext(DetailDrawerSlotsContext);
  if (slots) {
    return slots.chrome ? createPortal(props.children, slots.chrome) : null;
  }
  return <>{props.children}</>;
}

/** Places fixed footer actions inside the enclosing detail drawer, or inline when standalone. */
export function ReviewDetailDrawerFooter(props: { children: ReactNode; className?: string }) {
  const slots = useContext(DetailDrawerSlotsContext);
  if (slots) {
    return slots.footer ? createPortal(props.children, slots.footer) : null;
  }
  return <div className={props.className ?? 'review-text-form-actions'}>{props.children}</div>;
}

type DrawerFocusOptions = {
  restoreOnRemoval?: boolean | undefined;
  restoreFocus?: (() => HTMLElement | null) | undefined;
  onRelease?: (() => void) | undefined;
};

function useDrawerFocusLease(
  props: DrawerFocusOptions,
  owner: RefObject<symbol>,
  containerNode: RefObject<HTMLElement | null>,
  openSlot: Slot['open'] | undefined,
  closeSlot: Slot['close'] | undefined
) {
  const restoreOnUnmount = useRef(false);
  const restoreOnRemoval = useRef(props.restoreOnRemoval);
  restoreOnRemoval.current = props.restoreOnRemoval;
  const wasOpen = useRef(false);
  const onRelease = useRef(props.onRelease);
  onRelease.current = props.onRelease;
  const restoreFocusRef = useRef(props.restoreFocus);
  restoreFocusRef.current = props.restoreFocus;

  useLayoutEffect(() => {
    const id = owner.current;
    const readContainer = () => containerNode.current;
    openSlot?.(id);
    return () => {
      const container = readContainer();
      const active = activeElementFor(container);
      const shouldRestore =
        (restoreOnUnmount.current || restoreOnRemoval.current) &&
        container !== null &&
        active !== null &&
        container.contains(active);
      restoreOnUnmount.current = false;
      if (closeSlot) {
        if (shouldRestore) closeSlot(id, () => restoreFocusRef.current?.() ?? null);
        else closeSlot(id);
      } else if (shouldRestore) {
        focusIfAvailable(restoreFocusRef.current?.() ?? null);
      }
    };
  }, [owner, containerNode, openSlot, closeSlot]);

  return { restoreOnUnmount, wasOpen, onRelease };
}

function activeElementFor(element: HTMLElement | null): Element | null {
  if (!element) return null;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : element.ownerDocument.activeElement;
}

function focusIfAvailable(element: HTMLElement | null): boolean {
  if (!element || !element.isConnected) return false;
  if (element.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
  if (
    (element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement) &&
    element.disabled
  ) {
    return false;
  }
  element.focus({ preventScroll: true });
  return true;
}

/** One editor-wide lease for drawer triggers in both the inspector and the timeline toolbar. */
export function ReviewPresetDrawerProvider({ children }: { children: ReactNode }) {
  const [target, setNode] = useState<HTMLDivElement | null>(null);
  const [active, setActive] = useState<symbol | null>(null);
  const [nested, setNested] = useState<symbol | null>(null);
  const activeRef = useRef<symbol | null>(null);
  activeRef.current = active;
  const nestedRef = useRef<symbol | null>(null);
  nestedRef.current = nested;
  const scope = useRef<string | undefined>(undefined);
  const pendingFocus = useRef<(() => HTMLElement | null) | null>(null);
  const pendingNestedFocus = useRef<(() => HTMLElement | null) | null>(null);
  const open = useCallback((owner: symbol) => {
    pendingFocus.current = null;
    pendingNestedFocus.current = null;
    activeRef.current = owner;
    nestedRef.current = null;
    setNested(null);
    setActive(owner);
  }, []);
  const close = useCallback((owner: symbol, restoreFocus?: () => HTMLElement | null) => {
    if (activeRef.current !== owner) return;
    if (restoreFocus) pendingFocus.current = restoreFocus;
    pendingNestedFocus.current = null;
    activeRef.current = null;
    nestedRef.current = null;
    setNested(null);
    setActive((current) => (current === owner ? null : current));
  }, []);
  const openNested = useCallback((owner: symbol) => {
    pendingNestedFocus.current = null;
    nestedRef.current = owner;
    setNested(owner);
  }, []);
  const closeNested = useCallback((owner: symbol, restoreFocus?: () => HTMLElement | null) => {
    if (nestedRef.current !== owner) return;
    if (restoreFocus) pendingNestedFocus.current = restoreFocus;
    nestedRef.current = null;
    setNested((current) => (current === owner ? null : current));
  }, []);
  const setScope = useCallback((next: string) => {
    if (next === scope.current) return;
    scope.current = next;
    if (activeRef.current !== null || nestedRef.current !== null) {
      pendingFocus.current = null;
      pendingNestedFocus.current = null;
      activeRef.current = null;
      nestedRef.current = null;
      setNested(null);
      setActive(null);
    }
  }, []);
  const setTarget = useCallback((node: HTMLDivElement | null) => {
    setNode(node);
    if (!node) {
      pendingFocus.current = null;
      pendingNestedFocus.current = null;
      activeRef.current = null;
      nestedRef.current = null;
      setNested(null);
      setActive(null);
    }
  }, []);
  useLayoutEffect(() => {
    const resolveNested = pendingNestedFocus.current;
    if (resolveNested) {
      pendingNestedFocus.current = null;
      if (nested === null && active !== null) focusIfAvailable(resolveNested());
    }
    const resolve = pendingFocus.current;
    if (resolve) {
      pendingFocus.current = null;
      if (active === null) focusIfAvailable(resolve());
    }
  }, [active, nested]);
  const slot = useMemo<Slot>(
    () => ({
      target,
      active,
      nested,
      open,
      close,
      openNested,
      closeNested,
      setScope,
      setTarget,
    }),
    [active, close, closeNested, nested, open, openNested, setScope, setTarget, target]
  );
  return <DrawerSlot value={slot}>{children}</DrawerSlot>;
}

/** Releases the previous scope's lease before newly mounted descendants claim one in the same commit. */
function ReviewPresetDrawerScope(props: { scope: string; setScope(scope: string): void }) {
  const { scope, setScope } = props;
  useLayoutEffect(() => setScope(scope), [scope, setScope]);
  return null;
}

/** Only the inspector contents become inert while its curtain is open. */
export function PresetDrawerHost(props: {
  children: ReactNode;
  scope: string;
  detailParentTitle?: string | undefined;
  inline?: boolean;
  headerActions?: ReactNode;
  sectionHeaderActions?: ReactNode;
}) {
  const slot = useContext(DrawerSlot);
  if (!slot)
    return (
      <ReviewPresetDrawerProvider>
        <PresetDrawerHost {...props} />
      </ReviewPresetDrawerProvider>
    );
  const parentTitle = props.detailParentTitle?.trim() || undefined;
  return (
    <>
      <ReviewPresetDrawerScope scope={props.scope} setScope={slot.setScope} />
      <DetailParentTitleContext value={parentTitle}>
        <div
          className={props.inline && slot.active !== null ? 'hidden' : 'contents'}
          inert={slot.active !== null}
        >
          <DrawerHeaderContext
            value={{
              headerActions: props.headerActions,
              sectionHeaderActions: props.sectionHeaderActions,
            }}
          >
            {props.children}
          </DrawerHeaderContext>
        </div>
      </DetailParentTitleContext>
      <div
        className="review-preset-host"
        data-inline={props.inline || undefined}
        ref={slot.setTarget}
      />
    </>
  );
}

/** Point-detail curtain sharing the inspector drawer host, lease, motion, and native scroll owner. */
export function ReviewInspectorDetailDrawer(props: {
  title: string;
  role?: 'dialog';
  parentTitle?: string | undefined;
  backLabel?: string | undefined;
  backDisabled?: boolean | undefined;
  navLabel?: string | undefined;
  previousLabel?: string | undefined;
  nextLabel?: string | undefined;
  hasSections?: boolean | undefined;
  bubbleShortcut?: ((event: globalThis.KeyboardEvent) => boolean) | undefined;
  dataUi?: string | undefined;
  focusKey?: string | undefined;
  restoreOnRemoval?: boolean | undefined;
  onBack(): void;
  onRelease?: (() => void) | undefined;
  previous?: (() => void) | undefined;
  next?: (() => void) | undefined;
  chrome?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  restoreFocus?: (() => HTMLElement | null) | undefined;
}) {
  const slot = useContext(DrawerSlot);
  const contextParentTitle = useContext(DetailParentTitleContext);
  const parentTitle = props.parentTitle?.trim() || contextParentTitle;
  const titleId = useId();
  const owner = useRef(Symbol());
  const drawerNode = useRef<HTMLElement | null>(null);
  const [chromeNode, setChromeNode] = useState<HTMLDivElement | null>(null);
  const [footerNode, setFooterNode] = useState<HTMLElement | null>(null);
  const [contentBackDisabled, setContentBackDisabled] = useState(false);
  const backDisabled = Boolean(props.backDisabled || contentBackDisabled);
  const attachDrawer = useCallback((node: HTMLElement | null) => {
    drawerNode.current = node;
  }, []);
  const slots = useMemo<DetailDrawerSlots>(
    () => ({ chrome: chromeNode, footer: footerNode }),
    [chromeNode, footerNode]
  );
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const activatedNav = useRef<'previous' | 'next' | null>(null);
  const hasNestedRef = useRef(false);
  hasNestedRef.current = Boolean(slot?.nested);
  const open = slot ? slot.active === owner.current : true;

  const hasPrevious = Boolean(props.previous);
  const hasNext = Boolean(props.next);
  const openSlot = slot?.open;
  const closeSlot = slot?.close;

  // Claim the shared lease only on explicit mount; never steal it back from another active owner.
  const { restoreOnUnmount, wasOpen, onRelease } = useDrawerFocusLease(
    props,
    owner,
    drawerNode,
    openSlot,
    closeSlot
  );

  useLayoutEffect(() => {
    if (open) {
      const active = activeElementFor(drawerNode.current);
      if (
        !hasNestedRef.current &&
        (wasOpen.current || !active || !drawerNode.current?.contains(active))
      ) {
        back.current?.focus({ preventScroll: true });
      }
    } else {
      restoreOnUnmount.current = false;
      activatedNav.current = null;
      if (wasOpen.current) onRelease.current?.();
    }
    wasOpen.current = open;
  }, [open, props.focusKey, restoreOnUnmount, onRelease, wasOpen]);

  useLayoutEffect(() => {
    restoreOnUnmount.current = false;
    const pending = activatedNav.current;
    activatedNav.current = null;
    if (!pending || !open) return;
    const disabled = pending === 'previous' ? !hasPrevious : !hasNext;
    if (!disabled) return;
    const button = pending === 'previous' ? previous.current : next.current;
    const doc = back.current?.ownerDocument ?? button?.ownerDocument;
    const active = activeElementFor(back.current ?? button);
    if (active && active !== doc?.body && active !== button) return;
    if (!focusIfAvailable(back.current)) {
      focusIfAvailable(pending === 'previous' ? next.current : previous.current);
    }
  }, [open, hasPrevious, hasNext, props.title, restoreOnUnmount]);

  const close = () => {
    if (backDisabled) return;
    restoreOnUnmount.current = true;
    props.onBack();
  };

  const activateAdjacent = (direction: 'previous' | 'next', action: (() => void) | undefined) => {
    if (!action) return;
    restoreOnUnmount.current = false;
    const button = direction === 'previous' ? previous.current : next.current;
    activatedNav.current = button && activeElementFor(button) === button ? direction : null;
    action();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      if (!backDisabled) close();
      return;
    }
    if (!props.bubbleShortcut?.(event.nativeEvent)) event.stopPropagation();
  };

  if (!open) return null;

  const backLabel = props.backLabel ?? translate('gallery.videoReview.historyBack');
  const prevLabel = props.previousLabel ?? translate('gallery.videoReview.focusKeyPrev');
  const nextLabel = props.nextLabel ?? translate('gallery.videoReview.focusKeyNext');
  const navLabel = props.navLabel ?? translate('gallery.videoReview.focusPoints');
  const showStepButtons = props.previous !== undefined || props.next !== undefined;

  const fullTitle = parentTitle ? `${parentTitle} · ${props.title}` : props.title;

  const drawer = (
    <section
      ref={attachDrawer}
      className="review-preset-drawer review-detail-drawer"
      role={props.role}
      aria-labelledby={titleId}
      data-ui={props.dataUi ?? 'gallery.videoReview.pointDrawer'}
      data-local-space-activation="true"
      inert={Boolean(slot && slot.nested !== null)}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          restoreOnUnmount.current = false;
        }
      }}
    >
      <header className="review-preset-header">
        <ContentToolbarButton
          ref={back}
          type="button"
          tone="utility"
          size="compact"
          className="review-detail-back"
          aria-label={backLabel}
          title={backLabel}
          disabled={backDisabled}
          onClick={close}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </ContentToolbarButton>
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="review-detail-title"
            data-has-parent={parentTitle ? 'true' : undefined}
            data-popup-hint={fullTitle}
          >
            {parentTitle ? (
              <>
                <span className="review-detail-title-parent">{parentTitle}</span>{' '}
                <span className="review-detail-title-sep" aria-hidden="true">
                  ·
                </span>{' '}
              </>
            ) : null}
            <span className="review-detail-title-point">{props.title}</span>
          </h2>
        </div>
        {showStepButtons ? (
          <div className="review-detail-nav" role="group" aria-label={navLabel}>
            <ContentToolbarButton
              ref={previous}
              type="button"
              tone="utility"
              size="compact"
              className="review-detail-nav-button"
              aria-label={prevLabel}
              title={prevLabel}
              disabled={!props.previous}
              onClick={() => activateAdjacent('previous', props.previous)}
              onBlur={(event) => {
                if (!event.currentTarget.disabled && activatedNav.current === 'previous') {
                  activatedNav.current = null;
                }
              }}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </ContentToolbarButton>
            <ContentToolbarButton
              ref={next}
              type="button"
              tone="utility"
              size="compact"
              className="review-detail-nav-button"
              aria-label={nextLabel}
              title={nextLabel}
              disabled={!props.next}
              onClick={() => activateAdjacent('next', props.next)}
              onBlur={(event) => {
                if (!event.currentTarget.disabled && activatedNav.current === 'next') {
                  activatedNav.current = null;
                }
              }}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </ContentToolbarButton>
          </div>
        ) : null}
        <PresetDrawerHeaderActions hasSections={props.hasSections} />
      </header>
      <div className="review-preset-chrome" ref={setChromeNode}>
        {props.chrome}
      </div>
      <div className="review-preset-scroll review-detail-scroll">
        <DetailDrawerParentContext value={true}>
          <DetailDrawerSlotsContext value={slots}>
            <DetailDrawerBackDisabledContext value={setContentBackDisabled}>
              <PreviewNumericIdleEscapeContext value={true}>
                {props.children}
              </PreviewNumericIdleEscapeContext>
            </DetailDrawerBackDisabledContext>
          </DetailDrawerSlotsContext>
        </DetailDrawerParentContext>
      </div>
      <footer className="review-preset-footer" ref={setFooterNode}>
        {props.footer}
      </footer>
    </section>
  );

  return slot?.target ? createPortal(drawer, slot.target) : drawer;
}

/** Controlled inspector overlay sharing the drawer host, lease, and optional child layering over a detail drawer. */
export function ReviewPresetDrawerOverlay(props: {
  nested?: boolean | undefined;
  restoreOnRemoval?: boolean | undefined;
  onRelease?: (() => void) | undefined;
  restoreFocus?: (() => HTMLElement | null) | undefined;
  children(controls: {
    containerRef: (node: HTMLElement | null) => void;
    markRestoreFocus: () => void;
    onBlur: (event: FocusEvent<HTMLElement>) => void;
  }): ReactNode;
}) {
  const slot = useContext(DrawerSlot);
  const insideDetailDrawer = useContext(DetailDrawerParentContext);
  const isNested = Boolean((props.nested ?? insideDetailDrawer) && insideDetailDrawer);
  const owner = useRef(Symbol());
  const containerNode = useRef<HTMLElement | null>(null);

  const openSlot = isNested ? slot?.openNested : slot?.open;
  const closeSlot = isNested ? slot?.closeNested : slot?.close;
  const open = slot
    ? isNested
      ? slot.active !== null && slot.nested === owner.current
      : slot.active === owner.current
    : true;

  const { restoreOnUnmount, wasOpen, onRelease } = useDrawerFocusLease(
    props,
    owner,
    containerNode,
    openSlot,
    closeSlot
  );

  const containerRef = useCallback((node: HTMLElement | null) => {
    containerNode.current = node;
  }, []);
  const markRestoreFocus = useCallback(() => {
    restoreOnUnmount.current = true;
  }, [restoreOnUnmount]);
  const onBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      ) {
        restoreOnUnmount.current = false;
      }
    },
    [restoreOnUnmount]
  );

  useLayoutEffect(() => {
    if (!open) {
      restoreOnUnmount.current = false;
      if (wasOpen.current) onRelease.current?.();
    }
    wasOpen.current = open;
  }, [open, restoreOnUnmount, onRelease, wasOpen]);

  if (!open) return null;

  const content = props.children({ containerRef, markRestoreFocus, onBlur });
  return slot?.target ? createPortal(content, slot.target) : content;
}

type TriggerProps = Pick<
  ComponentPropsWithRef<'button'>,
  'ref' | 'disabled' | 'onClick' | 'aria-expanded'
> & { 'data-local-space-activation': 'true' };

function prefersReducedMotion(): boolean {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** Keep drafts local. The caller remains responsible for the accepted edit and any recovery. */
export function PresetDrawerField<T extends ReviewPresetOption>(props: {
  label: string;
  title?: string;
  value: string | null;
  options: readonly T[];
  onChange(option: T): void;
  onPreviewChoice?(option: T): void;
  applyLabel?: string;
  backCloses?: boolean;
  renderPreview(option: T, playing: boolean): ReactNode;
  renderTriggerPreview?(option: T | undefined): ReactNode;
  renderTrigger?(trigger: TriggerProps): ReactNode;
  onOpen?(anchor: HTMLButtonElement): void;
  onDismiss?: (() => void) | undefined;
  cancellation?: RefObject<(() => void) | null> | undefined;
  PreviewProvider?: ComponentType<{ children: ReactNode }>;
  action?: boolean;
  layout?: 'list';
  reapply?: boolean;
  emptyValue?: string | undefined;
  emptyLabel?: string | undefined;
  emptyIcon?: ReactNode;
  accessories?: {
    render(option: T): ReactNode;
    notice?: string | null;
    footerStart?: ReactNode;
    stop(): void;
    release?(): void;
  };
  disabled?: boolean | undefined;
}) {
  const slot = useContext(DrawerSlot);
  const valueId = useId();
  const owner = useRef(Symbol());
  const trigger = useRef<HTMLButtonElement>(null);
  const applying = useRef(false);
  const restore = useRef(false);
  const chosen = useRef(false);
  const [draft, setDraft] = useState(props.value);
  const [localOpen, setLocalOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => new Set());
  const open = slot ? slot.active === owner.current : localOpen;

  const closeSlot = slot?.close;
  const stop = props.accessories?.stop;
  const release = props.accessories?.release ?? stop;
  const { cancellation, onDismiss } = props;
  useLayoutEffect(() => {
    if (!open) release?.();
  }, [open, release]);
  // Release only this trigger's lease if its selection or section unmounts.
  useLayoutEffect(() => {
    const id = owner.current;
    return () => closeSlot?.(id);
  }, [closeSlot]);
  useLayoutEffect(() => {
    if (!open && restore.current && trigger.current && !trigger.current.disabled) {
      restore.current = false;
      trigger.current.focus({ preventScroll: true });
    }
  }, [open, props.disabled]);
  useLayoutEffect(() => {
    if (!open) return;
    if (cancellation) {
      const id = owner.current;
      cancellation.current = () => {
        if (closeSlot) closeSlot(id);
        else setLocalOpen(false);
      };
    }
    return () => {
      if (cancellation) cancellation.current = null;
      if (!applying.current) onDismiss?.();
    };
  }, [open, cancellation, closeSlot, onDismiss]);

  const close = (returnFocus: boolean) => {
    restore.current = returnFocus;
    if (slot) slot.close(owner.current);
    else setLocalOpen(false);
  };
  const apply = (value: string | null) => {
    if (applying.current || !open) return;
    const option = props.options.find((item) => item.value === value && !item.disabled);
    if (
      !option ||
      props.disabled ||
      (option.value === props.value && !(props.reapply && chosen.current))
    ) {
      close(true);
      return;
    }
    applying.current = true;
    setPlaying(false);
    close(!props.renderTrigger);
    props.onChange(option);
  };
  const accepted = props.options.find((option) => option.value === props.value);
  const selected =
    accepted && (props.emptyValue === undefined || accepted.value !== props.emptyValue)
      ? accepted
      : undefined;
  const useOverflow = useOverflowHintScope();
  const triggerValueLabel = selected
    ? selected.label
    : (props.emptyLabel ?? accepted?.label ?? translate('gallery.videoReview.presetDrawerChoose'));
  const triggerProps: TriggerProps = {
    ref: trigger,
    'data-local-space-activation': 'true',
    'aria-expanded': open,
    disabled: props.disabled || !props.options.some((option) => !option.disabled),
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      setPlaying(false);
      if (open) {
        close(true);
        return;
      }
      props.onOpen?.(event.currentTarget);
      applying.current = false;
      chosen.current = false;
      setDraft(props.value);
      if (slot) slot.open(owner.current);
      else setLocalOpen(true);
    },
  };
  const button = props.renderTrigger ? (
    props.renderTrigger(triggerProps)
  ) : (
    <button
      {...triggerProps}
      type="button"
      className="review-preset-trigger"
      aria-label={props.label}
      aria-describedby={accepted && !props.action ? valueId : undefined}
      title={useOverflow ? undefined : props.action ? props.label : triggerValueLabel}
      onPointerLeave={() => setPlaying(false)}
      onBlur={() => setPlaying(false)}
    >
      {props.action ? (
        <>
          <Plus size={15} aria-hidden />
          {useOverflow ? <TextWithOverflowHint text={props.label} /> : <span>{props.label}</span>}
        </>
      ) : (
        <>
          {selected ? (
            <span
              className="review-preset-trigger-frame"
              aria-hidden
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse' && !prefersReducedMotion()) {
                  setPlaying(true);
                }
              }}
              onPointerLeave={() => setPlaying(false)}
            >
              {props.renderTriggerPreview
                ? props.renderTriggerPreview(selected)
                : props.renderPreview(selected, playing)}
            </span>
          ) : props.emptyIcon !== undefined ? (
            props.emptyIcon
          ) : (
            <Plus size={15} aria-hidden />
          )}
          {useOverflow ? (
            <TextWithOverflowHint
              className="review-preset-trigger-value"
              id={valueId}
              text={triggerValueLabel}
            />
          ) : (
            <span className="review-preset-trigger-value" id={valueId}>
              {triggerValueLabel}
            </span>
          )}
        </>
      )}
      <LayoutGrid size={16} aria-hidden />
    </button>
  );
  const content = open ? (
    <ReviewPresetDrawerList
      title={props.title ?? props.label}
      options={props.options}
      draft={draft}
      layout={props.layout}
      canApply={
        !props.disabled &&
        props.options.some((option) => option.value === draft && !option.disabled)
      }
      onChoose={(value) => {
        if (value !== draft) stop?.();
        chosen.current = true;
        setDraft(value);
        const option = props.options.find((item) => item.value === value && !item.disabled);
        if (option) props.onPreviewChoice?.(option);
      }}
      applyLabel={props.applyLabel}
      backCloses={props.backCloses}
      headerActions={<PresetDrawerHeaderActions />}
      onApply={apply}
      onCancel={() => close(true)}
      renderPreview={props.renderPreview}
      {...(props.accessories ? { accessories: props.accessories } : {})}
      favorites={favorites}
      onFavorite={(value) =>
        setFavorites((previous) => {
          const next = new Set(previous);
          if (next.has(value)) next.delete(value);
          else next.add(value);
          return next;
        })
      }
    />
  ) : null;
  const Provider = props.PreviewProvider;
  const drawer =
    content && (Provider && props.renderTrigger ? <Provider>{content}</Provider> : content);
  const field = (
    <>
      {props.renderTrigger ? button : <div className="review-preset-field">{button}</div>}
      {drawer && (slot?.target ? createPortal(drawer, slot.target) : drawer)}
    </>
  );
  return Provider && !props.renderTrigger ? <Provider>{field}</Provider> : field;
}
