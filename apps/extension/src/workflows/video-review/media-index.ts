import { reviewContainerCodecs } from '../../features/video/review/output-codecs';
import { probeReviewAv1 } from './av1-probe';
import type { VideoExportDetailMode } from '../../features/video/project/types/export';
import {
  getVideoExportConfigCandidates,
  supportsVideoExportConfig,
} from '../../features/video/project/export/encoding-quality';
import { resolveReviewVideoEncoderConfig, type ReviewOutputCodec } from './render-codec';
import type {
  VideoQuality,
  VideoResolutionPreset,
} from '@sniptale/runtime-contracts/video/types/types';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { isIndependentReviewPacket } from '../../features/video/review/random-access';
import { chooseReviewAudioCodec } from './audio-render';

export type { ReviewOutputCodec } from './render-codec';

/** Session-local export choices; basic mode keeps the source encoding. */
export interface ReviewRenderSettings {
  format?: 'mp4' | 'webm';
  codec?: ReviewOutputCodec;
  resolution?: VideoResolutionPreset;
  /** Missing quality preserves source packets when no other choice requires rendering. */
  quality?: VideoQuality;
  /** Target for VBR only, resolved from the actual output timeline. */
  videoBitrate?: number;
  detailEnhancement?: VideoExportDetailMode;
  frameRate: 0 | 24 | 30 | 60;
  frameRateMode?: 'constant';
}

import type { ReviewMediaIndex } from './original-source';
export type { ReviewMediaIndex } from './original-source';

/** Re-encode codec for one frame render; mp4 keeps the broadly supported AVC path. */
export async function chooseReviewVideoCodec(
  container: 'mp4' | 'webm',
  dimensions: { width: number; height: number; bitrate?: number; fps?: number }
): Promise<ReviewOutputCodec | null> {
  return (await supportedReviewVideoCodecs(container, dimensions))[0] ?? null;
}

export async function supportedReviewVideoCodecs(
  container: 'mp4' | 'webm',
  dimensions: {
    width: number;
    height: number;
    bitrate?: number;
    fps?: number;
    av1Quality?: VideoQuality;
    variableOnly?: boolean;
    onlyCodec?: ReviewOutputCodec;
  }
): Promise<ReviewOutputCodec[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  const supported: ReviewOutputCodec[] = [];
  for (const codec of reviewContainerCodecs[container]) {
    if (dimensions.onlyCodec && codec !== dimensions.onlyCodec) continue;
    try {
      if (!(await checkReviewEncoder(codec, dimensions))) continue;
      supported.push(codec);
    } catch {
      // A refused level or a failed encoder must not hide another usable codec.
    }
  }
  return supported;
}

async function checkReviewEncoder(
  codec: ReviewOutputCodec,
  dimensions: Parameters<typeof supportedReviewVideoCodecs>[1]
) {
  // Indexing and packet-only work must not start a trial encoder.
  const quality = dimensions.av1Quality;
  if (codec === 'av1' && !quality) return false;
  const base = resolveReviewVideoEncoderConfig(codec, dimensions);
  if (!(await supportsEncoder(base, dimensions.variableOnly))) return false;
  if (codec !== 'av1' || !quality) return true;
  return probeReviewAv1({
    codec: base.codec,
    width: base.width,
    height: base.height,
    fps: base.framerate!,
    quality,
    bitrate: base.bitrate!,
    ...(dimensions.variableOnly ? { variableOnly: true } : {}),
  });
}

async function supportsEncoder(base: VideoEncoderConfig, variableOnly = false) {
  for (const requested of getVideoExportConfigCandidates(base)) {
    if (variableOnly && requested.bitrateMode !== 'variable') continue;
    try {
      if (supportsVideoExportConfig(requested, await VideoEncoder.isConfigSupported(requested)))
        return true;
    } catch {
      // A rejected rate-control mode must not hide the codec's supported fallback.
    }
  }
  return false;
}

/** Indexes actual independent packets; no decoded frames or retained packet payloads. */
export async function inspectReviewMedia(
  file: Blob,
  signal: AbortSignal
): Promise<ReviewMediaIndex> {
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const declaredDuration = await input.getDurationFromMetadata();
    const [videos, audios, duration] = await Promise.all([
      input.getVideoTracks(),
      input.getAudioTracks(),
      declaredDuration !== null && Number.isFinite(declaredDuration) && declaredDuration > 0
        ? Promise.resolve(declaredDuration)
        : input.computeDuration(),
    ]);
    const video = videos[0];
    const audio = audios[0];
    if (videos.length !== 1 || audios.length > 1 || !video)
      throw new Error('Packet export requires one video track and at most one audio track.');
    const videoCodec = video.codec;
    const audioCodec = audio?.codec ?? null;
    if (
      videoCodec !== 'avc' &&
      videoCodec !== 'hevc' &&
      videoCodec !== 'vp8' &&
      videoCodec !== 'vp9' &&
      videoCodec !== 'av1'
    )
      throw new Error('Video codec is unavailable for packet export.');
    if (audioCodec !== null && audioCodec !== 'aac' && audioCodec !== 'opus')
      throw new Error('Audio codec is unavailable for packet export.');
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Video duration is invalid.');
    const config = await video.getDecoderConfig();
    if (!config) throw new Error('Video configuration is unavailable.');
    if (audioCodec === 'aac') {
      const audioConfig = await audio!.getDecoderConfig();
      if (audioConfig?.codec !== 'mp4a.40.2')
        throw new Error('Only AAC-LC packet timing is supported.');
    }
    const sink = new EncodedPacketSink(video);
    const boundaries: number[] = [];
    let packet = await sink.getFirstKeyPacket();
    while (packet) {
      signal.throwIfAborted();
      const determined = await video.determinePacketType(packet);
      if (isIndependentReviewPacket(videoCodec, packet.data, config.description, determined)) {
        const time = packet.timestamp;
        if (time >= 0 && time < duration) boundaries.push(time);
      }
      packet = await sink.getNextKeyPacket(packet);
    }
    signal.throwIfAborted();
    if (!boundaries.length) throw new Error('Independent video frames are unavailable.');
    const first = await sink.getFirstPacket();
    if (!first || first.timestamp < 0 || !boundaries.includes(first.timestamp))
      throw new Error('The first video packet is not an independent source entry point.');
    const container =
      videoCodec === 'avc' || videoCodec === 'hevc' || audioCodec === 'aac' ? 'mp4' : 'webm';
    // A container rounds packet timestamps and the terminal duration to its own clock.
    // Its average packet rate is not the frame lattice of a proven constant-rate recording.
    const cadence = await video
      .computeFrameRateMetrics({ targetPacketCount: Infinity })
      .catch(() => {
        signal.throwIfAborted();
        return null;
      });
    signal.throwIfAborted();
    const constantRate =
      cadence?.frameRateIsConstant && cadence.probedPacketCount > 1
        ? cadence.underlyingFrameRate
        : null;
    const measuredRate =
      constantRate !== null && Number.isFinite(constantRate) && constantRate > 0
        ? constantRate
        : (await video.computePacketStats(Infinity, { metadataOnly: true })).averagePacketRate;
    signal.throwIfAborted();
    const frameRate =
      Number.isFinite(measuredRate) && measuredRate > 0
        ? Math.min(120, Math.max(1, measuredRate))
        : 30;
    const [mp4Audio, webmAudio, mp4Video, webmVideo] = await Promise.all([
      chooseReviewAudioCodec(audio ?? null, 'mp4'),
      chooseReviewAudioCodec(audio ?? null, 'webm'),
      supportedReviewVideoCodecs('mp4', {
        width: await video.getDisplayWidth(),
        height: await video.getDisplayHeight(),
        fps: frameRate,
      }),
      supportedReviewVideoCodecs('webm', {
        width: await video.getDisplayWidth(),
        height: await video.getDisplayHeight(),
        fps: frameRate,
      }),
    ]);
    signal.throwIfAborted();
    const supportedVideoCodecs = container === 'mp4' ? mp4Video : webmVideo;
    return {
      duration,
      width: await video.getDisplayWidth(),
      height: await video.getDisplayHeight(),
      boundaries: [...new Set([0, ...boundaries, duration])].sort((left, right) => left - right),
      videoCodec,
      audioCodec,
      container,
      processedAudioCodec: container === 'mp4' ? mp4Audio : webmAudio,
      outputAudioCodecs: { mp4: mp4Audio, webm: webmAudio === 'opus' ? webmAudio : null },
      outputCodecs: { mp4: mp4Video, webm: webmVideo },
      processedVideoCodec: supportedVideoCodecs[0] ?? null,
      supportedVideoCodecs,
      frameRate,
      rotation: await video.getRotation(),
    };
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}
