import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../../../platform/i18n';
import { isSelectablePageElement } from '../../../selection/page-element-target';
import type {
  ReviewCheckActionFinding,
  ReviewCheckFinding,
} from '../../../selection/design-review/checks/scan';
import { checkFindingFacts, reviewCheckReason, type CheckRuleGroup } from './presentation';
import { CheckFindingActions, type ReviewFindingAction } from './action-buttons';
export type { ReviewFindingAction } from './action-buttons';

export function CheckFindingRow(props: {
  finding: ReviewCheckFinding;
  rule: CheckRuleGroup;
  selected: boolean;
  active: boolean;
  hasBack: boolean;
  disabled?: boolean;
  onSelect(): void;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}) {
  const { finding, rule, selected } = props;
  const unavailable = !finding.target.isConnected;
  const nonActionable = !unavailable && !isSelectablePageElement(finding.target);
  const summary = checkFindingFacts(finding)[0]?.[1] ?? '';
  const labelHint = useOverflowTitle<HTMLSpanElement>(props.active ? finding.label : undefined);
  return (
    <li
      className="min-w-0"
      data-ui="content.design-review.check-finding"
      data-kind={finding.kind}
      data-finding-id={finding.id}
      data-selected={selected ? 'true' : undefined}
    >
      <div data-ui={selected ? 'content.design-review.check-finding-detail' : undefined}>
        <div
          className={
            selected ? 'sniptale-check-occurrence-toolbar' : 'sniptale-check-occurrence-row'
          }
        >
          {selected && !props.hasBack ? (
            <span
              className="min-w-0 flex-1 truncate px-1.5 py-1.5 text-[12px] leading-4"
              ref={labelHint.ref}
              title={labelHint.title}
            >
              {finding.label}
            </span>
          ) : (
            <button
              type="button"
              data-ui="content.design-review.check-finding-select"
              aria-expanded={selected}
              aria-label={
                selected && props.hasBack
                  ? translate('content.designReview.checkBackOccurrences')
                  : undefined
              }
              title={
                selected && props.hasBack
                  ? translate('content.designReview.checkBackOccurrences')
                  : undefined
              }
              onClick={props.onSelect}
              className={[
                'flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1.5',
                'text-left text-[12px] leading-4 hover:bg-[var(--sniptale-color-surface-hover)]',
              ].join(' ')}
            >
              {selected && props.hasBack ? <ArrowLeft size={14} aria-hidden="true" /> : null}
              <span
                className="block min-w-0 flex-1 truncate"
                ref={labelHint.ref}
                title={labelHint.title}
              >
                {finding.label}
              </span>
              {!selected ? (
                <>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--sniptale-color-text-secondary)]">
                    {unavailable
                      ? translate('content.designReview.checkTargetUnavailable')
                      : nonActionable
                        ? translate('content.designReview.checkTargetNotSelectable')
                        : summary}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </>
              ) : null}
            </button>
          )}
          {selected ? (
            <CheckFindingActions
              finding={finding}
              unavailable={unavailable || props.disabled === true}
              inspect={rule.inspect}
              onFinding={props.onFinding}
            />
          ) : null}
        </div>
        {selected ? (
          <div className="grid min-w-0 gap-2 px-1 py-2 text-[12px] leading-[17px]">
            <p className="text-[var(--sniptale-color-text-primary)]">
              {reviewCheckReason(finding)}
            </p>
            <div className="sniptale-check-facts-card">
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 tabular-nums">
                {checkFindingFacts(finding).map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-[var(--sniptale-color-text-secondary)]">
                      {translate(label)}
                    </dt>
                    <dd
                      className={[
                        'min-w-0 max-w-[9rem] break-words text-right font-medium',
                        'text-[var(--sniptale-color-text-primary)]',
                      ].join(' ')}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div
              className={[
                'grid gap-0.5 rounded-r-[5px] border-l-2 border-[var(--sniptale-color-border-strong)]',
                'bg-[var(--sniptale-color-surface-input)]/40 px-2.5 py-1.5',
              ].join(' ')}
            >
              <p className="text-[11px] font-medium text-[var(--sniptale-color-text-dim)]">
                {translate('content.designReview.checkRecommendation')}
              </p>
              <p className="text-[var(--sniptale-color-text-primary)]">
                {translate(rule.recommendation)}
              </p>
            </div>
            {unavailable ? (
              <p role="status" className="text-[var(--sniptale-color-text-secondary)]">
                {translate('content.designReview.checkTargetUnavailableHint')}
              </p>
            ) : nonActionable ? (
              <p role="status" className="text-[var(--sniptale-color-text-secondary)]">
                {translate('content.designReview.checkElementNotNavigable')}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
