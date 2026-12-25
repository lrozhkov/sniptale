import { switchScenarioMode } from './scenario-mode';
import { openScenarioOutput } from './scenario-editor-visual.helpers';
import { expect, type Locator } from '@playwright/test';
import { test as extensionTest } from '../support/extension-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { createTranslator } from '../support/catalog-fixture';
import { chooseInspectorValue } from '../support/inspector-utilities';
import { openVisualHarness } from './scenario-editor-visual.helpers';

const test = extensionTest.extend<{ parityOrigin: string }>({
  parityOrigin: async ({}, use) => {
    // Both locale variants seed the same recording and image workspace identities.
    const { origin, server } = await startHostServer();
    try {
      await use(origin);
    } finally {
      const closed = server[Symbol.asyncDispose]();
      server.closeAllConnections();
      await closed;
    }
  },
});

function pickerGeometry(picker: Locator) {
  return picker.evaluate((node) => {
    const css = getComputedStyle(node);
    const input = node.querySelector<HTMLInputElement>('input[spellcheck="false"]')!;
    const inputStyle = getComputedStyle(input);
    return {
      inset: css.padding,
      width: css.width,
      radius: css.borderRadius,
      planeHeight: getComputedStyle(node.querySelector('.sniptale-color-plane')!).height,
      inputPadding: inputStyle.paddingInline,
      inputBorder: inputStyle.borderTopWidth,
      footerInset: getComputedStyle(node.lastElementChild!).paddingTop,
    };
  });
}

function trackTabsGeometry(tabs: Locator) {
  return tabs.evaluate((node) => {
    const css = getComputedStyle(node);
    const buttons = Array.from(node.querySelectorAll('[role="tab"]'));
    const selected = getComputedStyle(node.querySelector('[aria-selected="true"]')!);
    return {
      inset: css.padding,
      gap: css.columnGap,
      radius: css.borderRadius,
      buttonHeight: selected.height,
      selectedBackground: selected.backgroundColor,
      horizontal: buttons.every(
        (button) => button.getBoundingClientRect().top === buttons[0]!.getBoundingClientRect().top
      ),
    };
  });
}

function fieldGeometry(trigger: Locator) {
  return trigger.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const icon = node.querySelector('svg.lucide-chevron-down')!.getBoundingClientRect();
    const row = node.closest('.sniptale-parameter-row')!;
    const field = row.querySelector('.sniptale-parameter-value')!.getBoundingClientRect();
    return {
      height: rect.height,
      border: style.borderTop,
      radius: style.borderRadius,
      background: style.backgroundColor,
      font: style.font,
      inset: style.padding,
      iconHeight: icon.height,
      iconRight: Math.round(rect.right - icon.right),
      iconCenter: Math.round((icon.top + icon.bottom - rect.top - rect.bottom) / 2),
      fieldCenter: Math.round((field.top + field.bottom - rect.top - rect.bottom) / 2),
    };
  });
}

function menuGeometry(menu: Locator) {
  return menu.evaluate((node) => {
    const style = getComputedStyle(node);
    const option = node.querySelector('[aria-selected="true"]')!;
    const selected = getComputedStyle(option);
    return {
      inset: style.padding,
      radius: style.borderRadius,
      background: style.backgroundColor,
      font: selected.font,
      optionInset: selected.padding,
      optionHeight: selected.minHeight,
      selectedBackground: selected.backgroundColor,
    };
  });
}

function swatchGeometry(trigger: Locator) {
  return trigger.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const swatch = node.firstElementChild!.getBoundingClientRect();
    const x =
      (box.left +
        box.right +
        parseFloat(style.borderLeftWidth) -
        parseFloat(style.borderRightWidth)) /
      2;
    const y =
      (box.top +
        box.bottom +
        parseFloat(style.borderTopWidth) -
        parseFloat(style.borderBottomWidth)) /
      2;
    return {
      height: box.height,
      centerX: Math.round(Math.abs((swatch.left + swatch.right) / 2 - x)),
      centerY: Math.round(Math.abs((swatch.top + swatch.bottom) / 2 - y)),
    };
  });
}

function playGeometry(play: Locator) {
  return play.evaluate((node) => {
    const css = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    const radius = css.borderTopLeftRadius;
    return {
      width: box.width,
      height: box.height,
      radius,
      rounded: parseFloat(radius) >= (radius.endsWith('%') ? 50 : box.width / 2),
      background: css.backgroundColor,
      border: css.borderTop,
    };
  });
}

async function rowPitch(first: Locator, second: Locator) {
  const top = (trigger: Locator) =>
    trigger.evaluate(
      (node) => node.closest('.sniptale-parameter-row')!.getBoundingClientRect().top
    );
  return Math.round((await top(second)) - (await top(first)));
}

for (const { locale, theme, size } of [
  { locale: 'ru', theme: 'light', size: { width: 1280, height: 800 } },
  { locale: 'en', theme: 'dark', size: { width: 1920, height: 900 } },
] as const) {
  test(`scenario controls match the Gallery source track in ${locale} ${theme}`, async ({
    page,
    parityOrigin,
  }, info) => {
    const t = createTranslator(locale);
    await page.setViewportSize(size);
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
    });
    await page.goto(`${parityOrigin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page
      .locator('[data-gallery-keyboard-id="recording:beta-v1-recording"]')
      .getByRole('button', { name: 'beta-v1.webm', exact: true })
      .first()
      .click();
    const enter = page.locator('[data-ui="gallery.videoReview.enter"]');
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    await expect(dialog.or(enter)).toBeVisible();
    if (await enter.isVisible()) await enter.click();
    const advanced = dialog.getByRole('button', {
      name: t('gallery.videoReview.advancedEditing'),
      exact: true,
    });
    await expect(advanced).toBeVisible();
    await advanced.click();
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
    const projectWorkspace = inspector.locator('[data-ui="gallery.videoReview.projectWorkspace"]');
    await expect(projectWorkspace).toBeVisible();
    const galleryTabs = projectWorkspace.getByRole('tablist', {
      name: t('gallery.videoReview.trackSections'),
      exact: true,
    });
    const canvasTab = galleryTabs.getByRole('tab', {
      name: t('gallery.videoReview.canvas'),
      exact: true,
    });
    await canvasTab.click();
    await expect(canvasTab).toHaveAttribute('aria-selected', 'true');
    await page.mouse.move(0, 0);
    const galleryTabsStyle = await trackTabsGeometry(galleryTabs);
    expect(galleryTabsStyle).toMatchObject({ horizontal: true, buttonHeight: '28px' });
    const canvas = inspector.locator('[data-ui="gallery.videoReview.canvasSettings"]');
    await expect(canvas).toBeVisible();
    const gallerySelect = canvas.getByRole('button', {
      name: t('videoEditor.sidebar.canvasFormatLabel'),
      exact: true,
    });
    const galleryResolution = canvas.getByRole('button', {
      name: t('videoEditor.sidebar.canvasResolutionLabel'),
      exact: true,
    });
    const menu = page.getByRole('listbox');
    const galleryPlay = await playGeometry(dialog.locator('button[data-play-toggle]'));
    const galleryField = await fieldGeometry(gallerySelect);
    expect(galleryField).toMatchObject({ height: 32, iconCenter: 0, fieldCenter: 0 });
    const galleryPitch = await rowPitch(gallerySelect, galleryResolution);
    expect(galleryPitch).toBe(38);
    await gallerySelect.click();
    const galleryMenu = await menuGeometry(menu);
    await page.screenshot({
      path: info.outputPath('gallery-dropdown.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    const paintTrigger = '[data-ui="shared.ui.paint-selector.trigger"]';
    const colorTrigger = '[data-ui="shared.ui.color-selector.picker-trigger"]';
    const paintPicker = page.locator('[data-ui="shared.ui.paint-selector.popup"]');
    const colorPicker = page.locator('[data-ui="shared.ui.color-selector.picker"]');
    const watermarkTab = galleryTabs.getByRole('tab', {
      name: t('gallery.videoReview.watermark'),
      exact: true,
    });
    await watermarkTab.click();
    await expect(watermarkTab).toHaveAttribute('aria-selected', 'true');
    const watermark = inspector.locator('[data-ui="gallery.videoReview.watermarkInspector"]');
    await chooseInspectorValue(
      page,
      watermark,
      t('gallery.videoReview.watermark'),
      t('gallery.videoReview.watermarkText')
    );
    await watermark.locator(colorTrigger).click();
    await expect(colorPicker).toBeVisible();
    const galleryColor = await pickerGeometry(colorPicker);
    expect(galleryColor).toMatchObject({ inset: '12px', footerInset: '12px' });
    await page.screenshot({ path: info.outputPath('gallery-color-picker.png') });
    await page.keyboard.press('Escape');
    const compositionTrack = dialog.locator(
      '[data-review-header-track="composition"] [data-review-track-select]'
    );
    await compositionTrack.scrollIntoViewIfNeeded();
    await compositionTrack.click();
    const sequence = inspector.locator('[data-ui="gallery.videoReview.sequencePositionInspector"]');
    await expect(sequence).toBeVisible();
    const backdropTab = sequence.getByRole('tab', {
      name: t('gallery.videoReview.sequenceBackdrop'),
      exact: true,
    });
    await backdropTab.click();
    await expect(backdropTab).toHaveAttribute('aria-selected', 'true');
    const background = inspector.locator('[data-ui="gallery.videoReview.backgroundInspector"]');
    await chooseInspectorValue(
      page,
      background,
      t('gallery.videoReview.background'),
      t('gallery.videoReview.backgroundSolid')
    );
    await expect(background.locator(paintTrigger)).toBeVisible();
    const gallerySwatch = await swatchGeometry(background.locator(paintTrigger));
    expect(gallerySwatch).toMatchObject({ centerX: 0, centerY: 0 });
    await background.locator(paintTrigger).click();
    await expect(paintPicker).toBeVisible();
    const galleryPaint = await pickerGeometry(paintPicker);
    expect(galleryPaint.inset).toBe('10px');
    await page.screenshot({ path: info.outputPath('gallery-background-picker.png') });
    await page.keyboard.press('Escape');

    await openVisualHarness(page, parityOrigin, theme, locale, size, 'compare', {
      tourFixture: '1',
    });
    const panel = page.locator('#guide-inspector-panel');
    const scenarioTabs = panel.getByRole('tablist');
    await scenarioTabs
      .getByRole('tab', { name: t('scenario.editor.appearanceLayout'), exact: true })
      .click();
    const layout = panel.getByRole('button', {
      name: t('scenario.editor.appearanceLayout'),
      exact: true,
    });
    await page.mouse.move(0, 0);
    expect(await fieldGeometry(layout)).toEqual(galleryField);
    await layout.click();
    expect(await menuGeometry(menu)).toEqual(galleryMenu);
    await page.screenshot({ path: info.outputPath('guide-dropdown.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await scenarioTabs
      .getByRole('tab', { name: t('scenario.editor.appearance'), exact: true })
      .click();
    await page.mouse.move(0, 0);
    expect(await trackTabsGeometry(scenarioTabs)).toEqual(galleryTabsStyle);
    await panel.locator('.guide-style-accent').locator(colorTrigger).click();
    await expect(colorPicker).toBeVisible();
    await page.screenshot({ path: info.outputPath('scenario-color-picker.png') });
    expect(await pickerGeometry(colorPicker)).toEqual(galleryColor);
    await page.keyboard.press('Escape');

    await switchScenarioMode(page, 'tour');
    await panel.getByRole('tab', { name: t('scenario.editor.tourSlide'), exact: true }).click();
    const fit = panel.getByRole('button', { name: t('scenario.editor.tourFit'), exact: true });
    const title = panel.getByRole('textbox', {
      name: t('scenario.editor.tourNavigationTitle'),
      exact: true,
    });
    await page.mouse.move(0, 0);
    expect(await fieldGeometry(fit)).toEqual(galleryField);
    expect(await rowPitch(title, fit)).toBe(galleryPitch);
    const tourPlay = page.getByRole('button', {
      name: t('scenario.editor.tourPreviewSlide'),
      exact: true,
    });
    expect.soft(await playGeometry(tourPlay)).toEqual(galleryPlay);
    await title.click();
    await title.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    expect(
      await title.evaluate((node) => ({
        offset: parseFloat(getComputedStyle(node).outlineOffset),
        width: parseFloat(getComputedStyle(node).outlineWidth),
      }))
    ).toEqual({ offset: -1, width: 1 });
    await page.screenshot({
      path: info.outputPath('tour-title-focus.png'),
      animations: 'disabled',
    });
    await fit.press('Enter');
    await expect(menu.getByRole('option', { selected: true })).toBeVisible();
    expect(await menuGeometry(menu)).toEqual(galleryMenu);
    await page.screenshot({ path: info.outputPath('tour-dropdown.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(fit).toBeFocused();
    const divider = page.locator('.guide-panel-divider-right');
    await divider.press('Home');
    for (let step = 0; step < 10; step++) await divider.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', '320');
    expect(await fieldGeometry(fit)).toEqual(galleryField);
    await fit.press('Enter');
    expect(await menuGeometry(menu)).toEqual(galleryMenu);
    await page.screenshot({
      path: info.outputPath('tour-dropdown-320.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await panel.getByRole('tab', { name: t('scenario.editor.tourObjects'), exact: true }).click();
    await panel
      .getByRole('button', { name: t('scenario.editor.tourHotspot'), exact: true })
      .click();
    await panel
      .getByRole('tab', { name: t('scenario.editor.tourTextAppearance'), exact: true })
      .click();
    const style = panel.locator('[data-ui="shared.ui.surface-style-selector"]');
    const styleTrigger = style.locator('button').first();
    const stylePopup = page.getByRole('dialog', { name: t('content.callout.surfaceStyle.title') });
    const color = panel.locator(colorTrigger).first();
    const colorBefore = await color.boundingBox();
    await styleTrigger.click();
    await expect(stylePopup).toBeVisible();
    await expect(stylePopup).toHaveCSS('padding', galleryMenu.inset);
    const popupRadius = await stylePopup.evaluate((element) =>
      getComputedStyle(element).getPropertyValue('--sniptale-control-radius').trim()
    );
    await expect(stylePopup).toHaveCSS('border-radius', popupRadius);
    const popup = (await stylePopup.boundingBox())!;
    const anchor = (await styleTrigger.boundingBox())!;
    expect(popup.y - anchor.y - anchor.height).toBeCloseTo(5, 0);
    expect(await color.boundingBox()).toEqual(colorBefore);
    await page.screenshot({
      path: info.outputPath('tour-surface-style.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(styleTrigger).toBeFocused();
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: t('scenario.editor.appearance'), exact: true })
      .click();
    expect(await swatchGeometry(panel.locator(paintTrigger))).toEqual(gallerySwatch);
    await panel.locator(paintTrigger).click();
    await expect(paintPicker).toBeVisible();
    await page.screenshot({ path: info.outputPath('tour-background-picker.png') });
    expect(await pickerGeometry(paintPicker)).toEqual(galleryPaint);
    await page.keyboard.press('Escape');

    await openScenarioOutput(page, t('scenario.editor.exportTourHtml'));
    const exportPanel = page.locator('.guide-export-inspector');
    const exportImages = exportPanel
      .getByRole('button', {
        name: t('scenario.editor.htmlImages'),
        exact: true,
      })
      .and(exportPanel.locator('button[aria-haspopup="listbox"]'));
    await page.mouse.move(0, 0);
    expect(await fieldGeometry(exportImages)).toEqual(galleryField);
    await exportImages.click();
    expect(await menuGeometry(menu)).toEqual(galleryMenu);
    await page.screenshot({ path: info.outputPath('export-dropdown.png'), animations: 'disabled' });
  });
}
