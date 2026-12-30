import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { webcamTrack, screenSequence } from '../../features/video/review/montage/webcam';
import { useRef, useLayoutEffect, useMemo, useState } from 'react';
import type {
  CompositionPoint,
  SequenceComposition,
  SequencePosition,
  SequencePositionKey,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import {
  compositionOf,
  compositionTrack,
  defaultCompositionDuration,
  updateCompositionPosition,
  validateComposition,
} from '../../features/video/review/montage/composition';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import type { Controls } from './use-sequence-controls';
import { createTrackProjection } from './track-projection';
import { planeTimeFromBounds } from './timeline-drag';
import { reviewTrackMetrics } from './track-metrics';
import { ReviewWebcamPositionMarker } from './webcam-position-marker';

export function trackName(controls: Pick<Controls, 'sequence'>, id: string) {
  const slot = controls.sequence.composition?.slots?.indexOf(id) ?? -1;
  if (slot >= 0)
    return translate('gallery.videoReview.fragmentSlot').replace('{number}', String(slot + 1));
  const number = controls.sequence.tracks.findIndex((entry) => entry.id === id) + 1;
  const track = controls.sequence.tracks[number - 1];
  if (!track?.name && track?.webcam?.enabled) return translate('gallery.videoReview.webcam');
  return (
    track?.name ??
    translate('gallery.videoReview.sequenceTrack').replace('{number}', String(number))
  );
}

type Target = { controls: Controls; track: SequenceTrack };

export function pointAt(track: SequenceTrack, time: number) {
  return track.positions.findLast((entry) => entry.time <= time);
}

export function pointNear(track: SequenceTrack, time: number) {
  return (
    track.positions.find((key) => Math.abs(key.time - time) <= 0.5e-6) ??
    track.positions.find((key) => Math.abs(key.time - time) < keyGap(0) - 1e-9)
  );
}

function marker({ id, time, placement, transition }: SequencePositionKey) {
  return { id, time, placement, transition };
}

// Keep a keyboard step between keys. At low zoom leave room for an 18px diamond.
const keyGap = (secondsPerPixel: number) => Math.max(0.1, 20 * secondsPerPixel);

export function compositionKeyTime(
  points: readonly { id: string; time: number }[],
  duration: number,
  key: { id: string; time: number },
  requested: number,
  secondsPerPixel = 0,
  duplicate = false
) {
  if (!Number.isFinite(requested) || duration <= 0) return;
  const gap = keyGap(secondsPerPixel);
  const end = duration - 0.001;
  const target = Math.max(0, Math.min(end, requested));
  const others = duplicate ? points : points.filter((entry) => entry.id !== key.id);
  if (!duplicate) {
    const closest = points.reduce(
      (best, entry) =>
        Math.abs(entry.time - target) < Math.abs(best.time - target) ? entry : best,
      key
    );
    if (
      closest.id !== key.id &&
      closest.time < duration &&
      Math.abs(closest.time - target) < gap / 2
    )
      return closest.time;
  }
  // Choose only within free intervals. Round their edges inward to whole milliseconds.
  let start = 0;
  let best: number | undefined;
  const considerInterval = (intervalEnd: number) => {
    const left = Math.ceil(start * 1000 - 1e-7);
    const right = Math.floor(intervalEnd * 1000 + 1e-7);
    if (left <= right) {
      const candidate = Math.max(left, Math.min(right, Math.round(target * 1000))) / 1000;
      if (duplicate && candidate > key.time) return candidate;
      if (best === undefined || Math.abs(candidate - target) < Math.abs(best - target))
        best = candidate;
    }
    return undefined;
  };
  for (const neighbor of others) {
    const chosen = considerInterval(Math.min(end, neighbor.time - gap));
    if (chosen !== undefined) return chosen;
    start = neighbor.time + gap;
  }
  return considerInterval(end) ?? best;
}

export function duplicatePositionAction(
  controls: Controls,
  composition: SequenceComposition,
  point: CompositionPoint | SequencePositionKey
) {
  const track = controls.track;
  if (
    !track ||
    controls.blocked ||
    controls.positionLanding ||
    track.locked ||
    (!track.webcam?.enabled &&
      (controls.compositionLocked ||
        controls.sequence.tracks.some((entry) => entry.locked && !entry.webcam?.enabled)))
  )
    return;
  const role = track.webcam?.enabled ? track.webcam : undefined;
  const duplicateTime = (scale: number) =>
    compositionKeyTime(
      role?.positions ?? composition.points,
      controls.duration,
      point,
      point.time + 1,
      scale,
      true
    );
  const fallback = duplicateTime(0);
  if (fallback === undefined) return;
  return () => {
    const width = controls.positionLane.current?.getBoundingClientRect().width;
    const time = width
      ? (duplicateTime((controls.display?.duration ?? controls.duration) / width) ?? fallback)
      : fallback;
    const copy = { ...structuredClone(point), id: crypto.randomUUID(), time };
    const select = () => {
      controls.focus.select(track.id, undefined, undefined, copy.id);
      controls.seek(time);
    };
    if ('items' in copy) {
      const points = [...composition.points, copy].sort((a, b) => a.time - b.time);
      controls.apply({ kind: 'composition', value: { ...composition, points } }, select);
    } else if (role) {
      const positions = [...role.positions, copy].sort((a, b) => a.time - b.time);
      controls.apply(
        { kind: 'webcam-layout', trackId: track.id, value: { ...role, positions } },
        select
      );
    }
  };
}

/** One transient rejection belongs to the inspector or the gesture that attempted the change. */
export function usePositionCommands({ controls, track }: Target, keepFocus = false) {
  const [problem, setProblem] = useState('');
  const trackId = track.id;
  const camera = track.webcam?.enabled ? track.webcam : undefined;
  const sequence = useMemo(
    () => (camera ? controls.sequence : screenSequence(controls.sequence)),
    [camera, controls.sequence]
  );
  const point = track.positions.find((entry) => entry.id === controls.focus.positionId);
  function open(entry?: SequencePositionKey) {
    setProblem('');
    controls.select(
      { trackId, positionId: entry?.id ?? null },
      entry?.time ?? (track.positions.length ? 0 : undefined)
    );
  }
  function save(
    next: SequenceComposition,
    key?: { id: string; time: number },
    positionTimes?: ReadonlyMap<string, number>
  ) {
    if (controls.blocked || controls.compositionLocked || track.locked || controls.positionLanding)
      return false;
    try {
      validateComposition({ ...sequence, composition: next }, sequence);
    } catch {
      setProblem(translate('gallery.videoReview.sequencePositionBlocked'));
      return false;
    }
    setProblem('');
    controls.apply(
      { kind: 'composition', value: next },
      () => {
        if (!key || keepFocus) return;
        if (!point) {
          controls.selectTrack();
          controls.openItem?.();
        }
        controls.focus.select(trackId, undefined, undefined, key.id);
        if (key.time !== point?.time) controls.seek(key.time);
      },
      positionTimes ? { positionTimes } : undefined
    );
    return true;
  }
  const composition = compositionOf(sequence);
  function saveCamera(
    value: NonNullable<SequenceTrack['webcam']>,
    key?: { id: string; time: number },
    positionTimes?: ReadonlyMap<string, number>
  ) {
    if (controls.blocked || track.locked || controls.positionLanding) return false;
    controls.apply(
      { kind: 'webcam-layout', trackId, value },
      () => {
        controls.selectTrack();
        controls.focus.select(trackId, undefined, undefined, key?.id ?? null);
        controls.openItem?.();
        if (key && key.time !== point?.time) controls.seek(key.time);
      },
      positionTimes ? { positionTimes } : undefined
    );
    return true;
  }
  function change(value: SequencePosition | SequencePositionKey | null, chooseLayout = false) {
    if (!value && !point) return false;
    if (camera) {
      if (!value)
        return saveCamera({
          ...camera,
          positions: camera.positions.filter((p) => p.id !== point?.id),
        });
      if (!('id' in value)) return saveCamera({ ...camera, position: value });
      const positions = [...camera.positions.filter((p) => p.id !== value.id), value].sort(
        (a, b) => a.time - b.time
      );
      return saveCamera({ ...camera, positions }, value);
    }
    try {
      const next = value
        ? updateCompositionPosition(sequence, trackId, value, chooseLayout)
        : { ...composition, points: composition.points.filter((item) => item.id !== point!.id) };
      return save(next, value && 'id' in value ? value : undefined);
    } catch {
      setProblem(translate('gallery.videoReview.sequencePositionBlocked'));
      return false;
    }
  }
  function move(id: string, requested: number) {
    if (camera) {
      const key = camera.positions.find((entry) => entry.id === id);
      if (!key) return null;
      const time = compositionKeyTime(camera.positions, controls.duration, key, requested);
      if (time === undefined || time === key.time) return null;
      const times = new Map([[id, time]]);
      const swap = camera.positions.find((entry) => entry.time === time);
      if (swap) times.set(swap.id, key.time);
      const positions = camera.positions
        .map((entry) => (times.has(entry.id) ? { ...entry, time: times.get(entry.id)! } : entry))
        .sort((a, b) => a.time - b.time);
      return saveCamera({ ...camera, positions }, { id, time }, times) ? time : null;
    }
    const key = composition.points.find((entry) => entry.id === id);
    if (!key) return null;
    const time = compositionKeyTime(composition.points, controls.duration, key, requested);
    if (time === undefined || time === key.time) return null;
    const times = new Map([[id, time]]);
    const swap = composition.points.find((entry) => entry.time === time);
    if (swap) times.set(swap.id, key.time);
    const points = composition.points
      .map((entry) => (times.has(entry.id) ? { ...entry, time: times.get(entry.id)! } : entry))
      .sort((a, b) => a.time - b.time);
    return save({ ...composition, points }, { id, time }, times) ? time : null;
  }
  function add() {
    const time = controls.commands.capture()?.position.resultTime;
    if (time == null || time < 0 || time >= controls.duration) return;
    const existing = pointNear(track, time);
    if (existing) return open(existing);
    const source = pointAt(track, time) ?? track.position;
    const scene = composition.points.findLast((entry) => entry.time <= time) ?? composition.initial;
    change({
      ...source,
      time,
      id: crypto.randomUUID(),
      transition: {
        type: 'ease-in-out',
        duration:
          !camera && scene.carousel?.ids.length
            ? defaultCompositionDuration.carousel
            : defaultCompositionDuration.layout,
      },
    });
  }
  return {
    point,
    open,
    change,
    move,
    add,
    problem,
  };
}

/** One result-time lane for every video in the composition. */
export function ReviewSequencePositionLane({
  controls,
  track,
  compact,
}: Target & { compact?: boolean | undefined }) {
  const commands = usePositionCommands({ controls, track });
  const { duration } = controls;
  const landing = controls.positionLanding;
  const [swap, setSwap] = useState<{ id: string; time: number } | null>(null);
  const camera = useMemo(
    () => ({
      timeDomain: 'result' as const,
      positions: track.positions.map((key) => ({
        ...marker(key),
        time: landing?.positionTimes.get(key.id) ?? (swap?.id === key.id ? swap.time : key.time),
      })),
    }),
    [track.positions, landing, swap]
  );
  const display = useMemo(
    () => controls.display ?? createTrackProjection(duration, []).display,
    [controls.display, duration]
  );
  const selected = controls.track?.id === track.id ? controls.focus.positionId : undefined;
  const cameraLane = useRef<HTMLDivElement | null>(null);
  const lane = track.webcam?.enabled ? cameraLane : controls.positionLane;
  useLayoutEffect(() => {
    if (selected !== undefined)
      lane.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [track.id, selected, lane]);
  if (!(duration > 0)) return null;
  return (
    <div
      ref={lane}
      data-ui="gallery.videoReview.sequencePositionLane"
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('button'))
        )
          return;
        event.stopPropagation();
        if (controls.blocked) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const time = display.displayToResult(
          planeTimeFromBounds(bounds, event.clientX, display.duration, 0)
        );
        controls.select({ trackId: track.id, positionId: pointAt(track, time)?.id ?? null }, time);
      }}
      className="relative flex cursor-pointer items-center rounded bg-[var(--sniptale-color-surface-hover)]"
      style={{ height: reviewTrackMetrics(compact).step }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-[var(--sniptale-color-border-soft)]"
      />
      {track.positions.map((key, index) =>
        key.time >= duration ? null : (
          <ReviewWebcamPositionMarker
            key={key.id}
            camera={camera}
            trackId={track.id}
            locked={(!track.webcam?.enabled && !!controls.compositionLocked) || track.locked}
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
              boundPosition: (time, scale) =>
                compositionKeyTime(track.positions, duration, key, time, scale) ?? key.time,
              previewPosition: (time) => {
                const other =
                  time === null
                    ? undefined
                    : track.positions.find((entry) => entry.id !== key.id && entry.time === time);
                setSwap(other ? { id: other.id, time: key.time } : null);
              },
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
  const owner = current.webcam?.enabled
    ? webcamTrack(current)
    : compositionTrack(compositionOf(screenSequence(controls.sequence)), current);
  return <AddPosition controls={controls} track={owner} blocked={blocked || current.locked} />;
}

function AddPosition({ controls, track, blocked }: Target & { blocked: boolean }) {
  const commands = usePositionCommands({ controls, track });
  const label =
    translate(
      track.webcam?.enabled
        ? 'gallery.videoReview.webcamAddPosition'
        : 'gallery.videoReview.sequenceAddPoint'
    ) + (controls.track?.id === track.id ? '' : ' · ' + trackName(controls, track.id));
  return (
    <ReviewButton
      trackTool
      data-ui="gallery.videoReview.sequencePosition"
      label={label}
      toolbarLabel={label}
      className={reviewIconButtonClassName}
      disabled={
        blocked ||
        track.locked ||
        controls.blocked ||
        (!track.webcam?.enabled && controls.compositionLocked) ||
        controls.time >= controls.duration
      }
      onClick={commands.add}
    >
      <InspectorAddIcon keyframe />
    </ReviewButton>
  );
}
