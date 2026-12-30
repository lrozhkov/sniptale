import { expect, test, type Page } from '@playwright/test';
import { applyHarnessBootstrap, EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';

const variants = [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
] as const;

const renderedImage = (page: Page) =>
  page.evaluate(() => window.__sniptaleEditorHarness!.renderImage());

for (const { width, height, locale, theme } of variants) {
  test(`image layer adjustments and filter catalog at ${width}×${height}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      await page.setViewportSize({ width, height });
      await applyHarnessBootstrap(page, {
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': theme,
        },
      });
      await page.addInitScript(
        (language) => localStorage.setItem('sniptale-locale-preference', language),
        locale
      );
      await page.addInitScript(
        (scale) => {
          const canvas = document.createElement('canvas');
          canvas.width = 320 * scale;
          canvas.height = 180 * scale;
          const context = canvas.getContext('2d')!;
          context.scale(scale, scale);
          context.fillStyle = '#527bb0';
          context.fillRect(0, 0, 320, 180);
          context.fillStyle = '#f9d874';
          context.fillRect(36, 20, 200, 125);
          window.__sniptaleHarnessBootstrap = {
            ...window.__sniptaleHarnessBootstrap,
            editorBootstrapPayload: { dataUrl: canvas.toDataURL(), title: 'Layer filters' },
          };
        },
        width === 1920 ? 6 : 1
      );
      await page.goto(`${host.origin}${EDITOR_HARNESS_PATH}?theme=${theme}`);
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      const ui = (value: string) => page.locator(`[data-ui="${value}"]`);
      await expect
        .poll(() => page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length))
        .toBeGreaterThan(0);
      await ui('editor.floating.layers.mode.layers').click();
      await page
        .getByRole('button', { name: label('editor.toolbar.unlockLayer'), exact: true })
        .click();
      await page
        .getByRole('button', { name: label('editor.runtime.sourceImage'), exact: true })
        .hover();
      const topToolbar = ui('editor.floating.view-controls');
      const layersPanel = ui('editor.floating.layers-panel');
      const toolbarStyles = () =>
        topToolbar.evaluate((element) => {
          const styles = getComputedStyle(element);
          return {
            width: styles.width,
            height: styles.height,
            padding: styles.padding,
            border: styles.borderTopWidth,
          };
        });
      const toolbarBefore = await toolbarStyles();
      expect(toolbarBefore.padding).toBe('6px');
      expect(toolbarBefore.border).toBe('1px');
      await ui('editor.layers.image-settings').first().click();

      const panel = ui('editor.floating.layer-effects-panel');
      const parentBack = ui('editor.floating.layer-effects-panel.back');
      await expect(parentBack).toBeVisible();
      const parentHeader = panel.locator('.layer-effects-panel-back');
      await expect(parentHeader).toHaveCSS('height', '40px');
      await expect(parentBack).toHaveCSS('height', '32px');
      const layerName = ui('editor.floating.layer-effects-panel.name');
      await expect(layerName).toHaveText(label('editor.runtime.sourceImage'));
      await expect(layerName).toBeVisible();
      const layerTitleLeft = (await layerName.boundingBox())!.x;
      const blend = panel.getByLabel(label('editor.layerEffects.blendMode'), { exact: true });
      const opacity = panel.getByRole('textbox', {
        name: label('editor.raster.opacity'),
        exact: true,
      });
      await expect(blend).toBeInViewport();
      await expect(opacity).toBeInViewport();
      const blendBox = (await blend.boundingBox())!;
      const opacityBox = (await opacity.boundingBox())!;
      expect(blendBox.x + blendBox.width).toBeLessThan(opacityBox.x);
      expect(Math.round(blendBox.y + blendBox.height / 2)).toBe(
        Math.round(opacityBox.y + opacityBox.height / 2)
      );
      await expect(blend).toContainText(label('editor.layerEffects.blend.source-over'));
      const history = () =>
        page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex);
      const originalIndex = await history();
      await blend.click();
      const difference = page.getByRole('option', {
        name: label('editor.layerEffects.blend.difference'),
        exact: true,
      });
      await difference.hover();
      await page.keyboard.press('Escape');
      await expect(difference).toBeHidden();
      expect(await history()).toBe(originalIndex);
      await blend.press('Enter');
      await difference.click();
      await expect(blend).toContainText(label('editor.layerEffects.blend.difference'));
      await expect.poll(history).toBe(originalIndex + 1);
      await opacity.fill('50');
      await opacity.press('Escape');
      await expect(opacity).toHaveValue('100');
      expect(await history()).toBe(originalIndex + 1);
      await opacity.fill('75');
      await opacity.press('Enter');
      await expect.poll(history).toBe(originalIndex + 2);
      await page.screenshot({ path: info.outputPath('blend.png') });
      await opacity.fill('100');
      await opacity.press('Enter');
      await blend.click();
      await page
        .getByRole('option', { name: label('editor.layerEffects.blend.source-over'), exact: true })
        .click();
      await expect.poll(history).toBe(originalIndex + 4);
      const modeNames =
        locale === 'ru'
          ? ['Коррекция', 'Геометрия', 'Фильтры']
          : ['Adjustments', 'Transform', 'Filters'];
      const modes = panel.getByRole('group', {
        name: label('editor.toolbar.layerEffectsTitle'),
        exact: true,
      });
      await expect(modes.getByRole('button')).toHaveText(modeNames);
      for (const name of modeNames) {
        const mode = modes.getByRole('button', { name, exact: true });
        await expect(mode.locator('[aria-hidden="true"] svg')).toBeVisible();
        const text = mode.getByText(name, { exact: true });
        await expect(text).toBeVisible();
        expect(await text.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
          true
        );
      }
      await expect.poll(toolbarStyles).toEqual(toolbarBefore);
      await modes.getByRole('button', { name: modeNames[1], exact: true }).click();
      const widthField = panel.getByRole('textbox', {
        name: label('editor.compact.widthDimension'),
      });
      const heightField = panel.getByRole('textbox', {
        name: label('editor.compact.heightDimension'),
      });
      const lock = panel.getByRole('button', { name: label('editor.compact.keepAspectRatio') });
      await expect(widthField).toBeVisible();
      const [widthBox, lockBox, heightBox] = await Promise.all([
        widthField.boundingBox(),
        lock.boundingBox(),
        heightField.boundingBox(),
      ]);
      expect(widthBox!.x).toBeLessThan(lockBox!.x);
      expect(heightBox!.x).toBeLessThan(lockBox!.x);
      expect(lockBox!.y).toBeGreaterThan(widthBox!.y);
      expect(lockBox!.y).toBeLessThan(heightBox!.y);
      await page.screenshot({ path: info.outputPath('transform.png') });
      await modes.getByRole('button', { name: modeNames[0], exact: true }).click();
      const brightness = panel.getByRole('slider', {
        name: label('editor.layerEffects.brightness'),
      });
      await expect(brightness).toBeVisible();
      const contrast = panel.getByRole('slider', { name: label('editor.layerEffects.contrast') });
      await expect(contrast).toBeVisible();
      const original = await renderedImage(page);
      await contrast.press('PageUp');
      await expect.poll(() => renderedImage(page)).not.toBe(original);
      const toned = await renderedImage(page);
      await brightness.press('PageUp');
      await expect.poll(() => renderedImage(page)).not.toBe(toned);
      const adjusted = await renderedImage(page);
      await page.screenshot({ path: info.outputPath('adjustments.png'), fullPage: false });

      await panel
        .getByRole('button', { name: label('editor.toolbar.layerEffectsFilters'), exact: true })
        .click();
      const add = panel.getByRole('button', {
        name: label('videoEditor.sidebar.sourceFiltersAdd'),
        exact: true,
      });
      const drawer = panel.locator('.review-preset-drawer');
      const search = drawer.getByRole('searchbox', {
        name: label('gallery.videoReview.presetDrawerSearch'),
      });
      const opened = async (name: string) => {
        await add.click();
        await expect(search).toBeFocused();
        await expect(parentBack).toBeHidden();
        await expect(layerName).toBeHidden();
        await search.fill(name);
        await drawer.getByRole('button', { name, exact: true }).click();
      };
      const apply = drawer
        .locator('footer')
        .getByRole('button', { name: label('common.actions.add') });
      const vignette = label('editor.layerEffects.vignette');
      const liveImage = () =>
        page
          .locator('[data-ui="editor.canvas.layer"] canvas.lower-canvas')
          .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      await add.click();
      await expect(drawer).toHaveCSS('animation-name', 'review-preset-enter');
      const invert = label('editor.layerEffects.invert');
      await search.fill(invert);
      const poster = drawer.getByRole('button', { name: invert, exact: true }).locator('img');
      await expect
        .poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0);
      await search.press('Escape');
      await expect(drawer).toBeHidden();
      const acceptedPreview = await liveImage();
      await opened(vignette);
      await expect.poll(liveImage).not.toBe(acceptedPreview);
      await expect.poll(() => renderedImage(page)).toBe(adjusted);
      await expect
        .poll(async () => {
          const [sheet, layers, details] = await Promise.all([
            drawer.boundingBox(),
            layersPanel.boundingBox(),
            panel.boundingBox(),
          ]);
          return sheet && layers && details
            ? Math.max(
                Math.abs(sheet.y - details.y),
                Math.abs(sheet.y + sheet.height - layers.y - layers.height)
              )
            : Infinity;
        })
        .toBeLessThanOrEqual(1);
      const drawerHeader = drawer.locator('header');
      await expect(drawerHeader).toHaveCSS('height', '40px');
      await expect(drawerHeader.getByRole('button')).toHaveCSS('height', '32px');
      const drawerTitle = await drawerHeader.getByRole('heading').boundingBox();
      expect(Math.abs(drawerTitle!.x - layerTitleLeft)).toBeLessThanOrEqual(1);
      const option = drawer.getByRole('button', { name: vignette, exact: true });
      const [searchBox, optionBox] = await Promise.all([
        drawer.locator('.sniptale-inspector-search').boundingBox(),
        option.boundingBox(),
      ]);
      expect(Math.abs(searchBox!.x - optionBox!.x)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('filter-catalog.png'), fullPage: false });
      await drawer
        .locator('header')
        .getByRole('button', { name: label('common.actions.cancel') })
        .click();
      await expect(drawer).toBeHidden();
      await expect(parentBack).toBeVisible();
      await expect(add).toBeFocused();
      await expect.poll(liveImage).toBe(acceptedPreview);
      await expect(panel.locator('[data-layer-filter]')).toHaveCount(0);

      await add.click();
      await expect(search).toBeFocused();
      await search.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(parentBack).toBeVisible();
      await expect(add).toBeFocused();

      await opened(vignette);
      await apply.click();
      await expect(parentBack).toBeVisible();
      const stage = panel.locator('[data-layer-filter="vignette"]');
      await expect(stage).toBeVisible();
      await expect.poll(() => renderedImage(page)).not.toBe(adjusted);
      const vignetteImage = await renderedImage(page);
      await expect(
        stage.getByRole('slider', { name: label('videoEditor.sidebar.sourceFiltersAmount') })
      ).toBeVisible();
      const toggle = stage.getByRole('switch');
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect.poll(() => renderedImage(page)).toBe(adjusted);
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect.poll(() => renderedImage(page)).toBe(vignetteImage);

      await opened(label('editor.layerEffects.sepia'));
      await apply.click();
      const filterIds = () =>
        panel
          .locator('[data-layer-filter]')
          .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-layer-filter')));
      await expect.poll(filterIds).toEqual(['vignette', 'sepia']);
      await stage
        .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersDown') })
        .click();
      await expect.poll(filterIds).toEqual(['sepia', 'vignette']);
      await stage.locator('summary').filter({ hasText: vignette }).click();
      const amount = stage.getByRole('slider', {
        name: label('videoEditor.sidebar.sourceFiltersAmount'),
      });
      const beforeEdit = await renderedImage(page);
      await amount.press('End');
      await expect.poll(() => renderedImage(page)).not.toBe(beforeEdit);
      await expect.poll(filterIds).toEqual(['sepia', 'vignette']);
      await page.screenshot({ path: info.outputPath('added-filters.png'), fullPage: false });

      const saved = await renderedImage(page);
      await ui('editor.floating.tool-rail.history.undo').click();
      await expect.poll(() => renderedImage(page)).toBe(beforeEdit);
      await ui('editor.floating.tool-rail.history.redo').click();
      await expect.poll(() => renderedImage(page)).toBe(saved);
      await page.evaluate(async () => {
        const editor = window.__sniptaleEditorHarness!;
        await editor.loadDocument(editor.exportDocument());
      });
      await expect.poll(() => renderedImage(page)).toBe(saved);
      await page
        .getByRole('button', { name: label('editor.runtime.sourceImage'), exact: true })
        .hover();
      await ui('editor.layers.image-settings').first().click();
      await panel
        .getByRole('button', { name: label('editor.toolbar.layerEffectsFilters'), exact: true })
        .click();
      await expect.poll(filterIds).toEqual(['sepia', 'vignette']);
      await panel
        .locator('[data-layer-filter="sepia"]')
        .getByRole('button', { name: label('editor.toolbar.layerEffectsRemove') })
        .click();
      await expect.poll(filterIds).toEqual(['vignette']);
      const beforeBake = await renderedImage(page);
      const sourceBeforeBake = await page.evaluate(
        () => window.__sniptaleEditorHarness!.exportDocument().sourceImageData
      );
      const bake = panel.getByRole('button', { name: label('editor.layerEffects.bakeEffects') });
      await bake.click();
      await expect.poll(filterIds).toEqual([]);
      await expect.poll(() => renderedImage(page)).toBe(beforeBake);
      const baked = await page.evaluate(() => window.__sniptaleEditorHarness!.exportDocument());
      expect(baked.canvasJson).toContain(
        `"sniptaleRasterOriginalData":${JSON.stringify(baked.sourceImageData)}`
      );
      await ui('editor.floating.tool-rail.history.undo').click();
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness!.exportDocument().canvasJson)
        )
        .toContain('"id":"vignette"');
      await expect.poll(() => renderedImage(page)).toBe(beforeBake);
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness!.exportDocument().sourceImageData)
        )
        .toBe(sourceBeforeBake);
    } finally {
      host.server.close();
    }
  });
}
