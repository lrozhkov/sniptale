import { expect, test } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import {
  addReviewFocus,
  seedReviewVideo,
  persistedFocus,
} from '../support/quick-editor-media-fixture';

test('Gallery fullscreen skips rendering the editor panels behind the preview', async ({
  page,
}) => {
  const host = await startHostServer();
  try {
    await applyHarnessBootstrap(page, { preserveMediaLibrary: true });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12.01 },
      false,
      false,
      undefined,
      undefined,
      { modeChoice: 'manual' }
    );
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();

    const workspace = page.locator('[data-ui="gallery.videoReview.workspace"]');
    const frame = workspace.locator('[data-ui="gallery.videoReview.previewFrame"]');
    const fullscreen = frame.locator('[data-ui="gallery.videoReview.fullscreen"]');
    const backgroundPanels = workspace.locator(
      ':scope > :not(:has([data-ui="gallery.videoReview.previewFrame"]))'
    );
    const backgroundVisibility = () =>
      backgroundPanels.evaluateAll((elements) =>
        elements.map((element) => getComputedStyle(element).contentVisibility)
      );
    await expect.poll(backgroundVisibility).toEqual(['visible', 'visible']);
    await fullscreen.click();
    await expect.poll(backgroundVisibility).toEqual(['hidden', 'hidden']);
    await expect(frame.locator('[data-ui="gallery.preview.player.controls"]')).toBeVisible();
    await fullscreen.click();
    await expect.poll(backgroundVisibility).toEqual(['visible', 'visible']);
    await expect(fullscreen).toBeFocused();
  } finally {
    await page.evaluate(async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
    });
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

for (const variant of [
  { locale: 'en', theme: 'light' },
  { locale: 'ru', theme: 'dark' },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 } },
] as const) {
  test(
    [
      'quick editor fullscreen retains its video and edits focus (',
      String(variant.locale),
      String('viewport' in variant ? ', narrow' : ''),
      ')',
    ].join(''),
    async ({ page }, info) => {
      if ('viewport' in variant) await page.setViewportSize(variant.viewport);
      const host = await startHostServer();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      try {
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
          duration: 12.01,
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('dialog');
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        const toggle = dialog.locator('[data-ui="gallery.videoReview.fullscreen"]');
        const video = dialog.locator('[data-ui="gallery.videoReview.stage"] video');
        await video.evaluate((node) => {
          node.dataset['identityProof'] = 'original';
        });
        // Basic viewing uses the same frame and returns to the still-open Gallery editor.
        await toggle.click();
        await expect
          .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-ui')))
          .toBe('gallery.videoReview.previewFrame');
        await expect(video).toHaveAttribute('data-identity-proof', 'original');
        await toggle.click();
        await expect
          .poll(() => page.evaluate(() => document.fullscreenElement === null))
          .toBe(true);
        await expect(toggle).toBeFocused();
        await button('gallery.videoReview.advancedEditing').click();
        const inspectorNav = '[data-ui="gallery.videoReview.inspectorSectionNavigation"]';
        await dialog
          .locator(`[data-ui="gallery.videoReview.trackWorkspace"] > ${inspectorNav}`)
          .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
          .click();
        await dialog
          .locator(`[data-ui="gallery.videoReview.sourceStyleInspector"] > ${inspectorNav}`)
          .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
          .click();
        const headerSettings = dialog.locator('[data-ui="window-header-settings"]');
        await expect(headerSettings).toBeVisible();
        const browserHeader = headerSettings.getByRole('button', {
          name: label('windowHeader.browser'),
          exact: true,
        });
        if (await browserHeader.count()) await browserHeader.click();
        else {
          await headerSettings
            .getByRole('button', { name: label('windowHeader.type'), exact: true })
            .click();
          await page
            .getByRole('option', { name: label('windowHeader.browser'), exact: true })
            .click();
        }
        await addReviewFocus(page, variant.locale);
        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        await ruler.scrollIntoViewIfNeeded();
        const rulerBox = (await ruler.boundingBox())!;
        const x = (time: number) => rulerBox.x + (rulerBox.width * time) / duration;
        await page.mouse.move(x(0) + 0.1, rulerBox.y + 15);
        await page.mouse.down();
        await page.mouse.move(x(2), rulerBox.y + 15, { steps: 8 });
        await page.mouse.up();
        const borderTool = dialog
          .locator('[data-ui="gallery.videoReview.focusTools"]')
          .getByRole('button', { name: label('gallery.videoReview.focusBorder'), exact: true });
        await borderTool.click();
        await expect.poll(async () => !!(await persistedFocus(page))?.border).toBe(true);
        const clearLoop = dialog.locator('[data-ui="gallery.videoReview.loopSummary"] button');
        if (await clearLoop.isVisible()) await clearLoop.click();
        if ((await borderTool.getAttribute('aria-pressed')) === 'true') await borderTool.click();
        await page.screenshot({ path: info.outputPath('normal-preview.png'), fullPage: false });
        await toggle.click();
        const transport = dialog.locator('[data-ui="gallery.preview.player.controls"]');
        await expect(transport).toBeVisible();
        await expect(video).toHaveAttribute('data-identity-proof', 'original');
        await expect(video).toHaveCount(1);
        const seek = transport.locator('input[type="range"]');
        await seek.evaluate((node: HTMLInputElement) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            node,
            '0.5'
          );
          node.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await expect
          .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
          .toBeCloseTo(0.5, 1);
        const target = dialog.locator('[data-ui="gallery.videoReview.focusPick"]');
        await expect(target).toHaveCount(2);
        const cameraTarget = target.and(
          dialog.getByRole('button', {
            name: label('gallery.videoReview.zoomRegionLabel'),
            exact: true,
          })
        );
        await cameraTarget.focus();
        await cameraTarget.press('Enter');
        await expect(dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]')).toHaveCount(1);
        await target
          .and(
            dialog.getByRole('button', {
              name: label('gallery.videoReview.focusBorder'),
              exact: true,
            })
          )
          .click();
        await expect
          .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
          .toBeCloseTo(1, 1);
        const frame = dialog.locator('[data-ui="gallery.videoReview.stage"] [data-focus-frame]');
        await expect(frame).toHaveCount(1);
        const before = (await persistedFocus(page))!.border!.area.x;
        const box = await frame.boundingBox();
        if (!box) throw new Error('Selected focus has no stage bounds');
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2, { steps: 4 });
        await page.mouse.up();
        await expect
          .poll(async () => (await persistedFocus(page))?.border?.area.x ?? 0)
          .toBeGreaterThan(before);
        await page.screenshot({ path: info.outputPath('fullscreen-focus.png'), fullPage: false });
        await transport
          .getByRole('button', { name: label('gallery.videoReview.play'), exact: true })
          .click();
        await expect(frame).toHaveCount(0);
        await expect(dialog.locator('[data-ui="gallery.videoReview.focusPick"]')).toHaveCount(0);
        await expect
          .poll(() => video.evaluate((node: HTMLVideoElement) => !node.paused))
          .toBe(true);
        await transport
          .getByRole('button', { name: label('gallery.videoReview.pause'), exact: true })
          .click();
        await toggle.focus();
        await page.keyboard.press('Escape');
        await expect
          .poll(() => page.evaluate(() => document.fullscreenElement === null))
          .toBe(true);
        await expect(dialog).toBeVisible();
        await expect(toggle).toBeFocused();
        await expect(video).toHaveAttribute('data-identity-proof', 'original');
        await page.screenshot({ path: info.outputPath('fullscreen-return.png'), fullPage: false });
      } finally {
        await page.evaluate(async () => {
          if (document.fullscreenElement) await document.exitFullscreen();
        });
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}

for (const { width, height, theme } of [
  { width: 1280, height: 560, theme: 'light' },
  { width: 1280, height: 720, theme: 'dark' },
  { width: 1920, height: 900, theme: 'dark' },
] as const) {
  test(`preview controls are readable over video at ${width}x${height} in ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12,
      });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const settings = page.locator('[data-ui="gallery.videoReview.previewSettings"]');
      const fullscreen = page.locator('[data-ui="gallery.videoReview.fullscreen"]');
      for (const button of [settings, fullscreen]) {
        await expect(button).toBeEnabled();
        await expect(button).toHaveCSS('width', '32px');
        await expect(button).toHaveCSS('height', '32px');
        const contrast = () =>
          button.evaluate((node) => {
            const style = getComputedStyle(node);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            const context = canvas.getContext('2d', { willReadFrequently: true })!;
            const rgba = (color: string) => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = color;
              context.fillRect(0, 0, 1, 1);
              return Array.from(context.getImageData(0, 0, 1, 1).data, (value) => value / 255);
            };
            const opacity = Number(style.opacity);
            const bg = rgba(style.backgroundColor);
            const glyph = rgba(getComputedStyle(node.querySelector('svg')!).stroke);
            const luminance = (rgb: readonly number[]) =>
              rgb.reduce((total, channel, index) => {
                const value =
                  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                return total + value * [0.2126, 0.7152, 0.0722][index]!;
              }, 0);
            return Math.min(
              ...[0, 1].map((video) => {
                const backing = bg
                  .slice(0, 3)
                  .map((channel) => channel * bg[3]! + video * (1 - bg[3]!));
                const fg = glyph
                  .slice(0, 3)
                  .map(
                    (channel, index) =>
                      (channel * glyph[3]! + backing[index]! * (1 - glyph[3]!)) * opacity +
                      video * (1 - opacity)
                  );
                const visibleBacking = backing.map(
                  (channel) => channel * opacity + video * (1 - opacity)
                );
                const a = luminance(fg);
                const b = luminance(visibleBacking);
                return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
              })
            );
          });
        await page.mouse.move(0, 0);
        await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
        await button.hover();
        await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
        await page.mouse.move(0, 0);
        if (button === settings) {
          await fullscreen.focus();
          await page.keyboard.press('Shift+Tab');
        } else {
          await settings.focus();
          await page.keyboard.press('Tab');
        }
        await expect(button).toBeFocused();
        await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
      }
      await page.screenshot({
        path: info.outputPath('preview-control-contrast.png'),
        fullPage: false,
      });
      await fullscreen.click();
      await expect
        .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-ui')))
        .toBe('gallery.videoReview.previewFrame');
      await fullscreen.click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
      await expect(fullscreen).toBeFocused();
      const preview = page.locator('[data-ui="gallery.videoReview.previewInspector"]');
      await settings.click();
      await expect(preview).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(preview).toBeHidden();
      await expect(settings).toBeFocused();
    } finally {
      await page.evaluate(async () => {
        if (document.fullscreenElement) await document.exitFullscreen();
      });
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
