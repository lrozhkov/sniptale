import {
  isolatedBlockSchema,
  isolatedVerificationSchema,
  managedPreparationSchema,
  matchesSizeVerification,
  sizeProbeSchema,
  sizeVerificationSchema,
  sizeMp4PlanSchema,
  sizeOpeningSchema,
  sizeMp4Profile as sized,
  sizeVideoFrames,
  type SizeProbe,
  type SizeRecipe,
  type SizeMp4Plan,
  managedMp4Profile as mp4,
  isolatedRenderProfile as profile,
  parseIsolatedRecipe,
  type IsolatedRenderExchange,
  type RenderPreparation,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { createSequence } from '../../features/video/review/montage/clips';
import { setSequencePosition } from '../../features/video/review/montage/placement';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewFrameExportInput } from '../../workflows/video-review/render-export-input';
import { inspectManagedAudio, packageServerMp4 } from '../../workflows/video-review/server-mp4';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { localSizeBitrate } from '../../workflows/video-review/render-planner';
import { resolveReviewVideoEncoderConfig } from '../../workflows/video-review/render-codec';
import {
  inspectDesktopSource,
  inspectSizeSource,
} from '../../workflows/video-review/desktop-source';
import { probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { writeReviewFrames } from '../../workflows/video-review/render-export';

type Exchange = (input: IsolatedRenderExchange) => Promise<unknown>;

function requireJob(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid isolated render');
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(sha, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function read(
  role: 'recipe' | 'source',
  expected: RenderPreparation['snapshot']['recipe'],
  exchange: Exchange,
  signal: AbortSignal
) {
  const data = new Uint8Array(expected.bytes);
  let offset = 0;
  while (offset < data.length) {
    signal.throwIfAborted();
    const block = isolatedBlockSchema.parse(await exchange({ op: 'read', role, offset }));
    requireJob(block.length === Math.min(profile.maxBlock, data.length - offset));
    data.set(block, offset);
    offset += block.length;
  }
  requireJob((await digest(data)) === expected.sha256);
  return data;
}

async function renderAvc(args: ReviewFrameExportInput, exchange: Exchange) {
  const { signal } = args;
  const { width, height, seconds } = profile;
  let index = 0;
  let length = 0;
  const receipt = await writeReviewFrames({
    ...args,
    frameProbe: {
      windows: [{ start: 0, end: seconds }],
      async add(sample) {
        signal.throwIfAborted();
        requireJob(
          index < mp4.frames &&
            Math.abs(sample.timestamp - index / mp4.fps) <= 1e-6 &&
            sample.displayWidth === width &&
            sample.displayHeight === height
        );
        const data = new Uint8Array(mp4.frameBytes);
        const planes = await sample.copyTo(data, {
          format: 'RGBA',
          layout: [{ offset: 0, stride: width * 4 }],
        });
        requireJob(
          planes.length === 1 && planes[0]?.offset === 0 && planes[0].stride === width * 4
        );
        signal.throwIfAborted();
        const ack = await exchange({ op: 'frame', index, data });
        index++;
        if (index === mp4.frames) {
          requireJob(
            typeof ack === 'number' &&
              Number.isSafeInteger(ack) &&
              ack > 0 &&
              ack <= mp4.maxVideoBytes
          );
          length = ack;
        } else requireJob(ack === index);
      },
    },
  });
  requireJob(receipt.videoPackets === mp4.frames && index === mp4.frames);
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += mp4.maxBlock) {
    signal.throwIfAborted();
    const block = isolatedBlockSchema.parse(await exchange({ op: 'avc', offset }));
    requireJob(block.length === Math.min(length - offset, mp4.maxBlock));
    bytes.set(block, offset);
  }
  return bytes;
}

async function probeAvc({ plan, bitrate }: SizeProbe, signal: AbortSignal) {
  const { width, height } = plan;
  const config = resolveReviewVideoEncoderConfig(sized.video, {
    width,
    height,
    fps: sized.fps,
    bitrate,
  });
  const support = await VideoEncoder.isConfigSupported(config);
  requireJob(
    support.supported &&
      support.config?.bitrateMode === 'variable' &&
      support.config.bitrate === bitrate &&
      support.config.codec === config.codec
  );
  signal.throwIfAborted();
  let produced = false;
  let failed = false;
  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      const decoder = metadata?.decoderConfig;
      produced =
        chunk.type === 'key' &&
        chunk.byteLength > 0 &&
        !!decoder?.codec.startsWith('avc1.') &&
        decoder.codedWidth === width &&
        decoder.codedHeight === height &&
        !!decoder.description;
    },
    error() {
      failed = true;
    },
  });
  try {
    encoder.configure(config);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });
    requireJob(context);
    context.fillRect(0, 0, width, height);
    const frame = new VideoFrame(canvas, {
      timestamp: 0,
      duration: Math.round(1_000_000 / sized.fps),
    });
    try {
      encoder.encode(frame, { keyFrame: true });
      await encoder.flush();
    } finally {
      frame.close();
    }
    signal.throwIfAborted();
    requireJob(!failed && produced);
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

// At most one binding call is pending. Do not mask a stalled encoder with a timer.
async function writeSized(args: ReviewFrameExportInput, plan: SizeMp4Plan, exchange: Exchange) {
  const count = sizeVideoFrames(plan.durationUs);
  let progress = 0;
  let pending: Promise<void> | undefined;
  let failed = false;
  try {
    const receipt = await writeReviewFrames({
      ...args,
      onProgress(fraction) {
        const frames = Math.floor(fraction * count);
        if (pending || frames < progress + sized.fps) return;
        requireJob(!failed);
        progress = frames;
        pending = exchange({ op: 'progress', frames })
          .then(
            (ack) => {
              failed = ack !== frames;
            },
            () => {
              failed = true;
            }
          )
          .finally(() => {
            pending = undefined;
          });
      },
    });
    requireJob(
      receipt.videoReencoded &&
        !receipt.audioReencoded &&
        receipt.videoPackets === count &&
        receipt.outputAudioCodec === sized.audio
    );
  } finally {
    await pending;
  }
  requireJob(!failed);
}

// Build the same single-track composition that the editor uses. The key stays
// in memory. Neither the recipe nor the renderer can select another material.
function isolatedWindow(
  args: ReviewFrameExportInput,
  file: File,
  position: NonNullable<SizeRecipe['review']['position']>
) {
  const { width, height } = sized;
  const { index, advanced, signal } = args;
  const source = {
    id: 'video',
    assetId: 'input',
    width,
    height,
    duration: index.duration,
    size: file.size,
    mimeType: file.type,
    hasAudio: true,
  };
  const trackId = 'track';
  const sequence = setSequencePosition(
    createSequence(source, { trackId, clipId: 'clip', occurrenceId: 'occurrence' }),
    trackId,
    position
  );
  const key = 'input';
  const execution = prepareSequenceExecution(
    sequence,
    { width, height },
    {
      async read(id, request) {
        signal.throwIfAborted();
        request.throwIfAborted();
        requireJob(id === source.id);
        return {
          source,
          file,
          url: key,
          async index(request) {
            signal.throwIfAborted();
            request.throwIfAborted();
            return index;
          },
          async history(request) {
            signal.throwIfAborted();
            request.throwIfAborted();
            return { telemetry: null, historyProject: null };
          },
        };
      },
    },
    advanced,
    [],
    advanced.ui
  );
  return { ...execution, isolatedSource: { key, file } };
}

async function render(opening: unknown, exchange: Exchange, signal: AbortSignal) {
  const sizeRequest = sizeOpeningSchema.safeParse(opening);
  const request = sizeRequest.success
    ? sizeRequest.data.prepare
    : managedPreparationSchema.parse(opening);
  const plan = sizeRequest.success ? sizeMp4PlanSchema.parse(request.plan) : undefined;
  const target = plan ? sized : request.plan.profileId === mp4.id ? mp4 : profile;
  const { width, height } = target;
  const seconds = plan ? sizeVideoFrames(plan.durationUs) / sized.fps : profile.seconds;
  const { snapshot } = request;
  const fps = request.plan.fps.numerator;
  const source = snapshot.resources[0];
  requireJob(source);
  const bytes = await read('recipe', snapshot.recipe, exchange, signal);
  const recipe = parseIsolatedRecipe(request, bytes);
  const file = new File([await read('source', source, exchange, signal)], 'source.mp4', {
    type: 'video/mp4',
  });
  let videoBitrate: number | undefined;
  if (plan && sizeRequest.success) {
    await inspectSizeSource(file, signal, plan);
    const audioBytes = await inspectManagedAudio(file, signal, plan);
    videoBitrate = localSizeBitrate(plan, audioBytes);
    requireJob(videoBitrate === sizeRequest.data.bitrate);
  } else await inspectDesktopSource(file, signal);

  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.background = recipe.review.background;
  if (plan) advanced.canvas = { width, height };
  // The muxer can seek back to rewrite headers. Only send the finalized contiguous file.
  const data = new Uint8Array(profile.maxBytes);
  let size = 0;
  const args: ReviewFrameExportInput = {
    file,
    index: {
      width,
      height,
      duration: seconds,
      rotation: 0,
      container: 'mp4',
      videoCodec: 'avc',
      audioCodec: 'aac',
      boundaries: [0, seconds],
      frameRate: target.sourceFps,
      outputCodecs: {
        mp4: target.container === 'mp4' ? [mp4.video] : [],
        webm: plan ? [] : [profile.video],
      },
    },
    renderSettings: {
      format: target.container,
      codec: target.video,
      frameRate: fps === target.sourceFps ? 0 : profile.fps,
      ...(videoBitrate ? { videoBitrate } : {}),
    },
    advanced,
    edits: [],
    fragmentOffset: 0,
    includeBookends: false,
    signal,
    async readProjectAsset() {
      throw new Error('Unexpected render asset');
    },
    writer: {
      async writeAt(offset, chunk) {
        signal.throwIfAborted();
        requireJob(
          Number.isSafeInteger(offset) && offset >= 0 && chunk.size <= data.length - offset
        );
        data.set(new Uint8Array(await chunk.arrayBuffer()), offset);
        size = Math.max(size, offset + chunk.size);
      },
    },
  };
  if (plan) {
    if ('position' in recipe.review && recipe.review.position)
      args.montage = isolatedWindow(args, file, recipe.review.position);
    await writeSized(args, plan, exchange);
    const encoded = data.slice(0, size);
    size = 0;
    const result = await packageServerMp4(args, encoded, () => data.subarray(0, size), plan);
    return { data: result, target: sized, plan };
  }
  if (target === mp4) {
    await inspectManagedAudio(file, signal);
    const encoded = await renderAvc(args, exchange);
    const result = await packageServerMp4(args, encoded, () => data.subarray(0, size));
    return { data: result, target };
  }
  const receipt = await writeReviewFrames(args);
  // Opus output can end with one 20 ms packet rounded to a WebM millisecond tick.
  requireJob(
    size > 0 &&
      receipt.videoReencoded &&
      receipt.videoPackets === fps * seconds &&
      receipt.audioReencoded &&
      receipt.outputAudioCodec === profile.audio &&
      receipt.audioPackets > 0 &&
      Math.abs(receipt.resultDuration - seconds) <= 0.021
  );
  return { data: data.subarray(0, size), target };
}

/** Run once inside the private main document. Never return exceptions or source data as diagnostics. */
export async function renderServerJob(signal: AbortSignal, exchange: Exchange) {
  signal.throwIfAborted();
  requireJob(location.href === 'https://sniptale-render.invalid/index.html' && self === top);
  try {
    const opening = await exchange({ op: 'open' });
    const probe = sizeProbeSchema.safeParse(opening);
    if (probe.success) {
      await probeAvc(probe.data, signal);
      await exchange({ op: 'checked-size' });
      return;
    }
    const { data, target, plan } = await render(opening, exchange, signal);
    const observed = await probeReviewVideo(
      new Blob([data], { type: 'video/' + target.container }),
      signal
    );
    if (plan) requireJob(matchesSizeVerification(plan, observed));
    const verification = plan
      ? sizeVerificationSchema.parse(observed)
      : isolatedVerificationSchema.parse(observed);
    const sha256 = await digest(data);
    for (let offset = 0; offset < data.length; offset += profile.maxBlock) {
      signal.throwIfAborted();
      const block = data.slice(offset, offset + profile.maxBlock);
      const ack = await exchange({ op: 'write', offset, data: block });
      requireJob(ack === offset + block.length);
    }
    signal.throwIfAborted();
    if (plan) {
      await exchange({
        op: 'complete-size',
        verification: sizeVerificationSchema.parse(verification),
        receipt: {
          container: sized.container,
          video: sized.video,
          audio: sized.audio,
          width: sized.width,
          height: sized.height,
          durationUs: plan.durationUs,
          bytes: data.length,
          sha256,
          videoReencoded: true,
          audioReencoded: false,
        },
      });
      return;
    }
    await exchange({
      op: 'complete',
      verification,
      receipt: {
        container: target.container,
        video: target.video,
        audio: target.audio,
        videoReencoded: true,
        audioReencoded: target === profile,
        width: profile.width,
        height: profile.height,
        durationUs: profile.seconds * 1_000_000,
        bytes: data.length,
        sha256,
      },
    });
  } catch {
    signal.throwIfAborted();
    await exchange({ op: 'failed' });
  }
}
