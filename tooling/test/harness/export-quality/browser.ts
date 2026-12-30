import { createScene, width, height, fps, length, yBytes, referenceHash } from './scene';
import {
  BlobSource,
  BufferTarget,
  type EncodedPacket,
  Input,
  Output,
  Quality,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WEBM,
  WebMOutputFormat,
} from 'mediabunny';
import {
  createReviewVideoSampleSource,
  type ReviewSampleVideoSettings,
} from '../../../../apps/extension/src/workflows/video-review/media-output';
import {
  resolveReviewRenderBitrate,
  resolveReviewVideoEncoderConfig,
} from '../../../../apps/extension/src/workflows/video-review/render-codec';
import { reviewExportQuantizer } from '../../../../apps/extension/src/features/video/review/output-codecs';

type Mode = {
  name: string;
  codec: 'vp9' | 'av1';
  product?: NonNullable<ReviewSampleVideoSettings['quality']>;
  q?: number;
  hint?: 'text';
  noFps?: boolean;
};

const reference: Mode = { name: 'vp9-q24', codec: 'vp9', q: 24 };
const modes: Mode[] = [
  reference,
  { name: 'high', codec: 'vp9', product: 'HIGH' },
  { name: 'ultra', codec: 'vp9', product: 'ULTRA' },
  { name: 'medium', codec: 'vp9', product: 'MEDIUM' },
  { name: 'low', codec: 'vp9', product: 'LOW' },
  { name: 'vp9-q48', codec: 'vp9', q: 48 },
  { name: 'vp9-q64', codec: 'vp9', q: 64 },
  { name: 'vp9-q80', codec: 'vp9', q: 80 },
  { name: 'vp9-q96', codec: 'vp9', q: 96 },
  { name: 'vp9-q24-text', codec: 'vp9', q: 24, hint: 'text' },
  { name: 'vp9-q40-text', codec: 'vp9', q: 40, hint: 'text' },
  { name: 'vp9-q24-no-fps', codec: 'vp9', q: 24, noFps: true },
  { name: 'vp9-vbr', codec: 'vp9' },
  { name: 'av1-q32-text', codec: 'av1', q: 32, hint: 'text' },
  { name: 'av1-q40-text', codec: 'av1', q: 40, hint: 'text' },
];
const profile = resolveReviewVideoEncoderConfig('vp9', { width, height, fps });
const timing = (i: number) => Math.round((i * 1e6) / fps);

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

function nativeFrame(data: Uint8Array<ArrayBuffer>, i: number) {
  return new VideoFrame(data, {
    format: 'I420',
    codedWidth: width,
    codedHeight: height,
    timestamp: timing(i),
    duration: timing(i + 1) - timing(i),
    colorSpace: { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false },
  });
}

function videoSource(mode: Mode, onPacket: (packet: EncodedPacket) => void) {
  const { codec, product, q, hint } = mode;
  if (product)
    return createReviewVideoSampleSource(
      {
        codec,
        fullCodecString: profile.codec,
        frameRate: fps,
        bitrate: resolveReviewRenderBitrate({ width, height, fps }, product),
        quality: product,
      },
      onPacket
    );
  return new VideoSampleSource({
    codec,
    ...(codec === 'vp9' ? { fullCodecString: 'vp09.00.10.08' } : {}),
    quality: new Quality({ bitrate: 8000000, ...(q === undefined ? {} : { quantizer: q }) }),
    bitrateMode: 'variable',
    latencyMode: 'quality',
    hardwareAcceleration: 'no-preference',
    keyFrameInterval: 2,
    ...(hint ? { contentHint: hint } : {}),
    onEncodedPacket: onPacket,
  });
}

type Sequence = Uint8Array<ArrayBuffer>[];
interface Trace {
  config?: VideoEncoderConfig;
  calls: number;
  wrong: number;
  packets: number;
  keyframes: number[];
  bytes: number;
}

async function encode(source: Sequence, mode: Mode) {
  const { codec, product, hint } = mode;
  const q = product ? (reviewExportQuantizer(codec, product) ?? undefined) : mode.q;
  const trace: Trace = { calls: 0, wrong: 0, packets: 0, keyframes: [], bytes: 0 };
  const packet = (p: EncodedPacket) => {
    trace.bytes += p.byteLength;
    if (p.type === 'key') trace.keyframes.push(trace.packets);
    trace.packets++;
  };
  // Only this disposable page uses the encoder. Check the selected config and every frame.
  const encoder = VideoEncoder.prototype;
  const { configure, encode: send } = encoder;
  const start = performance.now();
  const out = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  try {
    encoder.configure = function (config) {
      trace.config = structuredClone(config);
      return configure.call(this, config);
    };
    encoder.encode = function (frame, params) {
      trace.calls++;
      if (params?.[codec]?.quantizer !== q) trace.wrong++;
      return send.call(this, frame, params);
    };
    const video = videoSource(mode, packet);
    out.addVideoTrack(video, mode.noFps ? {} : { frameRate: fps });
    await out.start();
    for (const [i, pixels] of source.entries()) {
      const frame = nativeFrame(pixels, i);
      try {
        const sample = new VideoSample(frame);
        try {
          await video.add(sample);
        } finally {
          sample.close();
        }
      } finally {
        frame.close();
      }
    }
    await out.finalize();
    const ms = performance.now() - start;
    const cfg = trace.config;
    const data = out.target.buffer;
    if (
      !data ||
      !cfg ||
      !cfg.codec.startsWith(codec === 'vp9' ? 'vp09.' : 'av01.') ||
      trace.calls !== length ||
      trace.packets !== length ||
      trace.wrong ||
      cfg.width !== width ||
      cfg.height !== height ||
      cfg.framerate !== (mode.noFps ? undefined : fps) ||
      cfg.bitrateMode !== (q === undefined ? 'variable' : 'quantizer') ||
      (q === undefined && cfg.bitrate !== 8000000) ||
      (cfg.contentHint ?? '') !== (hint ?? '')
    )
      throw Error('Encoder did not apply the requested profile. ' + JSON.stringify(trace));
    return { data, trace: { ...trace, requestedQ: q ?? null }, ms };
  } catch (e) {
    if (out.state === 'started') await out.cancel();
    throw e;
  } finally {
    encoder.encode = send;
    encoder.configure = configure;
  }
}
const psnr = (squared: number, n: number) =>
  squared === 0 ? null : 10 * Math.log10((65025 * n) / squared);
export function compare(a: Uint8Array, b: Uint8Array) {
  let sse = 0,
    sim = 0,
    eye = 0,
    maxError = 0,
    color = 0;
  // 8 by 8 disjoint luma windows, population statistics and the standard 8-bit constants.
  for (let y = 0; y < height; y += 8)
    for (let x = 0; x < width; x += 8) {
      let sa = 0,
        sb = 0,
        aa = 0,
        bb = 0,
        ab = 0;
      for (let j = 0; j < 8; j++) {
        const p = (y + j) * width + x;
        for (let k = p; k < p + 8; k++) {
          const u = a[k]!,
            v = b[k]!;
          sa += u;
          sb += v;
          aa += u * u;
          bb += v * v;
          ab += u * v;
          maxError = Math.max(maxError, Math.abs(u - v));
        }
      }
      const error = aa + bb - 2 * ab;
      sse += error;
      if (x >= 352 && x < 960 && y >= 120 && y < 208) eye += error;
      const meanA = sa / 64,
        meanB = sb / 64;
      const vv = meanA * meanA + meanB * meanB,
        uv = 2 * meanA * meanB;
      sim +=
        ((uv + 6.5025) * ((2 * ab) / 64 - uv + 58.5225)) /
        ((vv + 6.5025) * ((aa + bb) / 64 - vv + 58.5225));
    }
  for (let i = yBytes; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    color += d * d;
  }
  return { sse, sim: (sim * 64) / yBytes, eye, maxError, color };
}
type Score = ReturnType<typeof compare>;
export function summarize(scores: Score[]) {
  const n = scores.length;
  const total = (k: keyof Score) => scores.reduce((s, v) => s + v[k], 0);
  return {
    y: psnr(total('sse'), n * yBytes),
    worst: psnr(Math.max(...scores.map((s) => s.sse)), yBytes),
    chroma: psnr(total('color'), (n * yBytes) / 2),
    text: psnr(total('eye'), n * 608 * 88),
    ssim: total('sim') / n,
    minSSIM: Math.min(...scores.map((s) => s.sim)),
    maxError: Math.max(...scores.map((s) => s.maxError)),
  };
}
async function verify(source: Sequence, data: ArrayBuffer) {
  let regions: string | undefined;
  const input = new Input({ source: new BlobSource(new Blob([data])), formats: [WEBM] });
  const scores: Score[] = [];
  let maxTimeError = 0;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error('undecodable video');
    const duration = await input.getDurationFromMetadata();
    if (!duration || !Number.isFinite(duration) || Math.abs(duration - length / fps) > 0.00101)
      throw Error('wrong duration ' + duration);
    for await (const sample of new VideoSampleSink(track).samples()) {
      try {
        const i = scores.length;
        const expected = source[i];
        if (!expected || !Number.isFinite(sample.timestamp)) throw Error('Unexpected video frame.');
        const frame = sample.toVideoFrame();
        try {
          if (
            frame.format !== 'I420' ||
            frame.displayWidth !== width ||
            frame.displayHeight !== height
          )
            throw Error('unsupported decoder layout ' + frame.format);
          maxTimeError = Math.max(maxTimeError, Math.abs(sample.timestamp - i / fps));
          const pixels = new Uint8Array((yBytes * 3) / 2);
          const layout = await frame.copyTo(pixels);
          if (
            layout.length !== 3 ||
            layout[0]?.offset !== 0 ||
            layout[0]?.stride !== width ||
            layout[1]?.offset !== yBytes ||
            layout[1]?.stride !== width / 2 ||
            layout[2]?.offset !== (yBytes * 5) / 4 ||
            layout[2]?.stride !== width / 2
          )
            throw Error('unexpected decoder plane layout');
          scores.push(compare(expected, pixels));
          if (i === 136) regions = crop(pixels);
        } finally {
          frame.close();
        }
      } finally {
        sample.close();
      }
    }
    if (!regions || scores.length !== length || maxTimeError > 0.00101)
      throw Error('wrong timeline ' + scores.length + ' ' + maxTimeError);
    return {
      regions,
      metrics: {
        duration,
        maxTimeError,
        decoded: scores.length,
        ...summarize(scores),
        sections: [0, 50, 100].map((i) => summarize(scores.slice(i, i + 50))),
        worstFrame: scores.reduce((k, s, i) => (s.sse > scores[k]!.sse ? i : k), 0),
      },
    };
  } finally {
    input.dispose();
  }
}
function crop(pixels: Uint8Array<ArrayBuffer>) {
  // Three 1:1 regions for small text, scroll and gradients.
  const canvas = document.createElement('canvas');
  canvas.width = 608;
  canvas.height = 328;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error('No 2D context.');
  const frame = nativeFrame(pixels, 136);
  try {
    let p = 0;
    for (const [x, y, h] of [
      [352, 120, 88],
      [352, 246, 112],
      [1024, 680, 128],
    ] as const) {
      ctx.drawImage(frame, x, y, 608, h, 0, p, 608, h);
      p += h;
    }
    return canvas.toDataURL('image/png').split(',')[1]!;
  } finally {
    frame.close();
  }
}

type Trial = Omit<Awaited<ReturnType<typeof encode>>, 'data'> & { bytes: number };
type Row = {
  name: string;
  trials: Trial[];
  first?: number;
  median?: number;
  range?: number[];
  stableBytes?: boolean;
  metrics?: Awaited<ReturnType<typeof verify>>['metrics'];
  error?: string;
};

/** One source feeds fresh encoders in alternating order. Decode the first file for each profile. */
export async function run(referenceOnly: boolean) {
  const started = performance.now();
  const scene = createScene();
  const source = Array.from({ length }, (_, i) => scene(i));
  const generationMs = performance.now() - started;
  const hashes = await Promise.all(source.map(digest));
  const hash = await digest(new TextEncoder().encode(hashes.join('')));
  if (hash !== referenceHash) throw Error('Unexpected source pixels.');
  const images: Record<string, string> = { reference: crop(source[136]!) };
  const profiles = referenceOnly ? [reference] : modes;
  const records = profiles.map((mode): { mode: Mode; row: Row } => ({
    mode,
    row: { name: mode.name, trials: [] },
  }));
  for (let pass = 0; pass < (referenceOnly ? 1 : 4); pass++) {
    const order = pass % 2 === 0 ? records : [...records].reverse();
    for (const { mode, row } of order) {
      if (row.error) continue;
      try {
        const { data, ms, trace } = await encode(source, mode);
        row.trials.push({ ms, trace, bytes: data.byteLength });
        if (pass === 0) {
          row.first = ms;
          const { regions, metrics } = await verify(source, data);
          row.metrics = metrics;
          images[mode.name] = regions;
        }
        if (pass === 3) {
          const times = row.trials
            .slice(1)
            .map((r) => r.ms)
            .sort((a, b) => a - b);
          row.range = [times[0]!, times[2]!];
          row.median = times[1]!;
          row.stableBytes = row.trials.every((t) => t.trace.bytes === row.trials[0]!.trace.bytes);
        }
      } catch (e) {
        row.error = String(e).slice(0, 512);
      }
    }
  }
  return {
    images,
    hash,
    width,
    height,
    fps,
    length,
    generationMs,
    results: records.map((r) => r.row),
  };
}
