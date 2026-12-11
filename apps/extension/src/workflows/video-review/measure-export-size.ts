import { NullTarget, Output, Mp4OutputFormat, WebMOutputFormat, VideoSample } from 'mediabunny';
import type { VideoQuality } from '@sniptale/runtime-contracts/video/types/types';
import {
  normalizeVideoExportSample,
  projectVideoExportSize,
  type VideoExportSampleWindow,
} from '../../features/video/project/export/size-estimate';
import { createReviewVideoSampleSource } from './media-output';
import { resolveReviewVideoEncoderConfig, type ReviewOutputCodec } from './render-codec';

interface ProbeProfile {
  codec: ReviewOutputCodec;
  format: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  quality: VideoQuality;
}

/** Use the Gallery encoder and independent GOPs. Discard mux bytes instead of publishing a file. */
export async function measureReviewExportSize(args: {
  profile: ProbeProfile;
  windows: readonly VideoExportSampleWindow[];
  duration: number;
  audioBitrate: number;
  keyframeRate: number;
  signal: AbortSignal;
  render(encode: (frame: VideoFrame) => Promise<void>): Promise<void>;
}) {
  const { profile, signal } = args;
  signal.throwIfAborted();
  const samples = args.windows.map(() => ({
    bytes: 0,
    keyBytes: 0,
    frames: 0,
    keyFrames: 0,
    seconds: 0,
    forcedKeyFrames: 0,
  }));
  let active: {
    index: number;
    start: number;
    lastGop: number;
    output: Output;
    video: ReturnType<typeof createReviewVideoSampleSource>;
  } | null = null;
  const cancel = async () => {
    await active?.output.cancel().catch(() => undefined);
  };
  const abort = () => {
    void cancel();
  };
  const finish = async () => {
    if (!active) return;
    active.video.close();
    await active.output.finalize();
    active = null;
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    await args.render(async (frame) => {
      signal.throwIfAborted();
      if (frame.displayWidth !== profile.width || frame.displayHeight !== profile.height)
        throw new Error('Sample dimensions changed');
      const time = frame.timestamp / 1e6;
      const index = args.windows.findIndex(
        (window) => time >= window.start - 1e-6 && time < window.end
      );
      if (index < 0) throw new Error('Sample outside export window');
      const measurement = samples[index]!;
      const first = active?.index !== index;
      if (first) {
        await finish();
        const video = createReviewVideoSampleSource(
          {
            codec: profile.codec,
            fullCodecString: resolveReviewVideoEncoderConfig(profile.codec, profile).codec,
            frameRate: profile.fps,
            bitrate: profile.bitrate,
            quality: profile.quality,
          },
          (packet) => {
            measurement.bytes += packet.byteLength;
            measurement.frames++;
            if (packet.type === 'key') {
              measurement.keyFrames++;
              measurement.keyBytes += packet.byteLength;
            }
          }
        );
        const output = new Output({
          target: new NullTarget(),
          format:
            profile.format === 'mp4'
              ? new Mp4OutputFormat({ fastStart: 'fragmented' })
              : new WebMOutputFormat(),
        });
        output.addVideoTrack(video);
        active = { index, start: time, lastGop: -1, output, video };
        await output.start();
      }
      const owner = active!;
      const sample = new VideoSample(frame);
      try {
        const localTime = time - owner.start;
        sample.setTimestamp(localTime);
        measurement.seconds += Math.min(sample.duration, args.windows[index]!.end - time);
        const gop = Math.floor(localTime / 2);
        if (gop !== owner.lastGop) {
          measurement.forcedKeyFrames++;
          owner.lastGop = gop;
        }
        await owner.video.add(sample, first ? { keyFrame: true } : undefined);
      } finally {
        sample.close();
      }
    });
    await finish();
    signal.throwIfAborted();
    return projectVideoExportSize(
      samples.map((sample) =>
        normalizeVideoExportSample(sample, profile.fps, args.duration, args.keyframeRate)
      ),
      args.duration,
      args.audioBitrate
    );
  } catch (error) {
    await cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
