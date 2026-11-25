import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`new note completes before the chosen action at HD (${variant.locale}/${variant.theme})`, async ({
    page,
  }) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    const field = dialog.getByRole('textbox', {
      name: label('gallery.videoReview.commentText'),
      exact: true,
    });
    const rows = dialog.locator('.review-inspector-list > li');
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Existing note');
      await button('gallery.videoReview.save').click();
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Automatic note');
      await page.keyboard.press('Tab');
      await expect(field).toBeVisible();
      await rows.first().hover();
      await rows
        .first()
        .getByRole('button', { name: label('gallery.videoReview.editComment'), exact: true })
        .click();
      await expect(rows).toHaveCount(2);
      await expect(field).toHaveValue('Existing note');
      await button('gallery.videoReview.discard').click();
      await button('gallery.videoReview.advancedEditing').click();
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Before Scene');
      await button('gallery.videoReview.scene').click();
      await expect(field).toHaveCount(0);
      await expect(button('gallery.videoReview.scene')).toHaveAttribute('aria-pressed', 'true');
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Before Export');
      await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.exportSection"]')).toBeVisible();
      await expect(field).toHaveCount(0);
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Before keyboard seek');
      await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').focus();
      await page.keyboard.press('End');
      await expect(field).toHaveCount(0);
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('Before Back');
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.comments').click();
      await expect(rows).toHaveCount(6);
      for (const text of [
        'Existing note',
        'Automatic note',
        'Before Scene',
        'Before Export',
        'Before keyboard seek',
        'Before Back',
      ]) {
        await expect(rows.filter({ hasText: text })).toHaveCount(1);
      }
      await button('gallery.videoReview.addComment').first().click();
      await field.fill('   ');
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.comments').click();
      await expect(rows).toHaveCount(6);
      await button('common.actions.close').click();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('authors a standalone transition on the source timeline', async ({ page }, info) => {
  page.setDefaultTimeout(10_000);
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const dialog = page.locator('dialog');
  const tool = dialog
    .locator('[data-ui="gallery.videoReview.editingTools"]')
    .getByRole('button', { name: label('gallery.videoReview.transitionMode'), exact: true });
  const block = dialog.locator('[data-edit-kind="transition"]');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await expect(tool).toBeEnabled();
    await tool.click();
    await expect(block).toHaveCount(1);
    const handle = block.getByRole('slider', {
      name: label('gallery.videoReview.transitionSplit'),
    });
    const before = Number(await handle.getAttribute('aria-valuenow'));
    const rangeBefore = await block.getAttribute('style');
    await block.hover();
    await expect(handle).toHaveCSS('opacity', '1');
    const handleBox = (await handle.boundingBox())!;
    const blockBox = (await block.boundingBox())!;
    const x = handleBox.x + handleBox.width / 2;
    const y = handleBox.y + handleBox.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + blockBox.width / 5, y, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
      .toBeGreaterThan(before + 0.2);
    await expect(block).toHaveAttribute('style', rangeBefore!);

    const settings = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
    const select = settings.getByRole('button', {
      name: label('gallery.videoReview.transitionMode'),
      exact: true,
    });
    if (!(await select.isVisible()))
      await dialog
        .locator('summary')
        .filter({ hasText: /^Transition$/ })
        .click();
    await select.click();
    await page
      .getByRole('option', { name: label('gallery.videoReview.cutFadeColor'), exact: true })
      .click();
    await expect(select).toContainText(label('gallery.videoReview.cutFadeColor'));
    await expect(
      settings.getByRole('textbox', { name: label('gallery.videoReview.zoomTransitionDuration') })
    ).toHaveCount(0);

    const split = await handle.getAttribute('aria-valuenow');
    await block
      .getByRole('button', { name: label('gallery.videoReview.resizeEnd') })
      .press('ArrowRight');
    await expect.poll(() => block.getAttribute('style')).not.toBe(rangeBefore);
    await expect(handle).toHaveAttribute('aria-valuenow', split!);
    await page.screenshot({ path: info.outputPath('standalone-transition.png'), fullPage: false });

    await dialog.getByRole('button', { name: label('common.actions.close'), exact: true }).click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page.locator('button.gallery-preview-related[title="beta-v1.webm"]').click();
    await expect(block).toHaveCount(1);
    await expect(handle).toHaveAttribute('aria-valuenow', split!);

    const seam = Number(split);
    await dialog.locator('video').evaluate(async (video: HTMLVideoElement, time) => {
      await new Promise<void>((resolve) => {
        video.addEventListener('seeked', () => resolve(), { once: true });
        video.currentTime = time;
      });
    }, seam);
    const front = dialog.locator(
      '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
    );
    await expect(front).toBeVisible();
    await expect
      .poll(() =>
        front.evaluate((canvas: HTMLCanvasElement) => {
          const context = canvas.getContext('2d');
          if (!context) return 255;
          return Math.max(
            ...context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data.slice(0, 3)
          );
        })
      )
      .toBeLessThan(20);
    await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
    const downloading = page.waitForEvent('download');
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.downloadVideo'), exact: true })
      .click();
    const download = await downloading;
    const encoded = await readFile(await download.path(), 'base64');
    const exported = await page.evaluate(
      async ({ encoded, seam }) => {
        const video = document.createElement('video');
        const bytes = Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
        try {
          await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve();
            video.onerror = () => reject(new Error('Cannot decode exported video'));
            video.src = url;
          });
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d')!;
          const sample = async (time: number) => {
            await new Promise<void>((resolve) => {
              video.onseeked = () => resolve();
              video.currentTime = time;
            });
            context.drawImage(video, 0, 0, 2, 2);
            return Math.max(...context.getImageData(1, 1, 1, 1).data.slice(0, 3));
          };
          return { duration: video.duration, atSeam: await sample(seam), outside: await sample(3) };
        } finally {
          video.removeAttribute('src');
          video.load();
          URL.revokeObjectURL(url);
        }
      },
      { encoded, seam }
    );
    expect(exported.duration).toBeCloseTo(12, 1);
    expect(exported.atSeam).toBeLessThan(30);
    expect(exported.outside).toBeGreaterThan(100);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
