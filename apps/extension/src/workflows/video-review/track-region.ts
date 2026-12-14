import { ALL_FORMATS, Input, VideoSampleSink } from 'mediabunny';
import { originalSource, type ReviewOriginal } from './original-source';
import { checkSourceAccess, sourceMasks, sourceFrameSlices } from './source-access';
import {
  regionMatcher,
  sparseRegionPath,
} from '../../features/video/review/annotation-effects/region-tracking';
import {
  resolveReviewAnnotationTextTime,
  projectReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/timing';
import {
  reviewShapeAt,
  editRectangleKeys,
  type RectangleEdits,
} from '../../features/video/review/annotation-effects/shape';
import { parseReviewAnnotationEffects } from '../../features/video/review/annotation-effects/validation';
import { liveValues } from '../../features/video/project/motion/live-region';
import {
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';

interface Request {
  file: ReviewOriginal<Blob>;
  segments: readonly ReviewTimeSegment[];
  content: QuickEditAdvancedContent;
  original?: QuickEditAdvancedContent;
  id: string;
  at: number;
  end?: number | undefined;
  signal: AbortSignal;
  progress?: (value: number) => void;
}

function schedule({ segments, content, id, at, end }: Request) {
  const lane = content.annotationEffects;
  const clip = lane?.shapeClips?.find((c) => c.id === id);
  const segment = reviewSegmentAtResult(segments, at);
  if (!lane || !content.zoom.enabled || !clip?.enabled || clip.sourceX === undefined)
    throw Error('invalid-live-region');
  if (!segment || segment.kind === 'freeze' || segment.kind === 'cut')
    throw Error('tracking-boundary');
  const slice = projectReviewAnnotationTextClip(clip, segments).slices.find(
    (s) => s.start <= at && at < s.end
  );
  const frame = liveValues(reviewShapeAt(clip, at, segments));
  if (!frame || !slice) throw Error('invalid-live-region');
  const limit = Math.min(segment.resultEnd, slice.end, at + 10, end ?? Infinity);
  const next = ['sourceX', 'sourceY', 'sourceWidth', 'sourceHeight'] as const;
  const times = [];
  const step = 0.1 / Math.max(1, segment.rate);
  const start = resolveReviewAnnotationTextTime(clip, at, segments)!.elapsed;
  const stop = Math.min(
    ...next.flatMap(
      (k) => clip.keys?.[k]?.filter((p) => p.at > start + 1e-7).map((p) => p.at) ?? []
    )
  );
  for (let i = 0; i <= 100; i++) {
    const time = at + i * step;
    if (time >= limit) break;
    const clock = resolveReviewAnnotationTextTime(clip, time, segments);
    if (!clock || clock.elapsed >= stop - 1e-7) break;
    times.push({ time, at: clock.elapsed, source: reviewSegmentSourceTime(segment, time) });
  }
  if (times.length < 2) throw Error('tracking-boundary');
  return { lane, clip, frame, times };
}

/** One bounded forward decode on demand. Publish only through the caller's versioned edit. */
export async function trackRegion(request: Request) {
  const { file, content, segments, signal, id } = request;
  signal.throwIfAborted();
  const { lane, clip, frame, times } = schedule(request);
  const states = [...new Set([content, request.original ?? content])].map((state) => ({
    state,
    masks: sourceMasks(state, segments),
  }));
  const check = (slices: { start: number; end: number }[], time: number) => {
    for (const { state, masks } of states)
      checkSourceAccess(state, segments, masks, slices, time, id);
  };
  check([{ start: request.at, end: times.at(-1)!.time }], request.at);
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  const points = [];
  let manualAt: number | undefined;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error('tracking-unavailable');
    const scale = Math.min(1, 640 / Math.max(track.displayWidth, track.displayHeight));
    const width = Math.max(1, Math.round(track.displayWidth * scale)),
      height = Math.max(1, Math.round(track.displayHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('tracking-unavailable');
    const sink = new VideoSampleSink(track);
    const first = await track.getFirstTimestamp();
    let match: ReturnType<typeof regionMatcher> = null;
    let index = 0;
    for await (const sample of sink.samplesAtTimestamps(
      times.map((t) => Math.max(first, t.source))
    )) {
      const t = times[index++]!;
      try {
        signal.throwIfAborted();
        if (
          !sample ||
          !Number.isFinite(sample.timestamp) ||
          !(sample.duration > 0) ||
          !Number.isFinite(sample.duration) ||
          sample.timestamp > Math.max(t.source, first) + 1e-6 ||
          sample.timestamp + sample.duration < t.source - 1e-6
        )
          throw Error('tracking-unavailable');
        const slices = sourceFrameSlices(segments, sample.timestamp, sample.duration);
        if (!slices.length) throw Error('tracking-boundary');
        if (slices.some((s) => s.start < request.at || s.end > times.at(-1)!.time))
          check(slices, t.time);
        sample.draw(ctx, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        const data = new Uint8Array(width * height);
        for (let i = 0; i < data.length; i++)
          data[i] = (pixels[4 * i]! + 2 * pixels[4 * i + 1]! + pixels[4 * i + 2]!) >> 2;
        if (!match)
          match = regionMatcher(
            { width, height, data },
            {
              x: frame.sourceX,
              y: frame.sourceY,
              width: frame.sourceWidth,
              height: frame.sourceHeight,
            }
          );
        const offset = match?.(data);
        if (!offset) {
          manualAt = t.time;
          break;
        }
        points.push({ at: t.at, ...offset });
        request.progress?.(index / times.length);
      } finally {
        sample?.close();
      }
    }
    signal.throwIfAborted();
    if (manualAt === undefined && index !== times.length) throw Error('tracking-unavailable');
    const edits: RectangleEdits = [];
    const path = sparseRegionPath(points);
    const through = times[points.length - 1]?.time ?? request.at;
    const endFrame = reviewShapeAt(clip, through, segments);
    for (const property of ['sourceX', 'sourceY'] as const) {
      const axis = property === 'sourceX' ? 'x' : 'y';
      const moving = points.some((p) => p[axis] !== 0);
      // A manual point after this interval can pull an otherwise stationary axis off target.
      if (!moving && (!points.some((p) => p.x || p.y) || endFrame?.[property] === frame[property]))
        continue;
      for (const point of moving ? path : [path[0]!, path.at(-1)!]) {
        const value = frame[property] + point[axis] / (axis === 'x' ? width : height);
        const key = clip.keys?.[property]?.find((k) => Math.abs(k.at - point.at) < 1e-7);
        if (key?.transition === 'linear') continue;
        edits.push({
          at: key?.at ?? point.at,
          property,
          value: key?.value ?? value,
          transition: 'linear',
        });
      }
    }
    const updated = edits.length ? editRectangleKeys(clip, edits) : clip;
    const annotationEffects = parseReviewAnnotationEffects({
      ...lane,
      shapeClips: lane.shapeClips!.map((c) => (c === clip ? updated : c)),
    });
    if (!annotationEffects) throw Error('invalid-shape-key');
    return {
      clip: updated,
      content: { ...content, annotationEffects },
      report: {
        keys: edits.length,
        through,
        ...(manualAt !== undefined ? { manualAt } : {}),
      },
    };
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}
