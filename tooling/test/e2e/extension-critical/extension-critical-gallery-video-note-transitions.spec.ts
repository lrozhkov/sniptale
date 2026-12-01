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
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    const field = dialog.getByRole('textbox', {
      name: label('gallery.videoReview.commentText'),
      exact: true,
    });
    const rows = dialog.locator('.review-inspector-list > li');
    const addComment = dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]');
    const openNewNote = async () => {
      if (!(await addComment.isVisible())) {
        await button('gallery.videoReview.comments').click();
      }
      await addComment.click();
    };
    const closeReview = async () => {
      const close = button('common.actions.close');
      if (await close.isVisible()) {
        await close.click();
      } else {
        await button('gallery.videoReview.moreActions').click();
        await page
          .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
          .click();
      }
      await expect(dialog).toHaveCount(0);
    };
    const reopenReview = async () => {
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await page
        .getByRole('dialog', { name: 'beta-v1.webm', exact: true })
        .getByRole('button', { name: /^beta-v1\.webm / })
        .click();
    };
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
      await openNewNote();
      await field.fill('Existing note');
      await button('gallery.videoReview.save').click();
      await openNewNote();
      await field.fill('Automatic note');
      await page.keyboard.press('Tab');
      await expect(field).toBeVisible();
      const existingRow = rows.filter({ hasText: 'Existing note' });
      await existingRow.hover();
      await existingRow
        .getByRole('button', { name: label('gallery.videoReview.editComment'), exact: true })
        .click();
      await expect(rows).toHaveCount(2);
      await expect(field).toHaveValue('Existing note');
      await button('gallery.videoReview.discard').click();
      await button('gallery.videoReview.advancedEditing').click();
      await openNewNote();
      await field.fill('Before Scene');
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await expect(field).toHaveCount(0);
      const canvasTab = dialog.getByRole('tab', {
        name: label('gallery.videoReview.canvas'),
        exact: true,
      });
      await canvasTab.click();
      await expect(canvasTab).toHaveAttribute('aria-selected', 'true');
      await expect(dialog.locator('[data-ui="gallery.videoReview.canvasSettings"]')).toBeVisible();
      await openNewNote();
      await field.fill('Before Export');
      await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.exportSection"]')).toBeVisible();
      await expect(field).toHaveCount(0);
      await openNewNote();
      await field.fill('Before keyboard seek');
      await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').focus();
      await page.keyboard.press('End');
      await expect(field).toHaveCount(0);
      await openNewNote();
      await field.fill('Before Back');
      await closeReview();
      await reopenReview();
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
      await openNewNote();
      await field.fill('   ');
      await closeReview();
      await reopenReview();
      await button('gallery.videoReview.comments').click();
      await expect(rows).toHaveCount(6);
      await closeReview();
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
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
      .click();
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
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    const fade = drawer.getByRole('button', {
      name: label('gallery.videoReview.cutFadeColor'),
      exact: true,
    });
    await select.click();
    const search = drawer.getByRole('searchbox');
    await expect(search).toBeFocused();
    await search.press('F6');
    await expect
      .poll(() =>
        dialog
          .locator('[data-ui="gallery.videoReview.previewFrame"]')
          .evaluate((node) => node.contains(document.activeElement))
      )
      .toBe(true);
    await page.keyboard.press('F6');
    await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeFocused();
    await page.keyboard.press('F6');
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(select).toContainText(label('gallery.videoReview.cutDissolve'));
    await select.click();
    await expect(search).toBeFocused();
    await expect(drawer.locator('.review-preset-reel')).toHaveCount(0);
    const grid = drawer.locator('.review-preset-grid');
    const firstCard = grid.locator('.review-preset-card').first();
    const categoryKey = label('gallery.videoReview.presetDrawerCategories');
    const toggle = drawer.getByRole('button', { name: categoryKey, exact: true });
    const favorites = drawer.getByRole('button', {
      name: label('gallery.videoReview.presetDrawerFavorites'),
      exact: true,
    });
    const checkEdges = async () => {
      const offsets = await drawer.evaluate((node) => {
        const search = node.querySelector('.sniptale-inspector-search')!.getBoundingClientRect();
        const last = node.querySelector('.review-preset-tool:last-child')!.getBoundingClientRect();
        const grid = node.querySelector('.review-preset-grid')!.getBoundingClientRect();
        return [Math.abs(grid.left - search.left), Math.abs(grid.right - last.right)];
      });
      expect(Math.max(...offsets)).toBeLessThanOrEqual(2);
    };
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await checkEdges();
    await fade.hover();
    await fade
      .locator('..')
      .getByRole('button', {
        name: label('gallery.videoReview.presetDrawerFavorite').replace(
          '{name}',
          label('gallery.videoReview.cutFadeColor')
        ),
        exact: true,
      })
      .click();
    await toggle.click();
    const categories = drawer.getByRole('group', {
      name: label('gallery.videoReview.presetDrawerCategories'),
    });
    const gap = async (upper: typeof grid, lower: typeof grid) => {
      const a = (await upper.boundingBox())!;
      const b = (await lower.boundingBox())!;
      return Math.abs(b.y - a.y - a.height - 8);
    };
    await expect
      .poll(() =>
        gap(
          drawer.locator('.review-preset-header'),
          drawer.locator('.review-preset-tools').locator('button').first()
        )
      )
      .toBeLessThanOrEqual(2);
    await expect.poll(() => gap(categories, firstCard)).toBeLessThanOrEqual(2);
    await expect(drawer.locator('.review-preset-apply')).toHaveCSS('cursor', 'pointer');

    const wipes = categories.getByRole('button', {
      name: label('gallery.videoReview.presetDrawerGroupWipe'),
      exact: true,
    });
    await wipes.click();
    await expect(wipes).toHaveAttribute('aria-pressed', 'true');
    await expect(fade).toHaveCount(0);
    await search.fill('ApertureWipe');
    await expect(drawer.locator('[data-preset-value="ApertureWipe"]')).toBeVisible();
    await expect(drawer.locator('.review-preset-count')).toHaveText('1');
    await checkEdges();
    await search.clear();
    await favorites.click();
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(categories).toBeHidden();
    await expect(fade).toBeVisible();
    await expect(drawer.locator('.review-preset-count')).toHaveText('1');
    await favorites.click();
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(
      categories.getByRole('button', {
        name: label('gallery.videoReview.presetDrawerAll'),
        exact: true,
      })
    ).toHaveAttribute('aria-pressed', 'true');
    const categoryBounds = (await categories.boundingBox())!;
    const gridBounds = (await grid.boundingBox())!;
    expect(Math.abs(categoryBounds.x - gridBounds.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(categoryBounds.width - gridBounds.width)).toBeLessThanOrEqual(2);
    await toggle.click();
    await expect(fade).toBeVisible();
    await fade.hover();
    await expect(fade.locator('.review-preset-reel[data-ready]')).toBeVisible();
    await page.screenshot({
      path: info.outputPath('transition-drawer.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await fade.click();
    await drawer.getByRole('button', { name: label('common.actions.cancel'), exact: true }).click();
    await expect(select).toBeFocused();
    await expect(select).not.toContainText(label('gallery.videoReview.cutFadeColor'));
    await select.click();
    await fade.click();
    await drawer
      .locator('header')
      .getByRole('button', { name: label('gallery.videoReview.presetDrawerApply'), exact: true })
      .click();
    await expect(drawer).toBeHidden();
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

    await dialog
      .getByRole('button', { name: label('gallery.videoReview.moreActions'), exact: true })
      .click();
    await page.getByRole('menuitem', { name: label('common.actions.close'), exact: true }).click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page.locator('button.gallery-preview-related[title="beta-v1.webm"]').click();
    await expect(block).toHaveCount(1);
    await expect(handle).toHaveAttribute('aria-valuenow', split!);
    await block.getByRole('button', { name: /^Transition ·/ }).click();
    await expect(scope).toContainText(label('gallery.videoReview.transitionScopeVideo'));
    const button = (key: Parameters<typeof label>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await dialog
      .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
      .click();
    await dialog
      .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
      .click();
    const browserHeader = button('windowHeader.browser');
    if (await browserHeader.count()) await browserHeader.click();
    else {
      await button('windowHeader.type').click();
      await page.getByRole('option', { name: label('windowHeader.browser'), exact: true }).click();
    }
    await dialog
      .getByRole('tab', { name: label('gallery.videoReview.background'), exact: true })
      .click();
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

test('keeps the preset drawer aligned when resizing the advanced inspector', async ({
  page,
}, info) => {
  const host = await startHostServer();
  const theme = page.viewportSize()?.width === 1920 ? 'light' : 'dark';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const dialog = page.getByRole('dialog', { name: label('gallery.videoReview.title') });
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
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
      .click();
    const mode = label('gallery.videoReview.transitionMode');
    await dialog
      .locator('[data-ui="gallery.videoReview.editingTools"]')
      .getByRole('button', { name: mode, exact: true })
      .click();
    const transition = dialog
      .locator('[data-ui="gallery.videoReview.cutTransition"]')
      .getByRole('button', { name: mode, exact: true });
    await expect(transition.locator('.review-preset-trigger-frame img')).toBeVisible();
    await expect(transition.locator('.review-preset-trigger-value')).toHaveText(
      label('gallery.videoReview.cutDissolve')
    );
    const transitionBox = (await transition.boundingBox())!;
    const frameBox = (await transition.locator('.review-preset-trigger-frame').boundingBox())!;
    expect(transitionBox.height).toBeGreaterThanOrEqual(68);
    expect(frameBox.x - transitionBox.x).toBeGreaterThanOrEqual(8);
    expect(frameBox.y - transitionBox.y).toBeGreaterThanOrEqual(8);
    await page.screenshot({ path: info.outputPath('transition-selector.png'), fullPage: false });
    const panel = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const inspectorHeader = panel.locator('header').first();
    const inspectorBack = inspectorHeader.locator('button').first();
    const inspectorHeading = inspectorHeader.locator('h2').first();
    const inspectorBackBox = (await inspectorBack.boundingBox())!;
    const inspectorBackIconBox = (await inspectorBack.locator('svg').boundingBox())!;
    const inspectorHeadingBox = (await inspectorHeading.boundingBox())!;
    const inspectorHeadingStyle = await inspectorHeading.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        fontWeight: style.fontWeight,
      };
    });
    const inspectorGap = inspectorHeadingBox.x - (inspectorBackBox.x + inspectorBackBox.width);
    await transition.click();
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    await expect
      .poll(() =>
        drawer.evaluate((node) => {
          const transform = getComputedStyle(node).transform;
          return transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
        })
      )
      .toBe(true);
    const drawerHeader = drawer.locator('.review-preset-header');
    const drawerApply = drawerHeader.locator('.review-preset-apply');
    const drawerHeading = drawerHeader.locator('h2');
    const drawerApplyBox = (await drawerApply.boundingBox())!;
    const drawerApplyIconBox = (await drawerApply.locator('svg').boundingBox())!;
    const drawerHeadingBox = (await drawerHeading.boundingBox())!;
    const drawerHeadingStyle = await drawerHeading.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        fontWeight: style.fontWeight,
      };
    });
    const drawerGap = drawerHeadingBox.x - (drawerApplyBox.x + drawerApplyBox.width);
    expect(Math.abs(drawerApplyBox.x - inspectorBackBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerApplyBox.y - inspectorBackBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerApplyBox.width - inspectorBackBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerApplyBox.height - inspectorBackBox.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerApplyIconBox.width - inspectorBackIconBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerApplyIconBox.height - inspectorBackIconBox.height)).toBeLessThanOrEqual(
      1
    );
    expect(Math.abs(drawerHeadingBox.x - inspectorHeadingBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerHeadingBox.y - inspectorHeadingBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(drawerGap - inspectorGap)).toBeLessThanOrEqual(1);
    expect(drawerHeadingStyle).toEqual(inspectorHeadingStyle);
    const grid = drawer.locator('.review-preset-grid');
    const firstCard = grid.locator('.review-preset-card').first();
    const resize = panel.locator('[data-review-panel-resize="inspector"]');
    const columns = () =>
      grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    const checkDrawerWidth = async () => {
      const drawerWidth = (await drawer.boundingBox())!.width;
      const panelWidth = (await panel.boundingBox())!.width;
      expect(Math.abs(panelWidth - drawerWidth)).toBeLessThanOrEqual(2);
      expect(
        await drawer
          .locator('.review-preset-scroll')
          .evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
    };
    await expect.poll(columns).toBe(2);
    await checkDrawerWidth();
    const firstPreview = (await firstCard.locator('.review-preset-sample').boundingBox())!;
    const firstLabel = (await firstCard.locator('.review-preset-card-label').boundingBox())!;
    const firstStar = (await firstCard.locator('..').locator('.review-preset-star').boundingBox())!;
    expect(firstStar.y).toBeGreaterThanOrEqual(firstPreview.y + firstPreview.height);
    expect(
      Math.abs(firstStar.y + firstStar.height / 2 - firstLabel.y - firstLabel.height / 2)
    ).toBeLessThanOrEqual(2);
    for (const width of [523, 524, 525]) {
      const handle = (await resize.boundingBox())!;
      const current = Number(await resize.getAttribute('aria-valuenow'));
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + current - width, y, { steps: 4 });
      await page.mouse.up();
      await expect(resize).toHaveAttribute('aria-valuenow', String(width));
      await checkDrawerWidth();
    }
    await resize.press('End');
    await expect.poll(columns).toBeGreaterThanOrEqual(4);
    await checkDrawerWidth();
    await page.screenshot({
      path: info.outputPath('transition-drawer-wide.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await firstCard.press('ArrowDown');
    await expect(grid.locator('.review-preset-card').nth(await columns())).toBeFocused();
    if (page.viewportSize()!.width === 1280) {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ ...viewport, width: 1200 });
      await checkDrawerWidth();
      await expect(
        drawer.getByRole('button', { name: label('common.actions.cancel'), exact: true })
      ).toBeInViewport();
      await page.setViewportSize(viewport);
    }
    await resize.press('Enter');
    await expect.poll(columns).toBe(2);

    await drawer.getByRole('button', { name: label('common.actions.cancel'), exact: true }).click();
    await expect(drawer).toBeHidden();
    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await dialog
      .getByRole('tab', {
        name: label('videoEditor.sidebar.inspectorGroupStyle'),
        exact: true,
      })
      .click();
    await dialog
      .getByRole('tab', {
        name: label('videoEditor.sidebar.sourceFiltersEnabled'),
        exact: true,
      })
      .click();
    await dialog
      .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersAdd'), exact: true })
      .click();
    await expect(drawer).toHaveAttribute('data-layout', 'list');
    await expect.poll(columns).toBe(1);
    const footer = drawer.locator('footer');
    const footerCancel = footer.getByRole('button', {
      name: label('common.actions.cancel'),
      exact: true,
    });
    const footerApply = footer.getByRole('button', {
      name: label('gallery.videoReview.presetDrawerApply'),
      exact: true,
    });
    await expect(footerApply).toBeDisabled();
    await expect
      .poll(async () => {
        const cancelBox = await footerCancel.boundingBox();
        const applyBox = await footerApply.boundingBox();
        return Boolean(cancelBox && applyBox && applyBox.x >= cancelBox.x + cancelBox.width);
      })
      .toBe(true);
    await drawer
      .getByRole('button', {
        name: label('gallery.videoReview.presetDrawerCategories'),
        exact: true,
      })
      .click();
    await drawer
      .getByRole('button', {
        name: label('gallery.videoReview.presetDrawerGroupLight'),
        exact: true,
      })
      .click();
    await expect(drawer.locator('.review-preset-count')).toHaveText('2');
    const bloom = drawer.getByRole('button', {
      name: label('videoEditor.sidebar.sourceFiltersAddBloom'),
      exact: true,
    });
    await bloom.hover();
    await expect(bloom.locator('.review-preset-reel[data-ready]')).toBeVisible();
    const bloomLabel = bloom.locator('.review-preset-card-label');
    await expect(bloomLabel).toHaveCSS('white-space', 'nowrap');
    await expect(bloomLabel).toHaveCSS('text-overflow', 'ellipsis');
    await bloom.click();
    await expect(footerApply).toBeEnabled();
    const bloomSampleBox = (await bloom.locator('.review-preset-sample').boundingBox())!;
    const bloomCheckBox = (await bloom.locator('.review-preset-check').boundingBox())!;
    expect(bloomCheckBox.x).toBeGreaterThanOrEqual(bloomSampleBox.x);
    expect(bloomCheckBox.x + bloomCheckBox.width).toBeLessThanOrEqual(
      bloomSampleBox.x + bloomSampleBox.width
    );
    expect(bloomCheckBox.y).toBeGreaterThanOrEqual(bloomSampleBox.y);
    expect(bloomCheckBox.y + bloomCheckBox.height).toBeLessThanOrEqual(
      bloomSampleBox.y + bloomSampleBox.height
    );
    await page.screenshot({ path: info.outputPath('source-filter-catalog.png'), fullPage: false });
    await footerApply.click();
    await expect(drawer).toBeHidden();
    const filters = dialog.locator('[data-ui="shared.ui.source-image-filter-fields"]');
    const filterName = label('videoEditor.sidebar.sourceFiltersBloom');
    const stage = filters.getByRole('button', { name: filterName, exact: true });
    await expect(stage).toHaveAttribute('aria-expanded', 'false');
    await expect(
      filters.getByRole('switch', {
        name: label('videoEditor.sidebar.sourceFiltersEnabled'),
        exact: true,
      })
    ).toBeVisible();
    const addFilter = filters.getByRole('button', {
      name: label('videoEditor.sidebar.sourceFiltersAdd'),
      exact: true,
    });
    await expect(addFilter).toBeVisible();
    expect(
      Math.abs((await stage.boundingBox())!.x - (await addFilter.boundingBox())!.x)
    ).toBeLessThanOrEqual(1);
    await stage.press('Space');
    await expect(stage).toHaveAttribute('aria-expanded', 'true');
    await page.screenshot({ path: info.outputPath('source-filter-stage.png'), fullPage: false });
    await stage.press('Space');

    const cutLabel = label('gallery.videoReview.cutTransition');
    const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
    const rulerBox = (await ruler.boundingBox())!;
    const duration = Number(
      await dialog
        .locator('[data-ui="gallery.videoReview.timePlane"]')
        .getAttribute('aria-valuemax')
    );
    const x = (time: number) => rulerBox.x + (rulerBox.width * time) / duration;
    const y = rulerBox.y + 8;
    await page.mouse.move(x(3), y);
    await page.mouse.down();
    await page.mouse.move(x(5), y, { steps: 8 });
    await page.mouse.up();
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.cutMode'), exact: true })
      .click();
    const cut = dialog
      .locator('[data-ui="gallery.videoReview.editBlock"]:not([data-edit-kind])')
      .first();
    await cut.getByRole('button', { name: /^Cut ·/ }).click();
    const cutOption = dialog
      .locator('[data-ui="gallery.videoReview.cutTransition"]')
      .getByRole('button', { name: cutLabel, exact: true });
    if (!(await cutOption.isVisible()))
      await dialog.getByRole('tab', { name: cutLabel, exact: true }).click();
    await expect(cutOption).toContainText(label('gallery.videoReview.transitionNone'));
    await cutOption.click();
    await drawer.getByRole('searchbox').fill('CrossZoom');
    await drawer.locator('[data-preset-value="CrossZoom"]').dblclick();
    await expect(drawer).toBeHidden();
    await expect(cutOption).not.toContainText(label('gallery.videoReview.transitionNone'));
    await expect(
      dialog
        .locator('[data-ui="gallery.videoReview.cutTransition"]')
        .getByRole('button', { name: label('gallery.videoReview.transitionScope'), exact: true })
    ).toContainText(label('gallery.videoReview.transitionScopeScene'));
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
    await button('gallery.videoReview.advancedEditing').click();
    await button('gallery.videoReview.sourceVideo').click();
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

    const holdAt = await coordinate(11.5);
    await page.mouse.click(holdAt.x, holdAt.y);
    await button('gallery.videoReview.freezeFrame').click();
    await expect(freeze).toHaveCount(1);
    const freezeStart = await startOf(freeze);
    const originalWidth = (await transition.boundingBox())!.width;
    const checkPlate = async () => {
      const plate = (await transition.boundingBox())!;
      const hold = (await freeze.boundingBox())!;
      expect(Math.abs(plate.width - originalWidth)).toBeLessThan(2);
      expect(plate.y >= hold.y + hold.height || hold.y >= plate.y + plate.height).toBe(true);
      await expect(transition).toHaveCSS('clip-path', 'none');
    };
    await dragTo(freezeStart - 1, checkPlate);
    await expect.poll(() => startOf(transition)).toBeCloseTo(freezeStart - 1, 1);
    await checkPlate();
    await expect(dialog.getByRole('button', { name: 'Autosave: Saved' })).toBeVisible();
    await page.reload();
    await expect.poll(() => startOf(transition)).toBeCloseTo(freezeStart - 1, 1);
    await checkPlate();
    await dragTo(freezeStart + 0.25, checkPlate);
    await expect.poll(() => startOf(transition)).toBeCloseTo(freezeStart + 0.25, 1);
    await checkPlate();
    await expect.poll(() => startOf(cut)).toBe(cutStart);
    const savedStart = await startOf(transition);
    await expect(dialog.getByRole('button', { name: 'Autosave: Saved' })).toBeVisible();
    await page.reload();
    await expect(transition).toHaveCount(1);
    await expect.poll(() => startOf(transition)).toBeCloseTo(savedStart, 2);
    await checkPlate();
    const front = dialog.locator(
      '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
    );
    const brightness = () =>
      front.evaluate((canvas: HTMLCanvasElement) => {
        const copy = document.createElement('canvas');
        copy.width = copy.height = 1;
        const context = copy.getContext('2d')!;
        context.drawImage(canvas, 0, 0, 1, 1);
        const rgba = context.getImageData(0, 0, 1, 1).data;
        return rgba[3] === 255 ? Math.max(...rgba.slice(0, 3)) : -1;
      });
    const beforeTransition = await coordinate(freezeStart + 0.1);
    await ruler.click({
      position: { x: beforeTransition.x - (await ruler.boundingBox())!.x, y: 8 },
    });
    await expect.poll(brightness).toBeGreaterThan(40);
    await page.screenshot({ path: info.outputPath('transition-over-freeze.png'), fullPage: false });
    const rulerBox = (await ruler.boundingBox())!;
    const duration = Number(await plane.getAttribute('aria-valuemax'));
    const plate = (await transition.boundingBox())!;
    const clickedTime = ((plate.x + plate.width / 4 - rulerBox.x) / rulerBox.width) * duration;
    await transition.click({ position: { x: plate.width / 4, y: plate.height / 2 } });
    await expect
      .poll(async () => Number(await plane.getAttribute('aria-valuenow')))
      .toBeCloseTo(clickedTime, 1);
    const settings = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
    const preset = settings.getByRole('button', { name: 'Transition', exact: true });
    if (!(await preset.isVisible()))
      await dialog
        .locator('summary')
        .filter({ hasText: /^Transition$/ })
        .click();
    await preset.click();
    await page
      .locator('[data-ui="gallery.videoReview.presetDrawer"]')
      .getByRole('button', {
        name: translate('gallery.videoReview.cutFadeColor', 'en'),
        exact: true,
      })
      .dblclick();
    const split = Number(await transition.getByRole('slider').getAttribute('aria-valuenow'));
    const seam = await coordinate(split);
    await ruler.click({ position: { x: seam.x - (await ruler.boundingBox())!.x, y: 8 } });
    await expect
      .poll(async () => {
        const rendered = await brightness();
        return rendered < 0 ? Infinity : rendered;
      })
      .toBeLessThan(30);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test('previews and plays ordinary standalone transitions on moving footage', async ({
  page,
}, info) => {
  const host = await startHostServer();
  const dialog = page.locator('dialog');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: translate(key, 'en'), exact: true });
  const tool = dialog
    .locator('[data-ui="gallery.videoReview.editingTools"]')
    .getByRole('button', { name: 'Transition', exact: true });
  const front = dialog.locator(
    '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/Presentation failed|transition.*unavailable|gpu.+overlap/i.test(message.text()))
      errors.push(message.text());
  });
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.advancedEditing').click();
    const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
    const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
    const seek = async (time: number) => {
      const box = (await ruler.boundingBox())!;
      const duration = Number(await plane.getAttribute('aria-valuemax'));
      await ruler.click({ position: { x: (box.width * time) / duration, y: 8 } });
    };
    await seek(2);
    await tool.click();
    await seek(7);
    await tool.click();
    await expect(dialog.locator('[data-edit-kind="transition"]')).toHaveCount(2);
    const settings = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
    const preset = settings.getByRole('button', { name: 'Transition', exact: true });
    if (!(await preset.isVisible()))
      await dialog
        .locator('summary')
        .filter({ hasText: /^Transition$/ })
        .click();
    await preset.click();
    const drawer = page.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    await drawer.getByRole('searchbox').fill('Directional slide');
    await drawer.getByRole('button', { name: 'Directional slide', exact: true }).dblclick();
    await expect(preset).toContainText('Directional slide');

    const annotationTrack = dialog.locator(
      '[data-review-header-track="annotationEffects"] [data-review-track-select]'
    );
    await seek(7);
    await annotationTrack.click();
    for (let count = 1; count <= 3; count++) {
      await button('gallery.videoReview.annotationEffectsAdd').click();
      await dialog
        .locator('[data-ui="gallery.videoReview.presetDrawer"]')
        .getByRole('button', { name: 'Title', exact: true })
        .dblclick();
      await expect(
        dialog.locator(
          '[data-ui="gallery.videoReview.annotationEffectsLane"] [data-annotation-effect-id]'
        )
      ).toHaveCount(count);
    }
    const video = dialog.locator('video').first();
    const failed = dialog.getByText('Could not render preview', { exact: true });
    await dialog.evaluate((node) => {
      new MutationObserver(() => {
        if (node.textContent?.includes('Could not render preview'))
          node.setAttribute('data-test-preview-failed', '');
      }).observe(node, { childList: true, subtree: true, characterData: true });
    });
    for (const time of [2.25, 7.25, 3.25]) {
      await seek(time);
      await expect
        .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
        .toBeCloseTo(time, 1);
      await expect(front).toBeVisible();
      await expect(failed).toHaveCount(0);
      await button('gallery.videoReview.play').click();
      await expect
        .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
        .toBeGreaterThan(time + 0.8);
      await expect(failed).toHaveCount(0);
      await button('gallery.videoReview.pause').click();
    }
    await expect(dialog).not.toHaveAttribute('data-test-preview-failed');
    expect(errors).toEqual([]);
  } finally {
    await info.attach('preview-errors', {
      body: JSON.stringify(errors),
      contentType: 'application/json',
    });
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
