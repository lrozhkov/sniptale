import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  useGlTransitionCatalog,
  type GlCatalogItem,
} from '../../../../composition/gl-transition-presets/catalog';
import {
  deleteGlPresetCatalogEntry,
  setBuiltinGlTransitionEnabled,
  setGlPresetCatalogEnabled,
} from '../../../../composition/persistence/effect-bundles/gl-presets';
import {
  importEffectFiles,
  type EffectFileImportResult,
} from '../../../../composition/persistence/effect-bundles/import-files';
import { EFFECT_CATALOG_CHANGED_EVENT } from '../../../../features/video/project/effect-bundle/catalog/presets';
import { createGlTransitionSelection } from '../../../../features/video/project/transition/gl-catalog';
import { SearchField } from '../../../../ui/compact-inspector-controls';
import { EffectImportSummary } from '../../../../ui/effect-catalog-controls';
import { glTransitionLabel } from '../../../../ui/gl-transition-labels';
import { translate, useAppLocale, type AppLocale } from '../../../../platform/i18n';
import {
  SettingsCollection,
  settingsModalClassName,
  settingsSectionClassName,
  type SettingsCollectionItem,
} from '../../../section-surface';
import {
  settingsCollectionButtonClassName,
  settingsErrorClassName,
  settingsPendingControlClassName,
} from '../../../section-surface/classes';
import { GlTransitionPreview } from './gl-transition-preview';

const INITIAL_VISIBLE_TRANSITIONS = 24;
const TRANSITIONS_PAGE_SIZE = 48;

const INLINE_ACTION_BUTTON_CLASS_NAME = [
  settingsCollectionButtonClassName,
  'text-[var(--sniptale-color-text-muted)] hover:bg-[var(--sniptale-color-surface-hover)]',
  'focus-visible:outline-none focus-visible:ring-2',
  'focus-visible:ring-[var(--sniptale-color-focus-ring)] disabled:opacity-45',
].join(' ');

const INLINE_ALERT_CLASS_NAME = `${settingsErrorClassName} flex flex-wrap items-center justify-between gap-2`;

function resolveGlCatalogTitle(item: GlCatalogItem, locale: AppLocale): string {
  if (!item.builtin) return item.name;
  const selection = createGlTransitionSelection(item.transitionName);
  return selection ? glTransitionLabel(selection, locale) : item.name;
}

async function editTransition(item: GlCatalogItem, enabled?: boolean) {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | { effect(change: unknown): Promise<void> }
    | undefined;
  if (!connection) {
    if (enabled === undefined) return deleteGlPresetCatalogEntry(item.id);
    return item.builtin
      ? setBuiltinGlTransitionEnabled(item.transitionName, enabled)
      : setGlPresetCatalogEnabled(item.id, enabled);
  }
  if (item.builtin)
    return connection.effect({ action: 'builtin-transition', name: item.transitionName, enabled });
  if (!item.entry) throw Error('stale');
  const { id, createdAt, sourceSha256 } = item.entry;
  return connection.effect({
    id,
    sourceSha256,
    createdAt,
    ...(enabled === undefined
      ? { action: 'delete-transition' }
      : { action: 'transition', enabled }),
  });
}

export function GlCatalogSettings() {
  const locale = useAppLocale();
  const catalog = useGlTransitionCatalog(),
    input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(''),
    [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_TRANSITIONS),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [results, setResults] = useState<EffectFileImportResult[]>([]);
  const [deleting, setDeleting] = useState<GlCatalogItem | null>(null);
  const pending = useRef(false);
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await operation();
      await catalog.reload();
      window.dispatchEvent(new Event(EFFECT_CATALOG_CHANGED_EVENT));
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const hasQuery = query.trim().length > 0;
  const filteredItems: SettingsCollectionItem[] = catalog.items
    .map((item) => ({
      item,
      displayTitle: resolveGlCatalogTitle(item, locale),
    }))
    .filter(({ item, displayTitle }) =>
      `${displayTitle} ${item.name} ${item.transitionName}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase())
    )
    .map(({ item, displayTitle }) => ({
      id: item.id,
      title: displayTitle,
      meta: item.builtin ? undefined : item.transitionName,
      enabled: item.enabled,
      isBuiltIn: item.builtin,
      ...(item.status === 'ready'
        ? {
            previewVariant: 'image' as const,
            preview: <GlTransitionPreview selection={item.selection} />,
          }
        : {}),
      busy,
      capabilities: { toggle: item.status === 'ready', delete: !item.builtin },
      ...(item.status === 'unsupported'
        ? {
            badges: [
              {
                id: 'unsupported',
                label: translate('videoEditor.effectsLibrary.presetUnavailable'),
                tone: 'warning' as const,
              },
            ],
            footer: (
              <span className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                {translate('videoEditor.effectsLibrary.glUnavailable')}
              </span>
            ),
          }
        : {}),
      actions: item.entry ? (
        <ContentToolbarButton
          tone="utility"
          type="button"
          className={[INLINE_ACTION_BUTTON_CLASS_NAME, busy ? settingsPendingControlClassName : '']
            .filter(Boolean)
            .join(' ')}
          disabled={busy}
          aria-label={translate('videoEditor.effectsLibrary.glDownloadPreset')}
          title={translate('videoEditor.effectsLibrary.glDownloadPreset')}
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([item.entry!.source], { type: 'application/json' })
            );
            try {
              const link = document.createElement('a');
              link.href = url;
              link.download = `${item.id}.sniptale-gl-preset.json`;
              link.click();
            } finally {
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
          }}
        >
          <Download size={14} />
        </ContentToolbarButton>
      ) : undefined,
    }));
  const customCount = filteredItems.filter((item) => !item.isBuiltIn).length;
  const effectiveVisibleCount = Math.max(visibleCount, customCount + INITIAL_VISIBLE_TRANSITIONS);
  const items = hasQuery ? filteredItems : filteredItems.slice(0, effectiveVisibleCount);
  const remainingCount = hasQuery ? 0 : Math.max(0, filteredItems.length - items.length);
  return (
    <section
      className={`${settingsSectionClassName} w-full max-w-[960px]`}
      data-ui="settings.gl-transitions"
    >
      <input
        ref={input}
        className="sr-only"
        type="file"
        multiple
        aria-label={translate('videoEditor.effectsLibrary.importMany')}
        accept={[
          '.json',
          '.lottie',
          '.sniptale-animation.json',
          '.sniptale-animations.zip',
          '.sniptale-gl-preset.json',
          'application/json',
          'application/zip',
        ].join(',')}
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (files.length)
            void run(async () => {
              setResults(await importEffectFiles(files));
            });
        }}
      />
      {failed || (catalog.error && catalog.items.length > 0) ? (
        <div role="alert" className={INLINE_ALERT_CLASS_NAME}>
          <p>
            {translate(
              failed
                ? 'videoEditor.effectsLibrary.updateFailed'
                : 'videoEditor.effectsLibrary.catalogLoadFailed'
            )}
          </p>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={busy}
            onClick={() => {
              setFailed(false);
              void catalog.reload();
            }}
          >
            {translate('common.actions.retry')}
          </ProductActionButton>
        </div>
      ) : null}
      <EffectImportSummary results={results} />
      <SettingsCollection
        ariaLabel={translate('videoEditor.effectsLibrary.glCatalog')}
        state={
          catalog.loading && catalog.items.length === 0
            ? 'loading'
            : catalog.error && catalog.items.length === 0
              ? 'error'
              : 'ready'
        }
        items={items}
        toolbarControls={
          <div className="w-full max-w-[280px]" data-ui="effect-catalog.filters">
            <SearchField
              dataUi="effect-catalog.search"
              label={translate('videoEditor.effectsLibrary.searchPlaceholder')}
              placeholder={translate('videoEditor.effectsLibrary.searchPlaceholder')}
              value={query}
              onChange={setQuery}
            />
          </div>
        }
        addAction={{
          label: translate('videoEditor.effectsLibrary.importMany'),
          disabled: busy,
          onInvoke: () => input.current?.click(),
        }}
        emptyState={
          catalog.items.length > 0 ? (
            <div className="flex flex-col items-center gap-2">
              <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
                {translate('videoEditor.effectsLibrary.noSearchResults')}
              </p>
              {hasQuery ? (
                <ProductActionButton
                  compact
                  tone="secondary"
                  type="button"
                  onClick={() => setQuery('')}
                >
                  {translate('highlighter.templateTags.clearSearch')}
                </ProductActionButton>
              ) : null}
            </div>
          ) : (
            translate('videoEditor.effectsLibrary.noImportedPacks')
          )
        }
        errorState={
          <div className="flex flex-col items-center gap-2">
            <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
              {translate('videoEditor.effectsLibrary.catalogLoadFailed')}
            </p>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={busy}
              onClick={() => void catalog.reload()}
            >
              {translate('common.actions.retry')}
            </ProductActionButton>
          </div>
        }
        onAction={(action) => {
          const item = catalog.items.find((item) => item.id === action.itemId);
          if (!item) return;
          if (action.type === 'delete' && !item.builtin) setDeleting(item);
          if (action.type === 'toggle' && item.status === 'ready')
            void run(() => editTransition(item, action.nextChecked));
        }}
      />
      {remainingCount > 0 ? (
        <div className="flex justify-center">
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className="w-auto"
            onClick={() =>
              setVisibleCount(
                (current) => Math.max(current, effectiveVisibleCount) + TRANSITIONS_PAGE_SIZE
              )
            }
          >
            {`${translate('settings.editor.backgrounds.showMore')} (${remainingCount})`}
          </ProductActionButton>
        </div>
      ) : null}
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={busy}
        dialogClassName={settingsModalClassName}
        title={translate('videoEditor.effectsLibrary.removeConfirm').replace(
          '{name}',
          deleting?.name ?? ''
        )}
        message={translate('videoEditor.effectsLibrary.removeHelp')}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting && (await run(() => editTransition(deleting)))) setDeleting(null);
        }}
      />
    </section>
  );
}
