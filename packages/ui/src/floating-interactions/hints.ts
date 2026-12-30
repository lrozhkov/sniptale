import { createHintSurface } from './hint-surface';
import {
  findHintTarget,
  type HintContent,
  observeHintTarget,
  resolveHintContent,
  takeHintTitle,
} from './hint-target';
import { bindFloatingInteractionPositionListeners } from './placement';

export { resolveHintContent, type HintContent };

/** Action hints use the same timing even on surfaces with their own gesture handling. */
export const HINT_TIMING = { first: 600, neighbor: 250, window: 500, leave: 140 } as const;

export function primaryAriaModifier(): 'Meta' | 'Control' {
  const platform =
    typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent;
  return /Mac|iPod|iPhone|iPad/.test(platform) ? 'Meta' : 'Control';
}

function groupFor(target: HTMLElement) {
  return (
    target.closest('[role="toolbar"], [role="menu"], [role="group"], .sniptale-toolbar') ??
    target.parentElement
  );
}

function distance(event: MouseEvent, element: HTMLElement) {
  const box = element.getBoundingClientRect();
  const dx = Math.max(box.left - event.clientX, event.clientX - box.right, 0);
  const dy = Math.max(box.top - event.clientY, event.clientY - box.bottom, 0);
  return Math.hypot(dx, dy);
}

interface HintOptions {
  resolve: (element: HTMLElement, title: string | null) => HintContent | null;
  excludeSelector?: string | undefined;
}

interface Interaction {
  target: HTMLElement;
  surface: ReturnType<typeof createHintSurface>;
  focused: boolean;
  hovered: boolean;
  dismissed: boolean;
  ready: boolean;
  refresh: () => void;
  release: () => void;
}

/**
 * Bind one delegated hint to a product document or its own shadow root.
 * Call dispose.refresh() when external preferences change, and dispose() on unmount.
 */
export function bindHints(root: Document | ShadowRoot, options: HintOptions) {
  const view = (root instanceof ShadowRoot ? root.ownerDocument : root).defaultView;
  const abort = new AbortController();
  const listener = { capture: true, signal: abort.signal };
  let active: Interaction | null = null;
  let warm = new WeakMap<Element, number>();
  let pointerInput = false;
  let opening: number | undefined;
  let leaving: number | undefined;
  let toward: HTMLElement | null = null;
  let lastDistance = 0;

  function cancelLeave() {
    view?.clearTimeout(leaving);
    view?.removeEventListener('pointermove', crossGap, true);
    toward = null;
  }

  function end() {
    cancelLeave();
    view?.clearTimeout(opening);
    active?.release();
    active = null;
  }

  function dismiss() {
    if (!active) return;
    if (!active.hovered && !active.focused) return end();
    cancelLeave();
    view?.clearTimeout(opening);
    active.dismissed = true;
    active.surface.hide();
    warm = new WeakMap();
  }

  function createInteraction(target: HTMLElement): Interaction {
    const source = takeHintTitle(target);
    const surface = createHintSurface(root, target);
    const refresh = () => {
      if (active?.target !== target) return;
      if (!target.isConnected || target.getRootNode() !== root) return end();
      source.sync();
      if (active.dismissed || !active.ready) return;
      const visible = surface.element.isConnected;
      try {
        const data = options.resolve(target, source.title);
        const content = resolveHintContent(target, data ?? { label: '' }, source.title);
        if (!content) return surface.hide();
        surface.show(content);
      } catch {
        // An optional measurement failure must not block focus, gestures or activation.
        surface.hide();
      }
      const group = groupFor(target);
      if (!visible && surface.element.isConnected && group) {
        warm = new WeakMap([[group, Date.now() + HINT_TIMING.window]]);
      }
    };
    const stopObserving = observeHintTarget(target, refresh);
    const stopPositioning = bindFloatingInteractionPositionListeners(target, refresh);
    return {
      target,
      surface,
      focused: false,
      hovered: false,
      dismissed: false,
      ready: false,
      refresh,
      release() {
        stopObserving();
        stopPositioning?.();
        surface.hide();
        source.restore();
      },
    };
  }

  function enter(target: HTMLElement, keyboard: boolean) {
    cancelLeave();
    if (active?.target !== target) {
      end();
      active = createInteraction(target);
    } else if (keyboard ? active.focused : active.hovered) {
      return;
    }
    const current = active;
    const show = () => {
      current.ready = true;
      current.refresh();
    };
    current.dismissed = false;
    view?.clearTimeout(opening);
    if (keyboard) {
      current.focused = true;
      show();
    } else {
      current.hovered = true;
      if (current.surface.element.isConnected) return;
      current.ready = false;
      const group = groupFor(target);
      const quick = group && (warm.get(group) ?? 0) >= Date.now();
      opening = view?.setTimeout(show, quick ? HINT_TIMING.neighbor : HINT_TIMING.first);
    }
  }

  function localTarget(target: EventTarget | null) {
    return target instanceof Element && target.getRootNode() === root
      ? findHintTarget(target, options.excludeSelector)
      : null;
  }

  function pointerOver(event: Event) {
    if (
      ('pointerType' in event && event.pointerType === 'touch') ||
      (event instanceof MouseEvent && event.buttons !== 0)
    )
      return;
    if (active && event.target instanceof Node && active.surface.element.contains(event.target)) {
      cancelLeave();
      active.hovered = true;
      return;
    }
    const target = localTarget(event.target);
    if (target) enter(target, false);
  }

  // Extend the short grace period only while the pointer is moving toward the other surface.
  function crossGap(event: MouseEvent) {
    if (!toward) return;
    const next = distance(event, toward);
    if (next >= lastDistance) return;
    lastDistance = next;
    view?.clearTimeout(leaving);
    leaving = view?.setTimeout(end, HINT_TIMING.leave);
  }

  function pointerOut(event: Event) {
    if (!active?.hovered || !(event instanceof MouseEvent)) return;
    const next = event.relatedTarget;
    const tip = active.surface.element;
    if (next instanceof Node && tip.contains(next)) return;
    const target = localTarget(next);
    if (target === active.target) return;
    active.hovered = false;
    if (active.focused) return;
    if (target || !tip.isConnected) return end();
    toward = event.target instanceof Node && tip.contains(event.target) ? active.target : tip;
    lastDistance = distance(event, toward);
    leaving = view?.setTimeout(end, HINT_TIMING.leave);
    view?.addEventListener('pointermove', crossGap, true);
  }

  function focusIn(event: Event) {
    if (pointerInput) return;
    const target = localTarget(event.target);
    if (target) enter(target, true);
  }

  function focusOut() {
    if (!active?.focused) return;
    active.focused = false;
    if (!active.hovered) end();
  }

  function keyDown(event: KeyboardEvent) {
    pointerInput = false;
    if (!active || event.key !== 'Escape') return;
    const visible = active.surface.element.isConnected;
    dismiss();
    if (!visible || (root instanceof ShadowRoot && !event.composedPath().includes(root.host)))
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function pointerDown() {
    pointerInput = true;
    dismiss();
  }

  root.addEventListener('pointerover', pointerOver, listener);
  root.addEventListener('pointerout', pointerOut, listener);
  root.addEventListener('pointerdown', pointerDown, listener);
  root.addEventListener('pointercancel', end, listener);
  root.addEventListener('lostpointercapture', dismiss, listener);
  root.addEventListener('dragstart', dismiss, listener);
  root.addEventListener('click', dismiss, listener);
  root.addEventListener('focusin', focusIn, listener);
  root.addEventListener('focusout', focusOut, listener);
  view?.addEventListener('blur', end, { signal: abort.signal });
  view?.addEventListener('keydown', keyDown, listener);

  function dispose() {
    abort.abort();
    end();
  }
  dispose.refresh = () => active?.refresh();
  return dispose;
}
