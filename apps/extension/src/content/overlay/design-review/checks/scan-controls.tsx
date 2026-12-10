import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../../../platform/i18n';
import type { ReviewCheckResult } from '../../../selection/design-review/checks/scan';
import type { DesignReviewChecks } from '../session/checks';

export const PANEL_TEXT_CLASS =
  'text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]';
function scanScopeLabel(scope: ReviewCheckResult['scope']): string {
  return translate(
    scope === 'page' ? 'content.designReview.checkPage' : 'content.designReview.checkSelected'
  );
}
function sameScanTarget(checks: DesignReviewChecks) {
  return Boolean(
    checks.result &&
    !checks.rootUnavailable &&
    (checks.scope === 'selected' ? checks.candidateMatchesResult : checks.result.scope === 'page')
  );
}
export function ScanControls({ checks }: { checks: DesignReviewChecks }) {
  const [cancelled, setCancelled] = useState(false);
  useEffect(() => {
    if (checks.running) setCancelled(false);
  }, [checks.running]);
  const same = sameScanTarget(checks);
  const showCandidate = checks.scope === 'selected' && !checks.candidateMatchesResult;
  const candidateHint = useOverflowTitle<HTMLParagraphElement>(
    showCandidate ? (checks.candidateLabel ?? undefined) : undefined
  );
  const label = translate(
    same ? 'content.designReview.checkRecheck' : 'content.designReview.checkNewScan'
  );
  return (
    <div className="grid min-w-0 gap-1" data-ui="content.design-review.check-controls">
      <div
        data-ui="content.design-review.check-actions"
        className="flex min-w-0 items-center gap-1"
      >
        <ProductSelect
          menuClassName="sniptale-design-review-focus-layer"
          controlSize="sm"
          containerClassName="!max-w-none min-w-0 flex-1"
          aria-label={translate('content.designReview.checkScope')}
          value={checks.scope}
          disabled={checks.running}
          options={(['selected', 'page'] as const).map((scope) => ({
            value: scope,
            label: scanScopeLabel(scope),
          }))}
          onChange={(value) => {
            if (value === 'selected' || value === 'page') checks.setScope(value);
          }}
        />
        {checks.running ? (
          <ProductActionButton
            compact
            tone="secondary"
            className="sniptale-check-icon-button"
            data-ui="content.design-review.check-cancel"
            aria-label={translate('content.designReview.checkCancelScan')}
            title={translate('content.designReview.checkCancelScan')}
            onClick={() => {
              checks.cancel();
              setCancelled(true);
            }}
          >
            <Square size={13} aria-hidden="true" />
          </ProductActionButton>
        ) : (
          <ProductActionButton
            compact
            tone="primary"
            data-ui={
              same ? 'content.design-review.check-recheck' : 'content.design-review.check-run'
            }
            data-check-primary="true"
            className="!h-7 !min-h-7 shrink-0 !rounded-[5px] !px-2.5"
            disabled={!checks.canScan}
            aria-label={label}
            title={label}
            onClick={() => {
              setCancelled(false);
              if (same) checks.recheck();
              else void checks.newScan();
            }}
          >
            {same ? <RefreshCw size={13} aria-hidden="true" /> : null}
            {same ? translate('common.actions.retry') : label}
          </ProductActionButton>
        )}
      </div>
      {showCandidate ? (
        <p
          className="truncate text-[11px] leading-[15px] text-[var(--sniptale-color-text-secondary)]"
          ref={candidateHint.ref}
          title={candidateHint.title}
        >
          {checks.candidateLabel || translate('content.designReview.checkNoSelection')}
        </p>
      ) : null}
      {cancelled && !checks.running ? (
        <p
          role="status"
          data-ui="content.design-review.check-cancelled"
          className={PANEL_TEXT_CLASS}
        >
          {translate(
            checks.result
              ? 'content.designReview.checkCancelledRetained'
              : 'content.designReview.checkCancelled'
          )}
        </p>
      ) : null}
      {checks.running ? (
        <p role="status" data-ui="content.design-review.check-running" className={PANEL_TEXT_CLASS}>
          {translate('content.designReview.checkRunning')}
          {checks.pendingScan ? ` · ${scanScopeLabel(checks.pendingScan.scope)}` : ''}
        </p>
      ) : null}
    </div>
  );
}
export function ScanWarnings({ checks }: { checks: DesignReviewChecks }) {
  const messages = [
    checks.unavailable || checks.rootUnavailable
      ? {
          role: 'alert' as const,
          text: translate(
            checks.result
              ? 'content.designReview.checkUnavailable'
              : 'content.designReview.checkInitialUnavailable'
          ),
        }
      : null,
    checks.viewportChanged
      ? { role: 'status' as const, text: translate('content.designReview.checkViewportChanged') }
      : null,
    checks.contentChanged
      ? { role: 'status' as const, text: translate('content.designReview.checkContentChanged') }
      : null,
    checks.navigationFailed
      ? { role: 'alert' as const, text: translate('content.designReview.checkNavigationFailed') }
      : null,
  ].filter((message) => message !== null);
  if (!messages.length) return null;
  return (
    <div className="grid gap-1 rounded border border-[var(--sniptale-color-border-soft)] px-2 py-1.5">
      {messages.map((message) => (
        <p
          key={message.text}
          role={message.role}
          className={[
            'flex items-start gap-1.5 text-[11px] leading-4',
            message.role === 'alert'
              ? 'text-[var(--sniptale-color-danger)]'
              : 'text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          <AlertCircle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{message.text}</span>
        </p>
      ))}
    </div>
  );
}
export function CheckResultSummary({
  result,
  checks,
}: {
  result: ReviewCheckResult;
  checks: DesignReviewChecks;
}) {
  const same = sameScanTarget(checks);
  const scopeLabel = scanScopeLabel(result.scope);
  const source = same ? result.rootLabel : `${result.rootLabel} · ${scopeLabel}`;
  const hint = useOverflowTitle<HTMLSpanElement>(source);
  return (
    <div className="grid min-w-0 gap-0.5" data-ui="content.design-review.check-summary">
      <div
        className={[
          'flex min-w-0 items-center gap-1.5 text-[11px] leading-4',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        <span className="shrink-0">{translate('content.designReview.checkResultLabel')}</span>
        <span
          className="min-w-0 flex-1 truncate text-[var(--sniptale-color-text-primary)]"
          ref={hint.ref}
          title={hint.title}
        >
          {source}
        </span>
        <span className="shrink-0 tabular-nums">
          {result.viewport.width} × {result.viewport.height}
          {result.viewport.frame ? ' · iframe' : ''}
        </span>
        {!same ? (
          <ProductActionButton
            compact
            tone="secondary"
            className="sniptale-check-icon-button"
            data-ui="content.design-review.check-recheck"
            disabled={checks.running || checks.rootUnavailable}
            aria-label={translate('content.designReview.checkRecheck')}
            title={translate('content.designReview.checkRecheck')}
            onClick={checks.recheck}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </ProductActionButton>
        ) : null}
      </div>
      {checks.running ? (
        <p className={PANEL_TEXT_CLASS}>{translate('content.designReview.checkPreviousResult')}</p>
      ) : null}
    </div>
  );
}
