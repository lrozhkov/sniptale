import { translate } from '../../../../../platform/i18n';
import {
  settingsCompactWorkbenchClassName,
  SettingsGroup,
  settingsSectionClassName,
} from '../../../../section-surface';
import { ImageSettingsSectionFormat } from './format';
import { ImageSettingsSectionQuality } from './quality';
import type { useImageSettingsSection } from './controller';
import { FullPageQualitySettings } from './full-page-quality';

export function ImageSettingsSectionContent({
  state,
}: {
  state: ReturnType<typeof useImageSettingsSection>;
}) {
  return (
    <div
      data-ui="settings.image.workbench"
      className={`${settingsSectionClassName} ${settingsCompactWorkbenchClassName}`}
    >
      <SettingsGroup title={translate('imageSettings.section.standardTitle')}>
        <ImageSettingsSectionFormat state={state} />
        <ImageSettingsSectionQuality state={state} />
      </SettingsGroup>
      <FullPageQualitySettings state={state} />
    </div>
  );
}
