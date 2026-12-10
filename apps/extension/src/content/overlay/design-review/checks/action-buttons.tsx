import { SlidersHorizontal, MessageSquarePlus } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../platform/i18n';
import { isSelectablePageElement } from '../../../selection/page-element-target';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';

export type ReviewFindingAction = 'show' | 'inspect' | 'comment';

/** Only explicit selection of an occurrence may automatically navigate to its exact target. */
export function showSelectedFinding(
  finding: ReviewCheckActionFinding | null,
  disabled: boolean,
  onFinding: (finding: ReviewCheckActionFinding, action: ReviewFindingAction) => void
) {
  if (
    disabled ||
    !finding ||
    !finding.target.isConnected ||
    (finding.kind === 'accessibility' && !finding.actionable) ||
    !isSelectablePageElement(finding.target)
  )
    return;
  onFinding(finding, 'show');
}

export function CheckFindingActions(props: {
  finding: ReviewCheckActionFinding | null;
  unavailable: boolean;
  inspect: boolean;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}) {
  const { finding, unavailable, inspect, onFinding } = props;
  const selectable = Boolean(finding && isSelectablePageElement(finding.target));
  const disabled = unavailable || !selectable;
  const actions = [
    ...(inspect
      ? [
          {
            name: 'inspect' as const,
            icon: SlidersHorizontal,
            label: translate('content.designReview.checkProperties'),
          },
        ]
      : []),
    {
      name: 'comment',
      icon: MessageSquarePlus,
      label: translate('content.designReview.checkComment'),
    },
  ] as const;
  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-ui="content.design-review.check-context-actions"
    >
      {actions.map(({ name, icon: Icon, label }) => (
        <ProductActionButton
          key={name}
          compact
          tone="secondary"
          className="sniptale-check-icon-button"
          aria-label={label}
          title={label}
          disabled={disabled}
          data-ui={`content.design-review.check-action.${name}`}
          onClick={() => {
            if (!disabled && finding && isSelectablePageElement(finding.target))
              onFinding(finding, name);
          }}
        >
          <Icon size={13} aria-hidden="true" />
        </ProductActionButton>
      ))}
    </div>
  );
}
