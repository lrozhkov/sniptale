import { useContext, useMemo, type ReactNode } from 'react';
import {
  clipTimingItems,
  timingClips,
  timingOwners,
  timingTargets,
  type ClipTimingCommand,
} from '../../features/video/review/montage/clip-timing';
import { SelectField } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { trackName } from './sequence-position';
import { SequenceControlsContext } from './use-sequence-controls';

export function ClipOwnerField({
  kind,
  itemId,
  disabled,
  fallback = null,
}: {
  kind?: ClipTimingCommand['items'][number]['kind'] | undefined;
  itemId?: string | undefined;
  disabled?: boolean | undefined;
  fallback?: ReactNode;
}) {
  const controls = useContext(SequenceControlsContext);
  const sequence = controls?.cuts?.mode === 'basic' ? undefined : controls?.sequence;
  const snapshot = controls?.resource.session.getSnapshot();
  const content = snapshot?.document.advancedContent;
  const locks = snapshot?.snapshot?.workspace.advanced.ui.lockedTracks;
  const item = useMemo(
    () =>
      sequence && content && kind && itemId
        ? clipTimingItems(sequence, content, timingClips(sequence), locks, true).find(
            (x) => x.kind === kind && x.itemId === itemId
          )
        : undefined,
    [sequence, content, locks, kind, itemId]
  );
  if (!controls || !sequence || !item) return fallback;
  const owners = timingOwners(sequence, item);
  const targets = timingTargets(sequence, item);
  if (!owners.length && !targets.length) return fallback;
  const label = (trackId: string, start: number) =>
    trackName(controls, trackId) + ' · ' + formatPreciseTime(start).replace(/\.000$/, '');
  const current = sequence.tracks.flatMap((t) =>
    t.clips.filter((c) => owners.includes(c.id)).map((c) => label(t.id, c.start))
  );
  const options = [
    { value: 'independent', label: translate('gallery.videoReview.ownerIndependent') },
    ...(current.length ? [{ value: 'current', label: current.join(', ') }] : []),
    ...targets.map(({ clip, track, start }) => {
      const from = formatPreciseTime(item.start);
      const to = formatPreciseTime(start);
      return {
        value: 'clip:' + clip.id,
        label: label(track.id, clip.start),
        ...(Math.abs(start - item.start) > 1e-7 && from !== to
          ? { description: from + ' → ' + to }
          : {}),
      };
    }),
  ];
  return (
    <div className="min-w-0">
      <SelectField
        label={translate('gallery.videoReview.audioBinding')}
        disabled={!!disabled || controls.blocked || controls.timingPending || !!item.unavailable}
        value={current.length ? 'current' : 'independent'}
        options={options}
        onChange={(value) => {
          if (value === 'current') return;
          const destination = targets.find((t) => 'clip:' + t.clip.id === value)?.clip.id;
          if (!destination && (value !== 'independent' || !owners.length)) return;
          controls.apply({
            kind: 'clip-timing',
            items: [{ kind: item.kind, itemId: item.itemId }],
            follow: !!destination,
            clips: destination ? [destination] : owners,
            ...(destination && { destination }),
          });
        }}
      />
      {item.unavailable && (
        <div className="text-xs">
          {translate(
            item.unavailable === 'locked'
              ? 'gallery.videoReview.trackEditBlocked'
              : item.unavailable === 'clock'
                ? 'gallery.videoReview.timingClock'
                : 'gallery.videoReview.timingPartial'
          )}
        </div>
      )}
      {controls.timingFailed && (
        <div role="alert">{translate('gallery.videoReview.timingFailed')}</div>
      )}
    </div>
  );
}
