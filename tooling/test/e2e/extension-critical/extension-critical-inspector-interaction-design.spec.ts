import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import type { AppLocale, TranslationKey } from '../../../../apps/extension/src/platform/i18n';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { installReviewModeChoice } from '../support/quick-editor-media-fixture';

type Composition = { locale: AppLocale; theme: 'light' | 'dark' };
const sizes = [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
];
const ui = (page: Page, id: string) => page.locator(`[data-ui="${id}"]`);
const tr = (c: Composition, key: TranslationKey) => translate(key, c.locale);
const named = (owner: Page | Locator, c: Composition, key: TranslationKey) =>
  owner.getByRole('button', { name: tr(c, key), exact: true });
test.use({ actionTimeout: 10_000 });
test.setTimeout(120_000);

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const transitions = document.getAnimations().filter((animation) => {
      if (
        !(animation instanceof CSSTransition) ||
        animation.playState !== 'running' ||
        animation.timeline !== document.timeline ||
        animation.playbackRate <= 0
      ) {
        return false;
      }
      const endTime = animation.effect?.getComputedTiming().endTime;
      if (typeof endTime !== 'number' || !Number.isFinite(endTime)) return false;
      const currentTime = typeof animation.currentTime === 'number' ? animation.currentTime : 0;
      const remaining = (endTime - currentTime) / animation.playbackRate;
      return Number.isFinite(remaining) && remaining <= 1000;
    });
    if (transitions.length > 0) {
      let timer: number | undefined;
      try {
        await Promise.race([
          Promise.allSettled(transitions.map((animation) => animation.finished)),
          new Promise<void>((resolve) => {
            timer = window.setTimeout(resolve, 1000);
          }),
        ]);
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
      }
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false });
}

async function openReviewEditor(page: Page, extensionId: string, c: Composition) {
  await installReviewModeChoice(page);
  await page.setViewportSize(sizes[0]!);
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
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
    .toMatch(/^(ru|en)$/u);
  await page.evaluate(async ({ locale, theme }) => {
    localStorage.setItem('sniptale-locale-preference', locale);
    await chrome.storage.local.set({
      'sniptale-locale-preference': locale,
      'sniptale-theme-preference': theme,
    });
  }, c);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', c.locale);
  await expect(page.locator('html')).toHaveAttribute('data-theme', c.theme);
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles('tooling/test/e2e/fixtures/review-vp8-opus.webm');
  const material = page.getByRole('button', { name: 'review-vp8-opus.webm', exact: true }).first();
  await expect(material).toBeVisible({ timeout: 20_000 });
  await ui(page, 'gallery.import-progress').getByRole('button').click();
  await material.click();
  await ui(page, 'gallery.videoReview.enter').click();
  await named(page, c, 'gallery.videoReview.advancedEditing').click();
  const inspector = ui(page, 'gallery.videoReview.inspector');
  await expect(inspector).toHaveCSS('width', '330px');
  return inspector;
}

async function selectTrack(
  page: Page,
  track: 'source' | 'composition' | 'style' | 'text' | 'cursorMotion'
) {
  const header = page.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
  await header.scrollIntoViewIfNeeded();
  await header.click();
}

async function openProjectTab(page: Page, inspector: Locator, c: Composition, key: TranslationKey) {
  const workspace = inspector.locator('[data-ui="gallery.videoReview.projectWorkspace"]');
  if (!(await workspace.isVisible())) {
    await ui(page, 'gallery.videoReview.previewSettings').click();
    await expect(workspace).toBeVisible();
  }
  const nav = workspace.locator(
    ':scope > [data-ui="gallery.videoReview.inspectorSectionNavigation"]'
  );
  const tab = nav.getByRole('tab', { name: tr(c, key), exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

async function selectTrackTab(inspector: Locator, c: Composition, key: TranslationKey) {
  const nav = inspector.locator(
    '[data-ui="gallery.videoReview.trackWorkspace"] > [data-ui="gallery.videoReview.inspectorSectionNavigation"]'
  );
  const tab = nav.getByRole('tab', { name: tr(c, key), exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

async function openCompositionSection(
  page: Page,
  section: 'sequence-background' | 'sequence-video'
) {
  await selectTrack(page, 'composition');
  const sequence = ui(page, 'gallery.videoReview.sequencePositionInspector');
  await expect(sequence).toBeVisible();
  const tab = sequence.locator(`[role="tab"][aria-controls$="-${section}"]`);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  return sequence;
}

async function openCompositionAppearance(page: Page, c: Composition) {
  const sequence = await openCompositionSection(page, 'sequence-video');
  await choose(
    page,
    sequence,
    c,
    'gallery.videoReview.sequenceVideoStyle',
    'gallery.videoReview.sequenceVideo'
  );
  return sequence;
}

async function openVideoHeader(page: Page, inspector: Locator, c: Composition) {
  await selectTrack(page, 'style');
  await selectTrackTab(inspector, c, 'gallery.videoReview.styleHeader');
  await expect(inspector.locator('[data-track-panel="header"] [role="tablist"]')).toHaveCount(0);
}

async function open(page: Page, extensionId: string, c: Composition) {
  const inspector = await openReviewEditor(page, extensionId, c);
  await expect(inspector.locator('[data-ui="gallery.videoReview.trackWorkspace"]')).toBeVisible();
  await page.mouse.move(0, 0);
  return inspector;
}

async function checkDisclosureTypography(owner: Locator) {
  const page = owner.page();
  const details = owner.locator('details[data-ui="gallery.videoReview.disclosure"]').first();
  const summary = details.locator(':scope > summary');
  const heading = summary.locator(':scope > :is(h3, h4)');
  await summary.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const initial = await details.evaluate((node: HTMLDetailsElement) => node.open);
  const palette = await summary.evaluate((node) => {
    const probe = document.createElement('span');
    node.append(probe);
    const color = (role: string) => {
      probe.style.color = `var(--sniptale-color-${role})`;
      return getComputedStyle(probe).color;
    };
    const colors = {
      expanded: color('text-secondary'),
      collapsed: color('text-muted'),
      active: color('accent'),
    };
    probe.remove();
    return colors;
  });
  const expectText = async (color: string) => {
    for (const element of [summary, heading]) {
      await expect(element).toHaveCSS('color', color);
      await expect(element).toHaveCSS('font-weight', '600');
    }
  };
  for (const open of [initial, !initial]) {
    await expect(details).toHaveJSProperty('open', open);
    await page.mouse.move(0, 0);
    await summary.blur();
    await expectText(open ? palette.expanded : palette.collapsed);
    await summary.hover();
    await expectText(palette.active);
    await page.mouse.move(0, 0);
    await summary.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(summary).toBeFocused();
    expect(await summary.evaluate((node) => node.matches(':focus-visible'))).toBe(true);
    await expectText(palette.active);
    await summary.press('Enter');
  }
  await summary.blur();
  await expect(details).toHaveJSProperty('open', initial);
}

async function choose(
  page: Page,
  owner: Locator,
  c: Composition,
  option: TranslationKey,
  field: TranslationKey
) {
  const direct = named(owner, c, option);
  if (await direct.count()) await direct.click();
  else {
    await named(owner, c, field).and(owner.locator('[aria-haspopup="listbox"]')).click();
    await page.getByRole('option', { name: tr(c, option), exact: true }).click();
  }
}

async function titleHover(page: Page, row: Locator, control: Locator) {
  await row.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const idle = await control.evaluate((node) => getComputedStyle(node).backgroundColor);
  const name = row.locator('.sniptale-parameter-name');
  await name.hover();
  await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(control).toHaveCSS('background-color', idle);
  await control.hover();
  await expect
    .poll(() => control.evaluate((node) => getComputedStyle(node).backgroundColor))
    .not.toBe(idle);
}

async function canvasControls(
  page: Page,
  inspector: Locator,
  c: Composition,
  info: TestInfo,
  suffix: string
) {
  await openProjectTab(page, inspector, c, 'gallery.videoReview.canvas');
  const canvas = ui(page, 'gallery.videoReview.canvasSettings');
  await expect(canvas).toBeVisible();
  await capture(page, info, `inspector-before-${suffix}`);
  const format = named(canvas, c, 'videoEditor.sidebar.canvasFormatLabel');
  const row = format.locator('xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]');
  await titleHover(page, row, format);
  await row.locator('.sniptale-parameter-name').click();
  await expect(format).toHaveAttribute('aria-expanded', 'false');
  await format.click();
  await expect(format).toHaveAttribute('aria-expanded', 'true');
  await expect(format).toHaveCSS('height', '32px');
  const options = page.getByRole('option');
  const selected = page.getByRole('option', { selected: true });
  const neighbor = await options.evaluateAll((nodes) => {
    const index = nodes.findIndex((node) => node.getAttribute('aria-selected') === 'true');
    return index + 1 < nodes.length ? index + 1 : index - 1;
  });
  expect(neighbor).toBeGreaterThanOrEqual(0);
  await options.nth(neighbor).hover();
  for (const option of [selected, options.nth(neighbor)]) {
    await expect(option).toHaveCSS('min-height', '28px');
    await expect(option).toHaveCSS('font-size', '13px');
    await expect(option).toHaveCSS('line-height', '18px');
    await expect(option).toHaveCSS('font-weight', '400');
    await expect(option).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  const singleLine = options.filter({
    hasNot: page.locator('.sniptale-select-option-description'),
  });
  for (const option of await singleLine.all()) {
    const label = option.locator('.sniptale-interface-label').first();
    if ((await label.count()) && (await label.boundingBox())!.height <= 18)
      await expect(option).toHaveCSS('height', '28px');
  }
  const selectedBox = (await selected.boundingBox())!;
  const neighborBox = (await options.nth(neighbor).boundingBox())!;
  const gap =
    selectedBox.y < neighborBox.y
      ? neighborBox.y - selectedBox.y - selectedBox.height
      : selectedBox.y - neighborBox.y - neighborBox.height;
  expect(gap).toBeGreaterThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(format).toHaveAttribute('aria-expanded', 'false');
  await capture(page, info, `canvas-${suffix}`);
  await segmentFit(canvas.locator('[data-ui="shared.ui.compact-inspector.segmented-field"]'), [
    tr(c, 'gallery.videoReview.sourceCropFit'),
    tr(c, 'gallery.videoReview.sourceCropEnable'),
  ]);
}

async function segmentFit(row: Locator, labels: string[]) {
  const value = (await row.locator('.sniptale-parameter-value').count())
    ? row.locator('.sniptale-parameter-value')
    : row;
  const fit = await value.evaluate((node, texts) => {
    const existing = node.querySelector('button');
    if (!existing) throw new Error('Segmented field control absent');
    const style = getComputedStyle(existing);
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('Text measurement unavailable');
    context.font = style.font;
    const buttons = [...node.querySelectorAll('button')];
    const segmented = buttons.length === texts.length;
    const container = segmented ? buttons[0]!.parentElement! : node;
    const groupStyle = getComputedStyle(container);
    const gap = Number.parseFloat(groupStyle.columnGap) || 0;
    const padding = segmented
      ? Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
      : 16;
    const required =
      texts.reduce((sum, text) => sum + context.measureText(text).width + padding, 0) +
      gap * (texts.length - 1);
    return {
      segmented,
      required,
      available: container.clientWidth,
      clipped: buttons.some((button) => button.scrollWidth > button.clientWidth + 1),
    };
  }, labels);
  if (fit.required <= fit.available - 1) expect(fit.segmented).toBe(true);
  if (fit.segmented) expect(fit.clipped).toBe(false);
}

type EditAppearance = { borderWidth: string; borderColor: string; background: string };

async function editAppearance(control: Locator): Promise<EditAppearance> {
  return control.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      borderWidth: style.borderTopWidth,
      borderColor: style.borderTopColor,
      background: style.backgroundColor,
    };
  });
}

/**
 * Sequence-editor equivalent of the shared compact-inspector numeric, range, color, and mixed
 * vertical-rhythm checks. In the sequence editor, composition backdrop omits legacy frame
 * padding/radius/shadow/shadowColor controls; equivalent shared controls live under
 * composition -> sequence-video -> appearance:
 * - cameraRoundness (side-stepper NumericRow with '%' unit; plus sequenceBorder for 'px' unit)
 * - webcamShadow (inline range-field NumericRow with '%' unit)
 * - webcamShadowColor (inline ColorField revealed when webcamShadow > 0)
 */
async function numericControls(
  page: Page,
  inspector: Locator,
  appearance: Locator,
  c: Composition,
  info: TestInfo,
  suffix: string
) {
  const row = appearance.locator('[data-ui="shared.ui.compact-inspector.numeric-row"]').filter({
    has: page.getByRole('textbox', {
      name: tr(c, 'videoEditor.sidebar.cameraRoundness'),
      exact: true,
    }),
  });
  await row.scrollIntoViewIfNeeded();
  const field = row.locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]');
  const input = row.getByRole('textbox', {
    name: tr(c, 'videoEditor.sidebar.cameraRoundness'),
    exact: true,
  });
  await titleHover(page, row, field);
  await expect(row).toHaveCSS('height', '32px');
  await expect(field).toHaveCSS('height', '32px');
  const stepper = row.locator('[data-ui="shared.ui.compact-inspector.numeric-stepper"]');
  const decrease = stepper.getByRole('button').first();
  const increase = stepper.getByRole('button').last();
  await expect(decrease).toHaveCSS('width', '30px');
  await expect(increase).toHaveCSS('width', '30px');
  const entry = field.locator('.sniptale-numeric-entry');
  await entry.hover();
  await increase.hover();
  await expect(increase).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const fieldBounds = (await field.boundingBox())!;
  const decreaseBounds = (await decrease.boundingBox())!;
  const increaseBounds = (await increase.boundingBox())!;
  expect(decreaseBounds.x).toBeGreaterThanOrEqual(fieldBounds.x - 1);
  expect(increaseBounds.x + increaseBounds.width).toBeLessThanOrEqual(
    fieldBounds.x + fieldBounds.width + 1
  );
  expect(increaseBounds.x + increaseBounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const scroll = inspector.locator('.review-inspector-scroll');
  expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const unit = entry.locator(':scope > span');
  await expect(unit).toBeVisible();
  const unitText = await unit.innerText();
  const idleEntryBounds = (await entry.boundingBox())!;
  await entry.click();
  await expect(input).toBeFocused();
  await expect(unit).toBeVisible();
  await expect(unit).toHaveText(unitText);
  expect(await input.inputValue()).not.toContain(unitText);
  const editingGeometry = await input.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const entryBox = node.parentElement!.getBoundingClientRect();
    return {
      inputWidth: box.width,
      entryLeft: entryBox.left,
      entryRight: entryBox.right,
      entryWidth: entryBox.width,
    };
  });
  expect(editingGeometry.entryLeft).toBeGreaterThanOrEqual(fieldBounds.x);
  expect(editingGeometry.entryRight).toBeLessThanOrEqual(fieldBounds.x + fieldBounds.width);
  await info.attach(`numeric-editing-${suffix}`, {
    body: JSON.stringify({ idleEntryBounds, editingGeometry }),
    contentType: 'application/json',
  });
  const numericAppearance = await editAppearance(field);
  expect(numericAppearance.borderWidth).toBe('1px');
  expect(numericAppearance.borderColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(numericAppearance.background).not.toBe('rgba(0, 0, 0, 0)');
  await capture(page, info, `numeric-editing-${suffix}`);
  await expect(entry).toHaveCSS('outline-style', 'none');
  await expect(input).toHaveCSS('outline-style', 'none');
  await input.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(input).toBeFocused();
  await expect(field).toHaveCSS('outline-width', '1px');
  await expect(entry).toHaveCSS('outline-style', 'none');
  const initial = await input.inputValue();
  expect(await input.evaluate((node) => node.selectionEnd! - node.selectionStart!)).toBe(
    initial.length
  );
  await input.fill('123456');
  const longDraftGeometry = await input.evaluate((node) => {
    const style = getComputedStyle(node);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = style.font;
    return {
      contentWidth:
        node.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight),
      sixDigits: context.measureText('123456').width,
    };
  });
  expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await info.attach(`numeric-long-draft-${suffix}`, {
    body: JSON.stringify(longDraftGeometry),
    contentType: 'application/json',
  });
  await input.press('Escape');
  await row.locator('.sniptale-parameter-name').click();
  await expect(input).not.toBeFocused();
  const borderRow = appearance
    .locator('[data-ui="shared.ui.compact-inspector.numeric-row"]')
    .filter({
      has: page.getByRole('textbox', {
        name: tr(c, 'gallery.videoReview.sequenceBorder'),
        exact: true,
      }),
    });
  await expect(borderRow.locator('.sniptale-numeric-entry > span')).toHaveText('px');
  const shadowRow = appearance
    .locator('[data-ui="shared.ui.compact-inspector.numeric-row"]')
    .filter({
      has: page.getByRole('slider', {
        name: tr(c, 'gallery.videoReview.webcamShadow'),
        exact: true,
      }),
    });
  await shadowRow.scrollIntoViewIfNeeded();
  const range = shadowRow.locator('input[type="range"]');
  const initialShadow = await range.inputValue();
  const hit = await range.boundingBox();
  if (!hit) throw new Error('Inline range hit area unavailable');
  await page.mouse.click(hit.x + hit.width * 0.3, hit.y + hit.height / 2);
  await expect(range).not.toHaveValue(initialShadow);
  const clicked = await range.inputValue();
  await page.mouse.move(hit.x + hit.width * 0.3, hit.y + hit.height / 2);
  await page.mouse.down();
  await page.mouse.move(hit.x + hit.width * 0.5, hit.y + hit.height / 2);
  await page.mouse.up();
  await expect(range).not.toHaveValue(clicked);
  const accepted = await range.inputValue();
  await range.focus();
  await page.keyboard.down('ArrowRight');
  await range.press('Escape');
  await page.keyboard.up('ArrowRight');
  await expect(range).toHaveValue(accepted);
  const color = appearance.locator('[data-ui="shared.ui.compact-inspector.color-field"]').filter({
    hasText: tr(c, 'gallery.videoReview.webcamShadowColor'),
  });
  const colorTrigger = color.locator('[data-ui="shared.ui.color-selector.trigger"]');
  const value = color.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
  const colorEditor = color.locator('[data-ui="shared.ui.color-selector.value-editor"]');
  await color.scrollIntoViewIfNeeded();
  await color.locator('.sniptale-parameter-name').click();
  await expect(colorEditor).toHaveCount(0);
  await expect(value).toBeVisible();
  await value.hover();
  const valueBounds = (await value.boundingBox())!;
  await page.mouse.move(
    valueBounds.x + valueBounds.width / 2,
    valueBounds.y + valueBounds.height / 2
  );
  await page.mouse.down();
  await page.screenshot({
    path: info.outputPath(`color-activation-${suffix}.png`),
    fullPage: false,
  });
  await page.mouse.up();
  await expect(colorEditor).toBeVisible();
  const colorInput = colorEditor.locator('input');
  await expect(colorInput).toBeFocused();
  await expect(colorInput).toHaveCSS('outline-style', 'none');
  expect(await editAppearance(colorTrigger)).toEqual(numericAppearance);
  await capture(page, info, `color-editing-${suffix}`);
  await colorInput.press('Escape');
  await expect(colorEditor).toHaveCount(0);
  await expect(value).toBeFocused();
  await value.press('Enter');
  await expect(colorEditor).toBeVisible();
  await expect(colorInput).toBeFocused();
  await expect(colorEditor).toHaveCSS('outline-width', '1px');
  await colorInput.press('Escape');
  await expect(color).toHaveAttribute('data-layout', 'inline');
  await checkMixedRhythm(appearance, c);
  const swatch = color.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
  await expect(swatch).toHaveCSS('width', '33px');
  await expect(swatch).toHaveCSS('height', '30px');
  await expect(swatch.locator(':scope > span')).toHaveCSS('width', '16px');
  await expect(swatch.locator(':scope > span')).toHaveCSS('height', '16px');
  await capture(page, info, `numeric-${suffix}`);
  return numericAppearance;
}

async function checkMixedRhythm(appearance: Locator, c: Composition) {
  const stacks: TranslationKey[][] = [
    [
      'videoEditor.sidebar.cameraShape',
      'videoEditor.sidebar.cameraRoundness',
      'gallery.videoReview.webcamMirror',
    ],
    [
      'gallery.videoReview.webcamShadow',
      'gallery.videoReview.webcamShadowDirection',
      'gallery.videoReview.webcamShadowColor',
    ],
  ];
  for (const keys of stacks) {
    const positions = [];
    for (const key of keys) {
      const name = appearance.getByText(tr(c, key), { exact: true });
      const geometry = await name.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        const row = node.closest('.sniptale-parameter-row')!;
        return { top: text.top, left: text.left, height: row.getBoundingClientRect().height };
      });
      positions.push(geometry);
    }
    for (let index = 0; index < positions.length; index++) {
      expect(positions[index]!.height).toBeCloseTo(32, 0);
      expect(positions[index]!.left).toBeCloseTo(positions[0]!.left, 0);
      if (index) expect(positions[index]!.top - positions[index - 1]!.top).toBeCloseTo(36, 0);
    }
  }
}

async function remainingSceneControls(
  page: Page,
  inspector: Locator,
  background: Locator,
  c: Composition,
  info: TestInfo
) {
  expect((await inspector.boundingBox())!.width).toBeGreaterThanOrEqual(320);
  await selectTrack(page, 'text');
  await selectTrackTab(inspector, c, 'gallery.videoReview.captionDisplayTab');
  const captionScene = ui(page, 'gallery.videoReview.captionScene');
  await expect(captionScene).toBeVisible();
  const captionChoice = captionScene.locator(
    '[data-ui="shared.ui.compact-inspector.state-choice"]'
  );
  const captionGroup = captionChoice.getByRole('radiogroup', {
    name: tr(c, 'gallery.videoReview.captionsEnabled'),
    exact: true,
  });
  await expect(captionGroup).toBeVisible();
  const captionOff = captionGroup.getByRole('radio', {
    name: tr(c, 'shared.ui.stateChoice.off'),
    exact: true,
  });
  const captionOn = captionGroup.getByRole('radio', {
    name: tr(c, 'shared.ui.stateChoice.on'),
    exact: true,
  });
  await expect(captionOff).toBeEnabled();
  await expect(captionOn).toBeEnabled();
  const captionName = captionChoice.locator('.sniptale-parameter-name').first();
  expect((await captionName.boundingBox())!.height).toBe(32);
  const initiallyOn = (await captionOn.getAttribute('aria-checked')) === 'true';
  await expect(captionOff).toHaveAttribute('aria-checked', initiallyOn ? 'false' : 'true');
  await (initiallyOn ? captionOff : captionOn).click();
  await expect(captionOn).toHaveAttribute('aria-checked', initiallyOn ? 'false' : 'true');
  await expect(captionOff).toHaveAttribute('aria-checked', initiallyOn ? 'true' : 'false');
  if (initiallyOn) {
    await expect(captionScene.locator('.review-caption-disabled-hint')).toBeVisible();
    await expect(captionScene.locator('.review-caption-dependent')).toHaveCount(0);
  } else {
    await expect(captionScene.locator('.review-caption-dependent')).toBeVisible();
    await expect(captionScene.locator('.review-caption-disabled-hint')).toHaveCount(0);
  }
  await (initiallyOn ? captionOn : captionOff).click();
  await expect(captionOn).toHaveAttribute('aria-checked', initiallyOn ? 'true' : 'false');
  await expect(captionOff).toHaveAttribute('aria-checked', initiallyOn ? 'false' : 'true');
  await openVideoHeader(page, inspector, c);
  const header = ui(page, 'window-header-settings');
  await expect(header).toBeVisible();
  const headerRows = header.locator(
    ':scope > [data-ui="shared.ui.compact-inspector.segmented-field"]'
  );
  const geometry = await headerRows.evaluateAll((rows) =>
    rows.map((row) => {
      const name = row.querySelector('.sniptale-parameter-name')!;
      const range = document.createRange();
      range.selectNodeContents(name);
      return {
        layout: row.getAttribute('data-layout'),
        top: range.getBoundingClientRect().top,
        height: row.getBoundingClientRect().height,
      };
    })
  );
  for (let index = 1; index < geometry.length; index++)
    expect(geometry[index]!.top - geometry[index - 1]!.top).toBeCloseTo(
      geometry[index - 1]!.height + 4,
      0
    );
  await headerRows.first().scrollIntoViewIfNeeded();
  await capture(page, info, 'header-repaired');
  await openProjectTab(page, inspector, c, 'gallery.videoReview.presentation');
  const presentation = ui(page, 'gallery.videoReview.presentationInspector');
  await expect(presentation).toBeVisible();
  for (const slotKey of [
    'gallery.videoReview.presentationIntro',
    'gallery.videoReview.presentationOutro',
  ] as const) {
    const slotTab = presentation.getByRole('tab', { name: tr(c, slotKey), exact: true });
    await slotTab.click();
    await expect(slotTab).toHaveAttribute('aria-selected', 'true');
    const segments = presentation.locator('.sniptale-parameter-unlabelled');
    await expect(segments).toHaveCount(1);
    const inset = await segments.first().evaluate((node) => {
      const value = node.querySelector('.sniptale-property-choice')!;
      return value.getBoundingClientRect().left - node.parentElement!.getBoundingClientRect().left;
    });
    expect(inset).toBeCloseTo(8, 0);
  }
  await presentation.locator('.sniptale-parameter-unlabelled').first().scrollIntoViewIfNeeded();
  await capture(page, info, 'presentation-repaired');
  await selectTrack(page, 'cursorMotion');
  await selectTrackTab(inspector, c, 'gallery.videoReview.cameraTab');
  const cursor = ui(page, 'cursorFocusPath.settings');
  await expect(cursor).toBeVisible();
  await checkDisclosureTypography(cursor);
  await cursor.scrollIntoViewIfNeeded();
  const choices = cursor.locator('.sniptale-property-choice');
  const widths = await choices.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().width)
  );
  expect(widths.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  const cursorNames = cursor.locator(
    '[data-ui="shared.ui.compact-inspector.segmented-field"] > .sniptale-parameter-name'
  );
  const cursorRows = await cursorNames.evaluateAll((nodes) =>
    nodes.slice(0, 3).map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return {
        top: range.getBoundingClientRect().top,
        height: node.parentElement!.getBoundingClientRect().height,
      };
    })
  );
  for (let index = 1; index < cursorRows.length; index++)
    expect(cursorRows[index]!.top - cursorRows[index - 1]!.top).toBeCloseTo(
      cursorRows[index - 1]!.height + 4,
      0
    );
  await capture(page, info, 'cursor-repaired');
  await openCompositionSection(page, 'sequence-background');
  await choose(
    page,
    background,
    c,
    'gallery.videoReview.backgroundImage',
    'gallery.videoReview.background'
  );
  const picker = background.locator('[data-ui="background.image.picker"]');
  await picker.scrollIntoViewIfNeeded();
  const edges = await picker.evaluate((node) => {
    const row = node.parentElement!.querySelector('.sniptale-parameter-row')!;
    const first = node.firstElementChild!;
    return {
      left: first.getBoundingClientRect().left,
      right:
        node.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(node).paddingRight),
      rowLeft:
        row.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(row).paddingLeft),
      rowRight:
        row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight),
    };
  });
  expect(edges.left).toBeCloseTo(edges.rowLeft, 0);
  expect(edges.right).toBeCloseTo(edges.rowRight, 0);
  await capture(page, info, 'background-image-repaired');
}

async function resizeInspectorWidth(page: Page, inspector: Locator, targetWidth: number) {
  const resize = ui(page, 'gallery.videoReview.resizeInspector');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = await inspector.boundingBox();
    const handle = await resize.boundingBox();
    if (!before || !handle) throw new Error('Inspector resize owner unavailable');
    if (Math.abs(before.width - targetWidth) < 1) return;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 12);
    await page.mouse.down();
    await page.mouse.move(
      handle.x + handle.width / 2 + (before.width - targetWidth),
      handle.y + 12
    );
    await page.mouse.up();
  }
}

async function actionInformationAlignment(
  page: Page,
  inspector: Locator,
  c: Composition,
  info: TestInfo
) {
  const toolbar = ui(page, 'gallery.videoReview.toolbar');
  const scroll = inspector.locator('.review-inspector-scroll');
  const properties = ui(page, 'gallery.videoReview.actionProperties');
  const measureParameterEdges = () =>
    properties
      .locator('.sniptale-parameter-row')
      .first()
      .evaluate((row) => {
        const name = row.querySelector('.sniptale-parameter-name');
        const value = row.querySelector('.sniptale-parameter-value');
        if (!name || !value) throw new Error('Missing adjacent parameter row name or value');
        const rowBox = row.getBoundingClientRect();
        return {
          rowLeft: rowBox.left,
          rowWidth: rowBox.width,
          left: name.getBoundingClientRect().left,
          right: value.getBoundingClientRect().right,
        };
      });
  const checkActionInfo = async (
    track: 'mouse' | 'keyboard',
    addKey: 'gallery.videoReview.addMousePress' | 'gallery.videoReview.addKeyPress',
    captureName: string
  ) => {
    const header = page.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
    await header.scrollIntoViewIfNeeded();
    await header.click();
    await named(toolbar, c, addKey).click();
    await expect(properties).toBeVisible();
    if (track === 'keyboard') {
      const chordInput = properties.locator(
        `[aria-label="${tr(c, 'gallery.videoReview.chooseChordKey')}"]`
      );
      if (await chordInput.isVisible()) {
        await chordInput.focus();
        await page.keyboard.press('Control+Shift+K');
      }
    }
    const firstParamTab = properties
      .locator('[role="tab"]:not([aria-controls$="-information"])')
      .first();
    if (
      (await properties.locator('.sniptale-parameter-row').count()) === 0 &&
      (await firstParamTab.isVisible())
    ) {
      await firstParamTab.click();
    }
    await expect(properties.locator('.sniptale-parameter-row').first()).toBeVisible();
    const paramEdges = await measureParameterEdges();
    const infoTab = properties.locator('[role="tab"][aria-controls$="-information"]');
    if (await infoTab.isVisible()) await infoTab.click();
    const infoList = properties.locator('dl.review-action-info');
    await expect(infoList).toBeVisible();
    const firstRow = infoList.locator('.review-action-info-row').first();
    const dt = firstRow.locator('dt');
    const dd = firstRow.locator('dd');
    await expect(dt).toHaveCSS('font-size', '13px');
    await expect(dt).toHaveCSS('line-height', '18px');
    await expect(dd).toHaveCSS('font-size', '13px');
    await expect(dd).toHaveCSS('line-height', '18px');
    const infoEdges = await firstRow.evaluate((row) => {
      const term = row.querySelector('dt')!;
      const value = row.querySelector('dd')!;
      const rowBox = row.getBoundingClientRect();
      return {
        rowLeft: rowBox.left,
        rowWidth: rowBox.width,
        left: term.getBoundingClientRect().left,
        right: value.getBoundingClientRect().right,
        tabular: getComputedStyle(value).fontVariantNumeric,
        minHeight: Number.parseFloat(getComputedStyle(row).minHeight),
      };
    });
    expect(Math.abs(infoEdges.rowWidth - paramEdges.rowWidth)).toBeLessThanOrEqual(1);
    expect(Math.abs(infoEdges.left - paramEdges.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(infoEdges.right - paramEdges.right)).toBeLessThanOrEqual(1);
    expect(infoEdges.tabular).toContain('tabular-nums');
    expect(infoEdges.minHeight).toBeGreaterThanOrEqual(28);
    expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await capture(page, info, `${captureName}-1280`);
  };

  await checkActionInfo('mouse', 'gallery.videoReview.addMousePress', 'mouse-action-info');
  await checkActionInfo('keyboard', 'gallery.videoReview.addKeyPress', 'keyboard-action-info');

  await page.setViewportSize({ width: 1200, height: 560 });
  const narrowOverflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scroller: (() => {
      const node = document.querySelector('.review-inspector-scroll');
      return node ? node.scrollWidth - node.clientWidth : 0;
    })(),
  }));
  expect(narrowOverflow.doc).toBeLessThanOrEqual(0);
  expect(narrowOverflow.scroller).toBeLessThanOrEqual(0);
  await capture(page, info, 'keyboard-action-info-1200');

  await page.setViewportSize(sizes[1]!);
  await resizeInspectorWidth(page, inspector, 800);
  const showAll = named(inspector, c, 'scenario.editor.inspectorShowAll');
  if (await showAll.isVisible()) await showAll.click();
  await expect(
    properties.locator('[data-section="information"] dl.review-action-info')
  ).toBeVisible();
  const measureWideGeometry = () =>
    properties.evaluate((root) => {
      const infoRow = root.querySelector('[data-section="information"] dl > div');
      const dt = infoRow?.querySelector('dt');
      const dd = infoRow?.querySelector('dd');
      const paramRow = root.querySelector('.sniptale-parameter-row');
      const paramName = paramRow?.querySelector('.sniptale-parameter-name');
      const paramValue = paramRow?.querySelector('.sniptale-parameter-value');
      if (!infoRow || !dt || !dd || !paramRow || !paramName || !paramValue) {
        throw new Error('Missing action info or adjacent parameter row in wide mode');
      }
      const infoBox = infoRow.getBoundingClientRect();
      const dtBox = dt.getBoundingClientRect();
      const ddBox = dd.getBoundingClientRect();
      const paramBox = paramRow.getBoundingClientRect();
      const paramNameBox = paramName.getBoundingClientRect();
      const paramValueBox = paramValue.getBoundingClientRect();
      const scroller = root.closest('.review-inspector-scroll');
      const sameColumn = Math.abs(infoBox.left - paramBox.left) <= 1;
      return {
        dtLeftDelta: sameColumn ? Math.abs(dtBox.left - paramNameBox.left) : 0,
        dtLeftInsetDelta: Math.abs(dtBox.left - infoBox.left - (paramNameBox.left - paramBox.left)),
        ddRightDelta: sameColumn ? Math.abs(ddBox.right - paramValueBox.right) : 0,
        ddRightInsetDelta: Math.abs(
          ddBox.right - infoBox.left - (paramValueBox.right - paramBox.left)
        ),
        rowWidthDelta: Math.abs(infoBox.width - paramBox.width),
        horizontalOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : 0,
        dtWidth: dtBox.width,
        scrollerWidth: scroller ? scroller.getBoundingClientRect().width : 0,
      };
    });
  const assertWideGeometry = (geometry: Awaited<ReturnType<typeof measureWideGeometry>>) => {
    expect(geometry.dtLeftDelta).toBeLessThanOrEqual(1);
    expect(geometry.dtLeftInsetDelta).toBeLessThanOrEqual(1);
    expect(geometry.ddRightDelta).toBeLessThanOrEqual(1);
    expect(geometry.ddRightInsetDelta).toBeLessThanOrEqual(1);
    expect(geometry.rowWidthDelta).toBeLessThanOrEqual(1);
    expect(geometry.horizontalOverflow).toBeLessThanOrEqual(1);
  };
  assertWideGeometry(await measureWideGeometry());
  await capture(page, info, 'keyboard-action-info-1920');

  const chromeDelta = await page.evaluate(() => {
    const inspectorEl = document.querySelector('[data-ui="gallery.videoReview.inspector"]')!;
    const scrollerEl = document.querySelector('.review-inspector-scroll')!;
    const scrollerStyle = getComputedStyle(scrollerEl);
    const contentWidth =
      scrollerEl.clientWidth -
      Number.parseFloat(scrollerStyle.paddingLeft) -
      Number.parseFloat(scrollerStyle.paddingRight);
    return inspectorEl.getBoundingClientRect().width - contentWidth;
  });
  for (const breakpointWidth of [523, 524, 525]) {
    await resizeInspectorWidth(page, inspector, Math.round(breakpointWidth + chromeDelta));
    const breakpointGeometry = await measureWideGeometry();
    assertWideGeometry(breakpointGeometry);
    if (breakpointWidth === 523) expect(breakpointGeometry.dtWidth).toBeCloseTo(120, 0);
    else expect(breakpointGeometry.dtWidth).toBeLessThan(115);
    if (breakpointWidth === 524) await capture(page, info, 'keyboard-action-info-breakpoint-524');
  }
}

async function clearControl(
  page: Page,
  inspector: Locator,
  c: Composition,
  info: TestInfo,
  numericAppearance: EditAppearance
) {
  await openVideoHeader(page, inspector, c);
  const header = inspector.locator('[data-ui="window-header-settings"]');
  await expect(header).toBeVisible();
  await segmentFit(header.locator('.sniptale-parameter-unlabelled').first(), [
    tr(c, 'windowHeader.none'),
    tr(c, 'windowHeader.browser'),
    tr(c, 'windowHeader.application'),
  ]);
  await choose(page, header, c, 'windowHeader.browser', 'windowHeader.type');
  const input = header.getByRole('textbox', { name: tr(c, 'windowHeader.tabTitle'), exact: true });
  await input.fill('A long editable tab title for the narrow inspector reference');
  await input.press('Enter');
  const row = input.locator('xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]');
  const clear = row.getByRole('button', {
    name: tr(c, 'shared.ui.clearField').replace('{field}', tr(c, 'windowHeader.tabTitle')),
    exact: true,
  });
  await page.mouse.move(0, 0);
  await expect(clear).toHaveCSS('opacity', '0');
  await row.locator('.sniptale-parameter-name').hover();
  await expect(clear).toHaveCSS('opacity', '0');
  await expect(input).toHaveCSS('height', '32px');
  await expect(input).toHaveCSS('font-weight', '400');
  await expect(input).toHaveCSS('padding-right', '28px');
  const idleInputBg = await input.evaluate((node) => getComputedStyle(node).backgroundColor);
  await input.hover();
  await expect(clear).toHaveCSS('cursor', 'pointer');
  await expect(input).not.toHaveCSS('background-color', idleInputBg);
  await expect(input).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect(clear).toHaveCSS('opacity', '1');
  await input.focus();
  expect(await editAppearance(input)).toEqual(numericAppearance);
  await page.keyboard.press('Tab');
  await expect(clear).toBeFocused();
  await expect(clear).toHaveCSS('opacity', '1');
  await page.keyboard.press('Shift+Tab');
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS('outline-width', '1px');
  const focusPaint = await input.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-field-focus)';
    node.parentElement!.appendChild(probe);
    const neutral = getComputedStyle(probe).color;
    probe.remove();
    return { actual: getComputedStyle(node).outlineColor, neutral };
  });
  expect(focusPaint.actual).toBe(focusPaint.neutral);
  await page.keyboard.press('Tab');
  await expect(clear).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await input.fill('A retained browser title');
  await input.press('Enter');
  await input.hover();
  await expect(clear).toHaveCSS('opacity', '1');
  await clear.click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await capture(page, info, 'clear-narrow');
  await expect(input).toHaveAttribute('placeholder', tr(c, 'windowHeader.tabTitlePlaceholder'));
  const address = header.getByRole('textbox', { name: tr(c, 'windowHeader.address'), exact: true });
  await address.fill('');
  await address.press('Enter');
  await expect(address).toHaveAttribute('placeholder', 'example.com');
  const hint = await address.evaluate((node) => {
    const style = getComputedStyle(node, '::placeholder');
    const channels = (color: string) => color.match(/[\d.]+/gu)?.map(Number) ?? [];
    const layers: number[][] = [];
    for (let element: Element | null = node; element; element = element.parentElement)
      layers.push(channels(getComputedStyle(element).backgroundColor));
    const background = layers.reverse().reduce(
      (base, layer) => {
        const alpha = layer[3] ?? 1;
        return base.map((channel, index) => (layer[index] ?? 0) * alpha + channel * (1 - alpha));
      },
      [255, 255, 255]
    );
    const luminance = (rgb: number[]) =>
      rgb.reduce((sum, channel, index) => {
        const value = channel / 255;
        return (
          sum +
          (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) *
            ([0.2126, 0.7152, 0.0722][index] ?? 0)
        );
      }, 0);
    const text = luminance(channels(style.color).slice(0, 3));
    const surface = luminance(background);
    const contrast = (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
    return {
      color: style.color,
      background,
      contrast,
      opacity: style.opacity,
      fontStyle: style.fontStyle,
    };
  });
  await info.attach(`placeholder-${c.theme}`, {
    body: JSON.stringify(hint),
    contentType: 'application/json',
  });
  expect(hint.contrast).toBeGreaterThanOrEqual(4.5);
  expect(hint.opacity).toBe('1');
  expect(hint.fontStyle).toBe('italic');
  await expect(address).toHaveCSS('font-style', 'normal');
  for (const width of [800, 320]) {
    await page.setViewportSize(sizes[1]!);
    await resizeInspectorWidth(page, inspector, width);
    await address.scrollIntoViewIfNeeded();
    const addressRow = address.locator(
      'xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]'
    );
    const file = named(header, c, 'windowHeader.fileIcon');
    const site = named(header, c, 'windowHeader.favicon');
    await expect
      .poll(async () => {
        const rowBox = await addressRow.boundingBox();
        const fileBox = await file.boundingBox();
        return rowBox && fileBox
          ? Math.abs(rowBox.x + rowBox.width - 8 - fileBox.x - fileBox.width)
          : Infinity;
      })
      .toBeLessThanOrEqual(1);
    const inputBox = await address.boundingBox();
    const siteBox = await site.boundingBox();
    const fileBox = await file.boundingBox();
    if (!inputBox || !siteBox || !fileBox) throw new Error('Address controls unavailable');
    expect(Math.abs(inputBox.y - siteBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(siteBox.y - fileBox.y)).toBeLessThanOrEqual(1);
    expect(siteBox.x - inputBox.x - inputBox.width).toBeLessThanOrEqual(8);
    if (width === 800) expect(inputBox.width).toBeGreaterThan(250);
    await capture(page, info, `address-${width}`);
  }
}

for (const locale of ['ru', 'en'] as const)
  for (const theme of ['light', 'dark'] as const) {
    const c: Composition = { locale, theme };
    test(`actual inspector interaction ${locale} ${theme}`, async ({}, info) => {
      const launched = await launchExtensionBrowser({ viewport: sizes[0]! });
      let page: Page | undefined;
      try {
        page = await launched.context.newPage();
        const inspector = await open(page, launched.extensionId, c);
        const background = ui(page, 'gallery.videoReview.backgroundInspector');
        let numericAppearance: EditAppearance | undefined;
        for (const size of sizes) {
          await page.setViewportSize(size);
          await canvasControls(page, inspector, c, info, String(size.width));
          await openCompositionSection(page, 'sequence-background');
          await choose(
            page,
            background,
            c,
            'gallery.videoReview.backgroundSolid',
            'gallery.videoReview.background'
          );
          await segmentFit(
            background
              .locator('[data-ui="shared.ui.compact-inspector.segmented-field"]')
              .filter({ hasText: tr(c, 'gallery.videoReview.backgroundType') }),
            [
              tr(c, 'gallery.videoReview.backgroundNone'),
              tr(c, 'gallery.videoReview.backgroundSolid'),
              tr(c, 'gallery.videoReview.backgroundImage'),
            ]
          );
          const appearance = await openCompositionAppearance(page, c);
          numericAppearance = await numericControls(
            page,
            inspector,
            appearance,
            c,
            info,
            String(size.width)
          );
        }
        await resizeInspectorWidth(page, inspector, 320);
        await canvasControls(page, inspector, c, info, 'narrow');
        await clearControl(page, inspector, c, info, numericAppearance!);
        await remainingSceneControls(page, inspector, background, c, info);
      } catch (error) {
        if (page && !page.isClosed())
          await page.screenshot({ path: info.outputPath('failure-ui.png'), fullPage: false });
        throw error;
      } finally {
        await closeExtensionBrowser(launched, { removeUserDataDir: true });
      }
    });
  }

for (const [locale, theme] of [
  ['en', 'light'],
  ['ru', 'dark'],
] as const) {
  const c: Composition = { locale, theme };
  test(`actual action information alignment ${locale} ${theme}`, async ({}, info) => {
    const launched = await launchExtensionBrowser({ viewport: sizes[0]! });
    let page: Page | undefined;
    try {
      page = await launched.context.newPage();
      const inspector = await openReviewEditor(page, launched.extensionId, c);
      await actionInformationAlignment(page, inspector, c, info);
    } catch (error) {
      if (page && !page.isClosed())
        await page.screenshot({ path: info.outputPath('failure-ui.png'), fullPage: false });
      throw error;
    } finally {
      await closeExtensionBrowser(launched, { removeUserDataDir: true });
    }
  });
}
