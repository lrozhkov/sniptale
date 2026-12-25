import { useRef, useState } from 'react';
import { InspectorDisclosureView } from '../../../../../ui/compact-inspector-controls/disclosure';
import { SettingsEditorDialog, SettingsStateChoice } from '../../../../section-surface';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { ModelAudioFields } from './model-audio-fields';
import './model-selector-portal.css';
import type {
  AIModelOperation,
  AIModelAudioParameters,
} from '../../../../../contracts/settings/model-operation';
import type React from 'react';
import { AIModelSelector } from '../../../../../features/ai/model-selector';
import { ModelProperties } from './model-properties';
import type { ModelFormData } from '../../../../../features/ai/schemas/ai-settings';
import type {
  AIModelCapabilities,
  AIModelLifecycle,
} from '../../../../../contracts/settings/ai-catalog';
import { AI_MODEL_OPERATIONS } from '../../../../../contracts/settings/ai-catalog';
import type { AIModel, AIProvider } from '../../../../../contracts/settings';
import { formatDateTime, getCurrentLocale, translate } from '../../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductField, ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { AiProvidersFormModalLayout } from './layout';
import { AiProvidersFormModalBody } from './shared';

type ModelFormModalContentProps = {
  errors: Record<string, string>;
  formData: ModelFormData;
  catalog: {
    mode: 'catalog' | 'manual';
    models: AIModel[];
    selected?: AIModel | undefined;
    lifecycle?: AIModelLifecycle | undefined;
    retirementAt?: number | undefined;
    onSelect(id: string | null): void;
    onManual(): void;
    onReset(): void;
    onCapabilitiesChange(capabilities: AIModelCapabilities): void;
    onEnabledChange(enabled: boolean): void;
    onRetirementOverrideChange(allowed: boolean): void;
    onRefreshConnections?: (() => void) | undefined;
  };
  isEditing: boolean;
  isSaving: boolean;
  onClose: () => void;
  onOperationChange?: (operation: AIModelOperation) => void;
  onAudioChange?: (audio: AIModelAudioParameters) => void;
  onDisplayNameChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onModelCodeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onProviderChange: (value: string) => void;
  onResizeStart: (event: React.MouseEvent) => void;
  onSubmit: (event: React.FormEvent) => void;
  onSystemPromptChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  providers: AIProvider[];
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
};

function MissingProvidersState(props: Pick<ModelFormModalContentProps, 'onClose'>) {
  return (
    <SettingsEditorDialog
      width="460px"
      maxWidth="calc(100vw - 24px)"
      footerPlacement="content"
      closeOnBackdrop={false}
      title={translate('settings.aiProviders.modelModalMissingProvidersTitle')}
      onClose={props.onClose}
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact className="space-y-4">
            <p className="text-sm leading-5 text-[var(--sniptale-color-text-muted)]">
              {translate('settings.aiProviders.modelModalMissingProvidersDescription')}
            </p>
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact onClick={requestClose} tone="secondary">
              {translate('common.actions.close')}
            </ProductActionButton>
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}

function ModelProviderField(props: ModelFormModalContentProps) {
  return (
    <ProductField
      label={translate('settings.aiProviders.modelProviderLabel')}
      error={props.errors['providerId']}
    >
      <ProductSelect
        aria-label={translate('settings.aiProviders.modelProviderLabel')}
        disabled={props.isSaving}
        value={props.formData.providerId}
        onChange={props.onProviderChange}
        placeholder={translate('settings.aiProviders.modelProviderPlaceholder')}
        options={props.providers.map((provider) => ({
          value: provider.id,
          label: provider.name,
        }))}
      />
    </ProductField>
  );
}

function ModelIdentityFields(props: ModelFormModalContentProps) {
  const name = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  return (
    <>
      <ProductField
        label={translate('settings.aiProviders.modelNameLabel')}
        error={props.errors['displayName']}
      >
        <div className="sniptale-text-value">
          <ProductInput
            ref={name}
            aria-label={translate('settings.aiProviders.modelNameLabel')}
            type="text"
            value={props.formData.displayName}
            onChange={props.onDisplayNameChange}
            placeholder={translate('settings.aiProviders.modelNamePlaceholder')}
            invalid={Boolean(props.errors['displayName'])}
          />
          {props.formData.displayName && !props.isSaving && (
            <InspectorFieldClear
              label={translate('settings.aiProviders.modelNameLabel')}
              target={name}
            />
          )}
        </div>
      </ProductField>

      <ProductField
        label={translate('settings.aiProviders.modelCodeLabel')}
        error={props.errors['modelCode']}
        hint={translate('settings.aiProviders.modelCodeHint')}
      >
        <div className="sniptale-text-value">
          <ProductInput
            ref={code}
            aria-label={translate('settings.aiProviders.modelCodeLabel')}
            type="text"
            value={props.formData.modelCode}
            onChange={props.onModelCodeChange}
            placeholder={translate('settings.aiProviders.modelCodePlaceholder')}
            className="font-mono"
            invalid={Boolean(props.errors['modelCode'])}
          />
          {props.formData.modelCode && !props.isSaving && (
            <InspectorFieldClear
              label={translate('settings.aiProviders.modelCodeLabel')}
              target={code}
            />
          )}
        </div>
      </ProductField>
    </>
  );
}

function ModelPromptField(props: ModelFormModalContentProps) {
  return (
    <ProductField
      label={translate('settings.aiProviders.modelPromptLabel')}
      error={props.errors['systemPrompt']}
    >
      <SettingsDraftTextarea
        label={translate('settings.aiProviders.modelPromptLabel')}
        disabled={props.isSaving}
        value={props.formData.systemPrompt ?? ''}
        onChange={props.onSystemPromptChange}
        placeholder={translate('settings.aiProviders.modelPromptPlaceholder')}
        rows={4}
        invalid={Boolean(props.errors['systemPrompt'])}
      />
    </ProductField>
  );
}

function ModelCatalogFields(props: ModelFormModalContentProps) {
  const selected = props.catalog.selected;
  return (
    <>
      <ProductField
        label={translate('settings.aiProviders.modelCatalogTitle')}
        error={props.errors['modelCode'] ?? props.errors['displayName']}
      >
        <AIModelSelector
          portalMenu
          models={props.catalog.models}
          providers={props.providers}
          selectedModelId={selected?.id ?? null}
          onSelect={props.catalog.onSelect}
          disabled={props.isSaving}
        />
      </ProductField>
      <ProductActionButton compact tone="secondary" onClick={props.catalog.onManual}>
        {translate(
          selected
            ? 'settings.aiProviders.modelConfigureManually'
            : 'settings.aiProviders.modelManualEntry'
        )}
      </ProductActionButton>
      {selected && props.formData.propertySource === 'catalog' ? (
        <>
          <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-muted)]">
            {translate('settings.aiProviders.modelCatalogPreview')}
          </p>
          <dl className="space-y-1 text-[13px] leading-[18px]">
            <div className="grid min-h-7 grid-cols-[100px_minmax(0,1fr)] gap-2">
              <dt className="text-[var(--sniptale-color-text-muted)]">
                {translate('settings.aiProviders.modelNameProperty')}
              </dt>
              <dd className="m-0 break-words">{props.formData.displayName}</dd>
            </div>
            <div className="grid min-h-7 grid-cols-[100px_minmax(0,1fr)] gap-2">
              <dt className="text-[var(--sniptale-color-text-muted)]">
                {translate('settings.aiProviders.modelCodeProperty')}
              </dt>
              <dd className="m-0 break-all font-mono">{props.formData.modelCode}</dd>
            </div>
          </dl>
          <ModelLifecycleFields {...props} />
          {props.formData.capabilities ? (
            <ModelProperties capabilities={props.formData.capabilities} />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function ModelLifecycleFields(props: ModelFormModalContentProps) {
  const retired = props.catalog.lifecycle === 'retired';
  const manuallyOwned =
    props.catalog.mode === 'manual' && props.formData.propertySource === 'manual';
  const canEnable = !retired || (manuallyOwned && props.formData.retirementOverride === true);
  const statuses = {
    active: 'settings.aiProviders.modelLifecycleActive',
    deprecated: 'settings.aiProviders.modelLifecycleDeprecated',
    retired: 'settings.aiProviders.modelLifecycleRetired',
    absent: 'settings.aiProviders.modelLifecycleUnknown',
    unknown: 'settings.aiProviders.modelLifecycleUnknown',
  } as const;
  return (
    <>
      {props.catalog.lifecycle ? (
        <dl className="text-[13px] leading-[18px]">
          <div className="grid min-h-7 grid-cols-2 gap-2">
            <dt className="text-[var(--sniptale-color-text-muted)]">
              {translate('settings.aiProviders.modelLifecycleLabel')}
            </dt>
            <dd className="m-0 text-right">{translate(statuses[props.catalog.lifecycle])}</dd>
          </div>
          {props.catalog.retirementAt !== undefined ? (
            <div className="grid min-h-7 grid-cols-2 gap-2">
              <dt className="text-[var(--sniptale-color-text-muted)]">
                {translate('settings.aiProviders.modelRetirementDate')}
              </dt>
              <dd className="m-0 text-right">
                <time dateTime={new Date(props.catalog.retirementAt).toISOString()}>
                  {formatDateTime(
                    props.catalog.retirementAt,
                    { dateStyle: 'short', timeStyle: 'short' },
                    getCurrentLocale()
                  )}
                </time>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {retired ? (
        <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-muted)]">
          {translate('settings.aiProviders.modelRetiredHint')}
        </p>
      ) : null}
      {retired && manuallyOwned ? (
        <SettingsStateChoice
          label={translate('settings.aiProviders.modelRetirementOverride')}
          value={props.formData.retirementOverride === true}
          onChange={(next) => props.catalog.onRetirementOverrideChange(next)}
        />
      ) : null}
      <SettingsStateChoice
        label={translate('settings.aiProviders.modelEnabledLabel')}
        value={canEnable && props.formData.enabled !== false}
        disabled={!canEnable}
        onChange={(next) => props.catalog.onEnabledChange(next)}
      />
    </>
  );
}

function ModelFormModalBody(props: ModelFormModalContentProps) {
  const manual = props.catalog.mode === 'manual';
  const [parametersOpen, setParametersOpen] = useState(manual);
  const hasParameterError = Boolean(props.errors['audio'] || props.errors['systemPrompt']);
  const hasModel = manual || Boolean(props.catalog.selected);
  const availableOperations = props.formData.capabilities
    ? AI_MODEL_OPERATIONS.filter(
        (operation) => props.formData.capabilities?.operations[operation] === 'supported'
      )
    : undefined;
  const operation = availableOperations?.includes(props.formData.operation ?? 'text')
    ? (props.formData.operation ?? 'text')
    : (availableOperations?.[0] ?? props.formData.operation ?? 'text');
  const refreshConnectionsAction =
    props.errors['submit'] && props.catalog.onRefreshConnections ? (
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.isSaving}
        onClick={props.catalog.onRefreshConnections}
      >
        {translate('settings.aiProviders.modelRefreshConnections')}
      </ProductActionButton>
    ) : undefined;
  return (
    <AiProvidersFormModalBody
      onSubmit={props.onSubmit}
      {...(props.errors['submit'] === undefined ? {} : { submitError: props.errors['submit'] })}
      {...(refreshConnectionsAction === undefined
        ? {}
        : { submitAction: refreshConnectionsAction })}
    >
      <fieldset disabled={props.isSaving} className="m-0 min-w-0 space-y-3 border-0 p-0">
        <ModelProviderField {...props} />
        {manual ? <ModelIdentityFields {...props} /> : <ModelCatalogFields {...props} />}
        {hasModel ? (
          <>
            {manual ? <ModelLifecycleFields {...props} /> : null}
            {availableOperations === undefined || availableOperations.length > 0 ? (
              <InspectorDisclosureView
                dataUi="settings.ai-model.parameters"
                variant="structural"
                label={translate('settings.aiProviders.modelAudioParameters')}
                open={parametersOpen || hasParameterError}
                onOpenChange={setParametersOpen}
                bodyClassName="space-y-3 px-2 pt-2"
              >
                <ModelAudioFields
                  operation={operation}
                  audio={props.formData.audio}
                  onOperationChange={props.onOperationChange}
                  onAudioChange={props.onAudioChange}
                  error={props.errors['audio']}
                  {...(availableOperations === undefined ? {} : { availableOperations })}
                />
                {operation === 'text' ? <ModelPromptField {...props} /> : null}
              </InspectorDisclosureView>
            ) : null}
            {manual && props.formData.capabilities ? (
              <ModelProperties
                capabilities={props.formData.capabilities}
                onChange={props.catalog.onCapabilitiesChange}
              />
            ) : null}
            {manual && props.catalog.selected ? (
              <ProductActionButton compact tone="secondary" onClick={props.catalog.onReset}>
                {translate('settings.aiProviders.modelResetCatalog')}
              </ProductActionButton>
            ) : manual && props.isEditing && props.catalog.models.length > 0 ? (
              <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-muted)]">
                {translate('settings.aiProviders.modelResetUnavailable')}
              </p>
            ) : null}
          </>
        ) : null}
      </fieldset>
    </AiProvidersFormModalBody>
  );
}

function ModelFormModalEditor(props: ModelFormModalContentProps) {
  const [initialSnapshot] = useState(() =>
    JSON.stringify({
      entryMode: props.catalog.mode,
      formData: props.formData,
    })
  );
  const hasUnsavedChanges =
    JSON.stringify({
      entryMode: props.catalog.mode,
      formData: props.formData,
    }) !== initialSnapshot;

  return (
    <AiProvidersFormModalLayout
      hasUnsavedChanges={hasUnsavedChanges}
      isEditing={props.isEditing}
      isSaving={props.isSaving}
      mode="model"
      onClose={props.onClose}
      onSubmit={props.onSubmit}
    >
      <ModelFormModalBody key={props.catalog.mode} {...props} />
    </AiProvidersFormModalLayout>
  );
}

export function ModelFormModalContent(props: ModelFormModalContentProps) {
  if (props.providers.length === 0) {
    return <MissingProvidersState onClose={props.onClose} />;
  }

  return <ModelFormModalEditor {...props} />;
}
