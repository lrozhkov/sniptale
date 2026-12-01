import {
  resolveSceneSpotlightTarget,
  sampleSceneSpotlight,
  type SceneSpotlightFrame,
} from '../../composition/scene-spotlight';
import { placeQuickEditLens, type QuickEditSpotlight } from '../../project/scene/focus-appearance';
import { evaluateReviewCursorFocus } from './cursor-focus-path';
import {
  evaluateQuickEditFocusPhase,
  evaluateQuickEditSpotlightKeyAtPhase,
} from './focus-keyframes';
import { resolveQuickEditFocusLink } from './focus-layout';
import { sampleQuickEditFocusAtTime, type QuickEditRect } from './scene';
import type { QuickEditZoomRegion } from './types';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function applySpotlightEnvelope(
  target: SceneSpotlightFrame,
  reveal: QuickEditSpotlight['reveal'],
  extent: QuickEditRect,
  progress: number
): SceneSpotlightFrame {
  const t = Math.max(0, Math.min(1, progress));
  if (t >= 1) return target;
  const distance =
    Math.hypot(
      Math.max(
        0,
        target.opening.x - extent.x,
        extent.x + extent.width - target.opening.x - target.opening.width
      ),
      Math.max(
        0,
        target.opening.y - extent.y,
        extent.y + extent.height - target.opening.y - target.opening.height
      )
    ) + target.radius;
  const startOpening =
    reveal === 'contract'
      ? {
          x: target.opening.x - distance,
          y: target.opening.y - distance,
          width: target.opening.width + 2 * distance,
          height: target.opening.height + 2 * distance,
        }
      : target.opening;
  const startRadius =
    reveal === 'contract'
      ? target.radius + distance
      : target.lens?.shape === 'circle'
        ? target.radius
        : 0;
  return {
    opening: {
      x: mix(startOpening.x, target.opening.x, t),
      y: mix(startOpening.y, target.opening.y, t),
      width: mix(startOpening.width, target.opening.width, t),
      height: mix(startOpening.height, target.opening.height, t),
    },
    radius: mix(startRadius, target.radius, t),
    ...(target.arcMix === undefined ? {} : { arcMix: target.arcMix }),
    dim: target.dim * t,
    blur: target.blur * t,
    ...(target.lens
      ? {
          lens: {
            ...target.lens,
            scale: mix(1, target.lens.scale, t),
            ...(target.lens.edgeWidth === undefined
              ? {}
              : { edgeWidth: mix(8, target.lens.edgeWidth, t) }),
          },
        }
      : {}),
  };
}

function resolveRegionSpotlightTarget(
  region: QuickEditZoomRegion,
  time: number,
  video: QuickEditRect,
  extent: QuickEditRect,
  scale: number,
  fixedPhase?: number
): SceneSpotlightFrame {
  const phase = fixedPhase ?? evaluateQuickEditFocusPhase(region, time);
  const evaluated = evaluateQuickEditSpotlightKeyAtPhase(region, phase);
  if (!evaluated || evaluated.kind === 'single') {
    return resolveSceneSpotlightTarget(
      reviewLensAtTime(region, time, evaluated?.spotlight ?? region.spotlight!),
      video,
      scale
    );
  }
  const from = reviewLensAtTime(region, time, evaluated.from);
  const to = reviewLensAtTime(region, time, evaluated.to);
  return sampleSceneSpotlight({
    spotlight: to,
    window: video,
    extent,
    scale,
    progress: evaluated.t,
    phase: 'hold',
    from: resolveSceneSpotlightTarget(from, video, scale),
  });
}

/** Samples Gallery source clocks and links before evaluating shared opening geometry. */
export function evaluateQuickEditSpotlightAtTime(args: {
  regions: readonly QuickEditZoomRegion[];
  time: number;
  output: { width: number; height: number };
  video: QuickEditRect;
  scale: number;
}): SceneSpotlightFrame | null {
  const sample = sampleQuickEditFocusAtTime(
    args.regions.filter((region) => region.spotlight),
    args.time,
    args.regions
  );
  if (!sample?.to.spotlight) return null;
  const extent = { x: 0, y: 0, width: args.output.width, height: args.output.height };
  if (sample.phase === 'link') {
    const toEvaluated = evaluateQuickEditSpotlightKeyAtPhase(sample.to, 0);
    const toSpotlight = reviewLensAtTime(
      sample.to,
      args.time,
      toEvaluated?.kind === 'single' ? toEvaluated.spotlight : sample.to.spotlight
    );
    return sampleSceneSpotlight({
      spotlight: toSpotlight,
      window: args.video,
      extent,
      scale: args.scale,
      progress: sample.progress,
      phase: 'enter',
      ...(sample.from?.spotlight
        ? {
            from: resolveRegionSpotlightTarget(
              sample.from,
              args.time,
              args.video,
              extent,
              args.scale,
              1
            ),
          }
        : {}),
    });
  }
  const evaluated = evaluateQuickEditSpotlightKeyAtPhase(
    sample.to,
    evaluateQuickEditFocusPhase(sample.to, args.time)
  );
  if (evaluated?.kind === 'blend') {
    const from = reviewLensAtTime(sample.to, args.time, evaluated.from);
    const to = reviewLensAtTime(sample.to, args.time, evaluated.to);
    const blended = sampleSceneSpotlight({
      spotlight: to,
      window: args.video,
      extent,
      scale: args.scale,
      progress: evaluated.t,
      phase: 'hold',
      from: resolveSceneSpotlightTarget(from, args.video, args.scale),
    });
    const reveal = sample.phase === 'exit' ? to.exitReveal : to.reveal;
    return applySpotlightEnvelope(blended, reveal, extent, sample.progress);
  }
  return sampleSceneSpotlight({
    spotlight: reviewLensAtTime(sample.to, args.time, evaluated?.spotlight ?? sample.to.spotlight),
    window: args.video,
    extent,
    scale: args.scale,
    progress: sample.progress,
    phase: sample.phase === 'exit' ? 'exit' : 'enter',
    ...(sample.from?.spotlight
      ? {
          from: resolveRegionSpotlightTarget(
            sample.from,
            args.time,
            args.video,
            extent,
            args.scale
          ),
        }
      : {}),
  });
}

/** All independent masks, with final protection holes and linked morph presence. */
export function evaluateQuickEditSpotlightsAtTime(
  args: Parameters<typeof evaluateQuickEditSpotlightAtTime>[0]
): SceneSpotlightFrame[] {
  const regions = args.regions.filter((region) => !region.dormant && region.spotlight);
  const extent = { x: 0, y: 0, width: args.output.width, height: args.output.height };
  const frames: SceneSpotlightFrame[] = [];
  for (const region of regions) {
    const link = resolveQuickEditFocusLink(args.regions, region.id);
    if (link && args.time >= region.end && args.time < link.target.start) {
      const frame = evaluateQuickEditSpotlightAtTime({ ...args, regions: [region, link.target] });
      if (frame)
        frames.push({
          ...frame,
          protectionOpening: frame.opening,
          protectionRadius: frame.radius,
          presence: 1,
          openingClipProgress: 1,
        });
      continue;
    }
    if (args.time < region.start || args.time >= region.end) continue;
    const incoming = regions.find(
      (item) => resolveQuickEditFocusLink(args.regions, item.id)?.target.id === region.id
    );
    const connected = [...(incoming ? [incoming] : []), region, ...(link ? [link.target] : [])];
    const sample = sampleQuickEditFocusAtTime(connected, args.time);
    const frame = evaluateQuickEditSpotlightAtTime({ ...args, regions: connected });
    if (!frame || !sample) continue;
    const target = resolveRegionSpotlightTarget(region, args.time, args.video, extent, args.scale);
    const reveal =
      sample.phase === 'exit' ? region.spotlight!.exitReveal : region.spotlight!.reveal;
    frames.push({
      ...frame,
      protectionOpening: target.opening,
      protectionRadius: target.radius,
      presence: sample.progress,
      openingClipProgress: reveal === 'contract' ? sample.progress : 1,
    });
  }
  return frames;
}

function reviewLensAtTime(
  region: QuickEditZoomRegion,
  time: number,
  spotlight: QuickEditSpotlight = region.spotlight!
) {
  const context = region.cursorFocus;
  if (
    spotlight.effect !== 'magnify' ||
    !(region.followCursor ?? context?.path.mode === 'follow') ||
    !context
  )
    return spotlight;
  const run = context.timeMap?.find(
    (part) => part.kind !== 'cut' && time >= part.resultStart && time < part.resultEnd
  );
  if (context.timeMap && !run) return spotlight;
  const sourceTime = run ? run.sourceStart + (time - run.resultStart) * run.rate : time;
  return placeQuickEditLens(spotlight, evaluateReviewCursorFocus(context.path, sourceTime));
}
