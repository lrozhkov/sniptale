import {
  ALL_FORMATS,
  AudioBufferSource,
  AudioSampleSink,
  BlobSource,
  BufferTarget,
  CanvasSource,
  EncodedPacketSink,
  Input,
  Output,
  VideoSampleSink,
  WebMOutputFormat,
} from 'mediabunny';
import { writeReviewFrames } from '../../../apps/extension/src/workflows/video-review/render-export';
import { inspectReviewMedia } from '../../../apps/extension/src/workflows/video-review/media-index';
import { createQuickEditAdvancedState } from '../../../apps/extension/src/features/video/review/advanced/defaults';

const DURATION = 2.223;
function surface(width = 160, height = 90) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false })!;
  return { canvas, context };
}

async function sourceVideo(withAudio: boolean) {
  const { canvas, context } = surface();
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const video = new CanvasSource(canvas, { codec: 'vp9', bitrate: 1_000_000 });
  const audio = withAudio ? new AudioBufferSource({ codec: 'opus', bitrate: 64_000 }) : null;
  output.addVideoTrack(video);
  if (audio) output.addAudioTrack(audio);
  await output.start();
  for (let i = 0; i / 60 < DURATION; i++) {
    context.fillStyle = '#102040';
    context.fillRect(0, 0, 160, 90);
    if (i === 60 || (i >= 84 && i < 108)) {
      context.fillStyle = '#ff2020';
      context.fillRect(i === 60 ? 50 : 20 + i - 84, 25, 40, 40);
    }
    await video.add(i / 60, Math.min(1 / 60, DURATION - i / 60));
  }
  video.close();
  if (audio) {
    const buffer = new AudioBuffer({
      length: Math.round(DURATION * 48000),
      sampleRate: 48000,
      numberOfChannels: 1,
    });
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.sin((i * 2 * Math.PI * 440) / 48000) * 0.1;
    await audio.add(buffer);
    audio.close();
  }
  await output.finalize();
  return new Blob([output.target.buffer!], { type: 'video/webm' });
}

async function quickExport(file: Blob, format: 'mp4' | 'webm', fragment: boolean) {
  const signal = new AbortController().signal;
  const index = { ...(await inspectReviewMedia(file, signal)), duration: DURATION };
  const chunks: Array<{ offset: number; bytes: Uint8Array }> = [];
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  await writeReviewFrames({
    file,
    index,
    advanced,
    signal,
    edits: fragment ? [{ id: 'trim', kind: 'cut', start: 0, end: 0.137 }] : [],
    fragmentOffset: 0,
    readProjectAsset: async () => null,
    renderSettings: {
      format,
      codec: format === 'mp4' ? 'avc' : 'vp9',
      frameRate: 60,
      quality: 'HIGH',
      ...(fragment && { frameRateMode: 'constant' as const }),
    },
    writer: {
      writeAt: async (offset, blob) => {
        chunks.push({ offset, bytes: new Uint8Array(await blob.arrayBuffer()) });
      },
    },
  });
  const bytes = new Uint8Array(Math.max(...chunks.map((c) => c.offset + c.bytes.length)));
  for (const c of chunks) bytes.set(c.bytes, c.offset);
  return new Blob([bytes], { type: `video/${format}` });
}

async function inspect(blob: Blob, fragment: boolean) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const packets: Array<{ timestamp: number; duration: number; key: boolean }> = [];
    for await (const packet of new EncodedPacketSink(track).packets())
      packets.push({
        timestamp: packet.timestamp,
        duration: packet.duration,
        key: packet.type === 'key',
      });
    const audio = await input.getPrimaryAudioTrack();
    let audioDuration: number | null = null;
    let audibleEnd = 0;
    if (audio) {
      // A WebM SimpleBlock may report zero duration for the last encoded packet.
      for await (const sample of new AudioSampleSink(audio).samples()) {
        try {
          const pcm = sample.toAudioBuffer().getChannelData(0);
          audioDuration = sample.timestamp + sample.duration;
          if (pcm.some((value) => Math.abs(value) > 0.02)) audibleEnd = audioDuration;
        } finally {
          sample.close();
        }
      }
    }
    const times = [0.9, 1.005, 1.03, 1.45, 1.55, DURATION - 0.001].map(
      (t) => t - (fragment ? 0.137 : 0)
    );
    const { canvas, context } = surface();
    const colors: number[][] = [];
    for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
      if (!sample) throw new Error('Missing exported frame');
      sample.draw(context, 0, 0, canvas.width, canvas.height);
      colors.push([...context.getImageData(60, 40, 1, 1).data]);
      sample.close();
    }
    return {
      bytes: blob.size,
      packets,
      videoDuration: await track.computeDuration(),
      metadataDuration: await input.getDurationFromMetadata(),
      audioDuration,
      audibleEnd,
      colors,
    };
  } finally {
    input.dispose();
  }
}

export async function exportFrameRateProof(
  format: 'mp4' | 'webm',
  fragment: boolean,
  withAudio: boolean
) {
  const file = await sourceVideo(withAudio);
  return inspect(await quickExport(file, format, fragment), fragment);
}
