import { useEffect, useMemo, useState } from 'react';
import { translate } from '../../../../platform/i18n';
import type {
  ReviewCheckActionFinding,
  ReviewCheckKind,
  ReviewCheckResult,
} from '../../../selection/design-review/checks/scan';
import { CheckFindingRow, type ReviewFindingAction } from './finding-detail';
import { showSelectedFinding } from './action-buttons';
import { groupCheckFindings } from './presentation';
import { CheckRuleScreen, useCheckScreenScroll } from './screen';

/** Overview and detail are distinct screens. Keep the selected exact target across rechecks. */
export function CheckRuleResults(props: {
  result: ReviewCheckResult;
  disabled?: boolean;
  active: boolean;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}) {
  const groups = useMemo(() => groupCheckFindings(props.result), [props.result]);
  const [openRule, setOpenRule] = useState<ReviewCheckKind | null>(null);
  const [selection, setSelection] = useState<{ kind: ReviewCheckKind; target: Element } | null>(
    null
  );
  const activeRule = groups.find((group) => group.kind === openRule);

  const explicit = activeRule?.findings.find(
    (finding) => selection?.kind === finding.kind && selection.target === finding.target
  );
  const selected = explicit;
  useEffect(() => {
    if (openRule && !activeRule) {
      setOpenRule(null);
      setSelection(null);
    } else if (selection && !selected) setSelection(null);
  }, [openRule, activeRule, selection, selected]);
  const ref = useCheckScreenScroll(
    activeRule && selected ? `${activeRule.kind}/${selected.id}` : (activeRule?.kind ?? null),
    props.active
  );
  return (
    <div
      ref={ref}
      className="grid min-w-0 gap-2"
      data-ui="content.design-review.check-rule-results"
      data-screen={activeRule ? 'detail' : 'overview'}
    >
      {(['direct', 'context'] as const).map((attention) => {
        const attentionGroups = groups.filter((group) => group.attention === attention);
        if (!attentionGroups.length || (activeRule && activeRule.attention !== attention))
          return null;
        return (
          <section key={attention} className="grid min-w-0 gap-1" data-attention={attention}>
            {!activeRule && groups.some((group) => group.attention !== attention) ? (
              <h3 className="text-[11px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                {translate(
                  attention === 'direct'
                    ? 'content.designReview.checkAttentionDirect'
                    : 'content.designReview.checkAttentionContext'
                )}
              </h3>
            ) : null}
            <div className="sniptale-check-rule-list">
              {(activeRule ? [activeRule] : attentionGroups).map((group) => (
                <CheckRuleScreen
                  key={group.kind}
                  dataUi={`content.design-review.check-rule.${group.kind}`}
                  label={translate(group.label)}
                  count={String(group.count)}
                  open={activeRule?.kind === group.kind}
                  onOpenChange={(open) => {
                    setOpenRule(open ? group.kind : null);
                    const first =
                      open && group.findings.length === 1 ? group.findings[0] : undefined;
                    setSelection(first ? { kind: first.kind, target: first.target } : null);
                    if (first) showSelectedFinding(first, props.disabled === true, props.onFinding);
                  }}
                >
                  {group.findings.length ? (
                    <ol className="sniptale-check-occurrence-list">
                      {group.findings.map((finding) => {
                        if (selected && selected !== finding) return null;
                        return (
                          <CheckFindingRow
                            key={finding.id}
                            finding={finding}
                            rule={group}
                            selected={selected === finding}
                            active={activeRule?.kind === group.kind}
                            hasBack={group.findings.length > 1}
                            disabled={props.disabled === true}
                            onSelect={() => {
                              setSelection(
                                selected === finding
                                  ? null
                                  : { kind: finding.kind, target: finding.target }
                              );
                              if (selected !== finding)
                                showSelectedFinding(
                                  finding,
                                  props.disabled === true,
                                  props.onFinding
                                );
                            }}
                            onFinding={props.onFinding}
                          />
                        );
                      })}
                    </ol>
                  ) : null}
                  {group.count > group.findings.length ? (
                    <p className="text-[11px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                      {translate('content.designReview.checkRuleUnshown').replace(
                        '{count}',
                        String(group.count - group.findings.length)
                      )}
                    </p>
                  ) : null}
                </CheckRuleScreen>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
