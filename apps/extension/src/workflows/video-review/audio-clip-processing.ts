import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { readAudioRuntimeAsset } from '../../features/video/audio/effects/browser-assets';
import {
  prepareAudioProcessing,
  type AudioDspPreparation,
} from '../../features/video/audio/effects/assets';
import {
  createAudioProcessingRenderer,
  type AudioProcessingRenderer,
} from '../../features/video/audio/effects/prepare';
import {
  createCanonicalAudioSource,
  CANONICAL_AUDIO_RATE,
} from '../../features/video/audio/effects/source';
import {
  audioTempoClock,
  type QuickEditAudioPlanEntry,
} from '../../features/video/review/advanced/audio-plan';
import { readReviewAudioClipRange, type ReviewAudioClipInput } from './audio-clip-source';

import { hasAudioProcessing } from '../../features/video/audio/effects/catalog';
import type { ReviewSpeechProcessing } from '../../features/video/review/speech-enhancement';
import { enhanceSpeechPlane } from '../../features/video/audio/speech-levels';

export const dryProcessing: AudioProcessing = { version: 1, bypassed: true, effects: [] };

export function hasReviewAudioProcessing(processing: ReviewSpeechProcessing | undefined) {
  return !!processing?.speechLevels?.length || hasAudioProcessing(processing);
}

/** Speech windows are consumed by the file reader. Never send them to the Worklet. */
export function reviewDspConfiguration(processing: ReviewSpeechProcessing) {
  if (!processing.speechLevels) return processing;
  const { speechLevels: _levels, ...configuration } = processing;
  return configuration;
}

/** Owns the processed placement; the caller retains decoder and project ownership. */
export async function createReviewProcessedClip(
  entry: Pick<
    QuickEditAudioPlanEntry,
    'audioProcessing' | 'sourceOffset' | 'duration' | 'playbackRate' | 'ramp'
  >,
  input: ReviewAudioClipInput,
  signal: AbortSignal,
  readAsset: AudioDspPreparation['readAsset'] = (asset) => readAudioRuntimeAsset(asset, signal)
): Promise<AudioProcessingRenderer> {
  signal.throwIfAborted();
  if (!entry.audioProcessing) throw new Error('Audio processing settings are missing.');
  const channels = input.numberOfChannels;
  if (channels !== 1 && channels !== 2)
    throw new Error('Audio processing supports mono and stereo sources only.');
  const rate = entry.playbackRate ?? 1;
  const checkCancelled = () => signal.throwIfAborted();
  const processors = await prepareAudioProcessing(reviewDspConfiguration(entry.audioProcessing), {
    readAsset,
    checkCancelled,
  });
  checkCancelled();
  const source = createReviewAudioClipCanonicalSource(entry, input, signal);
  let lastYield = performance.now();
  const renderer = await createAudioProcessingRenderer({
    source,
    processors,
    rate,
    sourceSeconds: audioTempoClock(entry.ramp),
    durationFrames: Math.round(entry.duration * CANONICAL_AUDIO_RATE),
    checkCancelled,
    async cooperate() {
      if (performance.now() - lastYield < 8) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    },
  });
  const dispose = () => {
    signal.removeEventListener('abort', dispose);
    renderer.dispose();
  };
  signal.addEventListener('abort', dispose, { once: true });
  if (signal.aborted) {
    dispose();
    checkCancelled();
  }
  return { render: renderer.render, dispose };
}

/** Shares source bounds, native PCM interpretation and SRC with preview and offline consumers. */
export function createReviewAudioClipCanonicalSource(
  entry: Pick<
    QuickEditAudioPlanEntry,
    'sourceOffset' | 'duration' | 'playbackRate' | 'audioProcessing' | 'ramp'
  >,
  input: ReviewAudioClipInput,
  signal: AbortSignal
) {
  const channels = input.numberOfChannels;
  if (channels !== 1 && channels !== 2)
    throw new Error('Audio processing supports mono and stereo sources only.');
  const sourceEnd =
    entry.ramp?.sourceEnd ?? entry.sourceOffset + entry.duration * (entry.playbackRate ?? 1);
  const processing: ReviewSpeechProcessing | undefined = entry.audioProcessing;
  const levels = processing?.speechLevels;
  const radius = Math.max(1, Math.round(input.sampleRate * 0.00018));
  const checkCancelled = () => signal.throwIfAborted();
  return createCanonicalAudioSource(
    {
      channels,
      sampleRate: input.sampleRate,
      lengthFrames: input.length,
      async read(start, end) {
        const left = levels?.length
          ? Math.max(Math.ceil(entry.sourceOffset * input.sampleRate), start - radius)
          : start;
        const right = levels?.length
          ? Math.min(input.length, Math.ceil(sourceEnd * input.sampleRate), end + radius)
          : end;
        const read = await readReviewAudioClipRange(input, left, right, signal);
        return Array.from({ length: channels }, (_, channel) => {
          const plane = Float32Array.from({ length: right - left }, (_, index) =>
            read(channel, left + index)
          );
          if (!levels?.length) return plane;
          return enhanceSpeechPlane(plane, left, input.sampleRate, levels, radius).subarray(
            start - left,
            end - left
          );
        });
      },
    },
    { start: entry.sourceOffset, end: sourceEnd },
    checkCancelled
  );
}
