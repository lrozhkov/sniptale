import type { SecretProtectionPort } from '../../../composition/persistence/secret-protection/model';
import {
  isVoiceInputErrorCode,
  type VoiceInputErrorCode,
  type VoiceInputLanguage,
  type VoiceProviderSelection,
} from '@sniptale/runtime-contracts/voice-input';
import type { AIConnectionReason } from '../../../contracts/settings/ai-catalog';
import { AIProviderRequestError } from '../providers';
import { resolveTranscriptionModelConfig } from './model-config';
import { requestTranscription } from './request';

const PROVIDER_FAILURE_CODES: Partial<Record<AIConnectionReason, VoiceInputErrorCode>> = {
  'invalid-credential': 'provider-invalid-credential',
  'permission-denied': 'provider-permission-denied',
  'quota-exceeded': 'provider-quota-exceeded',
  'rate-limited': 'provider-rate-limited',
  'service-error': 'provider-service-error',
  'host-permission-required': 'provider-host-permission-required',
  'secret-locked': 'provider-secret-locked',
  'provider-unavailable': 'provider-unavailable',
  'model-unavailable': 'model-unavailable',
  network: 'network',
  timeout: 'timeout',
};

export interface VoiceTranscriptionInput {
  selection: VoiceProviderSelection;
  input: File;
  durationSeconds: number;
  language: VoiceInputLanguage;
  signal: AbortSignal;
  beforeSend(): Promise<void>;
}

export async function transcribeVoiceAudio(
  args: VoiceTranscriptionInput,
  protection?: SecretProtectionPort
): Promise<string> {
  const config = await resolveTranscriptionModelConfig(args.selection, args.signal, protection);
  const input = new File(
    [args.input],
    args.input.type === 'audio/wav' ? 'dictation.wav' : 'dictation.webm',
    { type: args.input.type }
  );
  const result = await requestTranscription({
    config,
    input,
    durationSeconds: args.durationSeconds,
    signal: args.signal,
    ...(config.transcription?.transport === 'audio-chat'
      ? {
          recognition: {
            mode: 'transcribe' as const,
            granularity: 'sentence' as const,
            prompt: '',
          },
        }
      : {}),
    beforeSend: async () => {
      args.signal.throwIfAborted();
      const current = await resolveTranscriptionModelConfig(
        args.selection,
        args.signal,
        protection
      );
      if (JSON.stringify(config) !== JSON.stringify(current)) throw new Error('model-unavailable');
      args.signal.throwIfAborted();
      await args.beforeSend();
    },
    onReceiving() {},
  });
  return result.text;
}

/** Maps provider and transcription failures to fixed public codes without exposing error bodies. */
export function getVoiceTranscriptionErrorCode(error: unknown): VoiceInputErrorCode {
  if (error instanceof AIProviderRequestError)
    return PROVIDER_FAILURE_CODES[error.reason] ?? 'provider-failed';
  if (error instanceof DOMException && error.name === 'AbortError') return 'aborted';
  if (!(error instanceof Error)) return 'provider-failed';
  if (isVoiceInputErrorCode(error.message)) return error.message;
  if (error.message === 'network-failed') return 'network';
  if (error.message === 'secret-unavailable') return 'model-unavailable';
  return 'provider-failed';
}
