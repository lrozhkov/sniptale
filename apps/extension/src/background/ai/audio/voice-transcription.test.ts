import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SecretProtectionPort } from '../../../composition/persistence/secret-protection/model';
import { AIProviderRequestError } from '../providers';
import type { AudioModelConfig } from './model-config';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  request: vi.fn(),
}));

vi.mock('./model-config', () => ({ resolveTranscriptionModelConfig: mocks.resolve }));
vi.mock('./request', () => ({ requestTranscription: mocks.request }));

import { getVoiceTranscriptionErrorCode, transcribeVoiceAudio } from './voice-transcription';

const selection = {
  modelId: 'asr',
  approvedProviderId: 'provider',
  approvedDestination: `sha256:${'a'.repeat(64)}`,
  approvedModelCode: 'whisper',
};

const audioApiConfig: AudioModelConfig = {
  connectionType: 'openai-compatible',
  baseUrl: 'https://provider.test/v1',
  url: 'https://provider.test/v1/audio/transcriptions',
  apiKey: 'fixture-secret',
  modelCode: 'whisper',
  transcription: {
    transport: 'audio-api',
    responseFormat: 'verbose_json',
    language: 'en',
    timestampGranularity: 'none',
  },
};

const audioChatConfig: AudioModelConfig = {
  ...audioApiConfig,
  url: 'https://provider.test/v1/chat/completions',
  transcription: {
    transport: 'audio-chat',
    responseFormat: 'json',
    language: 'en',
    timestampGranularity: 'none',
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolve.mockResolvedValue(audioApiConfig);
  mocks.request.mockImplementation(async (args) => {
    args.onReceiving?.();
    await args.beforeSend();
    return { text: 'Recognized text', segments: [] };
  });
});

describe('transcribeVoiceAudio', () => {
  it('normalizes audio/wav uploads to dictation.wav without audio-chat recognition options', async () => {
    const beforeSend = vi.fn(async () => {});
    const protection = {} as SecretProtectionPort;
    const signal = new AbortController().signal;

    const text = await transcribeVoiceAudio(
      {
        selection,
        input: new File(['wav-bytes'], 'private-entry-123.wav', { type: 'audio/wav' }),
        durationSeconds: 3.5,
        language: 'ru-RU',
        signal,
        beforeSend,
      },
      protection
    );

    expect(text).toBe('Recognized text');
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(mocks.resolve).toHaveBeenNthCalledWith(1, selection, signal, protection);
    expect(mocks.resolve).toHaveBeenNthCalledWith(2, selection, signal, protection);
    expect(beforeSend).toHaveBeenCalledOnce();

    const requestArg = mocks.request.mock.calls[0]![0];
    expect(requestArg.input).toBeInstanceOf(File);
    expect(requestArg.input.name).toBe('dictation.wav');
    expect(requestArg.input.type).toBe('audio/wav');
    expect(requestArg.durationSeconds).toBe(3.5);
    expect(requestArg.signal).toBe(signal);
    expect(requestArg).not.toHaveProperty('recognition');
  });

  it('normalizes non-wav uploads to dictation.webm', async () => {
    await transcribeVoiceAudio({
      selection,
      input: new File(['webm-bytes'], 'private-recording.webm', { type: 'audio/webm' }),
      durationSeconds: 2,
      language: 'en-US',
      signal: new AbortController().signal,
      beforeSend: async () => {},
    });

    const requestArg = mocks.request.mock.calls[0]![0];
    expect(requestArg.input.name).toBe('dictation.webm');
    expect(requestArg.input.type).toBe('audio/webm');
  });

  it('passes audio-chat recognition options when transport is audio-chat', async () => {
    mocks.resolve.mockResolvedValue(audioChatConfig);

    await transcribeVoiceAudio({
      selection,
      input: new File(['wav-bytes'], 'clip.wav', { type: 'audio/wav' }),
      durationSeconds: 4,
      language: 'en-US',
      signal: new AbortController().signal,
      beforeSend: async () => {},
    });

    const requestArg = mocks.request.mock.calls[0]![0];
    expect(requestArg.recognition).toEqual({
      mode: 'transcribe',
      granularity: 'sentence',
      prompt: '',
    });
  });

  it('refuses config drift during beforeSend revalidation without invoking caller beforeSend', async () => {
    mocks.resolve
      .mockResolvedValueOnce(audioApiConfig)
      .mockResolvedValueOnce({ ...audioApiConfig, apiKey: 'rotated-secret' });
    const beforeSend = vi.fn(async () => {});

    await expect(
      transcribeVoiceAudio({
        selection,
        input: new File(['wav-bytes'], 'clip.wav', { type: 'audio/wav' }),
        durationSeconds: 1,
        language: 'en-US',
        signal: new AbortController().signal,
        beforeSend,
      })
    ).rejects.toThrow('model-unavailable');

    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(beforeSend).not.toHaveBeenCalled();
  });

  it('propagates caller beforeSend refusal', async () => {
    await expect(
      transcribeVoiceAudio({
        selection,
        input: new File(['wav-bytes'], 'clip.wav', { type: 'audio/wav' }),
        durationSeconds: 1,
        language: 'en-US',
        signal: new AbortController().signal,
        beforeSend: async () => {
          throw new Error('stale');
        },
      })
    ).rejects.toThrow('stale');
  });

  it('stops beforeSend immediately when aborted before config revalidation', async () => {
    const controller = new AbortController();
    const beforeSend = vi.fn(async () => {});
    mocks.request.mockImplementationOnce(async (args) => {
      controller.abort(new DOMException('aborted', 'AbortError'));
      await args.beforeSend();
      return { text: 'Unexpected', segments: [] };
    });

    await expect(
      transcribeVoiceAudio({
        selection,
        input: new File(['wav-bytes'], 'clip.wav', { type: 'audio/wav' }),
        durationSeconds: 1,
        language: 'en-US',
        signal: controller.signal,
        beforeSend,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(mocks.resolve).toHaveBeenCalledTimes(1);
    expect(beforeSend).not.toHaveBeenCalled();
  });

  it('stops beforeSend when aborted during config revalidation', async () => {
    const controller = new AbortController();
    const beforeSend = vi.fn(async () => {});
    mocks.resolve.mockResolvedValueOnce(audioApiConfig).mockImplementationOnce(async () => {
      controller.abort(new DOMException('aborted', 'AbortError'));
      return audioApiConfig;
    });

    await expect(
      transcribeVoiceAudio({
        selection,
        input: new File(['wav-bytes'], 'clip.wav', { type: 'audio/wav' }),
        durationSeconds: 1,
        language: 'en-US',
        signal: controller.signal,
        beforeSend,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(beforeSend).not.toHaveBeenCalled();
  });
});

describe('getVoiceTranscriptionErrorCode', () => {
  it.each([
    ['invalid-credential', 'provider-invalid-credential'],
    ['permission-denied', 'provider-permission-denied'],
    ['quota-exceeded', 'provider-quota-exceeded'],
    ['rate-limited', 'provider-rate-limited'],
    ['service-error', 'provider-service-error'],
    ['host-permission-required', 'provider-host-permission-required'],
    ['secret-locked', 'provider-secret-locked'],
    ['provider-unavailable', 'provider-unavailable'],
    ['model-unavailable', 'model-unavailable'],
    ['network', 'network'],
    ['timeout', 'timeout'],
    ['unknown', 'provider-failed'],
    ['catalog-unsupported', 'provider-failed'],
  ] as const)('maps AIProviderRequestError(%s) to %s', (reason, expected) => {
    const error = new AIProviderRequestError(reason, 'private provider body');
    expect(getVoiceTranscriptionErrorCode(error)).toBe(expected);
  });

  it('maps AbortError DOMException to aborted', () => {
    expect(getVoiceTranscriptionErrorCode(new DOMException('cancelled', 'AbortError'))).toBe(
      'aborted'
    );
  });

  it('maps non-Error values to provider-failed', () => {
    expect(getVoiceTranscriptionErrorCode('permission-denied')).toBe('provider-failed');
    expect(getVoiceTranscriptionErrorCode(null)).toBe('provider-failed');
    expect(getVoiceTranscriptionErrorCode(undefined)).toBe('provider-failed');
    expect(getVoiceTranscriptionErrorCode({ message: 'timeout' })).toBe('provider-failed');
  });

  it('preserves recognized VoiceInputErrorCode Error messages', () => {
    expect(getVoiceTranscriptionErrorCode(new Error('permission-denied'))).toBe(
      'permission-denied'
    );
    expect(getVoiceTranscriptionErrorCode(new Error('stale'))).toBe('stale');
    expect(getVoiceTranscriptionErrorCode(new Error('no-speech'))).toBe('no-speech');
    expect(getVoiceTranscriptionErrorCode(new Error('too-large'))).toBe('too-large');
    expect(getVoiceTranscriptionErrorCode(new Error('busy-speech'))).toBe('busy-speech');
    expect(getVoiceTranscriptionErrorCode(new Error('storage-failed'))).toBe('storage-failed');
  });

  it('maps legacy network-failed and secret-unavailable errors', () => {
    expect(getVoiceTranscriptionErrorCode(new Error('network-failed'))).toBe('network');
    expect(getVoiceTranscriptionErrorCode(new Error('secret-unavailable'))).toBe(
      'model-unavailable'
    );
  });

  it('redacts arbitrary Error messages and non-Abort DOMExceptions to provider-failed', () => {
    expect(getVoiceTranscriptionErrorCode(new Error('private provider error body'))).toBe(
      'provider-failed'
    );
    expect(getVoiceTranscriptionErrorCode(new Error('invalid-response'))).toBe('provider-failed');
    expect(getVoiceTranscriptionErrorCode(new DOMException('private', 'NetworkError'))).toBe(
      'provider-failed'
    );
  });
});
