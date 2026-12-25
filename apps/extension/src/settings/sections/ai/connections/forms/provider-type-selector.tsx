import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { translate } from '../../../../../platform/i18n';

export interface ProviderTypeOption<T extends string = string> {
  value: T;
  label: string;
}

interface ProviderTypeSelectorProps<T extends string = string> {
  ariaLabel: string;
  disabled?: boolean;
  onChange: (value: T) => void;
  options: readonly ProviderTypeOption<T>[];
  value: T;
}

export function ProviderTypeSelector<T extends string>(props: ProviderTypeSelectorProps<T>) {
  const searchLabel = translate('settings.aiProviders.providerSearchPlaceholder');
  return (
    <ProductSelect
      aria-label={props.ariaLabel}
      dataUi="settings.ai-provider.type-trigger"
      menuClassName="!max-h-[min(280px,calc(100dvh-16px))]"
      searchable
      searchPlaceholder={searchLabel}
      searchAriaLabel={searchLabel}
      searchEmptyLabel={translate('settings.aiProviders.providerSearchEmpty')}
      renderSearchClear={(target) => (
        <InspectorFieldClear
          label={searchLabel}
          clearLabel={translate('settings.aiProviders.providerSearchClear')}
          target={target}
        />
      )}
      value={props.value}
      onChange={props.onChange}
      disabled={props.disabled ?? false}
      options={props.options}
    />
  );
}
