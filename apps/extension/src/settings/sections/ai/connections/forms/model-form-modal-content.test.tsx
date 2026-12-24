// @vitest-environment jsdom

import { forwardRef, useState } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

import { translate } from '../../../../../platform/i18n';
import type { AIProvider } from '../../../../../contracts/settings';
import type { AIModelAudioParameters } from '../../../../../contracts/settings/model-operation';

const { layoutPropsSpy } = vi.hoisted(() => ({
  layoutPropsSpy: vi.fn(),
}));

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-form-controls')>()),
  ProductSelect: (props: {
    onChange: (value: string) => void;
    options: Array<{ label: string; value: string }>;
    value: string;
    'aria-label'?: string;
  }) => (
    <select
      aria-label={props['aria-label'] ?? 'provider-select'}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  ProductField: (props: { children: React.ReactNode; error?: string; label: string }) => (
    <label>
      <span>{props.label}</span>
      {props.error ? <span>{props.error}</span> : null}
      {props.children}
    </label>
  ),
  ProductInput: forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }
  >(({ invalid: _invalid, ...props }, ref) => <input ref={ref} {...props} />),
  ProductTextarea: forwardRef<
    HTMLTextAreaElement,
    React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }
  >(({ invalid: _invalid, ...props }, ref) => <textarea ref={ref} {...props} />),
}));

vi.mock('@sniptale/ui/product-modal/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal/actions')>()),
  ProductActionButton: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type={props.type ?? 'button'} onClick={props.onClick}>
      {props.children}
    </button>
  ),
}));

vi.mock('@sniptale/ui/product-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal')>()),
  ProductModal: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  ProductModalBody: (
    props: React.FormHTMLAttributes<HTMLFormElement> & { children: React.ReactNode }
  ) => <form onSubmit={props.onSubmit}>{props.children}</form>,
}));

vi.mock('./layout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./layout')>()),
  AiProvidersFormModalLayout: (props: {
    children: React.ReactNode;
    isEditing: boolean;
    isSaving: boolean;
    mode: 'model' | 'provider';
    onClose: () => void;
    onSubmit: (event: React.FormEvent) => void;
  }) => {
    layoutPropsSpy(props);
    return (
      <div>
        <button type="button" onClick={(event) => props.onSubmit(event)}>
          submit
        </button>
        {props.children}
      </div>
    );
  },
}));

import { ModelFormModalContent } from './model-form-modal-content';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProvider(): AIProvider {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Provider One',
    connectionType: 'openai-compatible',
    baseUrl: 'https://example.com/v1',
    hasStoredApiKey: true,
    createdAt: 1,
  };
}

function createProps(
  overrides: Partial<Parameters<typeof ModelFormModalContent>[0]> = {}
): Parameters<typeof ModelFormModalContent>[0] {
  return {
    catalog: {
      mode: 'manual',
      models: [],
      onSelect: vi.fn(),
      onManual: vi.fn(),
      onReset: vi.fn(),
      onCapabilitiesChange: vi.fn(),
      onEnabledChange: vi.fn(),
      onRetirementOverrideChange: vi.fn(),
    },
    errors: {},
    formData: {
      displayName: 'Model One',
      modelCode: 'gpt-4o',
      providerId: '00000000-0000-4000-8000-000000000001',
      systemPrompt: 'Prompt',
    },
    isEditing: false,
    isSaving: false,
    onClose: vi.fn(),
    onDisplayNameChange: vi.fn(),
    onModelCodeChange: vi.fn(),
    onProviderChange: vi.fn(),
    onResizeStart: vi.fn(),
    onSubmit: vi.fn(),
    onSystemPromptChange: vi.fn(),
    providers: [createProvider()],
    textareaRef: { current: null },
    ...overrides,
  };
}

function renderContent(overrides: Partial<Parameters<typeof ModelFormModalContent>[0]> = {}) {
  const props = createProps(overrides);

  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<ModelFormModalContent {...props} />);
  });

  return props;
}

it('changes audio protocol explicitly and removes hidden chat fields when returning to the speech API', () => {
  const change = vi.fn();
  function Harness() {
    const [audio, setAudio] = useState<AIModelAudioParameters>();
    const props = createProps();
    return (
      <ModelFormModalContent
        {...props}
        formData={{ ...props.formData, operation: 'transcription', ...(audio ? { audio } : {}) }}
        onAudioChange={(next) => {
          change(next);
          setAudio(next);
        }}
      />
    );
  }
  renderContent();
  act(() => root?.render(<Harness />));
  const select = (key: Parameters<typeof translate>[0], value: string) => {
    const node = container?.querySelector<HTMLSelectElement>(
      'select[aria-label="' + translate(key) + '"]'
    );
    if (!node) throw new Error('Missing selector: ' + key);
    act(() => {
      node.value = value;
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const latest = () => change.mock.lastCall?.[0]?.transcription;
  const language = container?.querySelector<HTMLInputElement>(
    'input[aria-label="' + translate('settings.aiProviders.modelAudioLanguage') + '"]'
  );
  const setLanguage = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        language,
        value
      );
      language?.dispatchEvent(new Event('input', { bubbles: true }));
    });
  setLanguage('ru');
  expect(latest()?.language).toBe('ru');
  select('settings.aiProviders.modelAudioTransport', 'audio-chat');
  expect(latest()).toMatchObject({
    transport: 'audio-chat',
    chatProtocol: 'openai',
    structuredOutput: 'json_schema',
    responseFormat: 'json',
    timestampGranularity: 'none',
  });
  expect(
    container?.querySelector(
      'select[aria-label="' + translate('settings.aiProviders.modelAudioFormat') + '"]'
    )
  ).toBeNull();
  select('settings.aiProviders.modelAudioChatProtocol', 'bothub');
  expect(latest()?.language).toBe('ru');
  expect(latest()?.chatProtocol).toBe('bothub');
  select('settings.aiProviders.modelAudioChatProtocol', 'openai');
  select('settings.aiProviders.modelAudioStructuredOutput', 'json_object');
  expect(latest()?.structuredOutput).toBe('json_object');
  select('settings.aiProviders.modelAudioStructuredOutput', 'json_schema');
  setLanguage('');
  expect(latest()).not.toHaveProperty('language');
  const prompt = container?.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="' + translate('settings.aiProviders.modelAudioPrompt') + '"]'
  );
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      prompt,
      'Preserve names'
    );
    prompt?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(latest()?.prompt).toBe('Preserve names');
  select('settings.aiProviders.modelAudioTransport', 'audio-api');
  expect(latest()).toMatchObject({
    transport: 'audio-api',
    responseFormat: 'verbose_json',
    timestampGranularity: 'word',
  });
  expect(latest()).not.toHaveProperty('chatProtocol');
  expect(latest()).not.toHaveProperty('structuredOutput');
  expect(latest()?.prompt).toBe('Preserve names');
  expect(
    container?.querySelector(
      'select[aria-label="' + translate('settings.aiProviders.modelAudioChatProtocol') + '"]'
    )
  ).toBeNull();
  select('settings.aiProviders.modelAudioFormat', 'json');
  expect(latest()?.timestampGranularity).toBe('none');
  select('settings.aiProviders.modelAudioFormat', 'verbose_json');
  select('settings.aiProviders.modelAudioTimestamps', 'segment');
  expect(latest()?.timestampGranularity).toBe('segment');
  const clearLabel = translate('shared.ui.clearField').replace(
    '{field}',
    translate('settings.aiProviders.modelAudioPrompt')
  );
  const clear = container!.querySelector<HTMLButtonElement>(`button[aria-label="${clearLabel}"]`)!;
  act(() => clear.click());
  expect(latest()).toMatchObject({ prompt: '', timestampGranularity: 'segment' });
  expect(document.activeElement).toBe(prompt);
});

beforeEach(() => {
  layoutPropsSpy.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

function verifyMissingProvidersState() {
  const props = renderContent({ providers: [] });

  act(() => {
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === translate('common.actions.close'))
      ?.click();
  });

  expect(container?.textContent).toContain(
    translate('settings.aiProviders.modelModalMissingProvidersTitle')
  );
  expect(props.onClose).toHaveBeenCalledTimes(1);
}

it('renders InspectorFieldClear for audio language/voice and tabular-nums with speed unit', () => {
  const base = createProps();
  renderContent({
    formData: {
      ...base.formData,
      operation: 'transcription',
      audio: {
        transcription: {
          language: 'ru',
          responseFormat: 'verbose_json',
          timestampGranularity: 'word',
        },
      },
    },
  });
  const langClearLabel = translate('shared.ui.clearField').replace(
    '{field}',
    translate('settings.aiProviders.modelAudioLanguage')
  );
  expect(container?.querySelector(`button[aria-label="${langClearLabel}"]`)).not.toBeNull();

  renderContent({
    formData: {
      ...base.formData,
      operation: 'speech',
      audio: { speech: { voiceId: 'alloy', responseFormat: 'mp3', speed: 1.25 } },
    },
  });
  const voiceClearLabel = translate('shared.ui.clearField').replace(
    '{field}',
    translate('settings.aiProviders.modelAudioVoice')
  );
  expect(container?.querySelector(`button[aria-label="${voiceClearLabel}"]`)).not.toBeNull();
  const speedInput = container?.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('settings.aiProviders.modelAudioSpeed')}"]`
  );
  expect(speedInput?.className).toContain('tabular-nums');
  expect(speedInput?.parentElement?.textContent).toContain('×');
});

function dispatchModelFormInputs() {
  const [displayNameInput, modelCodeInput] = Array.from(
    container?.querySelectorAll<HTMLInputElement>('input') ?? []
  );
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const setTextareaValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )?.set;
  const select = container?.querySelector<HTMLSelectElement>(
    `select[aria-label="${translate('settings.aiProviders.modelProviderLabel')}"]`
  );

  if (select) {
    select.value = createProvider().id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  setInputValue?.call(displayNameInput, 'Updated model');
  displayNameInput?.dispatchEvent(new Event('input', { bubbles: true }));
  setInputValue?.call(modelCodeInput, 'updated-code');
  modelCodeInput?.dispatchEvent(new Event('input', { bubbles: true }));
  const textarea = container?.querySelector<HTMLTextAreaElement>('textarea');
  setTextareaValue?.call(textarea, 'Updated prompt');
  textarea?.dispatchEvent(new Event('input', { bubbles: true }));
}

function dispatchModelFormActions() {
  container?.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    if (button.textContent === 'submit') {
      button.click();
    }
  });
}

function verifyModelFormInteractions() {
  const props = renderContent();

  act(() => {
    dispatchModelFormInputs();
    dispatchModelFormActions();
  });

  expect(layoutPropsSpy).toHaveBeenCalled();
  expect(layoutPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      isEditing: false,
      isSaving: false,
      mode: 'model',
    })
  );
  expect(props.onProviderChange).toHaveBeenCalled();
  expect(props.onDisplayNameChange).toHaveBeenCalled();
  expect(props.onModelCodeChange).toHaveBeenCalled();
  expect(props.onSystemPromptChange).toHaveBeenCalled();
  expect(container?.querySelector('.settings-draft-textarea')).not.toBeNull();
  expect(container?.querySelector<HTMLTextAreaElement>('textarea')?.rows).toBe(4);
  expect(container?.querySelector('.cursor-ns-resize')).toBeNull();
  expect(props.onSubmit).toHaveBeenCalled();
  expect(container?.querySelectorAll('label')).toHaveLength(5);
}

function verifySubmitErrorNotice() {
  renderContent({
    errors: {
      submit: 'Save failed',
    },
  });

  expect(container?.querySelector('[role="alert"]')?.textContent).toContain('Save failed');
  expect(container?.querySelectorAll('form')).toHaveLength(1);
}

function verifyFieldLevelErrors() {
  renderContent({
    errors: {
      displayName: 'Missing model name',
      modelCode: 'Missing model code',
      providerId: 'Missing provider',
      systemPrompt: 'Prompt invalid',
    },
  });

  expect(container?.textContent).toContain('Missing provider');
  expect(container?.textContent).toContain('Missing model name');
  expect(container?.textContent).toContain('Missing model code');
  expect(container?.textContent).toContain('Prompt invalid');
}

function runModelFormModalContentSuite() {
  it('renders the missing-provider fallback and closes it', verifyMissingProvidersState);
  it(
    'renders the model form inside the layout and wires all field handlers',
    verifyModelFormInteractions
  );
  it('renders a recoverable submit error above the form fields', verifySubmitErrorNotice);
  it('surfaces field-level validation errors for every model input', verifyFieldLevelErrors);
}

describe('ModelFormModalContent', runModelFormModalContentSuite);

it('shows speech controls and forwards voice changes without exposing the text prompt', () => {
  const onAudioChange = vi.fn();
  const base = createProps();
  renderContent({
    onAudioChange,
    formData: {
      ...base.formData,
      operation: 'speech',
      audio: { speech: { voiceId: 'voice', responseFormat: 'mp3' } },
    },
  });
  expect(container?.textContent).not.toContain(translate('settings.aiProviders.modelPromptLabel'));
  const voiceInput = Array.from(container?.querySelectorAll<HTMLInputElement>('input') ?? []).find(
    (input) => input.value === 'voice'
  );
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      voiceInput,
      'new-voice'
    );
    voiceInput?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(voiceInput?.getAttribute('aria-label')).toBe(
    translate('settings.aiProviders.modelAudioVoice')
  );
  expect(container?.querySelector('select[aria-label]')?.getAttribute('aria-label')).toBe(
    translate('settings.aiProviders.modelProviderLabel')
  );
  expect(
    Array.from(container?.querySelectorAll('select') ?? []).some(
      (select) =>
        select.getAttribute('aria-label') === translate('settings.aiProviders.modelOperationLabel')
    )
  ).toBe(true);
  expect(onAudioChange).toHaveBeenCalledWith({
    speech: { voiceId: 'new-voice', responseFormat: 'mp3' },
  });
  const label = translate('settings.aiProviders.modelAudioInstructions');
  const instructions = container!.querySelector<HTMLTextAreaElement>(
    `textarea[aria-label="${label}"]`
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      instructions,
      'Read calmly'
    );
    instructions.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const speech = { voiceId: 'voice', responseFormat: 'mp3' as const };
  expect(onAudioChange).toHaveBeenLastCalledWith({
    speech: { ...speech, instructions: 'Read calmly' },
  });
  renderContent({
    onAudioChange,
    formData: {
      ...base.formData,
      operation: 'speech',
      audio: { speech: { ...speech, instructions: 'Read calmly' } },
    },
  });
  const clearLabel = translate('shared.ui.clearField').replace('{field}', label);
  const clear = container!.querySelector<HTMLButtonElement>(`button[aria-label="${clearLabel}"]`)!;
  act(() => clear.click());
  expect(onAudioChange).toHaveBeenLastCalledWith({ speech });
  expect(document.activeElement).toBe(container!.querySelector(`textarea[aria-label="${label}"]`));
});

it('displays a known retirement date as read-only localized metadata', () => {
  const retirementAt = Date.parse('2030-04-25T10:30:00.000Z');
  const props = createProps();
  renderContent({ catalog: { ...props.catalog, lifecycle: 'deprecated', retirementAt } });
  const time = container?.querySelector('time');
  expect(time?.getAttribute('datetime')).toBe('2030-04-25T10:30:00.000Z');
  expect(time?.textContent).toContain('2030');
  expect(container?.textContent).toContain(translate('settings.aiProviders.modelRetirementDate'));
  expect(time?.closest('dd')).not.toBeNull();
});

it('renders the quiet disabled shared selector in empty catalog mode while keeping manual entry', () => {
  const base = createProps();
  const props = renderContent({ catalog: { ...base.catalog, mode: 'catalog', models: [] } });
  const missing = container?.querySelector<HTMLButtonElement>(
    '.sniptale-ai-model-selector-missing'
  );
  expect(missing?.disabled).toBe(true);
  expect(missing?.dataset['state']).toBe('empty');
  expect(missing?.textContent).toContain(translate('aiModal.modelsNotAvailable'));
  expect(container?.textContent).not.toContain(translate('settings.aiProviders.modelCatalogEmpty'));
  act(() => missing?.click());
  expect(props.catalog.onSelect).not.toHaveBeenCalled();
  const manual = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
    (button) => button.textContent === translate('settings.aiProviders.modelManualEntry')
  );
  act(() => manual?.click());
  expect(props.catalog.onManual).toHaveBeenCalledTimes(1);
});

it.each(['catalog', 'manual'] as const)(
  'requires explicit retirement permission before enabling a %s draft',
  (mode) => {
    const props = createProps();
    const onEnabledChange = vi.fn();
    const onRetirementOverrideChange = vi.fn();
    const formData = {
      ...props.formData,
      propertySource: mode,
      enabled: false,
      retirementOverride: false,
    };
    const catalog = {
      ...props.catalog,
      mode,
      lifecycle: 'retired' as const,
      selected: {
        id: 'known',
        providerId: props.formData.providerId,
        modelCode: 'scheduled',
        displayName: 'Scheduled',
      },
      onEnabledChange,
      onRetirementOverrideChange,
    };
    renderContent({ formData, catalog });
    const findStateChoiceRadios = (labelText: string) => {
      const labelNode = [...(container?.querySelectorAll('.sniptale-parameter-name') ?? [])].find(
        (node) => node.textContent?.trim() === labelText
      );
      const row = labelNode?.closest('.sniptale-parameter-row');
      return [...(row?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])];
    };
    const enabledRadios = findStateChoiceRadios(
      translate('settings.aiProviders.modelEnabledLabel')
    );
    expect(enabledRadios.length).toBe(2);
    expect(enabledRadios.every((button) => button.disabled)).toBe(true);
    const permissionRadios = findStateChoiceRadios(
      translate('settings.aiProviders.modelRetirementOverride')
    );
    if (mode === 'catalog') {
      expect(permissionRadios).toHaveLength(0);
    } else {
      expect(permissionRadios.length).toBe(2);
      act(() => permissionRadios[1]?.click());
      expect(onRetirementOverrideChange).toHaveBeenCalledWith(true);
      renderContent({ formData: { ...formData, retirementOverride: true }, catalog });
      const unlockedEnabledRadios = findStateChoiceRadios(
        translate('settings.aiProviders.modelEnabledLabel')
      );
      expect(unlockedEnabledRadios.every((button) => !button.disabled)).toBe(true);
      act(() => unlockedEnabledRadios[1]?.click());
      expect(onEnabledChange).toHaveBeenCalledWith(true);
    }
  }
);

it('hides the catalog reset noise for new manual drafts and surfaces recovery action in submit alert', () => {
  const onRefreshConnections = vi.fn();
  const base = createProps();
  renderContent({
    errors: { submit: 'Provider changed', audio: 'Invalid voice' },
    catalog: {
      ...base.catalog,
      mode: 'manual',
      models: [],
      selected: undefined,
      onRefreshConnections,
    },
  });

  expect(container?.textContent).not.toContain(translate('settings.aiProviders.modelResetCatalog'));
  expect(container?.textContent).not.toContain(
    translate('settings.aiProviders.modelResetUnavailable')
  );
  const alert = container?.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain('Provider changed');
  const refresh = Array.from(alert?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
    (button) => button.textContent === translate('settings.aiProviders.modelRefreshConnections')
  );
  expect(refresh).toBeDefined();
  act(() => refresh?.click());
  expect(onRefreshConnections).toHaveBeenCalledTimes(1);

  const parameters = container?.querySelector<HTMLDetailsElement>(
    'details[data-ui="settings.ai-model.parameters"]'
  );
  expect(parameters?.open).toBe(true);
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
