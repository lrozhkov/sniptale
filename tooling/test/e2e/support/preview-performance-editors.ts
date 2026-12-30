import {
  createPerformanceGraphics,
  watchGraphicPositions,
  type GraphicWorkload,
} from './preview-performance-graphics';
import { persistedReviewContent } from './voiceover-speech-fixture';
import { DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES } from '../../../../apps/extension/src/composition/persistence/video-editor-preview-preferences/model';
import { captureVisiblePreview, measureVisibleDragSteps } from './preview-visible-frames';
import { chromium, test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { translate } from './catalog-fixture';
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
export function performancePreferences(mode: PerformanceMode) {
  if (mode === 'native') return DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES;
  return {
    ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
    rasterPreset: mode === 'manual720p30' ? ('720p' as const) : ('1080p' as const),
    frameRate: mode === 'manual1080pCurrent' ? ('project' as const) : ('30' as const),
  };
}

/** Real pointer input; DOM geometry acknowledgement and canvas publication are separate metrics. */
export async function measurePerformanceDrag(
  page: Page,
  info: TestInfo,
  options: {
    recipe: string;
    target: 'border' | 'lens' | 'annotation' | GraphicWorkload;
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
  const observeVisible = process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1';
  const workload =
    options.target === 'annotation' || options.target === 'border' || options.target === 'lens'
      ? null
      : options.target;
  const copy = workload === 'copy';
  if (options.target === 'annotation') {
    await page.locator('[data-review-removal-key="annotation:performance-annotation-0"]').click();
  } else if (!workload) {
    const id = options.target === 'border' ? 'border-0' : 'mask-0';
    await page.locator(`[data-review-removal-key="focus:${id}"]`).click();
  }
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  await dialog
    .getByRole('button', { name: translate('gallery.videoReview.play', 'en'), exact: true })
    .click();
  await page.waitForTimeout(2000);
  await dialog
    .getByRole('button', { name: translate('gallery.videoReview.pause', 'en'), exact: true })
    .click();
  if (!workload && options.target !== 'annotation') {
    const id = options.target === 'border' ? 'border-0' : 'mask-0';
    await page.locator(`[data-review-removal-key="focus:${id}"]`).click();
  }
  const witness = workload && observeVisible ? await watchGraphicPositions(page, copy) : undefined;
  const created = workload ? await createPerformanceGraphics(page, workload) : null;
  const selector =
    created?.selector ??
    (options.target === 'annotation'
      ? '[data-annotation-id="performance-annotation-0"]'
      : '[data-ui="gallery.videoReview.stage"] [data-focus-frame]');
  const target = page.locator(selector).nth(created?.index ?? 0);
  await expect(target).toBeVisible();
  const authoredGeometry = async () => {
    const content = await persistedReviewContent(page);
    if (!content) throw new Error('Missing authored Gallery performance content');
    return JSON.stringify(
      workload
        ? [content.annotationEffects?.shapeClips, content.annotationEffects?.textClips]
        : options.target === 'annotation'
          ? content.annotationEffects?.instances.map((entry) => entry.transform)
          : content.zoom.regions.map((entry) => entry.border?.area ?? entry.spotlight?.area)
    );
  };
  if (created) {
    await expect
      .poll(async () => {
        const lane = (await persistedReviewContent(page))?.annotationEffects;
        return (lane?.shapeClips?.length ?? 0) + (lane?.textClips?.length ?? 0);
      })
      .toBe(workload === 'dense' ? 20 : workload === 'mixed' ? 5 : 1);
  }
  const authoredBefore = await authoredGeometry();
  const before = await target.boundingBox();
  if (!before || before.width < 20 || before.height < 20)
    throw new Error('Drag performance target is too small');
  const previewSelector =
    '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]';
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
  await installGalleryPublicationObserver(page);
  if (witness)
    await expect
      .poll(() => witness.evaluate((handle, selector) => handle.start(selector), selector))
      .toBe(true);
  const probe = await page.evaluateHandle(
    ({ selector, index, copy }) => {
      const target = document.querySelectorAll(selector)[index];
      const host = document.querySelector('[data-ui="gallery.videoReview.manualPreview"]');
      if (!target) throw new Error('Missing drag measurement target');
      const stageSelector = '[data-ui="gallery.videoReview.stage"]';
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
        const targets = document.querySelectorAll(selector);
        const current = targets[copy ? targets.length - 1 : index];
        const relevant =
          current &&
          records.some(
            (record) =>
              record.target === current ||
              record.target === current.parentNode ||
              current.contains(record.target) ||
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
        attributeFilter: [
          'style',
          'points',
          'transform',
          'x',
          'y',
          'cx',
          'cy',
          'width',
          'height',
          'd',
        ],
      });
      const publish = () => {
        const now = performance.now();
        if (publications.length < 10000) publications.push(now);
        if (sequence > publicationAck && publicationLatency.length < 10000) {
          publicationAck = sequence;
          publicationLatency.push(now - inputAt);
        }
      };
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
    { selector, index: created?.index ?? 0, copy }
  );
  const movements = observeVisible ? 12 : 60;
  const pacingMs = observeVisible ? 140 : 16;
  let visibleCapture: Awaited<ReturnType<typeof captureVisiblePreview>> | undefined;
  try {
    const x = before.x + before.width * 0.5,
      y = before.y + before.height * 0.5;
    await page.mouse.move(x, y);
    if (workload) await page.keyboard.down('Control');
    if (copy) await page.keyboard.down('Alt');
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
    if (copy) await page.keyboard.up('Alt');
    if (workload) await page.keyboard.up('Control');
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
    const positions = await witness?.evaluate((handle) => handle.stop());
    const matched = positions?.rows.flatMap(({ inputAt, frameAt, inkAt }) =>
      frameAt === undefined || inkAt === undefined
        ? []
        : [
            {
              age: Math.max(frameAt, inkAt) - inputAt,
              skew: inkAt - frameAt,
            },
          ]
    );
    const after = await (copy ? page.locator(selector).last() : target).boundingBox();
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
      ...(positions
        ? {
            positionsVerified: matched?.length === movements && positions.rows.length === movements,
          }
        : {}),
      stageValid: metrics.valid,
      errorFree: errors.pageErrorNames.length === 0 && !errors.pageErrorOverflow,
      trustedInputsReceived: metrics.inputs.length > 0,
      geometryMoved: !!after && Math.hypot(after.x - before.x, after.y - before.y) > 2,
      authoredCommitted,
      decodedFixtureVisible,
    };
    const summary = {
      editor: 'gallery',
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
      ...(positions && matched
        ? {
            matchedPositions: matched.length,
            positionLatencyMs: performancePercentiles(matched.map((item) => item.age)),
            pictureMinusGeometryMs: performancePercentiles(matched.map((item) => item.skew)),
            firstPositionMs: matched[0]?.age ?? null,
            finalPublicationAfterReleaseMs:
              positions.exactAt !== undefined && positions.releasedAt !== undefined
                ? positions.exactAt - positions.releasedAt
                : null,
          }
        : {}),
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
    await writeFile(
      info.outputPath('drag.json'),
      JSON.stringify({ summary, metrics, positions }, null, 2)
    );
    await info.attach('preview-performance-sample', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify(summary)),
    });
    expect(summary.valid, `Drag acceptance: ${JSON.stringify(acceptance)}`).toBe(true);
    await page.screenshot({ path: info.outputPath('drag.png'), fullPage: false });
  } finally {
    await page.mouse.up().catch(() => undefined);
    if (copy) await page.keyboard.up('Alt').catch(() => undefined);
    if (workload) await page.keyboard.up('Control').catch(() => undefined);
    await witness?.evaluate((handle) => handle.stop()).catch(() => undefined);
    await witness?.dispose();
    await probe.evaluate((handle) => handle.stop()).catch(() => undefined);
    await probe.dispose();
    await visibleCapture?.dispose();
  }
}
