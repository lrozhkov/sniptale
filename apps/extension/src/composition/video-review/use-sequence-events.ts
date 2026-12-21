import { useEffect, useMemo, useState } from 'react';
import {
  sequenceHistory,
  type SequenceEventContext,
} from '../../workflows/video-review/sequence-events';
import type { SequenceRange } from '../../features/video/review/montage/model';
import {
  attachReviewRecordingWindow,
  reviewRecordingWindow,
} from '../../features/video/review/telemetry';

type History = Awaited<ReturnType<typeof sequenceHistory>>;
type Request = SequenceEventContext & SequenceRange & { cursor: boolean; generation: number };
type Window = { request: Request; telemetry: History; failed: boolean; incomplete: boolean };

function useHistoryWindow(request: Request | undefined) {
  const [state, setState] = useState<Window>();
  useEffect(() => {
    if (!request) {
      setState(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let incomplete = false;
    void sequenceHistory(request, request, signal, request.cursor, {
      onMissing() {
        incomplete = true;
      },
    }).then(
      (telemetry) => {
        if (!signal.aborted) setState({ request, telemetry, failed: false, incomplete });
      },
      () => {
        if (!signal.aborted) setState({ request, telemetry: null, failed: true, incomplete });
      }
    );
    return () => controller.abort();
  }, [request]);
  return state?.request === request ? state : undefined;
}

function mergeHistory(timeline: History, cursor: History): History {
  if (!timeline || !cursor) return timeline;
  const markers = [
    ...(reviewRecordingWindow(timeline)?.markers ?? []),
    ...(reviewRecordingWindow(cursor)?.markers.filter((item) => item.ref.kind === 'cursor') ?? []),
  ];
  return attachReviewRecordingWindow({ ...cursor }, { markers, projectedCursor: true });
}

/** Timeline markers do not depend on frame ticks. A cursor archive only covers the current page. */
export function useSequenceEvents(
  context: SequenceEventContext | undefined,
  range: SequenceRange,
  duration: number,
  time: number,
  allKeys: boolean
) {
  const { sequence, media } = context ?? {};
  const [generation, retry] = useState(0);
  const start = allKeys ? 0 : range.start;
  const end = allKeys ? duration : Math.min(range.end, duration);
  const request = useMemo(
    () =>
      sequence &&
      media && {
        sequence,
        media,
        start,
        end,
        generation,
        cursor: end - start <= 30,
      },
    [sequence, media, start, end, generation]
  );
  const timeline = useHistoryWindow(request);
  const actions = timeline?.telemetry;
  // A recording archive may keep inline samples out of its action-only response.
  const page =
    !request?.cursor &&
    (actions?.cursorTrajectory || actions?.cursorTrack || actions?.recordingEvents)
      ? Math.floor(time / 10)
      : undefined;
  const cursorRequest = useMemo(
    () =>
      request && page !== undefined
        ? {
            ...request,
            start: Math.max(0, page * 10 - 1),
            end: Math.min(duration, page * 10 + 11),
            cursor: true,
          }
        : undefined,
    [request, duration, page]
  );
  const cursor = useHistoryWindow(cursorRequest);
  const telemetry = useMemo(
    () => mergeHistory(actions ?? null, cursor?.telemetry ?? null),
    [actions, cursor?.telemetry]
  );
  if (!request) return;
  return {
    telemetry,
    pending: !timeline || (!!cursorRequest && !cursor),
    initialLoading: !timeline,
    failed: !!(timeline?.failed || cursor?.failed),
    incomplete: !!(
      timeline?.incomplete ||
      cursor?.incomplete ||
      (telemetry?.cursorTrajectory && telemetry.cursorTrajectory.state !== 'complete') ||
      (telemetry?.recordingEvents && telemetry.recordingEvents.state !== 'complete')
    ),
    retry: () => retry((value) => value + 1),
  };
}
