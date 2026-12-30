import type { SyncProductJobSnapshot } from '../../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import {
  createSyncProductClient,
  subscribeToSyncProductSettled,
} from '../../../../platform/runtime-messaging/sync-product-client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { createSyncQueueManagement } from '../../../../workflows/sync-transfer/queue-management';
import { formatDateTime, formatNumber, translate, useAppLocale } from '../../../../platform/i18n';
import type {
  SettingsQueueFilter,
  SettingsRoute,
} from '../../../../platform/navigation/extension-pages/settings-route/codec';
import { getSettingsRouteHref, navigateWithinSettings } from '../../../runtime/route-navigation';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { InspectorDisclosureView } from '../../../../ui/compact-inspector-controls/disclosure';
import {
  SettingsGroup,
  settingsEmptyStateClassName,
  settingsNeutralBadgeClassName,
  settingsSuccessBadgeClassName,
} from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';

function SettingsRouteLink(props: { route: SettingsRoute; children: ReactNode }) {
  return (
    <a
      href={getSettingsRouteHref(props.route)}
      className="text-[var(--sniptale-color-text-primary)] underline underline-offset-2 hover:opacity-80"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigateWithinSettings(props.route);
      }}
    >
      {props.children}
    </a>
  );
}

type QueueService = ReturnType<typeof createSyncQueueManagement>;
type QueueData = Awaited<ReturnType<QueueService['read']>>;

function useSyncQueueInteraction(filter: SettingsQueueFilter) {
  const [service] = useState(() => createSyncQueueManagement());
  const [productClient] = useState(() => createSyncProductClient());
  const [jobs, setJobs] = useState<SyncProductJobSnapshot[]>([]);
  const [jobsUnavailable, setJobsUnavailable] = useState(false);
  const [snapshot, setSnapshot] = useState<{ filter: SettingsQueueFilter; data: QueueData } | null>(
    null
  );
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState<'refused' | 'applied' | 'historyPending' | null>(null);
  const [reading, setReading] = useState(false);
  const [commandBusy, setCommandBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  const returnFocus = useRef<{ operationId: string | null } | null>(null);
  const pendingCommand = useRef(false);
  const mounted = useRef(true);
  const request = useRef(0);
  const currentFilter = useRef(filter);
  const pageCursor = useRef<unknown>(null);
  if (currentFilter.current !== filter) {
    currentFilter.current = filter;
    pageCursor.current = null;
    request.current++;
  }
  const read = useCallback(
    async (cursor: unknown = pageCursor.current) => {
      const selectedFilter = currentFilter.current;
      const generation = ++request.current;
      pageCursor.current = cursor;
      setReading(true);
      setPhase('loading');
      const [queue, runtime] = await Promise.allSettled([
        service.read(cursor, selectedFilter),
        productClient.readStatus(),
      ]);
      if (
        !mounted.current ||
        generation !== request.current ||
        selectedFilter !== currentFilter.current
      )
        return;
      if (queue.status === 'fulfilled') {
        setSnapshot({ filter: selectedFilter, data: queue.value });
        setPhase('ready');
      } else setPhase('error');
      if (runtime.status === 'fulfilled' && runtime.value.kind === 'status') {
        setJobs(runtime.value.status.products);
        setJobsUnavailable(false);
      } else {
        setJobsUnavailable(true);
      }
      setReading(false);
    },
    [service, productClient]
  );
  const refresh = useCallback(
    async (cursor: unknown = pageCursor.current) => {
      if (pendingCommand.current) return;
      setMessage(null);
      await read(cursor);
    },
    [read]
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    pageCursor.current = null;
    setMessage(null);
    if (!pendingCommand.current) void read(null);
  }, [filter, read]);
  useEffect(() => {
    const reload = () => {
      void refresh();
    };
    const unsubscribe = subscribeToSyncProductSettled(reload);
    const timer = window.setInterval(reload, 30_000);
    window.addEventListener('focus', reload);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener('focus', reload);
    };
  }, [refresh]);
  const busy = reading || commandBusy;
  const data = snapshot?.filter === filter ? snapshot.data : null;
  useEffect(() => {
    if (busy || !returnFocus.current) return;
    const id = returnFocus.current.operationId;
    const row =
      id === null
        ? null
        : [
            ...(section.current?.querySelectorAll<HTMLLIElement>('li[data-operation-id]') ?? []),
          ].find(
            (node) => node.dataset['operationId'] === id && !node.closest('details:not([open])')
          );
    const target =
      row?.querySelector('button') ??
      row ??
      section.current?.querySelector<HTMLButtonElement>(
        '[data-ui="sync-queue.filters"] [aria-pressed="true"]'
      ) ??
      section.current?.querySelector<HTMLButtonElement>('[data-ui="sync-queue.control"]') ??
      section.current?.querySelector('button');
    target?.focus();
    returnFocus.current = null;
  }, [busy, data]);
  const command = async (selection: unknown, operationId: string | null = null) => {
    if (pendingCommand.current || reading) return;
    pendingCommand.current = true;
    setCommandBusy(true);
    setMessage(null);
    returnFocus.current = { operationId };
    try {
      const result = await service.command(selection);
      if (!mounted.current) return;
      setMessage(
        result.kind === 'refused'
          ? 'refused'
          : result.history === 'pending'
            ? 'historyPending'
            : 'applied'
      );
      await read();
    } catch {
      if (mounted.current) {
        setMessage('refused');
        await read();
      }
    } finally {
      pendingCommand.current = false;
      if (mounted.current) setCommandBusy(false);
    }
  };
  const cancelJob = async (requestId: string) => {
    if (pendingCommand.current || reading) return;
    pendingCommand.current = true;
    setCommandBusy(true);
    setMessage(null);
    returnFocus.current = { operationId: requestId };
    try {
      const result = await productClient.cancel(requestId);
      if (!mounted.current) return;
      setMessage(
        result.kind === 'cancelled' && result.outcome !== 'refused' ? 'applied' : 'refused'
      );
      await read();
    } catch {
      if (mounted.current) {
        setMessage('refused');
        await read();
      }
    } finally {
      pendingCommand.current = false;
      if (mounted.current) setCommandBusy(false);
    }
  };
  return {
    data,
    phase,
    message,
    busy,
    commandBusy,
    section,
    refresh,
    command,
    jobs,
    jobsUnavailable,
    cancelJob,
    hasPreviousPage: pageCursor.current !== null,
  };
}

type ReadyQueueData = Extract<QueueData, { kind: 'ready' }>;

function QueueOperationRow(props: {
  operation: ReadyQueueData['operations'][number];
  source: ReadyQueueData['sources'][number] | undefined;
  scope: ReadyQueueData['scope'];
  disabled: boolean;
  locale: ReturnType<typeof useAppLocale>;
  command: ReturnType<typeof useSyncQueueInteraction>['command'];
}) {
  const { operation, source, scope, disabled, locale, command } = props;
  const [open, setOpen] = useState(false);
  const completed = operation.status === 'published' || operation.status === 'cancelled';
  const actions = completed
    ? []
    : operation.status === 'paused'
      ? (['resume', 'cancel'] as const)
      : operation.status === 'failed' || operation.status === 'interrupted'
        ? source?.retryAllowed === false
          ? (['cancel'] as const)
          : (['retry', 'cancel'] as const)
        : (['pause', 'cancel'] as const);
  const automaticRetry =
    (operation.status === 'failed' || operation.status === 'interrupted') &&
    (operation.failureCode === 'temporary' || operation.status === 'interrupted') &&
    source?.retryBlocked !== 'connection-replaced' &&
    (operation.nextDueAt !== null || operation.automaticRetryCount === 0);
  const label = source?.label ?? operation.operationId;
  const hasProblem =
    operation.status === 'failed' ||
    operation.status === 'interrupted' ||
    source?.retryBlocked === 'connection-replaced' ||
    Boolean(operation.failureCode);
  return (
    <li
      data-operation-id={operation.operationId}
      tabIndex={-1}
      className={[
        'grid grid-cols-1 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,15rem)_auto] sm:items-start sm:gap-x-3',
        'border-b border-[var(--sniptale-color-border-soft)] py-1.5 text-[13px] last:border-b-0',
      ].join(' ')}
    >
      <div
        className={[
          'min-w-0 [&_summary]:font-normal [&_summary]:text-[var(--sniptale-color-text-primary)]',
          '[&_summary>h4]:truncate [&_summary>h4]:font-normal',
        ].join(' ')}
      >
        <InspectorDisclosureView
          dataUi="sync-queue.operation-details"
          variant="structural"
          label={label}
          open={open}
          onOpenChange={setOpen}
          bodyClassName="space-y-1 px-2 pb-2 pt-1.5 text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          <p className="break-words [overflow-wrap:anywhere] text-[var(--sniptale-color-text-primary)]">
            {label}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              {translate(
                source?.changeKind === 'tombstone'
                  ? 'settings.syncQueue.tombstone'
                  : source?.rootKind === 'video-project' ||
                      source?.rootKind === 'video-review' ||
                      source?.rootKind === 'scenario-project'
                    ? 'settings.syncQueue.project'
                    : 'settings.syncQueue.media'
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span>{translate(`settings.syncQueue.stage.${operation.stage}`)}</span>
            {source ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {formatDateTime(
                    source.createdAt,
                    { dateStyle: 'short', timeStyle: 'short' },
                    locale
                  )}
                </span>
              </>
            ) : null}
          </div>
        </InspectorDisclosureView>
      </div>
      <div className="min-w-0 py-1 text-xs leading-5 [overflow-wrap:anywhere]">
        <p
          className={
            hasProblem
              ? 'text-[var(--sniptale-color-danger)]'
              : 'text-[var(--sniptale-color-text-secondary)]'
          }
        >
          {automaticRetry
            ? translate('settings.syncQueue.automaticRetry')
            : translate(`settings.syncQueue.status.${operation.status}`)}
        </p>
        {source?.retryBlocked === 'connection-replaced' ? (
          <p className="text-[var(--sniptale-color-warning)]">
            {translate('settings.syncQueue.connectionReplaced')}
          </p>
        ) : operation.failureCode ? (
          <p className="text-[var(--sniptale-color-danger)]">
            {translate(`settings.syncQueue.failure.${operation.failureCode}`)}
          </p>
        ) : null}
        {operation.outcome === 'unknown' ? (
          <p className="text-[var(--sniptale-color-warning)]">
            {translate('settings.syncQueue.unknown')}
          </p>
        ) : null}
      </div>
      {actions.length ? (
        <div className="flex flex-wrap justify-start gap-1 sm:justify-end">
          {actions.map((action) => (
            <ProductActionButton
              key={action}
              compact
              tone="secondary"
              disabled={disabled}
              onClick={() =>
                void command(
                  {
                    kind: 'operation',
                    scope,
                    operationId: operation.operationId,
                    revision: operation.revision,
                    command: action,
                  },
                  operation.operationId
                )
              }
            >
              {translate(`settings.syncQueue.action.${action}`)}
            </ProductActionButton>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function QueueConnectionControls(props: {
  connection: ReadyQueueData['connection'];
  scope: ReadyQueueData['scope'];
  disabled: boolean;
  command: ReturnType<typeof useSyncQueueInteraction>['command'];
}) {
  const { connection, scope, disabled, command } = props;
  const control = connection.paused
    ? ({ command: 'resume', status: 'paused' } as const)
    : ({ command: 'pause', status: 'active' } as const);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={
          connection.paused ? settingsNeutralBadgeClassName : settingsSuccessBadgeClassName
        }
      >
        {translate(`settings.syncQueue.${control.status}`)}
      </span>
      <ProductActionButton
        data-ui="sync-queue.control"
        compact
        tone="secondary"
        disabled={disabled}
        onClick={() =>
          void command({
            kind: 'queue',
            scope,
            revision: connection.revision,
            command: control.command,
          })
        }
      >
        {translate(`settings.syncQueue.action.${control.command}`)}
      </ProductActionButton>
    </div>
  );
}

function QueueHistory(props: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <InspectorDisclosureView
      dataUi="sync-queue.completed"
      variant="structural"
      label={props.label}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="pt-2"
    >
      {props.children}
    </InspectorDisclosureView>
  );
}

/** Settings owns interaction only. Native revisions remain the command authority. */
export function SyncQueueSection(
  props: {
    filter?: SettingsQueueFilter;
    onFilterChange?: (filter: SettingsQueueFilter) => void;
  } = {}
) {
  const locale = useAppLocale();
  const [localFilter, setLocalFilter] = useState<SettingsQueueFilter>('all');
  const filter = props.filter ?? localFilter;
  const {
    data,
    phase,
    message,
    busy,
    commandBusy,
    section,
    refresh,
    command,
    jobs,
    jobsUnavailable,
    cancelJob,
    hasPreviousPage,
  } = useSyncQueueInteraction(filter);
  const disabled = busy || phase !== 'ready';
  const rows =
    data?.kind === 'ready'
      ? data.operations.map((operation, index) => ({ operation, source: data.sources[index] }))
      : [];
  const current = rows.filter(
    ({ operation }) => operation.status !== 'published' && operation.status !== 'cancelled'
  );
  const completed = rows.filter(
    ({ operation }) => operation.status === 'published' || operation.status === 'cancelled'
  );
  const repairConnection = rows.some(
    ({ operation, source }) =>
      source?.retryBlocked === 'connection-replaced' ||
      operation.failureCode === 'authentication' ||
      operation.failureCode === 'access-denied' ||
      operation.failureCode === 'invalid-workspace' ||
      operation.failureCode === 'storage-full'
  );
  const repairSecurity = rows.some(({ operation }) => operation.failureCode === 'secrets-locked');
  const renderRows = (items: typeof rows) => (
    <ul>
      {items.map(({ operation, source }) =>
        data?.kind === 'ready' ? (
          <QueueOperationRow
            key={operation.operationId}
            operation={operation}
            source={source}
            scope={data.scope}
            disabled={disabled}
            locale={locale}
            command={command}
          />
        ) : null
      )}
    </ul>
  );
  const count = data?.kind === 'ready' ? data.problemCount : null;
  const pending = data?.kind === 'ready' ? data.pending : null;
  const hasPendingResults = Boolean(pending?.failures?.length || pending?.nextCursor);
  const problemCountLabel =
    count === null || count === undefined || (count === 0 && hasPendingResults)
      ? null
      : `${translate('settings.syncQueue.operationsUnit')}: ${formatNumber(count, {}, locale)}`;
  const problemsLabel = [translate('settings.syncQueue.filters.problems'), problemCountLabel]
    .filter(Boolean)
    .join(' · ');
  const checkpointTime =
    pending?.minimumDueAt === null || pending?.minimumDueAt === undefined
      ? null
      : formatDateTime(pending.minimumDueAt, { dateStyle: 'short', timeStyle: 'short' }, locale);
  const dangerBannerClassName = settingsErrorClassName;
  const neutralBannerClassName = [
    'rounded-[4px] border border-[var(--sniptale-color-border-soft)]',
    'px-2.5 py-1.5 text-xs text-[var(--sniptale-color-text-secondary)]',
  ].join(' ');
  const warningRepairsClassName = [
    'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[4px] border px-3 py-2 text-xs',
    'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_30%,transparent)]',
    'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_8%,transparent)]',
  ].join(' ');
  const isUnconfigured = data?.kind === 'unconfigured' && phase === 'ready';
  const firstPageButton = hasPreviousPage ? (
    <ProductActionButton
      compact
      tone="secondary"
      disabled={busy}
      onClick={() => void refresh(null)}
    >
      {translate('settings.syncQueue.firstPage')}
    </ProductActionButton>
  ) : null;
  return (
    <section
      ref={section}
      data-ui="settings.sync-queue"
      aria-busy={busy || phase === 'loading'}
      aria-label={translate('settings.syncQueue.title')}
      className="max-w-[960px] space-y-3"
    >
      <div
        className={[
          'flex flex-wrap items-center gap-2',
          isUnconfigured ? 'justify-end' : 'justify-between',
        ].join(' ')}
      >
        {!isUnconfigured ? (
          <SegmentedSwitch<SettingsQueueFilter>
            activeId={filter}
            appearance="neutral"
            density="compact"
            ariaLabel={translate('settings.syncQueue.filterLabel')}
            dataAttribute={{ 'data-ui': 'sync-queue.filters' }}
            options={[
              {
                id: 'all',
                label: translate('settings.syncQueue.filters.all'),
                disabled: commandBusy,
              },
              {
                id: 'problems',
                label: problemsLabel,
                disabled: commandBusy,
              },
              {
                id: 'action-required',
                label: translate('settings.syncQueue.filters.actionRequired'),
                disabled: commandBusy,
              },
            ]}
            onChange={(next) => {
              if (props.onFilterChange) props.onFilterChange(next);
              else setLocalFilter(next);
            }}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {data?.kind === 'ready' ? (
            <QueueConnectionControls
              connection={data.connection}
              scope={data.scope}
              disabled={disabled}
              command={command}
            />
          ) : null}
          <ProductActionButton
            compact
            tone="secondary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            {translate('settings.syncQueue.refresh')}
          </ProductActionButton>
        </div>
      </div>

      {phase === 'loading' ? (
        <p role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.syncQueue.loading')}
        </p>
      ) : null}
      {phase === 'error' ? (
        <p role="alert" className={dangerBannerClassName}>
          {translate('settings.syncQueue.unavailable')}
        </p>
      ) : null}
      {message ? (
        <p
          role={message === 'refused' ? 'alert' : 'status'}
          className={message === 'refused' ? dangerBannerClassName : neutralBannerClassName}
        >
          {translate(`settings.syncQueue.${message}`)}
        </p>
      ) : null}
      {isUnconfigured ? (
        <div role="status" className={`${settingsEmptyStateClassName} space-y-2`}>
          <p className="text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]">
            {translate('settings.syncQueue.unconfigured')}
          </p>
          <p className="text-xs leading-4">
            <SettingsRouteLink route={{ section: 'saving', view: 'connection' }}>
              {translate('settings.syncConnection.title')}
            </SettingsRouteLink>
          </p>
        </div>
      ) : null}
      {data?.kind === 'ready' ? (
        <>
          {pending && pending.count > 0 ? (
            <div
              data-ui="sync-queue.pending"
              role="status"
              className={[
                'flex flex-wrap items-center justify-between gap-2 rounded-[4px]',
                'border border-[var(--sniptale-color-border-soft)] px-3 py-2 text-xs',
              ].join(' ')}
            >
              <p className="tabular-nums text-[var(--sniptale-color-text-primary)]">
                {translate('settings.syncQueue.pendingRoots')}:{' '}
                {formatNumber(pending.count, {}, locale)}
                {checkpointTime === null
                  ? ''
                  : ` · ${translate('settings.syncQueue.nextCheckpoint')}: ${checkpointTime}`}
              </p>
              <SettingsRouteLink route={{ section: 'saving', view: 'connection' }}>
                {translate('settings.syncQueue.checkpointSettings')}
              </SettingsRouteLink>
              {pending.failures?.length ? (
                <div className={`${warningRepairsClassName} w-full min-w-0`}>
                  <p>{translate('settings.syncQueue.initialFailure')}</p>
                  <ul className="w-full space-y-1 [overflow-wrap:anywhere]">
                    {pending.failures.map((item) => (
                      <li key={JSON.stringify([item.rootKind, item.rootId])}>
                        <bdi>{item.label}</bdi>
                        {' · '}
                        {translate(
                          item.reason === 'unsupported-root'
                            ? 'settings.syncQueue.initialUnsupported'
                            : 'settings.syncQueue.initialCaptureFailed'
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {pending.nextCursor ? (
                <ProductActionButton
                  compact
                  tone="secondary"
                  disabled={disabled}
                  onClick={() => void refresh(pending.nextCursor)}
                >
                  {translate('settings.syncQueue.nextPending')}
                </ProductActionButton>
              ) : null}
            </div>
          ) : null}
          {repairConnection || repairSecurity ? (
            <div data-ui="sync-queue.shared-repairs" className={warningRepairsClassName}>
              {repairConnection ? (
                <SettingsRouteLink route={{ section: 'saving', view: 'connection' }}>
                  {translate('settings.syncQueue.repairConnection')}
                </SettingsRouteLink>
              ) : null}
              {repairSecurity ? (
                <SettingsRouteLink route={{ section: 'access-data', view: 'secret-protection' }}>
                  {translate('settings.syncQueue.repairSecurity')}
                </SettingsRouteLink>
              ) : null}
            </div>
          ) : null}
          {current.length ? (
            <div className="rounded-[var(--sniptale-control-radius)] bg-[var(--sniptale-color-surface-panel)] px-3">
              {renderRows(current)}
            </div>
          ) : null}
          {completed.length ? (
            <QueueHistory
              label={`${translate('settings.syncQueue.completedPage')}: ${formatNumber(completed.length, {}, locale)}`}
            >
              {renderRows(completed)}
            </QueueHistory>
          ) : null}
          {!rows.length && phase === 'ready' && !hasPendingResults ? (
            data.nextCursor ? (
              <div role="status" className={`${settingsEmptyStateClassName} space-y-2.5`}>
                <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.syncQueue.searchContinues')}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <ProductActionButton
                    data-ui={filter !== 'all' ? 'sync-queue.continue-search' : 'sync-queue.next'}
                    compact
                    tone="secondary"
                    disabled={disabled}
                    onClick={() => void refresh(data.nextCursor)}
                  >
                    {translate(
                      filter !== 'all'
                        ? 'settings.syncQueue.continueSearch'
                        : 'settings.syncQueue.next'
                    )}
                  </ProductActionButton>
                  {firstPageButton}
                </div>
              </div>
            ) : filter !== 'all' ? (
              <div role="status" className={`${settingsEmptyStateClassName} space-y-2.5`}>
                <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.syncQueue.noMatches')}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <ProductActionButton
                    compact
                    tone="secondary"
                    disabled={commandBusy}
                    onClick={() => {
                      if (props.onFilterChange) props.onFilterChange('all');
                      else setLocalFilter('all');
                    }}
                  >
                    {translate('settings.syncQueue.showAll')}
                  </ProductActionButton>
                  {firstPageButton}
                </div>
              </div>
            ) : !pending?.count ? (
              <div role="status" className={`${settingsEmptyStateClassName} space-y-2.5`}>
                <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.syncQueue.empty')}
                </p>
                {firstPageButton ? (
                  <div className="flex flex-wrap justify-center gap-2">{firstPageButton}</div>
                ) : null}
              </div>
            ) : null
          ) : null}
          {(rows.length ||
            hasPendingResults ||
            (Boolean(pending?.count) && !data.nextCursor && filter === 'all')) &&
          (data.nextCursor || hasPreviousPage) ? (
            <div className="flex flex-wrap gap-2">
              {data.nextCursor ? (
                <ProductActionButton
                  data-ui="sync-queue.next"
                  compact
                  tone="secondary"
                  disabled={disabled}
                  onClick={() => void refresh(data.nextCursor)}
                >
                  {translate('settings.syncQueue.next')}
                </ProductActionButton>
              ) : null}
              {firstPageButton}
            </div>
          ) : null}
        </>
      ) : null}
      {jobsUnavailable || jobs.length ? (
        <div data-ui="settings.sync-runtime-jobs">
          <SettingsGroup
            className="[max-inline-size:none]"
            title={jobs.length ? translate('settings.syncQueue.runtimeTitle') : undefined}
          >
            {jobsUnavailable ? (
              <p role="alert" className={dangerBannerClassName}>
                {translate('settings.syncQueue.runtimeUnavailable')}
              </p>
            ) : null}
            {jobs.length ? (
              <ul className="px-2">
                {[...jobs].reverse().map((job) => (
                  <li
                    key={job.requestId}
                    data-operation-id={job.requestId}
                    tabIndex={-1}
                    className={[
                      'flex flex-wrap items-center justify-between gap-2',
                      'border-b border-[var(--sniptale-color-border-soft)] py-1.5 text-[13px] last:border-b-0',
                    ].join(' ')}
                  >
                    <span>{translate(`settings.syncQueue.jobKind.${job.kind}`)}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          job.state === 'failed' || job.state === 'interrupted'
                            ? 'text-xs text-[var(--sniptale-color-danger)]'
                            : 'text-xs text-[var(--sniptale-color-text-secondary)]'
                        }
                      >
                        {translate(`settings.syncQueue.jobState.${job.state}`)}
                        {job.failureCode
                          ? ` · ${translate(`settings.syncQueue.failure.${job.failureCode}`)}`
                          : ''}
                      </span>
                      {job.state === 'running' ? (
                        <ProductActionButton
                          compact
                          tone="secondary"
                          disabled={busy || jobsUnavailable}
                          onClick={() => void cancelJob(job.requestId)}
                        >
                          {translate('settings.syncQueue.action.cancel')}
                        </ProductActionButton>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </SettingsGroup>
        </div>
      ) : null}
    </section>
  );
}
