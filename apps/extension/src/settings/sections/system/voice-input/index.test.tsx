// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  content: vi.fn(() => null),
  useController: vi.fn(() => ({ marker: 'voice-controller' })),
}));

vi.mock('./content', () => ({
  VoiceInputSettingsContent: mocks.content,
  VoiceInputPreferencesPanel: () => <div>microphones</div>,
}));
vi.mock('./use-voice-input', () => ({
  useVoiceInputSettings: mocks.useController,
  useEditorVoiceSettings: () => ({
    preferences: { enabled: true, saving: false, correction: { enabled: true } },
  }),
}));

import { VoiceInputSettingsSection } from './index';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('binds the reusable voice-input controller to the Settings consumer', () => {
  act(() => root.render(<VoiceInputSettingsSection />));
  expect(mocks.useController).toHaveBeenCalledOnce();
  expect(mocks.content).toHaveBeenCalledWith({ marker: 'voice-controller' }, undefined);
});

vi.mock('./use-microphone-capability', () => ({
  useMicrophoneCapability: () => ({
    state: { devices: [], loading: false },
    actions: { refresh: mocks.refresh },
  }),
}));
vi.mock('./model-preferences', () => ({ VoiceModelPreferences: () => <div>models</div> }));
vi.mock('../../../../platform/i18n', () => ({ translate: (key: string) => key }));
it('offers configured models, microphone and disclosures without browser recognition', () => {
  vi.stubEnv('MODE', 'standalone');
  try {
    act(() => root.render(<VoiceInputSettingsSection />));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.useController).not.toHaveBeenCalled();
    for (const name of ['models', 'microphones', 'audioDisclosure', 'textDisclosure'])
      expect(container.textContent).toContain(name);
  } finally {
    vi.unstubAllEnvs();
  }
});
