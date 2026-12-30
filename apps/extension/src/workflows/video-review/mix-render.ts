import { ALL_FORMATS, Input, type AudioSample } from 'mediabunny';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import type { ReviewEdit } from '../../features/video/review/types';
import type { QuickEditPresentationSettings } from '../../features/video/review/advanced/presentation';
import type { PresentationSequencePlan } from '../../features/video/review/presentation-sequence';
import { createReviewAudioClipRenderer } from './audio-clip-render';
import { renderReviewAudio, type ReviewExportClipPlan } from './audio-render';
import { QuickEditExportUnavailable } from './export-unavailable';
import { originalSource, type ReviewOriginal } from './original-source';
import { renderPresentationAudio, type PresentationAudioInput } from './presentation-audio';

const sampleRate = 48_000;

/** A connected editor retains an opaque original URL instead of an in-page File. */
async function openAudioTrack(file: ReviewOriginal<Blob>, signal: AbortSignal) {
  signal.throwIfAborted();
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', dispose);
    input.dispose();
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryAudioTrack();
    signal.throwIfAborted();
    return { track, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Reuse the same decoder and window renderers for WAV, measurement and comparison. */
export const reviewMixRenderers = { openAudioTrack, renderReviewAudio, renderPresentationAudio };

interface MixInput {
  file: ReviewOriginal<Blob>;
  hasOriginal: boolean;
  /** A known audio timeline can have no placements inside the requested interval. */
  preserveSilence?: boolean;
  edits: readonly ReviewEdit[];
  segments: readonly ReviewTimeSegment[];
  presentation?:
    | {
        settings: QuickEditPresentationSettings;
        plan: PresentationSequencePlan;
      }
    | undefined;
  clips: ReviewExportClipPlan;
  signal: AbortSignal;
  readProjectAsset(assetId: string): Promise<Blob | null>;
  onProgress?: ((fraction: number) => void) | undefined;
}

/**
 * Stream output-clock PCM in the same channel layout and at the same rate as the encoder.
 * The caller owns the prepared clips, and each callback owns only its copied window.
 */
export async function renderReviewMixPcm(
  args: MixInput,
  consume: (planes: Float32Array[]) => void,
  deps = reviewMixRenderers
) {
  const { signal, segments, edits, presentation, clips } = args;
  const opened: { dispose(): void }[] = [];
  const mainDuration = segments.at(-1)?.resultEnd ?? 0;
  const totalFrames =
    presentation?.plan.segments.at(-1)?.audioEnd ?? Math.round(mainDuration * sampleRate);
  let rendered = 0;

  async function track(file: ReviewOriginal<Blob>) {
    const handle = await deps.openAudioTrack(file, signal);
    opened.push(handle);
    signal.throwIfAborted();
    return handle.track;
  }
  function isOriginalMuted(segment: ReviewTimeSegment) {
    return (
      segment.kind === 'freeze' ||
      edits.some(
        (edit) =>
          edit.kind === 'speed' &&
          edit.start <= segment.sourceStart &&
          edit.end >= segment.sourceEnd &&
          edit.audio === 'mute'
      )
    );
  }
  function append(sample: AudioSample) {
    signal.throwIfAborted();
    if (
      sample.sampleRate !== sampleRate ||
      sample.numberOfChannels < 1 ||
      sample.numberOfChannels > 8
    )
      throw new Error('Invalid review mix sample layout.');
    const planes = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
      const plane = new Float32Array(sample.numberOfFrames);
      sample.copyTo(plane, { format: 'f32-planar', planeIndex });
      return plane;
    });
    consume(planes);
    rendered += sample.numberOfFrames;
    args.onProgress?.(Math.min(1, rendered / Math.max(1, totalFrames)));
  }

  signal.throwIfAborted();
  try {
    const main =
      !clips.sequenceMix && (args.hasOriginal || presentation) ? await track(args.file) : null;
    if (args.hasOriginal && !clips.sequenceMix && !main)
      throw new Error('Expected review audio track is missing.');
    let hasSource = !!(
      args.hasOriginal ||
      args.preserveSilence ||
      main ||
      clips.entries.length ||
      clips.action ||
      clips.recordingAction
    );
    if (presentation) {
      const bookends: PresentationAudioInput['bookends'] = {};
      for (const name of ['intro', 'outro'] as const) {
        if (!presentation.plan.segments.some((part) => part.name === name)) continue;
        const slot = presentation.settings[name];
        if (slot.mode !== 'video') continue;
        const blob = await args.readProjectAsset(slot.video.assetId);
        signal.throwIfAborted();
        if (!blob) throw new QuickEditExportUnavailable(['asset-missing']);
        const audio = await track(blob);
        hasSource ||= !!audio;
        bookends[name] = { track: audio, ...slot.video.audio };
      }
      if (hasSource) {
        const input: PresentationAudioInput = {
          plan: presentation.plan,
          main: { track: main, segments, isOriginalMuted, exportAudio: clips },
          bookends,
          signal,
        };
        for await (const sample of deps.renderPresentationAudio(input)) append(sample);
      }
    } else if (hasSource) {
      const renderer = createReviewAudioClipRenderer();
      try {
        for (const segment of segments) {
          signal.throwIfAborted();
          const muted = clips.originalMuted || isOriginalMuted(segment);
          for await (const sample of deps.renderReviewAudio(
            main,
            segment,
            muted,
            signal,
            clips,
            renderer
          ))
            append(sample);
        }
      } finally {
        renderer.dispose?.();
      }
    }
    signal.throwIfAborted();
    const body = presentation?.plan.segments.find((part) => part.name === 'main');
    return {
      hasSource,
      rendered,
      totalFrames,
      mainStart: (body?.audioStart ?? 0) / sampleRate,
      mainDuration: body ? (body.audioEnd - body.audioStart) / sampleRate : mainDuration,
    };
  } finally {
    for (const handle of opened) handle.dispose();
  }
}
