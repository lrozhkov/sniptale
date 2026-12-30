import { expect, test } from '@playwright/test';
import { test as extensionTest } from '../support/extension-fixture';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { addReviewFocus, seedReviewVideo } from '../support/quick-editor-media-fixture';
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
      'quick editor repeats and expires cut guidance in ',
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
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        const rulerBox = (await ruler.boundingBox())!;
        await ruler.click({ position: { x: rulerBox.width / 2, y: rulerBox.height / 2 } });
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const trigger = () => plane.press('c');
        const frame = dialog.locator('[data-ui="gallery.videoReview.previewFrame"]');
        const toolbar = dialog.locator('.review-timeline-toolbar');
        const geometry = async () => [await frame.boundingBox(), await toolbar.boundingBox()];
        const before = await geometry();
        await trigger();
        const feedback = dialog.locator('[data-ui="gallery.videoReview.feedback"]');
        const dismiss = button('gallery.videoReview.dismissFeedback');
        await expect(feedback.locator('.sniptale-toast-info[role="status"]')).toBeVisible();
        await expect(feedback.locator('button')).toHaveCount(0);
        await expect(feedback).toContainText(
          translate('gallery.videoReview.sequenceSelectInterval', variant.locale)
        );
        await expect(feedback).toBeInViewport({ ratio: 1 });
        await expect(dismiss).toHaveCount(0);
        expect(await geometry()).toEqual(before);
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.zoomLane"] [data-zoom-edge]')
        ).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath(`feedback-${variant.locale}.png`),
          fullPage: false,
        });
        await trigger();
        await expect(feedback).toHaveCount(1);
        await expect(feedback).toBeVisible();
        await expect(feedback).toHaveCount(0, { timeout: 8000 });
        await expect(dialog).toBeVisible();
        await expect(
          dialog.getByRole('button', {
            name: translate('gallery.videoReview.play', variant.locale),
            exact: true,
          })
        ).toBeVisible();
        await plane.press('v');
        await ruler.click({ position: { x: rulerBox.width * 0.6, y: rulerBox.height / 2 } });
        await addReviewFocus(page, variant.locale);
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.zoomLane"] [data-zoom-edge]')
        ).toHaveCount(2);
        await expect(feedback).toHaveCount(0);
        if (variant.width === 1100) {
          const menu = dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
          if (await menu.isVisible()) await menu.click();
          await page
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
          if ((await menu.isVisible()) && (await menu.getAttribute('aria-expanded')) === 'true')
            await page.keyboard.press('Escape');
          await expect(
            dialog.locator('[data-ui="gallery.videoReview.moreActions"]')
          ).toBeInViewport({ ratio: 1 });
        }
        await page.screenshot({ path: info.outputPath('recovered.png'), fullPage: false });
        await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
        await page
          .getByRole('menuitem', {
            name: translate('common.actions.close', variant.locale),
            exact: true,
          })
          .click();
        await expect(dialog).toHaveCount(0);
      } finally {
        host.server.closeAllConnections();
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
  test(`save Retry and fullscreen Dismiss stay reachable at ${width}x${height} ${locale}`, async ({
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
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      // Block only writes to the editor workspace while the user adds a focus region.
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
          if (this.name === 'video_workspaces')
            throw new DOMException('Full', 'QuotaExceededError');
          return put.apply(this, args);
        };
        window.addEventListener(
          'proof-restore-storage',
          () => {
            IDBObjectStore.prototype.put = put;
          },
          { once: true }
        );
      });
      await addReviewFocus(page, locale);
      const recovery = dialog.locator('[data-review-issue="save"]');
      const feedback = dialog.locator('[data-review-issue="fullscreen"]');
      const frame = dialog.locator('[data-ui="gallery.videoReview.previewFrame"]');
      const next = frame.getByRole('button', {
        name: label('gallery.videoReview.nextIssue'),
        exact: true,
      });
      await expect(recovery).toContainText(label('gallery.videoReview.saveFailed'));
      await expect(dialog.locator('[data-zoom-edge="start"]')).toHaveCount(1);
      // A sequence owns its playback. Use an independent browser failure at the frame boundary.
      await frame.evaluate((node) => {
        node.requestFullscreen = async () => {
          Reflect.deleteProperty(node, 'requestFullscreen');
          throw new DOMException('Unavailable', 'NotAllowedError');
        };
      });
      const fullscreen = dialog.locator('[data-ui="gallery.videoReview.fullscreen"]');
      await fullscreen.click();
      await expect(next).toBeVisible();
      await expect(frame.locator('[data-review-issue]')).toHaveCount(1);
      await expect(feedback).toHaveCount(0);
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
      expect(await hit(retry)).toBe(true);
      for (const control of ['previewSettings', 'fullscreen']) {
        expect(await hit(dialog.locator(`[data-ui="gallery.videoReview.${control}"]`))).toBe(true);
      }
      await page.screenshot({
        path: info.outputPath('save-and-fullscreen-notices.png'),
        fullPage: false,
      });
      await next.press('Enter');
      await expect(feedback).toContainText(label('gallery.videoReview.fullscreenFailed'));
      await expect(recovery).toHaveCount(0);
      expect(await hit(dismiss)).toBe(true);
      await expect(next).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(dismiss).toBeFocused();
      if (locale === 'ru') await dismiss.press('Escape');
      else await dismiss.click();
      await expect(feedback).toHaveCount(0);
      await expect(retry).toBeVisible();
      if (locale === 'ru') {
        await fullscreen.click();
        await expect(frame).toHaveAttribute('data-fullscreen', 'true');
        await expect(retry).toBeVisible();
        await page.screenshot({ path: info.outputPath('fullscreen.png'), fullPage: false });
        await page.keyboard.press('Escape');
        await expect(frame).toHaveAttribute('data-fullscreen', 'false');
      }
      await recovery
        .getByRole('button', { name: label('gallery.videoReview.reload'), exact: true })
        .click();
      const cancel = page.getByRole('button', {
        name: label('common.actions.cancel'),
        exact: true,
      });
      await expect(cancel).toBeVisible();
      await expect.poll(() => hit(cancel)).toBe(true);
      await cancel.click();
      await expect(retry).toBeVisible();
      await expect(dialog.locator('[data-review-panel-resize="timeline"]')).toBeVisible();
      await expect(dialog.locator('[data-zoom-edge="start"]')).toHaveCount(1);
      await page.evaluate(() => window.dispatchEvent(new Event('proof-restore-storage')));
      await retry.click();
      await expect(recovery).toHaveCount(0);
      await expect(dialog.locator('[data-zoom-edge="start"]')).toHaveCount(1);
      await expect(dialog.locator('[data-ui="gallery.videoReview.previewSettings"]')).toBeEnabled();
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const [locale, theme] of [
  ['ru', 'light'],
  ['en', 'dark'],
] as const) {
  test(`one toast after settings and object copy in ${locale}`, async ({ page }, info) => {
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const ui = (name: string) => dialog.locator(`[data-ui="gallery.videoReview.${name}"]`);
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.annotationTextAdd'), exact: true })
        .click();
      await ui('templateMenuTrigger').click();
      await ui('templateMenu')
        .getByRole('menuitem', { name: label('toolTemplates.copy'), exact: true })
        .click();
      const notice = ui('feedback');
      await expect(notice).toContainText(label('toolTemplates.copied'));
      const first = await notice.evaluate((node) => ({
        role: node.querySelector('[role]')?.getAttribute('role'),
        success: !!node.querySelector('.lucide-check'),
        buttons: node.querySelectorAll('button').length,
      }));
      await ui('timePlane').press('Control+c');
      await expect(
        notice.filter({
          hasText: label('gallery.videoReview.clipboardCopied').replace('{count}', '1'),
        })
      ).toBeVisible();
      expect.soft(first).toEqual({ role: 'status', success: true, buttons: 0 });
      expect.soft(await notice.count()).toBe(1);
      for (const control of ['previewSettings', 'fullscreen']) {
        expect
          .soft(
            await ui(control).evaluate((node) => {
              const rect = node.getBoundingClientRect();
              return node.contains(
                document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
              );
            })
          )
          .toBe(true);
      }
      await expect(notice.getByRole('button')).toHaveCount(0);
      await expect(notice.locator('.lucide-check')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`copy-${locale}.png`), fullPage: false });
      await expect(notice).toHaveCount(0, { timeout: 6000 });
      await ui('timePlane').press('End');
      await ui('timePlane').press('Control+v');
      await expect(notice.locator('.sniptale-toast-warning[role="status"]')).toContainText(
        label('gallery.videoReview.clipboardSpace')
      );
      await expect(notice.getByRole('button')).toHaveCount(0);
      await expect(notice).toHaveCount(0, { timeout: 8000 });
      await ui('fullscreen').click();
      await expect(ui('previewFrame')).toHaveAttribute('data-fullscreen', 'true');
      await page.keyboard.press('Escape');
      await expect(ui('previewFrame')).toHaveAttribute('data-fullscreen', 'false');
      await ui('previewSettings').click();
      await expect(ui('previewShowFrameRate')).toBeVisible();
      await expect(ui('previewActions')).toHaveCount(0);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

extensionTest(
  'standalone editor shows one confirmation inside the preview',
  async ({ page, extensionId }, info) => {
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    await page.goto(`${base}/gallery/index.html`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await page.evaluate(async () => {
      localStorage.setItem('sniptale-locale-preference', 'en');
      await chrome.storage.local.set({ 'sniptale-locale-preference': 'en' });
    });
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12 },
      false,
      false,
      undefined,
      undefined,
      { modeChoice: 'manual' }
    );
    await page.goto(`${base}/video-editor/index.html?id=beta-v1-recording`);
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await dialog
      .getByRole('button', {
        name: translate('gallery.videoReview.annotationTextAdd', 'en'),
        exact: true,
      })
      .click();
    await dialog.locator('[data-ui="gallery.videoReview.templateMenuTrigger"]').click();
    await dialog
      .locator('[data-ui="gallery.videoReview.templateMenu"]')
      .getByRole('menuitem', { name: translate('toolTemplates.copy', 'en'), exact: true })
      .click();
    await expect(dialog.locator('[data-ui="gallery.videoReview.feedback"]')).toContainText(
      translate('toolTemplates.copied', 'en')
    );
    await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').press('Control+c');
    const status = dialog.locator(
      '[data-ui="gallery.videoReview.previewFrame"] .sniptale-toast-success[role="status"]'
    );
    await expect(status).toHaveCount(1);
    await expect(status).toContainText(
      translate('gallery.videoReview.clipboardCopied', 'en').replace('{count}', '1')
    );
    await page.screenshot({ path: info.outputPath('standalone.png'), fullPage: false });
  }
);

extensionTest(
  'video feedback in the product catalog shows the working issue switch',
  async ({ page, extensionId }, info) => {
    await page.goto(
      `chrome-extension://${extensionId}/apps/extension/src/design-system/index.html#components`
    );
    await page.locator('.component-list [data-page="feedback"]').click();
    const entry = page.locator('.component-stage');
    await entry.getByRole('button', { name: /^(Camera failure|Сбой камеры)$/ }).click();
    await entry.getByRole('button', { name: /^(Playback failure|Сбой воспроизведения)$/ }).click();
    await expect(entry.locator('[data-review-issue]')).toHaveCount(1);
    const panel = entry.locator('[data-review-issue="webcam"]');
    await panel.scrollIntoViewIfNeeded();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('catalog.png'), fullPage: false });
    await panel.getByRole('button').filter({ hasText: '1/2' }).click();
    await expect(entry.locator('[data-review-issue="playback"]')).toBeVisible();
    await expect(panel).toHaveCount(0);
  }
);
