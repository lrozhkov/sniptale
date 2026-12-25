import { planClipGroup } from '../../features/video/review/montage/clip-group';
import type { Group } from './use-sequence-selection';
import { previewSync } from './sequence-sync';
import { createPortal } from 'react-dom';
import { clipEnd } from '../../features/video/review/montage/clock';
import { insideSavedCut, type planClipPlacement } from '../../features/video/review/montage/clips';

import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { trackName } from './sequence-position';
import type { Controls } from './use-sequence-controls';
import type { useSourceNames } from './project-sources';

type Plan = ReturnType<typeof planClipPlacement>;
function interval(time: number) {
  return time < 0.0005 ? '< ' + formatPreciseTime(0.001) : formatPreciseTime(time);
}
export function conflictInfo(
  controls: Controls,
  plan: Plan,
  options: {
    copy?: boolean;
    group?:
      | { selection: Group; trackId: string; clipId: string; time: number; toTrackId: string }
      | undefined;
    trim?: boolean;
    name?: ReturnType<typeof useSourceNames>;
  } = {}
) {
  const track = controls.sequence.tracks.find((row) => row.id === plan.trackId);
  const row = trackName(controls, plan.trackId);
  if (!track || track.locked)
    return { title: row, detail: translate('gallery.videoReview.trackEditBlocked') };
  const blocker = plan.protectedCut ? plan.occupied.find((c) => c.cut) : plan.occupied[0];
  if (!blocker)
    return {
      title: row,
      detail: translate(
        plan.protectedCut
          ? 'gallery.videoReview.placeProtected'
          : 'gallery.videoReview.conflictSource'
      ),
    };
  const source = controls.sequence.sources.find((s) => s.id === blocker.sourceId);
  const i = track.clips.indexOf(blocker);
  const name = blocker.cut
    ? translate('gallery.videoReview.conflictCut')
    : source && options.name
      ? options.name(source, i)
      : translate('gallery.videoReview.sequenceClip').replace('{number}', String(i + 1));
  const detail =
    row +
    ' · ' +
    name +
    ' · ' +
    formatPreciseTime(blocker.start) +
    ' – ' +
    formatPreciseTime(clipEnd(blocker));
  if (plan.protectedCut)
    return { title: detail, detail: translate('gallery.videoReview.placeProtected') };
  const overlap = plan.occupied.reduce(
    (sum, c) => sum + Math.max(0, Math.min(plan.end, clipEnd(c)) - Math.max(plan.time, c.start)),
    0
  );
  const missing = blocker.start > plan.time;
  const title = translate(
    missing ? 'gallery.videoReview.conflictShort' : 'gallery.videoReview.conflictOverlap'
  ).replace('{time}', interval(missing ? plan.end - blocker.start : overlap));
  const shift = options.group
    ? translate('gallery.videoReview.dragShiftMode')
    : translate('gallery.videoReview.conflictShift').replace(
        '{time}',
        interval(plan.end - Math.max(plan.time, blocker.start))
      );
  let canShift = !options.trim && !insideSavedCut(track, plan.time);
  let overwrite = !options.copy && !options.trim;
  if (options.group) {
    const { selection, ...placement } = options.group;
    const ripple = planClipGroup(
      controls.sequence,
      { ...placement, kind: options.copy ? 'duplicate' : 'move', ripple: true },
      selection.ids
    );
    const exclude = new Set(ripple.rows.flatMap((row) => [row.source.id, row.destination.id]));
    const steps =
      ripple.rows.find((row) => row.source.id === placement.trackId)?.items.map((i) => i.step) ??
      [];
    canShift = !ripple.conflict && !previewSync(controls, exclude, steps)?.blocked;
    overwrite =
      overwrite &&
      !planClipGroup(
        controls.sequence,
        { ...placement, kind: 'move', ripple: false, overwrite: true },
        selection.ids
      ).conflict;
  }
  return { title, detail, shift: canShift ? shift : undefined, overwrite };
}
export function ConflictHint({
  info,
  trim,
}: {
  info: ReturnType<typeof conflictInfo>;
  trim: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <strong className="font-medium text-[var(--sniptale-color-danger)] [overflow-wrap:anywhere]">
        {info.title}
      </strong>
      <span className="text-[var(--sniptale-color-text-secondary)] [overflow-wrap:anywhere]">
        {info.detail}
      </span>
      {trim ? (
        <span>{translate('gallery.videoReview.conflictTrim')}</span>
      ) : info.shift || info.overwrite ? (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {info.shift && (
            <span>
              <kbd>{translate('gallery.videoReview.keyShift')}</kbd> {info.shift}
            </span>
          )}
          {info.overwrite && (
            <span>
              <kbd>3</kbd> {translate('gallery.videoReview.placeOverwrite')}
            </span>
          )}
        </span>
      ) : (
        <span>{translate('gallery.videoReview.conflictOther')}</span>
      )}
    </span>
  );
}
export function ConflictMarks({ controls, plan }: { controls: Controls; plan: Plan }) {
  const row = controls.focus.placementRows.current.get(plan.trackId);
  if (!row || !controls.duration) return null;
  return createPortal(
    <>
      {plan.occupied.map((c) => {
        const start = Math.max(plan.time, c.start),
          end = Math.min(plan.end, clipEnd(c));
        return end > start ? (
          <span
            key={c.id}
            aria-hidden
            data-review-impact="conflict"
            style={{
              left: (100 * start) / controls.duration + '%',
              width: (100 * (end - start)) / controls.duration + '%',
            }}
          />
        ) : null;
      })}
    </>,
    row
  );
}
