import { movePresetOrder } from '../preset-order';
import { ResourcePresetNameField } from '../preset-name-field';
import { useRef, useState } from 'react';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import { useBackgroundCatalog } from '../../../../../composition/background-resources/catalog';
import { BackgroundImagePicker } from '../../../../../composition/background-resources/picker';
import { BackgroundLibraryThumbnail } from '../../../../../composition/background-resources/library';
import {
  SettingsCollection,
  SettingsEditorDialog,
  settingsModalClassName,
  settingsSectionClassName,
  type SettingsCollectionItem,
} from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';

export function BackgroundPresetsSettings() {
  const catalog = useBackgroundCatalog();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; initialName: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (operation: () => Promise<void>) => {
    if (busy) return false;
    setBusy(true);
    setFailed(false);
    try {
      await operation();
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const closeDialog = () => {
    setFailed(false);
    setAdding(false);
    setRenaming(null);
  };
  const saveRename = async () => {
    if (!renaming || !name.trim() || !hasUnsavedChanges) return;
    if (await run(() => catalog.edit({ type: 'rename', id: renaming.id, name: name.trim() }))) {
      setRenaming(null);
    }
  };
  const hasUnsavedChanges = adding
    ? name.trim().length > 0
    : renaming !== null && name.trim() !== renaming.initialName;
  const items: SettingsCollectionItem[] = catalog.presets.map((item) => ({
    id: item.id,
    title: item.name,
    enabled: item.enabled,
    busy,
    isBuiltIn: item.bundled,
    ...(item.available
      ? {}
      : {
          badges: [
            {
              id: 'unavailable',
              label: translate('settings.editor.backgrounds.unavailable'),
              tone: 'warning' as const,
            },
          ],
        }),
    previewVariant: 'image' as const,
    preview: item.url ? (
      <img src={item.url} alt="" className="h-full w-full object-cover" />
    ) : item.mediaId ? (
      <BackgroundLibraryThumbnail mediaId={item.mediaId} />
    ) : undefined,
    capabilities: { edit: !item.bundled, delete: !item.bundled, reorder: true, toggle: true },
  }));
  const dialogOpen = adding || renaming !== null;
  return (
    <section className={settingsSectionClassName} data-ui="settings.editor-resources.backgrounds">
      {((failed && !dialogOpen) || (catalog.status === 'failed' && catalog.presets.length > 0)) && (
        <div role="alert" className={settingsErrorClassName}>
          {translate('settings.editor.backgrounds.failed')}
        </div>
      )}
      <SettingsCollection
        ariaLabel={translate('settings.editor.backgrounds.title')}
        emptyState={translate('settings.editor.backgrounds.empty')}
        errorState={translate('settings.editor.backgrounds.failed')}
        items={items}
        state={
          catalog.status === 'ready' || (catalog.status === 'failed' && catalog.presets.length > 0)
            ? 'ready'
            : catalog.status === 'failed'
              ? 'error'
              : 'loading'
        }
        addAction={{
          label: translate('settings.editor.backgrounds.add'),
          disabled: busy,
          onInvoke: () => {
            setFailed(false);
            setName('');
            setRenaming(null);
            setAdding(true);
          },
        }}
        onAction={(action) => {
          const target = catalog.presets.find((p) => p.id === action.itemId);
          if (action.type === 'toggle')
            void run(() => catalog.edit({ type: 'toggle', id: action.itemId }));
          if (action.type === 'delete' && target) {
            setFailed(false);
            setDeleting({ id: target.id, name: target.name });
          }
          if (action.type === 'edit' && target) {
            setFailed(false);
            setAdding(false);
            setRenaming({ id: target.id, initialName: target.name });
            setName(target.name);
          }
        }}
        onMove={(intent) => {
          const ids = movePresetOrder(catalog.presets, intent);
          if (!ids) return;
          return run(() => catalog.edit({ type: 'reorder', ids }));
        }}
      />
      <SettingsEditorDialog
        isOpen={dialogOpen}
        title={translate(
          adding ? 'settings.editor.backgrounds.add' : 'settings.editor.backgrounds.rename'
        )}
        onClose={closeDialog}
        closeDisabled={busy}
        hasUnsavedChanges={hasUnsavedChanges}
        footerPlacement="content"
        width="480px"
        scrollable
      >
        {({ requestClose }) => (
          <>
            <ProductModalBody compact>
              {failed ? (
                <div role="alert" className={`${settingsErrorClassName} mb-3`}>
                  {translate('settings.editor.backgrounds.failed')}
                </div>
              ) : null}
              <ResourcePresetNameField
                inputRef={nameInputRef}
                label={translate('settings.editor.backgrounds.name')}
                autoFocus={!adding}
                maxLength={120}
                disabled={busy}
                value={name}
                onChange={(nextName) => {
                  setName(nextName);
                  setFailed(false);
                }}
                onKeyDown={(event) => {
                  if (
                    renaming &&
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing &&
                    name.trim() &&
                    hasUnsavedChanges
                  ) {
                    event.preventDefault();
                    void saveRename();
                  }
                }}
              />
              {adding ? (
                <div className="mt-3 space-y-2 [&>[data-ui='background.image.picker']>div>button]:!border">
                  <BackgroundImagePicker
                    showPresets={false}
                    pending={busy}
                    onSelect={async (image) => {
                      if (await run(() => catalog.add(image, name.trim() || undefined))) {
                        setAdding(false);
                      }
                    }}
                  />
                  <p className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                    {translate('settings.editor.backgrounds.formats')}
                  </p>
                </div>
              ) : null}
            </ProductModalBody>
            <ProductModalFooter compact>
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                disabled={busy}
                onClick={requestClose}
              >
                {translate('common.actions.cancel')}
              </ProductActionButton>
              {renaming ? (
                <ProductActionButton
                  compact
                  tone="primary"
                  type="button"
                  disabled={busy || !name.trim() || !hasUnsavedChanges}
                  onClick={() => void saveRename()}
                >
                  {translate('common.actions.save')}
                </ProductActionButton>
              ) : null}
            </ProductModalFooter>
          </>
        )}
      </SettingsEditorDialog>
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={busy}
        dialogClassName={settingsModalClassName}
        title={`${translate('common.actions.delete')}: ${deleting?.name ?? ''}`}
        message={translate('settings.editor.backgrounds.libraryNote')}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => {
          setFailed(false);
          setDeleting(null);
        }}
        onConfirm={async () => {
          if (!deleting) return;
          if (await run(() => catalog.edit({ type: 'remove', id: deleting.id }))) {
            setDeleting(null);
          }
        }}
      />
    </section>
  );
}
