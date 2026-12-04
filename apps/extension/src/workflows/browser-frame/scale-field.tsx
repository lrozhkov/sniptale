import type { WindowHeaderScaleMode } from '@sniptale/runtime-contracts/window-header';
import { translate, useAppLocale } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';

export function WindowHeaderScaleField({
  value,
  onChange,
}: {
  value?: WindowHeaderScaleMode | undefined;
  onChange: (mode: WindowHeaderScaleMode) => void;
}) {
  useAppLocale();
  return (
    <SelectField<WindowHeaderScaleMode>
      label={translate('windowHeader.scale')}
      options={[
        { value: 'auto', label: translate('windowHeader.scaleAuto') },
        { value: 'original', label: translate('windowHeader.scaleOriginal') },
      ]}
      value={value ?? 'auto'}
      onChange={onChange}
    />
  );
}
