import type { ReviewVisualPlacement } from './visual-anchor';

export type ReviewInteractionFamily = 'keyboard' | 'mouse';
export type ReviewAuthoredPress = {
  timeDomain?: 'result';
  visualAnchor?: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  id: string;
  family: ReviewInteractionFamily;
  start: number;
  end: number;
  label: string;
  keys?: string[];
  button: number;
  x: number;
  y: number;
};
type ReviewInteractionOverride = {
  timeDomain?: 'result';
  visualAnchor?: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  ref: { kind: 'action' | 'signal' | 'cursor'; id: string };
  start: number;
  end: number;
  enabled: boolean;
  source?: ReviewAuthoredPress;
  sourceRange?: { start: number; end: number };
};
export type ReviewInteractionTimeline = {
  presses: ReviewAuthoredPress[];
  overrides: ReviewInteractionOverride[];
};
