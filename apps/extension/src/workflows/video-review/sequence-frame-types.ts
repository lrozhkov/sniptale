import type {
  QuickEditUiState,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { createSequenceProjection } from '../../features/video/review/montage/projection';
import type { ReviewDocument } from '../../features/video/review/types';
import type { ReviewSequenceMediaView } from './sequence-media';

export interface ReviewSequenceExecution {
  live?: boolean;
  sequence: ReviewSequence;
  boundaries: ReadonlyMap<number, number>;
  projection: ReturnType<typeof createSequenceProjection>;
  canvas: { width: number; height: number };
  media: Pick<ReviewSequenceMediaView, 'read'>;
  layerContext?: SequenceLayerContext;
}

/** One immutable authoring snapshot. Its media leases belong to the parent execution. */
export interface SequenceLayerContext {
  sequence: ReviewSequence;
  media: Pick<ReviewSequenceMediaView, 'read'>;
  content?: ReviewDocument['advancedContent'] | undefined;
  snapshots?: readonly ReviewAnnotationEffectSnapshot[] | undefined;
  ui?: QuickEditUiState | undefined;
  eventsOnly?: boolean;
  clickPreview?: Readonly<Record<string, { x: number; y: number }>>;
  focusPreview?: QuickEditZoomRegion;
}

export type SequenceFrame = ReturnType<ReviewSequenceExecution['projection']['frameAt']>;
export type SequenceLayerSample = NonNullable<SequenceFrame['layers'][number]['join']>['left'];
