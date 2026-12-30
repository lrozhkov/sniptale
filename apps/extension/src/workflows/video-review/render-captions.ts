import type { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewFrameExportInput } from './render-export-input';
import { reviewCaptionReservations } from './caption-reservations';
import {
  planReviewCaptions,
  reviewCaptionsAt,
  type ReviewCaptionReservation,
} from '../../features/video/review/caption-plan';
import type {
  ReviewCaptionSettings,
  ReviewTextDocument,
  ReviewTextFragment,
} from '../../features/video/review/text-types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { QuickEditExportUnavailable } from './export-unavailable';
import type { projectReviewTextFragment } from '../../features/video/review/text-projection';
import { getPreparedFont, prepareLibraryFonts } from '../fonts/prepare';
import { reviewCaptionFontFamily, reviewCaptionFonts } from './render-fonts';

type CaptionCue = ReturnType<typeof reviewCaptionsAt>[number];

const captionFont = (pixels: number, style: CaptionCue['style']) =>
  `400 ${pixels}px ${reviewCaptionFontFamily(style.font)}`;

function captionPaintGeometry(cue: CaptionCue) {
  const height = cue.lines.length * cue.lineHeight + cue.padding * 2;
  const y = cue.style.position === 'bottom' ? cue.y + cue.height - height : cue.y;
  // Bottom cues keep the same last-line baseline when their number of lines changes.
  const first =
    cue.style.position === 'bottom'
      ? cue.y + cue.height - cue.padding - cue.lines.length * cue.lineHeight
      : cue.y + cue.padding;
  return { height, y, center: cue.x + cue.width / 2, first };
}

/** Use the actual shaped glyph extents, including marks outside the caption plate. */
export function reviewCaptionInkBounds(
  cues: readonly CaptionCue[],
  context: CanvasRenderingContext2D
) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const cue of cues) {
    const { center, first, height, y } = captionPaintGeometry(cue);
    left = Math.min(left, cue.x);
    top = Math.min(top, y);
    right = Math.max(right, cue.x + cue.width);
    bottom = Math.max(bottom, y + height);
    context.font = captionFont(cue.pixels, cue.style);
    for (const [index, line] of cue.lines.entries()) {
      const {
        actualBoundingBoxLeft,
        actualBoundingBoxRight,
        actualBoundingBoxAscent,
        actualBoundingBoxDescent,
      } = context.measureText(line);
      const baseline = first + (index + 0.5) * cue.lineHeight;
      left = Math.min(left, center - actualBoundingBoxLeft);
      top = Math.min(top, baseline - actualBoundingBoxAscent);
      right = Math.max(right, center + actualBoundingBoxRight);
      bottom = Math.max(bottom, baseline + actualBoundingBoxDescent);
    }
  }
  return left < right && top < bottom
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

/** Font and canonical cue geometry are prepared once for both preview and final video. */
export async function prepareReviewCaptions(args: {
  document: ReviewTextDocument | undefined;
  settings: ReviewCaptionSettings | undefined;
  segments: readonly ReviewTimeSegment[];
  output: { width: number; height: number };
  signal: AbortSignal;
  resources?: RenderResources;
  project?(fragment: ReviewTextFragment): ReturnType<typeof projectReviewTextFragment>;
  reservations?(context: CanvasRenderingContext2D): readonly ReviewCaptionReservation[];
}) {
  args.signal.throwIfAborted();
  const usage = reviewCaptionFonts(args);
  const visible = usage.size > 0;
  const fonts = [...usage.keys()].filter((font) => font !== undefined);
  let fontText = usage.get(undefined) ?? '';
  if (fonts.length) {
    await prepareLibraryFonts(fonts, { signal: args.signal });
    args.signal.throwIfAborted();
    for (const font of fonts) if (!getPreparedFont(font)) fontText += usage.get(font);
  }
  if (fontText) {
    if (!document.fonts) throw new Error('Caption font loading is unavailable.');
    const faces = await document.fonts.load(
      `400 ${args.output.height * args.settings!.style.fontSize}px ${reviewCaptionFontFamily(undefined)}`,
      `Aa${fontText}`
    );
    args.signal.throwIfAborted();
    if (!faces.length || faces.some((face) => face.status !== 'loaded'))
      throw new Error('Caption font is unavailable.');
  }
  const lease = visible
    ? args.resources?.canvas('caption-measurement', { width: 1, height: 1 })
    : undefined;
  const canvas = visible && !lease ? document.createElement('canvas') : undefined;
  if (canvas) {
    canvas.width = 1;
    canvas.height = 1;
  }
  const context = lease?.context ?? canvas?.getContext('2d');
  try {
    if (visible && !context) throw new Error('Caption measurement is unavailable.');
    const plan = planReviewCaptions({
      document: args.document,
      settings: args.settings,
      segments: args.segments,
      output: args.output,
      ...(args.project ? { project: args.project } : {}),
      measure(text, pixels, style) {
        if (!context) throw new Error('Caption measurement is unavailable.');
        context.font = captionFont(pixels, style);
        context.textAlign = 'left';
        const metrics = context.measureText(text);
        return Math.max(
          metrics.width,
          (metrics.actualBoundingBoxLeft ?? 0) + (metrics.actualBoundingBoxRight ?? 0)
        );
      },
      reservations: context ? args.reservations?.(context) : undefined,
    });
    args.signal.throwIfAborted();
    return {
      plan,
      /** Held samples use their exact time, including a conflict that starts on the sampled frame. */
      assertExportable(range?: { start: number; end: number } | { time: number }) {
        const conflicts = range
          ? plan.conflicts.filter((entry) =>
              'time' in range
                ? entry.start <= range.time && range.time < entry.end
                : entry.start < range.end && range.start < entry.end
            )
          : plan.conflicts;
        if (conflicts.length) throw new QuickEditExportUnavailable(['caption-layout'], conflicts);
      },
      draw(target: CanvasRenderingContext2D, resultTime: number) {
        target.save();
        try {
          target.globalAlpha = 1;
          target.globalCompositeOperation = 'source-over';
          target.textAlign = 'center';
          target.textBaseline = 'middle';
          for (const cue of reviewCaptionsAt(plan, resultTime)) {
            target.fillStyle = cue.style.background;
            target.beginPath();
            const { height, y, center, first } = captionPaintGeometry(cue);
            target.roundRect(cue.x, y, cue.width, height, cue.padding);
            target.fill();
            target.font = captionFont(cue.pixels, cue.style);
            target.fillStyle = cue.style.color;
            cue.lines.forEach((line, index) =>
              target.fillText(line, center, first + (index + 0.5) * cue.lineHeight)
            );
          }
        } finally {
          target.restore();
        }
      },
    };
  } finally {
    lease?.release();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/** Ordinary final render admits global caption geometry before output encoding begins. */
export async function prepareReviewFinalCaptions(args: {
  input: Pick<
    ReviewFrameExportInput,
    | 'index'
    | 'edits'
    | 'captionTimeMap'
    | 'fragmentOffset'
    | 'comments'
    | 'keyCues'
    | 'clickCues'
    | 'signal'
  >;
  effective: Pick<
    ReturnType<typeof resolveQuickEditEffectiveState>,
    | 'sourceFilters'
    | 'cursorMotions'
    | 'canvas'
    | 'background'
    | 'windowHeader'
    | 'watermark'
    | 'webcam'
    | 'zoomRegions'
    | 'text'
    | 'captions'
  >;
  source: { size: { width: number; height: number }; output: { width: number; height: number } };
  webcamDuration: number | undefined;
  watermarkBounds: { x: number; y: number; width: number; height: number };
  resultDuration: number;
}) {
  const { input, effective, source } = args;
  if (effective.captions && document.fonts) await document.fonts.ready;
  input.signal.throwIfAborted();
  const scene = {
    source: source.size,
    sourceFilters: effective.sourceFilters,
    ...(effective.canvas ? { canvas: effective.canvas } : {}),
    background: effective.background,
    windowHeader: effective.windowHeader,
    watermark: effective.watermark,
    webcam: effective.webcam,
    webcamDuration: args.webcamDuration,
    cursorMotions: effective.cursorMotions,
    zoomRegions: effective.zoomRegions,
    comments: input.comments ?? [],
    keys: input.keyCues ?? [],
    clicks: input.clickCues ?? [],
    captions: {
      document: effective.text,
      settings: effective.captions,
      segments: input.captionTimeMap ?? buildReviewTimeMap(input.index.duration, input.edits),
    },
  };
  const prepared = await prepareReviewCaptions({
    ...scene.captions,
    output: source.output,
    signal: input.signal,
    reservations: (context) =>
      reviewCaptionReservations({
        scene,
        context,
        output: source.output,
        watermarkBounds: args.watermarkBounds,
      }),
  });
  prepared.assertExportable({
    start: input.fragmentOffset,
    end: input.fragmentOffset + args.resultDuration,
  });
  return prepared;
}
