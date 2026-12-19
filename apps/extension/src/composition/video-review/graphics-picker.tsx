import { useLayoutEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { translate } from '../../platform/i18n';
import { reviewTimeLabel } from './controls';

export type GraphicsPoint = {
  anchor: HTMLElement;
  x: number;
  y: number;
  time: number;
};

function usePickerPosition(point: GraphicsPoint, close: () => void) {
  const [position, setPosition] = useState({ x: point.x, y: point.y });
  const cancel = useRef(close);
  cancel.current = close;
  useLayoutEffect(() => {
    const { anchor } = point;
    const viewport = anchor.closest('[data-ui="gallery.videoReview.timelineViewport"]');
    if (!viewport) return;
    const initial = anchor.getBoundingClientRect();
    const fraction = (point.x - initial.left) / Math.max(1, initial.width);
    const update = () => {
      const box = anchor.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      const left = Math.max(0, bounds.left),
        right = Math.min(window.innerWidth, bounds.right);
      const top = Math.max(0, bounds.top),
        bottom = Math.min(window.innerHeight, bounds.bottom);
      if (
        !anchor.isConnected ||
        box.bottom <= top ||
        box.top >= bottom ||
        box.right <= left ||
        box.left >= right
      ) {
        cancel.current();
        if (anchor.isConnected) anchor.focus({ preventScroll: true });
        return;
      }
      setPosition({
        x: Math.min(right, Math.max(left, box.left + box.width * fraction)),
        y: Math.min(bottom, Math.max(top, box.top + point.y - initial.top)),
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(anchor);
    observer?.observe(viewport);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    update();
    return () => {
      observer?.disconnect();
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [point]);
  return position;
}

/** The popup owns the temporary preview. No project visibility command is issued. */
export function GraphicsPicker(props: {
  point: GraphicsPoint;
  rows: readonly { id: string; label: string; start: number; end: number; enabled: boolean }[];
  onSolo(id: string): (() => void) | undefined;
  onSelect(id: string): void;
  onClose(): void;
}) {
  const { anchor, time } = props.point;
  const { x, y } = usePickerPosition(props.point, props.onClose);
  const surface = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [solo, setSolo] = useState<string | null>(null);
  const active = solo && props.rows.some((row) => row.id === solo && row.enabled) ? solo : null;
  useLayoutEffect(() => {
    return active ? latest.current.onSolo(active) : undefined;
  }, [active]);
  useLayoutEffect(() => {
    const close = () => latest.current.onClose();
    const outside = (e: Event) => {
      if (e.target instanceof Node && !surface.current?.contains(e.target)) close();
    };
    surface.current?.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('blur', close);
    };
  }, [anchor]);
  const width = Math.min(284, window.innerWidth - 24);
  const above = y > window.innerHeight / 2;
  const heading = translate('gallery.videoReview.graphicsAtTime');
  const button =
    'rounded hover:bg-[var(--sniptale-color-surface-hover)] ' +
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-current';
  return (
    <ContentPopoverAdapter
      isOpen
      anchorEl={anchor}
      portalTarget={anchor.closest('dialog') ?? document.body}
      popoverRef={surface}
      dataUi="gallery.videoReview.graphicsPicker"
      className="sniptale-content-popover--compact sniptale-parameter-menu
        !rounded-[var(--sniptale-radius-sm)] !bg-[var(--sniptale-color-surface-panel)]"
      style={{
        position: 'fixed',
        width,
        left: Math.max(12, Math.min(x, window.innerWidth - width - 12)),
        top: above ? y - 4 : y + 4,
        transform: above ? 'translateY(-100%)' : undefined,
        zIndex: 2147483647,
      }}
    >
      <div
        role="dialog"
        aria-label={heading}
        className="overflow-y-auto p-1"
        style={{ maxHeight: Math.min(320, (above ? y : window.innerHeight - y) - 26) }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            props.onClose();
            anchor.focus({ preventScroll: true });
          }
        }}
      >
        <div className="flex items-center justify-between px-2 py-1 text-[13px] font-semibold">
          {heading}
          <span className="tabular-nums">{reviewTimeLabel(time)}</span>
        </div>
        {props.rows.map((row) => (
          <div
            key={row.id}
            className={
              'flex items-center gap-1 rounded ' +
              (active === row.id ? 'bg-[var(--sniptale-color-surface-hover)]' : '')
            }
          >
            <button
              type="button"
              className={button + ' min-w-0 flex-1 px-2 py-1 text-left'}
              onClick={() => {
                props.onClose();
                props.onSelect(row.id);
              }}
            >
              <span className="block truncate text-[13px]">{row.label}</span>
              <span className="block text-[11px] tabular-nums opacity-75">
                {!row.enabled && translate('gallery.videoReview.itemDisabled') + ' · '}
                {reviewTimeLabel(row.start)} – {reviewTimeLabel(row.end)}
              </span>
            </button>
            {row.enabled && (
              <button
                type="button"
                aria-pressed={active === row.id}
                title={translate('gallery.videoReview.graphicsSolo')}
                aria-label={translate('gallery.videoReview.graphicsSolo') + ' · ' + row.label}
                className={
                  button + ' shrink-0 p-2 aria-pressed:bg-[var(--sniptale-color-surface-hover)]'
                }
                onClick={() => setSolo(active === row.id ? null : row.id)}
              >
                <Eye
                  size={16}
                  aria-hidden
                  className={active === row.id ? 'opacity-100' : 'opacity-60'}
                />
              </button>
            )}
          </div>
        ))}
      </div>
    </ContentPopoverAdapter>
  );
}
