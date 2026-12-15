// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { startEditorServices } from './standalone';
import { installEditorServices } from '../../platform/runtime-messaging/standalone';

const deps = vi.hoisted(() => ({
  transcribe: vi.fn(),
  correct: vi.fn(),
  loadSettings: vi.fn(),
  query: vi.fn(async (): Promise<unknown> => ({ success: true })),
  prepare: vi.fn(async () => {}),
  resetParticipant: vi.fn(),
  mutate: vi.fn(),
  receive: vi.fn(),
  disconnect: vi.fn(),
  cancelActiveJob: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('../../platform/runtime-messaging/standalone', () => ({
  installEditorServices: vi.fn(() => deps.dispose),
}));
vi.mock('../../composition/persistence/ai-settings', () => ({
  loadVoiceInputCorrectionSystemPrompt: async () => 'prompt',
  readAiStorageReadiness: async () => ({ requiresReset: true }),
  initializeAiStorageAccess: vi.fn(),
}));
vi.mock('../secret-protection/composition', () => ({
  createBackgroundSecretProtection: () => ({
    service: { ...deps, readStatus: async () => ({ mode: 'transparent' }) },
    bindSync: vi.fn(),
  }),
}));
vi.mock('./audio/service', () => ({
  createAudioJobService: () => ({ ...deps, connect: () => deps }),
}));
vi.mock('./settings/mutations', () => ({ createAiSettingsMutator: () => deps.mutate }));
vi.mock('./settings/query-service', () => ({
  resolveAISettingsQueryResponse: deps.query,
}));

it('prepares protection once, retries failure and limits key management to settings', async () => {
  startEditorServices();
  const owner = vi.mocked(installEditorServices).mock.calls[0]![0];
  const status = {
    type: MessageType.AI_SETTINGS_MUTATION,
    operation: 'read-secret-protection-status',
  };
  deps.prepare.mockRejectedValueOnce(new Error('private'));
  expect(await owner.request(status, true)).toEqual({ success: false, error: 'unavailable' });
  expect(await owner.request(status, true)).toMatchObject({
    secretProtectionStatus: { mode: 'transparent' },
  });
  expect(deps.resetParticipant).toHaveBeenCalledWith('ai');
  expect(await owner.request(status, false)).toMatchObject({ success: false });
  const lock = { ...status, operation: 'lock-secret-passphrase-protection' };
  expect(await owner.request(lock, false)).toMatchObject({ success: false });
  expect(await owner.request(lock, true)).toMatchObject({ success: true });
  expect(deps.mutate).toHaveBeenCalledTimes(1);
  const query = {
    type: MessageType.AI_SETTINGS_QUERY,
    operation: 'read-settings-page-runtime-data',
  };
  expect(await owner.request(query, false)).toMatchObject({ success: false });
  expect(await owner.request(query, true)).toMatchObject({ success: true });
  expect(await owner.request({}, true)).toMatchObject({ success: false });
  expect(deps.prepare).toHaveBeenCalledTimes(2);
  const port = owner.audio(vi.fn());
  expect(() => port.receive({})).toThrow('invalid-request');
  port.receive({ type: 'cancel', requestId: crypto.randomUUID() });
  expect(deps.receive).toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(deps.dispose).toHaveBeenCalled();
  expect(deps.cancelActiveJob).toHaveBeenCalled();
});

vi.mock('../../composition/persistence/settings', () => ({ loadSettings: deps.loadSettings }));
vi.mock('../voice-input/processing', () => ({
  transcribeVoiceAudio: deps.transcribe,
  getVoiceInputProcessingErrorCode: (e: Error) => e.message,
}));
vi.mock('./llm/voice-correction', () => ({ correctVoiceTranscript: deps.correct }));

it('limits CLI writes to new connections and bound models', async () => {
  startEditorServices();
  const configure = (
    window as Window & { sniptaleConfigureAI?: (input: unknown) => Promise<unknown> }
  ).sniptaleConfigureAI!;
  const providerId = crypto.randomUUID(),
    modelId = crypto.randomUUID();
  const provider = {
    id: providerId,
    name: 'Demo',
    connectionType: 'openai-compatible',
    baseUrl: 'https://example.com/v1',
    incarnation: 'latest',
    destinationBinding: 'sha256:' + '1'.repeat(64),
    hasStoredApiKey: true,
  };
  const model = {
    id: modelId,
    providerId,
    modelCode: 'basic',
    operation: 'text',
    systemPrompt: 'private',
  };
  deps.query.mockResolvedValue({
    modelSelection: { providers: [provider], models: [model], globalSystemPrompt: 'private' },
  });
  deps.mutate.mockClear();
  const list = JSON.stringify(await configure({ operation: 'list' }));
  expect(list).not.toContain('private');
  expect(list).not.toContain('example.com');
  expect(list).toContain('basic');
  const addition = {
    operation: 'add-model',
    providerId,
    providerIncarnation: 'latest',
    modelCode: 'basic',
    task: 'text',
  };
  const selection = {
    operation: 'select',
    scenario: 'video-text-edit',
    modelId,
    destinationBinding: provider.destinationBinding,
  };
  const connection = {
    operation: 'add-provider',
    name: 'Demo',
    baseUrl: provider.baseUrl,
    connectionType: provider.connectionType,
    apiKey: 'private',
  };
  for (const input of [
    { ...addition, providerIncarnation: 'old' },
    { ...selection, destinationBinding: 'stale' },
    { operation: 'reset-secret-passphrase-protection' },
    { ...connection, id: providerId },
    { ...connection, connectionType: 'chrome-built-in' },
  ])
    await expect(configure(input)).rejects.toThrow();
  expect(deps.mutate).not.toHaveBeenCalled();
  await expect(configure(connection)).resolves.toEqual({ providerId: expect.any(String) });
  await expect(configure(addition)).resolves.toEqual({ modelId: expect.any(String) });
  await expect(configure(selection)).resolves.toEqual({ scenario: selection.scenario, modelId });
  expect(deps.mutate).toHaveBeenCalledTimes(3);
  window.dispatchEvent(new Event('pagehide'));
  expect(Reflect.get(window, 'sniptaleConfigureAI')).toBeUndefined();
});

it('lists only the manual copy of a catalog model until automatic management is active', async () => {
  startEditorServices();
  const configure = (
    window as Window & { sniptaleConfigureAI?: (input: unknown) => Promise<unknown> }
  ).sniptaleConfigureAI!;
  const provider = {
    id: crypto.randomUUID(),
    management: 'manual',
    connectionType: 'openai-compatible',
    destinationBinding: 'sha256:' + '1'.repeat(64),
  };
  const manual = {
    id: crypto.randomUUID(),
    providerId: provider.id,
    source: 'manual',
    operation: 'speech',
    modelCode: 'demo-tts',
  };
  const automatic = { ...manual, id: crypto.randomUUID(), source: 'catalog' };
  const selection = {
    operation: 'select',
    scenario: 'gallery-speech',
    destinationBinding: provider.destinationBinding,
    modelId: automatic.id,
  };
  deps.query.mockResolvedValue({
    modelSelection: { providers: [provider], models: [automatic, manual] },
  });
  deps.mutate.mockClear();
  await expect(configure(selection)).rejects.toThrow('unavailable');
  expect(deps.mutate).not.toHaveBeenCalled();
  await expect(configure({ operation: 'list' })).resolves.toMatchObject({
    models: [{ id: manual.id }],
  });
  await expect(configure({ ...selection, modelId: manual.id })).resolves.toMatchObject({
    modelId: manual.id,
  });
  provider.management = 'automatic';
  await expect(configure({ operation: 'list' })).resolves.toMatchObject({
    models: [{ id: automatic.id }, { id: manual.id }],
  });
  await expect(configure(selection)).resolves.toMatchObject({ modelId: automatic.id });
  window.dispatchEvent(new Event('pagehide'));
});

it('rejects concurrent and stale dictation and preserves the transcript if correction fails', async () => {
  startEditorServices();
  const owner = vi.mocked(installEditorServices).mock.calls.at(-1)![0];
  const selection = {
    modelId: 'a',
    approvedProviderId: 'p',
    approvedDestination: 'sha256:' + '1'.repeat(64),
    approvedModelCode: 'm',
  };
  const preferences = {
    enabled: true,
    backend: 'model',
    language: 'ru-RU',
    mode: 'local-first',
    microphoneDeviceId: null,
    transcription: selection,
    correction: { enabled: true, model: selection },
  } as const;
  const input = {
    audio: new Blob(),
    durationSeconds: 1,
    preferences,
    signal: new AbortController().signal,
  };
  deps.loadSettings.mockResolvedValue({ voiceInput: preferences });
  deps.transcribe.mockResolvedValue('raw');
  deps.correct.mockResolvedValueOnce('corrected').mockRejectedValueOnce(new Error('private'));
  const first = owner.recognize(input);
  await expect(owner.recognize(input)).rejects.toThrow('busy-speech');
  await expect(first).resolves.toBe('corrected');
  await expect(owner.recognize(input)).resolves.toBe('raw');
  deps.transcribe.mockResolvedValueOnce(' ');
  await expect(owner.recognize(input)).rejects.toThrow('no-speech');
  deps.loadSettings.mockResolvedValueOnce({ voiceInput: { ...preferences, enabled: false } });
  await expect(owner.recognize(input)).rejects.toThrow('stale');
  expect(deps.transcribe).toHaveBeenCalledTimes(3);
  const reordered = {
    language: preferences.language,
    ...Object.fromEntries(Object.entries(preferences).reverse()),
  };
  deps.loadSettings.mockResolvedValueOnce({ voiceInput: reordered });
  await expect(owner.recognize(input)).resolves.toBe('raw');
  deps.loadSettings.mockResolvedValueOnce({
    voiceInput: {
      ...preferences,
      transcription: { ...selection, approvedDestination: 'sha256:' + '2'.repeat(64) },
    },
  });
  await expect(owner.recognize(input)).rejects.toThrow('stale');
  expect(deps.transcribe).toHaveBeenCalledTimes(4);
  window.dispatchEvent(new Event('pagehide'));
});
