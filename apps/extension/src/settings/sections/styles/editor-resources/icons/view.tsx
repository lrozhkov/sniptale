import { useRef, useState } from 'react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { translate, formatNumber, getCurrentLocale } from '../../../../../platform/i18n';
import { formatBytes } from '../../../../../platform/i18n/format-bytes';
import {
  SettingsCollection,
  SettingsControlRow,
  SettingsEditorDialog,
  SettingsGroup,
  SettingsStateChoice,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { useIconsSettingsController } from './controller';

type IconsSettingsState = ReturnType<typeof useIconsSettingsController>;

const INLINE_ALERT_CLASS_NAME = [
  'flex flex-wrap items-center justify-between gap-2 rounded-[4px] border',
  'border-[var(--sniptale-color-border-soft)] px-3 py-2 text-[13px] leading-[18px]',
  'text-[var(--sniptale-color-danger)]',
].join(' ');

function iconSettingsError(code: string, retryAt: number) {
  switch (code) {
    case 'load-failed':
      return translate('settings.editor.icons.loadFailed');
    case 'permission-required':
      return translate('settings.editor.icons.permissionDenied');
    case 'source-changed':
      return translate('settings.editor.icons.sourceChanged');
    case 'rate-limited':
      return translate('settings.editor.icons.rateLimited').replace(
        '{seconds}',
        formatNumber(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)), {}, getCurrentLocale())
      );
    case 'network-failed':
    case 'timeout':
    case 'http-error':
      return translate('settings.editor.icons.connectionFailed');
    default:
      return translate('settings.editor.icons.saveFailed');
  }
}

function IconsSourceSettings({ state }: { state: IconsSettingsState }) {
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const disabled = state.busy || !state.settings;
  const sourceDirty = Boolean(state.url.trim() && state.url !== state.settings?.baseUrl);
  return (
    <div className="space-y-4">
      {state.error ? (
        <div role="alert" className={INLINE_ALERT_CLASS_NAME}>
          <p>{iconSettingsError(state.error, state.retryAt)}</p>
          {state.error === 'load-failed' ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={state.busy}
              onClick={() => void state.reload()}
            >
              {translate('settings.editor.icons.retry')}
            </ProductActionButton>
          ) : null}
        </div>
      ) : null}
      <SettingsGroup title={translate('settings.editor.icons.connection')}>
        <SettingsControlRow label={translate('settings.editor.icons.source')}>
          <div className="flex w-full min-w-0 items-center gap-2">
            <div className="sniptale-text-value min-w-0 flex-1" data-framed="">
              <ProductInput
                ref={sourceInputRef}
                className="w-full"
                type="url"
                aria-label={translate('settings.editor.icons.source')}
                value={state.url}
                disabled={disabled}
                onChange={(event) => state.setUrl(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) state.saveSource();
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing && state.settings)
                    state.setUrl(state.settings.baseUrl);
                }}
              />
              {!disabled && state.url ? (
                <InspectorFieldClear
                  label={translate('settings.editor.icons.source')}
                  target={sourceInputRef}
                />
              ) : null}
            </div>
            <ProductActionButton
              compact
              tone={sourceDirty ? 'primary' : 'secondary'}
              type="button"
              disabled={disabled || !sourceDirty}
              onClick={state.saveSource}
            >
              {translate('common.actions.save')}
            </ProductActionButton>
          </div>
        </SettingsControlRow>
        <SettingsStateChoice
          label={translate('settings.editor.icons.network')}
          description={translate('settings.editor.icons.networkDescription')}
          value={state.settings?.networkEnabled ?? false}
          disabled={disabled}
          onChange={(next) => {
            if (next !== (state.settings?.networkEnabled ?? false)) {
              state.toggleNetwork();
            }
          }}
        />
        <SettingsControlRow label={translate('settings.editor.icons.connectionTest')}>
          <div className="flex flex-wrap items-center gap-2">
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={
                disabled ||
                !state.settings?.networkEnabled ||
                state.retryAt > Date.now() ||
                state.url !== state.settings?.baseUrl
              }
              onClick={state.check}
            >
              {translate('settings.editor.icons.check')}
            </ProductActionButton>
            {state.checked ? (
              <span
                role="status"
                className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]"
              >
                {translate('settings.editor.icons.checked')}
              </span>
            ) : null}
          </div>
        </SettingsControlRow>
        <SettingsControlRow
          label={translate('settings.editor.icons.cache')}
          description={
            state.usage
              ? translate('settings.editor.icons.cacheUsage')
                  .replace('{entries}', formatNumber(state.usage.entries, {}, getCurrentLocale()))
                  .replace('{used}', formatBytes(state.usage.bytes))
                  .replace('{budget}', formatBytes(state.usage.budgetBytes))
              : undefined
          }
        >
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={disabled || !state.usage?.entries}
            onClick={() => void state.clearCache()}
          >
            {translate('settings.editor.icons.clearCache')}
          </ProductActionButton>
        </SettingsControlRow>
      </SettingsGroup>
    </div>
  );
}

function IconsCollectionSettings({ state }: { state: IconsSettingsState }) {
  const collectionNameInputRef = useRef<HTMLInputElement | null>(null);
  const [editing, setEditing] = useState<
    { id: string; incarnation: string; initialName: string } | 'new' | null
  >(null);
  const [deleting, setDeleting] = useState<{
    id: string;
    incarnation: string;
    name: string;
  } | null>(null);
  const [name, setName] = useState('');
  const disabled = state.busy || !state.settings;
  const initialName = editing && editing !== 'new' ? editing.initialName : '';
  const hasUnsavedChanges = editing !== null && name.trim() !== initialName.trim();
  const saveCollection = async () => {
    if (!editing || !name.trim()) return;
    const saved =
      editing === 'new'
        ? await state.createCollection(name.trim())
        : await state.renameCollection(editing.id, editing.incarnation, name.trim());
    if (saved) {
      setEditing(null);
      setName('');
    }
  };
  return (
    <div className="space-y-3">
      <SettingsCollection
        title={translate('settings.editor.icons.collections')}
        ariaLabel={translate('settings.editor.icons.collections')}
        state={state.catalog ? 'ready' : state.error ? 'error' : 'loading'}
        emptyState={translate('settings.editor.icons.emptyCollections')}
        errorState={translate('settings.editor.icons.loadFailed')}
        items={(state.catalog?.collections ?? []).map((collection) => ({
          id: collection.id,
          title: collection.name,
          busy: state.busy,
          capabilities: { edit: true, delete: true },
        }))}
        addAction={{
          label: translate('settings.editor.icons.create'),
          disabled,
          onInvoke: () => {
            setEditing('new');
            setName('');
          },
        }}
        onAction={(action) => {
          const collection = state.catalog?.collections.find((item) => item.id === action.itemId);
          if (!collection) return;
          if (action.type === 'delete')
            setDeleting({
              id: collection.id,
              incarnation: collection.incarnation,
              name: collection.name,
            });
          if (action.type === 'edit') {
            setEditing({
              id: collection.id,
              incarnation: collection.incarnation,
              initialName: collection.name,
            });
            setName(collection.name);
          }
        }}
      />
      <SettingsEditorDialog
        isOpen={editing !== null}
        title={translate(
          editing === 'new' ? 'settings.editor.icons.create' : 'settings.editor.icons.rename'
        )}
        onClose={() => {
          setEditing(null);
          setName('');
        }}
        closeDisabled={state.busy}
        hasUnsavedChanges={hasUnsavedChanges}
        footerPlacement="content"
        width="440px"
      >
        {({ requestClose }) => (
          <>
            <ProductModalBody compact>
              <label className="grid gap-1 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
                {translate('settings.editor.icons.newCollection')}
                <div className="sniptale-text-value" data-framed="">
                  <ProductInput
                    ref={collectionNameInputRef}
                    autoFocus
                    className="w-full"
                    maxLength={120}
                    disabled={state.busy}
                    value={name}
                    aria-label={translate(
                      editing === 'new'
                        ? 'settings.editor.icons.newCollection'
                        : 'settings.editor.icons.rename'
                    )}
                    placeholder={translate('settings.editor.icons.newCollection')}
                    onChange={(event) => setName(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'Enter' && name.trim()) {
                        event.preventDefault();
                        void saveCollection();
                      }
                    }}
                  />
                  {!state.busy && name ? (
                    <InspectorFieldClear
                      label={translate(
                        editing === 'new'
                          ? 'settings.editor.icons.newCollection'
                          : 'settings.editor.icons.rename'
                      )}
                      target={collectionNameInputRef}
                    />
                  ) : null}
                </div>
              </label>
            </ProductModalBody>
            <ProductModalFooter compact>
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                disabled={state.busy}
                onClick={requestClose}
              >
                {translate('common.actions.cancel')}
              </ProductActionButton>
              <ProductActionButton
                compact
                tone="primary"
                type="button"
                disabled={state.busy || !name.trim()}
                onClick={() => void saveCollection()}
              >
                {translate(
                  editing === 'new' ? 'settings.editor.icons.create' : 'common.actions.save'
                )}
              </ProductActionButton>
            </ProductModalFooter>
          </>
        )}
      </SettingsEditorDialog>
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={state.busy}
        dialogClassName={settingsModalClassName}
        title={translate('settings.editor.icons.deleteCollectionTitle')}
        message={translate('settings.editor.icons.deleteCollectionMessage').replace(
          '{name}',
          deleting?.name ?? ''
        )}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting && (await state.removeCollection(deleting.id, deleting.incarnation))) {
            setDeleting(null);
          }
        }}
      />
    </div>
  );
}

function IconsPresetSettings({ state }: { state: IconsSettingsState }) {
  const [deleting, setDeleting] = useState<{
    id: string;
    incarnation: string;
    name: string;
  } | null>(null);
  return (
    <>
      <SettingsCollection
        title={translate('settings.editor.icons.presets')}
        ariaLabel={translate('settings.editor.icons.presets')}
        state={state.catalog ? 'ready' : state.error ? 'error' : 'loading'}
        emptyState={translate('settings.editor.icons.emptyPresets')}
        errorState={translate('settings.editor.icons.loadFailed')}
        items={(state.catalog?.presets ?? []).map((preset) => ({
          id: preset.id,
          title: preset.name,
          busy: state.busy,
          capabilities: { delete: true },
        }))}
        onAction={(action) => {
          if (action.type !== 'delete') return;
          const preset = state.catalog?.presets.find((item) => item.id === action.itemId);
          if (preset) {
            setDeleting({
              id: preset.id,
              incarnation: preset.incarnation,
              name: preset.name,
            });
          }
        }}
      />
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={state.busy}
        dialogClassName={settingsModalClassName}
        title={translate('settings.editor.icons.deletePresetTitle')}
        message={translate('settings.editor.icons.deletePresetMessage').replace(
          '{name}',
          deleting?.name ?? ''
        )}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting && (await state.removePreset(deleting.id, deleting.incarnation))) {
            setDeleting(null);
          }
        }}
      />
    </>
  );
}

export function IconsSettings() {
  const state = useIconsSettingsController();
  return (
    <section
      className={settingsSectionClassName}
      data-ui="settings.editor-resources.icons"
      aria-busy={state.busy}
    >
      <IconsSourceSettings state={state} />
      <IconsCollectionSettings state={state} />
      <IconsPresetSettings state={state} />
    </section>
  );
}
