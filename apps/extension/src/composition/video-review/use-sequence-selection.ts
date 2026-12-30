import { useReviewToast } from './feedback';
import { readPlacement, savePlacement, type PlacementKey } from './placement-preferences';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ClipPlacement } from '../../features/video/review/montage/clips';
import type { SpeedSpacing } from '../../features/video/review/montage/speed-layout';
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

function usePlacement(key: PlacementKey) {
  const [placement, changePlacement] = useState<ClipPlacement>(() => readPlacement(key));
  const setPlacement = useCallback(
    (mode: ClipPlacement) => {
      changePlacement(mode);
      void savePlacement(key, mode);
    },
    [key]
  );
  return [placement, setPlacement] as const;
}

/** A removed target remains dormant for Undo until the user explicitly picks something else. */
export function useSequenceSelection(sequence: ReviewSequence | undefined, fps?: number | null) {
  const [sync, setSync] = useState<string[]>([]);
  const toggleSync = useCallback(
    (key: string) =>
      setSync((list) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key])),
    []
  );
  const positionLane = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Focus>();
  const toast = useReviewToast();
  const setMoveNotice = useCallback(
    (notice: { message: string; tone?: 'success' | 'info' } | null) => {
      if (notice) toast(notice.tone ?? 'warning', notice.message);
    },
    [toast]
  );
  const placementRows = useRef(new Map<string, HTMLDivElement>());
  const [placement, setPlacement] = usePlacement('clipPlacement');
  // Keep the new spacing local to this session until all preference readers support it.
  const [savedSpacing, saveSpacing] = usePlacement('speedSpacing');
  const [continuous, setContinuous] = useState(false);
  const speedSpacing: SpeedSpacing = continuous ? 'ripple' : savedSpacing;
  const setSpeedSpacing = useCallback(
    (mode: SpeedSpacing) => {
      setContinuous(mode === 'ripple');
      if (mode !== 'ripple') saveSpacing(mode);
    },
    [saveSpacing]
  );
  const frameRate = fps && Number.isFinite(fps) && fps > 0 ? fps : 30;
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
      sync,
      toggleSync,
      setMoveNotice,
      trackId,
      clipId,
      leftId,
      positionId,
      fragmentRange: picked?.fragmentRange,
      select,
      clear,
      group,
      positionLane,
      placementRows,
      placement,
      setPlacement,
      speedSpacing,
      setSpeedSpacing,
      frameRate,
      styleLane,
      selectStyleLane,
    }),
    [
      setMoveNotice,
      sync,
      toggleSync,
      trackId,
      clipId,
      leftId,
      positionId,
      picked?.fragmentRange,
      select,
      clear,
      group,
      placement,
      setPlacement,
      speedSpacing,
      setSpeedSpacing,
      frameRate,
      styleLane,
      selectStyleLane,
    ]
  );
}
