// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VoiceModelPreferences } from './model-preferences';
import type { VoiceInputSettingsController } from './controller-contract';
vi.mock('../../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('../../../../features/ai/model-selector', () => ({
  AIModelSelector: (props: { onSelect(id: string): void; disabled: boolean }) => (
    <button disabled={props.disabled} onClick={() => props.onSelect('chosen')}>
      Choose configured model
    </button>
  ),
}));
const empty = {
  chromeAiEnabled: false,
  globalSystemPrompt: '',
  models: [],
  providers: [],
};
function createController(): Pick<VoiceInputSettingsController, 'models' | 'preferences'> {
  return {
    preferences: {
      backend: 'browser',
      transcription: null,
      correction: { enabled: false, model: null },
      language: 'ru-RU',
      microphoneDeviceId: null,
      mode: 'local-first',
      saving: false,
      setBackend: vi.fn().mockResolvedValue(undefined),
      setCorrectionEnabled: vi.fn().mockResolvedValue(undefined),
      setLanguage: vi.fn().mockResolvedValue(undefined),
      setMode: vi.fn().mockResolvedValue(undefined),
      setMicrophoneDeviceId: vi.fn().mockResolvedValue(undefined),
    },
    models: {
      transcription: empty,
      correction: empty,
      transcriptionUnavailable: false,
      correctionUnavailable: false,
      transcriptionSelectionId: null,
      correctionSelectionId: null,
      loading: false,
      error: false,
      prompt: 'Keep my words',
      promptDirty: true,
      promptSaving: false,
      refresh: vi.fn().mockResolvedValue(undefined),
      setPrompt: vi.fn(),
      savePrompt: vi.fn().mockResolvedValue(undefined),
      resetPrompt: vi.fn().mockResolvedValue(undefined),
      selectTranscription: vi.fn().mockResolvedValue(undefined),
      selectCorrection: vi.fn().mockResolvedValue(undefined),
    },
  };
}
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
it('uses the incumbent segmented backend control and correction switch', () => {
  const controller = createController();
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  expect(
    container.querySelector(
      '[data-ui="settings.voice.backend"] [data-ui="shared.ui.compact-inspector.segmented-row"]'
    )
  ).not.toBeNull();
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).toBeNull();
  const model = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'settings.voiceInput.backendModel'
  );
  act(() => model?.click());
  expect(controller.preferences.setBackend).toHaveBeenCalledWith('model');
  controller.preferences.backend = 'model';
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  const correctionOn = [
    ...container.querySelectorAll<HTMLButtonElement>(
      '[data-ui="settings.voice.correction"] [role="radio"]'
    ),
  ][1];
  act(() => correctionOn?.click());
  expect(controller.preferences.setCorrectionEnabled).toHaveBeenCalledWith(true);
});
it('shows configured model selectors and local correction prompt controls', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  controller.preferences.correction.enabled = true;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).not.toBeNull();
  expect(container.querySelector('[data-ui="settings.voice.correction-model"]')).not.toBeNull();
  expect(container.textContent).not.toContain('settings.voiceInput.audioDisclosure');
  expect(container.textContent).not.toContain('settings.voiceInput.textDisclosure');
  expect(container.querySelector('textarea')?.value).toBe('Keep my words');
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="settings.voice.prompt-save"]')?.click()
  );
  expect(controller.models.savePrompt).toHaveBeenCalledOnce();
  expect(container.querySelector('a')).toBeNull();
});

it('routes model selection, prompt editing and reset through their existing controllers', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  controller.preferences.correction.enabled = true;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  for (const kind of ['transcription', 'correction']) {
    act(() =>
      container
        .querySelector<HTMLButtonElement>(`[data-ui="settings.voice.${kind}-model"] button`)
        ?.click()
    );
  }
  expect(controller.models.selectTranscription).toHaveBeenCalledWith('chosen');
  expect(controller.models.selectCorrection).toHaveBeenCalledWith('chosen');
  const field = container.querySelector('textarea');
  if (!field) throw new Error('Correction instructions field is missing');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      field,
      'Preserve technical names'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(controller.models.setPrompt).toHaveBeenCalledWith('Preserve technical names');
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="settings.voice.prompt-reset"]')?.click()
  );
  expect(controller.models.resetPrompt).toHaveBeenCalledOnce();
});
it('offers catalogue reload after failure and disables editing during an owned operation', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  controller.preferences.correction.enabled = true;
  controller.models.error = true;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'settings.voiceInput.modelsError'
  );
  const reload = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'settings.voiceInput.reloadModels'
  );
  act(() => reload?.click());
  expect(controller.models.refresh).toHaveBeenCalledOnce();
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled />));
  expect(container.querySelector('textarea')?.disabled).toBe(true);
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="settings.voice.prompt-reset"]')?.click()
  );
  expect(controller.models.resetPrompt).not.toHaveBeenCalled();
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="settings.voice.correction-model"] button')
      ?.disabled
  ).toBe(true);
});

it('shows transcription configuration only for the selected model backend', () => {
  const controller = createController();
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).toBeNull();
  controller.preferences.backend = 'model';
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).not.toBeNull();
});

it('hides saved model correction and catalogue failures in Chrome and restores the model draft', () => {
  const controller = createController();
  controller.preferences.correction.enabled = true;
  controller.models.error = true;
  const render = () =>
    act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  render();
  expect(container.querySelector('[role="switch"]')).toBeNull();
  expect(container.querySelector('[data-ui="settings.voice.correction-model"]')).toBeNull();
  expect(container.querySelector('textarea')).toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('a')).toBeNull();
  controller.preferences.backend = 'model';
  render();
  expect(container.querySelector('textarea')?.value).toBe('Keep my words');
  controller.preferences.backend = 'browser';
  render();
  controller.preferences.backend = 'model';
  render();
  expect(container.querySelector('textarea')?.value).toBe('Keep my words');
  expect(controller.preferences.setCorrectionEnabled).not.toHaveBeenCalled();
  expect(controller.models.setPrompt).not.toHaveBeenCalled();
});

it('offers Off, Chrome and custom AI while off hides retained model fields', () => {
  const controller = createController();
  controller.preferences.enabled = false;
  controller.preferences.backend = 'model';
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  const off = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'settings.voiceInput.backendOff'
  );
  expect(off?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).toBeNull();
  act(() => off?.click());
  expect(controller.preferences.setBackend).toHaveBeenCalledWith('off');
});

it('explains unresolved voice approvals beside each selector without replacing their identity', () => {
  const controller = createController();
  const approval = {
    modelId: 'gone',
    approvedProviderId: 'provider',
    approvedModelCode: 'retired-model',
    approvedDestination: `sha256:${'a'.repeat(64)}`,
  };
  controller.preferences.backend = 'model';
  controller.preferences.transcription = approval;
  controller.preferences.correction = { enabled: true, model: approval };
  controller.models.transcriptionUnavailable = true;
  controller.models.correctionUnavailable = true;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  for (const kind of ['transcription', 'correction']) {
    const message = container.querySelector(
      `[data-ui="settings.voice.${kind}-model"] [role="alert"]`
    );
    expect(message?.textContent).toContain('aiModal.modelSelectionUnavailable');
    expect(message?.textContent).toContain('retired-model');
  }
  expect(controller.models.selectTranscription).not.toHaveBeenCalled();
  expect(controller.models.selectCorrection).not.toHaveBeenCalled();
});

it('exposes the existing refresh action for an empty catalog without a false network error', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  const refresh = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'settings.voiceInput.reloadModels'
  );
  expect(refresh).toBeDefined();
  expect(container.textContent).not.toContain('settings.voiceInput.modelsError');
  act(() => refresh?.click());
  expect(controller.models.refresh).toHaveBeenCalledOnce();
  expect(controller.models.selectTranscription).not.toHaveBeenCalled();
});

it('blocks model reads while correction instructions own Save or Reset', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  controller.preferences.correction.enabled = true;
  controller.models.promptSaving = true;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  const selectors = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.textContent === 'Choose configured model'
  );
  expect(selectors).toHaveLength(2);
  expect(selectors.every((button) => button.disabled)).toBe(true);
  const refresh = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'settings.voiceInput.reloadModels'
  );
  expect(refresh?.disabled).toBe(true);
  expect(container.querySelector('textarea')?.disabled).toBe(true);
});

it('offers only off and configured model recognition in the standalone package', () => {
  vi.stubEnv('MODE', 'standalone');
  try {
    const controller = createController();
    controller.preferences.backend = 'model';
    act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
    expect(container.textContent).not.toContain('settings.voiceInput.backendBrowser');
    expect(container.textContent).toContain('settings.voiceInput.backendOff');
    expect(
      container.querySelector('[data-ui="settings.voice.transcription-model"]')
    ).not.toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps populated selectors interactive during the refresh triggered by opening them', () => {
  const controller = createController();
  controller.preferences.backend = 'model';
  controller.preferences.correction.enabled = true;
  controller.models.loading = true;
  const catalog = {
    ...empty,
    models: [{ id: 'id', providerId: 'p', modelCode: 'm', displayName: 'Demo' }],
  };
  controller.models.transcription = catalog;
  controller.models.correction = catalog;
  act(() => root.render(<VoiceModelPreferences controller={controller} disabled={false} />));
  for (const kind of ['transcription', 'correction']) {
    expect(
      container.querySelector<HTMLButtonElement>(`[data-ui="settings.voice.${kind}-model"] button`)
        ?.disabled
    ).toBe(false);
  }
});
