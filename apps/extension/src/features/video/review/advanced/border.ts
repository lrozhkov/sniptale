import { visualPhaseAt } from '../visual-anchor';
import { sampleSceneBorderShapes, sceneBorderRasterFrame } from '../../composition/scene-border';
import { evaluateQuickEditBorderKeyAtPhase, evaluateQuickEditFocusPhase } from './focus-keyframes';
import { fitQuickEditZoomTransitions } from './zoom';
import type { QuickEditRect } from './scene';
import type { QuickEditZoomRegion } from './types';

/** Timeline-only source clock; cuts skip phases and speed changes follow footage. */
export function evaluateQuickEditBorderShapesAtTime(args: {
  regions: readonly QuickEditZoomRegion[];
  time: number;
  output: { width: number; height: number };
  video: QuickEditRect;
  scale: number;
}) {
  return args.regions
    .filter(
      (region) =>
        !region.dormant && region.border && args.time >= region.start && args.time < region.end
    )
    .toSorted(
      (a, b) =>
        (a.sourceAnchor?.start ?? a.start) - (b.sourceAnchor?.start ?? b.start) ||
        a.id.localeCompare(b.id)
    )
    .flatMap((region) => {
      const clock = region.borderClock;
      const fitted = fitQuickEditZoomTransitions(region);
      const border = region.keys?.length
        ? evaluateQuickEditBorderKeyAtPhase(region, evaluateQuickEditFocusPhase(region, args.time))
        : region.border!;
      return sampleSceneBorderShapes({
        id: region.id,
        border,
        clock: {
          time: clock
            ? visualPhaseAt({ start: region.start, end: region.end, ...clock }, args.time)
            : args.time - region.start,
          duration: clock?.duration ?? region.end - region.start,
          enter: clock?.enter ?? fitted.enter,
          exit: clock?.exit ?? fitted.exit,
        },
        window: args.video,
        scale: args.scale,
      });
    });
}

export function evaluateQuickEditBordersAtTime(
  args: Parameters<typeof evaluateQuickEditBorderShapesAtTime>[0]
) {
  return evaluateQuickEditBorderShapesAtTime(args).map(sceneBorderRasterFrame);
}
