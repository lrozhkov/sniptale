import { NumericValueField } from '../../../../../ui/compact-inspector-controls/numeric';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { SettingsControlRow } from '../../../../section-surface';
import { useRef, type Dispatch, type FormEvent, type SetStateAction } from 'react';

import { translate } from '../../../../../platform/i18n';
import type { ViewportPreset } from '../../../../../contracts/settings';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { maxViewportPresetDimension, resolveViewportPresetSubmitLabel } from './helpers';
import { VIEWPORT_PRESET_MAX_NAME_LENGTH } from '../../../../../features/viewport-presets/contracts';
import { isValidViewportPresetName } from '../../../../../features/viewport-presets/operations';

function ViewportPresetNameField(props: {
  description?: string;
  disabled: boolean;
  label: string;
  setLabel: Dispatch<SetStateAction<string>>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = translate('viewportPresets.editor.nameLabel');
  return (
    <SettingsControlRow label={label} description={props.description}>
      <div className="sniptale-text-value" data-framed="">
        <ProductInput
          ref={input}
          aria-label={label}
          className="sniptale-input-compact"
          type="text"
          value={props.label}
          onChange={(event) => props.setLabel(event.target.value)}
          placeholder={translate('viewportPresets.editor.namePlaceholder')}
          maxLength={VIEWPORT_PRESET_MAX_NAME_LENGTH}
          required
          disabled={props.disabled}
          autoFocus
        />
        {props.label && !props.disabled ? (
          <InspectorFieldClear label={label} target={input} />
        ) : null}
      </div>
    </SettingsControlRow>
  );
}

function ViewportPresetDimensionFields(props: {
  disabled: boolean;
  height: number;
  setHeight: Dispatch<SetStateAction<number>>;
  setWidth: Dispatch<SetStateAction<number>>;
  width: number;
}) {
  const dimensions = [
    [translate('viewportPresets.editor.widthLabel'), props.width, props.setWidth, undefined],
    [
      translate('viewportPresets.editor.heightLabel'),
      props.height,
      props.setHeight,
      translate('viewportPresets.hints.window'),
    ],
  ] as const;

  return (
    <>
      {dimensions.map(([label, value, setValue, description]) => (
        <SettingsControlRow key={label} label={label} description={description}>
          <NumericValueField
            className="w-full!"
            label={label}
            value={value}
            min={1}
            max={maxViewportPresetDimension}
            unit="px"
            normalizeValue={Math.trunc}
            disabled={props.disabled}
            onPreviewValue={setValue}
            onCommitValue={setValue}
          />
        </SettingsControlRow>
      ))}
    </>
  );
}

export function ViewportPresetEditorFooter(props: {
  disabled: boolean;
  isSaving: boolean;
  label: string;
  onClose: () => void;
  onSubmit?: (event: FormEvent) => Promise<void>;
  preset?: ViewportPreset;
}) {
  const submitLabelArgs =
    props.preset === undefined
      ? { isSaving: props.isSaving }
      : { isSaving: props.isSaving, preset: props.preset };

  return (
    <ProductModalFooter compact>
      <ProductActionButton
        type="button"
        compact
        onClick={props.onClose}
        disabled={props.disabled}
        tone="secondary"
      >
        {translate('common.actions.cancel')}
      </ProductActionButton>
      <ProductActionButton
        type="submit"
        compact
        disabled={props.disabled || !isValidViewportPresetName(props.label)}
        tone="primary"
      >
        {resolveViewportPresetSubmitLabel(submitLabelArgs)}
      </ProductActionButton>
    </ProductModalFooter>
  );
}

export function ViewportPresetEditorContent(props: {
  height: number;
  isDisabled: boolean;
  isSystemPreset?: boolean;
  label: string;
  onSubmit?: (event: FormEvent) => Promise<void>;
  saveFailed?: boolean;
  setHeight: Dispatch<SetStateAction<number>>;
  setLabel: Dispatch<SetStateAction<string>>;
  setWidth: Dispatch<SetStateAction<number>>;
  width: number;
}) {
  return (
    <ProductModalBody compact className="sniptale-settings-form">
      <div className="sniptale-parameter-stack">
        <ViewportPresetNameField
          {...(props.isSystemPreset
            ? { description: translate('viewportPresets.hints.systemPreset') }
            : {})}
          disabled={props.isDisabled}
          label={props.label}
          setLabel={props.setLabel}
        />
        <ViewportPresetDimensionFields
          disabled={props.isDisabled}
          height={props.height}
          setHeight={props.setHeight}
          setWidth={props.setWidth}
          width={props.width}
        />
      </div>
      {props.saveFailed ? (
        <p role="alert" className="mt-3 px-2 text-xs leading-4 text-[var(--sniptale-color-danger)]">
          {translate('viewportPresets.messages.updateFailed')}
        </p>
      ) : null}
    </ProductModalBody>
  );
}
