import { translate } from '../../../../platform/i18n';
import {
  settingsSectionClassName,
  SettingsSubpageTabs,
  useSettingsNavigationLock,
} from '../../../section-surface';
import { HighlighterSection } from './borders';
import { CalloutPresetCatalogSettings, useCalloutPresetCatalogController } from './callouts';
import { StepBadgePresetCatalogSettings, useStepBadgePresetCatalogController } from './numbering';
import { AnnotationTemplateTagsSettings } from './tags';

function CalloutsSection() {
  const controller = useCalloutPresetCatalogController();
  return (
    <section className={settingsSectionClassName} data-ui="settings.annotations.callouts">
      <CalloutPresetCatalogSettings controller={controller} />
    </section>
  );
}

function NumberingSection() {
  const controller = useStepBadgePresetCatalogController();
  return (
    <section className={settingsSectionClassName} data-ui="settings.annotations.numbering">
      <StepBadgePresetCatalogSettings controller={controller} />
    </section>
  );
}

export function AnnotationsSection(props: {
  onViewChange?: (view: string) => void;
  view?: string;
}) {
  const { locked: navigationLocked } = useSettingsNavigationLock();
  const view = ['callouts', 'numbering', 'tags'].includes(props.view ?? '')
    ? (props.view as 'callouts' | 'numbering' | 'tags')
    : 'borders';
  return (
    <div className="space-y-3">
      <SettingsSubpageTabs
        activeId={view}
        ariaLabel={translate('settings.navigation.annotations')}
        disabled={navigationLocked}
        items={[
          { id: 'borders', label: translate('settings.navigation.views.borders') },
          { id: 'callouts', label: translate('settings.navigation.views.callouts') },
          { id: 'numbering', label: translate('settings.navigation.views.numbering') },
          { id: 'tags', label: translate('settings.navigation.views.tags') },
        ]}
        onChange={props.onViewChange}
      />
      {view === 'tags' ? (
        <AnnotationTemplateTagsSettings />
      ) : view === 'callouts' ? (
        <CalloutsSection />
      ) : view === 'numbering' ? (
        <NumberingSection />
      ) : (
        <HighlighterSection />
      )}
    </div>
  );
}
