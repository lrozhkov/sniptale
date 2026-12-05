import { IconsSettings } from './icons/view';
import { BackgroundPresetsSettings } from './backgrounds/view';
import { translate } from '../../../../platform/i18n';
import { SettingsSubpageTabs, useSettingsNavigationLock } from '../../../section-surface';
import { PalettesSettings } from './palettes/view';
import { SurfaceStylePresetsSettings } from './surface-styles/view';
import { GradientPresetsSettings } from './gradients/view';

export function EditorResourcesContent(props: {
  onViewChange?: (view: string) => void;
  view?: string;
}) {
  const { locked: navigationLocked } = useSettingsNavigationLock();
  const view =
    props.view === 'icons' ||
    props.view === 'surfaces' ||
    props.view === 'gradients' ||
    props.view === 'backgrounds'
      ? props.view
      : 'palettes';
  return (
    <div className="space-y-3">
      <SettingsSubpageTabs
        activeId={view}
        ariaLabel={translate('settings.navigation.editorResources')}
        disabled={navigationLocked}
        items={[
          { id: 'palettes', label: translate('settings.navigation.views.palettes') },
          { id: 'surfaces', label: translate('settings.navigation.views.surfaces') },
          { id: 'gradients', label: translate('settings.navigation.views.gradients') },
          { id: 'backgrounds', label: translate('settings.navigation.views.backgrounds') },
          { id: 'icons', label: translate('settings.navigation.views.icons') },
        ]}
        onChange={props.onViewChange}
      />
      {view === 'icons' ? (
        <IconsSettings />
      ) : view === 'backgrounds' ? (
        <BackgroundPresetsSettings />
      ) : view === 'surfaces' ? (
        <SurfaceStylePresetsSettings />
      ) : view === 'gradients' ? (
        <GradientPresetsSettings />
      ) : (
        <PalettesSettings />
      )}
    </div>
  );
}
