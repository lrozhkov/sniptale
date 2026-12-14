import {
  hasQuickEditMotionBlur,
  quickEditMotionBlurCameras,
  quickEditMotionBlurKeyRanges,
} from '../../features/video/review/advanced/motion-blur';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import {
  createExportTimeEstimator,
  planExportTimeWork,
} from '../../features/video/project/export/time-estimate';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { VideoExportDetailMode } from '../../features/video/project/types/export';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import { planReviewExportSource, type ReviewExportSourceScene } from './export-source-plan';

/** Plans result-time work, including fragment offset, without decoding probe frames. */
export function planReviewExportTime(args: {
  duration: number;
  fragmentOffset: number;
  zoomRegions: readonly QuickEditZoomRegion[];
  transitions: readonly ReviewCutTransitionPlan[];
  webcam: boolean;
  annotationEffects?: QuickEditAdvancedState['annotationEffects'];
  clickCues?: readonly ReviewClickCue[] | undefined;
  detailEnhancement?: VideoExportDetailMode | undefined;
  sampling?: { scene: ReviewExportSourceScene; output: { width: number; height: number } };
}) {
  const blurEnabled = hasQuickEditMotionBlur(args.zoomRegions);
  const boundaries = [0, args.duration];
  for (const region of args.zoomRegions) {
    boundaries.push(
      region.start - args.fragmentOffset,
      region.start + region.enter.duration - args.fragmentOffset,
      region.end - region.exit.duration - args.fragmentOffset,
      region.end - args.fragmentOffset
    );
  }
  if (blurEnabled) {
    for (const range of quickEditMotionBlurKeyRanges(args.zoomRegions)) {
      boundaries.push(range.start - args.fragmentOffset, range.end - args.fragmentOffset);
    }
  }
  const overlays = [
    ...(args.annotationEffects?.instances ?? []),
    ...(args.annotationEffects?.textClips ?? []),
    ...(args.annotationEffects?.shapeClips ?? []),
  ].filter((item) => item.enabled);
  const clicks = (args.clickCues ?? []).filter((item) => item.settings.effect !== 'off');
  for (const item of [...overlays, ...clicks])
    boundaries.push(item.start - args.fragmentOffset, item.end - args.fragmentOffset);
  for (const transition of args.transitions)
    boundaries.push(transition.seam - transition.before, transition.seam + transition.after);
  return planExportTimeWork(0, args.duration, boundaries, (time) => {
    const globalTime = time + args.fragmentOffset;
    let cost = args.webcam ? 1.5 : 1;
    if (blurEnabled)
      cost += (quickEditMotionBlurCameras(args.zoomRegions, globalTime).length - 1) * 0.5;
    for (const region of args.zoomRegions) {
      if (region.dormant || globalTime < region.start || globalTime >= region.end) continue;
      if (region.spotlight?.effect === 'blur') cost += 1;
      else if (region.spotlight?.effect === 'magnify')
        cost += region.spotlight.lensOptics === 'optical' ? 1.5 : 0.5;
      else if (region.spotlight || region.border) cost += 0.25;
      if (region.effect === '3d' || region.perspective?.enabled) cost += 1;
      if (region.depthOfField?.enabled) cost += 1;
      if (
        (region.enter.type !== 'none' && globalTime < region.start + region.enter.duration) ||
        (region.exit.type !== 'none' && globalTime > region.end - region.exit.duration)
      )
        cost += 0.25;
    }
    cost +=
      overlays.filter((item) => globalTime >= item.start && globalTime < item.end).length * 0.25;
    for (const click of clicks) {
      if (globalTime < click.start || globalTime >= click.end) continue;
      cost +=
        click.settings.effect === 'magnify'
          ? click.settings.lensOptics === 'optical'
            ? 1.5
            : 0.5
          : 0.25;
    }
    if (args.detailEnhancement && args.detailEnhancement !== 'off' && args.sampling) {
      // The sharpening path buys source pixels only where the actual projection grows them.
      // Pixel demand is a relative prior; observed producer throughput still owns the ETA.
      const { scene, output } = args.sampling;
      try {
        const sampling = planReviewExportSource({
          scene,
          output,
          resultTime: globalTime,
          identity: {
            sourceSize: scene.sourceSize,
            sourceKey: scene,
            sourceTime: globalTime,
            passTime: globalTime,
          },
        });
        const grown = sampling.demands.reduce((sum, demand) => {
          const { targetRasterSize: raster, originalPixelROI: roi } = demand;
          if (raster.width <= roi.width && raster.height <= roi.height) return sum;
          return sum + raster.width * raster.height;
        }, 0);
        cost +=
          (grown / (output.width * output.height)) *
          (args.detailEnhancement === 'clark-x2' ? 3 : 1);
      } catch {
        // An advisory estimate cannot replace render admission or change export behavior.
      }
    }
    if (
      args.transitions.some(
        (transition) =>
          time >= transition.seam - transition.before && time < transition.seam + transition.after
      )
    )
      cost += 0.5;
    return cost;
  });
}

/** Owns this render's video/audio timing and one notification budget across all edit windows. */
export function createReviewRenderTimeTracking(
  plan: Parameters<typeof planReviewExportTime>[0],
  report: ((estimate: VideoProjectExportTimeEstimate | null) => void) | undefined,
  progress: ((fraction: number) => void) | undefined = undefined,
  now: () => number = () => performance.now(),
  excludedRanges: readonly { start: number; end: number }[] = []
) {
  if (!report) return undefined;
  const timeEstimator = createExportTimeEstimator(
    planReviewExportTime(plan),
    now,
    undefined,
    excludedRanges
  );
  let audioStarted = now();
  let audioElapsed = 0;
  let audioSeconds = 0;
  let lastEstimateAt = -Infinity;
  return {
    startAudio() {
      audioStarted = now();
    },
    finishAudio(segment: { resultStart: number; resultEnd: number }) {
      audioElapsed += Math.max(0, now() - audioStarted);
      audioSeconds += segment.resultEnd - segment.resultStart;
      timeEstimator.setAdditionalRemainingMs(
        audioSeconds > 0
          ? (audioElapsed / audioSeconds) * Math.max(0, plan.duration - segment.resultEnd)
          : 0
      );
      timeEstimator.resume();
    },
    reuseProgress(fraction: number) {
      timeEstimator.skipTo(fraction * plan.duration);
      progress?.(fraction);
      report(timeEstimator.snapshot());
    },
    renderProgress(fraction: number) {
      progress?.(fraction);
      // This renderer fraction is source-independent output time, not the UI phase bands.
      const estimate = timeEstimator.observe(fraction * plan.duration);
      const current = now();
      if (current - lastEstimateAt < 500) return;
      lastEstimateAt = current;
      report?.(estimate);
    },
  };
}
