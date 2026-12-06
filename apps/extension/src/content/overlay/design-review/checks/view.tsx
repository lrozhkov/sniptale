import { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { InspectorDisclosureView } from '../../../../ui/compact-inspector-controls/disclosure';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import type { ReviewCheckFinding } from '../../../selection/design-review/checks/scan';
import type { DesignReviewChecks } from '../session/checks';

type FindingGroupId = 'accessibility' | 'contrast' | 'layout';

const FINDING_GROUPS: ReadonlyArray<{
  id: FindingGroupId;
  labelKey: TranslationKey;
  kinds: readonly ReviewCheckFinding['kind'][];
}> = [
  {
    id: 'accessibility',
    labelKey: 'content.designReview.toolAccessibility',
    kinds: ['missing-alt', 'missing-name', 'missing-label', 'positive-tabindex'],
  },
  {
    id: 'contrast',
    labelKey: 'content.designReview.checkEvidenceContrast',
    kinds: ['contrast'],
  },
  {
    id: 'layout',
    labelKey: 'content.designReview.sectionFrame',
    kinds: ['small-target', 'text-clipping', 'horizontal-overflow'],
  },
];

const VISUAL_FINDING_KINDS = new Set<ReviewCheckFinding['kind']>([
  'contrast',
  'small-target',
  'text-clipping',
  'horizontal-overflow',
]);

export function reviewCheckReason(finding: ReviewCheckFinding): string {
  return translate(`content.designReview.check${finding.kind}`);
}

function evidence(finding: ReviewCheckFinding): string {
  const n = (value: number) => Math.round(value * 100) / 100;
  let label: string;
  let value: string;
  switch (finding.kind) {
    case 'missing-alt':
      label = translate('content.designReview.checkEvidenceAttribute');
      value = 'alt';
      break;
    case 'missing-name':
    case 'missing-label':
      label = translate('content.designReview.checkEvidenceTag');
      value = finding.evidence.tag;
      break;
    case 'positive-tabindex':
      label = translate('content.designReview.checkEvidenceTabindex');
      value = `tabindex=${finding.evidence.value}`;
      break;
    case 'contrast': {
      label = translate('content.designReview.checkEvidenceContrast');
      const ratio = `${n(finding.evidence.ratio)} / ${finding.evidence.required}`;
      const colors = `${finding.evidence.foreground} / ${finding.evidence.background}`;
      value = `${ratio} · ${colors}`;
      break;
    }
    case 'small-target':
      label = translate('content.designReview.checkEvidenceSize');
      value = `${n(finding.evidence.width)} × ${n(finding.evidence.height)}`;
      break;
    case 'text-clipping':
      label = translate('content.designReview.checkEvidenceClip');
      value = `${finding.evidence.clientWidth} / ${finding.evidence.scrollWidth}`;
      break;
    case 'horizontal-overflow':
      label = translate('content.designReview.checkEvidenceOverflow');
      value = `${n(finding.evidence.overflow)} / ${finding.evidence.available}`;
      break;
  }
  return `${label}: ${value}`;
}

function groupFindings(findings: readonly ReviewCheckFinding[]) {
  return FINDING_GROUPS.map((group) => ({
    ...group,
    items: findings.filter((finding) => group.kinds.includes(finding.kind)),
  })).filter((group) => group.items.length > 0);
}

export function DesignReviewChecksView(props: {
  checks: DesignReviewChecks;
  onFinding(finding: ReviewCheckFinding, action: 'show' | 'inspect' | 'comment'): void;
}) {
  const { checks } = props;
  const [limitsOpen, setLimitsOpen] = useState(false);
  const result = checks.result;
  const groupedFindings = result ? groupFindings(result.findings) : [];

  return (
    <div
      className="grid min-w-0 gap-2.5 pt-2.5 text-[12px] leading-[18px] font-normal"
      data-ui="content.design-review.checks"
    >
      <div className="grid gap-1.5">
        <ProductSelect
          controlSize="sm"
          aria-label={translate('content.designReview.checkScope')}
          value={checks.scope}
          options={[
            { value: 'selected', label: translate('content.designReview.checkSelected') },
            { value: 'page', label: translate('content.designReview.checkPage') },
          ]}
          onChange={(value) => {
            if (value === 'selected' || value === 'page') checks.setScope(value);
          }}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <ProductActionButton
            compact
            tone="secondary"
            disabled={!checks.canScan}
            onClick={checks.newScan}
          >
            {translate('content.designReview.checkNewScan')}
          </ProductActionButton>
          <ProductActionButton compact tone="secondary" disabled={!result} onClick={checks.recheck}>
            {translate('content.designReview.checkRecheck')}
          </ProductActionButton>
        </div>
        <p className="text-[12px] leading-[16px] text-[var(--sniptale-color-text-secondary)]">
          {translate('content.designReview.checkAdvisory')}
        </p>
      </div>

      {checks.unavailable || checks.rootUnavailable ? (
        <p
          role="alert"
          className={[
            'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/50 px-2.5 py-2',
            'text-[var(--sniptale-color-danger)]',
          ].join(' ')}
        >
          {translate('content.designReview.checkUnavailable')}
        </p>
      ) : null}
      {checks.viewportChanged ? (
        <p
          role="status"
          className={[
            'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/45 px-2.5 py-2',
            'text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          {translate('content.designReview.checkViewportChanged')}
        </p>
      ) : null}
      {checks.navigationFailed ? (
        <p
          role="alert"
          className={[
            'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/50 px-2.5 py-2',
            'text-[var(--sniptale-color-danger)]',
          ].join(' ')}
        >
          {translate('content.designReview.checkNavigationFailed')}
        </p>
      ) : null}

      {result ? (
        <>
          <div
            className={[
              'flex min-w-0 items-center justify-between gap-2 rounded-[6px] border',
              'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]/35',
              'px-2.5 py-2',
            ].join(' ')}
            data-ui="content.design-review.check-summary"
          >
            <div className="min-w-0 truncate text-[12px] leading-[17px]">
              <span className="text-[var(--sniptale-color-text-primary)]">{result.rootLabel}</span>
              <span className="text-[var(--sniptale-color-text-secondary)]">
                {' · '}
                {translate(
                  result.scope === 'page'
                    ? 'content.designReview.checkPage'
                    : 'content.designReview.checkSelected'
                )}
              </span>
            </div>
            <span
              className={[
                'shrink-0 rounded-[4px] bg-[var(--sniptale-color-surface-hover)] px-1.5 py-0.5',
                'text-[12px] leading-[16px] tabular-nums text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
              title={translate('content.designReview.checkFindingCount')}
            >
              {result.findings.length} / {result.totalFindings}
            </span>
          </div>

          {result.truncated ? (
            <p
              role="status"
              className="text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]"
            >
              {translate('content.designReview.checkTruncated')}
            </p>
          ) : null}

          {!result.findings.length ? (
            <p
              role="status"
              data-ui="content.design-review.check-empty"
              className={[
                'rounded-[6px] border border-[var(--sniptale-color-border-soft)] px-2.5 py-3',
                'text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              {translate('content.designReview.checkEmpty')}
            </p>
          ) : (
            <div className="grid gap-3">
              {groupedFindings.map((group) => (
                <section
                  key={group.id}
                  data-ui={`content.design-review.check-group.${group.id}`}
                  className="grid min-w-0 gap-1.5"
                >
                  <div
                    className={[
                      'flex items-center justify-between gap-2 border-b',
                      'border-[var(--sniptale-color-border-soft)] pb-1',
                    ].join(' ')}
                  >
                    <span
                      className={[
                        'text-[12px] leading-[16px] font-medium',
                        'text-[var(--sniptale-color-text-secondary)]',
                      ].join(' ')}
                    >
                      {translate(group.labelKey)}
                    </span>
                    <span
                      data-ui={`content.design-review.check-group-count.${group.id}`}
                      className="text-[12px] leading-[16px] tabular-nums text-[var(--sniptale-color-text-secondary)]"
                    >
                      {group.items.length}
                    </span>
                  </div>
                  <ol className="grid gap-2">
                    {group.items.map((finding) => (
                      <li
                        key={finding.id}
                        className={[
                          'grid min-w-0 gap-1.5 rounded-[6px] border',
                          'border-[var(--sniptale-color-border-soft)] px-2.5 py-2',
                        ].join(' ')}
                        data-ui="content.design-review.check-finding"
                      >
                        <p className="text-[12px] leading-[17px] font-medium text-[var(--sniptale-color-text-primary)]">
                          {reviewCheckReason(finding)}
                        </p>
                        <p
                          className={[
                            'break-words text-[12px] leading-[16px]',
                            'text-[var(--sniptale-color-text-secondary)] select-text',
                          ].join(' ')}
                        >
                          {finding.label} · {evidence(finding)}
                        </p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          <ProductActionButton
                            compact
                            tone="secondary"
                            onClick={() => props.onFinding(finding, 'show')}
                          >
                            {translate('content.designReview.checkShow')}
                          </ProductActionButton>
                          {VISUAL_FINDING_KINDS.has(finding.kind) ? (
                            <ProductActionButton
                              compact
                              tone="secondary"
                              onClick={() => props.onFinding(finding, 'inspect')}
                            >
                              {translate('content.designReview.checkProperties')}
                            </ProductActionButton>
                          ) : null}
                          <ProductActionButton
                            compact
                            tone="secondary"
                            onClick={() => props.onFinding(finding, 'comment')}
                          >
                            {translate('content.designReview.checkComment')}
                          </ProductActionButton>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}

          <div className="border-t border-[var(--sniptale-color-border-soft)] pt-1">
            <InspectorDisclosureView
              dataUi="content.design-review.check-limits"
              variant="information"
              label={translate('content.designReview.checkLimits')}
              open={limitsOpen}
              onOpenChange={setLimitsOpen}
              bodyClassName={[
                'grid gap-2 pb-2 pt-2 text-[12px] leading-[17px]',
                'text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 tabular-nums">
                <dt>{translate('content.designReview.checkViewport')}</dt>
                <dd className="text-[var(--sniptale-color-text-primary)]">
                  {result.viewport.width} × {result.viewport.height}
                  {result.viewport.frame ? ' · iframe' : ''}
                </dd>
                <dt>{translate('content.designReview.checkCurrentViewport')}</dt>
                <dd className="text-[var(--sniptale-color-text-primary)]">
                  {checks.currentViewport?.width ?? '—'} × {checks.currentViewport?.height ?? '—'}
                </dd>
                <dt>{translate('content.designReview.checkVisited')}</dt>
                <dd className="text-[var(--sniptale-color-text-primary)]">
                  {result.visited} / {result.inspected}
                </dd>
              </dl>
              <p>
                {translate('content.designReview.checkSkipped')}: {result.skipped.hidden} /{' '}
                {result.skipped.owned} / {result.skipped.boundaries}
              </p>
              <p>
                {translate('content.designReview.checkUnknown')}: {result.skipped.unknownNames} /{' '}
                {result.skipped.unknownContrast}
              </p>
              <p>{translate('content.designReview.checkPaintLimit')}</p>
            </InspectorDisclosureView>
          </div>
        </>
      ) : null}
    </div>
  );
}
