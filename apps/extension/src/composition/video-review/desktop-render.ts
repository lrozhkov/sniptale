import type { VideoSample } from 'mediabunny';
import { inspectDesktopSource } from '../../workflows/video-review/desktop-source';
import {
  backgroundRecipeSchema,
  matchesBackgroundRecipe,
  prepareRenderSchema,
  type RenderPreparation,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { createReviewPresentationMain } from '../../workflows/video-review/presentation-main';
import { renderSharedCompositionWindow } from '../../workflows/video-review/render-export';
import { reviewRenderFrameSchedule } from '../../workflows/video-review/render-schedule';

const origin = 'https://sniptale-render.invalid';
const maxInput = 16 * 1024 * 1024;
const geometry = { width: 160, height: 90 };
const seconds = 12;
const fps = 30;
const count = fps * seconds;

function requireJob(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsupported or incomplete Desktop render');
}

const host = {
  credentials: 'omit',
  cache: 'no-store',
  redirect: 'error',
  mode: 'same-origin',
  referrerPolicy: 'no-referrer',
} as const;

async function read(name: 'prepare' | 'source' | 'recipe', limit: number, signal: AbortSignal) {
  const response = await fetch(origin + '/job/' + name, { ...host, signal });
  requireJob(response.status === 200 && !response.redirected && response.body);
  const bytes = new Uint8Array(limit);
  const reader = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return bytes.subarray(0, length);
      requireJob(chunk.value.length <= limit - length);
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
  } finally {
    await reader.cancel();
  }
}

async function verified(
  name: 'source' | 'recipe',
  expected: RenderPreparation['snapshot']['recipe'],
  signal: AbortSignal
) {
  const bytes = await read(name, expected.bytes, signal);
  requireJob(bytes.length === expected.bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  requireJob(
    Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') === expected.sha256
  );
  return bytes;
}

function json(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/** This profile only accepts the proven, full-length 1:1 MP4 projection. */
async function readJob(signal: AbortSignal) {
  const job = prepareRenderSchema.parse(json(await read('prepare', 900 * 1024, signal)));
  const { plan, snapshot } = job;
  const source = snapshot.resources[0];
  requireJob(
    source &&
      snapshot.resources.length === 1 &&
      snapshot.recipe.bytes + source.bytes <= maxInput &&
      plan.profileId === 'avc-mf' &&
      plan.preset === 'balanced' &&
      !plan.quality &&
      plan.width === geometry.width &&
      plan.height === geometry.height &&
      plan.durationUs === seconds * 1_000_000 &&
      plan.fps.numerator === fps &&
      plan.fps.denominator === 1
  );
  const recipe = backgroundRecipeSchema.parse(
    json(await verified('recipe', snapshot.recipe, signal))
  );
  requireJob(
    matchesBackgroundRecipe(job, recipe) &&
      recipe.source.width === plan.width &&
      recipe.source.height === plan.height
  );
  const file = new Blob([await verified('source', source, signal)], { type: 'video/mp4' });
  return { file, background: recipe.review.background };
}

async function sendFrame(sample: VideoSample, index: number, signal: AbortSignal) {
  const { width, height } = geometry;
  requireJob(
    index < count &&
      Math.round(sample.timestamp * 1e6) === Math.round((index / fps) * 1e6) &&
      sample.displayWidth === width &&
      sample.displayHeight === height
  );
  const bytes = new Uint8Array(width * height * 4);
  const planes = await sample.copyTo(bytes, {
    format: 'RGBA',
    layout: [{ offset: 0, stride: width * 4 }],
  });
  requireJob(planes.length === 1 && planes[0]?.offset === 0 && planes[0].stride === width * 4);
  for (let i = 3; i < bytes.length; i += 4) requireJob(bytes[i] === 255);
  const response = await fetch(origin + '/job/frame', {
    ...host,
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Frame-Index': String(index) },
    body: bytes,
    signal,
  });
  requireJob(response.status === 204 && !response.redirected);
}

async function compose(signal: AbortSignal) {
  const { file, background } = await readJob(signal);
  await inspectDesktopSource(file, signal);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.background = background;
  const windows = reviewRenderFrameSchedule(seconds, [], fps);
  const main = await createReviewPresentationMain({
    file,
    index: {
      ...geometry,
      duration: seconds,
      rotation: 0,
      container: 'mp4',
      videoCodec: 'avc',
      audioCodec: 'aac',
      boundaries: [0, seconds],
      frameRate: 10,
    },
    edits: [],
    fps,
    fragmentOffset: 0,
    signal,
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 1,
    effective: resolveQuickEditEffectiveState(advanced),
    dimensions: { canonical: geometry, backing: geometry },
    plannedMainTimes: function* () {
      for (const window of windows) yield* window.timestamps;
    },
    async readAsset() {
      throw new Error('Unexpected Desktop asset');
    },
  });
  try {
    let next = 0;
    const videoOut = {
      async add(sample: VideoSample) {
        await sendFrame(sample, next, signal);
        next++;
      },
    };
    for (const window of windows)
      await renderSharedCompositionWindow({
        window,
        main,
        videoOut,
        fps,
        overlap: false,
        allowDirectGpuOutput: true,
        resultDuration: seconds,
        onProgress: undefined,
        signal,
      });
    requireJob(next === count);
  } finally {
    main.dispose();
  }
}

/** One isolated WebView per approved job. Only the host can finalize, publish or release it. */
export async function renderDesktopJob(signal: AbortSignal) {
  signal.throwIfAborted();
  requireJob(location.origin === origin && self === top);
  let result = 'failed';
  try {
    await compose(signal);
    result = 'complete';
  } catch {
    // Errors can contain project bytes or host data. Only a fixed failure route crosses this boundary.
  }
  signal.throwIfAborted();
  const response = await fetch(origin + '/job/' + result, { ...host, method: 'POST', signal });
  requireJob(response.status === 204 && !response.redirected);
}
