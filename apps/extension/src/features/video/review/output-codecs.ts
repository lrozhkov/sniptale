import type { VideoQuality } from '@sniptale/runtime-contracts/video/types/types';
import { getVideoExportQuantizer } from '../project/export/encoding-quality';

/** Encoder order also determines the default. Source packet copy does not require an encoder. */
export const reviewContainerCodecs = {
  mp4: ['avc', 'hevc', 'vp9'],
  webm: ['vp9', 'vp8', 'av1'],
} as const;

export const reviewEncoderCodecs = [...reviewContainerCodecs.mp4, 'vp8', 'av1'] as const;
export type ReviewOutputCodec = (typeof reviewEncoderCodecs)[number];

export function isReviewOutputCodec(
  format: 'mp4' | 'webm',
  codec: unknown
): codec is ReviewOutputCodec {
  return reviewContainerCodecs[format].some((candidate) => candidate === codec);
}

/** Gallery-only calibration on screen, scrolling and mixed frames. See the operator handbook. */
export function reviewExportQuantizer(codec: string, quality: VideoQuality) {
  if (codec === 'av1') return { LOW: 52, MEDIUM: 40, HIGH: 32, ULTRA: 24 }[quality];
  if (codec === 'vp9' && (quality === 'LOW' || quality === 'MEDIUM'))
    return quality === 'LOW' ? 64 : 40;
  return getVideoExportQuantizer(codec, quality);
}
