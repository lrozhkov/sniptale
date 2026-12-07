import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';

type Size = { width: number; height: number };
type Plane = ReviewAnnotationEffect['attachment'];

/** JSON-only scene capture shared by preview, normal/presentation export and probes. */
export interface ReviewAnnotationScene {
  lane: ReviewAnnotationEffects;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  segments: readonly ReviewTimeSegment[];
  planes: Record<Plane, Size>;
}
