// @vitest-environment jsdom
import { MicrophoneInputError } from '@sniptale/platform/browser/user-media';
import { it, vi, expect } from 'vitest';
import type {
  VoiceInputPreferences,
  VoiceInputServerEvent,
} from '@sniptale/runtime-contracts/voice-input';
import { createEditorVoiceClient } from './standalone';
const mock = vi.hoisted(() => ({
  acquire: vi.fn(),
  recognize: vi.fn(),
  release: vi.fn(),
  abort: vi.fn(),
  finish: vi.fn(async () => ({ audio: new Blob(), durationSeconds: 1 })),
  changed: () => {},
}));
vi.mock('@sniptale/platform/browser/user-media', async (original) => ({
  ...(await original<typeof import('@sniptale/platform/browser/user-media')>()),
  acquireMicrophoneInput: mock.acquire,
}));
vi.mock('../../composition/persistence/settings', () => ({
  subscribeToVoiceInputPreferencesChanges: (listener: () => void) => {
    mock.changed = listener;
    return () => {};
  },
}));
vi.mock('./audio-capture', () => ({
  createVoiceAudioCapture: () => ({ abort: mock.abort, finish: mock.finish }),
}));
vi.mock('./audio-input', () => ({ normalizeVoiceAudio: async (x: unknown) => x }));
vi.mock('../../platform/runtime-messaging/standalone', () => ({
  recognizeEditorVoice: mock.recognize,
}));
const preferences: VoiceInputPreferences = {
  language: 'ru-RU',
  mode: 'local-first',
  backend: 'model',
  microphoneDeviceId: 'chosen',
  transcription: {
    modelId: 'local',
    approvedDestination: 'sha256:' + '1'.repeat(64),
    approvedModelCode: 'asr',
    approvedProviderId: 'provider',
  },
};
it('releases before transcription, discards late results and accepts one final insert', async () => {
  const client = createEditorVoiceClient(),
    other = createEditorVoiceClient();
  const events: VoiceInputServerEvent[] = [];
  const unsubscribe = client.subscribe((event) => events.push(event));
  const track = new EventTarget();
  const mic = { track, release: mock.release };
  mock.acquire.mockResolvedValue(mic);
  try {
    client.start({ ...preferences, backend: 'browser' });
    expect(events).toHaveLength(0);
    await Promise.resolve();
    expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: 'model-unavailable' } });
    expect(mock.acquire).not.toHaveBeenCalled();
    const pending = Promise.withResolvers<typeof mic>();
    mock.acquire.mockReturnValueOnce(pending.promise);
    const old = client.start(preferences);
    await Promise.resolve();
    client.cancel(old);
    pending.resolve(mic);
    await vi.waitFor(() => expect(mock.release).toHaveBeenCalledTimes(1));
    const first = client.start(preferences);
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'listening' } })
    );
    expect(mock.acquire).toHaveBeenCalledWith('chosen');
    other.start(preferences);
    await Promise.resolve();
    expect(mock.acquire).toHaveBeenCalledTimes(2);
    const result = Promise.withResolvers<string>();
    mock.recognize.mockReturnValueOnce(result.promise);
    client.stop(first);
    await vi.waitFor(() => expect(mock.recognize).toHaveBeenCalledOnce());
    expect(mock.release).toHaveBeenCalledTimes(2);
    mock.changed();
    result.resolve('Late');
    await Promise.resolve();
    expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: 'stale' } });
    mock.recognize.mockResolvedValueOnce('Ready');
    const second = client.start(preferences);
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'listening' } })
    );
    client.stop(second);
    client.stop(second);
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'ended' } }));
    expect(events.filter((event) => 'text' in event)).toMatchObject([
      { sessionId: second, text: 'Ready', isFinal: true },
    ]);
    const lifetime = new AbortController();
    vi.stubGlobal('sniptaleResourceSignal', lifetime.signal);
    client.start(preferences);
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'listening' } })
    );
    lifetime.abort();
    expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: 'stale' } });
    expect(mock.release).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
    unsubscribe();
    client.disconnect();
    other.disconnect();
  }
});

it('recovers after permission and provider failures without inserting text or leaking diagnostic details', async () => {
  const client = createEditorVoiceClient();
  const events: VoiceInputServerEvent[] = [];
  const unsubscribe = client.subscribe((event) => events.push(event));
  const track = new EventTarget();
  mock.acquire
    .mockRejectedValueOnce(new MicrophoneInputError('denied'))
    .mockResolvedValue({ track, release: mock.release });
  try {
    client.start(preferences);
    expect(() => client.start(preferences)).toThrow('busy-speech');
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: 'permission-denied' } })
    );
    for (const [error, expected] of [
      ['network', 'network'],
      ['private', 'unexpected'],
    ]) {
      mock.recognize.mockRejectedValueOnce(new Error(error));
      const id = client.start(preferences);
      await vi.waitFor(() =>
        expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'listening' } })
      );
      client.stop(id);
      await vi.waitFor(() =>
        expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: expected } })
      );
    }
    const last = client.start(preferences);
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ snapshot: { phase: 'listening' } })
    );
    track.dispatchEvent(new Event('ended'));
    client.stop(last);
    expect(events.at(-1)).toMatchObject({ snapshot: { errorCode: 'microphone-unavailable' } });
    expect(events.some((event) => 'text' in event)).toBe(false);
  } finally {
    unsubscribe();
    client.disconnect();
  }
});
