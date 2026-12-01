vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: { isAvailable: () => false },
}));
import type { SetStateAction } from 'react';
import { beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

import { AiSettingsMutationError } from '../../../../runtime/ai-settings/mutations';
import { translate } from '../../../../../platform/i18n';

const { addAIProviderMock, loggerErrorMock, toastErrorMock } = vi.hoisted(() => ({
  addAIProviderMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock('../../../../runtime/ai-settings/mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../runtime/ai-settings/mutations')>()),
  addAIModel: vi.fn(),
  addAIProvider: addAIProviderMock,
  updateAIModel: vi.fn(),
  updateAIProvider: vi.fn(),
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({
    child: () => ({
      child: vi.fn(),
      debug: vi.fn(),
      error: loggerErrorMock,
      info: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    }),
    debug: vi.fn(),
    error: loggerErrorMock,
    info: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  }),
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/toast-service')>()),
  toast: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}));

function createStateSetterMock<T>() {
  return vi.fn<(value: SetStateAction<T>) => void>();
}

beforeEach(() => {
  addAIProviderMock.mockReset();
  loggerErrorMock.mockReset();
  toastErrorMock.mockReset();
});

it('surfaces provider persistence failures back into the form state', async () => {
  const { saveProviderForm } = await import('./save');
  const setErrors = createStateSetterMock<Record<string, string>>();
  const setIsSaving = createStateSetterMock<boolean>();

  addAIProviderMock.mockRejectedValue(new Error('save failed'));

  await saveProviderForm({
    formData: {
      name: 'Provider',
      connectionType: 'openai-compatible',
      baseUrl: 'https://api.example.com',
      apiKey: 'secret',
    },
    isEditing: false,
    onSave: vi.fn(),
    setErrors,
    setIsSaving,
  });

  expect(loggerErrorMock).toHaveBeenCalledTimes(1);
  expect(setErrors).toHaveBeenCalledWith({
    submit: `${translate('common.errors.saveFailed')} ${translate(
      'common.errors.externalServiceDetail'
    )}`,
  });
  expect(toastErrorMock).not.toHaveBeenCalled();
  expect(setIsSaving).toHaveBeenNthCalledWith(1, true);
  expect(setIsSaving).toHaveBeenLastCalledWith(false);
});

it('preserves structured locked-secret mutation reasons in the provider submit error', async () => {
  const { saveProviderForm } = await import('./save');
  const setErrors = createStateSetterMock<Record<string, string>>();
  const setIsSaving = createStateSetterMock<boolean>();

  addAIProviderMock.mockRejectedValue(
    new AiSettingsMutationError('AI settings mutation failed', 'ai-secrets-locked')
  );

  await saveProviderForm({
    formData: {
      name: 'Provider',
      connectionType: 'openai-compatible',
      baseUrl: 'https://api.example.com',
      apiKey: 'secret',
    },
    isEditing: false,
    onSave: vi.fn(),
    setErrors,
    setIsSaving,
  });

  expect(setErrors).toHaveBeenCalledWith({
    submit: translate('settings.aiProviders.providerSaveSecretLocked'),
  });
  expect(toastErrorMock).not.toHaveBeenCalled();
});

it.each(['unlock', 'write-success', 'write-error'] as const)(
  'retires the provider form while waiting for %s',
  async (phase) => {
    const { saveProviderForm } = await import('./save');
    const form = new AbortController();
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const pause = () => {
      entered.resolve();
      return held.promise;
    };
    addAIProviderMock.mockImplementation(phase === 'unlock' ? async () => undefined : pause);
    const onSave = vi.fn();
    const setErrors = vi.fn();
    const setIsSaving = vi.fn();
    const saving = saveProviderForm({
      formData: {
        name: 'Provider',
        connectionType: 'openai-compatible',
        baseUrl: 'https://api.example.com',
        apiKey: 'synthetic-credential',
      },
      isEditing: false,
      onSave,
      ...(phase === 'unlock' ? { ensureUnlockedBeforeSecretSave: pause } : {}),
      signal: form.signal,
      setErrors,
      setIsSaving,
    });
    await entered.promise;
    form.abort();
    if (phase === 'write-error') held.reject(new Error('native refusal'));
    else held.resolve();
    await saving;

    expect(addAIProviderMock).toHaveBeenCalledTimes(phase === 'unlock' ? 0 : 1);
    expect(onSave).not.toHaveBeenCalled();
    expect(setErrors).not.toHaveBeenCalled();
    expect(setIsSaving.mock.calls).toEqual([[true]]);
    expect(loggerErrorMock).not.toHaveBeenCalled();
  }
);

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('en'));
