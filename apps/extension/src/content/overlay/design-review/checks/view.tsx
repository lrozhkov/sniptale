import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Accessibility, LayoutTemplate } from 'lucide-react';
import { WorkspaceSectionTabs } from '../../../../ui/workspace-inspector-categories';
import { translate } from '../../../../platform/i18n';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';
import type { DesignReviewChecks } from '../session/checks';
import type { ReviewFindingAction } from './action-buttons';
import { AccessibilityPanel, LocalResults, CheckLimits } from './result-panels';
import { ScanControls, ScanWarnings, CheckResultSummary, PANEL_TEXT_CLASS } from './scan-controls';

export { reviewCheckReason } from './presentation';
type CheckTab = 'accessibility' | 'layout';

export function DesignReviewChecksView(props: {
  checks: DesignReviewChecks;
  active?: boolean;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}) {
  const { checks } = props;
  const active = props.active !== false;
  const result = checks.result;
  const id = useId();
  const [tab, setTab] = useState<CheckTab>('accessibility');
  const surfaceRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    const surface = surfaceRef.current;
    if (!header || !surface || !active) return;
    const measure = () =>
      surface.style.setProperty('--sniptale-check-header-height', `${header.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [active]);
  const disabled = !active || checks.running || checks.rootUnavailable;
  const items = [
    {
      id: 'accessibility',
      label: translate('content.designReview.checkTabAccessibility'),
      icon: Accessibility,
    },
    { id: 'layout', label: translate('content.designReview.checkTabLayout'), icon: LayoutTemplate },
  ] as const;
  return (
    <div
      ref={surfaceRef}
      className="grid min-w-0 gap-2 text-[12px] leading-[18px] font-normal"
      data-ui="content.design-review.checks"
    >
      <div
        ref={headerRef}
        data-ui="content.design-review.check-header"
        className="sniptale-check-header grid min-w-0 gap-1.5"
      >
        <ScanControls checks={checks} />
        {result ? <CheckResultSummary result={result} checks={checks} /> : null}
        <WorkspaceSectionTabs
          dataUi="content.design-review.check-tabs"
          id={id}
          value={tab}
          items={items}
          onChange={(value) => {
            if (value === 'accessibility' || value === 'layout') {
              setTab(value);
              const panel = surfaceRef.current?.closest<HTMLElement>(
                '[data-ui="content.design-review.tool-panel-body"]'
              );
              if (panel) panel.scrollTop = 0;
            }
          }}
          label={translate('content.designReview.checkTitle')}
          variant="segmented"
        />
      </div>
      <ScanWarnings checks={checks} />
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${id}-${item.id}`}
          aria-labelledby={`${id}-${item.id}-tab`}
          hidden={tab !== item.id}
          data-ui={`content.design-review.check-panel.${item.id}`}
        >
          {tab !== item.id ? null : result ? (
            item.id === 'accessibility' ? (
              <AccessibilityPanel
                result={result}
                active={active}
                disabled={disabled}
                onFinding={props.onFinding}
              />
            ) : (
              <LocalResults
                result={result}
                active={active}
                disabled={disabled}
                onFinding={props.onFinding}
                mode="layout"
              />
            )
          ) : (
            <p className={PANEL_TEXT_CLASS}>{translate('content.designReview.checkBeforeRun')}</p>
          )}
        </div>
      ))}
      <div className="border-t border-[var(--sniptale-color-border-soft)] pt-1">
        <CheckLimits result={result} checks={checks} />
      </div>
    </div>
  );
}
