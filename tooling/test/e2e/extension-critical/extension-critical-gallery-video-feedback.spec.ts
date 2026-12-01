import { expect, test } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  seedReviewVideo,
  seedReviewWebcamBundle,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const, width: null },
  { locale: 'en' as const, theme: 'dark' as const, width: null },
  { locale: 'ru' as const, theme: 'light' as const, width: 1279 },
  { locale: 'ru' as const, theme: 'dark' as const, width: 1281 },
  { locale: 'en' as const, theme: 'dark' as const, width: 1100 },
]) {
  test(
    [
      'quick editor dismisses and repeats cut feedback in ',
      String(variant.locale),
      '/',
      String(variant.theme),
      '/',
      String(variant.width ?? 'primary'),
    ].join(''),
    async ({ page }, info) => {
      const host = await startHostServer();
      try {
        if (variant.width) await page.setViewportSize({ width: variant.width, height: 560 });
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': variant.locale,
            'sniptale-theme-preference': variant.theme,
          },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('dialog');
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: translate(key, variant.locale), exact: true });
        await expect(dialog.locator('aside header .lucide-arrow-left')).toHaveCount(0);
        await expect(
          dialog.locator('aside header').getByRole('button', {
            name: translate('common.actions.close', variant.locale),
            exact: true,
          })
        ).toBeVisible();
        await button('gallery.videoReview.advancedEditing').click();
        await button('gallery.videoReview.cutMode').click();
        const lane = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
        const box = (await lane.boundingBox())!;
        await page.mouse.move(box.x + box.width / 6, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2, { steps: 8 });
        await page.mouse.up();
        await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').press('v');
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        const rulerBox = (await ruler.boundingBox())!;
        await ruler.click({ position: { x: rulerBox.width / 2, y: rulerBox.height / 2 } });
        await expect
          .poll(() =>
            dialog
              .locator('video')
              .first()
              .evaluate((video: HTMLVideoElement) => video.currentTime)
          )
          .toBeGreaterThan(4);
        await dialog
          .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
          .click();
        const audioTool = button('gallery.videoReview.originalAudioRange');
        const trigger = async () => {
          if ((await audioTool.getAttribute('aria-pressed')) !== 'true') await audioTool.click();
          const original = dialog.locator('[data-original-audio-lane]');
          await original.scrollIntoViewIfNeeded();
          await dialog
            .locator('[data-ui="gallery.videoReview.timelineViewport"]')
            .evaluate((viewport) => {
              const lane = viewport.querySelector('[data-original-audio-lane]')!;
              const ruler = viewport.querySelector('[data-ui="gallery.videoReview.rulerRow"]')!;
              viewport.scrollTop +=
                lane.getBoundingClientRect().top - ruler.getBoundingClientRect().bottom - 4;
            });
          await expect
            .poll(() =>
              original.evaluate((node) => {
                const box = node.getBoundingClientRect();
                return node.contains(
                  document.elementFromPoint(box.x + box.width * 0.18, box.y + box.height / 2)
                );
              })
            )
            .toBe(true);
          const area = (await original.boundingBox())!;
          await page.mouse.move(area.x + area.width * 0.18, area.y + area.height / 2);
          await page.mouse.down();
          await page.mouse.move(area.x + area.width * 0.28, area.y + area.height / 2, { steps: 5 });
          await page.mouse.up();
        };
        await trigger();
        const feedback = dialog.locator('[data-ui="gallery.videoReview.feedback"]');
        const dismiss = button('gallery.videoReview.dismissFeedback');
        await feedback.scrollIntoViewIfNeeded();
        await expect(feedback).toHaveAttribute('role', 'alert');
        await expect(feedback).toContainText(
          translate('gallery.videoReview.originalAudioCut', variant.locale)
        );
        await expect(feedback).toBeInViewport({ ratio: 1 });
        await expect(dismiss).toBeInViewport({ ratio: 1 });
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.zoomLane"] [data-zoom-edge]')
        ).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath(`feedback-${variant.locale}.png`),
          fullPage: false,
        });
        await dismiss.click();
        await expect(feedback).toHaveCount(0);
        await expect(dialog).toBeVisible();
        for (const key of ['Enter', 'Escape']) {
          await trigger();
          await expect(feedback).toBeVisible();
          await dismiss.focus();
          await dismiss.press(key);
          await expect(feedback).toHaveCount(0);
          await expect(dialog.locator('video').first()).toHaveJSProperty('paused', true);
        }
        await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').press('v');
        await ruler.click({ position: { x: rulerBox.width * 0.6, y: rulerBox.height / 2 } });
        await addReviewFocus(page);
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.zoomLane"] [data-zoom-edge]')
        ).toHaveCount(2);
        await expect(feedback).toHaveCount(0);
        if (variant.width === 1100) {
          await dialog
            .getByRole('slider', {
              name: translate('videoEditor.timeline.zoom', variant.locale),
              exact: true,
            })
            .press('End');
          const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
          expect(await viewport.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
          await viewport.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
          await expect(button('common.actions.close')).toBeInViewport({ ratio: 1 });
        }
        await page.screenshot({ path: info.outputPath('recovered.png'), fullPage: false });
        await button('common.actions.close').click();
        await expect(dialog).toHaveCount(0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}

for (const { locale, theme, width, height } of [
  { locale: 'en', theme: 'dark', width: 1280, height: 560 },
  { locale: 'ru', theme: 'light', width: 1280, height: 560 },
  { locale: 'en', theme: 'light', width: 1920, height: 900 },
] as const) {
  test(`camera Retry and playback Dismiss stay reachable at ${width}x${height} ${locale}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewWebcamBundle(page);
      const cameraBytes = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const assets = await root.getDirectoryHandle('sniptale-assets');
        const objects = await assets.getDirectoryHandle('objects');
        const camera = await objects.getFileHandle('webcam-clock-asset');
        const bytes = new Uint8Array(await (await camera.getFile()).arrayBuffer());
        await objects.removeEntry('webcam-clock-asset');
        return [...bytes];
      });
      await page.reload();
      await page
        .getByRole('button', { name: /: Screen$/u })
        .first()
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      const recovery = dialog.locator('[data-ui="gallery.videoReview.previewNotices"]');
      const feedback = dialog.locator('[data-ui="gallery.videoReview.feedback"]');
      await expect(recovery).toContainText(label('gallery.videoReview.webcamFailed'));
      const video = dialog.locator('[data-ui="gallery.videoReview.stage"] video').first();
      await video.evaluate((node: HTMLVideoElement) => {
        const load = node.load.bind(node);
        node.load = () => {
          node.dataset['proofReloaded'] = 'true';
        };
        Object.defineProperty(node, 'error', { configurable: true, value: { code: 3 } });
        node.addEventListener(
          'proof-restore-native-video',
          () => {
            node.load = load;
            Reflect.deleteProperty(node, 'error');
          },
          { once: true }
        );
        node.dispatchEvent(new Event('error'));
      });
      await expect(video).toHaveAttribute('data-proof-reloaded', 'true');
      await video.dispatchEvent('error');
      await expect(feedback).toContainText(label('gallery.videoReview.playbackFailed'));
      const retry = recovery.getByRole('button', {
        name: label('gallery.videoReview.retry'),
        exact: true,
      });
      const dismiss = feedback.getByRole('button', {
        name: label('gallery.videoReview.dismissFeedback'),
        exact: true,
      });
      const hit = (button: typeof retry) =>
        button.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return node.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          );
        });
      const retryBox = (await recovery.boundingBox())!;
      const dismissBox = (await feedback.boundingBox())!;
      expect.soft(dismissBox.y).toBeGreaterThanOrEqual(retryBox.y + retryBox.height - 1);
      expect(await hit(retry)).toBe(true);
      expect(await hit(dismiss)).toBe(true);
      await page.screenshot({
        path: info.outputPath('camera-and-playback-notices.png'),
        fullPage: false,
      });
      await dismiss.click();
      await expect(feedback).toHaveCount(0);
      await expect(retry).toBeVisible();
      await page.evaluate(async (bytes) => {
        const root = await navigator.storage.getDirectory();
        const assets = await root.getDirectoryHandle('sniptale-assets');
        const objects = await assets.getDirectoryHandle('objects');
        const camera = await objects.getFileHandle('webcam-clock-asset', { create: true });
        const writer = await camera.createWritable();
        await writer.write(Uint8Array.from(bytes));
        await writer.close();
      }, cameraBytes);
      await retry.click();
      await expect(recovery).toHaveCount(0);
      await video.dispatchEvent('proof-restore-native-video');
      await expect(dialog.locator('[data-ui="gallery.videoReview.previewSettings"]')).toBeEnabled();
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
