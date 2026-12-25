import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import { createValueDragMotion } from './value-drag-motion';

type ValueDrag = {
  disabled?: boolean | undefined;
  stepsPerPixel: number;
  move(steps: number): void;
  finish(): void;
  cancel(): void;
  edit?(): void;
};

// A short press edits text. Only a mouse drag consumes the following click.
export function useValueDrag(options: ValueDrag) {
  const latest = useRef(options);
  const cancel = useRef<(() => void) | null>(null);
  const click = useRef<'edit' | 'suppress' | null>(null);
  useLayoutEffect(() => {
    latest.current = options;
    if (options.disabled) cancel.current?.();
  });
  useLayoutEffect(() => () => cancel.current?.(), []);

  function onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    if (cancel.current) return;
    click.current = null;
    const node = event.currentTarget;
    const view = node.ownerDocument.defaultView;
    if (
      !view ||
      event.button !== 0 ||
      event.pointerType !== 'mouse' ||
      options.disabled ||
      node.matches(':disabled, :has(input:disabled), :has(input:focus)') ||
      (event.target instanceof Element && event.target.closest('button') && !node.matches('button'))
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    // Preventing native focus also prevents the previous field from committing on blur.
    const root = node.getRootNode();
    const active =
      root instanceof ShadowRoot ? root.activeElement : node.ownerDocument.activeElement;
    if (active instanceof HTMLElement && !node.contains(active)) active.blur();
    if (!node.isConnected) return;
    const listeners = new AbortController();
    const { signal } = listeners;
    const { pointerId } = event;
    const motion = createValueDragMotion(event, options.stepsPerPixel);
    let dragged = false;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const steps = motion(e);
      if (steps === null) return;
      dragged = true;
      if (steps) latest.current.move(steps);
    };
    const stop = (commit: boolean) => {
      if (!cancel.current) return;
      cancel.current = null;
      click.current = dragged || !commit ? 'suppress' : 'edit';
      listeners.abort();
      if (node.hasPointerCapture?.(pointerId)) node.releasePointerCapture(pointerId);
      if (!dragged) return;
      if (commit) latest.current.finish();
      else latest.current.cancel();
    };
    const release = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      move(e);
      stop(true);
    };
    const abort = () => stop(false);
    const lost = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) abort();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      abort();
    };
    node.setPointerCapture?.(pointerId);
    cancel.current = abort;
    view.addEventListener('pointermove', move, { capture: true, signal });
    view.addEventListener('pointerup', release, { capture: true, signal });
    view.addEventListener('pointercancel', lost, { capture: true, signal });
    node.addEventListener('lostpointercapture', lost, { signal });
    view.addEventListener('keydown', escape, { capture: true, signal });
    view.addEventListener('blur', abort, { signal });
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!event.detail || !click.current) return;
    const action = click.current;
    click.current = null;
    if (action === 'suppress') {
      event.preventDefault();
      event.stopPropagation();
    } else if (!options.disabled) {
      options.edit?.();
    }
  }

  return { onPointerDownCapture, onClickCapture };
}
