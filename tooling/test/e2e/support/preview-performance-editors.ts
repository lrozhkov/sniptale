import { persistedReviewContent } from './voiceover-speech-fixture';
import { DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES } from '../../../../apps/extension/src/composition/persistence/video-editor-preview-preferences/model';
import { resolvePreviewRasterSize } from '../../../../apps/extension/src/features/video/preview/raster';
import { resolveVideoEditorPreviewFrameRate } from '../../../../apps/extension/src/features/video/preview/preferences';
import {
  captureVisiblePreview,
  measureVisibleDragSteps,
  visiblePlaybackCadence,
  visibleEffectWindows,
  type PreviewEffectWindow,
} from './preview-visible-frames';
import { chromium, test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { translate } from './catalog-fixture';
import { VIDEO_EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { readNativeVideoProject } from './native-video-project';
import { captureQuickPreviewPerformanceEnvironment } from './quick-preview-performance-probe';
import { performancePercentiles, validPerformanceDrag } from './preview-performance-report';
import { installGalleryPublicationObserver } from './gallery-preview-publication';

function loopbackCdpEndpoint(): string | null {
  const value = process.env['SNIPTALE_PREVIEW_PERFORMANCE_CDP'];
  if (value === undefined) return null;
  const endpoint = new URL(value);
  if (
    !['http:', 'https:', 'ws:', 'wss:'].includes(endpoint.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash
  ) {
    throw new Error('SNIPTALE_PREVIEW_PERFORMANCE_CDP must be a credential-free loopback CDP URL');
  }
  return endpoint.href;
}

const cdpEndpoint = loopbackCdpEndpoint();
export const previewPerformanceTest =
  cdpEndpoint === null
    ? base
    : base.extend({
        browser: [
          async ({}, use) => {
            const browser = await chromium.connectOverCDP(cdpEndpoint);
            try {
              // Playwright's context/page fixtures still create an isolated context for every test.
              await use(browser);
            } finally {
              // A connected browser close disconnects this client; external process ownership stays with main.
              await browser.close();
            }
          },
          { scope: 'worker' },
        ],
      });

export const browserConnection = cdpEndpoint ? 'external-loopback-cdp' : 'playwright-managed';

export const performanceModes = [
  'native',
  'manual720p30',
  'manual1080p30',
  'manual1080pCurrent',
] as const;
type PerformanceMode = (typeof performanceModes)[number];
export function nativePerformancePreferences(mode: PerformanceMode) {
  if (mode === 'native') return DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES;
  return {
    ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
    rasterPreset: mode === 'manual720p30' ? ('720p' as const) : ('1080p' as const),
    frameRate: mode === 'manual1080pCurrent' ? ('project' as const) : ('30' as const),
  };
}

/** Transfer through the product command so both editors measure the same authored scene. */
export async function openFullPerformanceEditor(page: Page, origin: string) {
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
  const count = await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length ?? 0);
  await dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]').click();
  await expect
    .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length ?? 0))
    .toBe(count + 1);
  const tab = await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().at(-1));
  if (!tab?.url) throw new Error('Full-editor performance transfer did not create a route');
  const query = new URL(tab.url).searchParams;
  query.set('theme', 'dark');
  await page.goto(`${origin}${VIDEO_EDITOR_HARNESS_PATH}?${query}`);
  await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
  await expect(page.locator('[data-preview-stage-canvas]')).toBeVisible();
  const project = await readNativeVideoProject(page);
  if (!project) throw new Error('Full-editor performance project is unavailable');
  return {
    width: project.width,
    height: project.height,
    fps: project.fps,
    regions: project.motionRegions?.length ?? 0,
    clips: project.clips.length,
    cursorSamples: project.cursorTrack?.samples.length ?? 0,
    interaction: project.sourceInteractionDocuments?.[0],
    actions: project.actionEvents.length,
  };
}

// Arm before input, including when a separate steady-state sample has a warmup.
async function observePlayStart(button: import('@playwright/test').Locator) {
  return button.evaluateHandle((play) => {
    let input: number | null = null;
    let clicked: number | null = null;
    let first: number | null = null;
    let firstTime: number | null = null;
    let advanced: number | null = null;
    const pointerDown = (event: Event) => {
      input = event.timeStamp;
    };
    const click = (event: Event) => {
      clicked = event.timeStamp;
    };
    function accept(event: Event) {
      if (
        clicked === null ||
        advanced !== null ||
        event.target !==
          document.querySelector(
            '[data-ui="video.preview.stage.root"] canvas[data-preview-stage-canvas]'
          )
      )
        return;
      const time =
        event instanceof CustomEvent && typeof event.detail?.time === 'number'
          ? event.detail.time
          : null;
      const now = performance.now();
      if (first === null) {
        first = now;
        firstTime = time;
      }
      if (time !== null && time > 0) advanced = now;
    }
    play.addEventListener('pointerdown', pointerDown, { capture: true, once: true });
    play.addEventListener('click', click, { capture: true, once: true });
    document.addEventListener('sniptale-preview-frame', accept, true);
    return {
      read: () => ({
        input,
        clicked,
        first,
        firstTime,
        toAdvancedPublicationMs: input !== null && advanced !== null ? advanced - input : null,
        toPublicationMs: input !== null && first !== null ? first - input : null,
      }),
      dispose() {
        play.removeEventListener('pointerdown', pointerDown, true);
        play.removeEventListener('click', click, true);
        document.removeEventListener('sniptale-preview-frame', accept, true);
      },
    };
  });
}

/** Measures completed canvas publication, independently from RAF and source video callbacks. */
export async function measureFullEditorPlayback(
  page: Page,
  info: TestInfo,
  options: {
    recipe: string;
    windows: PreviewEffectWindow[];
    repetitions: number;
    warmupMs: number;
    sampleMs: number;
    sourceProfile: { width: number; height: number; fps: number; name: string };
    fixtureManifest: unknown;
    composition: { width: number; height: number };
    projectFps: number;
    mode: PerformanceMode;
    runtimeErrors: () => {
      consoleErrorCount: number;
      pageErrorNames: string[];
      pageErrorOverflow: boolean;
    };
  }
) {
  const environment = await captureQuickPreviewPerformanceEnvironment(page);
  const preferences = nativePerformancePreferences(options.mode);
  const expectedRaster = resolvePreviewRasterSize(options.composition, preferences.rasterPreset);
  const toolbar = page.locator('[data-ui="video-editor.timeline.toolbar"]');
  // The timeline can scroll past the paused playhead. Its toolbar clock remains visible.
  const readTime = async () => {
    const text = await toolbar.locator('[data-playback-counter] > span').last().innerText();
    const time = text.split(' / ')[0];
    if (!time || !/^\d+(?::\d\d){1,2}\.\d{3}$/.test(time))
      throw new Error('Invalid Native playback clock');
    return time.split(':').reduce((seconds, field) => seconds * 60 + Number(field), 0);
  };
  const control = (key: 'videoEditor.timeline.play' | 'videoEditor.timeline.pause') =>
    toolbar.getByRole('button', { name: translate(key, 'en'), exact: true });
  await expect
    .poll(() =>
      page
        .locator('[data-preview-stage-canvas]')
        .evaluate(
          (canvas) => canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0
        )
    )
    .toBe(true);
  for (let repeat = 0; repeat < options.repetitions; repeat++) {
    await toolbar
      .getByRole('button', {
        name: translate('videoEditor.timeline.seekToStart', 'en'),
        exact: true,
      })
      .click();
    await expect.poll(readTime).toBeLessThan(0.05);
    const play = control('videoEditor.timeline.play');
    const startup = await observePlayStart(play);
    let visibleCapture: Awaited<ReturnType<typeof captureVisiblePreview>> | undefined;
    try {
      visibleCapture =
        process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1'
          ? await captureVisiblePreview(page, page.locator('[data-preview-stage-canvas]'))
          : undefined;
      await play.click();
      if (options.warmupMs) await page.waitForTimeout(options.warmupMs);
      const started = await readTime();
      const handle = await page.evaluateHandle(() => {
        const stage = document.querySelector('[data-ui="video.preview.stage.root"]');
        if (!stage) throw new Error('Missing native preview stage');
        const front = () =>
          stage.querySelector<HTMLCanvasElement>('canvas[data-preview-stage-canvas]');
        const samples: { now: number; width: number; height: number }[] = [];
        const rafIntervals: number[] = [];
        const start = performance.now();
        let previous = start,
          overflow = false,
          stopped = false,
          expired = false;
        const publication = (event: Event) => {
          const canvas = front();
          if (!canvas || event.target !== canvas) return;
          if (samples.length < 10000)
            samples.push({ now: performance.now(), width: canvas.width, height: canvas.height });
          else overflow = true;
        };
        stage.addEventListener('sniptale-preview-frame', publication);
        const counter = document.querySelector('[data-playback-counter] > span:last-child');
        const clock: { time: number; elapsedMs: number }[] = [];
        let frame = 0;
        const raf = (now: number) => {
          if (stopped) return;
          if (rafIntervals.length < 10000) rafIntervals.push(now - previous);
          else overflow = true;
          const text = counter?.textContent?.split(' / ')[0];
          if (text && clock.length < 10000) {
            const time = text
              .split(':')
              .reduce((seconds, field) => seconds * 60 + Number(field), 0);
            clock.push({ time, elapsedMs: performance.now() - start });
          }
          previous = now;
          frame = requestAnimationFrame(raf);
        };
        frame = requestAnimationFrame(raf);
        const sources = [...document.querySelectorAll('video')].slice(0, 8).map((video) => {
          const frames: { now: number; mediaTime: number; presented: number }[] = [];
          let callback = 0;
          const onFrame: VideoFrameRequestCallback = (now, metadata) => {
            if (stopped) return;
            if (frames.length < 10000)
              frames.push({
                now,
                mediaTime: metadata.mediaTime,
                presented: metadata.presentedFrames,
              });
            else overflow = true;
            callback = video.requestVideoFrameCallback(onFrame);
          };
          callback = video.requestVideoFrameCallback(onFrame);
          return { video, frames, cancel: () => video.cancelVideoFrameCallback(callback) };
        });
        const finish = () => {
          stopped = true;
          stage.removeEventListener('sniptale-preview-frame', publication);
          cancelAnimationFrame(frame);
          clearTimeout(timeout);
          for (const source of sources) source.cancel();
          const canvas = front();
          return {
            expired,
            sourceFrames: sources.map(({ video, frames }) => ({
              width: video.videoWidth,
              height: video.videoHeight,
              frames,
            })),
            start,
            timeOrigin: performance.timeOrigin,
            stop: performance.now(),
            durationMs: performance.now() - start,
            overflow,
            samples,
            rafIntervals,
            clock,
            valid: stage.isConnected && !!canvas?.isConnected,
            visibility: document.visibilityState,
            sourceDimensions: [...document.querySelectorAll('video')].map((video) => ({
              width: video.videoWidth,
              height: video.videoHeight,
            })),
            backing: { width: canvas?.width ?? 0, height: canvas?.height ?? 0 },
          };
        };
        const timeout = setTimeout(() => {
          expired = true;
          finish();
        }, 120000);
        return { stop: finish };
      });
      try {
        await page.waitForTimeout(options.sampleMs);
        const metrics = await handle.evaluate((probe) => probe.stop());
        const onset = await startup.evaluate((probe) => probe.read());
        const ended = await readTime();
        const playingAtEnd = await control('videoEditor.timeline.pause').isVisible();
        if (playingAtEnd) await control('videoEditor.timeline.pause').click();
        const pixels = await visibleCapture?.finish({
          start: metrics.timeOrigin + metrics.start,
          end: metrics.timeOrigin + metrics.stop,
        });
        const fps = resolveVideoEditorPreviewFrameRate(options.projectFps, preferences.frameRate);
        // The plain source holds its final six seconds. Other recipes may author intentional pauses.
        const moving =
          options.recipe === 'zoom-borders-keys-clicks' ||
          ((options.recipe === 'plain' || options.recipe === 'overlap') && ended <= 34);
        const windows = pixels ? visibleEffectWindows(pixels, metrics.clock, options.windows) : [];
        const cadence =
          pixels &&
          moving &&
          options.sampleMs >= 30000 &&
          (fps === 30 || fps === 60) &&
          fps <= options.sourceProfile.fps
            ? visiblePlaybackCadence(pixels, windows, fps)
            : undefined;
        const visibleFrames = pixels && { ...pixels, windows, ...(cadence ? { cadence } : {}) };
        const errors = options.runtimeErrors();
        const runtimeFailure =
          (await page.locator('[data-ui="video.preview.effect-runtime-error"]').count()) > 0;
        const samples = metrics.samples;
        const first = samples[0],
          last = samples.at(-1);
        const rasterValid = [metrics.backing, ...samples].every(
          (surface) =>
            surface.width === expectedRaster.width && surface.height === expectedRaster.height
        );
        const summary = {
          editor: 'native',
          browserConnection,
          recipe: options.recipe,
          repeat: repeat + 1,
          startup: { ...onset, firstPlay: repeat === 0, sampleStart: metrics.start },
          environment,
          errors,
          runtimeFailure,
          requestedPreview: {
            rasterPreset: preferences.rasterPreset,
            frameRate: preferences.frameRate,
            fps,
            projectFps: options.projectFps,
            mode: preferences.mode,
          },
          sourceProfile: options.sourceProfile,
          composition: options.composition,
          fixture: options.fixtureManifest,
          protocol: {
            repetitions: options.repetitions,
            warmupMs: options.warmupMs,
            sampleMs: options.sampleMs,
            purpose: options.sampleMs < 30000 ? 'qualification' : 'measurement',
          },
          repeatIsolation: 'Seek to start in the same editor session',
          compositionFps: (1000 * samples.length) / metrics.durationMs,
          ...(visibleFrames ? { visibleFrames } : {}),
          activePublicationFps:
            first && last && last.now > first.now
              ? (1000 * (samples.length - 1)) / (last.now - first.now)
              : null,
          maximumPublicationGapMs: Math.max(
            (first?.now ?? metrics.stop) - metrics.start,
            ...samples.slice(1).map((sample, index) => sample.now - samples[index]!.now),
            metrics.stop - (last?.now ?? metrics.start)
          ),
          trailingPublicationGapMs: metrics.stop - (last?.now ?? metrics.start),
          compositionIntervalMs: performancePercentiles(
            samples.slice(1).map((sample, index) => sample.now - samples[index]!.now)
          ),
          rafIntervalMs: performancePercentiles(metrics.rafIntervals),
          valid:
            onset.toPublicationMs !== null &&
            onset.toPublicationMs >= 0 &&
            rasterValid &&
            (visibleFrames?.valid ?? true) &&
            !runtimeFailure &&
            metrics.valid &&
            !metrics.overflow &&
            !metrics.expired &&
            playingAtEnd &&
            ended > started &&
            metrics.visibility === 'visible' &&
            !errors.pageErrorOverflow &&
            errors.pageErrorNames.length === 0,
          durationMs: metrics.durationMs,
          backing: metrics.backing,
          interpretation:
            'Completed native canvas publication, not GPU scanout. RAF measures jank. ' +
            'No performance threshold is enforced.',
        };
        await writeFile(
          info.outputPath(`native-sample-${repeat + 1}.json`),
          JSON.stringify({ summary, metrics, started, ended }, null, 2)
        );
        await info.attach('preview-performance-sample', {
          contentType: 'application/json',
          body: Buffer.from(JSON.stringify(summary)),
        });
        expect(
          summary.valid,
          'Full editor measurement identity, transport or visibility is invalid'
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath(`native-sample-${repeat + 1}.png`),
          fullPage: false,
        });
      } finally {
        await handle.evaluate((probe) => probe.stop()).catch(() => undefined);
        await handle.dispose();
      }
    } finally {
      await startup.evaluate((probe) => probe.dispose()).catch(() => undefined);
      await startup.dispose();
      await visibleCapture?.dispose();
    }
  }
}

/** Real pointer input; DOM geometry acknowledgement and canvas publication are separate metrics. */
export async function measurePerformanceDrag(
  page: Page,
  info: TestInfo,
  options: {
    editor: 'gallery' | 'native';
    recipe: string;
    target: 'border' | 'lens' | 'annotation';
    sourceProfile: { width: number; height: number; fps: number; name: string };
    composition: { width: number; height: number };
    fixtureManifest: unknown;
    purpose: 'qualification' | 'measurement';
    runtimeErrors: () => {
      consoleErrorCount: number;
      pageErrorNames: string[];
      pageErrorOverflow: boolean;
    };
  }
) {
  const key =
    options.target === 'border'
      ? 'gallery.videoReview.focusBorder'
      : 'gallery.videoReview.focusLens';
  if (options.editor === 'gallery' && options.target === 'annotation') {
    await page.locator('[data-review-removal-key="annotation:performance-annotation-0"]').click();
  } else if (options.editor === 'native' && options.target === 'annotation') {
    const project = await readNativeVideoProject(page);
    const clip = project?.clips.find((entry) => entry.type === 'EFFECT');
    if (!clip) throw new Error('Missing annotation performance clip');
    await page
      .locator(`[data-project-timeline-clip="${clip.id}"]`)
      .click({ position: { x: 25, y: 15 } });
  } else if (options.editor === 'gallery') {
    const id = options.target === 'border' ? 'border-0' : 'mask-0';
    await page.locator(`[data-review-removal-key="focus:${id}"]`).click();
  } else {
    await page
      .locator('[data-timeline-effect-segment]')
      .getByRole('button', {
        name: translate(key, 'en'),
        exact: true,
      })
      .first()
      .click();
  }
  if (options.editor === 'gallery') {
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    await dialog
      .getByRole('button', { name: translate('gallery.videoReview.play', 'en'), exact: true })
      .click();
    await page.waitForTimeout(2000);
    await dialog
      .getByRole('button', { name: translate('gallery.videoReview.pause', 'en'), exact: true })
      .click();
    if (options.target !== 'annotation') {
      const id = options.target === 'border' ? 'border-0' : 'mask-0';
      await page.locator(`[data-review-removal-key="focus:${id}"]`).click();
    }
  } else {
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll('video')].some(
            (video) => video.readyState >= 2 && !video.seeking
          )
        )
      )
      .toBe(true);
    const toolbar = page.locator('[data-ui="video-editor.timeline.toolbar"]');
    await toolbar
      .getByRole('button', { name: translate('videoEditor.timeline.play', 'en'), exact: true })
      .click();
    await page.waitForTimeout(2000);
    await toolbar
      .getByRole('button', { name: translate('videoEditor.timeline.pause', 'en'), exact: true })
      .click();
    await page
      .locator('[data-ui="video-editor.timeline.toolbar"]')
      .getByRole('button', {
        name: translate('videoEditor.timeline.nextFrame', 'en'),
        exact: true,
      })
      .click();
  }
  if (options.editor === 'native')
    await page.locator('[data-ui="video.preview.stage.root"]').focus();
  const selector =
    options.target === 'annotation'
      ? options.editor === 'gallery'
        ? '[data-annotation-id="performance-annotation-0"]'
        : '[data-preview-selection-state="editable"]'
      : options.editor === 'gallery'
        ? '[data-ui="gallery.videoReview.stage"] [data-focus-frame]'
        : '[data-preview-stage-focus-area]';
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  const authoredGeometry = async () => {
    if (options.editor === 'gallery') {
      const content = await persistedReviewContent(page);
      if (!content) throw new Error('Missing authored Gallery performance content');
      return JSON.stringify(
        options.target === 'annotation'
          ? content.annotationEffects?.instances.map((entry) => entry.transform)
          : content.zoom.regions.map((entry) => entry.border?.area ?? entry.spotlight?.area)
      );
    }
    const project = await readNativeVideoProject(page);
    if (!project) throw new Error('Missing authored Native performance content');
    return JSON.stringify(
      options.target === 'annotation'
        ? project.clips.filter((entry) => entry.type === 'EFFECT').map((entry) => entry.transform)
        : project.motionRegions?.map((entry) => entry.border?.area ?? entry.spotlight?.area)
    );
  };
  const authoredBefore = await authoredGeometry();
  const before = await target.boundingBox();
  if (!before || before.width < 20 || before.height < 20)
    throw new Error('Drag performance target is too small');
  const previewSelector =
    options.editor === 'native'
      ? '[data-preview-stage-canvas]'
      : '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]';
  const previewSurface = page.locator(previewSelector);
  const readRaster = (width: number, height: number) =>
    previewSurface.evaluate(
      (canvas: HTMLCanvasElement, { width, height }) => {
        if (!canvas.width || !canvas.height) return [];
        const sample = document.createElement('canvas');
        sample.width = width;
        sample.height = height;
        const context = sample.getContext('2d', { willReadFrequently: true });
        if (!context) return [];
        context.drawImage(canvas, 0, 0, width, height);
        return [...context.getImageData(0, 0, width, height).data];
      },
      { width, height }
    );
  const visibleFixture = async () => {
    const width = 8;
    const pixels = await readRaster(width, 6);
    if (!pixels.length) return false;
    let colored = 0;
    for (let row = 1; row < 5; row++)
      for (let column = 1; column < 7; column++) {
        const pixel = (row * width + column) * 4;
        if (pixels[pixel]! + pixels[pixel + 1]! + pixels[pixel + 2]! > 80) colored++;
      }
    return colored >= 4;
  };
  await expect
    .poll(visibleFixture, {
      message: 'Decoded performance fixture must be visible on the canvas before drag timing',
    })
    .toBe(true);
  const environment = await captureQuickPreviewPerformanceEnvironment(page);
  const preparation = await page.evaluate((selector) => {
    const canvas = document.querySelector(selector);
    return {
      previewBacking:
        canvas instanceof HTMLCanvasElement ? { width: canvas.width, height: canvas.height } : null,
      decodedSources: [...document.querySelectorAll('video')].map((video) => ({
        width: video.videoWidth,
        height: video.videoHeight,
        paused: video.paused,
        seeking: video.seeking,
        mediaTime: video.currentTime,
      })),
    };
  }, previewSelector);
  if (options.editor === 'gallery') await installGalleryPublicationObserver(page);
  const probe = await page.evaluateHandle(
    ({ selector, editor }) => {
      const target = document.querySelector(selector);
      const canvas =
        editor === 'native' ? document.querySelector('[data-preview-stage-canvas]') : null;
      const host =
        editor === 'gallery'
          ? document.querySelector('[data-ui="gallery.videoReview.manualPreview"]')
          : null;
      if (!target) throw new Error('Missing drag measurement target');
      const stageSelector =
        editor === 'gallery'
          ? '[data-ui="gallery.videoReview.stage"]'
          : '[data-ui="video.preview.stage.root"]';
      const stage = document.querySelector(stageSelector);
      if (!stage) throw new Error('Missing drag measurement stage');
      let sequence = 0,
        geometryAck = 0,
        publicationAck = 0,
        inputAt = 0,
        releasedAt: number | null = null;
      const inputs: number[] = [],
        geometryLatency: number[] = [],
        publicationLatency: number[] = [],
        publications: number[] = [];
      const controller = new AbortController();
      const input = (event: PointerEvent) => {
        if (!event.isTrusted || !event.buttons) return;
        if (inputs.length >= 10000) return;
        inputAt = performance.now();
        sequence++;
        inputs.push(inputAt);
      };
      document.addEventListener('pointermove', input, { capture: true, signal: controller.signal });
      document.addEventListener(
        'pointerup',
        () => {
          releasedAt = performance.now();
        },
        { once: true, signal: controller.signal }
      );
      const geometry = new MutationObserver((records) => {
        const current = document.querySelector(selector);
        const relevant =
          current &&
          records.some(
            (record) =>
              record.target === current ||
              [...record.addedNodes].some((node) => node === current || node.contains(current))
          );
        if (relevant && sequence > geometryAck && geometryLatency.length < 10000) {
          geometryAck = sequence;
          geometryLatency.push(performance.now() - inputAt);
        }
      });
      geometry.observe(stage, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'points'],
      });
      const publish = () => {
        const now = performance.now();
        if (publications.length < 10000) publications.push(now);
        if (sequence > publicationAck && publicationLatency.length < 10000) {
          publicationAck = sequence;
          publicationLatency.push(now - inputAt);
        }
      };
      canvas?.addEventListener('sniptale-preview-frame', publish, { signal: controller.signal });
      const stopPublications = host
        ? window.sniptaleTestWatchGalleryPublications!(host, publish)
        : undefined;
      const started = performance.now();
      const stop = () => {
        const stopped = performance.now();
        controller.abort();
        geometry.disconnect();
        stopPublications?.();
        clearTimeout(timeout);
        return {
          inputs,
          geometryLatency,
          publicationLatency,
          publications,
          releasedAt,
          clockWindow: {
            start: performance.timeOrigin + started,
            end: performance.timeOrigin + stopped,
          },
          timeOrigin: performance.timeOrigin,
          durationMs: stopped - started,
          valid:
            stage.isConnected &&
            stage === document.querySelector(stageSelector) &&
            !!document.querySelector(selector)?.isConnected &&
            document.visibilityState === 'visible',
          publicationObservedAfterLatestInput: publicationAck === sequence,
          geometryUpdatesAfterInput: geometryLatency.length,
          publicationsAfterInput: publicationLatency.length,
          measurement:
            'Time from latest trusted input to next observed geometry mutation / canvas publication. ' +
            'Publication can contain earlier input. Physical display latency and causal frame attribution ' +
            'are not measured. Pointer delivery is paced by Playwright.',
        };
      };
      const timeout = setTimeout(stop, 30000);
      return { stop };
    },
    { selector, editor: options.editor }
  );
  const observeVisible = process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1';
  const movements = observeVisible ? 12 : 60;
  const pacingMs = observeVisible ? 140 : 16;
  let visibleCapture: Awaited<ReturnType<typeof captureVisiblePreview>> | undefined;
  try {
    const x = before.x + before.width * 0.5,
      y = before.y + before.height * 0.5;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const materialChanged: boolean[] = [];
    const readInk = () =>
      previewSurface.evaluate(async (canvas: HTMLCanvasElement) => {
        // Keep enough detail for a short move of a thin border and return only its fingerprint.
        const sample = new OffscreenCanvas(256, 144);
        const context = sample.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Drag preview pixels are unavailable.');
        context.drawImage(canvas, 0, 0, sample.width, sample.height);
        const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
        const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(pixels));
        return new Uint8Array(digest).join(',');
      });
    let previousInk: string | undefined;
    if (observeVisible) {
      visibleCapture = await captureVisiblePreview(page, previewSurface);
      await page.waitForTimeout(150);
      previousInk = await readInk();
    }
    for (let step = 1; step <= movements; step++) {
      await page.mouse.move(x + (70 * step) / movements, y + (35 * step) / movements);
      await page.waitForTimeout(pacingMs);
      if (observeVisible) {
        const ink = await readInk();
        materialChanged.push(ink !== previousInk);
        previousInk = ink;
      }
    }
    await page.mouse.up();
    await page.waitForTimeout(1000);
    const metrics = await probe.evaluate((handle) => handle.stop());
    const screen = await visibleCapture?.finish(metrics.clockWindow, undefined, {
      includeFrameDigests: true,
    });
    const visibleDrag =
      screen?.valid && screen.frameDigests && metrics.releasedAt !== null
        ? measureVisibleDragSteps(
            screen.frameDigests,
            metrics.inputs.map((time) => metrics.timeOrigin + time),
            metrics.timeOrigin + metrics.releasedAt,
            materialChanged
          )
        : undefined;
    const after = await target.boundingBox();
    const authoredCommitted = await expect
      .poll(authoredGeometry, { message: 'Drag must commit authored geometry' })
      .not.toBe(authoredBefore)
      .then(
        () => true,
        () => false
      );
    const decodedFixtureVisible = await expect
      .poll(visibleFixture, { message: 'Decoded fixture must remain visible after drag' })
      .toBe(true)
      .then(
        () => true,
        () => false
      );
    const errors = options.runtimeErrors();
    const acceptance = {
      stageValid: metrics.valid,
      errorFree: errors.pageErrorNames.length === 0 && !errors.pageErrorOverflow,
      trustedInputsReceived: metrics.inputs.length > 0,
      geometryMoved: !!after && Math.hypot(after.x - before.x, after.y - before.y) > 2,
      authoredCommitted,
      decodedFixtureVisible,
    };
    const summary = {
      editor: options.editor,
      recipe: options.recipe,
      target: options.target,
      sourceProfile: options.sourceProfile,
      composition: options.composition,
      fixture: options.fixtureManifest,
      protocol: {
        purpose: options.purpose,
        warmupMs: 2000,
        movements,
        pacingMs,
        settlementMs: 1000,
      },
      environment,
      preparation,
      errors,
      operation: 'drag',
      valid: validPerformanceDrag(acceptance),
      acceptance,
      receivedInputs: metrics.inputs.length,
      inputIntervalMs: performancePercentiles(
        metrics.inputs.slice(1).map((time, index) => time - metrics.inputs[index]!)
      ),
      geometryLatencyMs: performancePercentiles(metrics.geometryLatency),
      publicationLatencyMs: performancePercentiles(metrics.publicationLatency),
      ...(observeVisible ? { visibleDrag: visibleDrag ?? { status: 'inconclusive' } } : {}),
      before,
      after,
      publicationObservedAfterLatestInput: metrics.publicationObservedAfterLatestInput,
      geometryUpdatesAfterInput: metrics.geometryUpdatesAfterInput,
      publicationsAfterInput: metrics.publicationsAfterInput,
      measurement: metrics.measurement,
    };
    await writeFile(info.outputPath('drag.json'), JSON.stringify({ summary, metrics }, null, 2));
    await info.attach('preview-performance-sample', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify(summary)),
    });
    expect(summary.valid, `Drag acceptance: ${JSON.stringify(acceptance)}`).toBe(true);
    await page.screenshot({ path: info.outputPath('drag.png'), fullPage: false });
  } finally {
    await page.mouse.up().catch(() => undefined);
    await probe.evaluate((handle) => handle.stop()).catch(() => undefined);
    await probe.dispose();
    await visibleCapture?.dispose();
  }
}
