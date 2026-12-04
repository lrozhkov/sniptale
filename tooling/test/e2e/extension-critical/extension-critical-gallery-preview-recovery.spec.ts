import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { inspectVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { createQuickEditSpotlight } from '../../../../apps/extension/src/features/video/project/scene/focus-appearance';
import { createQuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/zoom';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';
import { configureGpuPreviewProofBrowser } from '../support/gpu-preview-proof';
import { startHostServer } from '../support/host-server';
import { replaceNativeReviewWorkspace } from '../support/native-review-workspace';
import { witnessPreviewGraphics } from '../support/preview-visible-frames';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';

configureGpuPreviewProofBrowser();

const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { read(bytes: Buffer): { width: number; height: number; data: Buffer } } };
};
const execute = promisify(execFile);

async function openMaskedPreview(page: Page, origin: string, duration = 40) {
  const { stdout } = await execute(
    '/usr/bin/ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=0x218edd:s=640x360:r=30:d=${duration}`,
      '-vf',
      "drawbox=x=240:y=120:w=25:h=18:color=white:t=fill:enable='lt(mod(t,1),0.15)'",
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libvpx-vp9',
      '-f',
      'webm',
      'pipe:1',
    ],
    { encoding: 'buffer', timeout: 15_000 }
  );
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: {
      'sniptale-locale-preference': 'en',
      sniptale_quick_preview_preferences: {
        renderer: 'gpu',
        rasterPreset: '720p',
        frameRate: '30',
        pausedQuality: 'same',
      },
    },
  });
  const list = `${origin}${GALLERY_HARNESS_PATH}`;
  const editor = `${list}?mediaId=${encodeURIComponent('recording:beta-v1-recording')}&mode=edit`;
  await page.goto(list);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(
    page,
    'protected.webm',
    { width: 640, height: 360, duration },
    false,
    false,
    { bytes: stdout, mimeType: 'video/webm' },
    undefined,
    { modeChoice: 'manual' }
  );
  await page.goto(editor);
  const enter = page.locator('[data-ui="gallery.videoReview.enter"]');
  if (await enter.isVisible()) await enter.click();
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
  await expect
    .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
    .toBe('advanced');
  const saved = await readFixtureReviewWorkspace(page);
  if (!saved) throw new Error('The saved Gallery project is unavailable.');
  const projectUrl = page.url();
  const before = replayReviewHistory(
    saved.history,
    saved.cursor,
    saved.source,
    reviewAdvancedContentBaseline(saved.advanced)
  ).advancedContent;
  const mask = {
    ...createQuickEditZoomRegion({
      id: 'preview-recovery-mask',
      at: 0,
      duration,
      endMax: duration,
    }),
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    spotlight: { ...createQuickEditSpotlight(), blur: 0, strength: 0.75 },
  };
  const history = [
    ...saved.history.slice(0, saved.cursor),
    {
      id: 'preview-recovery-effect',
      at: Date.now(),
      target: 'advancedContent' as const,
      before,
      after: { ...before, zoom: { enabled: true, regions: [mask] } },
    },
  ];
  const { workspace } = inspectVideoWorkspace({
    ...saved,
    revision: saved.revision + 1,
    history,
    cursor: history.length,
  });
  if (!workspace) throw new Error('The protected Gallery project did not pass admission.');
  await replaceNativeReviewWorkspace(page, workspace.aggregateId, workspace);
  await page.goto(projectUrl);
  await expect(dialog.locator('[data-ui="gallery.videoReview.stage"]')).toBeVisible();
  return dialog;
}

function contrast(
  bytes: Buffer,
  stage: { x: number; y: number; width: number; height: number },
  viewport: {
    width: number;
    height: number;
  }
) {
  const image = PNG.sync.read(bytes);
  if (Math.abs(image.height - (image.width * viewport.height) / viewport.width) > 1)
    throw new Error('Mask sampling requires the full browser viewport.');
  const green = (x: number, y: number) => {
    const column = Math.floor(((stage.x + stage.width * x) * image.width) / viewport.width);
    const row = Math.floor(((stage.y + stage.height * y) * image.height) / viewport.height);
    const offset = (row * image.width + column) * 4;
    return image.data[offset + 1]!;
  };
  return { inside: green(0.52, 0.59), outside: green(0.14, 0.79) };
}

async function observeVisibleMask(page: Page, stage: Locator) {
  const bounds = await stage.boundingBox();
  const viewport = page.viewportSize();
  if (!bounds || !viewport) throw new Error('The test needs a visible stage and a known viewport.');
  const session = await page.context().newCDPSession(page);
  const marker = await page.evaluateHandle(() => {
    const node = document.createElement('span');
    node.style.cssText =
      'position:fixed;left:1px;top:1px;width:8px;height:8px;background:white;z-index:2147483647;pointer-events:none';
    document.documentElement.append(node);
    // Keep compositor receipts available even when a paused preview's pixels stay identical.
    node.animate([{ opacity: 0.1 }, { opacity: 1 }], {
      duration: 100,
      iterations: Infinity,
      direction: 'alternate',
    });
    return node;
  });
  const frames: Buffer[] = [];
  const samples: Array<ReturnType<typeof contrast>> = [];
  session.on('Page.screencastFrame', (frame) => {
    void session
      .send('Page.screencastFrameAck', { sessionId: frame.sessionId })
      .catch(() => undefined);
    if (frames.length < 1_800) frames.push(Buffer.from(frame.data, 'base64'));
  });
  const release = async () => {
    try {
      await session.detach();
    } finally {
      try {
        await marker.evaluate((node) => node.remove());
      } finally {
        await marker.dispose();
      }
    }
  };
  try {
    await session.send('Page.startScreencast', {
      format: 'png',
      maxWidth: 384,
      maxHeight: 256,
      everyNthFrame: 1,
    });
  } catch (error) {
    await release();
    throw error;
  }
  return {
    read() {
      for (const frame of frames.slice(samples.length))
        samples.push(contrast(frame, bounds, viewport));
      return samples;
    },
    async stop() {
      try {
        await session.send('Page.stopScreencast');
      } finally {
        await release();
      }
    },
    async saveFrame(index: number, path: string) {
      const frame = frames[index];
      if (frame) await writeFile(path, frame);
    },
  };
}

async function playbackTime(clock: Locator) {
  const time = (await clock.innerText()).split(' / ')[0] ?? '';
  return time.split(':').reduce((seconds, field) => seconds * 60 + Number(field), 0);
}

for (const failure of ['unavailable', 'device-loss'] as const) {
  test(`Gallery keeps the authored mask visible with GPU ${failure}`, async ({ page }, info) => {
    await witnessPreviewGraphics(page);
    await page.addInitScript((failure) => {
      if (window !== window.top) return;
      if (failure === 'unavailable') {
        Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
        return;
      }
      if (typeof GPUAdapter === 'undefined') return;
      const devices = new Set<GPUDevice>();
      let createdDevices = 0;
      const requestDevice = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await requestDevice.apply(this, args);
        createdDevices++;
        devices.add(device);
        void device.lost.then(() => devices.delete(device));
        return device;
      };
      Reflect.set(window, 'loseGalleryPreviewGpu', () => {
        const active = [...devices];
        for (const device of active) device.destroy();
        return active.length;
      });
      Reflect.set(window, 'countGalleryPreviewGpuDevices', () => createdDevices);
    }, failure);

    const host = await startHostServer();
    try {
      const dialog = await openMaskedPreview(page, host.origin);
      const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
      const front = stage.locator('canvas[data-preview-front="true"]');
      const frontContext = () =>
        front.evaluate((canvas: HTMLCanvasElement) =>
          window.sniptaleTestPreviewGraphics?.context(canvas)
        );
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const clock = dialog.locator('.review-playback-clock-value');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const isMasked = (pixels: ReturnType<typeof contrast>) =>
        pixels.inside > 105 && pixels.outside < 65;
      const capture = await observeVisibleMask(page, stage);
      const waitForMask = async (start: number) => {
        await expect.poll(() => capture.read().slice(start).some(isMasked)).toBe(true);
        return capture.read().findIndex((pixels, index) => index >= start && isMasked(pixels));
      };
      const seek = async (time: number) => {
        const bounds = await ruler.boundingBox();
        if (!bounds) throw new Error('Missing Gallery timeline ruler.');
        const duration = Number(await ruler.getAttribute('aria-valuemax'));
        await page.mouse.click(
          bounds.x + (bounds.width * time) / duration,
          bounds.y + bounds.height / 2
        );
        await expect
          .poll(async () => Number(await ruler.getAttribute('aria-valuenow')))
          .toBeCloseTo(time, 1);
        return waitForMask(capture.read().length);
      };
      let firstFrame: number | undefined;
      let protectedBefore: number | undefined;
      try {
        protectedBefore = await seek(1);
        if (failure === 'device-loss') await expect.poll(frontContext).toBe('bitmaprenderer');
        firstFrame = capture.read().length;
        await button('gallery.videoReview.play').click();
        await expect(button('gallery.videoReview.pause')).toBeVisible();
        if (failure === 'device-loss') {
          const count = await page.evaluate(() => {
            const lose: unknown = Reflect.get(window, 'loseGalleryPreviewGpu');
            return typeof lose === 'function' ? lose() : 0;
          });
          expect(count).toBeGreaterThan(0);
        }
        await expect.poll(() => playbackTime(clock)).toBeGreaterThan(2);
        await waitForMask(capture.read().length);
        await button('gallery.videoReview.pause').click();
        await waitForMask(capture.read().length);
        await seek(4);
        const protectedAfter = await seek(1.5);
        let recovery: { time: number; resumed: number; before: number; after: number } | undefined;
        if (failure === 'device-loss') {
          const countDevices = () =>
            page.evaluate(() => {
              const count: unknown = Reflect.get(window, 'countGalleryPreviewGpuDevices');
              return typeof count === 'function' ? Number(count()) : 0;
            });
          await expect.poll(frontContext).toBe('2d');
          await button('gallery.videoReview.previewSettings').click();
          await expect(
            dialog.getByText(label('editor.scene.previewRendererFailed'), { exact: true })
          ).toBeVisible();
          await button('gallery.videoReview.previewSettings').click();
          const time = await playbackTime(clock);
          const before = await countDevices();
          const playStarted = performance.now();
          await button('gallery.videoReview.play').click();
          await expect(button('gallery.videoReview.pause')).toBeVisible();
          await expect.poll(countDevices).toBe(before + 1);
          await expect.poll(frontContext).toBe('bitmaprenderer');
          await expect.poll(() => playbackTime(clock)).toBeGreaterThan(time + 0.3);
          await button('gallery.videoReview.pause').click();
          const after = await countDevices();
          const resumed = await playbackTime(clock);
          expect(after).toBe(before + 1);
          expect(resumed).toBeLessThan(time + (performance.now() - playStarted) / 1000 + 0.3);
          recovery = { time, resumed, before, after };
        }
        const pixels = capture.read();
        const during = pixels.slice(firstFrame);
        expect(during.length).toBeGreaterThan(2);
        expect(during.every((frame) => frame.outside < 95)).toBe(true);
        await capture.saveFrame(protectedBefore, info.outputPath('protected-before.png'));
        await capture.saveFrame(protectedAfter, info.outputPath('protected-after.png'));
        await writeFile(
          info.outputPath('visible-mask-recovery.json'),
          JSON.stringify(
            {
              before: pixels[protectedBefore],
              during,
              after: pixels[protectedAfter],
              recovery,
            },
            null,
            2
          )
        );
      } finally {
        await capture.stop();
        const pixels = capture.read();
        const during = pixels.slice(firstFrame ?? pixels.length);
        await writeFile(
          info.outputPath('visible-mask-transition.json'),
          JSON.stringify(
            {
              before: protectedBefore === undefined ? undefined : pixels[protectedBefore],
              during,
            },
            null,
            2
          )
        );
        const unmasked = during.findIndex((frame) => frame.outside >= 95);
        if (unmasked >= 0)
          await capture.saveFrame(firstFrame! + unmasked, info.outputPath('unmasked.png'));
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('Gallery retains the final preview of a short recording without WebGPU', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
  });
  const previewFailures: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[ReviewExport] preview outcome=failed'))
      previewFailures.push(message.text());
  });
  const host = await startHostServer();
  try {
    const dialog = await openMaskedPreview(page, host.origin, 10);
    const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
    const clock = dialog.locator('.review-playback-clock-value');
    const front = stage.locator('canvas[data-preview-front="true"]');
    const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
    const bounds = await ruler.boundingBox();
    if (!bounds) throw new Error('Missing Gallery timeline ruler.');
    const play = dialog.getByRole('button', {
      name: label('gallery.videoReview.play'),
      exact: true,
    });
    const pause = dialog.getByRole('button', {
      name: label('gallery.videoReview.pause'),
      exact: true,
    });
    await page.mouse.click(bounds.x + bounds.width * 0.1, bounds.y + bounds.height / 2);
    await expect.poll(() => playbackTime(clock)).toBeCloseTo(1, 1);
    await expect(front).toBeVisible();
    await play.click();
    await expect(pause).toBeVisible();
    await expect(play).toBeVisible({ timeout: 16_000 });
    await expect.poll(() => playbackTime(clock)).toBeGreaterThan(9.8);
    await expect(front).toBeVisible();
    await expect(stage.getByRole('alert')).toHaveCount(0);
    expect(previewFailures).toEqual([]);
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
