import { useRef, useState, type DragEvent } from 'react';
import { ChevronDown, ChevronUp, GripVertical, X } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { HistoryCheckbox } from './action-history-list';
import { ReviewButton, reviewCompactTrackButtonClassName, reviewTimeLabel } from './controls';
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
  const content = layers.filter((row) => row.layerPlane === 'content');
  if (!layers.length)
    return (
      <p role="status" className="p-3 text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.graphicsLayersEmpty')}
      </p>
    );
  return (
    <div data-ui="gallery.videoReview.graphicsLayers">
      <p className="px-2 py-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.graphicsLayersHint')}
      </p>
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
    </div>
  );
}

function LayerStack(props: LayerProps & { label: string }) {
  const rows = props.rows.toSorted((a, b) => b.layerOrder! - a.layerOrder!);
  const stack = rows.map((row) => row.id);
  const [checked, setChecked] = useState<string[]>([]);
  const available = new Set(stack);
  const selected = new Set(checked.filter((id) => available.has(id)));
  const top = stack.findIndex((id) => selected.has(id));
  const bottom = stack.findLastIndex((id) => selected.has(id));
  const drag = useRef<{ stack: string[]; moving: Set<string> } | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const blocked = props.locked || props.disabled || rows.length < 2;
  const group = (id: string) => (selected.has(id) ? selected : new Set([id]));
  const finish = () => {
    drag.current = null;
    setGap(null);
  };
  const move = (moving: Set<string>, to: number) => {
    if (blocked) return;
    const next = insertGraphicLayers(stack, moving, to);
    if (next.some((id, i) => id !== stack[i])) props.onReorder(stack, next);
  };
  return (
    <div>
      <div className="flex h-8 items-center gap-1 px-2 text-xs font-medium">
        <span className="flex-1">
          {props.label} · {rows.length}
        </span>
        {selected.size > 0 && (
          <ReviewButton
            label={translate('gallery.videoReview.trackItemsClearSelection')}
            className={reviewCompactTrackButtonClassName}
            onClick={() => setChecked([])}
          >
            <X size={14} aria-hidden />
          </ReviewButton>
        )}
      </div>
      <ol className="m-0 list-none p-0" aria-label={props.label}>
        {rows.map((row, index) => {
          const moving = group(row.id);
          const first = selected.has(row.id) ? top : index;
          const last = selected.has(row.id) ? bottom : index;
          const time = reviewTimeLabel(row.start) + ' – ' + reviewTimeLabel(row.end);
          const name = row.label + ' · ' + time;
          const target = (event: DragEvent<HTMLLIElement>) => {
            const rect = event.currentTarget.getBoundingClientRect();
            return index + Number(event.clientY >= rect.top + rect.height / 2);
          };
          return (
            <li
              key={row.id}
              data-graphic-layer={row.id}
              data-selected={selected.has(row.id) || undefined}
              className="review-graphic-layer"
              data-insert={
                gap === index
                  ? 'before'
                  : gap === rows.length && index === rows.length - 1
                    ? 'after'
                    : undefined
              }
              onDragOver={(event) => {
                if (!drag.current || blocked) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setGap(target(event));
              }}
              onDrop={(event) => {
                const source = drag.current;
                if (!source) return;
                event.preventDefault();
                finish();
                if (
                  source.stack.length === stack.length &&
                  source.stack.every((id, i) => id === stack[i])
                )
                  move(source.moving, target(event));
              }}
            >
              <span
                draggable={!blocked}
                title={translate('gallery.videoReview.graphicsLayerDrag')}
                className="flex h-8 w-5 shrink-0 items-center justify-center"
                onDragStart={(event) => {
                  if (blocked) return event.preventDefault();
                  drag.current = { stack, moving };
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('application/x-sniptale-graphic-layer', row.id);
                  event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 12, 16);
                }}
                onDragEnd={finish}
              >
                <GripVertical size={15} aria-hidden />
              </span>
              <HistoryCheckbox
                label={translate('gallery.videoReview.trackItemsSelect') + ' ' + name}
                checked={selected.has(row.id)}
                disabled={blocked}
                onChange={(value) => {
                  setChecked(
                    value ? [...selected, row.id] : [...selected].filter((id) => id !== row.id)
                  );
                }}
              />
              <button
                type="button"
                disabled={props.disabled}
                className="min-w-0 flex-1 text-left"
                onClick={(event) => props.onOpen(row, event.currentTarget, event.detail === 0)}
              >
                <TextWithOverflowHint className="block truncate text-[13px]" text={row.label} />
                <span className="block truncate text-[11px] tabular-nums text-[var(--sniptale-color-text-secondary)]">
                  {time}
                  {row.inactive && ' · ' + translate('gallery.videoReview.trackItemInactive')}
                </span>
              </button>
              <ReviewButton
                label={translate('gallery.videoReview.graphicsLayerUp') + ' · ' + name}
                className={reviewCompactTrackButtonClassName}
                disabled={blocked || first === 0}
                onClick={() => move(moving, first - 1)}
              >
                <ChevronUp size={15} aria-hidden />
              </ReviewButton>
              <ReviewButton
                label={translate('gallery.videoReview.graphicsLayerDown') + ' · ' + name}
                className={reviewCompactTrackButtonClassName}
                disabled={blocked || last === rows.length - 1}
                onClick={() => move(moving, last + 2)}
              >
                <ChevronDown size={15} aria-hidden />
              </ReviewButton>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
