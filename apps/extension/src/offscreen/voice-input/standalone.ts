import {
  acquireMicrophoneInput,
  MicrophoneInputError,
  type MicrophoneInputAcquisition,
} from '@sniptale/platform/browser/user-media';
import {
  VoiceInputPortMessageType as Event,
  VOICE_INPUT_LOCAL_QUALITY,
  VOICE_HISTORY_MAX_DURATION_SECONDS,
  isVoiceInputErrorCode,
  type VoiceInputPreferences,
  type VoiceInputSnapshot,
  type VoiceInputErrorCode,
} from '@sniptale/runtime-contracts/voice-input';
import { subscribeToVoiceInputPreferencesChanges } from '../../composition/persistence/settings';
import { recognizeEditorVoice } from '../../platform/runtime-messaging/standalone';
import {
  installEditorVoiceFactory,
  type VoiceInputClient,
  type VoiceInputClientListener,
} from '../../workflows/voice-input/client';
import { createVoiceAudioCapture, type VoiceAudioCapture } from './audio-capture';
import { normalizeVoiceAudio } from './audio-input';

type Recording = {
  id: string;
  preferences: VoiceInputPreferences;
  controller: AbortController;
  microphone?: MicrophoneInputAcquisition;
  capture?: VoiceAudioCapture;
  timer?: ReturnType<typeof setTimeout>;
  unsubscribe?: () => void;
  stopping: boolean;
};
let owner: Recording | undefined;

function failure(error: unknown): VoiceInputErrorCode {
  if (error instanceof MicrophoneInputError)
    return error.state === 'denied' ? 'permission-denied' : 'microphone-unavailable';
  return error instanceof Error && isVoiceInputErrorCode(error.message)
    ? error.message
    : 'unexpected';
}

/** The managed tab owns the microphone. Only Stop may send the captured audio for processing. */
export function createEditorVoiceClient(): VoiceInputClient {
  const listeners = new Set<VoiceInputClientListener>();
  let active: Recording | undefined;
  function phase(
    job: Recording,
    phase: VoiceInputSnapshot['phase'],
    errorCode: VoiceInputErrorCode | null = null
  ) {
    if (active !== job) return;
    const snapshot: VoiceInputSnapshot = {
      phase,
      sessionId: job.id,
      delivery: 'final',
      apiFlavor: 'unsupported',
      busyOwner: null,
      effectiveMode: 'model',
      errorCode,
      fallbackReason: null,
      language: job.preferences.language,
      localAvailability: 'unsupported',
      quality: VOICE_INPUT_LOCAL_QUALITY,
      qualitySupported: false,
      requestedMode: job.preferences.mode,
    };
    for (const send of listeners) send({ type: Event.SNAPSHOT, snapshot });
  }
  function release(job: Recording) {
    clearTimeout(job.timer);
    job.microphone?.release();
    delete job.microphone;
  }
  function end(job: Recording, code?: VoiceInputErrorCode) {
    if (active !== job) return;
    job.controller.abort();
    job.unsubscribe?.();
    job.capture?.abort();
    release(job);
    if (owner === job) owner = undefined;
    phase(job, code ? 'error' : 'ended', code);
    active = undefined;
  }
  async function start(job: Recording) {
    await Promise.resolve();
    if (active !== job) return;
    if (owner) return end(job, 'busy-speech');
    if (
      job.preferences.enabled === false ||
      job.preferences.backend !== 'model' ||
      !job.preferences.transcription
    )
      return end(job, 'model-unavailable');
    owner = job;
    try {
      const lifetime: unknown = Reflect.get(globalThis, 'sniptaleResourceSignal');
      if (lifetime instanceof AbortSignal) {
        if (lifetime.aborted) return end(job, 'stale');
        lifetime.addEventListener('abort', () => end(job, 'stale'), {
          once: true,
          signal: job.controller.signal,
        });
      }
      job.unsubscribe = subscribeToVoiceInputPreferencesChanges(() => end(job, 'stale'));
      const input = await acquireMicrophoneInput(job.preferences.microphoneDeviceId);
      if (active !== job) {
        input.release();
        return;
      }
      job.microphone = input;
      input.track.addEventListener('ended', () => end(job, 'microphone-unavailable'), {
        once: true,
        signal: job.controller.signal,
      });
      job.capture = createVoiceAudioCapture(input.track, () => end(job, 'too-large'));
      job.timer = setTimeout(
        () => end(job, 'too-large'),
        VOICE_HISTORY_MAX_DURATION_SECONDS * 1000
      );
      phase(job, 'listening');
    } catch (error) {
      end(job, failure(error));
    }
  }
  async function finish(job: Recording) {
    if (job.stopping) return;
    job.stopping = true;
    await Promise.resolve();
    if (active !== job) return;
    if (!job.capture) return end(job, 'stopped');
    try {
      const audio = await job.capture.finish();
      release(job);
      const signal = job.controller.signal;
      signal.throwIfAborted();
      phase(job, 'processing-asr');
      const data = await normalizeVoiceAudio(audio, signal);
      signal.throwIfAborted();
      const text = await recognizeEditorVoice({ ...data, preferences: job.preferences, signal });
      if (active !== job || signal.aborted) return;
      for (const send of listeners)
        send({
          type: Event.TRANSCRIPT,
          sessionId: job.id,
          confidence: null,
          sequence: 1,
          isFinal: true,
          text,
        });
      end(job);
    } catch (error) {
      end(job, failure(error));
    }
  }
  function disconnect() {
    if (active) end(active);
    listeners.clear();
  }
  return {
    start(preferences) {
      if (active) throw new Error('busy-speech');
      const job = {
        id: crypto.randomUUID(),
        controller: new AbortController(),
        preferences: structuredClone(preferences),
        stopping: false,
      };
      active = job;
      void start(job);
      return job.id;
    },
    stop(id) {
      if (active?.id === id) void finish(active);
      return id;
    },
    cancel(id) {
      if (active?.id === id) end(active);
      return id;
    },
    refresh: () => crypto.randomUUID(),
    disconnect,
    subscribe(listener) {
      listeners.add(listener);
      window.addEventListener('pagehide', disconnect);
      return () => {
        listeners.delete(listener);
        window.removeEventListener('pagehide', disconnect);
      };
    },
  };
}

if (
  import.meta.env.MODE === 'standalone' &&
  window === window.top &&
  (location.search === '?managed' || Reflect.has(window, 'sniptaleConnectedGallery'))
)
  installEditorVoiceFactory(createEditorVoiceClient);
