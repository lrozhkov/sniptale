import { reviewSegmentSourceTime } from '../../features/video/review/time-segment';
import { captureTrackRange } from '../../features/video/review/montage/composition-media';
import { CopyPlus, Trash2 } from 'lucide-react';
import type {
  CompositionFragment,
  SequenceTrack,
  SequenceClip,
  SequenceComposition,
} from '../../features/video/review/montage/model';
import {
  clipEnd,
  prepareTrackClock,
  previousInstant,
} from '../../features/video/review/montage/clock';
import {
  compositionItem,
  compositionOf,
  compositionSolo,
  removeCompositionTrack,
  updateCompositionPosition,
  withItem,
  withScene,
} from '../../features/video/review/montage/composition';
import {
  arrangementMembers,
  arrangementOrder,
} from '../../features/video/review/montage/placement';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { translate } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import { trackName } from './sequence-position';
import { SequencePoster } from './sequence-posters';
import type { Controls } from './sequence-controls';

function filmFrame(sourceId: string, start: number, end: number): SequenceClip {
  return {
    id: sourceId,
    occurrenceId: sourceId,
    sourceId,
    start: 0,
    sourceStart: start,
    sourceEnd: Math.min(end, start + 0.001),
    rate: 1,
    holds: [],
  };
}

function addFragment(
  controls: Controls,
  owner: SequenceTrack,
  index: number,
  fragment: CompositionFragment,
  id: string
) {
  const key = controls.focus.positionId;
  const current = compositionOf(controls.sequence);
  const scene = current.points[index] ?? current.initial;
  let next: SequenceComposition = { ...current, slots: [...(current.slots ?? []), id] };
  next = withItem(next, key, [id], { fragment, hidden: false });
  if (scene.carousel)
    return withScene(next, key, {
      carousel: { ...scene.carousel, ids: [...scene.carousel.ids, id] },
    });
  const pose = owner.positions[index] ?? owner.position;
  const layout = pose.layout;
  const members = arrangementMembers(owner.id, layout);
  const windows =
    !compositionSolo(current, scene) &&
    controls.sequence.tracks.some((entry) => {
      const item = compositionItem(current, scene, entry.id);
      return !item.hidden && (item.position ?? entry.position).layout.kind === 'window';
    });
  if (layout.kind === 'window' || (layout.kind === 'full' && windows)) {
    const width = 0.36;
    const i = (current.slots?.length ?? 0) % 4;
    const x = i % 2 ? 0.04 : 0.6;
    const y = i < 2 ? 0.6 : 0.04;
    return withItem(next, key, [id], {
      position: { layout: { kind: 'window' }, placement: { x, y, width, height: width } },
    });
  }
  const target =
    members.length === 1
      ? { kind: 'pair' as const, partnerId: id }
      : arrangementOrder(layout.kind === 'column' ? 'column' : 'grid', owner.id, [...members, id]);
  const base = { ...controls.sequence, composition: next };
  return updateCompositionPosition(base, owner.id, { ...pose, layout: target }, true);
}

export function FragmentFields({
  controls,
  track,
  owner,
  index,
  pick,
}: {
  controls: Controls;
  track: SequenceTrack;
  owner: SequenceTrack;
  index: number;
  pick(id: string | undefined): void;
}) {
  const { sequence, time } = controls;
  const range = controls.range ?? controls.focus.fragmentRange;
  const composition = compositionOf(sequence);
  const key = controls.focus.positionId;
  const scene = composition.points[index] ?? composition.initial;
  const item = compositionItem(composition, scene, track.id);
  const virtual = composition.slots?.includes(track.id);
  const sources = sequence.sources.filter(isSequenceVideo);
  const sample = prepareTrackClock(track.clips).sample(time);
  const source =
    sources.find(
      (s) => s.id === (item.fragment?.sourceId ?? sample?.clip.sourceId ?? track.clips[0]?.sourceId)
    ) ?? sources[0];
  if (!source) return null;
  const fragment: CompositionFragment = item.fragment ?? {
    sourceId: source.id,
    start: Math.max(
      0,
      Math.min(
        source.duration - Math.min(0.001, source.duration),
        (sample?.address.sourceTime ?? 0) - (sample?.clip.syncOffset ?? 0)
      )
    ),
    end: source.duration,
    mode: 'hold',
  };
  const change = (fragment: CompositionFragment | null) =>
    controls.apply({
      kind: 'composition',
      value: withItem(composition, key, [track.id], { fragment }),
    });
  const sequences = sequence.tracks.flatMap((t) => {
    const first = t.clips.find((clip) => !clip.cut);
    const last = t.clips.findLast((clip) => !clip.cut);
    if (!first || !last) return [];
    const start = range?.start ?? first.start;
    const end = range?.end ?? clipEnd(last);
    const fragment = captureTrackRange(t, { start, end });
    if (!fragment?.montage || fragment.montage.clips.length < 2) return [];
    return [
      {
        value: JSON.stringify(['montage', t.id]),
        label:
          translate('gallery.videoReview.fragmentMontage')
            .replace('{track}', trackName(controls, t.id))
            .replace('{count}', String(fragment.montage.clips.length)) +
          ' · ' +
          formatPreciseTime(start) +
          ' – ' +
          formatPreciseTime(end),
        fragment,
      },
    ];
  });
  const clips = sequence.tracks.flatMap((t) =>
    t.clips.flatMap((clip) => {
      if (clip.cut) return [];
      const start = range ? Math.max(range.start, clip.start) : clip.start;
      const end = range ? Math.min(range.end, clipEnd(clip)) : clipEnd(clip);
      if (end <= start) return [];
      const clock = prepareTrackClock([clip]);
      const a = clock.sample(start),
        b = clock.sample(previousInstant(end));
      const media = sources.find((s) => s.id === clip.sourceId);
      if (!a || !b || !media) return [];
      const offset = clip.syncOffset ?? 0;
      const first = Math.max(0, a.address.sourceTime - offset);
      const last = Math.min(
        media.duration,
        (b.segment.kind === 'freeze'
          ? b.address.sourceTime
          : reviewSegmentSourceTime(b.segment, end)) - offset
      );
      if (first >= media.duration || last < first) return [];
      const still = first === last;
      return [
        {
          value: clip.id,
          label:
            trackName(controls, t.id) +
            ' · ' +
            formatPreciseTime(start) +
            ' – ' +
            formatPreciseTime(end),
          fragment: {
            sourceId: media.id,
            start: first,
            end: still ? media.duration : last,
            mode: still ? ('still' as const) : fragment.mode,
          },
        },
      ];
    })
  );
  const choices = [...sequences, ...clips];
  const active = item.fragment;
  const montage = active?.montage;
  const clock = montage && prepareTrackClock(montage.clips);
  const limit = montage ? Math.max(active.end, clipEnd(montage.clips.at(-1)!)) : source.duration;
  const lower = montage ? Math.min(active.start, montage.clips[0]!.start) : 0;
  const still = active?.mode === 'still';
  const selectedMode = active ? (still ? 'still' : 'fragment') : 'timeline';
  const epsilon = Math.min(0.001, source.duration);
  const lockedTrack = sequence.tracks.find((entry) => entry.locked);
  const button = ' review-inspector-parameter-command !w-full';
  const add = translate('gallery.videoReview.fragmentAdd');
  const remove = translate('gallery.videoReview.fragmentRemove');
  return (
    <div className="sniptale-parameter-stack">
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.fragmentMode')}
        value={selectedMode}
        options={(['timeline', 'fragment', 'still'] as const).map((mode) => ({
          value: mode,
          label: translate(`gallery.videoReview.fragment_${mode}`),
          disabled: mode === 'timeline' && !!virtual,
        }))}
        onChange={(mode) => {
          if (mode === selectedMode) return;
          change(
            mode === 'timeline' ? null : { ...fragment, mode: mode === 'still' ? 'still' : 'hold' }
          );
        }}
      />
      {choices.length > 0 && (
        <SelectField
          className={reviewSelectFieldClassName}
          value=""
          label={translate(
            range ? 'gallery.videoReview.fragmentRange' : 'gallery.videoReview.fragmentClip'
          )}
          placeholder={translate('gallery.videoReview.fragmentChoose')}
          options={choices}
          onChange={(id) => {
            const selected = choices.find((c) => c.value === id);
            if (selected) change(selected.fragment);
          }}
        />
      )}
      {active && (
        <>
          <SelectField
            className={reviewSelectFieldClassName}
            label={translate('gallery.videoReview.fragmentFile')}
            value={montage ? '' : source.id}
            placeholder={translate('gallery.videoReview.fragmentCaptured')}
            options={sources.map((s, i) => ({
              value: s.id,
              label:
                translate('gallery.videoReview.fragmentFile') +
                ' ' +
                (i + 1) +
                ' · ' +
                formatPreciseTime(s.duration) +
                ' · ' +
                s.width +
                '×' +
                s.height,
            }))}
            onChange={(id) => {
              const next = sources.find((s) => s.id === id);
              if (next && id !== fragment.sourceId)
                change({ mode: fragment.mode, sourceId: id, start: 0, end: next.duration });
            }}
          />
          <div className="flex overflow-hidden rounded">
            {(still ? [0] : [0, 0.25, 0.5, 0.75, 1]).map((f) => {
              const start = Math.min(
                previousInstant(active.end),
                active.start + f * Math.max(0, active.end - active.start - epsilon)
              );
              const frame = clock?.sample(start);
              const at = frame ? frame.address.sourceTime - (frame.clip.syncOffset ?? 0) : start;
              return (
                <span key={f} className="relative min-w-0 flex-1 aspect-video max-h-24">
                  {(!clock || frame) && at >= 0 && (
                    <SequencePoster
                      cell
                      clip={filmFrame(
                        frame?.clip.sourceId ?? source.id,
                        at,
                        frame ? at + 0.001 : active.end
                      )}
                    />
                  )}
                </span>
              );
            })}
          </div>
          <NumberRow
            label={translate(
              montage ? 'gallery.videoReview.fragmentIn' : 'gallery.videoReview.sequenceTrimStart'
            )}
            min={lower}
            max={Math.max(0, (still ? limit : active.end) - epsilon)}
            step={0.01}
            unit="s"
            precision={3}
            value={active.start}
            onChange={(start) => change({ ...active, start, end: still ? limit : active.end })}
          />
          {!still && (
            <>
              <NumberRow
                label={translate(
                  montage
                    ? 'gallery.videoReview.fragmentOut'
                    : 'gallery.videoReview.sequenceTrimEnd'
                )}
                min={Math.min(limit, active.start + epsilon)}
                max={limit}
                step={0.01}
                unit="s"
                precision={3}
                value={active.end}
                onChange={(end) => change({ ...active, end })}
              />
              <SelectField
                className={reviewSelectFieldClassName}
                label={translate('gallery.videoReview.fragmentPlayback')}
                value={active.mode}
                options={(['hold', 'repeat', 'hide', 'fit'] as const).map((mode) => ({
                  value: mode,
                  label: translate(`gallery.videoReview.fragment_${mode}`),
                }))}
                onChange={(mode: CompositionFragment['mode']) => change({ ...active, mode })}
              />
            </>
          )}
        </>
      )}
      {lockedTrack && (
        <p role="status" className="review-inspector-notice">
          {trackName(controls, lockedTrack.id)} ·{' '}
          {translate('gallery.videoReview.trackEditBlocked')}
        </p>
      )}
      <ReviewButton
        label={add}
        className={reviewTextButtonClassName + button}
        disabled={!!lockedTrack}
        onClick={() => {
          const id = crypto.randomUUID();
          controls.apply(
            { kind: 'composition', value: addFragment(controls, owner, index, fragment, id) },
            () => pick(id)
          );
        }}
      >
        <CopyPlus size={14} aria-hidden />
        <span className="truncate">{add}</span>
      </ReviewButton>
      {virtual && (
        <ReviewButton
          label={remove}
          className={reviewDeleteButtonClassName + button}
          disabled={!!lockedTrack}
          onClick={() => {
            controls.apply(
              {
                kind: 'composition',
                value: removeCompositionTrack(composition, track.id, sequence.tracks),
              },
              () => pick(undefined)
            );
          }}
        >
          <Trash2 size={14} aria-hidden />
          <span className="truncate">{remove}</span>
        </ReviewButton>
      )}
    </div>
  );
}
