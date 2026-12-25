import { useCallback, useSyncExternalStore } from 'react';
import type { GroupPlacement } from '../../features/video/review/montage/clip-group';
import type { planClipPlacement } from '../../features/video/review/montage/clips';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { SpeedLayout } from '../../features/video/review/montage/speed-layout';
import { sameReviewValue } from '../../features/video/review/history-value';
import type { Landing } from './sequence-move';

export type ClipDropRow = { track: SequenceTrack; offsetY: number };

export type ClipDraft = {
  offer?: { choice: ClipDraft; rows: Landing[] };
  limited?: boolean;
  syncBlocked?: string;
  solo?: boolean;
  partner?: SequenceClip;
  roll?: boolean;
  followerConflict?: 'locked' | 'start';
  blockedLinks?: (SequenceRange & {
    trackId: string;
    lane: 'music' | 'voiceover' | 'text';
    itemId: string;
    delta: number;
    unavailable?: string | undefined;
  })[];
  clip: SequenceClip;
  conflict: boolean;
  blocker?: SequenceClip;
  row?: ClipDropRow;
  insert?: boolean;
  copy?: boolean;
  plan?: ReturnType<typeof planClipPlacement>;
  groupPlan?: GroupPlacement;
  snapTime?: number;
  insideCut?: boolean;
  stretch?: boolean;
  speedLayout?: SpeedLayout;
};

export type ClipOverlay = ClipDraft & {
  edge: 'start' | 'end' | 'move';
  plane: HTMLElement | null;
};

export type ClipFrame = {
  active?: boolean;
  fades?: { fadeIn: number; fadeOut: number };
  overlay?: ClipOverlay;
  clip: SequenceClip;
  moving?: boolean;
  copy?: boolean;
  conflict?: boolean;
  offsetY?: number;
};
export type ClipLanding = { frames: ReadonlyMap<string, ClipFrame> };

// Geometry is local to one mounted timeline. Only participants subscribe to a changing value.
export function createClipMotion() {
  const listeners = new Map<string, Set<() => void>>();
  let basis: ReviewSequence | undefined;
  let frames: ClipLanding['frames'] = new Map();
  let equivalent = new WeakMap<ReviewSequence, boolean>();
  function matches(sequence: ReviewSequence) {
    if (sequence === basis) return true;
    if (!basis || !pending) return false;
    let same = equivalent.get(sequence);
    if (same === undefined) {
      same = sameReviewValue(sequence, basis);
      equivalent.set(sequence, same);
    }
    return same;
  }
  let pending: ClipLanding | undefined;
  function replace(next: ClipLanding['frames']) {
    const previous = frames;
    frames = next;
    for (const id of new Set([...previous.keys(), ...frames.keys()])) {
      if (previous.get(id) !== frames.get(id)) listeners.get(id)?.forEach((listener) => listener());
    }
  }
  function clear() {
    basis = undefined;
    pending = undefined;
    equivalent = new WeakMap();
    if (frames.size) replace(new Map());
  }
  return {
    subscribe(id: string, listener: () => void) {
      const set = listeners.get(id) ?? new Set();
      set.add(listener);
      listeners.set(id, set);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(id);
      };
    },
    read: (sequence: ReviewSequence, id: string) =>
      frames.has(id) && matches(sequence) ? frames.get(id) : undefined,
    busy: () => !!pending,
    paint(sequence: ReviewSequence, next: ClipLanding['frames']) {
      if (pending) return;
      basis = sequence;
      replace(next);
    },
    cancel() {
      if (!pending) clear();
    },
    land(sequence: ReviewSequence, draft: ClipLanding) {
      equivalent = new WeakMap();
      basis = sequence;
      pending = draft;
      replace(draft.frames);
      return () => {
        if (pending === draft) clear();
      };
    },
    receive(sequence: ReviewSequence | undefined) {
      if (!basis || sequence === basis) return;
      if (sequence && matches(sequence)) return;
      clear();
    },
  };
}
export function useClipFrame(
  motion: ReturnType<typeof createClipMotion>,
  sequence: ReviewSequence,
  id: string
) {
  const subscribe = useCallback(
    (listener: () => void) => motion.subscribe(id, listener),
    [motion, id]
  );
  const read = useCallback(() => motion.read(sequence, id), [motion, sequence, id]);
  return useSyncExternalStore(subscribe, read, () => undefined);
}
