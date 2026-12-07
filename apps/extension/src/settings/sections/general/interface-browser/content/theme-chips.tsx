import { translate } from '../../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import type { AppearanceSectionState } from './types';

export function ThemeChips({ state }: { state: AppearanceSectionState }) {
  return (
    <CompactSegmentedSelector
      ariaLabel={translate('settings.appearance.themeModeLabel', state.locale)}
      columns={3}
      value={state.preference}
      options={state.themeOptions.map((option) => ({
        value: option.value,
        label: option.label,
        description: option.description,
      }))}
      onChange={state.setPreference}
    />
  );
}
