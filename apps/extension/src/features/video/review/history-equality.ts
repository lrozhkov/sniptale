import { sameHistoryArray, sameHistoryRecord } from '@sniptale/foundation/history/equal';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

/** Structural comparison shared by admitted content and reversible timeline edits. */
export function sameReviewValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return sameHistoryArray(left, right, sameReviewValue);
  if (!isRecord(left) || !isRecord(right) || Array.isArray(left) || Array.isArray(right))
    return false;
  return sameHistoryRecord(left, right, sameReviewValue);
}
