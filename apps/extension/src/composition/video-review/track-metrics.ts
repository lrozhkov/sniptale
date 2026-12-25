/** Interval lanes share symmetric insets and row pitch in each density. */
export function reviewTrackMetrics(compact = false) {
  const body = compact ? 24 : 32;
  return { body, step: body + 4, inset: 2 };
}
