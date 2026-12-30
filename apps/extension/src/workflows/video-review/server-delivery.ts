import { bytesToHex } from '@noble/hashes/utils.js';
import {
  isolatedRenderProfile as webm,
  managedMp4Profile as mp4,
  sizeMp4Profile as sized,
  sizeVideoFrames,
  sizeMp4PlanSchema,
  type SizeMp4Plan,
  type RenderReceipt,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { AudioSampleSink, BufferSource, Input, MP4, WEBM, VideoSampleSink } from 'mediabunny';
import { verifyServerMp4Packets } from './server-mp4';

function verify(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid server delivery');
}

/** Decode the complete staged result against the approved plan, before any library write. */
export async function verifyServerDelivery(
  file: Blob,
  receipt: RenderReceipt,
  fps: number | undefined,
  signal: AbortSignal,
  original?: Blob,
  size?: SizeMp4Plan
) {
  signal.throwIfAborted();
  const copy = receipt.container === 'mp4';
  const plan = size && sizeMp4PlanSchema.parse(size);
  const profile = plan ? sized : copy ? mp4 : webm;
  verify(copy === !!original && (!plan || copy));
  const durationUs = plan?.durationUs ?? webm.seconds * 1_000_000;
  verify(
    (fps === profile.sourceFps || fps === profile.fps) &&
      file.size > 0 &&
      file.size === receipt.bytes &&
      file.size <= profile.maxBytes &&
      receipt.container === profile.container &&
      receipt.audio === profile.audio &&
      receipt.video === profile.video &&
      receipt.videoReencoded &&
      receipt.audioReencoded === !copy &&
      receipt.width === profile.width &&
      receipt.height === profile.height &&
      receipt.durationUs === durationUs
  );
  const frames = plan ? sizeVideoFrames(plan.durationUs) : webm.seconds * fps;
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  verify(
    bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) === receipt.sha256
  );
  signal.throwIfAborted();
  const input = new Input({
    source: new BufferSource(new Uint8Array(bytes)),
    formats: [copy ? MP4 : WEBM],
  });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    verify((await input.getTracks()).length === 2);
    if (original) await verifyServerMp4Packets(input, original, signal, plan);
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    verify(
      video &&
        audio &&
        (await video.getCodec()) === profile.video &&
        (await video.getRotation()) === 0 &&
        !(await video.getFlip()) &&
        !(await video.hasHighDynamicRange()) &&
        (await video.getDisplayWidth()) === profile.width &&
        (await video.getDisplayHeight()) === profile.height &&
        (await audio.getCodec()) === profile.audio &&
        (await audio.getSampleRate()) === 48_000 &&
        (await audio.getNumberOfChannels()) === 1
    );
    const scale = await video.getTimeResolution();
    // MP4 uses a frame grid. WebCodecs rounds its samples to microseconds.
    verify(scale >= (copy ? fps : 1000));
    const maxError = copy ? 1e-6 : 1 / scale + 1e-6;
    let count = 0;
    for await (const frame of new VideoSampleSink(video).samples()) {
      try {
        signal.throwIfAborted();
        verify(
          frame.displayWidth === profile.width &&
            frame.displayHeight === profile.height &&
            count < frames &&
            Math.abs(frame.timestamp - count / fps) <= maxError
        );
        count++;
      } finally {
        frame.close();
      }
    }
    verify(count === frames);
    // The AAC decoder returns a priming block and rounds the last packet to a full block.
    // WebM has a 1 ms clock and can have one extra 20 ms packet.
    const block = copy ? 1024 : 960;
    const origin = copy ? -1024 : 0;
    const tolerance = copy ? 1 : 48;
    const expected = frames * (48_000 / fps);
    const limit = copy ? (Math.ceil(expected / block) + 1) * block : expected + block;
    let samples = 0;
    for await (const audioFrame of new AudioSampleSink(audio).samples()) {
      try {
        signal.throwIfAborted();
        verify(
          audioFrame.sampleRate === 48_000 &&
            audioFrame.numberOfChannels === 1 &&
            audioFrame.numberOfFrames > 0 &&
            audioFrame.numberOfFrames <= block &&
            Math.abs(audioFrame.timestamp * 48_000 - (samples + origin)) <= tolerance
        );
        samples += audioFrame.numberOfFrames;
        verify(samples <= limit);
      } finally {
        audioFrame.close();
      }
    }
    verify(copy ? samples === limit : samples >= expected - block);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}
