import type { EncodedPacket } from 'mediabunny';
import type { ReviewFrameExportInput } from './render-export-input';
import { reviewPresentationMainInput } from './render-export-input';
import { createReviewPresentationMain } from './presentation-main';
import { createReviewMediaOutput, type ReviewSampleVideoSettings } from './media-output';
import {
  resolveReviewRenderBitrate,
  resolveReviewVideoEncoderConfig,
  type ReviewRenderPreparation,
} from './render-settings';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';

type Dimensions = Parameters<typeof createReviewPresentationMain>[0]['dimensions'];

/** Opens the shared composition owner; encoding and audio remain with the export job. */
export async function prepareReviewFrameDecorations(
  args: ReviewFrameExportInput,
  preparation: ReviewRenderPreparation,
  source: { dimensions: Dimensions; sourceSize: { width: number; height: number } },
  exportEnhancer?: ExportEnhancer,
  plannedMainTimes?: () => Iterable<number>
) {
  const maximumLeasedFrames: 1 | 2 =
    !args.frameProbe && !exportEnhancer && args.renderSettings?.frameRateMode !== 'adaptive'
      ? 2
      : 1;
  return {
    main: await createReviewPresentationMain({
      renderer: 'gpu',
      preparedScene: !exportEnhancer,
      maximumLeasedFrames,
      ...(maximumLeasedFrames === 2 ? { maximumInFlight: 2 } : {}),
      transitionFrameRetention: 'transition',
      validateTransitionEndpoints: !args.frameProbe,
      plannedMainTimes:
        plannedMainTimes ??
        function* () {
          for (const window of preparation.windows) yield* window.timestamps;
        },
      ...(exportEnhancer ? { exportEnhancer } : {}),
      ...reviewPresentationMainInput(args),
      fps: preparation.fps,
      effective: preparation.effective,
      dimensions: source.dimensions,
    }),
  };
}

/** Both direct output and independently encoded checkpoint chunks use the admitted profile. */
export function reviewFrameVideoSettings(
  args: ReviewFrameExportInput,
  preparation: ReviewRenderPreparation,
  dimensions: Dimensions
): ReviewSampleVideoSettings {
  return {
    codec: preparation.codec,
    quality: preparation.quality,
    fullCodecString: resolveReviewVideoEncoderConfig(preparation.codec, {
      ...dimensions.backing,
      fps: preparation.fps,
    }).codec,
    frameRate: preparation.fps,
    frameRateMode: args.renderSettings?.frameRateMode,
    bitrate: resolveReviewRenderBitrate(
      { fps: preparation.fps, ...dimensions.backing },
      args.renderSettings?.quality
    ),
  };
}

/** Native encoder settings use admitted backing geometry; the caller retains muxer ownership. */
export function createReviewFrameOutput(
  args: ReviewFrameExportInput,
  preparation: ReviewRenderPreparation,
  source: { dimensions: Dimensions; processedAudio: 'aac' | 'opus' | null },
  onAudioPacket: (packet: EncodedPacket) => void,
  checkpoint = false
) {
  return args.frameProbe
    ? null
    : createReviewMediaOutput({
        index: args.index,
        container: preparation.container,
        processedAudio: source.processedAudio,
        writer: args.writer,
        signal: args.signal,
        ...(args.provenance ? { provenance: args.provenance } : {}),
        ...(checkpoint
          ? { packetVideo: { codec: preparation.codec, frameRate: preparation.fps } }
          : { sampleVideo: reviewFrameVideoSettings(args, preparation, source.dimensions) }),
        onAudioPacket,
      });
}
