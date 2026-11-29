import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { getAIProviderDefinition } from '../../../../../contracts/settings/ai-provider';
import type { AIModel, AIProvider } from '../../../../../contracts/settings';
import type { AIProviderMutationInput } from '../../../../../contracts/messaging/ai-settings-runtime';
import { isAllowedAIProviderBaseUrl } from '@sniptale/runtime-contracts/ai/provider-base-url-policy';
import {
  addAIModel,
  addAIProvider,
  isAiSettingsMutationError,
  updateAIModel,
  updateAIProvider,
} from '../../../../runtime/ai-settings/mutations';
import { translate } from '../../../../../platform/i18n';
import { createLogger } from '@sniptale/platform/observability/logger';
import { createUserFacingErrorMessage } from '../../../../../platform/i18n/user-facing-error';
import type {
  ModelFormData,
  ProviderFormData,
} from '../../../../../features/ai/schemas/ai-settings';
import { mapModelFieldErrors, mapProviderFieldErrors } from './helpers';

const logger = createLogger({ namespace: 'SettingsAiProvidersForm' });

function getProviderApiKeyError(
  isEditing: boolean,
  formData: ProviderFormData,
  provider?: AIProvider | null
): Record<string, string> | null {
  const requiresApiKey =
    getAIProviderDefinition(formData.connectionType).credential !== 'none' &&
    (!isEditing ||
      provider?.hasStoredApiKey === false ||
      provider?.connectionType !== formData.connectionType);

  if (!requiresApiKey || formData.apiKey) {
    return null;
  }

  return {
    apiKey:
      isEditing && provider?.hasStoredApiKey === false
        ? translate('settings.aiProviders.providerApiKeyReentryRequired')
        : translate('settings.aiProviders.providerApiKeyRequiredOnCreate'),
  };
}

async function persistProviderForm(args: {
  apiKey: string;
  formData: ProviderFormData;
  isEditing: boolean;
  provider?: AIProvider | null;
}): Promise<void> {
  const nextProvider: AIProviderMutationInput = {
    id: args.provider?.id ?? crypto.randomUUID(),
    name: args.formData.name,
    connectionType: args.formData.connectionType,
    baseUrl: args.formData.baseUrl,
    management: args.formData.management ?? 'automatic',
    enabled: args.formData.enabled ?? true,
    createdAt: args.provider?.createdAt ?? Date.now(),
    ...(args.apiKey ? { apiKey: args.apiKey } : {}),
  };

  if (args.isEditing && args.provider) {
    await updateAIProvider(nextProvider);
    return;
  }

  await addAIProvider(nextProvider);
}

function assertProviderBaseUrlPolicy(baseUrl: string): void {
  if (!isAllowedAIProviderBaseUrl(baseUrl)) {
    throw new Error(translate('settings.aiProviders.providerBaseUrlHttpsRequired'));
  }
}

function buildProviderSaveErrorMessage(): string {
  return `${translate('common.states.error')}${translate('settings.aiProviders.providerSaveErrorSuffix')}`;
}

function buildModelSaveErrorMessage(): string {
  return `${translate('common.states.error')}${translate('settings.aiProviders.modelSaveErrorSuffix')}`;
}

function buildMutationFailureMessage(error: unknown, fallbackMessage: string): string {
  if (isAiSettingsMutationError(error) && error.reason === 'ai-provider-changed')
    return translate('settings.aiProviders.modelProviderChanged');
  if (isAiSettingsMutationError(error) && error.reason === 'ai-secrets-locked') {
    return translate('settings.aiProviders.providerSaveSecretLocked');
  }

  void fallbackMessage;
  return createUserFacingErrorMessage({
    cause: error,
    detail: 'externalService',
    summaryKey: 'common.errors.saveFailed',
  });
}

export type ProviderFormSaveParams = {
  formData: ProviderFormData;
  isEditing: boolean;
  onSave: () => void | Promise<void>;
  provider?: AIProvider | null;
  ensureUnlockedBeforeSecretSave?: (() => Promise<void>) | undefined;
  setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
  signal?: AbortSignal;
};

export async function saveProviderForm(args: ProviderFormSaveParams): Promise<void> {
  const fieldErrors = mapProviderFieldErrors(args.formData);
  if (fieldErrors) {
    args.setErrors(fieldErrors);
    return;
  }

  const apiKeyError = getProviderApiKeyError(args.isEditing, args.formData, args.provider);
  if (apiKeyError) {
    args.setErrors(apiKeyError);
    return;
  }

  let didStartSave = false;

  try {
    assertProviderBaseUrlPolicy(args.formData.baseUrl);
    args.setIsSaving(true);
    didStartSave = true;
    if (browserPermissions.isAvailable()) {
      // Start the optional host request in the submit gesture, before unlocking can yield to another dialog.
      await browserPermissions
        .request({ origins: [`${new URL(args.formData.baseUrl).origin}/*`] })
        .catch(() => false);
    }
    if (args.signal?.aborted) return;
    if (args.formData.apiKey) {
      await args.ensureUnlockedBeforeSecretSave?.();
    }
    if (args.signal?.aborted) return;
    await persistProviderForm(
      args.provider === undefined
        ? {
            apiKey: args.formData.apiKey ?? '',
            formData: args.formData,
            isEditing: args.isEditing,
          }
        : {
            apiKey: args.formData.apiKey ?? '',
            formData: args.formData,
            isEditing: args.isEditing,
            provider: args.provider,
          }
    );
    if (!args.signal?.aborted) await args.onSave();
  } catch (error) {
    if (args.signal?.aborted) return;
    logger.error('Failed to save provider form', error);
    const message = buildMutationFailureMessage(error, buildProviderSaveErrorMessage());
    args.setErrors({ submit: message });
  } finally {
    if (didStartSave && !args.signal?.aborted) {
      args.setIsSaving(false);
    }
  }
}

function buildModelFormRecord(args: {
  formData: ModelFormData;
  session: ModelFormSaveSession;
}): AIModel {
  return {
    id: args.session.modelId,
    providerId: args.formData.providerId,
    displayName: args.formData.displayName,
    modelCode: args.formData.modelCode,
    source: 'manual',
    propertySource: args.formData.propertySource ?? 'manual',
    ...(args.formData.capabilities === undefined
      ? {}
      : { capabilities: args.formData.capabilities }),
    ...(args.formData.enabled === undefined ? {} : { enabled: args.formData.enabled }),
    ...(args.formData.retirementOverride === undefined
      ? {}
      : { retirementOverride: args.formData.retirementOverride }),
    ...(args.formData.operation === undefined ? {} : { operation: args.formData.operation }),
    ...(args.formData.audio === undefined ? {} : { audio: args.formData.audio }),
    ...(args.formData.capabilities?.operations.text === 'supported'
      ? { systemPrompt: args.formData.systemPrompt ?? '' }
      : args.formData.capabilities === undefined &&
          (args.formData.operation ?? 'text') === 'text' &&
          args.formData.systemPrompt
        ? { systemPrompt: args.formData.systemPrompt }
        : {}),
  };
}

export type ModelFormSaveSession = {
  modelId: string;
  pending: boolean;
  committedRecord?: string;
  existingRecord?: boolean;
};

export type ModelFormSaveParams = {
  session: ModelFormSaveSession;
  providerIncarnation: string;
  formData: ModelFormData;
  isEditing: boolean;
  model?: AIModel | null;
  onSave: () => void | Promise<void>;
  setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setIsSaving: React.Dispatch<React.SetStateAction<boolean>>;
};

export async function saveModelForm(args: ModelFormSaveParams): Promise<void> {
  if (args.session.pending) return;

  if (!args.providerIncarnation) {
    args.setErrors({ submit: translate('settings.aiProviders.modelProviderChanged') });
    return;
  }
  const fieldErrors = mapModelFieldErrors(args.formData);
  if (fieldErrors) {
    args.setErrors(fieldErrors);
    return;
  }

  args.session.pending = true;
  args.setErrors({});
  args.setIsSaving(true);

  try {
    const nextModel = buildModelFormRecord(args);
    const record = JSON.stringify(nextModel);
    if (record !== args.session.committedRecord) {
      if (
        args.isEditing ||
        args.session.existingRecord ||
        args.session.committedRecord !== undefined
      ) {
        await updateAIModel(nextModel, args.providerIncarnation);
      } else {
        await addAIModel(nextModel, args.providerIncarnation);
      }
      // Reload can fail after publication. Retry must not create a second record.
      args.session.committedRecord = record;
    }
    await args.onSave();
  } catch (error) {
    logger.error('Failed to save model form', error);
    const message = buildMutationFailureMessage(error, buildModelSaveErrorMessage());
    args.setErrors({ submit: message });
  } finally {
    args.session.pending = false;
    args.setIsSaving(false);
  }
}
