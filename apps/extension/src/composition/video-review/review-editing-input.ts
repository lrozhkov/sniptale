import type { ReviewOriginal } from '../../workflows/video-review/original-source';
import type { SetStateAction } from 'react';
import type { ReviewAnchor, ReviewEdit, ReviewSelection } from '../../features/video/review/types';
import type { useReviewAdvanced } from './use-advanced';
import type { useReviewExport } from './use-export';
import type { QuickEditSimpleEditConflict } from '../../features/video/review/advanced/effective';
import type { ReviewCommandContext, ReviewCommandPort } from './command-context';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import type { useSequenceSelection } from './use-sequence-selection';
import type { ReviewSequence } from '../../features/video/review/montage/model';

type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

export interface ReviewEditingInput {
  sequence?: ReviewSequence | undefined;
  sequenceSelection?: ReturnType<typeof useSequenceSelection> | undefined;
  commands: ReviewCommandPort;
  advancedState: ReturnType<typeof useReviewAdvanced>;
  zoom: ReturnType<typeof useReviewAdvanced>['advanced']['zoom'];
  timelineDuration: number;
  timelineSelection: ReviewAnchor;
  activeSelection: ReviewSelection;
  setActiveSelection(
    next: SetStateAction<ReviewSelection>,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  sourceDuration: number;
  sourceTime: number;
  file: ReviewOriginal<Blob>;
  exporter: ReturnType<typeof useReviewExport>;
  edits: readonly ReviewEdit[];
  pause(): void;
  seek(value: number): void;
  seekResult(value: number): void;
  setTimelineSelection(value: ReviewAnchor): void;
  onInvalid(reason?: 'selection-required'): void;
  onConflict?(conflict: QuickEditSimpleEditConflict): void;
  session: Session;
  run(
    action: () => Promise<unknown>,
    options?: { deferBusy?: true; resizeGesture?: true }
  ): Promise<unknown>;
  busy: boolean;
  canStart(): boolean;
}
