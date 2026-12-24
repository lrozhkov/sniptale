import { translate } from '../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SegmentedRow } from '../../../ui/compact-inspector-controls';
import { SelectField, TextField } from '../../chrome/ui';
import type { EditorInspectorPresetSavePanelState } from './types';

const cancelButtonClassName = [
  'inline-flex h-8 items-center justify-center rounded-[4px] px-3 text-xs font-medium',
  'text-[color:var(--sniptale-color-text-secondary)] transition',
  'hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-hover)_72%,transparent)]',
  'hover:text-[color:var(--sniptale-color-text-primary)]',
].join(' ');

function renderSaveModeSelector(state: EditorInspectorPresetSavePanelState) {
  return (
    <div data-editor-template-save-mode="true">
      <SegmentedRow
        ariaLabel={translate('editor.compact.templateSaveMode')}
        columns={2}
        value={state.mode}
        onChange={state.onModeChange}
        options={[
          {
            value: 'create',
            label: translate('editor.compact.templateSaveModeCreate'),
          },
          {
            value: 'overwrite',
            label: translate('editor.compact.templateSaveModeOverwrite'),
            disabled: state.overwriteDisabled,
          },
        ]}
      />
    </div>
  );
}

function renderSaveNameField(state: EditorInspectorPresetSavePanelState) {
  if (state.mode !== 'create') {
    return null;
  }

  return (
    <TextField
      aria-label={translate('editor.compact.templateName')}
      label={translate('editor.compact.templateName')}
      value={state.name}
      onChange={(event) => state.onNameChange(event.currentTarget.value)}
      placeholder={translate('editor.compact.templateNamePlaceholder')}
    />
  );
}

function renderOverwriteTargetField(state: EditorInspectorPresetSavePanelState) {
  if (state.mode !== 'overwrite' || state.overwriteDisabled) {
    return null;
  }

  return (
    <SelectField
      label={translate('editor.compact.templateOverwriteTarget')}
      value={state.overwriteTargetId}
      onChange={state.onOverwriteTargetChange}
      options={state.overwriteOptions}
      menuClassName="w-full max-w-none"
    />
  );
}

function renderOverwriteHint(state: EditorInspectorPresetSavePanelState) {
  if (state.mode !== 'overwrite' || !state.overwriteDisabled || !state.overwriteHint) {
    return null;
  }

  return (
    <p className="text-xs leading-5 text-[color:var(--sniptale-color-text-secondary)]">
      {state.overwriteHint}
    </p>
  );
}

function renderSavePanelActions(state: EditorInspectorPresetSavePanelState) {
  return (
    <div className="flex items-center justify-end gap-2">
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        onClick={state.onCancel}
        className={cancelButtonClassName}
      >
        {translate('editor.compact.cancel')}
      </ProductActionButton>
      <ProductActionButton
        compact
        onClick={state.onSave}
        disabled={!state.canSave}
        className="min-w-[6.25rem] justify-center"
      >
        {translate('common.actions.save')}
      </ProductActionButton>
    </div>
  );
}

export function EditorInspectorPresetSavePanel(props: {
  state: EditorInspectorPresetSavePanelState;
}) {
  return (
    <div
      className={[
        'space-y-2 rounded-[4px] border px-3 py-3',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_86%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-input)_74%,var(--sniptale-color-surface-panel)_26%)]',
      ].join(' ')}
      data-editor-template-save-panel="true"
    >
      {renderSaveModeSelector(props.state)}
      {renderSaveNameField(props.state)}
      {renderOverwriteTargetField(props.state)}
      {renderOverwriteHint(props.state)}
      {renderSavePanelActions(props.state)}
    </div>
  );
}
