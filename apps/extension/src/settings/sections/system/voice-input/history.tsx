import { settingsInsetSurfaceClassName } from '../../../section-surface/classes';
import { getVoiceInputProviderErrorKey } from '../../../../composition/voice-input/provider-error-copy';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { Skeleton } from '@sniptale/ui/skeleton';
import { Copy, Download, MoreHorizontal, Play, RefreshCw, Square, Trash2 } from 'lucide-react';
import type { VoiceHistoryEntry } from '@sniptale/runtime-contracts/voice-input';
import {
  formatDateTime,
  formatNumber,
  translate,
  useAppLocale,
  type TranslationKey,
  type AppLocale,
} from '../../../../platform/i18n';
import {
  settingsCompactWorkbenchClassName,
  settingsEmptyStateClassName,
} from '../../../section-surface';
import { useVoiceHistory, type VoiceHistoryDependencies } from './use-voice-history';

const statusKeys: Record<VoiceHistoryEntry['status'], TranslationKey> = {
  recorded: 'settings.voiceInput.historyStatusRecorded',
  processing: 'settings.voiceInput.historyStatusProcessing',
  ready: 'settings.voiceInput.historyStatusReady',
  failed: 'settings.voiceInput.historyStatusFailed',
  cancelled: 'settings.voiceInput.historyStatusCancelled',
};

/** Private dictation history; independent from Library and recording projects. */
export function VoiceInputHistoryPanel({
  dependencies,
  refreshToken,
  showRetry = true,
  canRetry = false,
  hideHeading = false,
}: {
  dependencies?: VoiceHistoryDependencies;
  refreshToken?: string | number;
  canRetry?: boolean;
  showRetry?: boolean;
  hideHeading?: boolean;
} = {}) {
  const history = useVoiceHistory(dependencies);
  const locale = useAppLocale();
  const refresh = useRef(history.refresh);
  refresh.current = history.refresh;
  const previousRefreshToken = useRef(refreshToken);
  useEffect(() => {
    if (previousRefreshToken.current === refreshToken) return;
    previousRefreshToken.current = refreshToken;
    void refresh.current();
  }, [refreshToken]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <section
      className={`${settingsCompactWorkbenchClassName} flex min-h-0 flex-1 flex-col gap-2 overflow-hidden`}
      data-ui="settings.voice.history"
    >
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {!hideHeading ? (
            <h2
              className={[
                'text-[14px] leading-5 font-[var(--sniptale-font-weight-interface-heading)]',
                'text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              {translate('settings.voiceInput.historyTitle')}
            </h2>
          ) : null}
          <p
            className={[
              hideHeading ? '' : 'mt-1',
              'text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {translate('settings.voiceInput.historyDescription')}
          </p>
        </div>
      </div>
      {history.error ? (
        <div
          className={[
            'flex flex-wrap items-center justify-between gap-2 rounded-[4px] border px-3 py-2 text-xs leading-4',
            'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
            'text-[var(--sniptale-color-danger)]',
          ].join(' ')}
        >
          <p role="alert" className="m-0 min-w-0 flex-1">
            {translate('settings.voiceInput.historyError')}
          </p>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            data-ui="settings.voice.history-refresh"
            disabled={history.loading}
            onClick={() => void history.refresh()}
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            {translate('settings.voiceInput.historyRefresh')}
          </ProductActionButton>
        </div>
      ) : null}
      {history.loading ? (
        <div role="status" className="space-y-3 py-2">
          <span className="sr-only">{translate('settings.voiceInput.historyLoading')}</span>
          <Skeleton className="h-3 w-36" />
          <Skeleton shape="block" className="h-12 w-full rounded-[4px]" />
          <Skeleton shape="block" className="h-12 w-full rounded-[4px]" />
        </div>
      ) : null}
      {!history.loading && !history.error && history.entries.length === 0 ? (
        <p className={settingsEmptyStateClassName}>
          {translate('settings.voiceInput.historyEmpty')}
        </p>
      ) : null}
      {showRetry && history.entries.length > 0 && !canRetry ? (
        <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.voiceInput.historyRetryUnavailable')}
        </p>
      ) : null}
      <ul
        data-ui="settings.voice.history-scroll"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain"
      >
        {history.entries.map((entry) => (
          <HistoryEntryRow
            key={entry.incarnation}
            entry={entry}
            history={history}
            locale={locale}
            showRetry={showRetry}
            canRetry={canRetry}
            confirmId={confirmId}
            setConfirmId={setConfirmId}
          />
        ))}
      </ul>
    </section>
  );
}

type HistoryState = ReturnType<typeof useVoiceHistory>;

function HistoryEntryActions({
  entry,
  history,
  canRetry,
  showRetry,
  onDelete,
}: {
  entry: VoiceHistoryEntry;
  history: HistoryState;
  canRetry: boolean;
  showRetry: boolean;
  onDelete(): void;
}) {
  const deleting = history.deletingIds.has(entry.entryId);
  const busy = history.busyIds.has(entry.entryId) || deleting;
  const playing = history.playback?.entryId === entry.entryId;
  const text = entry.transcript ?? entry.rawTranscript;
  return (
    <div className="flex flex-wrap items-center gap-1" data-ui="settings.voice.history-actions">
      <ContentToolbarButton
        size="compact"
        tone="utility"
        dataUi="settings.voice.history-play"
        title={translate(
          playing ? 'settings.voiceInput.historyStop' : 'settings.voiceInput.historyPlay'
        )}
        disabled={busy}
        onClick={() => (playing ? history.stop() : void history.play(entry))}
      >
        {playing ? <Square aria-hidden="true" size={16} /> : <Play aria-hidden="true" size={16} />}
      </ContentToolbarButton>
      <ContentToolbarButton
        size="compact"
        tone="utility"
        dataUi="settings.voice.history-copy"
        title={translate('settings.voiceInput.historyCopy')}
        disabled={!text}
        onClick={() => void history.copy(entry)}
      >
        <Copy aria-hidden="true" size={16} />
      </ContentToolbarButton>
      <ContentToolbarButton
        size="compact"
        tone="utility"
        dataUi="settings.voice.history-download"
        title={translate('settings.voiceInput.historyDownload')}
        disabled={busy}
        onClick={() => void history.download(entry)}
      >
        <Download aria-hidden="true" size={16} />
      </ContentToolbarButton>
      {showRetry ? (
        <ContentToolbarButton
          size="compact"
          tone="utility"
          dataUi="settings.voice.history-retry"
          title={translate('settings.voiceInput.historyRetry')}
          disabled={busy || !canRetry}
          onClick={() => void history.retry(entry)}
        >
          <RefreshCw aria-hidden="true" size={16} />
        </ContentToolbarButton>
      ) : null}
      <ContentToolbarButton
        size="compact"
        tone="utility"
        dataUi="settings.voice.history-delete"
        title={translate('settings.voiceInput.historyDelete')}
        disabled={deleting}
        onClick={onDelete}
      >
        <Trash2 aria-hidden="true" size={16} />
      </ContentToolbarButton>
      <span role="status" className="sr-only">
        {history.copiedId === entry.entryId ? translate('settings.voiceInput.historyCopied') : ''}
      </span>
    </div>
  );
}

/** CSS clips the preview without changing the saved or copied transcript. */
function HistoryTranscript({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const node = paragraph.current;
    if (!node || expanded) return;
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [text, expanded]);
  return (
    <div className="relative">
      <p
        id={id}
        ref={paragraph}
        tabIndex={-1}
        data-ui="settings.voice.history-text"
        className={[
          expanded ? '' : 'line-clamp-3',
          'whitespace-pre-wrap break-words text-[13px] leading-5',
          'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
        style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
      >
        {text}
      </p>
      {overflow && !expanded ? (
        <ContentToolbarButton
          size="compact"
          tone="utility"
          className={[
            '!absolute bottom-0 right-0 !h-6 !min-h-6 !w-6 !bg-[var(--sniptale-color-surface-panel)]',
            'shadow-[-12px_0_12px_var(--sniptale-color-surface-panel)]',
          ].join(' ')}
          title={translate('settings.voiceInput.historyExpand')}
          aria-expanded={expanded}
          aria-controls={id}
          dataUi="settings.voice.history-expand"
          onClick={() => {
            setExpanded(true);
            paragraph.current?.focus({ preventScroll: true });
          }}
        >
          <MoreHorizontal aria-hidden="true" size={16} />
        </ContentToolbarButton>
      ) : null}
    </div>
  );
}

function HistoryDeleteConfirmation({
  deleting,
  onCancel,
  onRemove,
}: {
  deleting: boolean;
  onCancel(): void;
  onRemove(): void;
}) {
  return (
    <div
      className={[
        'space-y-2 rounded-[4px] border border-[var(--sniptale-color-border-soft)] p-2.5',
        settingsInsetSurfaceClassName,
        'text-xs leading-4 text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
    >
      <p className="m-0">{translate('settings.voiceInput.historyDeleteConfirm')}</p>
      <div className="flex flex-wrap gap-2">
        <ProductActionButton
          compact
          autoFocus
          data-ui="settings.voice.history-delete-cancel"
          tone="secondary"
          onClick={onCancel}
        >
          {translate('settings.voiceInput.historyCancel')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="danger"
          data-ui="settings.voice.history-delete-confirm"
          disabled={deleting}
          onClick={onRemove}
        >
          {translate('settings.voiceInput.historyDelete')}
        </ProductActionButton>
      </div>
    </div>
  );
}

function HistoryEntryRow({
  entry,
  history,
  locale,
  canRetry,
  showRetry,
  confirmId,
  setConfirmId,
}: {
  entry: VoiceHistoryEntry;
  history: HistoryState;
  locale: AppLocale;
  canRetry: boolean;
  showRetry: boolean;
  confirmId: string | null;
  setConfirmId(value: string | null): void;
}) {
  const deleting = history.deletingIds.has(entry.entryId);
  const playing = history.playback?.entryId === entry.entryId;
  const text = entry.transcript ?? entry.rawTranscript;
  return (
    <li
      className="space-y-2 py-1.5"
      data-ui="settings.voice.history-row"
      data-entry-id={entry.entryId}
      data-status={entry.status}
    >
      <div
        className={[
          'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        <time dateTime={new Date(entry.createdAt).toISOString()}>
          {formatDateTime(entry.createdAt, { dateStyle: 'short', timeStyle: 'short' }, locale)}
        </time>
        <span>
          {formatNumber(
            entry.durationSeconds,
            { style: 'unit', unit: 'second', maximumFractionDigits: 0 },
            locale
          )}{' '}
          · {translate(statusKeys[entry.status])}
        </span>
      </div>
      {text ? (
        <HistoryTranscript text={text} />
      ) : (
        <p className="text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.voiceInput.historyNoTranscript')}
        </p>
      )}
      {entry.correctionStatus === 'failed' ? (
        <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.voiceInput.historyCorrectionFailed')}
        </p>
      ) : null}
      <HistoryProviderFailure entry={entry} />
      <HistoryEntryActions
        entry={entry}
        history={history}
        canRetry={canRetry}
        showRetry={showRetry}
        onDelete={() => setConfirmId(entry.entryId)}
      />
      {playing && history.playback ? (
        <audio
          autoPlay
          controls
          src={history.playback.url}
          data-ui="settings.voice.history-audio"
          className="h-9 w-full"
          onEnded={history.stop}
          onError={history.stop}
        />
      ) : null}
      {confirmId === entry.entryId ? (
        <HistoryDeleteConfirmation
          deleting={deleting}
          onCancel={() => setConfirmId(null)}
          onRemove={() => {
            setConfirmId(null);
            void history.remove(entry);
          }}
        />
      ) : null}
    </li>
  );
}

function HistoryProviderFailure({ entry }: { entry: VoiceHistoryEntry }) {
  const key =
    entry.status === 'failed' || (entry.status === 'ready' && entry.correctionStatus === 'failed')
      ? getVoiceInputProviderErrorKey(entry.failureCode)
      : undefined;
  return key ? (
    <p className="text-xs text-[var(--sniptale-color-text-secondary)]">{translate(key)}</p>
  ) : null;
}
