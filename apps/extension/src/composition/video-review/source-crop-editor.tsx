import { Check, RefreshCw, RotateCcw } from 'lucide-react';
import { CANVAS_SELECTION_METRICS } from '../../ui/drawing-tools/selection-chrome';
import { ReviewFocusFrame, type FocusCorner } from './focus-area-frame';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { useStandaloneNavigationBlock } from './standalone-navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getComposedEventTargetElement } from '@sniptale/ui/dom-events';
import { fitQuickEditSourceCrop } from '../../features/video/review/advanced/canvas';
import type {
  QuickEditCanvasSize,
  QuickEditRect,
} from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { PreviewLoadingOverlay } from './preview-loading-overlay';
import { PreviewNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { useZoomPreviewFrame, useZoomPreviewSource } from './use-zoom-preview-source';

/** One local crop draft uses the existing source decoder and commits through the scene owner. */
export function ReviewSourceCropEditor(props: {
  file: ReviewOriginal;
  source: { width: number; height: number };
  sourceTime: number;
  canvas: QuickEditCanvasSize;
  initialCrop?: QuickEditRect | undefined;
  onDraftChange?(crop: QuickEditRect): void;
  onApply(crop: QuickEditRect): void;
  onCancel(): void;
}) {
  const loader = useZoomPreviewSource(props.file);
  useStandaloneNavigationBlock(true);
  const [sourceTime] = useState(props.sourceTime);
  const { frame, status, retry } = useZoomPreviewFrame(loader, sourceTime);
  const maximum = fitQuickEditSourceCrop(props.source, props.canvas);
  const [draft, setDraft] = useState(
    () => props.initialCrop ?? fitQuickEditSourceCrop(props.source, props.canvas, props.canvas.crop)
  );
  const [sizePreview, setSizePreview] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const resize = (current: QuickEditRect, fraction: number) => {
    const width = maximum.width * fraction;
    const height = maximum.height * fraction;
    return {
      width,
      height,
      x: Math.max(0, Math.min(1 - width, current.x + (current.width - width) / 2)),
      y: Math.max(0, Math.min(1 - height, current.y + (current.height - height) / 2)),
    };
  };
  const visibleCrop = sizePreview === null ? draft : resize(draft, sizePreview / 100);
  const [activeGrip, setActiveGrip] = useState<FocusCorner | null>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    crop: QuickEditRect;
    resize: FocusCorner | null;
  } | null>(null);
  const cancel = props.onCancel;
  const { initialCrop, onDraftChange } = props;
  useLayoutEffect(() => {
    if (!initialCrop) canvas.current?.focus();
  }, [initialCrop]);
  useLayoutEffect(() => {
    if (!drag.current) onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (panel.current?.closest('[hidden], details:not([open])')) return;
      const target = getComposedEventTargetElement(event);
      const owner = panel.current?.closest(
        '[data-presentation="all"] [data-ui="gallery.videoReview.canvasSettings"]'
      );
      if (target && owner && !owner.contains(target)) return;
      if (target?.closest('[role="listbox"],[aria-haspopup="listbox"][aria-expanded="true"]'))
        return;
      if (
        target &&
        panel.current?.contains(target) &&
        (sizePreview !== null || target.closest('.sniptale-numeric-value input'))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      const current = drag.current;
      if (current) {
        setDraft(current.crop);
        drag.current = null;
        setActiveGrip(null);
        if (canvas.current?.hasPointerCapture(current.id))
          canvas.current.releasePointerCapture(current.id);
      } else cancel();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [cancel, sizePreview]);
  useEffect(() => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context || !frame) return;
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(frame.image, 0, 0, target.width, target.height);
    const x = visibleCrop.x * target.width,
      y = visibleCrop.y * target.height;
    const width = visibleCrop.width * target.width,
      height = visibleCrop.height * target.height;
    context.fillStyle = '#00000099';
    context.fillRect(0, 0, target.width, y);
    context.fillRect(0, y + height, target.width, target.height - y - height);
    context.fillRect(0, y, x, height);
    context.fillRect(x + width, y, target.width - x - width, height);
  }, [frame, visibleCrop]);
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    };
  };
  const gripAt = (at: { x: number; y: number }, bounds: DOMRect): FocusCorner | null => {
    const right = at.x > draft.x + draft.width / 2;
    const bottom = at.y > draft.y + draft.height / 2;
    const x = draft.x + (right ? draft.width : 0);
    const y = draft.y + (bottom ? draft.height : 0);
    const radius = CANVAS_SELECTION_METRICS.hit / 2;
    if (
      Math.abs(at.x - x) * bounds.width > Math.min(radius, (draft.width * bounds.width) / 3) ||
      Math.abs(at.y - y) * bounds.height > Math.min(radius, (draft.height * bounds.height) / 3)
    )
      return null;
    return bottom ? (right ? 'se' : 'sw') : right ? 'ne' : 'nw';
  };
  const minimum = Math.max(
    1 / props.source.width / maximum.width,
    1 / props.source.height / maximum.height
  );
  return (
    <div
      ref={panel}
      className="sniptale-parameter-stack"
      data-ui="gallery.videoReview.sourceCropEditor"
    >
      <div className="review-source-crop-preview">
        <div
          className="relative mx-auto w-full overflow-hidden rounded"
          style={{ maxWidth: (240 * props.source.width) / props.source.height }}
        >
          <canvas
            ref={canvas}
            width={480}
            height={Math.max(1, Math.round((480 * props.source.height) / props.source.width))}
            className="block w-full touch-none rounded focus-visible:outline focus-visible:outline-2
              focus-visible:-outline-offset-2 focus-visible:outline-[var(--sniptale-color-focus-ring)]"
            role="application"
            tabIndex={0}
            aria-label={translate('gallery.videoReview.sourceCropArea')}
            onKeyDown={(event) => {
              const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
              const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
              if (!dx && !dy) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 1;
              setDraft((current) => ({
                ...current,
                x: Math.max(
                  0,
                  Math.min(1 - current.width, current.x + (dx * step) / props.source.width)
                ),
                y: Math.max(
                  0,
                  Math.min(1 - current.height, current.y + (dy * step) / props.source.height)
                ),
              }));
            }}
            onPointerDown={(event) => {
              if (event.button !== 0 || !frame || drag.current) return;
              const at = point(event),
                bounds = event.currentTarget.getBoundingClientRect();
              const resizing = gripAt(at, bounds);
              if (
                !resizing &&
                (at.x < draft.x ||
                  at.x > draft.x + draft.width ||
                  at.y < draft.y ||
                  at.y > draft.y + draft.height)
              )
                return;
              event.preventDefault();
              event.currentTarget.focus();
              setActiveGrip(resizing);
              drag.current = { ...at, id: event.pointerId, crop: draft, resize: resizing };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const active = drag.current;
              const at = point(event);
              const bounds = event.currentTarget.getBoundingClientRect();
              const grip = active ? active.resize : gripAt(at, bounds);
              event.currentTarget.style.cursor = grip
                ? grip === 'nw' || grip === 'se'
                  ? 'nwse-resize'
                  : 'nesw-resize'
                : active
                  ? 'grabbing'
                  : at.x >= draft.x &&
                      at.x <= draft.x + draft.width &&
                      at.y >= draft.y &&
                      at.y <= draft.y + draft.height
                    ? 'grab'
                    : 'default';
              if (!active || active.id !== event.pointerId) return;
              const crop = active.crop;
              if (active.resize) {
                const right = active.resize.endsWith('e');
                const bottom = active.resize.startsWith('s');
                const x = right ? crop.x : crop.x + crop.width;
                const y = bottom ? crop.y : crop.y + crop.height;
                const dx = (at.x - active.x) * (right ? 1 : -1);
                const dy = (at.y - active.y) * (bottom ? 1 : -1);
                const ratio = crop.width / crop.height;
                const delta =
                  Math.abs(dx * bounds.width) >= Math.abs(dy * bounds.height) ? dx : dy * ratio;
                const width = Math.max(
                  maximum.width * minimum,
                  Math.min(right ? 1 - x : x, (bottom ? 1 - y : y) * ratio, crop.width + delta)
                );
                const height = width / ratio;
                setDraft({ x: right ? x : x - width, y: bottom ? y : y - height, width, height });
              } else
                setDraft({
                  ...crop,
                  x: Math.max(0, Math.min(1 - crop.width, crop.x + at.x - active.x)),
                  y: Math.max(0, Math.min(1 - crop.height, crop.y + at.y - active.y)),
                });
            }}
            onPointerUp={(event) => {
              if (drag.current?.id !== event.pointerId) return;
              if (!drag.current.resize) event.currentTarget.style.cursor = 'grab';
              drag.current = null;
              onDraftChange?.(draft);
              setActiveGrip(null);
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onLostPointerCapture={() => {
              if (drag.current) setDraft(drag.current.crop);
              drag.current = null;
              setActiveGrip(null);
            }}
            onPointerCancel={() => {
              if (drag.current) setDraft(drag.current.crop);
              drag.current = null;
              setActiveGrip(null);
            }}
          />
          {frame && (
            <div className="review-crop-guides pointer-events-none absolute inset-0" aria-hidden>
              <ReviewFocusFrame
                area={visibleCrop}
                output={{ width: 1, height: 1 }}
                visible
                pointerInteraction
                borderWidth={1}
                activeGrip={activeGrip}
              />
            </div>
          )}
          <PreviewLoadingOverlay
            active={status === 'loading'}
            label={translate('gallery.videoReview.previewLoading')}
          />
        </div>
        {status === 'failed' ? (
          <>
            <p role="status" className="text-xs">
              {translate('gallery.videoReview.previewFailed')}
            </p>
            <ReviewButton
              leadingIcon={RefreshCw}
              label={translate('gallery.videoReview.retry')}
              onClick={retry}
            />
          </>
        ) : null}
      </div>
      <PreviewNumericRow
        label={translate('gallery.videoReview.sourceCropSize')}
        rangePresentation="field"
        unit="%"
        min={minimum * 100}
        max={100}
        step={1}
        value={(draft.width / maximum.width) * 100}
        onPreview={setSizePreview}
        onChange={(value) => setDraft((current) => resize(current, value / 100))}
      />
      <div className="review-source-crop-actions">
        <ReviewButton
          leadingIcon={RotateCcw}
          label={translate('gallery.videoReview.sourceCropReset')}
          onClick={() => setDraft(maximum)}
        />
        <div className="ml-auto flex flex-wrap gap-1">
          <ReviewButton label={translate('common.actions.cancel')} onClick={props.onCancel} />
          <ReviewButton
            leadingIcon={Check}
            label={translate('gallery.videoReview.sourceCropApply')}
            primary
            onClick={() => props.onApply(draft)}
          />
        </div>
      </div>
    </div>
  );
}
