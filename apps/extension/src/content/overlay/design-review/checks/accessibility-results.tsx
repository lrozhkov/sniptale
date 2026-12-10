import { useEffect, useMemo, useState } from 'react';
import { Filter } from 'lucide-react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SearchField } from '../../../../ui/compact-inspector-controls/row-controls';
import { CheckSupplement } from './supplement';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import type {
  AccessibilityCheckResult,
  AccessibilityGroup,
  AccessibilityOccurrence,
} from '../../../selection/design-review/checks/accessibility';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';
import { showSelectedFinding, type ReviewFindingAction } from './action-buttons';
import { OccurrenceRow } from './accessibility-occurrence';
import { CheckRuleScreen, useCheckScreenScroll } from './screen';

interface AccessibilityResultsProps {
  result: AccessibilityCheckResult;
  disabled: boolean;
  active: boolean;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}
const impactOrder = ['critical', 'serious', 'moderate', 'minor', null] as const;
function impactLabel(impact: AccessibilityGroup['impact']): string {
  switch (impact) {
    case 'critical':
      return translate('content.designReview.checkImpactCritical');
    case 'serious':
      return translate('content.designReview.checkImpactSerious');
    case 'moderate':
      return translate('content.designReview.checkImpactModerate');
    case 'minor':
      return translate('content.designReview.checkImpactMinor');
    case null:
      return translate('content.designReview.checkImpactUnknown');
  }
}
const shortLabels: Record<string, TranslationKey> = {
  'button-name': 'content.designReview.checkRuleButtonName',
  'link-name': 'content.designReview.checkRuleLinkName',
  'image-alt': 'content.designReview.checkRuleImageAlt',
  'color-contrast': 'content.designReview.checkRuleContrast',
  'target-size': 'content.designReview.checkRuleTargetSize',
  label: 'content.designReview.checkRuleLabel',
  'document-title': 'content.designReview.checkRuleDocumentTitle',
  'html-has-lang': 'content.designReview.checkRuleLanguage',
  'html-lang-valid': 'content.designReview.checkRuleLanguage',
  'frame-title': 'content.designReview.checkRuleFrameTitle',
  'aria-valid-attr': 'content.designReview.checkRuleAria',
  'aria-valid-attr-value': 'content.designReview.checkRuleAria',
};
function shortLabel(group: AccessibilityGroup) {
  const key = shortLabels[group.ruleId];
  return key ? translate(key) : group.title;
}
const categoryLabels: Record<string, TranslationKey> = {
  'cat.aria': 'content.designReview.checkCategoryAria',
  'cat.color': 'content.designReview.checkCategoryColor',
  'cat.forms': 'content.designReview.checkCategoryForms',
  'cat.keyboard': 'content.designReview.checkCategoryKeyboard',
  'cat.language': 'content.designReview.checkCategoryLanguage',
  'cat.name-role-value': 'content.designReview.checkCategorySemantics',
  'cat.parsing': 'content.designReview.checkCategorySemantics',
  'cat.semantics': 'content.designReview.checkCategorySemantics',
  'cat.sensory-and-visual-cues': 'content.designReview.checkCategoryColor',
  'cat.structure': 'content.designReview.checkCategoryStructure',
  'cat.tables': 'content.designReview.checkCategoryTables',
  'cat.text-alternatives': 'content.designReview.checkCategoryAlternatives',
  'cat.time-and-media': 'content.designReview.checkCategoryMedia',
};
function categoryLabel(group: AccessibilityGroup): string {
  const key = group.category ? categoryLabels[group.category] : undefined;
  return key ? translate(key) : '';
}
function statusLabel(status: AccessibilityGroup['status']): string {
  return translate(
    status === 'violation'
      ? 'content.designReview.checkViolations'
      : 'content.designReview.checkNeedsReview'
  );
}
type ImpactFilter = 'all' | 'critical' | 'serious' | 'moderate' | 'minor' | 'unknown';
function matchesRule(group: AccessibilityGroup, query: string, impact: ImpactFilter) {
  if (impact !== 'all' && (group.impact ?? 'unknown') !== impact) return false;
  const text = [
    shortLabel(group),
    group.title,
    group.description,
    group.ruleId,
    group.criteria.join(' '),
    categoryLabel(group),
    group.category,
    impactLabel(group.impact),
    statusLabel(group.status),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/u)
    .every((term) => text.includes(term));
}
const groupKey = (group: AccessibilityGroup) => `${group.status}:${group.ruleId}`;

function RuleDescription({
  group,
  occurrence,
}: {
  group: AccessibilityGroup;
  occurrence: AccessibilityOccurrence | undefined;
}) {
  const category = categoryLabel(group);
  const metaParts = [
    category || null,
    group.criteria.length ? `WCAG ${group.criteria.join(', ')}` : null,
    group.ruleId,
  ].filter(Boolean);
  return (
    <CheckSupplement
      dataUi="content.design-review.check-rule-info"
      label={translate('content.designReview.checkRuleDetails')}
    >
      {group.description && group.description !== group.title ? (
        <p className="break-words">{group.description}</p>
      ) : null}
      <p className="sniptale-check-meta-line font-mono text-[10px]">{metaParts.join(' · ')}</p>
      {group.status === 'incomplete' ? (
        <p>{translate('content.designReview.checkIncompleteAdvisory')}</p>
      ) : null}
      {occurrence ? (
        <div
          data-ui="content.design-review.check-diagnostics"
          className="grid gap-1 border-t border-[var(--sniptale-color-border-subtle)] pt-1"
        >
          <h4 className="text-[11px] font-medium">
            {translate('content.designReview.checkDiagnostics')}
          </h4>
          <p className="whitespace-pre-wrap break-words">
            {occurrence.message || occurrence.title}
          </p>
        </div>
      ) : null}
    </CheckSupplement>
  );
}
function showOccurrence(
  occurrence: AccessibilityOccurrence,
  disabled: boolean,
  onFinding: AccessibilityResultsProps['onFinding']
) {
  showSelectedFinding(
    occurrence.target ? { ...occurrence, target: occurrence.target } : null,
    disabled,
    onFinding
  );
}

export function AccessibilityResults({
  result,
  disabled,
  active,
  onFinding,
}: AccessibilityResultsProps) {
  const groups = useMemo(
    () =>
      [...result.groups].sort(
        (a, b) =>
          impactOrder.indexOf(a.impact) - impactOrder.indexOf(b.impact) ||
          a.title.localeCompare(b.title, result.locale)
      ),
    [result.groups, result.locale]
  );
  const [query, setQuery] = useState('');
  const [impact, setImpact] = useState<ImpactFilter>('all');
  const [statusFilter, setStatusFilter] = useState<AccessibilityGroup['status'] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openRule, setOpenRule] = useState<string | null>(null);
  const [selected, setSelected] = useState<{
    key: string;
    target: Element | null;
    occurrence: AccessibilityOccurrence;
  } | null>(null);
  const activeGroup = groups.find((group) => groupKey(group) === openRule);
  const activeKey = activeGroup ? groupKey(activeGroup) : null;
  const selectedOccurrence =
    selected?.key === activeKey
      ? activeGroup?.occurrences.find((item) =>
          selected.target ? item.target === selected.target : item === selected.occurrence
        )
      : undefined;
  useEffect(() => {
    if (openRule && !activeGroup) {
      setOpenRule(null);
      setSelected(null);
    } else if (selected && !selectedOccurrence) setSelected(null);
  }, [openRule, activeGroup, selected, selectedOccurrence]);
  const ref = useCheckScreenScroll(
    activeKey && selectedOccurrence ? `${activeKey}/${selectedOccurrence.id}` : activeKey,
    active
  );
  const visibleGroups = groups.filter(
    (group) => (!statusFilter || statusFilter === group.status) && matchesRule(group, query, impact)
  );
  const filtered = Boolean(query.trim() || impact !== 'all' || statusFilter);
  return (
    <div
      ref={ref}
      className="grid min-w-0 gap-2"
      data-ui="content.design-review.check-accessibility-results"
      data-screen={activeKey ? 'detail' : 'overview'}
    >
      {!activeGroup ? (
        <>
          <div
            data-ui="content.design-review.check-status-overview"
            className="flex min-w-0 items-center gap-1"
          >
            {(['violation', 'incomplete'] as const).map((status) => {
              const count = status === 'violation' ? result.violationCount : result.incompleteCount;
              return (
                <button
                  type="button"
                  key={status}
                  className="sniptale-check-status-chip"
                  aria-pressed={statusFilter === status}
                  aria-label={`${statusLabel(status)}: ${count}`}
                  onClick={() =>
                    setStatusFilter((previous) => (previous === status ? null : status))
                  }
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full"
                      style={{
                        background:
                          status === 'violation'
                            ? 'var(--sniptale-color-danger)'
                            : 'var(--sniptale-color-warning)',
                      }}
                    />
                    <span className="min-w-0 truncate">
                      {translate(
                        status === 'violation'
                          ? 'content.designReview.checkViolationsShort'
                          : 'content.designReview.checkReviewShort'
                      )}
                    </span>
                  </span>
                  <span className="font-medium tabular-nums">{count}</span>
                </button>
              );
            })}
            {groups.length ? (
              <ProductActionButton
                compact
                tone="secondary"
                className="sniptale-check-icon-button"
                data-ui="content.design-review.check-filters"
                aria-label={translate('content.designReview.checkFilters')}
                title={translate('content.designReview.checkFilters')}
                aria-expanded={filtersOpen}
                data-filter-active={query.trim() || impact !== 'all' ? 'true' : undefined}
                onClick={() => setFiltersOpen((v) => !v)}
              >
                <Filter size={14} aria-hidden="true" />
              </ProductActionButton>
            ) : null}
          </div>
          {filtersOpen && groups.length ? (
            <div className="flex min-w-0 items-center gap-1">
              <SearchField
                dataUi="content.design-review.check-rule-search"
                className="min-w-0 flex-1"
                label={translate('content.designReview.checkRuleSearch')}
                placeholder={translate('content.designReview.checkRuleSearch')}
                value={query}
                onChange={setQuery}
                disableTextAssistance
              />
              <ProductSelect
                menuClassName="sniptale-design-review-focus-layer"
                controlSize="sm"
                aria-label={translate('content.designReview.checkImpactFilter')}
                containerClassName="!max-w-[8rem] min-w-[6.5rem]"
                value={impact}
                options={[
                  { value: 'all', label: translate('content.designReview.checkAllImpacts') },
                  ...impactOrder.map((value) => ({
                    value: value ?? 'unknown',
                    label: impactLabel(value),
                  })),
                ]}
                onChange={(value) => {
                  if (
                    value === 'all' ||
                    value === 'unknown' ||
                    impactOrder.some((entry) => entry === value)
                  )
                    setImpact(value as ImpactFilter);
                }}
              />
            </div>
          ) : null}
          {filtered ? (
            <p role="status" className="text-[11px] text-[var(--sniptale-color-text-secondary)]">
              {translate('content.designReview.checkRulesFiltered')
                .replace('{shown}', String(visibleGroups.length))
                .replace('{total}', String(groups.length))}
            </p>
          ) : null}
          {!visibleGroups.length ? (
            <p className="text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]">
              {translate(
                filtered
                  ? 'content.designReview.checkNoMatchingRules'
                  : 'content.designReview.checkNoIssuesOverview'
              )}
            </p>
          ) : null}
        </>
      ) : null}
      {(['violation', 'incomplete'] as const).map((status) => {
        const statusGroups = visibleGroups.filter((group) => group.status === status);
        if (
          (activeGroup && activeGroup.status !== status) ||
          (!statusGroups.length && !activeGroup)
        )
          return null;
        return (
          <section key={status} className="grid min-w-0 gap-1" data-status={status}>
            {!activeGroup &&
            statusGroups.length > 0 &&
            (status === 'incomplete' || groups.some((group) => group.status !== status)) &&
            !statusFilter ? (
              <h3 className="text-[11px] font-normal leading-4 text-[var(--sniptale-color-text-secondary)]">
                {statusLabel(status)}
              </h3>
            ) : null}
            <div className="sniptale-check-rule-list">
              {(activeGroup?.status === status ? [activeGroup] : statusGroups).map((group) => {
                const key = groupKey(group),
                  open = activeKey === key;
                return (
                  <CheckRuleScreen
                    key={key}
                    dataUi={`content.design-review.check-accessibility-rule.${group.ruleId}.${group.status}`}
                    label={shortLabel(group)}
                    detailLabel={group.title}
                    count={String(group.count)}
                    impact={
                      open && group.status === 'incomplete'
                        ? translate('content.designReview.checkReviewShort')
                        : impactLabel(group.impact)
                    }
                    tone={group.status === 'incomplete' ? 'unknown' : (group.impact ?? 'unknown')}
                    open={open}
                    onOpenChange={(next) => {
                      setOpenRule(next ? key : null);
                      const first =
                        next && group.occurrences.length === 1 ? group.occurrences[0] : undefined;
                      setSelected(first ? { key, target: first.target, occurrence: first } : null);
                      if (first) showOccurrence(first, disabled, onFinding);
                    }}
                  >
                    {group.occurrences.length ? (
                      <ol className="sniptale-check-occurrence-list">
                        {group.occurrences.map((occurrence) => {
                          const active = selectedOccurrence === occurrence;
                          if (selectedOccurrence && !active) return null;
                          return (
                            <OccurrenceRow
                              key={occurrence.id}
                              occurrence={occurrence}
                              active={active}
                              disabled={disabled}
                              hasBack={group.occurrences.length > 1}
                              onSelect={() => {
                                setSelected(
                                  active ? null : { key, target: occurrence.target, occurrence }
                                );
                                if (!active) showOccurrence(occurrence, disabled, onFinding);
                              }}
                              onFinding={onFinding}
                            />
                          );
                        })}
                      </ol>
                    ) : null}
                    {group.count > group.occurrences.length ? (
                      <p className="text-[11px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                        {translate('content.designReview.checkRuleUnshown').replace(
                          '{count}',
                          String(group.count - group.occurrences.length)
                        )}
                      </p>
                    ) : null}
                    <RuleDescription group={group} occurrence={selectedOccurrence} />
                  </CheckRuleScreen>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
