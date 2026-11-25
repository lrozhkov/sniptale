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
  const theme = page.viewportSize()?.width === 1920 ? 'light' : 'dark';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const dialog = page.locator('dialog');
  const tool = dialog
    .locator('[data-ui="gallery.videoReview.editingTools"]')
    .getByRole('button', { name: label('gallery.videoReview.transitionMode'), exact: true });
  const block = dialog.locator('[data-edit-kind="transition"]');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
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
    const toolGroup = dialog.locator('[data-ui="gallery.videoReview.editingTools"]');
    await toolGroup.evaluate((node) => {
      const fieldset = node.closest('fieldset')!;
      const observer = new MutationObserver(() => {
        if (fieldset.disabled) node.setAttribute('data-split-blocked-tools', '');
      });
      observer.observe(fieldset, { attributeFilter: ['disabled'] });
    });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + blockBox.width / 5, y, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
      .toBeGreaterThan(before + 0.2);
    await expect(block).toHaveAttribute('style', rangeBefore!);
    await expect(block).not.toHaveAttribute('data-drag-edge', 'split');
    await expect(toolGroup).not.toHaveAttribute('data-split-blocked-tools', '');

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

    const scope = settings.getByRole('button', {
      name: label('gallery.videoReview.transitionScope'),
      exact: true,
    });
    const chooseScope = async (key: 'transitionScopeScene' | 'transitionScopeVideo') => {
      await scope.click();
      const option = label(`gallery.videoReview.${key}`);
      await page.getByRole('option', { name: option, exact: true }).click();
      await expect(scope).toContainText(option);
      await expect(scope).toBeEnabled();
    };
    await expect(scope).toContainText(label('gallery.videoReview.transitionScopeScene'));
    await chooseScope('transitionScopeVideo');
    const beforeField = settings.getByRole('textbox', {
      name: label('gallery.videoReview.cutTransitionBefore'),
      exact: true,
    });
    const afterField = settings.getByRole('textbox', {
      name: label('gallery.videoReview.cutTransitionAfter'),
      exact: true,
    });
    await expect
      .poll(async () => Number(await beforeField.inputValue()))
      .toBeGreaterThan(before + 0.2);
    const duration = Number(await beforeField.inputValue()) + Number(await afterField.inputValue());
    await beforeField.fill('0.6');
    await beforeField.press('Enter');
    await expect
      .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
      .toBeCloseTo(0.6, 2);
    await expect
      .poll(async () => Number(await afterField.inputValue()))
      .toBeCloseTo(duration - 0.6, 2);

    const editBox = (await block.boundingBox())!;
    const bodyX = editBox.x + editBox.width * 0.65;
    const bodyY = editBox.y + editBox.height / 2;
    await page.mouse.move(bodyX, bodyY);
    await page.mouse.down();
    await page.mouse.move(bodyX + editBox.width / 2, bodyY, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
      .toBeGreaterThan(1.1);
    await expect.poll(async () => Number(await beforeField.inputValue())).toBeCloseTo(0.6, 2);
    const split = await handle.getAttribute('aria-valuenow');
    const movedBox = (await block.boundingBox())!;
    await block
      .getByRole('button', { name: label('gallery.videoReview.resizeEnd') })
      .press('ArrowRight');
    await expect
      .poll(async () => (await block.boundingBox())!.width)
      .toBeGreaterThan(movedBox.width);
    await expect(handle).toHaveAttribute('aria-valuenow', split!);
    await expect
      .poll(() => block.evaluate((node) => getComputedStyle(node).backgroundColor))
      .toMatch(/^color\(srgb /);
    await page.screenshot({ path: info.outputPath('standalone-transition.png'), fullPage: false });

    await dialog.getByRole('button', { name: label('common.actions.close'), exact: true }).click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page.locator('button.gallery-preview-related[title="beta-v1.webm"]').click();
    await expect(block).toHaveCount(1);
    await expect(handle).toHaveAttribute('aria-valuenow', split!);
    await block.getByRole('button', { name: /^Transition ·/ }).click();
    await expect(scope).toContainText(label('gallery.videoReview.transitionScopeVideo'));
    const button = (key: Parameters<typeof label>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await button('gallery.videoReview.advancedEditing').click();
    await dialog.getByRole('tab', { name: 'Window header', exact: true }).click();
    const browserHeader = button('windowHeader.browser');
    if (await browserHeader.count()) await browserHeader.click();
    else {
      await button('windowHeader.type').click();
      await page.getByRole('option', { name: label('windowHeader.browser'), exact: true }).click();
    }
    await dialog.getByRole('tab', { name: 'Background', exact: true }).click();
    const solid = button('gallery.videoReview.backgroundSolid');
    if (await solid.count()) await solid.click();
    else {
      await button('gallery.videoReview.background').click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
        .click();
    }
    await dialog.locator('[data-ui="gallery.videoReview.gradientPresets"] button').first().click();
    const padding = dialog.getByRole('textbox', {
      name: label('gallery.videoReview.backgroundPadding'),
      exact: true,
    });
    await padding.fill('12');
    await padding.press('Enter');
    await block.getByRole('button', { name: /^Transition ·/ }).click();
    await expect(scope).toContainText(label('gallery.videoReview.transitionScopeVideo'));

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
    const readPixel = (x: number, y: number) =>
      front.evaluate(
        (canvas: HTMLCanvasElement, point) => {
          const copy = document.createElement('canvas');
          copy.width = copy.height = 1;
          const context = copy.getContext('2d')!;
          context.drawImage(
            canvas,
            Math.floor(canvas.width * point.x),
            Math.floor(canvas.height * point.y),
            1,
            1,
            0,
            0,
            1,
            1
          );
          return Math.max(...context.getImageData(0, 0, 1, 1).data.slice(0, 3));
        },
        { x, y }
      );
    await expect.poll(() => readPixel(0.5, 0.6)).toBeLessThan(20);
    await expect.poll(() => readPixel(0.025, 0.4)).toBeGreaterThan(35);
    await chooseScope('transitionScopeScene');
    await expect.poll(() => readPixel(0.025, 0.4)).toBeLessThan(20);
    await expect.poll(() => readPixel(0.5, 0.11)).toBeLessThan(20);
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
          return { duration: video.duration, atSeam: await sample(seam), outside: await sample(5) };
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

test('drags a standalone transition over a cut and across a freeze without changing its source duration', async ({
  page,
}, info) => {
  const host = await startHostServer();
  const theme = page.viewportSize()?.width === 1920 ? 'light' : 'dark';
  const dialog = page.locator('dialog');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: translate(key, 'en'), exact: true });
  const lane = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
  const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
  const transition = lane.locator('[data-edit-kind="transition"]');
  const cut = lane.locator('[data-ui="gallery.videoReview.editBlock"]:not([data-edit-kind])');
  const freeze = lane.locator('[data-ui="gallery.videoReview.freezeBlock"]');
  const coordinate = async (time: number) => {
    const box = (await ruler.boundingBox())!;
    const duration = Number(await plane.getAttribute('aria-valuemax'));
    return { x: box.x + (box.width * time) / duration, y: box.y + 8 };
  };
  const startOf = async (block: typeof transition) =>
    Number(await block.getAttribute('data-review-snap-start'));
  const dragTo = async (time: number, checkDraft?: () => Promise<void>) => {
    await transition.scrollIntoViewIfNeeded();
    const box = (await transition.boundingBox())!;
    const left = await coordinate(await startOf(transition));
    const right = await coordinate(time);
    const x = box.x + box.width * 0.25;
    const y = box.y + box.height / 2;
    await page.keyboard.down('Alt');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + right.x - left.x, y, { steps: 10 });
    await checkDraft?.();
    await page.mouse.up();
    await page.keyboard.up('Alt');
  };
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.transitionMode').click();
    await expect(transition).toHaveCount(1);
    const selectStart = await coordinate(4);
    const selectEnd = await coordinate(6);
    await page.mouse.move(selectStart.x, selectStart.y);
    await page.mouse.down();
    await page.mouse.move(selectEnd.x, selectEnd.y, { steps: 8 });
    await page.mouse.up();
    await button('gallery.videoReview.cutMode').click();
    await expect(cut).toHaveCount(1);
    const cutStart = await startOf(cut);
    await dragTo(cutStart);
    await expect.poll(() => startOf(transition)).toBeCloseTo(cutStart, 1);
    await expect.poll(() => startOf(cut)).toBe(cutStart);
    await page.screenshot({ path: info.outputPath('transition-on-cut.png'), fullPage: false });

    await button('gallery.videoReview.advancedEditing').click();
    await button('gallery.videoReview.sourceVideo').click();
    const holdAt = await coordinate(8);
    await page.mouse.click(holdAt.x, holdAt.y);
    await button('gallery.videoReview.freezeFrame').click();
    await expect(freeze).toHaveCount(1);
    const freezeStart = await startOf(freeze);
    await dragTo(freezeStart - 1, async () => {
      await expect(transition).toHaveCSS('clip-path', /polygon/);
    });
    await expect.poll(() => startOf(transition)).toBeCloseTo(freezeStart - 1, 1);
    await expect(transition).toHaveCSS('clip-path', /polygon/);
    await expect
      .poll(async () => {
        const end = Number(await transition.getAttribute('data-review-snap-end'));
        const freezeEnd = Number(await freeze.getAttribute('data-review-snap-end'));
        return end - (await startOf(transition)) - (freezeEnd - freezeStart);
      })
      .toBeCloseTo(2, 1);
    await expect.poll(() => startOf(cut)).toBe(cutStart);
    await page.screenshot({ path: info.outputPath('transition-over-freeze.png'), fullPage: false });
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
