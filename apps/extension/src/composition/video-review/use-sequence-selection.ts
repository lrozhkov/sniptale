import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { SequenceClip, SequenceTrack } from '../../features/video/review/montage/model';

export type ClipGroup = { ids: readonly string[]; anchor: string };
type Member = { clip: SequenceClip; track: SequenceTrack };
export type Group = ClipGroup & {
  members: Member[];
  selected: Set<string>;
  locked: boolean;
  start: number;
  end: number;
};

export function materials(sequence: ReviewSequence) {
  return sequence.tracks.flatMap((track) =>
    track.clips.flatMap((clip) => (clip.cut ? [] : [{ track, clip }]))
  );
}

/** A group is valid only while all of its original members still exist. */
export function resolveGroup(sequence: ReviewSequence, pick: ClipGroup): Group | undefined {
  const selected = new Set(pick.ids);
  const members = materials(sequence).filter(({ clip }) => selected.has(clip.id));
  if (members.length !== pick.ids.length || members.length < 2) return;
  return {
    ...pick,
    members,
    selected,
    locked: members.some(({ track }) => track.locked),
    start: members.reduce((value, { clip }) => Math.min(value, clip.start), Infinity),
    end: members.reduce((value, { clip }) => Math.max(value, clipEnd(clip)), 0),
  };
}

type Focus = {
  fragmentRange?: { start: number; end: number } | undefined;
  trackId: string;
  clipId: string | undefined;
  leftId?: string | undefined;
  /** null opens the base pose. An absent value closes the position editor. */
  positionId?: string | null | undefined;
  styleLane?: boolean;
  group?: ClipGroup | undefined;
};

/** A removed target remains dormant for Undo until the user explicitly picks something else. */
export function useSequenceSelection(sequence: ReviewSequence | undefined) {
  const positionLane = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Focus>();
  const select = useCallback(
    (
      trackId: string,
      clipId?: string,
      leftId?: string,
      positionId?: string | null,
      group?: ClipGroup,
      range?: Focus['fragmentRange']
    ) => {
      setPicked((previous) => {
        const fragmentRange =
          positionId === undefined ? undefined : (range ?? previous?.fragmentRange);
        return previous?.fragmentRange === fragmentRange &&
          previous?.trackId === trackId &&
          !previous.styleLane &&
          previous.clipId === clipId &&
          previous.leftId === leftId &&
          previous.positionId === positionId &&
          previous.group === group
          ? previous
          : { trackId, clipId, leftId, positionId, group, fragmentRange };
      });
    },
    []
  );
  const selectStyleLane = useCallback((trackId: string) => {
    setPicked((previous) =>
      previous?.styleLane && previous.trackId === trackId
        ? previous
        : { trackId, clipId: undefined, styleLane: true }
    );
  }, []);
  const selected = picked?.clipId
    ? sequence?.tracks.find((track) => track.clips.some((clip) => clip.id === picked.clipId))
    : undefined;
  const trackId =
    selected?.id ??
    sequence?.tracks.find((track) => track.id === picked?.trackId)?.id ??
    sequence?.tracks[0]?.id;
  const group = useMemo(
    () => (sequence && picked?.group ? resolveGroup(sequence, picked.group) : undefined),
    [sequence, picked]
  );
  // When undo temporarily removes one member, never apply a group command to the rest.
  const clipId = selected && (!picked?.group || group) ? picked?.clipId : undefined;
  const clear = useCallback(
    (scope: 'item' | 'all' = 'all') => {
      setPicked((current) => {
        // The row selects its lane before the same pointer event reaches the seek handler.
        if (scope === 'item' && current?.styleLane) return current;
        if (!current?.clipId && current?.positionId === undefined && !current?.styleLane)
          return current;
        return trackId ? { trackId, clipId: undefined } : current;
      });
    },
    [trackId]
  );
  const styleLane = !!picked?.styleLane && picked.trackId === trackId;
  const leftId = selected ? picked?.leftId : undefined;
  const positionId = picked?.trackId === trackId ? picked?.positionId : undefined;
  return useMemo(
    () => ({
      trackId,
      clipId,
      leftId,
      positionId,
      fragmentRange: picked?.fragmentRange,
      select,
      clear,
      group,
      positionLane,
      styleLane,
      selectStyleLane,
    }),
    [
      trackId,
      clipId,
      leftId,
      positionId,
      picked?.fragmentRange,
      select,
      clear,
      group,
      styleLane,
      selectStyleLane,
    ]
  );
}
