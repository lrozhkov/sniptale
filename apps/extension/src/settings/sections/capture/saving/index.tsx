import type { SettingsQueueFilter } from '../../../../platform/navigation/extension-pages/settings-route/codec';
import { SyncConnectionSection } from './sync-connection';
import { SyncQueueSection } from './sync-queue';
import { SyncCacheSection } from './sync-cache';
import { FilenameRulesSettings } from './filename-rules';
import { useSavePresetsSection } from './state/controller';
import { SavePresetsSectionContent } from './surface/content';
import { translate } from '../../../../platform/i18n';
import { SettingsSubpageTabs } from '../../../section-surface';
import { StorageDraftsSection } from '../storage-drafts';

export function SavePresetsSection(props: {
  onViewChange?: (view: string) => void;
  view?: string;
  queueFilter?: SettingsQueueFilter;
  onQueueFilterChange?: (filter: SettingsQueueFilter) => void;
}) {
  const savePresetsSection = useSavePresetsSection();
  const { editingPreset, ...contentProps } = savePresetsSection;
  const view =
    props.view === 'connection' ||
    props.view === 'queue' ||
    props.view === 'templates' ||
    props.view === 'storage' ||
    props.view === 'files' ||
    props.view === 'drafts'
      ? props.view
      : 'files';

  return (
    <div className="space-y-4">
      <SettingsSubpageTabs
        activeId={view}
        ariaLabel={translate('settings.navigation.saving')}
        items={[
          { id: 'files', label: translate('settings.navigation.views.files') },
          {
            id: 'templates',
            label: translate('settings.navigation.views.folderTemplates'),
          },
          { id: 'drafts', label: translate('settings.navigation.views.drafts') },
          { id: 'storage', label: translate('settings.navigation.views.storage') },
          { id: 'connection', label: translate('settings.syncConnection.title') },
          { id: 'queue', label: translate('settings.syncQueue.title') },
        ]}
        onChange={props.onViewChange}
      />
      {view === 'templates' ? (
        <SavePresetsSectionContent
          {...contentProps}
          onMoveBefore={savePresetsSection.handleMoveBefore}
          view="templates"
          {...(editingPreset === undefined ? {} : { editingPreset })}
        />
      ) : null}
      {view === 'files' ? (
        <div className="space-y-4">
          <SavePresetsSectionContent
            {...contentProps}
            onMoveBefore={savePresetsSection.handleMoveBefore}
            view="files"
            {...(editingPreset === undefined ? {} : { editingPreset })}
          />
          <FilenameRulesSettings />
        </div>
      ) : null}
      {view === 'drafts' ? <StorageDraftsSection view="drafts" /> : null}
      {view === 'storage' ? (
        <div className="space-y-4">
          <StorageDraftsSection view="storage" />
          <SyncCacheSection />
        </div>
      ) : null}
      {view === 'connection' ? <SyncConnectionSection /> : null}
      {view === 'queue' ? (
        <SyncQueueSection
          {...(props.queueFilter === undefined ? {} : { filter: props.queueFilter })}
          {...(props.onQueueFilterChange === undefined
            ? {}
            : { onFilterChange: props.onQueueFilterChange })}
        />
      ) : null}
    </div>
  );
}
