export const FLOATING_FOCUS_RESTORATION_ATTRIBUTE = 'data-focus-restoration';
export const FLOATING_INPUT_MODALITY_ATTRIBUTE = 'data-sniptale-input-modality';

export type FloatingInputModality = 'pointer' | 'keyboard';

export interface FloatingFocusSnapshot {
  trigger: HTMLButtonElement;
  keyboard: boolean;
  revision: number;
}

export interface FloatingFocusRestoreOptions {
  mode?: FloatingInputModality;
  preventScroll?: boolean;
}

export interface FloatingFocusOwnerOptions {
  /** Event targets to observe for pointer/keyboard/trigger-click transitions. */
  getEventTargets?: () => readonly EventTarget[];
  /** Element receiving `data-sniptale-input-modality`. Defaults to `document.documentElement`. */
  getModalityRoot?: () => Element | null;
  /** Initial modality applied when bound. Defaults to `'pointer'`. */
  initialModality?: FloatingInputModality;
  /** Resolve the trigger button from a click event. Defaults to toolbar popup triggers. */
  resolveTrigger?: (event: MouseEvent) => HTMLButtonElement | null;
}

export interface FloatingFocusOwner {
  bind: () => () => void;
  setActiveLayer: (next: string | null) => void;
  snapshot: () => FloatingFocusSnapshot | null;
  restore: (snapshot: FloatingFocusSnapshot | null) => void;
  restoreFocus: (target: HTMLElement | null, options?: FloatingFocusRestoreOptions) => boolean;
  markPointerFocus: (target: HTMLElement | null) => void;
  getModality: () => FloatingInputModality;
  isKeyboardNavigation: () => boolean;
}

const DEFAULT_TRIGGER_SELECTOR =
  "[aria-haspopup='menu'],[aria-haspopup='dialog'],[data-menu-indicator='true'],[data-menu-open]";

const MODIFIER_KEYS = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Meta',
  'NumLock',
  'OS',
  'ScrollLock',
  'Shift',
]);

function isDisabledControl(target: HTMLElement): boolean {
  return (
    (target instanceof HTMLButtonElement ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement) &&
    target.disabled
  );
}

function resolveDefaultTrigger(event: MouseEvent): HTMLButtonElement | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  const firstElement = path.find((entry): entry is Element => entry instanceof Element) ?? null;
  const trigger = firstElement?.closest<HTMLButtonElement>('button') ?? null;
  if (!trigger || trigger.disabled) return null;
  if (!trigger.matches(DEFAULT_TRIGGER_SELECTOR)) return null;
  return trigger;
}

function resolveDefaultModalityRoot(): Element | null {
  return typeof document === 'undefined' ? null : document.documentElement;
}

function resolveDefaultEventTargets(modalityRoot: Element | null): EventTarget[] {
  const targets = new Set<EventTarget>();
  const ownerDocument =
    modalityRoot?.ownerDocument ?? (typeof document === 'undefined' ? null : document);
  if (ownerDocument) targets.add(ownerDocument);
  const rootNode = modalityRoot?.getRootNode();
  if (typeof ShadowRoot !== 'undefined' && rootNode instanceof ShadowRoot) {
    targets.add(rootNode);
  }
  return [...targets];
}

/** Tracks pointer vs keyboard modality and restores focus without pointer ring flash. */
export function createFloatingFocusOwner(
  options: FloatingFocusOwnerOptions = {}
): FloatingFocusOwner {
  let keyboard = options.initialModality === 'keyboard';
  let pending: Omit<FloatingFocusSnapshot, 'revision'> | null = null;
  let opening: FloatingFocusSnapshot | null = null;
  let activeLayer: string | null = null;
  let revision = 0;
  let syncedRoot: Element | null = null;
  const marked = new Map<HTMLElement, () => void>();

  const getModality = (): FloatingInputModality => (keyboard ? 'keyboard' : 'pointer');

  const syncModalityRoot = () => {
    const nextRoot = (options.getModalityRoot ?? resolveDefaultModalityRoot)();
    if (syncedRoot && syncedRoot !== nextRoot) {
      syncedRoot.removeAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
    }
    syncedRoot = nextRoot;
    if (syncedRoot) {
      const modality = getModality();
      if (syncedRoot.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE) !== modality) {
        syncedRoot.setAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE, modality);
      }
    }
  };

  const unmarkPointerPresentation = (target: HTMLElement) => {
    const cleanup = marked.get(target);
    if (cleanup) {
      cleanup();
      marked.delete(target);
    }
    target.removeAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE);
  };

  const clearPointerPresentation = () => {
    for (const [target, cleanup] of marked) {
      cleanup();
      target.removeAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE);
    }
    marked.clear();
  };

  const markPointerPresentation = (target: HTMLElement) => {
    target.setAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE, 'pointer');
    if (marked.has(target)) return;
    const onBlur = () => {
      unmarkPointerPresentation(target);
    };
    target.addEventListener('blur', onBlur);
    marked.set(target, () => {
      target.removeEventListener('blur', onBlur);
    });
  };

  const onPointer = () => {
    keyboard = false;
    syncModalityRoot();
  };

  const onKey = (event: Event) => {
    // The content bridge replays editable keydown locally as an ordinary Event.
    // This metadata is used solely for presentation, never for admitting an action.
    const localKey =
      event.currentTarget instanceof ShadowRoot &&
      event.type === 'keydown' &&
      !event.composed &&
      !event.isTrusted &&
      'key' in event &&
      typeof event.key === 'string' &&
      'ctrlKey' in event &&
      typeof event.ctrlKey === 'boolean' &&
      'metaKey' in event &&
      typeof event.metaKey === 'boolean' &&
      'altKey' in event &&
      typeof event.altKey === 'boolean';
    if (!(event instanceof KeyboardEvent) && !localKey) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (typeof event.key !== 'string' || event.key === 'Escape' || MODIFIER_KEYS.has(event.key)) {
      return;
    }
    keyboard = true;
    syncModalityRoot();
    clearPointerPresentation();
  };

  const onClick = (event: Event) => {
    if (!(event instanceof MouseEvent)) return;
    const trigger = (options.resolveTrigger ?? resolveDefaultTrigger)(event);
    if (!trigger || trigger.disabled) return;
    pending = { trigger, keyboard };
  };

  const restoreFocus = (
    target: HTMLElement | null,
    restoreOptions?: FloatingFocusRestoreOptions
  ): boolean => {
    if (!target?.isConnected || isDisabledControl(target)) return false;
    const mode = restoreOptions?.mode ?? getModality();
    if (mode === 'keyboard') {
      unmarkPointerPresentation(target);
    } else {
      markPointerPresentation(target);
    }
    target.focus({ preventScroll: restoreOptions?.preventScroll ?? true });
    return true;
  };

  return {
    bind() {
      syncModalityRoot();
      const targets = [
        ...new Set(options.getEventTargets?.() ?? resolveDefaultEventTargets(syncedRoot)),
      ];
      for (const target of targets) {
        target.addEventListener('pointerdown', onPointer, true);
        target.addEventListener('mousedown', onPointer, true);
        target.addEventListener('keydown', onKey, true);
        target.addEventListener('click', onClick, true);
      }
      return () => {
        for (const target of targets) {
          target.removeEventListener('pointerdown', onPointer, true);
          target.removeEventListener('mousedown', onPointer, true);
          target.removeEventListener('keydown', onKey, true);
          target.removeEventListener('click', onClick, true);
        }
        clearPointerPresentation();
        if (syncedRoot) {
          syncedRoot.removeAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
          syncedRoot = null;
        }
        pending = null;
        opening = null;
      };
    },
    setActiveLayer(next) {
      if (next === activeLayer) return;
      activeLayer = next;
      revision += 1;
      if (next === null) {
        opening = null;
      } else {
        opening = pending ? { ...pending, revision } : null;
        pending = null;
      }
    },
    snapshot() {
      return opening;
    },
    restore(snapshot) {
      if (!snapshot || activeLayer !== null || revision !== snapshot.revision + 1) return;
      restoreFocus(snapshot.trigger, { mode: snapshot.keyboard ? 'keyboard' : 'pointer' });
    },
    restoreFocus,
    markPointerFocus(target) {
      if (!target?.isConnected) return;
      markPointerPresentation(target);
    },
    getModality,
    isKeyboardNavigation() {
      return keyboard;
    },
  };
}
