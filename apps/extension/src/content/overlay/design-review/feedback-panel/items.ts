import { translate } from '../../../../platform/i18n';
import { clearLocalDesignReviewFeedback } from '../../../application/design-review-session/dom';
import type { ReviewSessionEntry } from '../../../application/design-review-session/runtime';
import type {
  BrowserDesignReviewAction,
  BrowserDomAnnotationRecord,
} from '../../../parser/page-preparation/annotations';
import { getDesignReviewActionOption } from '../action-catalog';
import { getDesignReviewRecordAction, isDesignReviewRecordFromCurrentOrigin } from '../records';
import type { FeedbackActionFilter, FeedbackStatusFilter } from './filter';

export interface FeedbackListItem {
  key: string;
  record: BrowserDomAnnotationRecord;
  entry?: ReviewSessionEntry;
  action: BrowserDesignReviewAction;
  otherPage: boolean;
  unavailable: boolean;
}

function isRecordOnOtherPage(
  record: BrowserDomAnnotationRecord,
  hasSessionEntry: boolean
): boolean {
  if (!hasSessionEntry) return false;
  if (!isDesignReviewRecordFromCurrentOrigin(record)) return true;
  try {
    const recordUrl = new URL(record.evidence.pageUrl);
    return recordUrl.pathname !== location.pathname || recordUrl.search !== location.search;
  } catch {
    return false;
  }
}

/** Builds a flat O(N) list model without per-row entry lookups. */
export function buildFeedbackListItems(
  records: readonly BrowserDomAnnotationRecord[],
  entries?: readonly ReviewSessionEntry[]
): FeedbackListItem[] {
  if (entries) {
    return entries.map((entry) => ({
      key: entry.id,
      record: entry.record,
      entry,
      action: getDesignReviewRecordAction(entry.record),
      otherPage: isRecordOnOtherPage(entry.record, true),
      unavailable: entry.unavailable,
    }));
  }
  return records.map((record) => ({
    key: String(record.annotationId),
    record,
    action: getDesignReviewRecordAction(record),
    otherPage: false,
    unavailable: false,
  }));
}

function matchesFeedbackQuery(item: FeedbackListItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (!isDesignReviewRecordFromCurrentOrigin(item.record)) return false;
  const option = getDesignReviewActionOption(item.action);
  const marker = item.record.markerNumber !== undefined ? `#${item.record.markerNumber}` : '';
  return [
    marker,
    item.record.comment,
    item.record.evidence.targetPath,
    item.record.evidence.targetSelector,
    item.record.evidence.targetText,
    translate(option.labelKey),
  ]
    .filter(Boolean)
    .some((value) => value!.toLocaleLowerCase().includes(normalizedQuery));
}

export function filterFeedbackListItems(
  items: readonly FeedbackListItem[],
  criteria: {
    filter: FeedbackActionFilter;
    statusFilter?: FeedbackStatusFilter;
    query: string;
  }
): FeedbackListItem[] {
  const normalizedQuery = criteria.query.trim().toLocaleLowerCase();
  const statusFilter = criteria.statusFilter ?? 'all';
  if (criteria.filter === 'all' && statusFilter === 'all' && !normalizedQuery) {
    return items as FeedbackListItem[];
  }
  return items.filter((item) => {
    if (criteria.filter !== 'all' && item.action !== criteria.filter) return false;
    if (statusFilter === 'current-page' && item.otherPage) return false;
    if (statusFilter === 'unavailable' && !item.unavailable && !item.otherPage) return false;
    return matchesFeedbackQuery(item, normalizedQuery);
  });
}

export function hasMultiPageOrUnavailableItems(items: readonly FeedbackListItem[]): boolean {
  return items.some((item) => item.otherPage || item.unavailable);
}

/**
 * Clears local Design Review records when no background review runtime is active,
 * invoking the atomic core clear path that reverts inline CSS and publishes once.
 */
export function clearLocalDesignReviewRecords(): void {
  clearLocalDesignReviewFeedback();
}
