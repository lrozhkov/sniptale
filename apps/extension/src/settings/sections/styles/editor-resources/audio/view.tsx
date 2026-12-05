import { useRef, useState } from 'react';
import { Check, Download, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useAudioPresets } from '../../../../../composition/audio-preset-resources/use-audio-presets';
import { TextField } from '../../../../../ui/compact-inspector-controls';
import { translate } from '../../../../../platform/i18n';
import {
  SettingsCollection,
  settingsModalClassName,
  settingsSectionClassName,
  type SettingsCollectionItem,
  type SettingsCollectionAction,
} from '../../../../section-surface';

const INLINE_ACTION_BUTTON_CLASS_NAME = [
  'flex !h-8 !w-8 !p-0 items-center justify-center rounded-[4px]',
  'text-[var(--sniptale-color-text-muted)] hover:bg-[var(--sniptale-color-surface-hover)]',
  'focus-visible:outline-none focus-visible:ring-2',
  'focus-visible:ring-[var(--sniptale-color-focus-ring)] disabled:opacity-45',
].join(' ');

const INLINE_ALERT_CLASS_NAME = [
  'rounded-[4px] border border-[var(--sniptale-color-border-soft)] px-3 py-2',
  'text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]',
].join(' ');

const INLINE_ACTION_ALERT_CLASS_NAME = [
  'flex flex-wrap items-center justify-between gap-2',
  INLINE_ALERT_CLASS_NAME,
].join(' ');

/** Settings changes catalogue values only. Accepted projects retain their materialized chains. */
export function AudioPresetsSettings() {
  const resources = useAudioPresets('settings:audio-presets', undefined);
  const input = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    commit(name: string): Promise<boolean>;
  } | null>(null);
  const finish = async () => {
    const intent = editing;
    if (intent && intent.name.trim() && (await intent.commit(intent.name)))
      setEditing((current) => (current === intent ? null : current));
  };
  const onAction = (action: SettingsCollectionAction) => {
    const record = resources.records.find((item) => item.id === action.itemId);
    if (!record) return;
    if (action.type === 'edit' && record.isUser)
      setEditing({
        id: record.id,
        name: record.name,
        commit: (name) => resources.rename(record.id, name),
      });
    if (action.type === 'delete') setDeleting({ id: record.id, name: record.name });
    if (action.type === 'set-default') void resources.setDefault(record.id);
    if (action.type === 'toggle') void resources.toggle(record.id);
    if (action.type === 'reset') void resources.reset(record.id);
  };
  const items: SettingsCollectionItem[] = resources.records.map((record) => ({
    id: record.id,
    title: record.name,
    meta: translate(
      record.isUser ? 'audioProcessing.presets.user' : 'audioProcessing.presets.builtin'
    ),
    enabled: record.enabled,
    isBuiltIn: !record.isUser,
    isDefault: record.isDefault,
    busy: resources.busy,
    capabilities: {
      edit: record.isUser,
      delete: record.isUser,
      toggle: true,
      setDefault: !record.isDefault,
      reset: !record.isUser && (!record.enabled || record.isDefault),
    },
    disabledActions: {
      ...(!resources.canWrite
        ? {
            edit: translate('audioProcessing.presets.loadFailed'),
            delete: translate('audioProcessing.presets.loadFailed'),
            toggle: translate('audioProcessing.presets.loadFailed'),
            'set-default': translate('audioProcessing.presets.loadFailed'),
          }
        : {}),
      ...(record.isDefault
        ? {
            delete: translate('settings.editor.defaultCannotDelete'),
            toggle: translate('settings.editor.defaultCannotDisable'),
          }
        : {}),
      ...(!record.enabled || record.unavailable
        ? { 'set-default': translate('audioProcessing.presets.notAvailable') }
        : {}),
    },
    ...(record.unavailable
      ? {
          badges: [
            {
              id: 'unavailable',
              label: translate('audioProcessing.presets.notAvailable'),
              tone: 'warning' as const,
            },
          ],
        }
      : {}),
    actions: (
      <ContentToolbarButton
        tone="utility"
        type="button"
        className={INLINE_ACTION_BUTTON_CLASS_NAME}
        aria-label={translate('audioProcessing.presets.exportPreset')}
        title={translate('audioProcessing.presets.exportPreset')}
        disabled={resources.busy}
        onClick={() => resources.exportPreset(record.id)}
      >
        <Download size={14} />
      </ContentToolbarButton>
    ),
    footer:
      editing?.id === record.id ? (
        <div
          className="min-w-0 space-y-2 pt-1"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              void finish();
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              setEditing(null);
            }
          }}
        >
          <TextField
            label={translate('audioProcessing.presets.name')}
            value={editing.name}
            maxLength={120}
            disabled={resources.busy}
            onChange={(event) => {
              const name = event.currentTarget.value;
              setEditing((current) => (current ? { ...current, name } : current));
            }}
          />
          <div className="flex justify-end gap-2">
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              className="w-auto gap-1.5"
              aria-label={translate('audioProcessing.presets.cancel')}
              disabled={resources.busy}
              onClick={() => setEditing(null)}
            >
              <X size={14} aria-hidden="true" />
              <span>{translate('audioProcessing.presets.cancel')}</span>
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="primary"
              type="button"
              className="w-auto gap-1.5"
              aria-label={translate('audioProcessing.presets.confirm')}
              disabled={resources.busy || !editing.name.trim()}
              onClick={() => void finish()}
            >
              <Check size={14} aria-hidden="true" />
              <span>{translate('audioProcessing.presets.confirm')}</span>
            </ProductActionButton>
          </div>
        </div>
      ) : undefined,
  }));
  const hasDefault = Boolean(resources.catalog?.preferences.defaultId);
  return (
    <section
      data-ui="settings.audio-presets"
      className={['min-w-0', settingsSectionClassName].join(' ')}
    >
      <input
        ref={input}
        className="sr-only"
        type="file"
        accept=".json,application/json"
        aria-label={translate('audioProcessing.presets.importFile')}
        disabled={resources.busy || !resources.canWrite}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void resources.importFile(file);
        }}
      />
      {resources.error === 'load' && items.length > 0 ? (
        <div role="alert" className={INLINE_ACTION_ALERT_CLASS_NAME}>
          <p>{translate('audioProcessing.presets.loadFailed')}</p>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={resources.busy}
            onClick={() => void resources.reload()}
          >
            {translate('audioProcessing.presets.retry')}
          </ProductActionButton>
        </div>
      ) : null}
      {resources.error === 'write' ? (
        <div role="alert" className={INLINE_ALERT_CLASS_NAME}>
          {translate('audioProcessing.presets.writeFailed')}
        </div>
      ) : null}
      <SettingsCollection
        ariaLabel={translate('audioProcessing.presets.title')}
        items={items}
        onAction={onAction}
        state={
          resources.catalog || items.length > 0
            ? 'ready'
            : resources.error === 'load'
              ? 'error'
              : 'loading'
        }
        errorState={
          <div className="flex flex-col items-center gap-2">
            <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
              {translate('audioProcessing.presets.loadFailed')}
            </p>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={resources.busy}
              onClick={() => void resources.reload()}
            >
              {translate('audioProcessing.presets.retry')}
            </ProductActionButton>
          </div>
        }
        title={hasDefault ? undefined : translate('audioProcessing.presets.title')}
        toolbarControls={
          hasDefault ? (
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[14px] leading-5 font-medium text-[var(--sniptale-color-text-secondary)]">
                {translate('audioProcessing.presets.title')}
              </h2>
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                disabled={resources.busy}
                onClick={() => void resources.setDefault(null)}
              >
                {translate('audioProcessing.presets.clearDefault')}
              </ProductActionButton>
            </div>
          ) : undefined
        }
        addAction={{
          label: translate('audioProcessing.presets.import'),
          disabled: resources.busy || !resources.canWrite,
          onInvoke: () => input.current?.click(),
        }}
      />
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={resources.busy}
        dialogClassName={settingsModalClassName}
        title={translate('common.actions.delete')}
        message={deleting?.name ?? ''}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          if (await resources.remove(deleting.id)) setDeleting(null);
        }}
      />
    </section>
  );
}
