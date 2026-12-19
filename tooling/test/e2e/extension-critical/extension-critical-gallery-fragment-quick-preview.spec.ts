import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Input,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { closeExtensionBrowser, launchExtensionBrowser } from '../support/extension-browser-launch';
import { startHostServer } from '../support/host-server';
import {
  clickReviewExport,
  recordingCount,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';

const modalSelector = 'dialog[data-ui="gallery.videoReview.quickPreview"]';
const parentSelector = '[data-ui="gallery.videoReview.dialog"]';
type LabelKey = Parameters<typeof translate>[0];
type Size = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };

/** Dimensions of the immutable `review-vp8-opus.webm` fixture. */
const FIXTURE_SIZE: Size = { width: 160, height: 90 };
/** Modal inset on each axis (12 CSS px per side). */
const MODAL_INSET = 24;
/** Layout tolerance: one CSS pixel for integer sizing of fractional contain results. */
const GEOMETRY_TOLERANCE = 1;
const SYNTHETIC_FPS = 4;
const SYNTHETIC_DURATION = 12;

async function openReview(page: Page, origin: string, locale: 'ru' | 'en', synthetic?: Size) {
  const theme = locale === 'ru' ? 'dark' : 'light';
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
  });
  await page.goto(origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  const size = synthetic ?? FIXTURE_SIZE;
  const source = synthetic
    ? { bytes: await createSyntheticReviewVideo(page, synthetic), mimeType: 'video/webm' as const }
    : undefined;
  await seedReviewVideo(
    page,
    'review-vp8-opus.webm',
    { ...size, duration: SYNTHETIC_DURATION },
    false,
    false,
    source
  );
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  return page.locator(parentSelector);
}

/**
 * Encodes a synthetic VP8/Opus recording of any size with the browser's WebCodecs encoders,
 * then muxes it in Node. Keyframes every second keep keyframe-snapped fragments deterministic.
 */
async function createSyntheticReviewVideo(page: Page, size: Size): Promise<Uint8Array> {
  const encoded = await page.evaluate(
    async ({ width, height, fps, duration }) => {
      const toBase64 = (bytes: Uint8Array) => {
        let text = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000)
          text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        return btoa(text);
      };
      const bytesOf = (data: AllowSharedBufferSource) =>
        ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data);
      type Packet = { data: string; type: 'key' | 'delta'; timestamp: number; duration: number };
      const video: Packet[] = [];
      const audio: Packet[] = [];
      let videoCodec = 'vp8';
      let audioConfig = { codec: 'opus', sampleRate: 48_000, numberOfChannels: 1 } as {
        codec: string;
        sampleRate: number;
        numberOfChannels: number;
        description?: string;
      };
      let failure: unknown = null;
      const capture = (target: Packet[], chunk: EncodedVideoChunk | EncodedAudioChunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        target.push({
          data: toBase64(data),
          type: chunk.type,
          timestamp: chunk.timestamp / 1e6,
          duration: (chunk.duration ?? 0) / 1e6,
        });
      };
      const videoEncoder = new VideoEncoder({
        output: (chunk, metadata) => {
          if (metadata?.decoderConfig) videoCodec = metadata.decoderConfig.codec;
          capture(video, chunk);
        },
        error: (error) => {
          failure = error;
        },
      });
      videoEncoder.configure({ codec: 'vp8', width, height, bitrate: 400_000, framerate: fps });
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d')!;
      const frameDuration = Math.round(1e6 / fps);
      for (let index = 0; index < fps * duration; index++) {
        context.fillStyle = `hsl(${(index * 29) % 360} 55% 40%)`;
        context.fillRect(0, 0, width, height);
        context.fillStyle = '#ffffff';
        context.fillRect(Math.round((index * width) / (fps * duration)), 0, 8, height);
        const frame = new VideoFrame(canvas, {
          timestamp: index * frameDuration,
          duration: frameDuration,
        });
        videoEncoder.encode(frame, { keyFrame: index % fps === 0 });
        frame.close();
      }
      await videoEncoder.flush();
      videoEncoder.close();

      const audioEncoder = new AudioEncoder({
        output: (chunk, metadata) => {
          const config = metadata?.decoderConfig;
          if (config)
            audioConfig = {
              codec: config.codec,
              sampleRate: config.sampleRate,
              numberOfChannels: config.numberOfChannels,
              ...(config.description ? { description: toBase64(bytesOf(config.description)) } : {}),
            };
          capture(audio, chunk);
        },
        error: (error) => {
          failure = error;
        },
      });
      audioEncoder.configure({ codec: 'opus', sampleRate: 48_000, numberOfChannels: 1 });
      for (let second = 0; second < duration; second++) {
        const samples = new Float32Array(48_000);
        for (let index = 0; index < samples.length; index++)
          samples[index] = 0.05 * Math.sin((2 * Math.PI * 440 * index) / 48_000);
        const data = new AudioData({
          format: 'f32-planar',
          sampleRate: 48_000,
          numberOfFrames: samples.length,
          numberOfChannels: 1,
          timestamp: second * 1e6,
          data: samples,
        });
        audioEncoder.encode(data);
        data.close();
      }
      await audioEncoder.flush();
      audioEncoder.close();
      if (failure) throw failure;
      return { video, audio, videoCodec, audioConfig };
    },
    { ...size, fps: SYNTHETIC_FPS, duration: SYNTHETIC_DURATION }
  );
  const target = new BufferTarget();
  const output = new Output({ target, format: new WebMOutputFormat() });
  const videoSource = new EncodedVideoPacketSource('vp8');
  const audioSource = new EncodedAudioPacketSource('opus');
  output.addVideoTrack(videoSource, { frameRate: SYNTHETIC_FPS });
  output.addAudioTrack(audioSource);
  await output.start();
  const videoConfig = {
    codec: encoded.videoCodec,
    codedWidth: size.width,
    codedHeight: size.height,
  };
  for (const packet of encoded.video)
    await videoSource.add(
      new EncodedPacket(
        Buffer.from(packet.data, 'base64'),
        packet.type,
        packet.timestamp,
        packet.duration || 1 / SYNTHETIC_FPS
      ),
      { decoderConfig: videoConfig }
    );
  const { description, ...audioFields } = encoded.audioConfig;
  const audioConfig = {
    ...audioFields,
    ...(description ? { description: Buffer.from(description, 'base64') } : {}),
  };
  for (const packet of encoded.audio)
    await audioSource.add(
      new EncodedPacket(
        Buffer.from(packet.data, 'base64'),
        packet.type,
        Math.max(0, packet.timestamp),
        packet.duration
      ),
      { decoderConfig: audioConfig }
    );
  videoSource.close();
  audioSource.close();
  await output.finalize();
  return new Uint8Array(target.buffer!);
}

async function selectFragment(page: Page, review: Locator, start: number, end: number) {
  const timePlane = review.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = timePlane.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  const duration = Number(await timePlane.getAttribute('aria-valuemax'));
  const x = (time: number) => box.x + (box.width * time) / duration;
  await page.mouse.move(x(start), box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x(end), box.y + 12, { steps: 8 });
  await page.mouse.up();
}

async function decodeArtifact(data: Uint8Array<ArrayBuffer>) {
  const input = new Input({ source: new BlobSource(new Blob([data])), formats: ALL_FORMATS });
  try {
    expect(await input.getDurationFromMetadata()).toBeCloseTo(2, 1);
    expect(await input.getPrimaryVideoTrack()).not.toBeNull();
    expect(await input.getPrimaryAudioTrack()).not.toBeNull();
  } finally {
    input.dispose();
  }
}

async function checkPreviewWidth(page: Page, preview: Locator) {
  const box = (await preview.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
  expect(box.y + box.height).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) + 1);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width);
}

/** Reads the rendered modal once; every box is in CSS pixels of the page viewport. */
async function readPreviewGeometry(preview: Locator) {
  return preview.evaluate((dialog) => {
    const box = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const video = dialog.querySelector<HTMLVideoElement>(
      '[data-ui="gallery.videoReview.quickPreviewVideo"]'
    );
    const body = dialog.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.quickPreviewBody"]'
    );
    const modal = body?.parentElement;
    if (!video || !body || !modal) return null;
    const style = getComputedStyle(body);
    return {
      intrinsic: { width: video.videoWidth, height: video.videoHeight },
      video: box(video)!,
      modal: box(modal)!,
      header: box(modal.firstElementChild),
      footer: box(modal.lastElementChild),
      close: box(modal.querySelector('.sniptale-modal-close')),
      controls: box(dialog.querySelector('[data-ui="gallery.preview.player.controls"]')),
      fullscreen: box(
        dialog.querySelector(
          '[data-ui="gallery.preview.player.controls-row"] > div:last-child > div:last-child button'
        )
      ),
      download: box(dialog.querySelector('[data-ui="gallery.videoReview.quickPreviewDownload"]')),
      bodyContentWidth:
        body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      bodyScroll: {
        x: body.scrollWidth - body.clientWidth,
        y: body.scrollHeight - body.clientHeight,
      },
      documentScrollWidth: document.documentElement.scrollWidth,
    };
  });
}

type PreviewGeometry = NonNullable<Awaited<ReturnType<typeof readPreviewGeometry>>>;

/**
 * Independent contain oracle: chrome is derived from the rendered DOM, then the expected
 * video size is `floor(source * min(1, availableW / W, availableH / H))` within 1 CSS px.
 */
function previewGeometryProblems(m: PreviewGeometry, viewport: Size, source: Size): string[] {
  const problems: string[] = [];
  const near = (actual: number, expected: number) =>
    Math.abs(actual - expected) <= GEOMETRY_TOLERANCE;
  if (m.intrinsic.width !== source.width || m.intrinsic.height !== source.height)
    problems.push(`decoded ${m.intrinsic.width}x${m.intrinsic.height}`);
  const chromeX = m.modal.width - m.bodyContentWidth;
  const chromeY = m.modal.height - m.video.height;
  const scale = Math.min(
    1,
    (viewport.width - MODAL_INSET - chromeX) / source.width,
    (viewport.height - MODAL_INSET - chromeY) / source.height
  );
  const expected = {
    width: Math.floor(source.width * scale + 1e-6),
    height: Math.floor(source.height * scale + 1e-6),
  };
  if (!near(m.video.width, expected.width) || !near(m.video.height, expected.height))
    problems.push(
      `video ${m.video.width}x${m.video.height}, contain ${expected.width}x${expected.height}`
    );
  if (
    m.video.width > source.width + GEOMETRY_TOLERANCE ||
    m.video.height > source.height + GEOMETRY_TOLERANCE
  )
    problems.push('video upscaled above 100%');
  if (Math.abs((m.video.width * source.height) / source.width - m.video.height) > 1)
    problems.push('aspect ratio changed');
  if (!near(m.video.x + m.video.width / 2, m.modal.x + m.modal.width / 2))
    problems.push('video not centered');
  if (m.bodyScroll.x > GEOMETRY_TOLERANCE || m.bodyScroll.y > GEOMETRY_TOLERANCE)
    problems.push(`body scrolls ${m.bodyScroll.x}x${m.bodyScroll.y}`);
  if (m.documentScrollWidth > viewport.width) problems.push('page scrolls horizontally');
  const inset = MODAL_INSET / 2 - GEOMETRY_TOLERANCE;
  if (
    m.modal.x < inset ||
    m.modal.y < inset ||
    m.modal.x + m.modal.width > viewport.width - inset ||
    m.modal.y + m.modal.height > viewport.height - inset
  )
    problems.push('modal outside inset viewport');
  const controls = {
    header: m.header,
    close: m.close,
    controls: m.controls,
    footer: m.footer,
    fullscreen: m.fullscreen,
    download: m.download,
  };
  for (const [name, box] of Object.entries(controls)) {
    if (
      !box ||
      box.width <= 0 ||
      box.x < m.modal.x - 0.5 ||
      box.y < m.modal.y - 0.5 ||
      box.x + box.width > m.modal.x + m.modal.width + 0.5 ||
      box.y + box.height > m.modal.y + m.modal.height + 0.5
    )
      problems.push(`${name} not visible inside modal`);
  }
  return problems;
}

async function expectPreviewGeometry(page: Page, preview: Locator, source: Size) {
  const viewport = page.viewportSize()!;
  await expect
    .poll(
      async () => {
        const geometry = await readPreviewGeometry(preview);
        return geometry ? previewGeometryProblems(geometry, viewport, source) : ['not ready'];
      },
      { message: `Quick Preview geometry at ${viewport.width}x${viewport.height}` }
    )
    .toEqual([]);
  return (await readPreviewGeometry(preview))!;
}

function expectSameBox(actual: Box, expected: Box) {
  for (const key of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(actual[key] - expected[key])).toBeLessThanOrEqual(GEOMETRY_TOLERANCE);
}

/** Loading and recovery states stay compact and keep their action inside the viewport. */
async function expectCompactPreview(page: Page, preview: Locator, action: Locator) {
  const viewport = page.viewportSize()!;
  const modal = preview.locator('[data-ui="gallery.videoReview.quickPreviewBody"]').locator('..');
  const box = (await modal.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(Math.min(480, viewport.width - MODAL_INSET) + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - MODAL_INSET / 2 + 1);
  await expect(action).toBeInViewport({ ratio: 1 });
}

for (const variant of PRIMARY_BROWSER_VIEWPORTS) {
  test(`plays the produced fragment and only downloads on explicit action at ${variant.name}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(variant.size);
    const locale = variant.size.width === 1920 ? 'ru' : 'en';
    const label = (key: LabelKey) => translate(key, locale);
    const host = await startHostServer();
    try {
      const review = await openReview(page, host.origin, locale);
      const toolbar = review.locator('[data-ui="gallery.videoReview.toolbar"]');
      const trigger = toolbar.getByRole('button', {
        name: label('gallery.videoReview.quickPreviewSelection'),
        exact: true,
      });
      await expect(trigger).toBeDisabled();
      await expect(
        toolbar.getByRole('button', {
          name: label('gallery.videoReview.downloadSelection'),
          exact: true,
        })
      ).toHaveCount(0);
      await selectFragment(page, review, 2, 5);
      await expect(trigger).toBeEnabled();

      const downloads: string[] = [];
      page.on('download', (download) => downloads.push(download.suggestedFilename()));
      await trigger.click();
      const preview = page.locator(modalSelector);
      await expect(preview).toBeVisible();
      const video = preview.locator('video');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).readyState))
        .toBeGreaterThanOrEqual(2);
      const outputUrl = await video.getAttribute('src');
      expect(outputUrl).toMatch(/^blob:/);
      expect(downloads).toEqual([]);
      expect(await recordingCount(page)).toBe(1);
      await expect
        .poll(() =>
          page.evaluate(() =>
            navigator.locks.request(
              'sniptale:persistence:privacy-erasure:transition',
              { mode: 'exclusive', ifAvailable: true },
              (lock) => !!lock
            )
          )
        )
        .toBe(true);

      await preview.focus();
      await page.keyboard.press('Space');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime))
        .toBeGreaterThan(0.1);
      await page.keyboard.press('Space');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).paused))
        .toBe(true);
      expect(
        await review
          .locator('video')
          .first()
          .evaluate((node) => (node as HTMLVideoElement).paused)
      ).toBe(true);
      await checkPreviewWidth(page, preview);
      // The 160x90 output renders at exactly 100%, never stretched to the modal width.
      const windowed = await expectPreviewGeometry(page, preview, FIXTURE_SIZE);
      expect(windowed.video.width).toBeCloseTo(FIXTURE_SIZE.width, 0);
      expect(windowed.video.height).toBeCloseTo(FIXTURE_SIZE.height, 0);
      await expect(
        preview
          .locator('[data-ui="gallery.videoReview.quickPreviewFooter"]')
          .getByRole('button', { name: label('common.actions.close'), exact: true })
      ).toHaveCount(0);
      await expect(
        preview.locator('[data-ui="gallery.videoReview.quickPreviewFooter"] button')
      ).toHaveCount(1);
      await expect(preview.locator('[data-ui="gallery.preview.player"]')).toBeVisible();
      await page.screenshot({ path: info.outputPath('quick-preview-ready.png'), fullPage: false });

      const expand = preview.getByRole('button', {
        name: label('gallery.preview.player.fullscreen'),
        exact: true,
      });
      await expand.click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
      await expect(video).toHaveAttribute('src', outputUrl!);
      // Fullscreen drops the windowed pixel size; the stage contains the footage.
      await expect(video).toHaveCSS('object-fit', 'contain');
      expect(await video.evaluate((node) => (node as HTMLVideoElement).style.width)).toBe('');
      await page.screenshot({
        path: info.outputPath('quick-preview-fullscreen.png'),
        fullPage: false,
      });
      await page.keyboard.press('Escape');
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
      await expect(preview).toBeVisible();
      await expect(video).toHaveAttribute('src', outputUrl!);
      await expect(expand).toBeFocused();
      const restored = await expectPreviewGeometry(page, preview, FIXTURE_SIZE);
      expectSameBox(restored.video, windowed.video);
      expectSameBox(restored.modal, windowed.modal);

      const renderedHash = await video.evaluate(async (node) => {
        const response = await fetch((node as HTMLVideoElement).currentSrc);
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        return Array.from(new Uint8Array(digest), (value) =>
          value.toString(16).padStart(2, '0')
        ).join('');
      });
      const downloadButton = preview.getByRole('button', {
        name: label('gallery.videoReview.quickPreviewDownload'),
        exact: true,
      });
      const downloading = page.waitForEvent('download');
      await downloadButton.click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(/_fragment-2\.000-4\.000\.webm$/);
      await page.keyboard.press('Escape');
      await expect(preview).toBeVisible();
      await preview.locator('.sniptale-modal-close').click();
      await expect(preview).toHaveCount(0);
      await expect(review).toBeVisible();
      await expect(trigger).toBeFocused();
      const bytes = Uint8Array.from(await readFile(await download.path()));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(renderedHash);
      await decodeArtifact(bytes);
      expect(downloads).toHaveLength(1);

      const direct = page.waitForEvent('download');
      await clickReviewExport(
        (key) => review.getByRole('button', { name: label(key), exact: true }),
        'gallery.videoReview.exportSelection'
      );
      expect((await direct).suggestedFilename()).toMatch(/_fragment-2\.000-4\.000\.webm$/);
      await expect(preview).toHaveCount(0);
      expect(downloads).toHaveLength(2);
      expect(await recordingCount(page)).toBe(1);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function installPreviewStreamGate(page: Page) {
  await page.evaluate(() => {
    const openStream = File.prototype.stream;
    File.prototype.stream = function () {
      const fileStream = openStream.call(this);
      if (!this.name.includes('_fragment-') || !document.body.hasAttribute('data-preview-arm')) {
        return fileStream;
      }
      document.body.removeAttribute('data-preview-arm');
      let waiting = true;
      return fileStream.pipeThrough(
        new TransformStream({
          async transform(chunk, controller) {
            if (waiting) {
              waiting = false;
              document.body.setAttribute('data-preview-held', 'true');
              await new Promise<void>((resolve, reject) => {
                window.addEventListener(
                  'release-quick-preview',
                  () => {
                    document.body.removeAttribute('data-preview-held');
                    if (document.body.hasAttribute('data-preview-render-failure')) {
                      document.body.removeAttribute('data-preview-render-failure');
                      reject(new Error('Fixture refused preview stream'));
                    } else resolve();
                  },
                  { once: true }
                );
              });
            }
            controller.enqueue(chunk);
          },
        })
      );
    };
    document.body.setAttribute('data-preview-arm', 'true');
  });
}

test('cancels pending preview and recovers without a download at short and narrow sizes', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1024, height: 560 });
  const host = await startHostServer();
  const label = (key: LabelKey) => translate(key, 'en');
  try {
    const review = await openReview(page, host.origin, 'en');
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const workspace = review.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
    await expect(workspace).toHaveCSS('overflow-x', 'auto');
    await selectFragment(page, review, 2, 5);
    await installPreviewStreamGate(page);
    const trigger = review.getByRole('button', {
      name: label('gallery.videoReview.quickPreviewSelection'),
      exact: true,
    });
    await trigger.scrollIntoViewIfNeeded();
    await expect(trigger).toBeInViewport();
    await trigger.click();
    const preview = page.locator(modalSelector);
    await expect(preview.getByRole('progressbar')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await page.screenshot({ path: info.outputPath('quick-preview-pending.png'), fullPage: false });
    const cancel = preview.getByRole('button', {
      name: label('gallery.videoReview.quickPreviewCancel'),
    });
    await expect(cancel).toBeInViewport();
    await expectCompactPreview(page, preview, cancel);
    const pendingBox = (await preview
      .locator('[data-ui="gallery.videoReview.quickPreviewBody"]')
      .locator('..')
      .boundingBox())!;
    await cancel.click();
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    const retry = preview.getByRole('button', { name: label('gallery.videoReview.retry') });
    await expect(retry).toBeEnabled();
    await expect(preview.locator('video')).toHaveCount(0);
    await expectCompactPreview(page, preview, retry);
    const cancelledBox = (await preview
      .locator('[data-ui="gallery.videoReview.quickPreviewBody"]')
      .locator('..')
      .boundingBox())!;
    // Cancel -> Retry swaps one action in place; the compact modal width does not jump.
    expect(Math.abs(cancelledBox.width - pendingBox.width)).toBeLessThanOrEqual(GEOMETRY_TOLERANCE);
    await retry.click();
    await expect
      .poll(() =>
        preview.locator('video').evaluate((node) => (node as HTMLVideoElement).readyState)
      )
      .toBeGreaterThanOrEqual(2);
    // 983-1201 are below the 1254px editor workspace minimum; the modal must still fit.
    const viewports: Size[] = [
      ...[983, 984, 985, 1199, 1200, 1201, 1279, 1280, 1281].map((width) => ({
        width,
        height: 560,
      })),
      { width: 1280, height: 720 },
    ];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await checkPreviewWidth(page, preview);
      await expectPreviewGeometry(page, preview, FIXTURE_SIZE);
      await expect(
        preview.getByRole('button', {
          name: label('gallery.videoReview.quickPreviewDownload'),
        })
      ).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 1024, height: 560 });
    await page.screenshot({
      path: info.outputPath('quick-preview-narrow-ready.png'),
      fullPage: false,
    });
    await preview.locator('.sniptale-modal-close').click();
    await expect(preview).toHaveCount(0);
    await expect(review).toBeVisible();
    await page.evaluate(() => {
      document.body.setAttribute('data-preview-arm', 'true');
      document.body.setAttribute('data-preview-render-failure', 'true');
    });
    await trigger.click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    await expect(preview.getByRole('alert')).toBeVisible();
    await expect(preview.locator('video')).toHaveCount(0);
    await expect(retry).toBeEnabled();
    await expectCompactPreview(page, preview, retry);
    await page.screenshot({ path: info.outputPath('quick-preview-failed.png'), fullPage: false });
    await preview.locator('.sniptale-modal-close').click();
    await expect(preview).toHaveCount(0);

    await page.evaluate(() => document.body.setAttribute('data-preview-arm', 'true'));
    await trigger.click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await preview.locator('.sniptale-modal-close').click();
    await expect(preview).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    await expect(trigger).toBeEnabled();
    await expect(trigger).toBeFocused();

    expect(downloads).toEqual([]);
    expect(await recordingCount(page)).toBe(1);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

const SYNTHETIC_OUTPUTS = [
  { name: 'landscape-720p', size: { width: 1280, height: 720 } },
  { name: 'landscape-1080p', size: { width: 1920, height: 1080 } },
  { name: 'portrait', size: { width: 720, height: 1280 } },
  { name: 'square', size: { width: 1080, height: 1080 } },
] as const;

const GEOMETRY_VIEWPORTS: readonly Size[] = [
  { width: 1920, height: 900 },
  { width: 1280, height: 720 },
  { width: 1280, height: 560 },
  { width: 1200, height: 560 },
];

for (const output of SYNTHETIC_OUTPUTS) {
  test(`contains a ${output.name} ${output.size.width}x${output.size.height} preview at 100% or less`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1920, height: 900 });
    const host = await startHostServer();
    const label = (key: LabelKey) => translate(key, 'en');
    try {
      const review = await openReview(page, host.origin, 'en', output.size);
      await selectFragment(page, review, 2, 5);
      const trigger = review
        .locator('[data-ui="gallery.videoReview.toolbar"]')
        .getByRole('button', {
          name: label('gallery.videoReview.quickPreviewSelection'),
          exact: true,
        });
      await trigger.click();
      const preview = page.locator(modalSelector);
      await expect
        .poll(() =>
          preview.locator('video').evaluate((node) => (node as HTMLVideoElement).readyState)
        )
        .toBeGreaterThanOrEqual(2);
      for (const viewport of GEOMETRY_VIEWPORTS) {
        await page.setViewportSize(viewport);
        const geometry = await expectPreviewGeometry(page, preview, output.size);
        const fits1to1 =
          output.size.width + (geometry.modal.width - geometry.bodyContentWidth) <=
            viewport.width - MODAL_INSET &&
          output.size.height + (geometry.modal.height - geometry.video.height) <=
            viewport.height - MODAL_INSET;
        if (fits1to1) {
          expect(geometry.video.width).toBeCloseTo(output.size.width, 0);
          expect(geometry.video.height).toBeCloseTo(output.size.height, 0);
        }
        await page.screenshot({
          path: info.outputPath(
            `quick-preview-${output.name}-${viewport.width}x${viewport.height}.png`
          ),
          fullPage: false,
        });
      }
      await preview.locator('.sniptale-modal-close').click();
      await expect(preview).toHaveCount(0);
      await expect(trigger).toBeFocused();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function openInstalledReview(page: Page, origin: string) {
  await page.goto(origin + '/gallery/index.html');
  await page.evaluate(() => chrome.storage.local.set({ 'sniptale-locale-preference': 'en' }));
  await page.reload();
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  return page.locator(parentSelector);
}

async function openPrivacyDeletion(context: BrowserContext, origin: string) {
  const settings = await context.newPage();
  await settings.goto(origin + '/settings/index.html');
  await selectPrivacyDeletion(settings);
  return settings;
}

async function selectPrivacyDeletion(settings: Page) {
  await settings.getByRole('button', { name: 'Access and data', exact: true }).click();
  await settings
    .locator('[data-ui="settings.subpage-tabs"]')
    .getByRole('tab', { name: 'Privacy', exact: true })
    .click();
  await settings.getByRole('button', { name: 'Delete Data', exact: true }).click();
}

test('verified local-data deletion revokes a ready preview in another extension tab', async ({}, info) => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    const trigger = review.getByRole('button', { name: 'Quick preview', exact: true });
    await trigger.click();

    const preview = page.locator(modalSelector);
    const video = preview.locator('video');
    await expect
      .poll(() => video.evaluate((node) => (node as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2);
    const previewUrl = (await video.getAttribute('src'))!;
    const downloads: string[] = [];
    page.on('download', (file) => downloads.push(file.suggestedFilename()));
    await page.screenshot({
      path: info.outputPath('before-local-data-erasure.png'),
      fullPage: false,
    });

    // Both pages use the actual installed extension in a disposable Chromium profile.
    const settings = await openPrivacyDeletion(context, origin);
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();

    // Inspect the original page before focusing it, so a library refresh cannot mask stale bytes.
    const retained = await page.evaluate(async (url) => {
      try {
        return (await fetch(url)).ok;
      } catch {
        return false;
      }
    }, previewUrl);
    expect(retained).toBe(false);
    await expect(preview).toHaveCount(0);
    if ((await trigger.isVisible()) && (await trigger.isEnabled())) {
      await trigger.click();
      await expect(preview).toHaveCount(0);
    }
    expect(downloads).toEqual([]);
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});

async function holdSharedGate(page: Page, name: string) {
  await page.evaluate(
    (name) =>
      new Promise<void>((held) => {
        const permitReleased = new Promise<void>((release) => {
          Reflect.set(window, 'releaseTestPersistence', release);
        });
        void navigator.locks.request(name, { mode: 'shared' }, async () => {
          held();
          await permitReleased;
        });
      }),
    name
  );
  return () =>
    page.evaluate(() => {
      const release = Reflect.get(window, 'releaseTestPersistence') as () => void;
      release();
    });
}

async function expectErasedMediaInventory(settings: Page, transition: string) {
  await expect
    .poll(() =>
      settings.evaluate(async (name) => {
        const locks = await navigator.locks.query();
        return [...locks.held, ...locks.pending].filter(
          (lock) => lock.name === name || lock.name === 'sniptale:library-maintenance'
        ).length;
      }, transition)
    )
    .toBe(0);
  const hasAssetRoot = await settings.evaluate(async () => {
    try {
      await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets');
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return false;
      throw error;
    }
  });
  expect(hasAssetRoot).toBe(false);
  expect(
    await settings.evaluate(async () =>
      (await indexedDB.databases()).some((database) => database.name === 'sniptale-db')
    )
  ).toBe(false);
}

test('a preview queued behind verified erasure cannot recreate the asset root', async () => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    const settings = await openPrivacyDeletion(context, origin);
    const transition = 'sniptale:persistence:privacy-erasure:transition';

    // Release only once both product operations are queued.
    const releaseSharedGate = await holdSharedGate(settings, transition);
    const pending = () =>
      settings.evaluate(
        async (name) =>
          (await navigator.locks.query()).pending
            .filter((lock) => lock.name === name)
            .map((lock) => lock.mode),
        transition
      );
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect.poll(pending).toEqual(['exclusive']);
    await review.getByRole('button', { name: 'Quick preview', exact: true }).click();
    await expect(page.locator(modalSelector).getByRole('progressbar')).toBeVisible();
    await expect.poll(pending).toEqual(['exclusive', 'shared']);
    await releaseSharedGate();

    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();
    await expect(page.locator(modalSelector)).toHaveCount(0);
    await expectErasedMediaInventory(settings, transition);
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});

test('preview finishing in a visible window does not start maintenance during erasure', async () => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    await installPreviewStreamGate(page);
    await review.getByRole('button', { name: 'Quick preview', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');

    const settingsUrl = origin + '/settings/index.html';
    const opening = context.waitForEvent('page', { predicate: (candidate) => candidate !== page });
    await page.evaluate(async (url) => {
      await chrome.windows.create({ url, type: 'popup', focused: false });
    }, settingsUrl);
    const settings = await opening;
    await settings.waitForURL(settingsUrl);
    await selectPrivacyDeletion(settings);

    const transition = 'sniptale:persistence:privacy-erasure:transition';
    const mutation = 'sniptale:persistence:privacy-erasure';
    const releaseMutation = await holdSharedGate(settings, mutation);
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect
      .poll(() =>
        settings.evaluate(async (name) => {
          const locks = await navigator.locks.query();
          return (
            locks.held.some((entry) => entry.name === name && entry.mode === 'shared') &&
            locks.pending.some((entry) => entry.name === name && entry.mode === 'exclusive')
          );
        }, transition)
      )
      .toBe(true);

    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
    await page.evaluate(() => {
      window.addEventListener('sniptale:asset-resource-released', () => {
        document.body.setAttribute('data-preview-advisory-visibility', document.visibilityState);
      });
      window.dispatchEvent(new Event('release-quick-preview'));
    });
    await expect
      .poll(() =>
        settings.evaluate(
          async ([transitionName, mutationName]) => {
            const locks = await navigator.locks.query();
            return (
              locks.held.some(
                (entry) => entry.name === transitionName && entry.mode === 'exclusive'
              ) &&
              locks.pending.some(
                (entry) => entry.name === mutationName && entry.mode === 'exclusive'
              )
            );
          },
          [transition, mutation]
        )
      )
      .toBe(true);

    const preview = page.locator(modalSelector);
    await expect(preview.locator('video')).toBeVisible();
    const advisory = await page.locator('body').getAttribute('data-preview-advisory-visibility');
    await releaseMutation();
    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expectErasedMediaInventory(settings, transition);
    expect(advisory).toBeNull();
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});
