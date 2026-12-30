import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ChevronDown, ChevronUp, GripVertical, LockKeyhole, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../platform/i18n';
import { HistoryCheckbox, HistorySelectionSummary } from './action-history-list';
import { reviewTimeLabel } from './controls';
import { TrackItemBody } from './project-sources';
import type { ReviewTrackItem } from './track-items';

export type ReorderLayers = (before: readonly string[], after: readonly string[]) => void;

/** The index is a gap in the original front-to-back stack, before removing the moving rows. */
export function insertGraphicLayers(stack: string[], moving: Set<string>, gap: number) {
  const keep = (id: string) => !moving.has(id);
  return [
    ...stack.slice(0, gap).filter(keep),
    ...stack.filter((id) => moving.has(id)),
    ...stack.slice(gap).filter(keep),
  ];
}

type LayerProps = {
  rows: ReviewTrackItem[];
  disabled: boolean;
  locked: boolean;
  onOpen(row: ReviewTrackItem, trigger: HTMLElement, keyboard: boolean): void;
  onReorder: ReorderLayers;
};

export function GraphicsLayers(props: LayerProps) {
  const layers = props.rows.filter((row) => row.layerOrder !== undefined);
  const viewport = layers.filter((row) => row.layerPlane === 'viewport');
  const content = layers.filter((row) => row.layerPlane === 'content' && !row.privacyMode);
  const privacy = layers.filter((row) => row.privacyMode);
  if (!layers.length)
    return (
      <p role="status" className="p-3 text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.graphicsLayersEmpty')}
      </p>
    );
  return (
    <div data-ui="gallery.videoReview.graphicsLayers" className="grid min-w-0 gap-3">
      {[viewport, content, privacy].some((stack) => stack.length > 1) && (
        <p
          role="status"
          className="flex items-start gap-2 px-2 text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          {props.locked && <LockKeyhole className="shrink-0" size={14} aria-hidden />}
          {translate(
            props.locked
              ? 'gallery.videoReview.trackEditBlocked'
              : 'gallery.videoReview.graphicsLayersHint'
          )}
        </p>
      )}
      {viewport.length > 0 && (
        <LayerStack
          {...props}
          rows={viewport}
          label={translate('gallery.videoReview.annotationViewportAttachment')}
        />
      )}
      {content.length > 0 && (
        <LayerStack
          {...props}
          rows={content}
          label={translate('gallery.videoReview.annotationContentAttachment')}
        />
      )}
      {privacy.length > 0 && (
        <LayerStack
          {...props}
          rows={privacy}
          label={translate('gallery.videoReview.privacyAreas')}
        />
      )}
    </div>
  );
}

type LayerMove = {
  id: string;
  before: string[];
  moving: Set<string>;
  handle: HTMLButtonElement;
  list: HTMLOListElement;
  pointer: { id: number; startY: number; centers: number[]; viewport: HTMLElement | null } | null;
};

function sameOrder(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function inside(list: HTMLElement, point: MouseEvent) {
  const { top, bottom, left, right } = list.getBoundingClientRect();
  return (
    point.clientY >= top && point.clientY < bottom && point.clientX >= left && point.clientX < right
  );
}

function containsPointer(move: LayerMove, event: MouseEvent) {
  const viewport = move.pointer?.viewport;
  return inside(move.list, event) && (!viewport || inside(viewport, event));
}

function layerScrollStep(move: LayerMove, event: MouseEvent) {
  const viewport = move.pointer?.viewport;
  if (!viewport || !containsPointer(move, event)) return 0;
  const { top, bottom } = viewport.getBoundingClientRect();
  // Match the edge zone and scroll speed of the image editor's layer list.
  if (event.clientY < top + 24 && viewport.scrollTop > 0) return -8;
  if (
    event.clientY > bottom - 24 &&
    viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight
  )
    return 8;
  return 0;
}

function useLayerMove(stack: string[], blocked: boolean, onReorder: ReorderLayers) {
  const [preview, setPreview] = useState<{ move: LayerMove; order: string[] } | null>(null);
  const current = useRef<typeof preview>(null);
  const positions = useRef(new Map<HTMLElement, number>());
  const move = preview?.move;
  const valid = move && !blocked && sameOrder(move.before, stack);
  const order = valid && preview ? preview.order : stack;

  function project(next: string[]) {
    const active = current.current;
    if (!active || sameOrder(active.order, next)) return;
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      const top = active.move.list.getBoundingClientRect().top;
      for (const row of active.move.list.querySelectorAll('li'))
        positions.current.set(row, row.getBoundingClientRect().top - top);
    }
    current.current = { move: active.move, order: next };
    setPreview(current.current);
  }

  function finish(accept: boolean) {
    const active = current.current;
    if (!active) return;
    current.current = null;
    positions.current.clear();
    setPreview(null);
    if (
      accept &&
      !blocked &&
      sameOrder(active.move.before, stack) &&
      !sameOrder(stack, active.order)
    ) {
      onReorder(active.move.before, active.order);
    }
  }

  const cancel = useEffectEvent(() => finish(false));
  useLayoutEffect(() => {
    if (move && !valid) cancel();
  }, [move, valid]);

  useLayoutEffect(() => {
    if (!move) return;
    if (!move.pointer) {
      move.handle.focus({ preventScroll: true });
      move.handle.scrollIntoView?.({ block: 'nearest' });
    }
    const animations: Animation[] = [];
    const top = move.list.getBoundingClientRect().top;
    for (const [row, before] of positions.current) {
      const shift = before - (row.getBoundingClientRect().top - top);
      if (!shift) continue;
      const animation = row.animate?.(
        [{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }],
        { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
      );
      if (animation) animations.push(animation);
    }
    positions.current.clear();
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [move, preview]);

  const pointAt = useEffectEvent((point: MouseEvent) => {
    const active = current.current;
    if (!active?.move.pointer) return;
    const { id, pointer, list, moving, before } = active.move;
    if (!containsPointer(active.move, point)) return project(before);
    // Measure slots once. Animated rows must never move the threshold under a stationary pointer.
    const y = point.clientY - list.getBoundingClientRect().top;
    const from = active.order.indexOf(id);
    if (active.order === before) {
      if (Math.abs(point.clientY - pointer.startY) < 4) return;
      // A disjoint selection stays disjoint until the grip crosses another row.
      const crossed = before.some(
        (item, index) =>
          !moving.has(item) &&
          (index < from ? y <= pointer.centers[index]! : y >= pointer.centers[index]!)
      );
      if (!crossed) return;
    }
    const gap = active.order.findIndex((item, index) => {
      const center = pointer.centers[index]!;
      return !moving.has(item) && (y < center || (index < from && y === center));
    });
    project(insertGraphicLayers(active.order, moving, gap < 0 ? active.order.length : gap));
  });
  const release = useEffectEvent((event: globalThis.PointerEvent) => {
    finish(!!move && containsPointer(move, event));
  });
  useLayoutEffect(() => {
    if (!move) return;
    const { pointer, list } = move;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    const blur = () => cancel();
    let frame = 0;
    const scroll = (event: globalThis.PointerEvent) => {
      const step = layerScrollStep(move, event);
      if (!step || !pointer?.viewport) return;
      pointer.viewport.scrollTop += step;
      pointAt(event);
      frame = requestAnimationFrame(() => scroll(event));
    };
    const update = (event: globalThis.PointerEvent) => {
      if (!pointer || pointer.id !== event.pointerId) return;
      pointAt(event);
      if (frame) cancelAnimationFrame(frame);
      if (layerScrollStep(move, event)) frame = requestAnimationFrame(() => scroll(event));
    };
    const end = (event: globalThis.PointerEvent) => {
      if (pointer?.id === event.pointerId) release(event);
    };
    const interrupt = (event: globalThis.PointerEvent) => {
      if (pointer?.id === event.pointerId) cancel();
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', blur);
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', interrupt);
    window.addEventListener('lostpointercapture', interrupt);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointermove', update);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', interrupt);
      window.removeEventListener('lostpointercapture', interrupt);
      if (pointer && list.hasPointerCapture?.(pointer.id)) list.releasePointerCapture(pointer.id);
    };
  }, [move]);

  function begin(id: string, handle: HTMLButtonElement, moving: Set<string>, event?: PointerEvent) {
    const list = handle.closest('ol');
    if (!list || blocked || current.current) return;
    if (event && (event.button !== 0 || event.isPrimary === false)) return;
    const top = list.getBoundingClientRect().top;
    const pointer = event
      ? {
          id: event.pointerId,
          startY: event.clientY,
          viewport: list.closest<HTMLElement>(
            '.review-track-tabpanel, .review-track-workspace-scroll'
          ),
          centers: [...list.querySelectorAll('li')].map((row) => {
            const rect = row.getBoundingClientRect();
            return rect.top + rect.height / 2 - top;
          }),
        }
      : null;
    if (event) {
      event.preventDefault();
      event.stopPropagation();
      // The list stays mounted when React moves the grip between sibling rows.
      list.setPointerCapture?.(event.pointerId);
    }
    current.current = { move: { id, before: stack, moving, handle, list, pointer }, order: stack };
    setPreview(current.current);
  }

  return { move: valid ? move : undefined, order, begin, finish, project };
}

function LayerStack(props: LayerProps & { label: string }) {
  const rows = props.rows.toSorted((a, b) => b.layerOrder! - a.layerOrder!);
  const stack = rows.map((row) => row.id);
  const hasPeers = rows.length > 1;
  const instructions = useId();
  const [checked, setChecked] = useState<string[]>([]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const selected = new Set(checked.filter((id) => hasPeers && byId.has(id)));
  const blocked = props.locked || props.disabled || !hasPeers;
  const drag = useLayerMove(stack, blocked, props.onReorder);
  const top = drag.order.findIndex((id) => selected.has(id));
  const bottom = drag.order.findLastIndex((id) => selected.has(id));
  const busy = blocked || !!drag.move;
  return (
    <div className="min-w-0">
      <div className="flex min-h-8 items-center gap-2 px-2">
        <h3 className="min-w-0 text-[13px] font-medium">{props.label}</h3>
        <span className="mr-auto text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
          {rows.length}
        </span>
        {selected.size > 0 && (
          <>
            <HistorySelectionSummary count={selected.size} hidden={0} />
            <ContentToolbarButton
              type="button"
              size="compact"
              tone="utility"
              title={translate('gallery.videoReview.trackItemsClearSelection')}
              disabled={!!drag.move}
              onClick={() => setChecked([])}
            >
              <X size={14} aria-hidden />
            </ContentToolbarButton>
          </>
        )}
      </div>
      {hasPeers && (
        <span className="sr-only" id={instructions}>
          {translate('settings.collection.dragInstructions')}
        </span>
      )}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {drag.move && !drag.move.pointer && (
          <>
            {byId.get(drag.move.id)?.label} · {drag.order.indexOf(drag.move.id) + 1} / {rows.length}
          </>
        )}
      </span>
      <ol
        className="review-graphic-layer-stack"
        aria-label={props.label}
        data-dragging={!!drag.move?.pointer || undefined}
      >
        {drag.order.map((id, index) => {
          const row = byId.get(id)!;
          const moving = selected.has(id) ? selected : new Set([id]);
          const first = selected.has(id) ? top : index;
          const last = selected.has(id) ? bottom : index;
          const time = reviewTimeLabel(row.start) + ' – ' + reviewTimeLabel(row.end);
          const label = row.layerGroup ? row.label + ' · ' + row.layerGroup.name : row.label;
          const name = label + ' · ' + time;
          const active = drag.move?.id === id;
          const shift = (up: boolean) => {
            if (blocked || (up ? first === 0 : last === rows.length - 1)) return;
            const next = insertGraphicLayers(drag.order, moving, up ? first - 1 : last + 2);
            if (drag.move) drag.project(next);
            else props.onReorder(stack, next);
          };
          const toggle = (handle: HTMLButtonElement) => {
            if (!drag.move) drag.begin(id, handle, moving);
            else if (active && !drag.move.pointer) drag.finish(true);
          };
          return (
            <li
              key={row.id}
              data-graphic-layer={row.id}
              data-graphic-group={row.layerGroup?.id}
              data-selected={selected.has(row.id) || undefined}
              data-moving={drag.move?.moving.has(id) || undefined}
              className="review-history-row review-graphic-layer"
            >
              {hasPeers && (
                <>
                  <button
                    type="button"
                    data-layer-grip=""
                    data-local-space-activation="true"
                    disabled={blocked || (!!drag.move && !active)}
                    aria-label={translate('gallery.videoReview.graphicsLayerDrag') + ' · ' + name}
                    aria-pressed={active}
                    aria-describedby={instructions}
                    title={busy ? undefined : translate('gallery.videoReview.graphicsLayerDrag')}
                    onPointerDown={(event) => drag.begin(id, event.currentTarget, moving, event)}
                    onClick={(event) => {
                      if (event.detail === 0) toggle(event.currentTarget);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) toggle(event.currentTarget);
                      } else if (
                        active &&
                        !drag.move?.pointer &&
                        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        shift(event.key === 'ArrowUp');
                      }
                    }}
                    onBlur={() => {
                      if (active && !drag.move?.pointer) drag.finish(false);
                    }}
                  >
                    <GripVertical size={16} aria-hidden />
                  </button>
                  <HistoryCheckbox
                    label={translate('gallery.videoReview.trackItemsSelect') + ' ' + name}
                    checked={selected.has(id)}
                    disabled={busy}
                    onChange={(value) => {
                      setChecked(
                        value ? [...selected, id] : [...selected].filter((item) => item !== id)
                      );
                    }}
                  />
                </>
              )}
              <button
                type="button"
                disabled={props.disabled || !!drag.move}
                className="review-graphic-layer-open"
                onClick={(event) => props.onOpen(row, event.currentTarget, event.detail === 0)}
              >
                <TrackItemBody
                  label={label}
                  time={time}
                  status={
                    row.inactive ? translate('gallery.videoReview.trackItemInactive') : undefined
                  }
                />
              </button>
              {hasPeers && (
                <div className="review-graphic-layer-actions">
                  <ContentToolbarButton
                    type="button"
                    tone="utility"
                    size="compact"
                    title={translate('gallery.videoReview.graphicsLayerUp') + ' · ' + name}
                    disabled={busy || first === 0}
                    onClick={() => shift(true)}
                  >
                    <ChevronUp size={15} aria-hidden />
                  </ContentToolbarButton>
                  <ContentToolbarButton
                    type="button"
                    tone="utility"
                    size="compact"
                    title={translate('gallery.videoReview.graphicsLayerDown') + ' · ' + name}
                    disabled={busy || last === rows.length - 1}
                    onClick={() => shift(false)}
                  >
                    <ChevronDown size={15} aria-hidden />
                  </ContentToolbarButton>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
