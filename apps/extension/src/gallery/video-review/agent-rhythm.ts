import type { ReviewTimeSegment } from '../../features/video/review/timeline';

type Interval = { start: number; end: number };
type Timed = { id: string; resultSlices: Interval[] };
type Camera = { scale: number; centerX: number; centerY: number };
type Shot = Timed & { family: string; transform: Camera; keyframes?: Camera[] };
type Plan = {
  resultDuration: number;
  voiceover: (Timed & { muted: boolean })[];
  titles: Timed[];
  focus: Shot[];
};

function coverage(slices: Interval[], duration: number) {
  let cursor = 0;
  let seconds = 0;
  for (const { start, end } of slices.sort((a, b) => a.start - b.start)) {
    const until = Math.min(end, duration);
    seconds += Math.max(0, until - Math.max(cursor, start));
    cursor = Math.max(cursor, until);
  }
  return seconds;
}

/** Measure authored result intervals. Pauses inside the recording require visual inspection. */
export function measureRhythm(
  plan: Plan,
  segments: ReviewTimeSegment[],
  scenes?: { source: Interval[]; seconds: number }[]
) {
  const end = segments.at(-1)?.sourceEnd ?? 0;
  const budgets = scenes?.map(({ source, seconds }, index) => {
    if (source.some((range) => range.start >= range.end || range.end > end))
      throw new Error('scenes:' + index + ':invalid-range');
    const sourceSeconds = coverage([...source], end);
    return { seconds, sourceSeconds, deficitSeconds: Math.max(0, seconds - sourceSeconds) };
  });
  const duration = plan.resultDuration;
  const holds = segments
    .filter((s) => s.kind === 'freeze')
    .map((s) => ({
      start: s.resultStart,
      end: s.resultEnd,
      sourceTime: s.frameTime ?? s.sourceStart,
    }));
  const held = coverage([...holds], duration);
  const slices = (items: Timed[]) => items.flatMap((item) => item.resultSlices);
  const focus = plan.focus
    .flatMap((item) =>
      item.resultSlices.map((range) => ({
        ...range,
        id: item.id,
        family: item.family,
        from: item.keyframes?.[0] ?? item.transform,
        to: item.keyframes?.at(-1) ?? item.transform,
      }))
    )
    .sort((a, b) => a.start - b.start);
  const zooms = focus.filter((item) => item.family === 'zoom');
  const zoomSeconds = coverage([...zooms], duration);
  const warnings: string[] = [];
  if (held > duration / 5 || holds.some((h) => h.end - h.start > 2)) warnings.push('long-holds');
  if (zoomSeconds > duration / 3) warnings.push('zoom-coverage');
  if (zooms.some((item, i) => i > 0 && item.start - zooms[i - 1]!.end < 2))
    warnings.push('close-zooms');
  const emphasis = coverage([...focus, ...slices(plan.titles)], duration);
  if (emphasis > duration / 2) warnings.push('extended-emphasis');
  return {
    ...(budgets
      ? {
          budget: {
            scenes: budgets,
            deficitSeconds: budgets.reduce((sum, s) => sum + s.deficitSeconds, 0),
          },
        }
      : {}),
    resultDuration: duration,
    holdSeconds: held,
    nonHoldSeconds: duration - held,
    zoomSeconds,
    emphasisSeconds: emphasis,
    titleSeconds: coverage(slices(plan.titles), duration),
    narrationSeconds: coverage(slices(plan.voiceover.filter((clip) => !clip.muted)), duration),
    holds,
    focus,
    warnings,
  };
}
