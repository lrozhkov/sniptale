import { useCallback, useRef, useState, type RefObject } from 'react';
import type { createVideoReviewSession } from '../../workflows/video-review/session';

export type TrackControlRequest = Parameters<
  ReturnType<typeof createVideoReviewSession>['setTrackControl']
>;
type QueuedTrackControl = { id: number; request: TrackControlRequest };

const EMPTY_QUEUED: readonly QueuedTrackControl[] = [];

/** Drains accepted UI edits before each command and retains a failed request for retry. */
export function useTrackControlRequests(options: {
  prepare(): Promise<void>;
  execute(...request: TrackControlRequest): Promise<void>;
  mounted: RefObject<boolean>;
}) {
  const tail = useRef(Promise.resolve());
  const failure = useRef<{ request: TrackControlRequest; error: unknown } | null>(null);
  const generation = useRef(0);
  const nextId = useRef(0);
  const queuedRef = useRef<readonly QueuedTrackControl[]>(EMPTY_QUEUED);
  const [failed, setFailed] = useState(false);
  const [queued, setQueued] = useState<readonly QueuedTrackControl[]>(EMPTY_QUEUED);
  const readQueued = useCallback(() => queuedRef.current, []);
  const change = (...request: TrackControlRequest) => {
    const epoch = generation.current;
    const entry: QueuedTrackControl = { id: ++nextId.current, request };
    queuedRef.current = [...queuedRef.current, entry];
    setQueued(queuedRef.current);
    const work = tail.current.then(async () => {
      if (epoch !== generation.current) return;
      await options.prepare();
      if (epoch !== generation.current) return;
      await options.execute(...request);
      if (epoch !== generation.current) return;
      failure.current = null;
      if (options.mounted.current) setFailed(false);
    });
    tail.current = work
      .catch((error: unknown) => {
        if (epoch !== generation.current) return;
        failure.current = { request, error };
        if (options.mounted.current) setFailed(true);
      })
      .finally(() => {
        if (epoch !== generation.current) return;
        const next = queuedRef.current.filter((item) => item.id !== entry.id);
        queuedRef.current = next.length ? next : EMPTY_QUEUED;
        if (options.mounted.current) setQueued(queuedRef.current);
      });
    return tail.current;
  };
  const drain = async () => {
    await tail.current;
    if (failure.current) throw failure.current.error;
  };
  return {
    change,
    drain,
    failed,
    pending: queued.length > 0,
    queued,
    readQueued,
    reset: () => {
      generation.current += 1;
      failure.current = null;
      queuedRef.current = EMPTY_QUEUED;
      setFailed(false);
      setQueued(EMPTY_QUEUED);
    },
    retry: async () => {
      if (failure.current) await change(...failure.current.request);
      await drain();
    },
  };
}
