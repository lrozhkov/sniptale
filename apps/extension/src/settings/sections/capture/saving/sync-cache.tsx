import { useSyncCacheFeedback, SyncCacheFeedback } from '../../../../ui/sync-cache-feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { SyncCacheStatus } from '../../../../contracts/sync-cache';
import { createSyncProductClient } from '../../../../platform/runtime-messaging/sync-product-client';
import { translate, useAppLocale } from '../../../../platform/i18n';
import { formatBytes } from '../../../../platform/i18n/format-bytes';
import { NumericValueField } from '../../../../ui/compact-inspector-controls/numeric';
import {
  SettingsControlRow,
  SettingsGroup,
  settingsCompactWorkbenchClassName,
} from '../../../section-surface';

const MIB = 1024 * 1024;
const MAX_BUDGET_MIB = Math.floor(Number.MAX_SAFE_INTEGER / MIB);

/** Originals cache controls use runtime results as their only availability authority. */
export function SyncCacheSection() {
  useAppLocale();
  const [client] = useState(createSyncProductClient);
  const [webDavEnabled, setWebDavEnabled] = useState<boolean | null>(null);
  const webDavEnabledRef = useRef<boolean | null>(null);
  const [status, setStatus] = useState<SyncCacheStatus | null>(null);
  const [budgetMiB, setBudgetMiB] = useState<number | null>(null);
  const budgetMiBRef = useRef<number | null>(null);
  const updateBudgetMiB = useCallback((next: number | null) => {
    budgetMiBRef.current = next;
    setBudgetMiB(next);
  }, []);
  const active = useRef(false);
  const {
    failed,
    setFailed,
    cancelRefused,
    setCancelRefused,
    releasedBytes,
    setReleasedBytes,
    deferred,
    setDeferred,
    running,
    setRunning,
    cancelling,
    cancel: cancelObservation,
  } = useSyncCacheFeedback(active, (id) => client.cancel(id));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const request = useRef<string | null>(null);
  const waiter = useRef<AbortController | null>(null);

  const read = useCallback(async () => {
    const syncStatus = await client.readStatus();
    if (!active.current) return;
    const enabled = syncStatus.kind === 'status' && syncStatus.status.connection !== null;
    webDavEnabledRef.current = enabled;
    setWebDavEnabled(enabled);
    if (!enabled) {
      setStatus(null);
      updateBudgetMiB(null);
      return;
    }
    const result = await client.readCacheStatus();
    if (result.kind !== 'cache-status') throw new Error('Cache status unavailable.');
    if (!active.current) return;
    setStatus(result.status);
    updateBudgetMiB(result.status.budgetBytes / MIB);
  }, [client, updateBudgetMiB]);
  const refresh = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await read();
    } catch {
      if (active.current) {
        if (webDavEnabledRef.current === true) setFailed(true);
        else {
          webDavEnabledRef.current = false;
          setWebDavEnabled(false);
        }
      }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }, [read, setFailed]);
  useEffect(() => {
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      waiter.current?.abort();
    };
  }, [refresh]);

  const observe = async (requestId: string) => {
    waiter.current?.abort();
    const observation = new AbortController();
    waiter.current = observation;
    setFailed(false);
    try {
      const result = await client.waitForOperation(requestId, observation.signal);
      if (!active.current || observation.signal.aborted || request.current !== requestId) return;
      request.current = null;
      setRunning(false);
      if (result.job?.state !== 'ready' || result.completion?.kind !== 'cache-trim')
        throw new Error('Cache trim did not complete.');
      setReleasedBytes(result.completion.result.releasedBytes);
      setDeferred(
        Boolean(
          result.completion.result.unavailable +
          result.completion.result.busy +
          result.completion.result.protected
        )
      );
      await read();
    } catch {
      if (active.current && !observation.signal.aborted) setFailed(true);
    } finally {
      if (active.current && !observation.signal.aborted && request.current === null) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const save = async () => {
    const current = budgetMiBRef.current;
    const bytes = current === null ? Number.NaN : current * MIB;
    if (pending.current || !status || current === null || !Number.isSafeInteger(bytes) || bytes < 0)
      return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const result = await client.setCacheBudget(bytes, status.budgetRevision);
      if (result.kind !== 'cache-budget') throw new Error('Cache budget refused.');
      await read();
    } catch {
      if (active.current) setFailed(true);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  };
  const trim = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    setCancelRefused(false);
    setReleasedBytes(null);
    setDeferred(false);
    try {
      const result = await client.trimCache();
      if (result.kind !== 'accepted') throw new Error('Cache trim refused.');
      if (!active.current) return;
      request.current = result.requestId;
      setRunning(true);
      await observe(result.requestId);
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (request.current === null && !cancelling.current) {
        pending.current = false;
        if (active.current) setBusy(false);
      }
    }
  };
  const cancel = async () => {
    const requestId = request.current;
    if (!requestId) return;
    await cancelObservation({
      requestId: requestId,
      isCurrent: () => request.current === requestId,
      async settle() {
        request.current = null;
        waiter.current?.abort();
        try {
          await read();
        } finally {
          pending.current = false;
          if (active.current) setBusy(false);
        }
      },
    });
  };
  if (webDavEnabled !== true) return null;
  const bytes = budgetMiB === null ? Number.NaN : budgetMiB * MIB;
  const budgetValid = budgetMiB !== null && Number.isSafeInteger(bytes) && bytes >= 0;
  return (
    <section
      aria-label={translate('shared.syncCache.title')}
      aria-busy={busy}
      className={settingsCompactWorkbenchClassName}
    >
      <SettingsGroup
        title={translate('shared.syncCache.title')}
        description={translate('shared.syncCache.hint')}
      >
        {status ? (
          <>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 px-2 sm:grid-cols-3">
              {(['resident', 'missing', 'pinnedBytes'] as const).map((key) => (
                <div key={key} className="min-h-7">
                  <dt className="text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
                    {translate(`shared.syncCache.${key}`)}
                  </dt>
                  <dd
                    className={[
                      'mt-0.5 text-[14px] leading-5 font-medium tabular-nums',
                      'text-[var(--sniptale-color-text-primary)]',
                    ].join(' ')}
                  >
                    {formatBytes(
                      key === 'resident'
                        ? status.residentBytes
                        : key === 'missing'
                          ? status.missingBytes
                          : status.pinnedBytes
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {status.overBudgetBytes > 0 ? (
              <p
                role="status"
                className={[
                  'max-w-[560px] rounded-[4px] border px-2.5 py-1.5 text-xs leading-4',
                  'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_30%,transparent)]',
                  'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_8%,transparent)]',
                  'text-[var(--sniptale-color-warning)]',
                ].join(' ')}
              >
                {translate('shared.syncCache.overBudget').replace(
                  '{bytes}',
                  formatBytes(status.overBudgetBytes)
                )}
              </p>
            ) : null}
            <SettingsControlRow label={translate('shared.syncCache.budgetLabel')}>
              <NumericValueField
                className="w-full! max-w-[220px]"
                enterBehavior="blur"
                label={translate('shared.syncCache.budgetLabel')}
                value={budgetMiB}
                min={0}
                max={MAX_BUDGET_MIB}
                step={1}
                unit=""
                disabled={busy}
                onPreviewValue={updateBudgetMiB}
                onCommitValue={updateBudgetMiB}
              />
            </SettingsControlRow>
            <div className="flex flex-wrap items-center gap-2 px-2 pt-1">
              <ProductActionButton
                compact
                tone="primary"
                disabled={busy || !budgetValid}
                onClick={() => void save()}
              >
                {translate('shared.syncCache.saveBudget')}
              </ProductActionButton>
              <ProductActionButton
                compact
                tone="secondary"
                disabled={busy}
                onClick={() => void trim()}
              >
                {translate('shared.syncCache.trim')}
              </ProductActionButton>
              <ProductActionButton
                compact
                tone="secondary"
                disabled={busy}
                onClick={() => void refresh()}
              >
                {translate('shared.syncCache.refresh')}
              </ProductActionButton>
              {running ? (
                <ProductActionButton compact tone="secondary" onClick={() => void cancel()}>
                  {translate('shared.syncCache.cancel')}
                </ProductActionButton>
              ) : null}
              {failed ? (
                <ProductActionButton
                  compact
                  tone="secondary"
                  onClick={() => void (request.current ? observe(request.current) : refresh())}
                >
                  {translate('shared.syncCache.retry')}
                </ProductActionButton>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 px-2">
            <ProductActionButton
              compact
              tone="secondary"
              disabled={busy}
              onClick={() => void refresh()}
            >
              {translate('shared.syncCache.refresh')}
            </ProductActionButton>
            {failed ? (
              <ProductActionButton
                compact
                tone="secondary"
                onClick={() => void (request.current ? observe(request.current) : refresh())}
              >
                {translate('shared.syncCache.retry')}
              </ProductActionButton>
            ) : null}
          </div>
        )}
        {busy ? (
          <p role="status" className="px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('shared.syncCache.busy')}
          </p>
        ) : null}
        {failed ? (
          <p
            role="alert"
            className={[
              'max-w-[560px] rounded-[4px] border px-2.5 py-1.5 text-xs',
              'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_30%,transparent)]',
              'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_8%,transparent)]',
              'text-[var(--sniptale-color-danger)]',
            ].join(' ')}
          >
            {translate('shared.syncCache.failed')}
          </p>
        ) : null}
        <div className="px-2">
          <SyncCacheFeedback
            cancelRefused={cancelRefused}
            releasedBytes={releasedBytes}
            deferred={deferred}
          />
        </div>
      </SettingsGroup>
    </section>
  );
}
