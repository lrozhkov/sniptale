import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`quiet Background selection at HD (${variant.locale}/${variant.theme})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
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
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await openBackground(page);
      const kinds = dialog.locator('.review-background-kinds');
      const solid = button('gallery.videoReview.backgroundSolid');
      const segmented = await solid.count();
      if (segmented) {
        await solid.click();
        await expect(solid).toHaveAttribute('aria-pressed', 'true');
        await expect(solid).toHaveCSS('border-top-width', '0px');
        await expect(solid).toHaveCSS('box-shadow', 'none');
        const geometry = await kinds.locator('button').evaluateAll((nodes) =>
          nodes.map((node) => ({
            y: node.getBoundingClientRect().y,
            fits: node.scrollWidth <= node.clientWidth,
          }))
        );
        expect(geometry).toHaveLength(3);
        expect(geometry.every((value) => value.y === geometry[0]!.y && value.fits)).toBe(true);
      } else {
        const trigger = kinds.getByRole('button', {
          name: label('gallery.videoReview.background'),
          exact: true,
        });
        await trigger.click();
        await page
          .getByRole('option', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
          .click();
        await expect(trigger).toContainText(label('gallery.videoReview.backgroundSolid'));
      }
      const paint = dialog.locator('.review-background-paint .sniptale-parameter-row');
      const fieldBox = (await paint.boundingBox())!;
      const paintBox = (await paint.locator('.sniptale-paint-value').boundingBox())!;
      expect(paintBox.x + paintBox.width).toBeCloseTo(fieldBox.x + fieldBox.width - 8, 0);
      await expect(paint.locator('[data-ui="shared.ui.color-selector.value-trigger"]')).toHaveCount(
        1
      );
      await page.screenshot({ path: testInfo.outputPath('solid-selection.png') });

      const more = dialog.getByRole('button', {
        name: label('settings.editor.backgrounds.showMore'),
        exact: true,
      });
      await more.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('gradient-more.png'), fullPage: false });
      await more.hover();
      await page.screenshot({
        path: testInfo.outputPath('gradient-more-hover.png'),
        fullPage: false,
      });
      await more.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(more).toBeFocused();
      await expect(more).toHaveCSS('outline-width', '2px');
      await more.click();
      await expect(dialog.locator('[data-ui="shared.ui.backgroundThumbnails.group"]')).toHaveText([
        label('gallery.videoReview.backgroundColors'),
        label('gallery.videoReview.backgroundGradients'),
      ]);
      const selected = dialog
        .locator('[data-ui="gallery.videoReview.gradientPresets"] button[style*="gradient"]')
        .first();
      await selected.click();
      await page.mouse.move(10, 10);
      await expect(selected).toHaveAttribute('aria-pressed', 'true');
      const colors = await selected.evaluate((node) => {
        const probe = document.createElement('span');
        node.append(probe);
        probe.style.color = 'var(--sniptale-color-text-secondary)';
        const neutral = getComputedStyle(probe).color;
        probe.style.color = 'var(--sniptale-color-accent)';
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return { neutral, accent };
      });
      await expect(selected).toHaveCSS('outline-width', '1px');
      await expect(selected).toHaveCSS('outline-color', colors.neutral);
      await expect(selected).toHaveCSS('opacity', '1');
      await selected.hover();
      await expect(selected).toHaveCSS('opacity', '0.8');
      await page.screenshot({ path: testInfo.outputPath('gradient-selection.png') });
      await selected.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(selected).toBeFocused();
      await expect(selected).toHaveCSS('outline-width', '2px');
      await expect(selected).toHaveCSS('outline-color', colors.accent);
      await expect(dialog.locator('[data-ui="gallery.videoReview.inspector"]')).toBeInViewport();
      const presetName = await selected.getAttribute('aria-label');
      const editorUrl = page.url();
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(page.locator('[data-ui="gallery.videoReview.dialog"]')).toBeHidden();
      await page.goto(editorUrl);
      await openBackground(page);
      // The combined palette starts with colors; reveal the gradient page again on reopen.
      await more.click();
      const restored = dialog.locator(
        '[data-ui="gallery.videoReview.gradientPresets"] button[aria-pressed="true"]'
      );
      await expect(restored).toHaveCount(1);
      await expect(restored).toHaveAttribute('aria-label', presetName!);
      await expect(restored).toHaveCSS('outline-width', '1px');
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function openBackground(page: Page) {
  const track = page.locator('[data-review-header-track="composition"] [data-review-track-select]');
  await expect(track).toBeVisible();
  await track.click();
  const sequence = page.locator('[data-ui="gallery.videoReview.sequencePositionInspector"]');
  const tab = sequence.locator('[role="tab"][aria-controls$="-sequence-background"]');
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  return sequence;
}

const english = (key: Parameters<typeof translate>[0]) => translate(key, 'en');

async function checkBackgroundChoiceFit(panel: Locator, swatch: Locator) {
  const row = panel.locator('.review-background-kinds');
  const group = row.getByRole('group');
  const selected = english('gallery.videoReview.backgroundSolid');
  const solid = group.getByRole('button', { name: selected, exact: true });
  await swatch.focus();
  await panel.page().evaluate(() => document.fonts.ready);
  await expect(solid).toHaveAttribute('aria-pressed', 'true');
  await expect(group.locator('[aria-pressed="true"]')).toHaveCount(1);
  const initial = (await row.boundingBox())!;
  // Vary the space available to the mounted selector. Let ResizeObserver and React both finish.
  const resize = (width: number) =>
    row.evaluate(async (node, size) => {
      node.style.width = `${size}px`;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }, width);
  try {
    let wide = Math.floor(initial.width);
    let narrow = 80;
    while (wide - narrow > 1) {
      const width = Math.floor((wide + narrow) / 2);
      await resize(width);
      if (await group.isVisible()) wide = width;
      else narrow = width;
    }
    for (const width of [wide + 1, wide, narrow]) {
      await resize(width);
      await expect(group).toHaveCount(width >= wide ? 1 : 0);
      expect((await row.boundingBox())!.height).toBe(initial.height);
    }
    const trigger = row.locator('button[aria-haspopup="listbox"]');
    await expect(trigger).toHaveText(selected);
    await trigger.click();
    const active = panel.page().getByRole('option', { name: selected, selected: true });
    await active.press('Escape');
    await expect(trigger).toBeFocused();
    await swatch.focus();
  } finally {
    await row.evaluate((node) => node.style.removeProperty('width'));
  }
  await expect(solid).toHaveAttribute('aria-pressed', 'true');
}

async function checkShadowColorPicker(field: Locator, swatch: Locator) {
  const page = field.page();
  const picker = page.locator('[data-ui="shared.ui.color-selector.picker"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    picker.getByRole('button', { name: english(key), exact: true });
  const values = field.locator('.inspector-hex-editor input, .alpha-value input');
  await swatch.scrollIntoViewIfNeeded();
  await swatch.click();
  await expect(picker).toHaveCSS('width', '304px');
  await expect(picker.locator('.sniptale-color-plane')).toHaveCSS('height', '154px');
  await expect(values).toHaveCount(2);
  for (const value of await values.all()) await expect(value).toHaveCSS('opacity', '0.4');
  const hex = picker.getByRole('textbox', { name: english('shared.ui.colorSelectorHex') });
  const original = await hex.inputValue();
  await hex.fill('#FA711680');
  await hex.press('Enter');
  const opacity = english('shared.ui.colorSelectorAlpha');
  const alpha = picker.getByRole('spinbutton', { name: opacity, exact: true });
  await expect(alpha).toHaveValue('50');
  const marker = picker.locator('[data-ui="shared.ui.color-selector.plane-marker"]');
  const position = await marker.evaluate((node) => Number.parseFloat(node.style.left));
  expect(position).not.toBe(Math.round(position));
  const copy = button('shared.ui.colorSelectorCopy');
  await copy.click();
  await expect(copy).toBeEnabled();
  await expect(copy).toHaveCSS('cursor', 'pointer');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('#FA711680');
  await button('shared.ui.colorSelectorRgb').click();
  await expect(picker.getByRole('spinbutton')).toHaveCount(4);
  await picker.getByRole('button', { name: `${opacity} +`, exact: true }).focus();
  // Gallery reserves Space for playback on command buttons. Enter holds the stepper.
  await page.keyboard.down('Enter');
  try {
    await expect.poll(async () => Number(await alpha.inputValue())).toBeGreaterThan(51);
  } finally {
    await page.keyboard.up('Enter');
  }
  await button('shared.ui.colorSelectorOriginal').click();
  await button('shared.ui.colorSelectorHex').click();
  await expect(hex).toHaveValue(original);
  const height = (await picker.boundingBox())!.height;
  await button('shared.ui.colorSelectorCompactMode').click();
  await expect(hex).toHaveCount(0);
  expect((await picker.boundingBox())!.height).toBeLessThan(height);
  await button('shared.ui.colorSelectorFullMode').click();
  await expect(hex).toHaveValue(original);
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  for (const value of await values.all()) await expect(value).toHaveCSS('opacity', '1');
}

async function checkGradientEditor(panel: Locator, popup: Locator) {
  const page = popup.page();
  const trigger = panel.locator('.review-background-paint .sniptale-gradient-value');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(trigger).toHaveCSS('height', '32px');
  await expect(trigger.locator('svg')).toHaveCount(0);
  const preview = trigger.locator('[data-ui="shared.ui.paint-selector.preview"]');
  await expect(preview).toHaveCSS('width', '26px');
  await expect(preview).toHaveCSS('height', '16px');
  await expect(trigger.locator('.paint-inspector-value')).toHaveCSS('white-space', 'nowrap');
  const canvas = popup.locator('[data-ui="shared.ui.paint-selector.canvas"]');
  await expect(canvas).toHaveCSS('height', '106px');
  const direction = canvas.locator('[data-gradient-handle="direction"]');
  const before = Number(await direction.getAttribute('aria-valuenow'));
  const next = String((before + 1) % 360);
  await direction.press('ArrowRight');
  await expect(direction).toHaveAttribute('aria-valuenow', next);
  await direction.press('Control+z');
  await expect(direction).toHaveAttribute('aria-valuenow', String(before));
  await direction.press('Control+Shift+z');
  await expect(direction).toHaveAttribute('aria-valuenow', next);
  await direction.hover();
  const handle = (await direction.boundingBox())!;
  await page.mouse.down();
  try {
    await expect(direction).toHaveCSS('cursor', 'none');
    await page.mouse.move(handle.x + 20, handle.y + 25);
  } finally {
    await page.mouse.up();
  }
  await expect(direction).not.toHaveCSS('cursor', 'none');
  const button = (key: Parameters<typeof translate>[0]) =>
    popup.getByRole('button', { name: english(key), exact: true });
  const advanced = button('highlighter.paintPicker.advanced');
  await advanced.click();
  const choices = popup.locator('button[aria-haspopup="listbox"]');
  await expect(choices).toHaveCount(3);
  for (const choice of await choices.all()) {
    await choice.click();
    await page.getByRole('listbox').getByRole('option', { selected: true }).press('Escape');
    await expect(choice).toBeFocused();
  }
  await advanced.click();
  await button('shared.ui.colorSelectorCompactMode').click();
  await expect(canvas).toHaveCSS('height', '80px');
  await button('shared.ui.colorSelectorFullMode').click();
  await expect(canvas).toHaveCSS('height', '106px');
}

async function checkTemplateCommands(popup: Locator, templates: Locator) {
  const page = popup.page();
  const name = 'Background gradient';
  const height = (await popup.boundingBox())!.height;
  await popup
    .getByRole('button', { name: english('highlighter.paintPicker.saveTemplate'), exact: true })
    .click();
  const save = popup.locator('[data-ui="shared.ui.paint-selector.template-save"]');
  await save.getByRole('textbox').fill(name);
  expect(Math.abs((await popup.boundingBox())!.height - height)).toBeLessThanOrEqual(1);
  await save.getByRole('button', { name: english('highlighter.paintPicker.save') }).click();
  const selection = templates.getByRole('button', { name, exact: true });
  await expect(selection).toBeVisible();
  await templates
    .getByRole('button', { name: english('highlighter.paintPicker.templateGrid'), exact: true })
    .click();
  const row = templates.locator('[data-preset-id]').filter({
    has: page.getByRole('button', { name, exact: true }),
  });
  for (const key of ['configureTemplate', 'templateActions'] as const) {
    const command = row.getByRole('button', {
      name: `${english(`highlighter.paintPicker.${key}`)}: ${name}`,
      exact: true,
    });
    await row.hover();
    await command.hover();
    for (const state of ['hover', 'focus']) {
      if (state === 'focus') {
        await command.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await page.mouse.move(0, 0);
        await expect(command).toBeFocused();
        await expect(command).toHaveCSS('outline-style', 'solid');
      }
      await expect(command.locator('xpath=..')).toHaveCSS('opacity', '1');
      const alpha = await command.evaluate((node) => {
        const context = document.createElement('canvas').getContext('2d')!;
        context.fillStyle = getComputedStyle(node).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3];
      });
      expect(alpha).toBe(255);
    }
  }
}

async function enableVideoShadow(sequence: Locator, review: Locator) {
  const videoTab = sequence.locator('[role="tab"][aria-controls$="-sequence-video"]');
  await videoTab.click();
  const strength = sequence.getByRole('textbox', {
    name: english('gallery.videoReview.webcamShadow'),
    exact: true,
  });
  await expect(strength).toBeVisible();
  await expect(review.getByRole('button', { name: 'Autosave: Saved' })).toBeVisible();
  await strength.scrollIntoViewIfNeeded();
  await strength.click();
  await strength.fill('35');
  await strength.press('Enter');
  await strength.blur();
  await expect(strength).toHaveValue('35');
  await expect(sequence.getByRole('alert')).toHaveCount(0);
  await expect(
    sequence.getByText(english('gallery.videoReview.webcamShadowColor'), { exact: true })
  ).toBeVisible();
  await sequence.locator('[role="tab"][aria-controls$="-sequence-background"]').click();
}

async function checkWidePaintField(review: Locator, value: Locator) {
  const page = review.page();
  const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
  const initial = (await inspector.boundingBox())!;
  const initialField = (await value.boundingBox())!;

  const handle = (await review
    .locator('[data-ui="gallery.videoReview.resizeInspector"]')
    .boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + 20;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 220, y, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await inspector.boundingBox())!.width)
    .toBeGreaterThan(initial.width + 180);
  const expandedField = (await value.boundingBox())!;
  const row = value.locator('xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]');
  const bounds = (await row.boundingBox())!;
  // A wide row reserves up to 116px for the label, 96px for the gap and 256px for the field.
  expect(bounds.width).toBe(468);
  expect(initialField.width).toBe(256);
  expect(expandedField.width).toBe(256);
  expect(Math.abs(expandedField.x - bounds.x - 212)).toBeLessThanOrEqual(1);
}

async function checkTemplateFilter(popup: Locator, info: TestInfo) {
  const page = popup.page();
  const templates = popup.locator('[data-ui="shared.ui.paint-selector.templates"]');
  const search = templates.getByRole('searchbox', {
    name: english('highlighter.paintPicker.searchTemplates'),
    exact: true,
  });
  await search.fill('unmatched template');
  await expect(
    templates.getByText(english('highlighter.paintPicker.noMatchingTemplates'))
  ).toBeVisible();
  await search.fill('');
  const filter = templates.getByRole('button', {
    name: english('highlighter.paintPicker.filterTemplates'),
    exact: true,
  });
  await filter.click();
  const radial = page.getByRole('option', {
    name: english('highlighter.paintPicker.radial'),
    exact: true,
  });
  await expect(radial).toBeVisible();
  await page.screenshot({
    path: info.outputPath('background-template-filter.png'),
    fullPage: false,
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(radial).toBeHidden();
  await expect(filter).toBeFocused();
  await expect(popup).toBeVisible();
  await checkTemplateCommands(popup, templates);
}

async function checkColorEntry(value: Locator, hex: Locator, origin: string, info: TestInfo) {
  const page = value.page();
  await value.scrollIntoViewIfNeeded();
  await expect(hex).toHaveCSS('cursor', 'text');
  const hexBox = await value.locator('.inspector-hex-editor input').boundingBox();
  await hex.click();
  const colorInput = value.getByRole('textbox', { name: /· HEX$/u });
  expect(await colorInput.boundingBox()).toEqual(hexBox);
  const alphaButton = value.getByRole('button', { name: /· Opacity,/u });
  const alpha = value.getByRole('spinbutton', { name: /· Opacity/u });
  await colorInput.fill('#5985A380');
  await colorInput.press('Enter');
  await expect(hex).toHaveText('#5985A3');
  await expect(alphaButton).toHaveText('50%');
  await expect(alphaButton).toHaveCSS('cursor', 'ew-resize');
  const alphaBox = await value.locator('.alpha-value input').boundingBox();
  await alphaButton.click();
  expect(await alpha.boundingBox()).toEqual(alphaBox);
  await alpha.fill('60');
  await alpha.press('Enter');
  await expect(alphaButton).toHaveText('60%');
  await value.hover();
  const copy = value.getByRole('button', { name: 'Copy color HEX', exact: true });
  await expect(copy).toHaveAttribute('title', 'Copy color HEX');
  await expect(copy).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.evaluate(() => {
    Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false });
  });
  await copy.click();
  await expect(copy).toHaveAttribute('data-copy-state', 'failed');
  await expect(value.getByRole('textbox', { name: 'Copy color HEX' })).toHaveCount(0);
  await expect(copy.locator('svg.lucide-check')).toHaveCount(0);

  // The harness replaces navigator.clipboard with an image-only mock.
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'execCommand');
    Reflect.deleteProperty(navigator, 'clipboard');
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin,
  });
  await page.bringToFront();
  await value.hover();
  await copy.click();
  await expect(copy.locator('svg.lucide-check')).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('#5985A399');
  await page.screenshot({
    path: info.outputPath('background-color-alpha.png'),
    fullPage: false,
  });
}

async function checkNumericFields(sequence: Locator, paintWidth: number, info: TestInfo) {
  const page = sequence.page();
  await sequence.locator('[role="tab"][aria-controls$="-sequence-video"]').click();
  const radiusLabel = english('videoEditor.sidebar.cameraRoundness');
  const cropLabel = english('gallery.videoReview.webcamCropX');
  const numeric = (name: string) => sequence.getByRole('textbox', { name, exact: true });
  const radius = numeric(radiusLabel);
  const radiusRow = radius.locator(
    'xpath=ancestor::*[@data-ui="shared.ui.compact-inspector.numeric-row"]'
  );
  const cropRow = numeric(cropLabel).locator(
    'xpath=ancestor::*[@data-ui="shared.ui.compact-inspector.numeric-row"]'
  );
  const radiusFrame = radiusRow.locator('[data-stepper-placement="sides"]');
  const shadowColor = sequence
    .locator('[data-ui="shared.ui.compact-inspector.color-field"]')
    .filter({ hasText: english('gallery.videoReview.webcamShadowColor') })
    .locator('[data-ui="shared.ui.color-selector.trigger"]');
  await shadowColor.scrollIntoViewIfNeeded();
  await expect(radiusFrame).toHaveCSS('height', '32px');
  await expect(shadowColor).toHaveCSS('height', '32px');
  const [radiusBox, shadowBox] = await Promise.all([
    radiusFrame.boundingBox(),
    shadowColor.boundingBox(),
  ]);
  expect(Math.abs(shadowBox!.width - paintWidth)).toBeLessThanOrEqual(1);
  const cropFrame = cropRow.locator('[data-stepper-placement="sides"]');
  expect(Math.abs(radiusBox!.width - (await cropFrame.boundingBox())!.width)).toBeLessThanOrEqual(
    1
  );
  // Below 292px the color and alpha controls occupy their own row.
  if ((await radiusRow.boundingBox())!.width < 292) {
    expect(shadowBox!.width).toBe(256);
    expect(
      Math.abs(radiusBox!.x + radiusBox!.width - shadowBox!.x - shadowBox!.width)
    ).toBeLessThanOrEqual(1);
  } else {
    expect(Math.abs(radiusBox!.width - shadowBox!.width)).toBeLessThanOrEqual(1);
  }
  const shadowSwatch = shadowColor.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
  expect((await shadowSwatch.boundingBox())!.x - shadowBox!.x).toBe(1);
  await expect(radiusRow).not.toHaveAttribute('data-has-scrub', 'true');
  await expect(cropRow).not.toHaveAttribute('data-has-scrub', 'true');
  const minus = radiusRow.getByRole('button', { name: `${radiusLabel} decrease`, exact: true });
  const plus = radiusRow.getByRole('button', { name: `${radiusLabel} increase`, exact: true });
  await expect(minus.locator('svg.lucide-minus')).toBeVisible();
  await expect(plus.locator('svg.lucide-plus')).toBeVisible();
  const [left, middle, right] = await Promise.all([
    minus.boundingBox(),
    radius.boundingBox(),
    plus.boundingBox(),
  ]);
  expect(left!.x + left!.width).toBeLessThanOrEqual(middle!.x);
  expect(right!.x).toBeGreaterThanOrEqual(middle!.x + middle!.width);
  await radius.scrollIntoViewIfNeeded();
  await radius.click();
  await radius.fill('24');
  await radius.press('Enter');
  await expect(radius).toHaveValue('24');
  await plus.click();
  await expect(radius).toHaveValue('25');
  await radius.press('ArrowUp');
  await expect(radius).toHaveValue('26');
  await plus.hover();
  await page.mouse.wheel(0, -80);
  await expect(radius).toHaveValue('26');
  await radius.focus();
  await plus.hover();
  await expect(radius).toBeFocused();
  await page.keyboard.down('Alt');
  try {
    await page.mouse.wheel(0, -80);
    await expect(radius).toHaveValue('27');
  } finally {
    await page.keyboard.up('Alt');
  }
  await radius.fill('41');
  await radius.press('Escape');
  await expect(radius).toHaveValue('27');
  await cropRow.hover();
  await expect(cropRow.locator('input[type="range"]')).toHaveCount(0);
  await radius.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('background-numeric-fields.png'),
    fullPage: false,
  });
  await checkShadowColorPicker(shadowColor, shadowSwatch);
}

for (const viewport of [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
]) {
  test(`background paint keeps its swatch and nested template controls usable at ${viewport.width}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const theme = viewport.width === 1280 ? 'dark' : 'light';
    const label = english;
    try {
      await page.setViewportSize(viewport);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await review
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      const sequence = await openBackground(page);
      await enableVideoShadow(sequence, review);
      const panel = review.locator('[data-ui="gallery.videoReview.backgroundInspector"]');
      await panel
        .getByRole('button', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
        .click();
      const value = panel.locator('.review-background-paint .sniptale-paint-value');
      const swatch = value.locator('[data-ui="shared.ui.paint-selector.trigger"]');
      const hex = value.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
      const originalHex = await hex.innerText();
      await checkBackgroundChoiceFit(panel, swatch);
      await expect(value).toHaveCSS('height', '32px');
      await expect(swatch).toHaveCSS('height', '30px');
      await expect(swatch).toHaveCSS('border-inline-end-width', '1px');
      if (viewport.width === 1920) {
        await checkWidePaintField(review, value);
      }
      await swatch.hover();
      const fieldColors = await value.evaluate((field) => {
        const probe = document.createElement('span');
        field.append(probe);
        probe.style.backgroundColor = 'var(--sniptale-color-field)';
        probe.style.color = 'var(--sniptale-control-focus-edge, var(--sniptale-color-field-focus))';
        const style = getComputedStyle(probe);
        const expected = { fill: style.backgroundColor, border: style.color };
        probe.remove();
        return expected;
      });
      await expect(swatch).toHaveCSS('cursor', 'pointer');
      await expect(value).toHaveCSS('background-color', fieldColors.fill);
      await expect(value).toHaveCSS('border-top-color', fieldColors.border);
      await swatch.click();
      const popup = page.locator('[data-ui="shared.ui.paint-selector.popup"]');
      await expect(popup).toBeVisible();
      await popup
        .getByRole('button', { name: label('highlighter.paintPicker.gradient'), exact: true })
        .click();
      await expect(
        popup.locator('[data-ui="shared.ui.paint-selector.gradient-editor"]')
      ).toBeVisible();
      await checkGradientEditor(panel, popup);
      await popup
        .getByRole('button', { name: label('highlighter.paintPicker.presets'), exact: true })
        .click();
      await checkTemplateFilter(popup, info);
      await page.keyboard.press('Escape');
      await expect(popup).toBeHidden();
      await expect(swatch).toBeFocused();
      await expect(hex).toHaveText(originalHex);
      await checkColorEntry(value, hex, host.origin, info);
      const paintBox = (await value.boundingBox())!;
      await checkNumericFields(sequence, paintBox.width, info);
    } finally {
      host.server.close();
    }
  });
}
