import { assertResponseStatus, failAudioProviderRequest } from './failure';
import { getTranscriptionProviderOptions, admitSdkTranscript } from './transcription';
import { generateSpeech } from 'ai';
import { createAIProviderRuntime, AIProviderRequestError } from '../providers';
import { createAIOperationObservation } from '../operation-observation';
import type { AIConnectionReason } from '../../../contracts/settings/ai-catalog';
import { createProviderSdkFetch } from '../llm/transport/http';
import {
  AUDIO_JOB_TIMEOUT_MS,
  AUDIO_INPUT_MAX_BYTES,
  AUDIO_INPUT_MAX_SECONDS,
  type AudioRecognitionOptions,
  type AudioTranscriptResult,
  AUDIO_OUTPUT_MAX_BYTES,
  isAudioSourceJobScope,
  isAudioDraftJobScope,
  isProjectAudioJobScope,
  type AudioJobStart,
} from '../../../contracts/ai/audio';
import type { AudioModelConfig } from './model-config';
import { validateAudioUpload } from './response';
import {
  buildChatTranscriptionCall,
  transformBothubChatRequest,
  parseChatTranscription,
} from './chat-transcription';
import {
  extractPcmSamples,
  isSupportedPcmContentType,
  PCM_WAV_HEADER_BYTES,
  wrapPcmWav,
} from './pcm-wav';

interface AudioRequest {
  request: AudioJobStart;
  config: AudioModelConfig;
  input?: File;
  signal: AbortSignal;
  onReceiving(): void;
  /** The coordinator rechecks source and provider authority after asynchronous body preparation. */
  beforeSend?(): Promise<void>;
}

/** Transcribes one admitted private audio input without an editor project scope. */
interface TranscriptionRequest {
  config: AudioModelConfig;
  input: File;
  durationSeconds: number;
  recognition?: AudioRecognitionOptions;
  signal: AbortSignal;
  beforeSend(): Promise<void>;
  onReceiving(): void;
}

type TranscriptionInput = Omit<TranscriptionRequest, 'beforeSend'> & {
  transport?: typeof globalThis.fetch;
  beforeSend?: () => Promise<void>;
};

function transcriptionInput(args: AudioRequest): TranscriptionInput {
  if (
    args.request.operation !== 'transcription' ||
    !isAudioSourceJobScope(args.request.scope) ||
    !args.input
  )
    throw new Error('invalid-request');
  return {
    config: args.config,
    input: args.input,
    durationSeconds: args.request.scope.nativeEnd - args.request.scope.nativeStart,
    ...(args.request.recognition ? { recognition: args.request.recognition } : {}),
    signal: args.signal,
    ...(args.beforeSend ? { beforeSend: args.beforeSend } : {}),
    onReceiving: args.onReceiving,
  };
}

async function readBounded(
  response: Response,
  limit: number,
  signal: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
  const length = response.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > limit)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('too-large');
  }
  if (!response.body) throw new Error('invalid-response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read().catch(() => {
        signal.throwIfAborted();
        throw new Error('network-failed');
      });
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) throw new Error('too-large');
      chunks.push(next.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function decodeResponse(response: Response, args: AudioRequest) {
  if (args.request.operation === 'speech' && args.config.speech?.responseFormat === 'pcm') {
    if (!isSupportedPcmContentType(response.headers.get('Content-Type'))) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error('invalid-response');
    }
    const payload = await readBounded(
      response,
      AUDIO_OUTPUT_MAX_BYTES - PCM_WAV_HEADER_BYTES,
      args.signal
    );
    args.signal.throwIfAborted();
    // Some admitted providers label a complete RIFF/WAVE file as audio/pcm; stage its samples once.
    const blob = wrapPcmWav(extractPcmSamples(payload));
    args.signal.throwIfAborted();
    return { kind: 'audio' as const, blob };
  }
  const mime = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  const expected = args.config.speech?.responseFormat === 'wav' ? 'audio/wav' : 'audio/mpeg';
  const matches = mime === expected || (expected === 'audio/wav' && mime === 'audio/x-wav');
  if (!matches) {
    await response.body?.cancel();
    throw new Error('invalid-response');
  }
  const bytes = await readBounded(response, AUDIO_OUTPUT_MAX_BYTES, args.signal);
  if (bytes.byteLength < 4) throw new Error('invalid-response');
  return { kind: 'audio' as const, blob: new Blob([bytes], { type: expected }) };
}

async function performTranscription(args: TranscriptionInput): Promise<AudioTranscriptResult> {
  if (args.config.transcription?.transport !== 'audio-chat') return transcribeWithProviderSdk(args);
  if (!args.recognition) throw new Error('invalid-request');
  args.signal.throwIfAborted();
  if (args.input.size === 0 || args.input.size > AUDIO_INPUT_MAX_BYTES)
    throw new Error('too-large');
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await args.input.arrayBuffer());
  } catch {
    args.signal.throwIfAborted();
    throw new Error('storage-failed');
  }
  args.signal.throwIfAborted();
  const call = buildChatTranscriptionCall(
    args.config,
    args.recognition,
    args.durationSeconds,
    bytes
  );

  try {
    const provider = createAIProviderRuntime({
      type: args.config.connectionType,
      baseUrl: args.config.baseUrl,
      apiKey: args.config.apiKey,
      operation: 'text',
      fetch: createTranscriptionSdkFetch(args),
      compatibleChat: {
        supportsStructuredOutputs: true,
        ...(args.config.transcription.chatProtocol === 'bothub'
          ? { transformRequestBody: transformBothubChatRequest }
          : {}),
      },
    });
    // The ready-made method exposes the raw body needed for choice-count and refusal admission.
    const result = await provider.languageModel(args.config.modelCode).doGenerate({
      ...call,
      abortSignal: args.signal,
    });
    args.signal.throwIfAborted();
    const admitted = parseChatTranscription(
      result.response?.body,
      args.durationSeconds,
      args.recognition
    );
    if (!admitted) throw new Error('invalid-response');
    return admitted;
  } catch (error) {
    return failAudioProviderRequest(error, args.signal);
  }
}

/** Rechecks caller authority after upload preparation. This request never redirects or retries. */
export async function requestTranscription(
  args: TranscriptionRequest
): Promise<AudioTranscriptResult> {
  args.signal.throwIfAborted();
  if (
    !Number.isFinite(args.durationSeconds) ||
    args.durationSeconds <= 0 ||
    args.durationSeconds > AUDIO_INPUT_MAX_SECONDS ||
    args.input.size === 0 ||
    args.input.size > AUDIO_INPUT_MAX_BYTES
  )
    throw new Error('too-large');
  const wav = args.input.type === 'audio/wav';
  const mediaTypeParts = args.input.type.toLowerCase().split(';');
  const webm =
    mediaTypeParts[0] === 'audio/webm' &&
    (mediaTypeParts.length === 1 ||
      (mediaTypeParts.length === 2 && mediaTypeParts[1]?.trimStart() === 'codecs=opus'));
  if (
    (!wav && !webm) ||
    (wav && !(await validateAudioUpload(args.input, args.durationSeconds))) ||
    (!wav && args.config.transcription?.transport === 'audio-chat')
  )
    throw new Error('invalid-request');
  return observeAudioRequest(args, (beforeSend, transport) =>
    performTranscription({ ...args, beforeSend, transport })
  );
}

/** Editor callers retain their real source scope and existing coordinator admission. */
export async function requestAudio(args: AudioRequest) {
  if (
    !args.beforeSend &&
    (isProjectAudioJobScope(args.request.scope) || isAudioDraftJobScope(args.request.scope))
  )
    throw new Error('unauthorized');
  if (args.request.operation === 'transcription') {
    return {
      kind: 'transcript' as const,
      result: await observeAudioRequest(args, (beforeSend, transport) =>
        performTranscription({ ...transcriptionInput(args), beforeSend, transport })
      ),
    };
  }
  return observeAudioRequest(args, (beforeSend, transport) =>
    requestSpeech({ ...args, beforeSend, transport })
  );
}

function audioObservationReason(error: unknown): AIConnectionReason | undefined {
  if (error instanceof AIProviderRequestError) return error.reason;
  if (!(error instanceof Error)) return undefined;
  if (error.message === 'network-failed') return 'network';
  if (error.message === 'timeout') return 'timeout';
  return undefined;
}

async function observeAudioRequest<Result>(
  args: Pick<AudioRequest, 'config' | 'signal' | 'beforeSend'>,
  run: (beforeSend: () => Promise<void>, transport: typeof globalThis.fetch) => Promise<Result>
): Promise<Result> {
  const observation = createAIOperationObservation({
    binding: args.config.observationBinding,
    signal: args.signal,
  });
  const beforeSend = async () => {
    await args.beforeSend?.();
    if (args.config.observationBinding) {
      await observation.admit();
      // Recheck source and provider authority after waiting for advisory graph admission.
      await args.beforeSend?.();
    }
    args.signal.throwIfAborted();
  };
  try {
    const result = await run(beforeSend, observation.fetch);
    await observation.observe({ kind: 'success' });
    return result;
  } catch (error) {
    const reason = audioObservationReason(error);
    if (reason) await observation.observe({ kind: 'failure', reason });
    throw error;
  }
}

async function fetchAudioProviderResponse(
  args: { signal: AbortSignal; transport?: typeof globalThis.fetch },
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1]
): Promise<Response> {
  let response: Response;
  try {
    response = await (args.transport ?? globalThis.fetch)(input, init);
  } catch {
    args.signal.throwIfAborted();
    if (init?.signal?.aborted) throw new Error('timeout');
    throw new Error('network-failed');
  }
  await assertResponseStatus(response);
  return response;
}

async function requestSpeech(args: AudioRequest & { transport?: typeof globalThis.fetch }) {
  const params = args.config.speech;
  if (args.request.operation !== 'speech' || !params) throw new Error('invalid-request');
  const type = args.config.connectionType;
  const compatible = ['openai-compatible', 'openai', 'neuraldeep', 'lm-studio'].includes(type);
  if (
    (!compatible && params.responseFormat === 'pcm') ||
    (type === 'google' && params.responseFormat !== 'wav') ||
    (type === 'elevenlabs' && params.responseFormat !== 'mp3')
  )
    throw new Error('provider-request');
  let contentType: string | null = null;
  const transport = createProviderSdkFetch({
    baseUrl: args.config.baseUrl,
    timeoutMs: AUDIO_JOB_TIMEOUT_MS,
    maxResponseBytes:
      type === 'google' || type === 'mistral'
        ? Math.ceil(AUDIO_OUTPUT_MAX_BYTES / 3) * 4 + 65536
        : params.responseFormat === 'pcm'
          ? AUDIO_OUTPUT_MAX_BYTES - PCM_WAV_HEADER_BYTES
          : AUDIO_OUTPUT_MAX_BYTES,
    signal: args.signal,
    ...(args.beforeSend ? { beforeSend: args.beforeSend } : {}),
    transport: async (input, init) => {
      const response = await fetchAudioProviderResponse(args, input, init);
      if (!response.ok) return response;
      contentType = await admitSpeechResponse(response, type, params.responseFormat);
      args.onReceiving();
      return response;
    },
  });
  try {
    const provider = createAIProviderRuntime({
      type,
      baseUrl: args.config.baseUrl,
      apiKey: args.config.apiKey,
      fetch: transport,
      operation: 'speech',
    });
    const speechModel = provider.speechModel?.(args.config.modelCode);
    if (!speechModel) throw new Error('model-unavailable');
    const result = await generateSpeech({
      model: speechModel,
      text: args.request.text,
      voice: params.voiceId,
      outputFormat: params.responseFormat,
      maxRetries: 0,
      abortSignal: args.signal,
      ...(params.speed === undefined ? {} : { speed: params.speed }),
      ...(params.instructions ? { instructions: params.instructions } : {}),
    });
    args.signal.throwIfAborted();
    const sdkMime = result.audio.mediaType === 'audio/mp3' ? 'audio/mpeg' : result.audio.mediaType;
    const mime = type === 'google' || type === 'mistral' ? sdkMime : contentType;
    return await decodeResponse(
      new Response(new Uint8Array(result.audio.uint8Array), {
        ...(mime ? { headers: { 'Content-Type': mime } } : {}),
      }),
      args
    );
  } catch (error) {
    return failAudioProviderRequest(error, args.signal);
  }
}

async function admitSpeechResponse(
  response: Response,
  type: AudioModelConfig['connectionType'],
  format: NonNullable<AudioModelConfig['speech']>['responseFormat']
): Promise<string | null> {
  const contentType = response.headers.get('Content-Type');
  const mime = contentType?.split(';')[0]?.trim().toLowerCase();
  const valid =
    type === 'google' || type === 'mistral'
      ? mime === 'application/json'
      : format === 'pcm'
        ? isSupportedPcmContentType(contentType)
        : format === 'wav'
          ? mime === 'audio/wav' || mime === 'audio/x-wav'
          : mime === 'audio/mpeg';
  if (!valid) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('invalid-response');
  }
  return contentType;
}

/** Uses the ready-made V4 provider once and retains documented raw timing data for compatible models. */
async function transcribeWithProviderSdk(args: TranscriptionInput): Promise<AudioTranscriptResult> {
  args.signal.throwIfAborted();
  if (args.input.size === 0 || args.input.size > AUDIO_INPUT_MAX_BYTES)
    throw new Error('too-large');
  const params = args.config.transcription;
  if (!params) throw new Error('invalid-request');
  const providerOptions = getTranscriptionProviderOptions(
    args.config.connectionType,
    params,
    args.config.transcriptionSegmentFallback
  );
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await args.input.arrayBuffer());
  } catch {
    args.signal.throwIfAborted();
    throw new Error('storage-failed');
  }
  args.signal.throwIfAborted();

  try {
    const provider = createAIProviderRuntime({
      type: args.config.connectionType,
      baseUrl: args.config.baseUrl,
      apiKey: args.config.apiKey,
      operation: 'transcription',
      fetch: createTranscriptionSdkFetch(args),
    });
    const model = provider.transcriptionModel?.(args.config.modelCode);
    if (!model) throw new Error('model-unavailable');
    const result = await model.doGenerate({
      audio: bytes,
      mediaType: args.input.type,
      providerOptions,
      abortSignal: args.signal,
    });
    args.signal.throwIfAborted();
    return admitSdkTranscript(
      result,
      args.config.connectionType,
      params.timestampGranularity,
      args.durationSeconds
    );
  } catch (error) {
    return failAudioProviderRequest(error, args.signal);
  }
}

function createTranscriptionSdkFetch(args: TranscriptionInput): typeof fetch {
  return createProviderSdkFetch({
    baseUrl: args.config.baseUrl,
    signal: args.signal,
    timeoutMs: AUDIO_JOB_TIMEOUT_MS,
    maxResponseBytes: 1024 * 1024,
    ...(args.beforeSend ? { beforeSend: args.beforeSend } : {}),
    transport: async (input, init) => {
      const response = await fetchAudioProviderResponse(args, input, init);
      if (!response.ok) return response;
      if (
        response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('invalid-response');
      }
      args.onReceiving();
      return response;
    },
  });
}
