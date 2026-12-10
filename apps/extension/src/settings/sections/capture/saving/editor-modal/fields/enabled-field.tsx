import type { Dispatch, SetStateAction } from 'react';

import { translate } from '../../../../../../platform/i18n';
import { SettingsStateChoice } from '../../../../../section-surface';

export function SavePresetEnabledField(props: {
  enabled: boolean;
  setEnabled: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <SettingsStateChoice
      label={translate('savePresets.editor.enabledLabel')}
      value={props.enabled}
      onChange={props.setEnabled}
    />
  );
}
