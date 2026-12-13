import { useLayoutEffect, useRef } from 'react';
import { startWindowPointerSession } from '../../../../interaction/pointer-session';
import { RULER_HEIGHT } from '../../interaction-state/helpers';
import type { ProjectTimelineProps } from '../../types';

export function useTimelineMarquee(
  projectId: string,
  select: ProjectTimelineProps['onSelectClip']
) {
  const box = useRef<HTMLDivElement>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const consume = useRef(false);
  useLayoutEffect(() => () => cleanup.current?.(), [projectId]);
  function begin(event: React.PointerEvent<HTMLDivElement>) {
    consume.current = false;
    if (
      event.button !== 0 ||
      !(event.ctrlKey || event.metaKey) ||
      !(event.target instanceof Element) ||
      !event.target.closest('[data-track-lane-id]') ||
      event.target.closest('[data-timeline-object], button, input, select, textarea, [role=slider]')
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    cleanup.current?.();
    consume.current = true;
    const canvas = event.currentTarget;
    canvas.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    let bounds: DOMRect | null = null;
    const hide = () => {
      if (box.current) box.current.hidden = true;
      cleanup.current = null;
    };
    const stop = startWindowPointerSession({
      onMove(pointer) {
        const node = box.current;
        if (!node || pointer.pointerId !== event.pointerId) return;
        const view = canvas.getBoundingClientRect();
        const left = Math.max(view.left, Math.min(startX, pointer.clientX));
        const top = Math.max(view.top + RULER_HEIGHT, Math.min(startY, pointer.clientY));
        const right = Math.min(view.left + canvas.clientWidth, Math.max(startX, pointer.clientX));
        const bottom = Math.min(view.top + canvas.clientHeight, Math.max(startY, pointer.clientY));
        bounds = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
        node.hidden = false;
        Object.assign(node.style, {
          left: left - view.left + canvas.scrollLeft + 'px',
          top: top - view.top + canvas.scrollTop + 'px',
          width: bounds.width + 'px',
          height: bounds.height + 'px',
        });
      },
      onCancel: hide,
      onEnd() {
        hide();
        const area = bounds;
        if (!area || Math.max(area.width, area.height) < 4) return;
        const ids = [
          ...canvas.querySelectorAll<HTMLElement>('[data-project-timeline-clip]'),
        ].flatMap((clip) => {
          const rect = clip.getBoundingClientRect();
          return rect.width &&
            rect.height &&
            rect.right > area.left &&
            rect.left < area.right &&
            rect.bottom > area.top &&
            rect.top < area.bottom
            ? [clip.dataset['projectTimelineClip']!]
            : [];
        });
        select(ids[0] ?? null, { kind: 'marquee', clipIds: ids });
      },
    });
    cleanup.current = () => {
      stop();
      hide();
    };
  }
  return {
    begin,
    consumeClick(event: React.MouseEvent) {
      if (!consume.current || !event.detail) return;
      consume.current = false;
      event.stopPropagation();
      event.preventDefault();
    },
    overlay: (
      <div
        ref={box}
        hidden
        aria-hidden="true"
        data-ui="video-editor.timeline.marquee"
        className={
          'pointer-events-none absolute z-40 border border-[var(--sniptale-color-accent)] ' +
          'bg-[color-mix(in_srgb,var(--sniptale-color-accent)_12%,transparent)]'
        }
      />
    ),
  };
}
