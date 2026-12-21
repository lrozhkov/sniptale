export { sameReviewValue } from './history-equality';
import type { ReviewOperation } from './types';

/** Both sides of a retained content change, including the redo branch. */
export function reviewHistoryContent(operation: ReviewOperation) {
  if (operation.target === 'sequence') return operation.content;
  if (
    operation.target === 'advancedContent' ||
    operation.target === 'timelineDeleteBatch' ||
    operation.target === 'timelineInsertBatch'
  )
    return operation;
  return undefined;
}
