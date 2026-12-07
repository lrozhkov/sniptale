import { CheckSupplement } from './supplement';
import { translate } from '../../../../platform/i18n';
import type {
  ReviewCheckActionFinding,
  ReviewCheckResult,
} from '../../../selection/design-review/checks/scan';
import type { AccessibilityCheckResult } from '../../../selection/design-review/checks/accessibility';
import type { DesignReviewChecks } from '../session/checks';
import { CheckRuleResults } from './rule-results';
import { AccessibilityResults } from './accessibility-results';
import type { ReviewFindingAction } from './action-buttons';
import { localCheckResult } from './presentation';
import { PANEL_TEXT_CLASS } from './scan-controls';

export function CheckLimits({
  result,
  checks,
}: {
  result: ReviewCheckResult | null;
  checks: DesignReviewChecks;
}) {
  const accessibility = result?.accessibility;
  return (
    <CheckSupplement
      dataUi="content.design-review.check-limits"
      label={translate('content.designReview.checkLimits')}
    >
      {result ? (
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 tabular-nums">
          <dt className="text-[var(--sniptale-color-text-dim)]">
            {translate('content.designReview.checkViewport')}
          </dt>
          <dd className="text-right text-[var(--sniptale-color-text-primary)]">
            {result.viewport.width} × {result.viewport.height}
            {result.viewport.frame ? ' · iframe' : ''}
          </dd>
          <dt className="text-[var(--sniptale-color-text-dim)]">
            {translate('content.designReview.checkCurrentViewport')}
          </dt>
          <dd className="text-right text-[var(--sniptale-color-text-primary)]">
            {checks.currentViewport?.width ?? '—'} × {checks.currentViewport?.height ?? '—'}
          </dd>
          <dt className="text-[var(--sniptale-color-text-dim)]">
            {translate('content.designReview.checkVisited')}
          </dt>
          <dd className="text-right text-[var(--sniptale-color-text-primary)]">
            {result.visited} / {result.inspected}
          </dd>
          <dt className="text-[var(--sniptale-color-text-dim)]">
            {translate('content.designReview.checkSkipped')}
          </dt>
          <dd className="text-right text-[var(--sniptale-color-text-primary)]">
            {result.skipped.hidden} / {result.skipped.owned} / {result.skipped.boundaries}
          </dd>
          {result.skipped.unknownNames > 0 || result.skipped.unknownContrast > 0 ? (
            <>
              <dt className="text-[var(--sniptale-color-text-dim)]">
                {translate('content.designReview.checkUnknown')}
              </dt>
              <dd className="text-right text-[var(--sniptale-color-text-primary)]">
                {result.skipped.unknownNames} / {result.skipped.unknownContrast}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}
      {accessibility ? <AccessibilityLimits result={accessibility} /> : null}
      <div className="grid gap-1 border-t border-[var(--sniptale-color-border-subtle)] pt-1.5">
        <p>{translate('content.designReview.checkShortAdvisory')}</p>
        <p>{translate('content.designReview.checkPaintLimit')}</p>
        <p>{translate('content.designReview.checkAdvisory')}</p>
        <p>{translate('content.designReview.checkIncompleteAdvisory')}</p>
        <p>{translate('content.designReview.checkManualAdvisory')}</p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>{translate('content.designReview.checkManualKeyboard')}</li>
          <li>{translate('content.designReview.checkManualSemantics')}</li>
          <li>{translate('content.designReview.checkManualVisual')}</li>
          <li>{translate('content.designReview.checkManualBoundaries')}</li>
        </ul>
      </div>
    </CheckSupplement>
  );
}

function AccessibilityLimits({ result }: { result: AccessibilityCheckResult }) {
  return (
    <div className="grid gap-1 border-t border-[var(--sniptale-color-border-subtle)] pt-1.5">
      <p>
        {translate('content.designReview.checkEngine').replace('{version}', result.engineVersion)}
      </p>
      <p>{translate('content.designReview.checkEngineCoverage')}</p>
      {result.frameBoundaries > 0 ? (
        <p>
          {translate('content.designReview.checkFrameBoundaries').replace(
            '{count}',
            String(result.frameBoundaries)
          )}
        </p>
      ) : null}
      {result.nonActionableCount > 0 ? (
        <p>
          {translate('content.designReview.checkNonActionable').replace(
            '{count}',
            String(result.nonActionableCount)
          )}
        </p>
      ) : null}
    </div>
  );
}

interface CheckPanelProps {
  result: ReviewCheckResult;
  disabled: boolean;
  active: boolean;
  onFinding(finding: ReviewCheckActionFinding, action: ReviewFindingAction): void;
}

export function LocalResults({
  result,
  disabled,
  active,
  onFinding,
  mode,
}: CheckPanelProps & { mode: 'accessibility' | 'layout' }) {
  const filtered = localCheckResult(result, mode);
  const unshown = Math.max(0, filtered.totalFindings - filtered.findings.length);
  const unchecked =
    result.skipped.boundaries + result.skipped.unknownNames + result.skipped.unknownContrast;
  return (
    <div className="grid min-w-0 gap-2" data-ui={`content.design-review.check-local-${mode}`}>
      {mode !== 'layout' || filtered.totalFindings > 0 ? (
        <div
          className={[
            'flex min-w-0 items-center justify-between gap-1 text-[11px]',
            'text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          <span className="min-w-0">
            {translate(
              mode === 'layout'
                ? 'content.designReview.checkLayoutShort'
                : 'content.designReview.checkLocalFallback'
            )}
          </span>
          <span className="shrink-0 tabular-nums font-medium text-[var(--sniptale-color-text-primary)]">
            {translate('content.designReview.checkFindingsTotal').replace(
              '{count}',
              String(filtered.totalFindings)
            )}
          </span>
        </div>
      ) : null}
      {result.truncated ? (
        <p role="status" className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkTruncated')}
        </p>
      ) : null}
      {unshown > 0 ? (
        <p className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkUnshownCount').replace('{count}', String(unshown))}
        </p>
      ) : null}
      {unchecked > 0 && mode === 'accessibility' ? (
        <p className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkUncheckedCount').replace(
            '{count}',
            String(unchecked)
          )}
        </p>
      ) : null}
      {filtered.totalFindings > 0 ? (
        <CheckRuleResults
          result={filtered}
          active={active}
          disabled={disabled}
          onFinding={onFinding}
        />
      ) : (
        <p role="status" data-ui="content.design-review.check-empty" className={PANEL_TEXT_CLASS}>
          {translate(
            mode === 'layout'
              ? 'content.designReview.checkLayoutEmpty'
              : 'content.designReview.checkEmpty'
          )}
        </p>
      )}
    </div>
  );
}

export function AccessibilityPanel(props: CheckPanelProps) {
  const result = props.result.accessibility;
  if (!result) return <LocalResults {...props} mode="accessibility" />;
  const statusMessage =
    result.reason === 'frame'
      ? 'content.designReview.checkEngineFrameUnavailable'
      : result.reason === 'document-limit'
        ? 'content.designReview.checkEngineLimit'
        : result.reason === 'engine-error'
          ? 'content.designReview.checkEngineFailed'
          : result.status === 'limited'
            ? 'content.designReview.checkEngineLimited'
            : null;
  const hasOfficialResults =
    result.status === 'complete' || (result.status === 'limited' && result.groups.length > 0);
  return (
    <div className="grid min-w-0 gap-2" data-ui="content.design-review.check-accessibility">
      {statusMessage ? (
        <p
          className={[
            'rounded-[5px] border border-[var(--sniptale-color-border-soft)] px-2 py-1.5',
            'text-[12px] leading-[17px]',
          ].join(' ')}
          role={result.status === 'failed' ? 'alert' : 'status'}
        >
          {translate(statusMessage)}
        </p>
      ) : null}
      {result.omittedOccurrences > 0 ? (
        <p className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkEngineOmitted').replace(
            '{count}',
            String(result.omittedOccurrences)
          )}
        </p>
      ) : null}
      {result.frameBoundaries > 0 ? (
        <p className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkFrameBoundaries').replace(
            '{count}',
            String(result.frameBoundaries)
          )}
        </p>
      ) : null}
      {hasOfficialResults ? (
        <AccessibilityResults
          result={result}
          disabled={props.disabled}
          active={props.active}
          onFinding={props.onFinding}
        />
      ) : (
        <LocalResults {...props} mode="accessibility" />
      )}
    </div>
  );
}
