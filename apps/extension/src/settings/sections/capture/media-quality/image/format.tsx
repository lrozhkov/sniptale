import { translate } from '../../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import { FORMAT_OPTIONS } from './constants';
import { SettingsControlRow } from '../../../../section-surface';
import type { useImageSettingsSection } from './controller';

export function ImageSettingsSectionFormat({
  state,
}: {
  state: ReturnType<typeof useImageSettingsSection>;
}) {
  return (
    <SettingsControlRow label={translate('imageSettings.section.formatLabel')}>
      <CompactSegmentedSelector
        ariaLabel={translate('imageSettings.section.formatLabel')}
        columns={3}
        value={state.imageFormat}
        options={FORMAT_OPTIONS.map((option) => ({
          value: option.value,
          label: translate(option.labelKey),
        }))}
        onChange={state.handleFormatChange}
      />
    </SettingsControlRow>
  );
}
