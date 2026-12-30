// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPressScope } from '@sniptale/ui/control-language/press';

const { productSelectSpy } = vi.hoisted(() => ({ productSelectSpy: vi.fn() }));

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-form-controls')>()),
  ProductSelect: (props: {
    'aria-label': string;
    options: { label: string; value: string }[];
    value: string;
    onChange(value: string): void;
  }) => {
    productSelectSpy(props);
    return (
      <button
        type="button"
        role="combobox"
        aria-controls="voice-input-options"
        aria-expanded="false"
        aria-label={props['aria-label']}
      >
        {props.options.find((option) => option.value === props.value)?.label}
      </button>
    );
  },
}));

vi.mock('./history', () => ({
  VoiceInputHistoryPanel: () => <div data-ui="test.voice-history" />,
}));

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { VoiceInputSettingsContent } from './content';
import type { VoiceInputSettingsController } from './controller-contract';

let container: HTMLDivElement;
let root: Root;

type ControllerOverrides = {
  actions?: Partial<VoiceInputSettingsController['actions']>;
  models?: Partial<VoiceInputSettingsController['models']>;
  preferences?: Partial<VoiceInputSettingsController['preferences']>;
  status?: Omit<Partial<VoiceInputSettingsController['status']>, 'snapshot'> & {
    snapshot?: Partial<VoiceInputSettingsController['status']['snapshot']>;
  };
  transcript?: Partial<VoiceInputSettingsController['transcript']>;
};

function createController(overrides: ControllerOverrides = {}): VoiceInputSettingsController {
  const snapshot: VoiceInputSettingsController['status']['snapshot'] = {
    apiFlavor: 'standard',
    busyOwner: null,
    effectiveMode: null,
    errorCode: null,
    fallbackReason: null,
    language: 'ru-RU',
    localAvailability: 'downloadable',
    phase: 'idle',
    quality: 'dictation',
    qualitySupported: true,
    requestedMode: 'local-first',
    sessionId: null,
    ...overrides.status?.snapshot,
  };
  return {
    actions: {
      installPackage: vi.fn().mockResolvedValue(undefined),
      refresh: vi.fn().mockResolvedValue(undefined),
      requestMicrophone: vi.fn().mockResolvedValue(undefined),
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
      cancel: vi.fn(),
      ...overrides.actions,
    },
    models: {
      transcription: {
        models: [],
        providers: [],
      },
      correction: {
        models: [],
        providers: [],
      },
      transcriptionUnavailable: false,
      correctionUnavailable: false,
      transcriptionSelectionId: null,
      correctionSelectionId: null,
      loading: false,
      error: false,
      prompt: '',
      promptSaving: false,
      promptDirty: false,
      refresh: vi.fn().mockResolvedValue(undefined),
      setPrompt: vi.fn(),
      savePrompt: vi.fn().mockResolvedValue(undefined),
      resetPrompt: vi.fn().mockResolvedValue(undefined),
      selectTranscription: vi.fn().mockResolvedValue(undefined),
      selectCorrection: vi.fn().mockResolvedValue(undefined),
      ...overrides.models,
    },
    preferences: {
      backend: 'browser',
      transcription: null,
      correction: { enabled: false, model: null },
      setBackend: vi.fn().mockResolvedValue(undefined),
      setCorrectionEnabled: vi.fn().mockResolvedValue(undefined),
      language: 'ru-RU',
      microphoneDeviceId: null,
      mode: 'local-first',
      saving: false,
      setLanguage: vi.fn().mockResolvedValue(undefined),
      setMicrophoneDeviceId: vi.fn().mockResolvedValue(undefined),
      setMode: vi.fn().mockResolvedValue(undefined),
      ...overrides.preferences,
    },
    status: {
      audioLevel: 0,
      audioPeaks: Array.from({ length: 16 }, () => 0),
      checking: false,
      error: null,
      installing: false,
      microphoneAccess: 'prompt',
      microphones: [],
      microphonesLoading: false,
      ...overrides.status,
      snapshot,
    },
    transcript: {
      finalText: '',
      interimText: '',
      setFinalText: vi.fn(),
      ...overrides.transcript,
    },
  };
}

function render(controller: VoiceInputSettingsController): void {
  act(() =>
    root.render(
      <CommandPressScope value>
        <VoiceInputSettingsContent {...controller} />
      </CommandPressScope>
    )
  );
}

function button(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(label)
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  productSelectSpy.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('voice input Settings content', () => {
  it('explains unavailable local dictation without offering an impossible installation', () => {
    render(
      createController({
        status: {
          microphoneAccess: 'granted',
          snapshot: { localAvailability: 'unavailable' },
        },
      })
    );
    expect(container.textContent).toContain('settings.voiceInput.localPackageUnavailable');
    expect(container.textContent).toContain(
      'settings.voiceInput.localPackageUnavailableDescription'
    );
    expect(button('settings.voiceInput.install')).toBeUndefined();
    expect(button('settings.voiceInput.start')?.disabled).toBe(false);
  });

  it.each(['network', 'service-not-allowed'] as const)(
    'distinguishes the %s recognition error',
    (errorCode) => {
      render(createController({ status: { snapshot: { errorCode, phase: 'error' } } }));
      const expected = errorCode === 'network' ? 'errorNetwork' : 'errorServiceNotAllowed';
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        `settings.voiceInput.${expected}`
      );
    }
  );

  it('does not claim recognition is listening while only the microphone has a signal', () => {
    render(
      createController({
        status: {
          audioLevel: 0.8,
          microphoneAccess: 'granted',
          snapshot: { phase: 'starting', sessionId: 'pending-audio' },
        },
      })
    );
    expect(container.textContent).toContain('settings.voiceInput.phaseStarting');
    expect(container.textContent).not.toContain('settings.voiceInput.phaseListening');
  });

  it('requires microphone permission and exposes disclosure and language controls', () => {
    const controller = createController();
    render(controller);

    expect(button('settings.voiceInput.start')?.disabled).toBe(true);
    expect(button('settings.voiceInput.allowMicrophone')).toBeTruthy();
    expect(button('settings.voiceInput.install')).toBeUndefined();
    expect(container.textContent).toContain('settings.voiceInput.localDisclosure');
    expect(container.textContent).toContain('settings.voiceInput.browserDisclosure');
    expect(container.textContent).not.toContain('settings.voiceInput.clear');
    expect(container.querySelectorAll('select')).toHaveLength(0);
    expect(container.querySelectorAll('[role="combobox"]')).toHaveLength(3);

    render(createController({ status: { microphoneAccess: 'granted' } }));
    expect(button('settings.voiceInput.install')).toBeTruthy();
  });

  it('shows interim plus final text read-only while listening and supports explicit stop', () => {
    const controller = createController({
      status: {
        microphoneAccess: 'granted',
        snapshot: { effectiveMode: 'local', phase: 'listening', sessionId: 'session-1' },
      },
      transcript: { finalText: 'Готово. ', interimText: 'Промежуточно' },
    });
    render(controller);

    const textarea = container.querySelector('textarea');
    expect(textarea?.value).toBe('Готово. Промежуточно');
    expect(textarea?.readOnly).toBe(true);
    act(() => button('settings.voiceInput.stop')?.click());
    expect(controller.actions.stop).toHaveBeenCalledOnce();
  });

  it('keeps the owned checking session stoppable without exposing duplicate Start', () => {
    const controller = createController({
      status: {
        microphoneAccess: 'granted',
        snapshot: { phase: 'checking', sessionId: 'session-1' },
      },
    });
    render(controller);

    expect(button('settings.voiceInput.microphoneActive')).toBeUndefined();
    expect(button('settings.voiceInput.stop')).toBeTruthy();
    act(() => button('settings.voiceInput.stop')?.click());
    expect(controller.actions.stop).toHaveBeenCalledOnce();
  });

  it('surfaces media contention as an alert', () => {
    render(
      createController({
        status: {
          microphoneAccess: 'granted',
          snapshot: { busyOwner: 'video-recording' },
        },
      })
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'settings.voiceInput.busyVideo'
    );
  });

  it('does not report its own active microphone lease as contention', () => {
    render(
      createController({
        status: {
          microphoneAccess: 'granted',
          snapshot: {
            busyOwner: 'speech-recognition',
            phase: 'starting',
            sessionId: 'owned-session',
          },
        },
      })
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();

    render(
      createController({
        status: {
          microphoneAccess: 'granted',
          snapshot: { busyOwner: 'speech-recognition', errorCode: 'busy-speech' },
        },
      })
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'settings.voiceInput.busySpeech'
    );
  });

  it('selects a concrete microphone without rendering its device id as a label', () => {
    const controller = createController({
      status: {
        microphoneAccess: 'granted',
        microphones: [{ deviceId: 'private-device-id', label: 'Desk microphone' }],
      },
    });
    render(controller);
    const microphoneSelect = [...container.querySelectorAll('[role="combobox"]')].find(
      (element) => element.getAttribute('aria-label') === 'settings.voiceInput.microphoneLabel'
    );
    const microphoneProps = productSelectSpy.mock.calls.find(
      ([props]) => props['aria-label'] === 'settings.voiceInput.microphoneLabel'
    )?.[0];
    expect(microphoneProps?.options).toContainEqual({
      label: 'Desk microphone',
      value: 'private-device-id',
    });
    expect(microphoneSelect?.textContent).not.toContain('private-device-id');
    act(() => microphoneProps?.onChange('private-device-id'));
    expect(controller.preferences.setMicrophoneDeviceId).toHaveBeenCalledWith('private-device-id');
  });

  it('keeps a short press active and stops a held push-to-talk press on release', () => {
    vi.useFakeTimers();
    const controller = createController({ status: { microphoneAccess: 'granted' } });
    render(controller);
    const microphoneButton = button('settings.voiceInput.start')!;
    const shortDown = new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
    });
    const shortUp = new PointerEvent('pointerup', {
      bubbles: true,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
    });
    act(() => {
      microphoneButton.dispatchEvent(shortDown);
      vi.advanceTimersByTime(100);
      microphoneButton.dispatchEvent(shortUp);
    });
    expect(controller.actions.start).toHaveBeenCalledOnce();
    expect(controller.actions.stop).not.toHaveBeenCalled();

    const heldDown = new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
    });
    const heldUp = new PointerEvent('pointerup', {
      bubbles: true,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
    });
    act(() => {
      microphoneButton.dispatchEvent(heldDown);
      vi.advanceTimersByTime(450);
    });
    expect(button('settings.voiceInput.releaseToStop')).toBeTruthy();
    act(() => {
      microphoneButton.dispatchEvent(heldUp);
    });
    expect(controller.actions.start).toHaveBeenCalledTimes(2);
    expect(controller.actions.stop).toHaveBeenCalledOnce();
  });

  it('renders real centered amplitude peaks and live status without a percentage readout', () => {
    render(
      createController({
        status: {
          audioLevel: 0.42,
          audioPeaks: Array.from({ length: 16 }, (_, index) => (index + 1) / 16),
          microphoneAccess: 'granted',
          snapshot: { phase: 'listening', sessionId: 'session-1' },
        },
      })
    );

    const meter = container.querySelector('[role="meter"]');
    expect(meter?.getAttribute('aria-valuemax')).toBe('100');
    expect(meter?.getAttribute('aria-valuemin')).toBe('0');
    expect(meter?.getAttribute('aria-valuenow')).toBe('42');
    expect(meter?.querySelectorAll('[data-audio-peak]')).toHaveLength(16);
    expect(container.querySelector('output')).toBeNull();
    expect(container.textContent).not.toContain('%');
    expect(meter?.getAttribute('aria-valuetext')).toBe('settings.voiceInput.signalDetected');
    expect(container.querySelector('[data-ui="settings.voice.test-status"]')?.textContent).toBe(
      'settings.voiceInput.signalDetected'
    );
    expect(container.textContent).not.toContain('settings.voiceInput.signalPrivacy');
    expect(container.textContent).not.toContain('settings.voiceInput.signalLabel');
  });

  it('surfaces truthful test workbench statuses and cancel control during pending processing', () => {
    const controller = createController({
      status: {
        microphoneAccess: 'granted',
        snapshot: { phase: 'processing-asr', sessionId: 'session-2' },
      },
    });
    render(controller);
    expect(container.querySelector('[data-ui="settings.voice.test-status"]')?.textContent).toBe(
      'settings.voiceInput.phaseProcessingAsr'
    );
    const cancel = container.querySelector<HTMLButtonElement>('[data-ui="settings.voice.cancel"]');
    expect(cancel).not.toBeNull();
    act(() => cancel?.click());
    expect(controller.actions.cancel).toHaveBeenCalledOnce();
  });
});

it('omits Chrome mode, API and local package diagnostics for the model backend', () => {
  render(createController({ preferences: { backend: 'model' } }));
  expect(container.querySelector('[aria-label="settings.voiceInput.modeLabel"]')).toBeNull();
  expect(container.textContent).not.toContain('settings.voiceInput.apiStatus');
  expect(container.textContent).not.toContain('settings.voiceInput.packageStatus');
  expect(container.textContent).not.toContain('settings.voiceInput.localDisclosure');
  expect(container.textContent).not.toContain('settings.voiceInput.browserDisclosure');
  expect(container.textContent).toContain('settings.voiceInput.microphoneStatus');
});

it('lets Chrome start despite a dormant enabled correction without a configured model', () => {
  const controller = createController({
    preferences: { backend: 'browser', correction: { enabled: true, model: null } },
    status: { microphoneAccess: 'granted' },
  });
  render(controller);
  expect(button('settings.voiceInput.start')?.disabled).toBe(false);
  expect(container.querySelector('[data-ui="settings.voice.correction"]')).toBeNull();
});

it('does not mount history or history controls for Chrome', () => {
  render(createController({ preferences: { backend: 'browser' } }));
  expect(container.querySelector('[data-ui="test.voice-history"]')).toBeNull();
});
it('shows only the selector when voice input is off and retains model settings', () => {
  render(createController({ preferences: { enabled: false, backend: 'model' } }));
  expect(container.querySelector('[data-ui="settings.voice.backend"]')).not.toBeNull();
  expect(container.querySelector('textarea')).toBeNull();
  expect(container.querySelector('[role="meter"]')).toBeNull();
  expect(container.querySelector('[data-ui="test.voice-history"]')).toBeNull();
  expect(container.querySelector('[data-ui="settings.voice.transcription-model"]')).toBeNull();
});
it('keeps recognition language inside Chrome settings and opens model history in a drawer', () => {
  render(createController({ preferences: { backend: 'model' } }));
  expect(container.querySelector('[aria-label="settings.voiceInput.languageLabel"]')).toBeNull();
  expect(container.querySelector('[data-ui="test.voice-history"]')).toBeNull();
  expect(container.textContent).not.toContain('settings.voiceInput.historyDescription');
  const openHistory = container.querySelector<HTMLButtonElement>(
    '[data-ui="settings.voice.history-open"]'
  );
  expect(openHistory).not.toBeNull();
  openHistory?.focus();
  act(() => {
    openHistory?.click();
  });
  expect(container.querySelector('[role="dialog"] [data-ui="test.voice-history"]')).not.toBeNull();
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(openHistory);
});

it('stops the compact active microphone control on a real pointer press', () => {
  const controller = createController({
    status: {
      microphoneAccess: 'granted',
      snapshot: { phase: 'listening', sessionId: 'active-pointer' },
    },
  });
  render(controller);
  const stop = container.querySelector('[data-ui="settings.voice.stop"]');
  act(() => stop?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  expect(controller.actions.stop).toHaveBeenCalledOnce();
});

it.each([
  ['provider-invalid-credential', 'providerStatusInvalidKey'],
  ['provider-permission-denied', 'providerStatusDenied'],
  ['provider-quota-exceeded', 'providerStatusQuota'],
  ['provider-rate-limited', 'providerStatusRate'],
  ['provider-service-error', 'providerStatusUnavailable'],
  ['provider-host-permission-required', 'providerStatusPermission'],
  ['provider-secret-locked', 'providerStatusLocked'],
  ['provider-unavailable', 'providerStatusUnavailable'],
] as const)('explains %s in the existing Settings alert', (errorCode, key) => {
  render(createController({ status: { snapshot: { errorCode, phase: 'error' } } }));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    `settings.aiProviders.${key}`
  );
});

it('explains why Start is disabled when model selection or microphone is unavailable', () => {
  render(
    createController({
      preferences: { backend: 'model' },
      status: { microphoneAccess: 'granted' },
    })
  );
  expect(button('settings.voiceInput.start')?.disabled).toBe(true);
  expect(container.querySelector('[data-ui="settings.voice.test-status"]')?.textContent).toBe(
    'aiModal.modelNotSelected'
  );

  render(
    createController({
      models: { transcriptionSelectionId: 'asr-1', correctionSelectionId: null },
      preferences: { backend: 'model', correction: { enabled: true, model: null } },
      status: { microphoneAccess: 'granted' },
    })
  );
  expect(button('settings.voiceInput.start')?.disabled).toBe(true);
  expect(container.querySelector('[data-ui="settings.voice.test-status"]')?.textContent).toBe(
    'aiModal.modelNotSelected'
  );

  render(
    createController({
      preferences: { backend: 'browser', microphoneDeviceId: 'disconnected-mic' },
      status: { microphoneAccess: 'granted', microphones: [] },
    })
  );
  expect(button('settings.voiceInput.start')?.disabled).toBe(true);
  expect(container.querySelector('[data-ui="settings.voice.test-status"]')?.textContent).toBe(
    'settings.voiceInput.microphoneUnavailable'
  );
});
