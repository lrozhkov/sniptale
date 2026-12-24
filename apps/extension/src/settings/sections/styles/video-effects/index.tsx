import { AnimationSlotMappingDialog } from './slot-mapping-dialog';
import { AudioPresetsSettings } from '../editor-resources/audio/view';
import { GlCatalogSettings } from './gl-catalog';
import { SettingsSubpageTabs, useSettingsNavigationLock } from '../../../section-surface';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Download } from 'lucide-react';
import { resolveEffectLocaleText } from '@sniptale/runtime-contracts/effect-controls';
import {
  EffectCatalogPreview,
  EffectCatalogPreviewProvider,
} from '../../../../ui/effect-catalog-preview';
import { useRef, useState } from 'react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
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
import { EffectImportSummary } from '../../../../ui/effect-catalog-controls';
import { CompactSelect, SearchField } from '../../../../ui/compact-inspector-controls';
import {
  describeCatalogDocument,
  getEffectCatalogThemes,
  queryEffectCatalog,
  type EffectCatalogFilter,
  type EffectCatalogTheme,
} from '../../../../features/video/project/effect-bundle/catalog/query';
import { EFFECT_CATALOG_CHANGED_EVENT } from '../../../../features/video/project/effect-bundle/catalog/presets';
import { translate, useAppLocale, type AppLocale } from '../../../../platform/i18n';
import { useVideoEffectsSettings } from './controller';

interface EffectSettingsItem extends SettingsCollectionItem {
  packId: string;
  packName: string;
  documentId?: string;
}

const INLINE_ACTION_BUTTON_CLASS_NAME = [
  settingsCollectionButtonClassName,
  'text-[var(--sniptale-color-text-muted)] hover:bg-[var(--sniptale-color-surface-hover)]',
  'focus-visible:outline-none focus-visible:ring-2',
  'focus-visible:ring-[var(--sniptale-color-focus-ring)] disabled:opacity-45',
].join(' ');

const INLINE_ALERT_CLASS_NAME = `${settingsErrorClassName} flex flex-wrap items-center justify-between gap-2`;

type VideoEffectsView = 'animation' | 'transition' | 'audio';

function normalizeVideoEffectsView(view?: string): VideoEffectsView {
  if (view === 'transition' || view === 'audio') return view;
  return 'animation';
}

export function VideoEffectsSection(
  props: {
    onViewChange?: (view: string) => void;
    view?: string;
  } = {}
) {
  useAppLocale();
  const { locked: navigationLocked } = useSettingsNavigationLock();
  const [uncontrolledView, setUncontrolledView] = useState<VideoEffectsView>('animation');
  const activeView =
    props.view !== undefined ? normalizeVideoEffectsView(props.view) : uncontrolledView;

  const handleViewChange = (next: string) => {
    if (navigationLocked) return;
    const nextView = normalizeVideoEffectsView(next);
    if (props.onViewChange) {
      props.onViewChange(nextView);
      return;
    }
    if (props.view === undefined) {
      setUncontrolledView(nextView);
    }
  };

  return (
    <div className="space-y-3">
      <SettingsSubpageTabs
        activeId={activeView}
        ariaLabel={translate('settings.navigation.videoEffects')}
        disabled={navigationLocked}
        items={[
          { id: 'animation', label: translate('videoEditor.effectsLibrary.lottieCatalog') },
          { id: 'transition', label: translate('videoEditor.effectsLibrary.glCatalog') },
          { id: 'audio', label: translate('settings.navigation.views.audio') },
        ]}
        onChange={handleViewChange}
      />
      {activeView === 'transition' ? (
        <GlCatalogSettings />
      ) : activeView === 'audio' ? (
        <AudioPresetsSettings />
      ) : (
        <AnimationEffectsSection />
      )}
    </div>
  );
}

type AnimationCatalogFilter = Pick<EffectCatalogFilter, 'query' | 'theme'>;

function AnimationEffectsSection() {
  const locale = useAppLocale();
  const controller = useVideoEffectsSettings();
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<AnimationCatalogFilter>({
    query: '',
    theme: 'all',
  });
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const { themes, effectiveFilter, items } = resolveCollectionView(controller, filter, locale);
  const hasActiveFilter =
    effectiveFilter.query.trim().length > 0 || effectiveFilter.theme !== 'all';
  return (
    <EffectCatalogPreviewProvider>
      <section
        className={`${settingsSectionClassName} w-full max-w-[960px]`}
        data-ui="settings.video-effects"
      >
        <EffectFileInput
          inputRef={input}
          busy={controller.busy}
          onImport={controller.importFiles}
        />
        {!controller.mapping && controller.error && controller.entries.length > 0 ? (
          <div role="alert" className={INLINE_ALERT_CLASS_NAME}>
            <p className="m-0">{controller.error}</p>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={controller.busy}
              onClick={() => window.dispatchEvent(new Event(EFFECT_CATALOG_CHANGED_EVENT))}
            >
              {translate('common.actions.retry')}
            </ProductActionButton>
          </div>
        ) : null}
        <EffectImportSummary results={controller.results} />
        <SettingsCollection
          ariaLabel={translate('settings.navigation.videoEffects')}
          state={
            controller.loading
              ? 'loading'
              : controller.error && controller.entries.length === 0
                ? 'error'
                : 'ready'
          }
          errorState={
            controller.error ? (
              <div className="flex flex-col items-center gap-2">
                <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
                  {controller.error}
                </p>
                <ProductActionButton
                  compact
                  tone="secondary"
                  type="button"
                  disabled={controller.busy}
                  onClick={() => window.dispatchEvent(new Event(EFFECT_CATALOG_CHANGED_EVENT))}
                >
                  {translate('common.actions.retry')}
                </ProductActionButton>
              </div>
            ) : undefined
          }
          items={items}
          toolbarControls={
            <AnimationCatalogFilterBar
              themes={themes}
              filter={effectiveFilter}
              onChange={setFilter}
            />
          }
          addAction={{
            label: translate('videoEditor.effectsLibrary.importMany'),
            disabled: controller.busy,
            onInvoke: () => input.current?.click(),
          }}
          emptyState={
            controller.entries.length > 0 ? (
              <div className="flex flex-col items-center gap-2">
                <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
                  {translate('videoEditor.effectsLibrary.noSearchResults')}
                </p>
                {hasActiveFilter ? (
                  <ProductActionButton
                    compact
                    tone="secondary"
                    type="button"
                    onClick={() => setFilter({ query: '', theme: 'all' })}
                  >
                    {translate('highlighter.templateTags.clearFilter')}
                  </ProductActionButton>
                ) : null}
              </div>
            ) : (
              translate('videoEditor.effectsLibrary.noImportedPacks')
            )
          }
          onAction={(action) => {
            const item = items.find((item) => item.id === action.itemId);
            if (!item) return;
            if (action.type === 'toggle' && item.documentId)
              void controller.toggle(item.packId, item.documentId, action.nextChecked);
            if (action.type === 'edit' && item.documentId)
              void controller.configure(
                item.packId,
                item.documentId,
                document.activeElement instanceof HTMLElement ? document.activeElement : null
              );
            if (action.type === 'delete') setDeleting({ id: item.packId, name: item.packName });
          }}
        />
        {controller.mapping ? (
          <AnimationSlotMappingDialog
            key={controller.mapping.copyId}
            template={controller.mapping.template}
            copyId={controller.mapping.copyId}
            anchor={controller.mapping.anchor}
            busy={controller.busy}
            error={controller.error}
            onCancel={controller.closeMapping}
            onSave={controller.saveMapping}
          />
        ) : null}
        <ProductConfirmDialog
          isOpen={deleting !== null}
          isLoading={controller.busy}
          dialogClassName={settingsModalClassName}
          title={translate('videoEditor.effectsLibrary.removeConfirm').replace(
            '{name}',
            deleting?.name ?? ''
          )}
          message={translate('videoEditor.effectsLibrary.removePackHelp')}
          confirmText={translate('common.actions.delete')}
          cancelText={translate('common.actions.cancel')}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            if (deleting && (await controller.remove(deleting.id))) setDeleting(null);
          }}
        />
      </section>
    </EffectCatalogPreviewProvider>
  );
}

function AnimationCatalogFilterBar({
  themes,
  filter,
  onChange,
}: {
  themes: readonly EffectCatalogTheme[];
  filter: AnimationCatalogFilter;
  onChange: (next: AnimationCatalogFilter) => void;
}) {
  return (
    <div
      className="flex w-full min-w-0 flex-wrap items-center gap-2"
      data-ui="effect-catalog.filters"
    >
      <div className="min-w-[200px] max-w-[280px] flex-1">
        <SearchField
          dataUi="effect-catalog.search"
          label={translate('videoEditor.effectsLibrary.searchPlaceholder')}
          placeholder={translate('videoEditor.effectsLibrary.searchPlaceholder')}
          value={filter.query}
          onChange={(query) => onChange({ ...filter, query })}
        />
      </div>
      {themes.length > 0 ? (
        <div className="w-[180px] max-w-full shrink-0">
          <CompactSelect
            aria-label={translate('videoEditor.effectsLibrary.theme')}
            value={themes.some((theme) => theme.value === filter.theme) ? filter.theme : 'all'}
            options={[
              { value: 'all', label: translate('videoEditor.effectsLibrary.allThemes') },
              ...themes,
            ]}
            onChange={(theme) => onChange({ ...filter, theme })}
          />
        </div>
      ) : null}
    </div>
  );
}

function resolveCollectionView(
  controller: ReturnType<typeof useVideoEffectsSettings>,
  filter: AnimationCatalogFilter,
  locale: AppLocale
) {
  const themes = getEffectCatalogThemes(
    controller.entries.flatMap((entry) => (entry.status === 'ready' ? [entry.entry] : [])),
    locale,
    { includeDisabled: true }
  );
  const effectiveFilter: AnimationCatalogFilter = {
    ...filter,
    theme: themes.some((theme) => theme.value === filter.theme) ? filter.theme : 'all',
  };
  const items = buildCollectionItems(controller, effectiveFilter, locale);
  return { themes, effectiveFilter, items };
}

function buildCollectionItems(
  controller: Pick<ReturnType<typeof useVideoEffectsSettings>, 'entries' | 'busy' | 'download'>,
  filter: AnimationCatalogFilter,
  locale: AppLocale
): EffectSettingsItem[] {
  return controller.entries.flatMap<EffectSettingsItem>((entry) => {
    if (entry.status === 'invalid')
      return [
        {
          id: entry.packId,
          packId: entry.packId,
          packName: entry.packId,
          title: translate('videoEditor.effectsLibrary.invalidPack'),
          meta: entry.packId,
          badges: [
            {
              id: 'invalid',
              label: translate('videoEditor.effectsLibrary.presetUnavailable'),
              tone: 'warning',
            },
          ],
          footer: (
            <span className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
              {translate('videoEditor.effectsLibrary.invalidPackDescription')}
            </span>
          ),
          capabilities: { delete: true },
          busy: controller.busy,
        },
      ];
    const packName = resolveEffectLocaleText(entry.label, locale);
    const matches = queryEffectCatalog(entry.entry, { ...filter, kind: 'all' }, locale, {
      includeDisabled: true,
    });
    const seen = new Set<string>();
    const documents = matches.filter((document) => {
      if (seen.has(document.id)) return false;
      seen.add(document.id);
      return true;
    });
    return documents.map((document) => {
      const metadata = describeCatalogDocument(document, locale);
      const meta =
        entry.source === 'builtin'
          ? metadata.themeLabel || undefined
          : metadata.themeLabel && metadata.themeLabel !== packName
            ? `${metadata.themeLabel} · ${packName}`
            : metadata.themeLabel || packName;
      return {
        id: `${entry.packId}/${document.id}`,
        packId: entry.packId,
        packName,
        documentId: document.id,
        title: metadata.label,
        enabled: document.enabled ?? entry.enabled,
        isBuiltIn: entry.source === 'builtin',
        previewVariant: 'image' as const,
        preview: <EffectCatalogPreview catalog={entry.entry} document={document} />,
        busy: controller.busy,
        meta,
        capabilities: {
          toggle: true,
          edit: entry.source !== 'builtin',
          delete: entry.source !== 'builtin',
        },
        actions:
          entry.source !== 'builtin' && document.kind === 'standalone' ? (
            <ContentToolbarButton
              tone="utility"
              type="button"
              className={[
                INLINE_ACTION_BUTTON_CLASS_NAME,
                controller.busy ? settingsPendingControlClassName : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-label={translate('videoEditor.effectsLibrary.downloadPack')}
              title={translate('videoEditor.effectsLibrary.downloadPack')}
              disabled={controller.busy}
              data-collection-inline-action="download"
              onClick={() => void controller.download(entry.packId)}
            >
              <Download size={14} />
            </ContentToolbarButton>
          ) : undefined,
      };
    });
  });
}

function EffectFileInput(props: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  busy: boolean;
  onImport: (files: readonly File[]) => Promise<boolean>;
}) {
  return (
    <input
      ref={props.inputRef}
      type="file"
      multiple
      aria-label={translate('videoEditor.effectsLibrary.importMany')}
      className="sr-only"
      accept=".json,.lottie,.sniptale-animation.json,.sniptale-animations.zip,application/json,application/zip"
      disabled={props.busy}
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) void props.onImport(files);
      }}
    />
  );
}
