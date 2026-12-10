import { Plus } from 'lucide-react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import { SettingsControlRow, SettingsGroup } from '../../../../section-surface';
import type { SavePresetDefaultField } from '../state/types';

function SettingsSelectRow<T extends string>(props: {
  addDisabled?: boolean;
  addField?: SavePresetDefaultField;
  disabled: boolean;
  description?: string;
  label: string;
  onAddPreset?: () => void;
  onChange: (value: T) => Promise<void>;
  options: { value: T; label: string }[];
  value: T;
}) {
  const addLabel = `${translate('savePresets.section.addButton')}: ${props.label}`;

  return (
    <SettingsControlRow
      label={props.label}
      description={props.description}
      {...(props.onAddPreset ? { className: 'group/preset-row' } : {})}
    >
      {props.onAddPreset ? (
        <div className="flex w-full min-w-0 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <ProductSelect<T>
              aria-label={props.label}
              value={props.value}
              onChange={props.onChange}
              options={props.options}
              disabled={props.disabled}
            />
          </div>
          <ProductActionButton
            type="button"
            compact
            tone="secondary"
            disabled={props.disabled || props.addDisabled}
            aria-label={addLabel}
            title={addLabel}
            data-ui="settings.saving.quick-add-preset"
            data-field={props.addField}
            onClick={props.onAddPreset}
            className={[
              '!h-8 !w-8 !min-w-8 shrink-0 justify-center !px-0 rounded-[4px]',
              'transition-opacity duration-150',
              'opacity-0 pointer-events-none',
              'group-hover/preset-row:opacity-100 group-hover/preset-row:pointer-events-auto',
              'group-focus-within/preset-row:opacity-100 group-focus-within/preset-row:pointer-events-auto',
              'focus-visible:opacity-100 focus-visible:pointer-events-auto',
            ].join(' ')}
          >
            <Plus size={14} aria-hidden="true" />
          </ProductActionButton>
        </div>
      ) : (
        <ProductSelect<T>
          aria-label={props.label}
          value={props.value}
          onChange={props.onChange}
          options={props.options}
          disabled={props.disabled}
        />
      )}
    </SettingsControlRow>
  );
}

export function DownloadPresetRows(props: {
  defaultExportPresetId: string | null;
  defaultImagePresetId: string | null;
  defaultVideoPresetId: string | null;
  isEditorOpen?: boolean;
  isLoading: boolean;
  onAddPresetForField?: (field: SavePresetDefaultField) => void;
  onDefaultExportChange: (value: string) => Promise<void>;
  onDefaultImageChange: (value: string) => Promise<void>;
  onDefaultVideoChange: (value: string) => Promise<void>;
  presetOptions: { value: string; label: string }[];
}) {
  const { onAddPresetForField } = props;

  return (
    <SettingsGroup title={translate('savePresets.section.downloadsTitle')}>
      <SettingsSelectRow
        disabled={props.isLoading}
        addDisabled={Boolean(props.isEditorOpen)}
        addField="defaultImagePresetId"
        label={translate('savePresets.section.imagePresetLabel')}
        {...(onAddPresetForField
          ? { onAddPreset: () => onAddPresetForField('defaultImagePresetId') }
          : {})}
        onChange={props.onDefaultImageChange}
        options={props.presetOptions}
        value={props.defaultImagePresetId ?? ''}
      />
      <SettingsSelectRow
        disabled={props.isLoading}
        addDisabled={Boolean(props.isEditorOpen)}
        addField="defaultVideoPresetId"
        label={translate('savePresets.section.videoPresetLabel')}
        {...(onAddPresetForField
          ? { onAddPreset: () => onAddPresetForField('defaultVideoPresetId') }
          : {})}
        onChange={props.onDefaultVideoChange}
        options={props.presetOptions}
        value={props.defaultVideoPresetId ?? ''}
      />
      <SettingsSelectRow
        disabled={props.isLoading}
        addDisabled={Boolean(props.isEditorOpen)}
        addField="defaultExportPresetId"
        label={translate('savePresets.section.exportPresetLabel')}
        {...(onAddPresetForField
          ? { onAddPreset: () => onAddPresetForField('defaultExportPresetId') }
          : {})}
        onChange={props.onDefaultExportChange}
        options={props.presetOptions}
        value={props.defaultExportPresetId ?? ''}
      />
    </SettingsGroup>
  );
}
