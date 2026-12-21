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
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import { fitQuickEditSourceCrop } from '../../features/video/review/advanced/canvas';
import {
  liveSourceLimits,
  liveValues,
  type LiveValues,
} from '../../features/video/project/motion/live-region';
import {
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';

interface Request {
  file: ReviewOriginal<Blob>;
  source: { width: number; height: number };
  segments: readonly ReviewTimeSegment[];
  /** Result-time visuals and masks are projected separately from physical decoder timestamps. */
  physical?: {
    segment: ReviewTimeSegment;
    uses: readonly ReviewTimeSegment[];
    authored: QuickEditAdvancedContent;
  };
  content: QuickEditAdvancedContent;
  original?: QuickEditAdvancedContent;
  id: string;
  at: number;
  end?: number | undefined;
  signal: AbortSignal;
  progress?: (value: number) => void;
}

type Plan = Omit<Request, 'file' | 'signal' | 'progress'>;
function schedule({ segments, physical, content, id, at, end }: Plan) {
  const lane = content.annotationEffects;
  const clip = lane?.shapeClips?.find((c) => c.id === id);
  const segment = physical?.segment ?? reviewSegmentAtResult(segments, at);
  if (!lane?.enabled || !clip?.enabled || clip.sourceX === undefined)
    throw Error('invalid-live-region');
  if (segment?.kind === 'freeze') throw Error('tracking-boundary', { cause: 'tracking-freeze' });
  if (!segment || segment.kind === 'cut') throw Error('tracking-boundary');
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
    if (!clock) break;
    if (clock.elapsed >= stop - 1e-7) {
      if (times.length < 2) throw Error('tracking-boundary', { cause: 'tracking-key' });
      break;
    }
    times.push({ time, at: clock.elapsed, source: reviewSegmentSourceTime(segment, time) });
  }
  if (times.length < 2)
    throw Error('tracking-boundary', {
      cause:
        limit === segment.resultEnd && !!resolveReviewAnnotationTextTime(clip, limit, segments)
          ? 'tracking-boundary'
          : 'tracking-end',
    });
  return { lane, clip, frame, times };
}

function cropError(at: number) {
  return Error('protected-source:crop:ms:' + Math.round(at * 1000));
}

// Draw in the original coordinate system. Pixels outside the intersection remain blank.
function trackingWindow(
  { source, at }: Plan,
  states: QuickEditAdvancedContent[],
  frame: LiveValues
) {
  const { width, height } = source;
  const bounds = { left: 0, top: 0, right: 1, bottom: 1 };
  let cropped = false;
  for (const { canvas } of states) {
    if (!canvas?.crop) continue;
    cropped = true;
    const safe = liveSourceLimits(source, fitQuickEditSourceCrop(source, canvas, canvas.crop));
    bounds.left = Math.max(bounds.left, safe.left);
    bounds.top = Math.max(bounds.top, safe.top);
    bounds.right = Math.min(bounds.right, safe.right);
    bounds.bottom = Math.min(bounds.bottom, safe.bottom);
  }
  if (!cropped) return null;
  const contains = (
    dx: number,
    dy: number,
    size: { sourceWidth?: number | undefined; sourceHeight?: number | undefined } = frame
  ) => {
    const x = frame.sourceX + dx,
      y = frame.sourceY + dy;
    return (
      x >= bounds.left &&
      y >= bounds.top &&
      size.sourceWidth !== undefined &&
      size.sourceHeight !== undefined &&
      x + size.sourceWidth <= bounds.right &&
      y + size.sourceHeight <= bounds.bottom
    );
  };
  if (!contains(0, 0)) throw cropError(at);
  // liveSourceLimits already applied the one-pixel inset and aligned edges to display pixels.
  const x = Math.round(bounds.left * width),
    y = Math.round(bounds.top * height);
  const w = Math.round(bounds.right * width) - x,
    h = Math.round(bounds.bottom * height) - y;
  if (w <= 0 || h <= 0) throw cropError(at);
  return { contains, x, y, w, h };
}

function prepare(request: Plan) {
  const { content, segments, id } = request;

  const { lane, clip, frame, times } = schedule(request);
  const documents = [...new Set([content, request.original ?? content])];
  const window = trackingWindow(request, documents, frame);
  const states = documents.map((state) => ({
    state,
    masks: sourceMasks(state, segments),
  }));
  const check = (slices: { start: number; end: number }[], time: number) => {
    for (const { state, masks } of states)
      checkSourceAccess(state, segments, masks, slices, time, id);
  };
  check([{ start: request.at, end: times.at(-1)!.time }], request.at);
  return { lane, clip, frame, times, check, window };
}

export function trackingRestriction(request: Plan) {
  try {
    prepare(request);
    return null;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'tracking-boundary' &&
      typeof error.cause === 'string'
    )
      return error.cause;
    return error instanceof Error ? error.message : 'tracking-unavailable';
  }
}

/** One bounded forward decode on demand. Publish only through the caller's versioned edit. */
export async function trackRegion(request: Request) {
  const { file, content, segments, signal, source } = request;
  signal.throwIfAborted();
  const { clip, frame, times, check, window } = prepare(request);
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  const points = [];
  let manualAt: number | undefined;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error('tracking-unavailable');
    if (window && (track.displayWidth !== source.width || track.displayHeight !== source.height))
      throw cropError(request.at);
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
        const slices = sourceFrameSlices(
          request.physical?.uses ?? segments,
          sample.timestamp,
          sample.duration
        );
        if (!slices.length) throw Error('tracking-boundary');
        if (slices.some((s) => s.start < request.at || s.end > times.at(-1)!.time))
          check(slices, t.time);
        if (window) {
          if (sample.displayWidth !== source.width || sample.displayHeight !== source.height)
            throw cropError(t.time);
          const { x, y, w, h } = window;
          const sx = width / source.width,
            sy = height / source.height;
          ctx.imageSmoothingEnabled = false;
          sample.draw(ctx, x, y, w, h, x * sx, y * sy, w * sx, h * sy);
        } else sample.draw(ctx, 0, 0, width, height);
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
        if (
          !offset ||
          (window &&
            !window.contains(
              offset.x / width,
              offset.y / height,
              sampleRectangle(clip, clip, t.at)
            ))
        ) {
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
    // Apply just the sampled keys. Derived anchors for other occurrences must never be saved.
    const authored = request.physical?.authored ?? content;
    const lane = authored.annotationEffects;
    const target = lane?.shapeClips?.find((item) => item.id === clip.id);
    if (!lane || !target) throw Error('invalid-live-region');
    const updated = edits.length ? editRectangleKeys(target, edits) : target;
    const annotationEffects = parseReviewAnnotationEffects({
      ...lane,
      shapeClips: lane.shapeClips!.map((c) => (c === target ? updated : c)),
    });
    if (!annotationEffects) throw Error('invalid-shape-key');
    return {
      clip: updated,
      content: { ...authored, annotationEffects },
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
