import type { Locator, Page, TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { expectImageEditorToolbarGeometry } from '../support/image-editor-toolbar-geometry';
import { test, expect } from '../support/extension-fixture';
import { createDefaultHighlighterSettings } from '../../../../apps/extension/src/features/highlighter/style/defaults';
import { serializeHighlighterSettings } from '../../../../apps/extension/src/composition/persistence/highlighter/mutation-write';

type Locale = 'ru' | 'en';
type Theme = 'light' | 'dark';
const ui = (page: Page, name: string) => page.locator(`[data-ui="${name}"]`);

test.use({ actionTimeout: 10_000 });

async function openImage(
  page: Page,
  extensionId: string,
  locale: Locale,
  theme: Theme,
  highlighterSettings?: unknown
) {
  const base = `chrome-extension://${extensionId}/apps/extension/src`;
  await page.goto(`${base}/gallery/index.html`);
  await expect(ui(page, 'gallery.page.root')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await chrome.storage.local.get('sniptale-locale-preference'))[
            'sniptale-locale-preference'
          ]
      )
    )
    .toMatch(/^(ru|en)$/);
  await page.evaluate(
    async ({ locale, theme, highlighterSettings }) => {
      localStorage.setItem('sniptale-locale-preference', locale);
      await chrome.storage.local.set({
        'sniptale-locale-preference': locale,
        'sniptale-theme-preference': theme,
      });
      if (highlighterSettings)
        await chrome.storage.sync.set({ sniptale_highlighter_settings: highlighterSettings });
    },
    { locale, theme, highlighterSettings }
  );
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#35609c';
    context.fillRect(0, 0, 960, 540);
    context.fillStyle = '#f4c96e';
    context.fillRect(90, 80, 780, 70);
    context.fillStyle = '#d9e6f3';
    context.fillRect(90, 190, 360, 270);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page.goto(`${base}/editor/index.html`);
  await expect(ui(page, 'editor.start')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'Image design proof.png',
      mimeType: 'image/png',
      buffer: Buffer.from(bytes, 'base64'),
    });
  await expect(ui(page, 'editor.start')).toHaveCount(0);
  await expect(ui(page, 'editor.floating.document-bar.title')).toBeVisible();
  await expect(ui(page, 'editor.floating.layers.mode.layers')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return bytes;
}

test('rasterizes a blurred highlighter frame as transparent decoration and restores its blur on Undo', async ({
  page,
  extensionId,
}, info) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1920, height: 900 });
  const highlighter = createDefaultHighlighterSettings();
  highlighter.catalogCustomized = true;
  highlighter.borderPresets[0] = {
    ...highlighter.borderPresets[0]!,
    customized: true,
    customCss: 'box-shadow: 100px 0 0 #ff0000;',
    inheritCustomCss: true,
  };
  await openImage(page, extensionId, 'en', 'dark', serializeHighlighterSettings(highlighter));
  await ui(page, 'editor.floating.view-controls.show-outside-canvas').click();
  await ui(page, 'content.toolbar.future-frame-style.menu').click();
  const mode = ui(page, 'content.toolbar.future-frame-effects-group').locator(
    '[data-frame-effect="blur"]'
  );
  await mode.click();
  await expect(mode).toHaveAttribute('aria-pressed', 'true');
  const popover = page.locator('.sniptale-frame-settings-popover');
  const showBorder = popover.getByRole('switch', {
    name: translate('content.overlayControls.showBorderTitle', 'en'),
  });
  if ((await showBorder.count()) && (await showBorder.getAttribute('aria-checked')) === 'false')
    await showBorder.click();
  await page.keyboard.press('Escape');
  if ((await mode.getAttribute('aria-pressed')) !== 'true') await mode.click();
  await expect(mode).toHaveAttribute('aria-pressed', 'true');
  const bounds = (await ui(page, 'editor.canvas.document-boundary').boundingBox())!;
  const left = bounds.x + 8;
  const top = bounds.y + bounds.height * 0.25;
  const right = left + bounds.width * 0.3;
  const bottom = top + bounds.height * 0.42;
  const canvas = ui(page, 'editor.canvas.layer').locator('canvas.lower-canvas');
  const readPixel = (x: number, y: number) =>
    canvas.evaluate(
      (element, point) => {
        if (!(element instanceof HTMLCanvasElement)) throw new Error('Expected editor canvas');
        const rect = element.getBoundingClientRect();
        const px = Math.floor(((point.x - rect.left) * element.width) / rect.width);
        const py = Math.floor(((point.y - rect.top) * element.height) / rect.height);
        return [...element.getContext('2d')!.getImageData(px, py, 1, 1).data];
      },
      { x, y }
    );
  const sampleY = (top + bottom) / 2;
  const sampleX = (left + right) / 2;
  const interiorY = [186, 194].map((y) => bounds.y + (bounds.height * y) / 540);
  const interior = await Promise.all(interiorY.map((y) => readPixel(sampleX, y)));
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 4 });
  await page.mouse.up();
  const projection = page.locator('[data-ui="editor.frame-annotation-scene"] > [data-frame-id]');
  await expect(projection).toBeVisible();
  const blurVisible = () =>
    projection.evaluate((node) =>
      [...node.querySelectorAll('div')].some((element) => {
        const filter = getComputedStyle(element).backdropFilter;
        return filter && filter !== 'none';
      })
    );
  await expect.poll(blurVisible).toBe(true);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  const frame = (await projection.boundingBox())!;
  const paintedEdgeX = frame.x + 1;
  const shadowX = frame.x + frame.width + 85;
  expect(paintedEdgeX).toBeLessThan(bounds.x);
  const edge = await readPixel(paintedEdgeX, sampleY);
  const id = await projection.getAttribute('data-frame-id');
  expect(id).toBeTruthy();
  const row = page.locator(`[data-editor-layer-id="${id}"]`);
  await row.hover();
  await row
    .getByRole('button', {
      name: translate('editor.toolbar.layerRasterizeFrameWithoutBackdrop', 'en'),
    })
    .click();
  await expect(ui(page, 'editor.floating.layer-effects-panel')).toBeVisible({ timeout: 45_000 });
  await expect(projection).toHaveCount(0);
  await expect.poll(() => readPixel(paintedEdgeX, sampleY)).not.toEqual(edge);
  expect(await readPixel(shadowX, sampleY)).toEqual([255, 0, 0, 255]);
  const tint = [249, 115, 22];
  for (const [index, y] of interiorY.entries()) {
    const color = await readPixel(sampleX, y);
    for (const [channel, fill] of tint.entries()) {
      const base = interior[index]![channel]!;
      expect(Math.abs(color[channel]! - (base + ((fill - base) * 13) / 255))).toBeLessThanOrEqual(
        2
      );
    }
  }
  await screenshot(page, info, 'frame-raster-without-blur');
  await ui(page, 'editor.floating.tool-rail.history.undo').click();
  await expect.poll(blurVisible).toBe(true);
});

async function screenshot(page: Page, info: TestInfo, name: string) {
  const switches = await page.locator('.sniptale-glass-switch:visible').evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const thumb = node.querySelector('.sniptale-glass-switch-thumb');
      if (!thumb) return [];
      const target = node.getBoundingClientRect(),
        dot = thumb.getBoundingClientRect();
      return [
        {
          label: node.getAttribute('aria-label'),
          delta: Math.abs(target.y + target.height / 2 - dot.y - dot.height / 2),
        },
      ];
    })
  );
  for (const item of switches)
    expect(item.delta, `${name}: ${item.label} thumb center`).toBeLessThanOrEqual(0.5);
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    fullPage: false,
    animations: 'disabled',
  });
}

async function inViewport(target: Locator) {
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 1 });
}

async function chooseMode(page: Page, mode: string) {
  const target = ui(page, `editor.floating.layers.mode.${mode}`);
  await target.click();
  await expect(target).toHaveAttribute('aria-pressed', 'true');
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(
    `image raster filter catalog stays visible ${viewport.name}`,
    { tag: `@release-filter-${viewport.name}` },
    async ({ page, extensionId }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'en', 'light');
      await chooseMode(page, 'layers');
      const layers = ui(page, 'editor.layers.panel-frame');
      await layers.getByRole('button', { name: 'Unlock layer', exact: true }).click();
      await layers.getByRole('button', { name: 'Image design proof.png', exact: true }).hover();
      await ui(page, 'editor.layers.image-settings').click();

      const effects = ui(page, 'editor.floating.layer-effects-panel');
      await effects.getByRole('button', { name: 'Filters', exact: true }).click();
      const addFilter = effects.getByRole('button', { name: 'Add filter', exact: true });
      await addFilter.click();
      const catalog = ui(page, 'gallery.videoReview.presetDrawer');
      const search = catalog.getByRole('searchbox');
      await inViewport(search);
      await search.fill('Sepia');
      const option = catalog.getByRole('button', { name: 'Sepia', exact: true });
      await inViewport(option);
      await option.click();
      const apply = catalog.locator('footer').getByRole('button', { name: 'Add', exact: true });
      await inViewport(apply);
      await screenshot(page, info, 'raster-filter-catalog');
      await apply.click();
      await expect(effects.locator('[data-layer-filter="sepia"]')).toBeVisible();
      await expect(catalog).toHaveCount(0);
    }
  );
}

async function chooseProperty(page: Page, scope: Locator, name: string) {
  const dropdown = scope.locator('button[aria-haspopup="listbox"]');
  if (await dropdown.count()) {
    await dropdown.click();
    const option = page.getByRole('option', { name, exact: true });
    await expect(option).toBeVisible();
    await option.click();
    await expect(dropdown).toHaveAttribute('aria-expanded', 'false');
    await expect(dropdown).toContainText(name);
    return;
  }
  const option = scope.getByRole('button', { name, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
}

async function inspectScene(page: Page, locale: Locale, bytes: string, info: TestInfo) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  await chooseMode(page, 'frame');
  const panel = ui(page, 'editor.frame-panel');
  const kinds = ui(page, 'editor.frame.background-mode');
  const choose = async (key: Parameters<typeof translate>[0]) => {
    await chooseProperty(page, kinds, label(key));
  };
  await choose('editor.scene.backgroundNone');
  await expect(panel.locator('[data-ui="shared.ui.paint-selector.trigger"]')).toHaveCount(0);
  await choose('editor.compact.frameBackgroundModeColor');
  await expect(panel.locator('[data-ui="shared.ui.paint-selector.trigger"]').first()).toBeVisible();
  const numericShell = panel
    .locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
    .first();
  const radius = await numericShell.evaluate((n) =>
    getComputedStyle(n).getPropertyValue('--sniptale-control-radius').trim()
  );
  expect(radius).not.toBe('');
  await expect(numericShell).toHaveCSS('border-radius', radius);
  await screenshot(page, info, 'scene-color');
  await panel.locator('[data-ui="shared.ui.paint-selector.trigger"]').first().click();
  const paint = ui(page, 'shared.ui.paint-selector.popup');
  await paint
    .getByRole('button', { name: label('highlighter.paintPicker.gradient'), exact: true })
    .click();
  await paint
    .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
    .click();
  await expect(ui(page, 'editor.frame.paint-presets')).toBeVisible();
  await screenshot(page, info, 'scene-gradient');
  await choose('editor.compact.frameBackgroundModeImage');
  const picker = ui(page, 'background.image.picker');
  await expect(picker).toBeVisible();
  const tile = picker.locator('button[aria-pressed]').first();
  await tile.click();
  await expectSingleFrame(tile);
  await picker.locator('input[type="file"]').setInputFiles({
    name: 'Background proof.png',
    mimeType: 'image/png',
    buffer: Buffer.from(bytes, 'base64'),
  });
  const clear = panel.getByRole('button', { name: label('editor.scene.clearImage'), exact: true });
  await expect(clear).toBeEnabled();
  await clear.scrollIntoViewIfNeeded();
  await screenshot(page, info, 'scene-image');
  await clear.click();
  await expect(clear).toHaveCount(0);
  await choose('editor.scene.backgroundNone');
}

async function expectSingleFrame(tile: Locator) {
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(tile).toHaveCSS('outline-width', '1px');
  expect(await tile.evaluate((node) => getComputedStyle(node, '::after').boxShadow)).toBe('none');
}

async function inspectBrowserAndSizes(page: Page, locale: Locale, info: TestInfo) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  await chooseMode(page, 'browser-frame');
  const header = ui(page, 'window-header-settings');
  await chooseProperty(
    page,
    header.locator('.sniptale-property-choice').first(),
    label('windowHeader.browser')
  );
  const title = header.getByRole('textbox', { name: label('windowHeader.tabTitle'), exact: true });
  const value =
    locale === 'ru'
      ? 'Подробное название вкладки для проверки ширины'
      : 'A detailed browser tab title for available width';
  await title.fill(value);
  await title.press('Enter');
  await expect(title).toHaveValue(value);
  await title.scrollIntoViewIfNeeded();
  await screenshot(page, info, 'browser-header');
  await chooseMode(page, 'meta');
  const appearance = page
    .locator('summary')
    .filter({ hasText: label('editor.compact.technicalDataTextSettings') });
  const disclosure = appearance.locator('..');
  if (!(await disclosure.evaluate((node) => node.hasAttribute('open')))) await appearance.click();
  await expect(disclosure).toHaveAttribute('open');
  const font = ui(page, 'editor.technical-data.font-row').getByRole('button', {
    name: label('content.toolbar.drawingTextFontSerif'),
    exact: true,
  });
  await font.click();
  await expect(font).toHaveAttribute('aria-pressed', 'true');
  await expect(font.locator('span[style]')).toHaveCSS('font-family', /serif/);
  const field = ui(page, 'editor.technical-data.field-url');
  expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(32);
  await field.click();
  await expect(field).toHaveAttribute('aria-pressed', 'true');
  await expect(field.locator('svg')).toBeVisible();
  await field.click();
  await expect(field).toHaveAttribute('aria-pressed', 'false');
  await screenshot(page, info, 'metadata');
  for (const mode of ['image-size', 'canvas-size']) {
    await chooseMode(page, mode);
    const dimensions = page.locator('[data-size-panel-dimensions]').first();
    await expect(dimensions).toBeVisible();
    const width = dimensions.getByRole('textbox', {
      name: label('editor.compact.widthDimension'),
      exact: true,
    });
    await width.click();
    await expect(width).toBeFocused();
    await width.press('Escape');
    await screenshot(page, info, mode);
  }
}

async function inspectLayers(page: Page, locale: Locale, info: TestInfo) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  await chooseMode(page, 'layers');
  const unlock = page.getByRole('button', {
    name: label('editor.toolbar.unlockLayer'),
    exact: true,
  });
  if (await unlock.count()) await unlock.first().click();
  const sourceName = 'Image design proof.png';
  const source = ui(page, 'editor.layers.panel-frame').getByRole('button', {
    name: sourceName,
    exact: true,
  });
  await source.hover();
  const actions = ui(page, 'editor.layers.expanded-actions').filter({ visible: true });
  await expect(actions).toBeVisible();
  for (const button of await actions.getByRole('button').all()) {
    await expect(button).toHaveCSS('width', '26px');
    await expect(button).toHaveCSS('height', '26px');
  }
  // Keep at least two ordinary glyphs visible beside the admitted hover actions.
  expect(await source.evaluate((node) => node.clientWidth)).toBeGreaterThanOrEqual(32);
  await source.getByText(sourceName, { exact: true }).dblclick();
  const input = page.getByRole('textbox', { name: sourceName, exact: true });
  await expect(input).toBeFocused();
  const name =
    locale === 'ru'
      ? 'Исходное изображение — длинное имя слоя'
      : 'Source image — a long layer name';
  await input.fill(name);
  await input.press('Enter');
  const layer = page.getByRole('button', { name, exact: true });
  await expect(layer).toBeVisible();
  await expect(layer).toHaveAttribute('title', name);
  await layer.hover();
  await ui(page, 'editor.layers.image-settings').first().click();
  await page
    .getByRole('button', { name: label('editor.toolbar.layerEffectsTransformations'), exact: true })
    .click();
  const effects = ui(page, 'editor.floating.layer-effects-panel');
  await expect(effects).toBeVisible();
  const heading = ui(page, 'editor.floating.layer-effects-panel.name');
  await expect(heading).toBeVisible();
  await expect(heading).toHaveText(name);
  await expect(heading).toHaveAttribute('title', name);
  const [titleBox, panelBox] = await Promise.all([heading.boundingBox(), effects.boundingBox()]);
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width);
  await expect(
    effects.getByText(label('editor.layerEffects.selectedLayer'), { exact: true })
  ).toBeHidden();
  await screenshot(page, info, 'layer-effects');
  await ui(page, 'editor.floating.layer-effects-panel.back').click();
  await expect(ui(page, 'editor.floating.layer-effects-panel')).toHaveCount(0);
}

async function inspectDocumentFields(page: Page, locale: Locale, info: TestInfo) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const toolbar = ui(page, 'editor.floating.document-bar.surface');
  const resting = (await toolbar.boundingBox())!;
  const titleTrigger = ui(page, 'editor.floating.document-bar.title');
  await titleTrigger.click();
  const title = page.getByRole('textbox', { name: label('editor.page.renameImage'), exact: true });
  const draft = await title.inputValue();
  const editing = (await toolbar.boundingBox())!;
  const fieldGeometry = await title.evaluate((node) => {
    const css = getComputedStyle(node);
    const parent = node.parentElement!;
    return {
      input: node.getBoundingClientRect().toJSON(),
      parent: parent.getBoundingClientRect().toJSON(),
      display: css.display,
      padding: css.padding,
      minHeight: css.minHeight,
      lineHeight: css.lineHeight,
      border: css.borderWidth,
      fontSize: css.fontSize,
    };
  });
  expect
    .soft(
      Math.abs(editing.height - resting.height),
      JSON.stringify({ resting, editing, fieldGeometry })
    )
    .toBeLessThanOrEqual(1);
  await expect
    .soft(
      page.getByRole('button', {
        name: label('shared.ui.clearField').replace('{field}', label('editor.page.renameImage')),
        exact: true,
      })
    )
    .toHaveCount(0);
  await screenshot(page, info, 'rename-document');
  await title.fill('');
  await expect(title).toBeFocused();
  await title.press('Escape');
  await expect(titleTrigger).toHaveAccessibleName(draft);
  await expect(titleTrigger).toHaveText(draft);
  const autosave = page.locator('[data-ui="autosave-control"] button').first();
  await autosave.click();
  const toggle = page.getByRole('switch', {
    name: label('editor.documentActions.autosaveSwitch'),
    exact: true,
  });
  const mark = toggle.locator('xpath=following-sibling::span');
  await expect(mark.locator('svg')).toHaveCount(1);
  await expect(toggle.locator('..')).toHaveCSS('min-height', '32px');
  const enabled = await toggle.isChecked();
  await toggle.press('Space');
  await expect(toggle).toBeChecked({ checked: !enabled });
  await expect(mark).toHaveCSS('opacity', enabled ? '0' : '1');
  await screenshot(page, info, 'autosave-compact-switch');
  await toggle.press('Space');
  await expect(toggle).toBeChecked({ checked: enabled });
  await toggle.press('Escape');
  await expect(toggle).toHaveCount(0);
  await expect(autosave).toBeFocused();
}

async function inspectCommands(page: Page, locale: Locale, info: TestInfo) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const titleTrigger = ui(page, 'editor.floating.document-bar.title');
  await inspectDocumentFields(page, locale, info);
  await page.keyboard.press('Control+k');
  const palette = ui(page, 'editor.command-palette');
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('option').first()).toBeInViewport();
  await screenshot(page, info, 'command-palette');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await ui(page, 'editor.floating.tool-rail.pencil').click();
  const width = page.locator('[data-ui^="content.toolbar.drawing-options.pencil.width-"]').last();
  await width.click();
  await expect(width).toHaveAttribute('aria-pressed', 'true');
  await expect(width).toHaveAttribute('data-command-property', 'true');
  await expect(width).not.toHaveClass(/sniptale-glass-toolbar-button--active/);
  const color = ui(page, 'content.toolbar.drawing-options.quick-colors').locator('button').last();
  const bounds = await color.boundingBox();
  await color.click();
  await expect(color).toHaveAttribute('aria-pressed', 'true');
  await expect(color).toHaveCSS('box-shadow', 'none');
  await expect(color).toHaveCSS('outline-width', '1px');
  expect(await color.boundingBox()).toEqual(bounds);
  await screenshot(page, info, 'pencil-properties');
  await ui(page, 'editor.floating.tool-rail.select').click();
  await ui(page, 'editor.floating.document-bar.menu-button').click();
  await ui(page, 'editor.floating.document-bar.close-file-button').click();
  const confirm = ui(page, 'editor.floating.document-bar.close-confirm');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: label('common.actions.cancel'), exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(titleTrigger).toBeVisible();
  const previousIds = await page.evaluate(async () =>
    (await chrome.downloads.search({})).map((download) => download.id)
  );
  const save = ui(page, 'editor.floating.document-bar.save-button');
  if (await save.isVisible()) await save.click();
  else {
    await ui(page, 'editor.floating.document-bar.menu-button').click();
    await ui(page, 'editor.floating.document-bar.menu.save-button').click();
  }
  await expect
    .poll(
      async () => {
        const downloads = await page.evaluate(() => chrome.downloads.search({}));
        return downloads.find((download) => !previousIds.includes(download.id))?.state;
      },
      { timeout: 30_000 }
    )
    .toBe('complete');
  const downloads = await page.evaluate(() => chrome.downloads.search({}));
  const download = downloads.find((candidate) => !previousIds.includes(candidate.id));
  expect(download).toBeDefined();
  expect(download?.mime).toBe('image/png');
  expect(download?.fileSize).toBeGreaterThan(0);
  if (!download) throw new Error('Expected the completed native PNG export');
  const bytes = await readFile(download.filename);
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
}

for (const locale of ['ru', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
      test(`image complete composition ${locale} ${theme} ${viewport.name}`, async ({
        page,
        extensionId,
      }, info) => {
        test.setTimeout(120_000);
        await page.setViewportSize(viewport.size);
        const bytes = await openImage(page, extensionId, locale, theme);
        for (const name of [
          'editor.floating.document-bar',
          'editor.floating.tool-rail',
          'editor.floating.view-controls.stack',
          'editor.layers.panel-frame',
        ]) {
          await inViewport(ui(page, name));
        }
        await expect(ui(page, 'editor.floating.document-bar.title')).toHaveCSS('font-size', '13px');
        await screenshot(page, info, 'workspace');
        await inspectLayers(page, locale, info);
        await inspectScene(page, locale, bytes, info);
        await inspectBrowserAndSizes(page, locale, info);
        await inspectCommands(page, locale, info);
      });
    }
  }
}

test('image floating chrome preserves breakpoint reachability and desktop overflow', async ({
  page,
  extensionId,
}, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1920, height: 900 });
  await openImage(page, extensionId, 'en', 'light');
  for (const width of [1439, 1440, 1441, 1499, 1500, 1501, 1799, 1800, 1801]) {
    await page.setViewportSize({ width, height: 560 });
    for (const name of [
      'editor.floating.tool-rail',
      'editor.floating.document-bar',
      'editor.floating.view-controls.stack',
    ]) {
      await inViewport(ui(page, name));
    }
    await expectImageEditorToolbarGeometry(page);
    await screenshot(page, info, `breakpoint-${width}`);
  }
  await page.setViewportSize({ width: 1024, height: 560 });
  for (const name of [
    'editor.floating.tool-rail',
    'editor.floating.document-bar',
    'editor.floating.view-controls.stack',
  ]) {
    await inViewport(ui(page, name));
  }
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
  await expectImageEditorToolbarGeometry(page);
  await ui(page, 'editor.floating.document-bar.menu-button').click();
  await expect(ui(page, 'editor.floating.document-bar.menu.save-button')).toBeVisible();
  await page.keyboard.press('Escape');
  await screenshot(page, info, 'below-desktop-minimum');
});

for (const theme of ['light', 'dark'] as const) {
  test(`image paint portal preserves scoped typography and cancellation in ${theme}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    await openImage(page, extensionId, 'en', theme);
    await chooseMode(page, 'frame');
    await chooseProperty(
      page,
      ui(page, 'editor.frame.background-mode'),
      translate('editor.compact.frameBackgroundModeColor', 'en')
    );
    const trigger = ui(page, 'editor.frame-panel')
      .locator('[data-ui="shared.ui.paint-selector.trigger"]')
      .first();
    const accepted = await trigger.getAttribute('title');
    await trigger.click();
    const layer = ui(page, 'shared.ui.paint-selector.layer');
    const popup = ui(page, 'shared.ui.paint-selector.popup');
    await inViewport(popup);
    await expect(layer).toHaveClass(/sniptale-compact-workspace/);
    const font = await layer.evaluate((node) => getComputedStyle(node).fontFamily);
    expect(font).toContain('Sniptale Interface');
    expect(
      await layer.evaluate((node) =>
        document.querySelector('[data-ui="editor.page.root"]')?.contains(node)
      )
    ).toBe(false);
    const hex = popup.getByRole('textbox', {
      name: translate('shared.ui.colorSelectorHex', 'en'),
      exact: true,
    });
    const previous = await hex.inputValue();
    const replacement = previous.toLowerCase().includes('123456') ? '#654321' : '#123456';
    await hex.fill(replacement);
    await expect
      .poll(async () =>
        [replacement, `${replacement}ff`].includes((await hex.inputValue()).toLowerCase())
      )
      .toBe(true);
    await expect(trigger).not.toHaveAttribute('title', accepted ?? '');
    await screenshot(page, info, `paint-portal-${theme}`);
    await popup
      .getByRole('button', {
        name: translate('shared.ui.colorSelectorCancel', 'en'),
        exact: true,
      })
      .click();
    await expect(popup).toHaveCount(0);
    await expect(trigger).toHaveAttribute('title', accepted ?? '');
    await expect(trigger).toBeFocused();
  });
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
    test(`image document fields ${theme} ${viewport.name}`, async ({ page, extensionId }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      await inspectDocumentFields(page, 'ru', info);
    });

    test(`image navigation chrome ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      const magnet = ui(page, 'editor.floating.view-controls.magnet');
      await magnet.click();
      await expect(magnet).toHaveAttribute('aria-pressed', 'true');
      for (const name of ['magnet', 'show-outside-canvas', 'zoom', 'zoom-in', 'zoom-out']) {
        const command = ui(page, `editor.floating.view-controls.${name}`);
        await command.hover();
        await expect(command).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
        await expect(command).toHaveCSS('box-shadow', 'none');
      }
      await ui(page, 'editor.floating.view-controls.map').click();
      await expect(ui(page, 'editor.viewport-preview.surface')).toHaveCSS('border-radius', '0px');
      await expect(ui(page, 'editor.viewport-preview.frame')).toHaveCSS('border-radius', '0px');
      await screenshot(page, info, 'image-navigation-chrome');
    });

    test(`workspace background row ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      await ui(page, 'editor.floating.view-controls.workspace').click();
      const popover = ui(page, 'editor.floating.view-controls.popover.workspace');
      await expect(popover).toBeVisible();
      const row = ui(page, 'editor.workspace.background-default-row');
      await expect(
        row.getByRole('button', {
          name: translate('editor.compact.workspaceResetColor', 'ru'),
          exact: true,
        })
      ).toHaveCount(0);
      const field = row.locator('[data-ui="shared.ui.compact-inspector.color-field"]');
      await expect(field).toHaveCSS('border-width', '0px');
      const value = row.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
      const swatch = row.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
      const boxes = await Promise.all([field, value, swatch].map((node) => node.boundingBox()));
      const center = (box: NonNullable<(typeof boxes)[number]>) => box.y + box.height / 2;
      for (const box of boxes)
        expect(Math.abs(center(box!) - center(boxes[0]!))).toBeLessThanOrEqual(1);
      const [, valueBox, swatchBox] = boxes;
      expect(swatchBox!.x + swatchBox!.width).toBeLessThanOrEqual(valueBox!.x + 1);
      const anchor = (await row.locator('[data-ui="shared.ui.color-selector"]').boundingBox())!;
      const truncatedLabels = await popover.evaluate((panel) =>
        [...panel.querySelectorAll<HTMLElement>('.sniptale-parameter-name > span:first-child')]
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent)
      );
      expect(truncatedLabels).toEqual([]);
      await swatch.click();
      const pickerLayer = ui(page, 'shared.ui.color-selector.picker-layer');
      await inViewport(pickerLayer);
      await expect(pickerLayer.locator('[data-ui="shared.ui.color-selector.reset"]')).toBeVisible();
      const pickerBox = (await pickerLayer.boundingBox())!;
      expect(
        Math.abs(pickerBox.x + pickerBox.width - (anchor.x + anchor.width))
      ).toBeLessThanOrEqual(24);
      await page.keyboard.press('Escape');
      await screenshot(page, info, 'workspace-background-row');
    });

    test(`drawing current-color samples ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      for (const tool of ['pencil', 'marker', 'text', 'shape', 'arrow']) {
        await ui(page, `editor.floating.tool-rail.${tool}`).click();
        const samples = page.locator(
          '[data-ui="shared.ui.color-selector.picker-trigger"]:visible > span'
        );
        await expect(samples.first()).toBeVisible();
        for (const sample of await samples.all()) {
          const geometry = await sample.evaluate((node) => {
            const box = node.getBoundingClientRect();
            return {
              width: box.width,
              height: box.height,
              parent: node.parentElement!.getBoundingClientRect().toJSON(),
            };
          });
          expect
            .soft(
              Math.abs(geometry.width - geometry.height),
              `${tool}: ${JSON.stringify(geometry)}`
            )
            .toBeLessThanOrEqual(1);
        }
        await screenshot(page, info, `color-sample-${tool}`);
      }
    });

    test(`image layer spacing survives stylesheet bundling ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      const list = ui(page, 'editor.layers.list-viewport');
      const firstStylesheet = page.locator('head > :is(style, link[rel="stylesheet"])').first();
      expect(await firstStylesheet.textContent()).toMatch(
        /^\s*@layer\s+theme,\s*base,\s*components,\s*utilities;\s*$/u
      );
      await expect(list).toHaveCSS('padding-inline-start', '12px');
      await expect(list).toHaveCSS('padding-inline-end', '12px');
      const layer = list.getByRole('button', { name: 'Image design proof.png', exact: true });
      await expect(layer).toBeInViewport({ ratio: 1 });
      await layer.focus();
      await expect(layer).toBeFocused();
      await screenshot(page, info, 'layer-spacing');
    });

    test(`image layer miniature commands ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      const list = ui(page, 'editor.layers.list-viewport');
      const insets = await list.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const row = node.querySelector(':scope > div > div')!.getBoundingClientRect();
        return {
          left: row.left - box.left,
          right: box.right - row.right,
          scrollbar: node.offsetWidth - node.clientWidth,
          css: getComputedStyle(node).scrollbarWidth,
        };
      });
      expect
        .soft(Math.abs(insets.left - insets.right), JSON.stringify(insets))
        .toBeLessThanOrEqual(1);
      await page
        .getByRole('button', { name: translate('editor.toolbar.unlockLayer', 'ru'), exact: true })
        .first()
        .click();
      const layer = list.getByRole('button', { name: 'Image design proof.png', exact: true });
      await layer.hover();
      const actions = ui(page, 'editor.layers.expanded-actions').filter({ visible: true });
      for (const command of await actions.getByRole('button').all()) {
        if (await command.isEnabled()) {
          await command.hover();
          await expect.soft(command).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
          await expect.soft(command).toHaveCSS('box-shadow', 'none');
        }
      }
      const navigate = ui(page, 'editor.layers.auto-navigate');
      await navigate.hover();
      await expect.soft(navigate).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await layer.hover();
      await screenshot(page, info, 'layer-miniature-commands');
      const measureRow = () =>
        list.evaluate((node) => ({
          listWidth: node.offsetWidth,
          rowWidth: node.querySelector<HTMLElement>(':scope > div')!.clientWidth,
          gutter: node.offsetWidth - node.clientWidth,
        }));
      await expect(list).toHaveCSS('scrollbar-gutter', 'auto');
      const initial = await measureRow();
      expect(initial.gutter).toBe(0);
      await inspectLayers(page, 'ru', info);
      const panel = ui(page, 'editor.floating.layers-panel');
      const panelBox = (await panel.boundingBox())!;
      const resizeHandle = ui(page, 'editor.floating.layers.resize-handle');
      const handleBox = (await resizeHandle.boundingBox())!;
      const handleX = handleBox.x + handleBox.width / 2;
      const handleY = handleBox.y + handleBox.height / 2;
      await page.mouse.move(handleX, handleY);
      await page.mouse.down();
      await page.mouse.move(handleX, handleY + panelBox.height - 300, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => (await panel.boundingBox())!.height).toBeLessThanOrEqual(301);
      for (let index = 0; index < 8; index += 1) {
        await list.locator(':scope > div').last().hover();
        await list
          .locator(':scope > div')
          .last()
          .getByRole('button', {
            name: translate('editor.toolbar.duplicateLayer', 'ru'),
            exact: true,
          })
          .click();
      }
      const scrolling = await list.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        return { top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight };
      });
      expect(scrolling.total).toBeGreaterThan(scrolling.height);
      expect(scrolling.top).toBeGreaterThan(0);
      await expect(list).toHaveCSS('scrollbar-gutter', 'stable');
      const scrolled = await measureRow();
      expect(scrolled.listWidth).toBe(initial.listWidth);
      expect(Math.abs(scrolled.rowWidth + scrolled.gutter - initial.rowWidth)).toBeLessThanOrEqual(
        1
      );
      await expect(list.locator(':scope > div').last()).toBeInViewport();
      await screenshot(page, info, 'layer-list-scrolled');
    });

    test(`unified scene background paint ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      await chooseMode(page, 'frame');
      const panel = ui(page, 'editor.frame-panel');
      const kinds = ui(page, 'editor.frame.background-mode');
      await chooseProperty(page, kinds, translate('editor.compact.frameBackgroundModeColor', 'ru'));
      await screenshot(page, info, 'scene-paint-composition');
      await expect(kinds.getByRole('button')).toHaveCount(3);
      const trigger = panel.locator('[data-ui="shared.ui.paint-selector.trigger"]').first();
      const popup = ui(page, 'shared.ui.paint-selector.popup');
      const presets = ui(page, 'editor.frame.paint-presets');
      await expect(presets).toBeVisible();
      await expect(presets.getByRole('button')).toHaveCount(10);
      await presets
        .getByRole('button', {
          name: translate('settings.editor.backgrounds.showMore', 'ru'),
          exact: true,
        })
        .click();
      const colors = presets.locator('button[style*="background-color:"]');
      const gradients = presets.locator('button[style*="background-image:"]');
      await expect(colors).toHaveCount(9);
      await expect(gradients).toHaveCount(10);
      await gradients.first().click();
      await expectSingleFrame(gradients.first());
      await expect(gradients.first()).toBeInViewport();
      await expect(
        presets.locator('button[style*="background-color:"][aria-pressed="true"]')
      ).toHaveCount(0);
      await colors.first().click();
      await expectSingleFrame(colors.first());
      await expect(
        presets.locator('button[style*="background-image:"][aria-pressed="true"]')
      ).toHaveCount(0);
      await trigger.scrollIntoViewIfNeeded();
      await expect(trigger).toBeInViewport();
      await expect(colors.first()).toBeInViewport();
      await screenshot(page, info, 'scene-immediate-palette');
      const recentBefore = await page.evaluate(
        async () =>
          (await chrome.storage.local.get('sniptale_editor_recent_colors'))[
            'sniptale_editor_recent_colors'
          ] ?? []
      );
      for (const accept of [false, true]) {
        await trigger.click();
        await popup
          .getByRole('button', {
            name: translate('highlighter.paintPicker.gradient', 'ru'),
            exact: true,
          })
          .click();
        const color = await popup
          .getByRole('textbox', {
            name: translate('shared.ui.colorSelectorHex', 'ru'),
            exact: true,
          })
          .inputValue();
        const rememberedColor = (color.length === 7 ? `${color}ff` : color).toLowerCase();
        await popup
          .getByRole('button', {
            name: translate(
              accept ? 'shared.ui.colorSelectorApply' : 'shared.ui.colorSelectorCancel',
              'ru'
            ),
            exact: true,
          })
          .click();
        if (accept) {
          await expect(trigger).toContainText(translate('highlighter.paintPicker.linear', 'ru'));
        } else {
          await expect(trigger).toHaveAttribute('title', /^#/);
        }
        const recent = () =>
          page.evaluate(
            async () =>
              (await chrome.storage.local.get('sniptale_editor_recent_colors'))[
                'sniptale_editor_recent_colors'
              ] ?? []
          );
        if (accept) await expect.poll(recent).toContain(rememberedColor);
        else expect(await recent()).toEqual(recentBefore);
      }
      await chooseProperty(page, kinds, translate('editor.compact.frameBackgroundModeImage', 'ru'));
      await expect(ui(page, 'background.image.picker')).toBeVisible();
      await chooseProperty(page, kinds, translate('editor.compact.frameBackgroundModeColor', 'ru'));
      await expect(ui(page, 'editor.frame.paint-presets')).toBeVisible();
      await screenshot(page, info, 'scene-paint-gradient-restored');
      await chooseProperty(page, kinds, translate('editor.scene.backgroundNone', 'ru'));
      await expect(trigger).toHaveCount(0);
    });

    test(`scene padding parameter rhythm ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      await openImage(page, extensionId, 'ru', theme);
      await chooseMode(page, 'frame');
      const panel = ui(page, 'editor.frame-panel');
      await chooseProperty(
        page,
        ui(page, 'editor.frame.background-mode'),
        translate('editor.compact.frameBackgroundModeColor', 'ru')
      );
      const names = [
        'editor.compact.canvasSize',
        'editor.scene.paddingAroundImage',
        'editor.compact.cornerRadius',
      ] as const;
      const geometry = await Promise.all(
        names.map((name) =>
          panel.getByText(translate(name, 'ru'), { exact: true }).evaluate((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const box = range.getClientRects()[0]!;
            const css = getComputedStyle(node);
            return {
              x: box.x,
              y: box.y,
              fontSize: css.fontSize,
              fontWeight: css.fontWeight,
              lineHeight: css.lineHeight,
            };
          })
        )
      );
      for (const item of geometry) {
        expect.soft(item.fontSize, JSON.stringify(geometry)).toBe('13px');
        expect.soft(item.fontWeight).toBe('400');
        expect.soft(item.lineHeight).toBe('18px');
        expect.soft(Math.abs(item.x - geometry[0]!.x)).toBeLessThanOrEqual(1);
      }
      const padding = ui(page, 'editor.frame.padding-fields');
      const row = padding.locator('.sniptale-parameter-row').first();
      const name = row.getByText(translate('editor.scene.paddingAroundImage', 'ru'), {
        exact: true,
      });
      const input = row.getByRole('textbox');
      await row.scrollIntoViewIfNeeded();
      const nameBounds = (await name.boundingBox())!;
      const inputBounds = (await input.boundingBox())!;
      await page.mouse.move(
        (nameBounds.x + nameBounds.width + inputBounds.x) / 2,
        inputBounds.y + inputBounds.height / 2
      );
      await input.hover();
      await expect(padding.locator('[data-ui="editor.frame.padding-slider"]')).toHaveCount(0);
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      await expect(padding.getByRole('slider', { includeHidden: true })).toHaveCount(0);
      await expect(row.locator('[data-stepper-placement="sides"]')).toBeVisible();
      await input.fill('48');
      await input.press('Enter');
      await expect(input).toHaveValue('48');
      await input.fill('72');
      await input.press('Escape');
      await expect(input).toHaveValue('48');
      await screenshot(page, info, 'scene-padding-rhythm');

      const link = padding.locator('[data-padding-link="all"]');
      await link.click();
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      for (const axis of ['vertical', 'horizontal'] as const) {
        const axisGroup = padding.locator(`[data-padding-axis="${axis}"]`);
        const axisLink = axisGroup.locator(`[data-padding-link="${axis}"]`);
        await axisLink.click();
        const axisFields = axisGroup.locator(
          '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
        );
        await expect(axisFields).toHaveCount(2);
        await axisFields.first().hover();
        await expect(padding.locator('input[type="range"]')).toHaveCount(0);
        const firstBox = (await axisFields.first().boundingBox())!;
        const secondBox = (await axisFields.last().boundingBox())!;
        const axisLinkBox = (await axisLink.boundingBox())!;
        const firstCenter = firstBox.y + firstBox.height / 2;
        const secondCenter = secondBox.y + secondBox.height / 2;
        const axisLinkCenter = axisLinkBox.y + axisLinkBox.height / 2;
        expect(axisLinkCenter).toBeGreaterThan(firstCenter);
        expect(axisLinkCenter).toBeLessThan(secondCenter);
        expect(Math.abs(axisLinkCenter - (firstCenter + secondCenter) / 2)).toBeLessThanOrEqual(
          1.5
        );
        expect(
          Math.abs(firstBox.x + firstBox.width - (secondBox.x + secondBox.width))
        ).toBeLessThanOrEqual(1);
      }
      await link.click();
      await input.focus();
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
    });
  }
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`drawing exact values in editor ${viewport.name}`, async ({ page, extensionId }, info) => {
    await page.setViewportSize(viewport.size);
    await openImage(page, extensionId, 'ru', viewport.size.width === 1280 ? 'light' : 'dark');
    const key = 'sniptale_drawing_tool_preferences';
    const original = await page.evaluate((key) => chrome.storage.local.get(key), key);
    try {
      const panel = ui(page, 'editor.drawing.options');
      for (const [tool, value] of [
        ['pencil', 13],
        ['marker', 101],
        ['opacity', 47],
        ['text', 113],
        ['shape', 7],
        ['arrow', 12],
        ['blur', 25],
      ] as const) {
        if (tool !== 'opacity') await ui(page, 'editor.floating.tool-rail.' + tool).click();
        const group = panel.locator(`[data-drawing-parameter="${tool}"]`);
        const toggle = group.locator('button').first();
        await expect(toggle).toBeVisible();
        await expect(panel).toBeInViewport();
        const bounds = await panel.boundingBox();
        const field = group.locator('input');
        if (await field.isVisible()) await toggle.click();
        await group.locator('.drawing-parameter-choices button').nth(1).click();
        await expect.poll(() => panel.boundingBox()).toEqual(bounds);
        await page.mouse.move(1, 1);
        await page.screenshot({
          path: info.outputPath('quick-' + tool + '.png'),
          clip: bounds!,
          fullPage: false,
        });
        await toggle.click();
        await expect(field).toBeVisible();
        await field.click();
        await expect
          .poll(() =>
            field.evaluate(
              (el: HTMLInputElement) =>
                el.selectionStart === 0 && el.selectionEnd === el.value.length
            )
          )
          .toBe(true);
        await page.keyboard.type(String(value));
        await field.press('Enter');
        await expect(field).toHaveValue(String(value));
        await expect(panel).toHaveJSProperty('scrollLeft', 0);
        await expect.poll(() => panel.boundingBox()).toEqual(bounds);
        await page.screenshot({
          path: info.outputPath('exact-' + tool + '.png'),
          clip: bounds!,
          fullPage: false,
        });
        await toggle.click();
        await expect(toggle).toHaveText(String(value));
        await expect(group.locator('button[aria-pressed=true]')).toHaveCount(0);
        await toggle.click();
        await expect(field).toHaveValue(String(value));
      }
      await ui(page, 'editor.floating.tool-rail.marker').click();
      const opacity = panel.locator('[data-drawing-parameter="opacity"] input');
      await expect(opacity).toHaveValue('47');
      await opacity.click();
      await expect
        .poll(() =>
          opacity.evaluate(
            (el: HTMLInputElement) => el.selectionStart === 0 && el.selectionEnd === el.value.length
          )
        )
        .toBe(true);
      await page.keyboard.type('65');
      await opacity.press('Escape');
      await expect(opacity).toHaveValue('47');
      await expect
        .poll(() =>
          page.evaluate(
            async () =>
              (await chrome.storage.local.get('sniptale_drawing_tool_preferences'))[
                'sniptale_drawing_tool_preferences'
              ]
          )
        )
        .toMatchObject({
          defaults: {
            pencil: { width: 13, manual: true },
            marker: { width: 101, manual: true, manualOpacity: true },
            text: { fontSize: 113, manual: true },
            shape: { width: 7 },
            arrow: { width: 12 },
            blur: { amount: 25 },
          },
        });
      const width = panel.locator('[data-drawing-parameter="marker"] input');
      const box = (await width.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 - 34, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => Number(await width.inputValue())).toBeLessThan(101);
      const next = Number(await width.inputValue());
      await expect
        .poll(() =>
          page.evaluate(
            async () =>
              (await chrome.storage.local.get('sniptale_drawing_tool_preferences'))[
                'sniptale_drawing_tool_preferences'
              ]
          )
        )
        .toMatchObject({ defaults: { marker: { width: next, manual: true } } });
      await openImage(page, extensionId, 'ru', viewport.size.width === 1280 ? 'light' : 'dark');
      await ui(page, 'editor.floating.tool-rail.marker').click();
      await expect(width).toHaveValue(String(next));
      await expect(opacity).toHaveValue('47');
    } finally {
      await page.evaluate(
        async ({ key, original }) => {
          if (key in original) await chrome.storage.local.set(original);
          else await chrome.storage.local.remove(key);
        },
        { key, original }
      );
    }
  });
}
