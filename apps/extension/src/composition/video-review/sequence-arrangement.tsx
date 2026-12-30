import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { useRef, useState } from 'react';
import { ArrowLeftRight, ArrowUpDown, Columns2, Rows2, Minus } from 'lucide-react';
import { fragmentClock } from '../../features/video/review/montage/composition-media';
import { prepareTrackClock } from '../../features/video/review/montage/clock';
import type { SequencePosition, SequenceTrack } from '../../features/video/review/montage/model';
import { arrangementCells, arrangementOrder } from '../../features/video/review/montage/placement';
import { translate } from '../../platform/i18n';
import { CompactSelect, SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import type { Controls } from './use-sequence-controls';
import { trackName } from './sequence-position';
import { SequencePoster } from './sequence-posters';

type Props = {
  track: SequenceTrack;
  value: SequencePosition;
  controls: Controls;
  change(patch: Partial<SequencePosition>): void;
};

const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;

/** Slot order is visual. It must not move any timeline row or reassign a position key. */
export function ArrangementBoard({ track, controls, value, change }: Props) {
  const { layout } = value;
  const cells = arrangementCells(track.id, value);
  const ids = cells.map((cell) => cell.id);
  const [picked, setPicked] = useState<string>();
  const drag = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const tracks = controls.sequence.tracks;
  const composition = controls.sequence.composition;
  const index =
    composition?.points.findIndex((point) => point.id === controls.focus.positionId) ?? -1;
  const pair = layout.kind === 'pair';
  const side = value.split ?? 'right';
  const vertical = side === 'top' || side === 'bottom';
  const first = side === 'left' || side === 'top';
  const active =
    picked && ids.includes(picked)
      ? picked
      : controls.track && ids.includes(controls.track.id)
        ? controls.track.id
        : track.id;
  const slot = pair ? layout.partnerId : active;
  const remaining = tracks.find((item) => !item.locked && !ids.includes(item.id));
  const other = ids.find((id) => id !== active)!;
  const swap = translate('gallery.videoReview.sequenceSwap');
  function order(members: string[]) {
    if (layout.kind === 'grid' || layout.kind === 'column')
      change({ layout: arrangementOrder(layout.kind, track.id, members) });
  }
  function exchange(a: string, b: string) {
    if (a === b || !ids.includes(a) || !ids.includes(b)) return;
    if (pair) change({ split: opposite[side] });
    else order(ids.map((id) => (id === a ? b : id === b ? a : id)));
  }
  function assign(id: string) {
    if (id === slot) return;
    if (ids.includes(id)) exchange(slot, id);
    else if (pair) change({ layout: { kind: 'pair', partnerId: id } });
    else if (slot !== track.id) order(ids.map((item) => (item === slot ? id : item)));
    setPicked(id);
  }
  function endDrag() {
    drag.current = null;
    setOver(null);
  }
  return (
    <div className="sniptale-parameter-stack">
      <div
        role="group"
        aria-label={translate('gallery.videoReview.sequenceArrangement')}
        className="relative w-full overflow-hidden rounded bg-[var(--sniptale-color-surface-panel)]"
        style={{
          height: pair
            ? vertical
              ? 96
              : 64
            : Math.max(
                100,
                34 *
                  (layout.kind === 'column'
                    ? Math.min(value.columnLimit ?? cells.length, cells.length - 1)
                    : Math.ceil(1 / (cells[0]?.box.height ?? 1)))
              ),
        }}
      >
        {cells.map(({ id, box }) => {
          const item = tracks.find((t) => t.id === id)!;
          if (box.x >= 1 || box.y >= 1) return null;
          const override = fragmentClock(
            composition,
            id,
            controls.duration,
            new Set()
          )(index, controls.time);
          const clip =
            override === undefined
              ? prepareTrackClock(item.clips).sample(controls.time)?.clip
              : override?.clip;
          const live =
            clip &&
            item.visible &&
            !item.hidden.some((range) => range.start <= controls.time && range.end > controls.time);
          const label = trackName(controls, id);
          const caption = pair ? `${label} · ${swap}` : label;
          return (
            <button
              key={id}
              type="button"
              aria-label={caption}
              data-review-cell={id}
              draggable
              onDragStart={(event) => {
                drag.current = id;
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(event) => {
                if (!drag.current || drag.current === id) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setOver(id);
              }}
              onDrop={(event) => {
                if (!drag.current) return;
                event.preventDefault();
                exchange(drag.current, id);
                endDrag();
              }}
              onDragEnd={endDrag}
              aria-pressed={pair ? undefined : active === id}
              title={caption}
              onClick={() => (pair ? exchange(active, other) : setPicked(id))}
              style={{
                left: box.x * 100 + '%',
                top: box.y * 100 + '%',
                width: box.width * 100 + '%',
                height: box.height * 100 + '%',
              }}
              className="group absolute cursor-grab p-px focus-visible:outline-none active:cursor-grabbing"
            >
              <span
                className={
                  'pointer-events-none absolute inset-px flex items-center justify-center ' +
                  'overflow-hidden rounded-sm border bg-[var(--sniptale-color-surface-hover)] ' +
                  'group-focus-visible:ring-1 group-hover:border-[var(--sniptale-color-text-secondary)] ' +
                  (over === id || (!pair && active === id)
                    ? 'border-[var(--sniptale-color-canvas-selection)]'
                    : 'border-transparent')
                }
              >
                {live && <SequencePoster clip={clip} cell />}
                <span
                  className="relative max-w-full truncate rounded-sm bg-[var(--sniptale-color-media-label)]
                    px-1.5 py-0.5 text-xs text-[var(--sniptale-color-media-ink)]"
                >
                  {label}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        {pair ? (
          <div className="min-w-0 flex-1">
            <SegmentedRow
              ariaLabel={translate('gallery.videoReview.sequencePanelSide')}
              columns={2}
              value={vertical ? 'vertical' : 'horizontal'}
              options={[
                {
                  label: translate('gallery.videoReview.sequenceColumns'),
                  value: 'horizontal',
                  icon: <Columns2 size={15} />,
                },
                {
                  label: translate('gallery.videoReview.sequenceRows'),
                  value: 'vertical',
                  icon: <Rows2 size={15} />,
                },
              ]}
              onChange={(dir) =>
                change({
                  split:
                    dir === 'horizontal' ? (first ? 'left' : 'right') : first ? 'top' : 'bottom',
                })
              }
            />
          </div>
        ) : (
          <CompactSelect
            aria-label={translate('gallery.videoReview.sequenceCell')}
            containerClassName="min-w-0 flex-1"
            value={active}
            onChange={assign}
            options={tracks.map((item) => ({
              label: trackName(controls, item.id),
              value: item.id,
              disabled: item.locked || (active === track.id && !ids.includes(item.id)),
            }))}
          />
        )}
        <ReviewButton
          className={reviewIconButtonClassName}
          label={swap}
          data-ui="gallery.videoReview.sequenceSwap"
          onClick={() => exchange(active, other)}
        >
          {pair && vertical ? <ArrowUpDown size={15} /> : <ArrowLeftRight size={15} />}
        </ReviewButton>
        {!pair && remaining && (
          <ReviewButton
            className={reviewIconButtonClassName}
            label={translate('gallery.videoReview.sequenceAddParticipant')}
            onClick={() => {
              order([...ids, remaining.id]);
              setPicked(remaining.id);
            }}
          >
            <InspectorAddIcon />
          </ReviewButton>
        )}
        {!pair && ids.length > 2 && active !== track.id && (
          <ReviewButton
            className={reviewIconButtonClassName}
            label={translate('gallery.videoReview.sequenceRemoveParticipant')}
            onClick={() => order(ids.filter((id) => id !== active))}
          >
            <Minus size={15} />
          </ReviewButton>
        )}
      </div>
      {pair && tracks.length > 2 && (
        <SelectField
          label={translate('gallery.videoReview.sequencePartner')}
          value={slot}
          onChange={assign}
          options={tracks
            .filter((item) => item.id !== track.id)
            .map((item) => ({
              label: trackName(controls, item.id),
              value: item.id,
              disabled: item.locked,
            }))}
        />
      )}
    </div>
  );
}
