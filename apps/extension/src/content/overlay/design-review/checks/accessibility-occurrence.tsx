import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../../../platform/i18n';
import { isSelectablePageElement } from '../../../selection/page-element-target';
import type { AccessibilityOccurrence } from '../../../selection/design-review/checks/accessibility';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';
import { AccessibilityFacts } from './accessibility-facts';
import { CheckFindingActions, type ReviewFindingAction } from './action-buttons';

export function OccurrenceRow(props: {
  occurrence: AccessibilityOccurrence;
  active: boolean;
  disabled: boolean;
  hasBack: boolean;
  onSelect(): void;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}) {
  const { occurrence, active, disabled, onFinding } = props;
  const target = occurrence.target;
  const unavailable = !target?.isConnected;
  const nonActionable =
    !occurrence.actionable || Boolean(target?.isConnected && !isSelectablePageElement(target));
  const occurrenceLabel =
    occurrence.label || translate('content.designReview.checkElementUnavailable');
  const label = useOverflowTitle<HTMLSpanElement>(occurrenceLabel);
  const inspect = ['color-contrast', 'target-size', 'focus-visible'].includes(occurrence.ruleId);
  return (
    <li
      className="min-w-0"
      data-ui="content.design-review.check-accessibility-occurrence"
      data-finding-id={occurrence.id}
      data-selected={active ? 'true' : undefined}
    >
      <div data-ui={active ? 'content.design-review.check-accessibility-detail' : undefined}>
        <div
          className={active ? 'sniptale-check-occurrence-toolbar' : 'sniptale-check-occurrence-row'}
        >
          {active && !props.hasBack ? (
            <span
              className="min-w-0 flex-1 truncate px-1.5 py-1.5 text-[12px] leading-4"
              ref={label.ref}
              title={label.title}
            >
              {occurrenceLabel}
            </span>
          ) : (
            <button
              type="button"
              data-ui="content.design-review.check-accessibility-occurrence-select"
              aria-expanded={active}
              aria-label={
                active && props.hasBack
                  ? translate('content.designReview.checkBackOccurrences')
                  : undefined
              }
              title={
                active && props.hasBack
                  ? translate('content.designReview.checkBackOccurrences')
                  : undefined
              }
              onClick={props.onSelect}
              className={[
                'flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1.5',
                'text-left text-[12px] leading-4 hover:bg-[var(--sniptale-color-surface-hover)]',
              ].join(' ')}
            >
              {active && props.hasBack ? <ArrowLeft size={14} aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate" ref={label.ref} title={label.title}>
                {occurrenceLabel}
              </span>
              {!active ? <ChevronRight size={14} aria-hidden="true" /> : null}
              {!active && (unavailable || nonActionable) && occurrence.label ? (
                <span className="text-[11px] text-[var(--sniptale-color-text-secondary)]">
                  {translate(
                    unavailable
                      ? 'content.designReview.checkTargetUnavailable'
                      : 'content.designReview.checkTargetNotSelectable'
                  )}
                </span>
              ) : null}
            </button>
          )}
          {active ? (
            <CheckFindingActions
              finding={target && occurrence.actionable ? { ...occurrence, target } : null}
              unavailable={unavailable || disabled}
              inspect={inspect}
              onFinding={onFinding}
            />
          ) : null}
        </div>
        {active ? (
          <div className="grid min-w-0 gap-2 px-1 py-2 text-[12px] leading-[17px]">
            {unavailable ? (
              <p role="status" className="text-[var(--sniptale-color-text-secondary)]">
                {translate('content.designReview.checkTargetUnavailableHint')}
              </p>
            ) : nonActionable ? (
              <p role="status" className="text-[var(--sniptale-color-text-secondary)]">
                {translate('content.designReview.checkElementNotNavigable')}
              </p>
            ) : null}
            <AccessibilityFacts occurrence={occurrence} />
          </div>
        ) : null}
      </div>
    </li>
  );
}
