import { settingsInsetSurfaceClassName } from '../../../section-surface/classes';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Skeleton } from '@sniptale/ui/skeleton';
import { Download, RefreshCw } from 'lucide-react';
import { createEventHistory } from '../../../../composition/persistence/diagnostics/event-history';
import { createRuntimeLog } from '../../../../composition/persistence/diagnostics/runtime-log';
import {
  RUNTIME_LOG_LEVELS,
  runtimeLogJsonl,
  type RuntimeLogEntry,
} from '../../../../composition/persistence/diagnostics/model';
import { useEffect, useId, useRef, useState } from 'react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { SearchField } from '../../../../ui/compact-inspector-controls/row-controls';
import { createMaintenanceLog } from '../../../../composition/persistence/library-lifecycle/maintenance-log';
import {
  MAINTENANCE_LOG_OPERATIONS,
  MAINTENANCE_LOG_STATUSES,
  maintenanceLogJsonl,
  type MaintenanceLogEntry,
} from '../../../../composition/persistence/library-lifecycle/maintenance-log-model';
import { formatDateTime, translate, useAppLocale } from '../../../../platform/i18n';
import { SettingsSectionHeaderActions } from '../../../section-surface';

const journalRowsClassName = [
  'min-h-0 flex-1 overflow-auto rounded-[4px] border border-[var(--sniptale-color-border-soft)]',
  '!p-0 select-text! [&_*]:select-text!',
].join(' ');
const journalFooterClassName = 'flex shrink-0 flex-wrap items-center justify-between gap-2';
const journalTableHeadClassName = [
  'sticky top-0 z-10 border-b border-[var(--sniptale-color-border-soft)]',
  'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
].join(' ');
const journalFiltersClassName = [
  'shrink-0 rounded-[var(--sniptale-control-radius)] p-2.5',
  settingsInsetSurfaceClassName,
].join(' ');

/** Mounted only while the user opens the journal; observes this small key without polling. */
export function EventsLogsSection() {
  const locale = useAppLocale();
  const { maintenanceEntries, runtimeEntries, status, refresh } = useJournalEntries();
  const [filters, setFilters] = useState<JournalFilterValues>({
    query: '',
    operation:
      import.meta.env.MODE === 'standalone' &&
      new URLSearchParams(location.search).get('source') === 'delivery'
        ? 'delivery'
        : 'all',
    outcome: 'all',
    period: 'all',
  });
  const entries = journalRows(maintenanceEntries, runtimeEntries);
  const filtered = filterJournalRows(entries, filters);
  const { exportFailed, exporting, exportHistory, exportLog } = useJournalExport(filtered);
  return (
    <section
      aria-label={translate('settings.eventsLogs.title')}
      className="flex h-full min-h-[320px] flex-col gap-3"
    >
      <SettingsSectionHeaderActions>
        <div
          className="flex shrink-0 flex-wrap items-center gap-2"
          data-ui="settings.events-log.actions"
          data-group="exports"
        >
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            data-ui="settings.events-log.export-recent"
            title={translate('settings.eventsLogs.exportHint')}
            disabled={status !== 'ready' || !filtered.length}
            onClick={exportLog}
          >
            <Download size={14} aria-hidden="true" />
            {translate('settings.eventsLogs.export')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            data-ui="settings.events-log.export-history"
            title={translate('settings.eventsLogs.exportZipHint')}
            disabled={exporting}
            onClick={() => {
              void exportHistory();
            }}
          >
            <Download size={14} aria-hidden="true" />
            {translate(
              exporting ? 'settings.eventsLogs.exporting' : 'settings.eventsLogs.exportZip'
            )}
          </ProductActionButton>
        </div>
      </SettingsSectionHeaderActions>
      <JournalFilters
        filters={filters}
        onChange={setFilters}
        onRefresh={refresh}
        sources={[
          ...(filters.operation === 'delivery' ? ['delivery'] : []),
          ...runtimeEntries.map((entry) => entry.source),
        ]}
      />
      <div data-ui="events.logs.rows" className={journalRowsClassName}>
        {status === 'loading' ? (
          <div role="status" className="space-y-2.5 p-4">
            <span className="sr-only">{translate('settings.eventsLogs.loading')}</span>
            <Skeleton shape="block" className="h-8 w-full rounded-[4px]" />
            <Skeleton shape="block" className="h-8 w-full rounded-[4px]" />
            <Skeleton shape="block" className="h-8 w-full rounded-[4px]" />
          </div>
        ) : status === 'error' ? (
          <p
            className="p-4 text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]"
            role="alert"
          >
            {translate('settings.eventsLogs.unavailable')}
          </p>
        ) : !filtered.length ? (
          <p
            className="p-4 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
            role="status"
          >
            {translate('settings.eventsLogs.empty')}
          </p>
        ) : (
          <JournalTable entries={filtered} locale={locale} />
        )}
      </div>
      <div className={journalFooterClassName}>
        <span
          className="text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]"
          role="status"
        >
          {`${filtered.length} / ${entries.length}`}
        </span>
        {exportFailed ? (
          <span role="alert" className="text-xs leading-4 text-[var(--sniptale-color-danger)]">
            {translate('settings.eventsLogs.exportFailed')}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function connectedJournal() {
  return Reflect.get(window, 'sniptaleConnectedGallery') as
    | {
        journal(): Promise<[MaintenanceLogEntry[], RuntimeLogEntry[]]>;
        journalFile(): Promise<{ id: string }>;
      }
    | undefined;
}

function useJournalExport(filtered: readonly { jsonl: string }[]) {
  const [exportFailed, setExportFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [history] = useState(() => createEventHistory());
  const exportingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const exportHistory = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportFailed(false);
    try {
      const connection = connectedJournal();
      if (connection) {
        const { id } = await connection.journalFile();
        if (!mounted.current) return;
        const anchor = document.createElement('a');
        anchor.href = '/download/' + id;
        anchor.download = '';
        anchor.click();
        return;
      }
      const blob = await history.exportZip();
      if (mounted.current)
        downloadLog(blob, `sniptale-events-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`);
    } catch {
      if (mounted.current) setExportFailed(true);
    } finally {
      exportingRef.current = false;
      if (mounted.current) setExporting(false);
    }
  };
  const exportLog = () => {
    try {
      downloadLog(
        new Blob([filtered.map((entry) => entry.jsonl).join('')], {
          type: 'application/x-ndjson;charset=utf-8',
        }),
        `sniptale-events-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`
      );
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  };
  return { exportFailed, exporting, exportHistory, exportLog };
}

function downloadLog(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function useJournalEntries() {
  const [log] = useState(() => createMaintenanceLog());
  const [maintenanceEntries, setEntries] = useState<MaintenanceLogEntry[]>([]);
  const [runtimeLog] = useState(() => createRuntimeLog());
  const [runtimeEntries, setRuntimeEntries] = useState<RuntimeLogEntry[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let epoch = 0;
    let disposed = false;
    const connection = connectedJournal();
    const read = async () => {
      const request = ++epoch;
      try {
        const [result, runtime] = await (connection
          ? connection.journal()
          : Promise.all([log.read(), runtimeLog.read()]));
        if (!disposed && request === epoch) {
          setEntries(result);
          setRuntimeEntries(runtime);
          setStatus('ready');
        }
      } catch {
        if (!disposed && request === epoch) setStatus('error');
      }
    };
    void read();
    if (connection) {
      const changed = () => void read();
      window.addEventListener('sniptale-journal-changed', changed);
      return () => {
        disposed = true;
        window.removeEventListener('sniptale-journal-changed', changed);
      };
    }
    const unsubscribe = log.subscribe(() => {
      void read();
    });
    const unsubscribeRuntime = runtimeLog.subscribe(() => {
      void read();
    });
    return () => {
      unsubscribeRuntime();
      disposed = true;
      unsubscribe();
    };
  }, [log, runtimeLog, revision]);
  return {
    maintenanceEntries,
    runtimeEntries,
    status,
    refresh: () => {
      setStatus('loading');
      setRevision((value) => value + 1);
    },
  };
}

function journalRows(maintenanceEntries: MaintenanceLogEntry[], runtimeEntries: RuntimeLogEntry[]) {
  return [
    ...maintenanceEntries.map((entry) => ({
      ...entry,
      source: entry.operation,
      displayOperation: translate(`settings.eventsLogs.operations.${entry.operation}`),
      displayStatus: translate(`settings.eventsLogs.statuses.${entry.status}`),
      displayMessage: translate(`settings.eventsLogs.codes.${entry.code}`),
      replay: entry.operation === 'physical-delete' ? entry : undefined,
      jsonl: maintenanceLogJsonl([entry]),
    })),
    ...runtimeEntries.map((entry) => ({
      time: entry.time,
      lastTime: entry.lastTime,
      repeats: entry.repeats,
      source: entry.source,
      operation: entry.source,
      status: entry.level,
      code: entry.context,
      message: entry.message,
      displayOperation: entry.source,
      displayStatus: entry.level,
      displayMessage: entry.message,
      counts: undefined,
      durationMs: undefined,
      replay: undefined,
      dropped: entry.dropped,
      jsonl: runtimeLogJsonl([entry]),
    })),
  ].sort((a, b) => a.lastTime.localeCompare(b.lastTime));
}

function JournalTable({
  entries,
  locale,
}: {
  entries: ReturnType<typeof journalRows>;
  locale: ReturnType<typeof useAppLocale>;
}) {
  return (
    <table
      className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 text-left text-xs"
      data-ui="settings.events-log.table"
    >
      <colgroup>
        <col className="w-[18%]" />
        <col className="w-[20%]" />
        <col className="w-[14%]" />
        <col />
        <col className="w-[15%]" />
      </colgroup>
      <thead className={journalTableHeadClassName}>
        <tr>
          {(['time', 'operation', 'status', 'message', 'details'] as const).map((key) => (
            <th
              scope="col"
              key={key}
              className="px-2 py-2 font-medium text-[var(--sniptale-color-text-secondary)]"
            >
              {translate(`settings.eventsLogs.${key}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {entries.map((entry, index) => (
          <tr
            key={`${entry.time}:${index}`}
            className={[
              'border-t border-[var(--sniptale-color-border-soft)] align-top',
              'transition-colors first:border-t-0 hover:bg-[var(--sniptale-color-surface-hover)]',
            ].join(' ')}
          >
            <td
              className="px-2 py-1.5 tabular-nums [overflow-wrap:anywhere]"
              title={`${entry.time} — ${entry.lastTime}`}
            >
              <time dateTime={entry.lastTime}>
                {formatDateTime(
                  new Date(entry.lastTime),
                  { dateStyle: 'short', timeStyle: 'medium' },
                  locale
                )}
              </time>
            </td>
            <td className="px-2 py-1.5 [overflow-wrap:anywhere]">{entry.displayOperation}</td>
            <td className="px-2 py-1.5">{entry.displayStatus}</td>
            <td className="px-2 py-1.5 [overflow-wrap:anywhere]">
              <p>{entry.displayMessage}</p>
              <code className="text-[var(--sniptale-color-text-secondary)]">{entry.code}</code>
            </td>
            <td className="px-2 py-1.5 [overflow-wrap:anywhere]">
              <div className="space-y-1">
                {(
                  [
                    'intents',
                    'candidates',
                    'deleted',
                    'moved',
                    'retained',
                    'absent',
                    'failed',
                  ] as const
                )
                  .filter((key) => entry.counts?.[key] !== undefined)
                  .map((key) => (
                    <div key={key}>
                      {translate(`settings.eventsLogs.counts.${key}`)}: {entry.counts?.[key]}
                    </div>
                  ))}
                {entry.durationMs !== undefined ? (
                  <div>
                    {entry.durationMs} {translate('settings.eventsLogs.durationUnit')}
                  </div>
                ) : null}
                {(['lockWaitMs', 'lockHoldMs', 'idbMs', 'opfsMs'] as const).map((key) => {
                  const value = entry.replay?.[key];
                  return value === undefined ? null : (
                    <div key={key}>
                      {translate(`settings.eventsLogs.replay.${key}`)}: {value}{' '}
                      {translate('settings.eventsLogs.durationUnit')}
                    </div>
                  );
                })}
                {entry.replay?.invalidReason ? (
                  <div>
                    <code>{entry.replay.invalidReason}</code>
                    {entry.replay.invalidStore ? (
                      <div>
                        <code>{entry.replay.invalidStore}</code>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {'dropped' in entry && entry.dropped > 0 ? (
                  <div>
                    {translate('settings.eventsLogs.dropped')}: {entry.dropped}
                  </div>
                ) : null}
                {entry.repeats > 1 ? <div>× {entry.repeats}</div> : null}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function filterJournalRows(
  entries: ReturnType<typeof journalRows>,
  filters: { operation: string; outcome: string; period: string; query: string }
) {
  const cutoff =
    filters.period === 'day'
      ? Date.now() - 86400000
      : filters.period === 'week'
        ? Date.now() - 604800000
        : 0;
  const query = filters.query.trim().toLocaleLowerCase();
  return entries
    .filter(
      (entry) =>
        (filters.operation === 'all' || entry.operation === filters.operation) &&
        (filters.outcome === 'all' || entry.status === filters.outcome) &&
        Date.parse(entry.lastTime) >= cutoff &&
        `${entry.code} ${entry.message} ${entry.displayMessage} ${entry.source}`
          .toLocaleLowerCase()
          .includes(query)
    )
    .toReversed();
}

type JournalFilterValues = { query: string; operation: string; outcome: string; period: string };
function JournalFilters({
  filters,
  onChange,
  onRefresh,
  sources,
}: {
  filters: JournalFilterValues;
  onChange(value: JournalFilterValues): void;
  onRefresh(): void;
  sources: string[];
}) {
  const search = useRef<HTMLInputElement>(null);
  const labelsId = useId();
  const searchLabel = translate('settings.eventsLogs.search');
  const all = { value: 'all', label: translate('settings.eventsLogs.all') };
  return (
    <div className={journalFiltersClassName}>
      <div className="flex flex-wrap items-end gap-2" data-ui="settings.events-log.filters">
        <div className="grid min-w-48 flex-1 gap-1">
          <span className="sniptale-parameter-name">{searchLabel}</span>
          <SearchField
            inputRef={search}
            label={searchLabel}
            placeholder={searchLabel}
            value={filters.query}
            onChange={(query) => onChange({ ...filters, query })}
          />
        </div>
        <div className="grid min-w-[160px] flex-1 gap-1 sm:w-48 sm:flex-none">
          <span id={`${labelsId}-operation`} className="sniptale-parameter-name">
            {translate('settings.eventsLogs.operation')}
          </span>
          <ProductSelect
            aria-labelledby={`${labelsId}-operation`}
            aria-label={translate('settings.eventsLogs.operation')}
            controlSize="sm"
            menuPlacement="auto"
            menuClassName="!max-h-[240px]"
            value={filters.operation}
            onChange={(value) => onChange({ ...filters, operation: value })}
            options={[
              all,
              ...MAINTENANCE_LOG_OPERATIONS.map((value) => ({
                value,
                label: translate(`settings.eventsLogs.operations.${value}`),
              })),
              ...Array.from(new Set(sources)).map((value) => ({ value, label: value })),
            ]}
          />
        </div>
        <div className="grid min-w-[140px] flex-1 gap-1 sm:w-40 sm:flex-none">
          <span id={`${labelsId}-status`} className="sniptale-parameter-name">
            {translate('settings.eventsLogs.status')}
          </span>
          <ProductSelect
            aria-labelledby={`${labelsId}-status`}
            aria-label={translate('settings.eventsLogs.status')}
            controlSize="sm"
            menuPlacement="auto"
            menuClassName="!max-h-[240px]"
            value={filters.outcome}
            onChange={(value) => onChange({ ...filters, outcome: value })}
            options={[
              all,
              ...MAINTENANCE_LOG_STATUSES.map((value) => ({
                value,
                label: translate(`settings.eventsLogs.statuses.${value}`),
              })),
              ...RUNTIME_LOG_LEVELS.filter((value) => value !== 'error').map((value) => ({
                value,
                label: value,
              })),
            ]}
          />
        </div>
        <div className="grid min-w-[140px] flex-1 gap-1 sm:w-40 sm:flex-none">
          <span id={`${labelsId}-period`} className="sniptale-parameter-name">
            {translate('settings.eventsLogs.period')}
          </span>
          <ProductSelect
            aria-labelledby={`${labelsId}-period`}
            aria-label={translate('settings.eventsLogs.period')}
            controlSize="sm"
            menuPlacement="auto"
            menuClassName="!max-h-[240px]"
            value={filters.period}
            onChange={(value) => onChange({ ...filters, period: value })}
            options={[
              all,
              { value: 'day', label: translate('settings.eventsLogs.day') },
              { value: 'week', label: translate('settings.eventsLogs.week') },
            ]}
          />
        </div>
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          data-ui="settings.events-log.refresh"
          className="shrink-0"
          onClick={onRefresh}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {translate('settings.eventsLogs.refresh')}
        </ProductActionButton>
      </div>
    </div>
  );
}
