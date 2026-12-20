import { DiamondPlus, EyeOff } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { boundedQuickEditWebcamPositionTime } from '../../features/video/review/advanced/webcam';
import type {
  SequencePosition,
  SequencePositionKey,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import {
  removeSequencePosition,
  sharedPositionAt,
  SequencePlacementConflict,
  setSequencePosition,
} from '../../features/video/review/montage/placement';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import type { Controls } from './use-sequence-controls';
import { createTrackProjection } from './track-projection';
import { reviewTrackMetrics } from './track-row';
import { ReviewWebcamPositionMarker } from './webcam-position-marker';

export function trackName(controls: Controls, id: string) {
  const number = controls.sequence.tracks.findIndex((entry) => entry.id === id) + 1;
  return translate('gallery.videoReview.sequenceTrack').replace('{number}', String(number));
}

type Target = { controls: Controls; track: SequenceTrack };

export function pointAt(track: SequenceTrack, time: number) {
  return track.positions.findLast((entry) => entry.time <= time);
}

function marker({ id, time, placement, transition }: SequencePositionKey) {
  return { id, time, placement, transition };
}

/** One transient rejection belongs to the inspector or the gesture that attempted the change. */
export function usePositionCommands({ controls, track }: Target, keepFocus = false) {
  const [problem, setProblem] = useState('');
  const trackId = track.id;
  const point = track.positions.find((entry) => entry.id === controls.focus.positionId);
  function open(entry?: SequencePositionKey) {
    setProblem('');
    controls.select(
      { trackId, positionId: entry?.id ?? null },
      entry?.time ?? (track.positions.length ? 0 : undefined)
    );
  }
  function change(value: SequencePosition | SequencePositionKey | null) {
    if (controls.blocked || track.locked || (!value && !point)) return false;
    try {
      if (value) setSequencePosition(controls.sequence, trackId, value);
      else removeSequencePosition(controls.sequence, trackId, point!.id);
    } catch (error) {
      if (error instanceof SequencePlacementConflict) {
        setProblem(
          translate('gallery.videoReview.sequencePositionConflict')
            .replace('{owner}', trackName(controls, error.owners[0]!))
            .replace('{other}', trackName(controls, error.owners[1]!))
            .replace('{track}', trackName(controls, error.targetId))
            .replace('{start}', formatPreciseTime(error.start))
            .replace('{end}', formatPreciseTime(error.end))
        );
      } else setProblem(translate('gallery.videoReview.sequencePositionBlocked'));
      return false;
    }
    setProblem('');
    const key = value && 'id' in value ? value : null;
    controls.apply(
      value
        ? { kind: 'position', trackId, value }
        : { kind: 'remove-position', trackId, keyId: point!.id },
      () => {
        // A base adjustment does not create or select a timeline key.
        if (!key || keepFocus) return;
        if (!point) {
          controls.selectTrack();
          controls.openItem?.();
        }
        controls.focus.select(trackId, undefined, undefined, key.id);
        if (key.time !== point?.time) controls.seek(key.time);
      }
    );
    return true;
  }
  function move(id: string, requested: number) {
    const index = track.positions.findIndex((entry) => entry.id === id);
    const key = track.positions[index];
    const time = boundedQuickEditWebcamPositionTime(
      track.positions.map(marker),
      index,
      requested,
      controls.duration
    );
    return key && time !== undefined && change({ ...key, time }) ? time : null;
  }
  function add() {
    const time = controls.commands.capture()?.position.resultTime;
    if (time == null || time < 0 || time >= controls.duration) return;
    const existing = track.positions.find((entry) => Math.abs(entry.time - time) <= 0.5e-6);
    if (existing) return open(existing);
    const source = pointAt(track, time) ?? track.position;
    change({
      ...source,
      time,
      id: crypto.randomUUID(),
      transition: { type: 'ease-in-out', duration: 0.3 },
    });
  }
  return { point, open, change, move, add, problem };
}

/** The selected video owns one collapsible position lane, including its private keys. */
export function ReviewSequencePositionLane({
  controls,
  track,
  compact,
}: Target & { compact?: boolean | undefined }) {
  const commands = usePositionCommands({ controls, track });
  const { duration } = controls;
  const camera = useMemo(
    () => ({ timeDomain: 'result' as const, positions: track.positions.map(marker) }),
    [track.positions]
  );
  const display = useMemo(
    () => controls.display ?? createTrackProjection(duration, []).display,
    [controls.display, duration]
  );
  const selected = controls.track?.id === track.id ? controls.focus.positionId : undefined;
  const lane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (selected !== undefined)
      lane.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [track.id, selected]);
  if (!(duration > 0)) return null;
  return (
    <div
      ref={lane}
      data-ui="gallery.videoReview.sequencePositionLane"
      className="relative mt-1 flex items-center rounded bg-[var(--sniptale-color-surface-hover)]"
      style={{ height: reviewTrackMetrics(compact).step }}
    >
      {track.hidden.map((range) => (
        <button
          key={range.start}
          type="button"
          className="absolute inset-y-0 overflow-hidden rounded border border-dashed"
          style={{
            left: (100 * range.start) / duration + '%',
            width: (100 * (range.end - range.start)) / duration + '%',
          }}
          aria-label={
            translate('gallery.videoReview.sequenceHiddenVideo') +
            ' ' +
            formatPreciseTime(range.start)
          }
          onClick={() => controls.select({ trackId: track.id, positionId: null }, range.start)}
        >
          <EyeOff size={12} aria-hidden />
        </button>
      ))}
      {track.positions.map((key, index) =>
        key.time >= duration ? null : (
          <ReviewWebcamPositionMarker
            key={key.id}
            camera={camera}
            trackId={track.id}
            cameraDuration={duration}
            display={display}
            selected={key.id === selected}
            index={index}
            admit={(action) => {
              if (!controls.blocked) action();
            }}
            commands={{
              select: () => commands.open(key),
              navigate: () => commands.open(key),
              movePosition: commands.move,
            }}
          />
        )
      )}
      {commands.problem && (
        <span role="alert" className="truncate text-xs" title={commands.problem}>
          {commands.problem}
        </span>
      )}
    </div>
  );
}

export function ReviewSequencePositionButton({
  controls,
  blocked,
}: {
  controls: Controls;
  blocked: boolean;
}) {
  const current = controls.track;
  if (!current) return null;
  // A shared layout has one set of keys. Never create an invisible private key behind it.
  const owner = sharedPositionAt(controls.sequence, current.id, controls.time)?.track ?? current;
  return <AddPosition controls={controls} track={owner} blocked={blocked || current.locked} />;
}

function AddPosition({ controls, track, blocked }: Target & { blocked: boolean }) {
  const commands = usePositionCommands({ controls, track });
  const label =
    translate('gallery.videoReview.sequenceAddPoint') +
    (controls.track?.id === track.id ? '' : ' · ' + trackName(controls, track.id));
  return (
    <ReviewButton
      trackTool
      data-ui="gallery.videoReview.sequencePosition"
      label={label}
      toolbarLabel={label}
      className={reviewIconButtonClassName}
      disabled={blocked || track.locked || controls.blocked || controls.time >= controls.duration}
      onClick={commands.add}
    >
      <DiamondPlus size={16} aria-hidden />
    </ReviewButton>
  );
}
