import { openProjectMedia, switchScenarioMode } from './scenario-mode';
import { expect } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { createTranslator } from '../support/catalog-fixture';
import { stateOption, openVisualHarness } from './scenario-editor-visual.helpers';

for (const { locale, theme, viewport } of [
  { locale: 'ru', theme: 'light', viewport: { width: 1280, height: 800 } },
  { locale: 'en', theme: 'dark', viewport: { width: 1920, height: 900 } },
] as const) {
  test(`scenario panels, disclosures and action navigation in ${locale} ${theme}`, async ({
    page,
    hostOrigin,
  }, info) => {
    const t = createTranslator(locale);
    await openVisualHarness(page, hostOrigin, theme, locale, viewport, 'compare', {
      tourFixture: '1',
    });
    const library = page.locator('#guide-library-panel');
    await expect(library.getByRole('tablist')).toHaveCount(0);
    const heading = library.locator('.guide-panel-heading .guide-inspector-heading');
    await expect(heading.locator('h2')).toHaveText(t('scenario.editor.outline'));
    const closeButton = library.locator(
      '.guide-panel-heading button[aria-controls="guide-library-panel"]'
    );
    await expect(library.locator('.guide-panel-heading button')).toHaveCount(1);
    const headingBox = (await heading.boundingBox())!;
    const closeBox = (await closeButton.boundingBox())!;
    expect(headingBox.y + headingBox.height / 2).toBeCloseTo(closeBox.y + closeBox.height / 2, 0);
    for (const selector of ['h2', 'svg']) {
      const child = (await heading.locator(selector).boundingBox())!;
      expect(child.y + child.height / 2).toBeCloseTo(headingBox.y + headingBox.height / 2, 0);
    }
    await openProjectMedia(page);
    const materials = page.locator('#guide-project-materials');
    await expect(materials).toBeVisible();
    await expect(materials).toHaveAttribute('aria-label', t('scenario.editor.guideResources'));
    const materialsDialogBox = (await materials.boundingBox())!;
    expect(materialsDialogBox.x + materialsDialogBox.width).toBeCloseTo(viewport.width - 8, 0);
    await page.keyboard.press('Escape');
    await expect(materials).toHaveCount(0);
    await expect(page.locator('[data-primary-menu]')).toBeFocused();
    const right = page.locator('#guide-inspector-panel');
    const divider = page.locator('.guide-panel-divider-right');
    await expect(divider).toHaveAttribute('aria-valuemin', '320');
    await divider.press('End');
    await expect(divider).toHaveAttribute('aria-valuenow', '320');
    const header = page.locator('.guide-page-header');
    await expect(header).not.toHaveAttribute('data-wrapped', 'true');
    for (const key of ['guideSnapLayout', 'guideShowBoundaries'] as const) {
      const command = header.getByRole('button', {
        name: t(`scenario.editor.${key}`),
        exact: true,
      });
      if ((await command.getAttribute('aria-pressed')) === 'false') await command.click();
      await expect(command).toHaveAttribute('data-command-property', 'true');
    }
    await header
      .getByRole('button', { name: t('scenario.editor.appearance'), exact: true })
      .click();
    const accent = right.locator('.guide-style-accent').first();
    const trigger = right.locator('.sniptale-disclosure-trigger').first();
    const resting = await trigger.evaluate((node) => getComputedStyle(node).color);
    await trigger.hover();
    await expect(trigger).not.toHaveCSS('color', resting);
    const fields = right.locator('.guide-inspector-group-body:visible').first();
    const firstField = (await fields.locator(':scope > *').first().boundingBox())!;
    const styleHeading = (await trigger.boundingBox())!;
    expect(firstField.y - styleHeading.y - styleHeading.height).toBeGreaterThanOrEqual(4);
    await accent.hover();
    const copy = accent.locator('.sniptale-inline-color-copy');
    await expect(copy).toHaveCSS('opacity', '1');
    const reset = (await accent.locator('[data-parameter-label-accessory] button').boundingBox())!;
    expect(reset.x + reset.width).toBeLessThanOrEqual((await copy.boundingBox())!.x);
    const content = right
      .locator('button[aria-haspopup="listbox"]')
      .and(right.getByLabel(t('scenario.editor.htmlContent'), { exact: true }));
    const value = content.locator('.truncate').first();
    const restingText = await value.evaluate((node) => getComputedStyle(node).color);
    await content.hover();
    await expect(value).not.toHaveCSS('color', restingText);
    await content.click();
    await page.mouse.move(0, 0);
    await expect(content).toHaveAttribute('aria-expanded', 'true');
    await expect(value).not.toHaveCSS('color', restingText);
    await page.keyboard.press('Escape');
    await library.locator('.guide-outline a[href="#intro"]').click();
    await expect(right.locator('.guide-panel-scroll .guide-inspector-group').first()).toHaveCSS(
      'border-top-width',
      '0px'
    );
    const numbering = right.locator('.guide-numbering-fields');
    const group = numbering.getByRole('radiogroup', {
      name: t('scenario.editor.guideRestartNumbering'),
    });
    const toggleTop = () => group.evaluate((node) => node.getBoundingClientRect().top);
    const oldTop = await toggleTop();
    await stateOption(numbering, t('scenario.editor.guideRestartNumbering'), true).click();
    await stateOption(numbering, t('scenario.editor.guideRestartNumbering'), false).click();
    expect(await toggleTop()).toBeCloseTo(oldTop, 0);
    await library.locator('.guide-outline a[href="#compare"]').click();
    await expect(header.locator('[data-primary-menu]')).toBeVisible();
    await expect(header.locator('.tour-representation-switch')).toHaveCount(0);
    const labelHeading = right.locator('[data-ui="shared.categorized-inspector.section-heading"]');
    await expect(labelHeading).toHaveCount(0);
    const breadcrumb = right.locator('[data-ui="shared.workspace-panel.selected-section"]');
    const expectAdaptiveHeading = async () => {
      const current = right.getByRole('tab', { selected: true });
      const clipped = () =>
        current
          .locator('.review-inspector-tab-label')
          .evaluate((node) => !node.clientWidth || node.scrollWidth > node.clientWidth);
      await expect
        .poll(async () => (await breadcrumb.count()) === Number(await clipped()))
        .toBe(true);
      if (await breadcrumb.count()) {
        await expect(breadcrumb).toHaveText((await current.getAttribute('aria-label'))!);
        await expect
          .poll(() => breadcrumb.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeLessThanOrEqual(1);
      }
    };
    await expectAdaptiveHeading();
    await switchScenarioMode(page, 'tour');
    const slideTitle = right.locator('.guide-voice-field input').first();
    const format = right.locator('button.sniptale-inspector-select').first();
    await expect(slideTitle).toBeVisible();
    await expect(format).toBeVisible();
    for (const key of [
      'height',
      'font-size',
      'font-weight',
      'font-family',
      'line-height',
      'border-radius',
    ]) {
      const expected = await format.evaluate(
        (node, prop) => getComputedStyle(node).getPropertyValue(prop),
        key
      );
      await expect(slideTitle).toHaveCSS(key, expected);
    }
    await expect(right.locator('.sniptale-workspace-inspector-tabs > nav').first()).toHaveCSS(
      'border-bottom-width',
      '1px'
    );
    await right.getByRole('tab', { name: t('scenario.editor.tourObjects'), exact: true }).click();
    await expectAdaptiveHeading();
    await right
      .getByRole('button', { name: t('scenario.editor.tourHotspot'), exact: true })
      .click();
    const style = right.getByRole('tab', { name: t('scenario.editor.appearance'), exact: true });
    await style.click();
    await expectAdaptiveHeading();
    const markerStyle = right.getByRole('radiogroup', {
      name: t('scenario.editor.tourMarkerInherit'),
      exact: true,
    });
    await expect
      .poll(() =>
        markerStyle.getByRole('radio').evaluateAll((buttons) =>
          buttons.map((button) => {
            const text = document.createRange();
            text.selectNodeContents(button);
            return text.getClientRects().length;
          })
        )
      )
      .toEqual([1, 1]);
    await stateOption(
      right,
      t('scenario.editor.tourMarkerInherit'),
      t('scenario.editor.customStyle')
    ).click();
    await stateOption(right, t('scenario.editor.tourMarkerFill'), true).click();
    const color = right.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').first();
    await color.click();
    const picker = page.locator('[data-ui="shared.ui.color-selector.picker"]');
    await expect(picker).toBeVisible();
    await expect(picker.locator('[data-ui="shared.ui.color-selector.transparent"]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('marker-picker.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await page.screenshot({
      path: info.outputPath('inspector-chrome.png'),
      animations: 'disabled',
    });
    const back = right.getByRole('button', {
      name: t('scenario.editor.tourBackToSlide'),
      exact: true,
    });
    const title = right.locator('.guide-inspector-heading h2');
    const center = async (target: typeof title) =>
      target.evaluate((node) => {
        const { top, height } = node.getBoundingClientRect();
        return top + height / 2;
      });
    expect(Math.abs((await center(back)) - (await center(title)))).toBeLessThanOrEqual(1);
    await right.getByRole('button', { name: t('scenario.editor.tourVisual'), exact: true }).click();
    await page
      .getByRole('option', { name: t('scenario.editor.tourVisualFrame'), exact: true })
      .click();
    await right.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').first().click();
    await expect(picker).toBeVisible();
    await expect(picker.locator('[data-ui="shared.ui.color-selector.opacity"]')).toHaveCount(0);
    await expect(picker.locator('[data-ui="shared.ui.color-selector.transparent"]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('frame-picker.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await back.click();
    const row = right.locator('.tour-object-row').first();
    await expect(row.locator('svg.lucide-chevron-right')).toBeVisible();
    await expect(row).toBeFocused();
    await page.screenshot({ path: info.outputPath('action-list.png'), animations: 'disabled' });
    const slideTabs = right.getByRole('tablist');
    const before = await slideTabs.boundingBox();
    await right.getByRole('tab', { name: t('scenario.editor.tourCamera'), exact: true }).click();
    expect(await slideTabs.boundingBox()).toEqual(before);
    await right.getByRole('tab', { name: t('scenario.editor.tourObjects'), exact: true }).click();
    expect(await slideTabs.boundingBox()).toEqual(before);
    await row.press('Enter');
    await expect(right.locator('.tour-object-inspector')).toHaveCSS(
      'animation-name',
      'tour-object-enter'
    );
    await right
      .getByRole('button', { name: t('scenario.editor.inspectorShowAll'), exact: true })
      .click();
    const disclosure = right.locator('.guide-inspector-disclosure').first();
    const restingTitle = await disclosure.evaluate((node) => getComputedStyle(node).color);
    await disclosure.hover();
    await expect(disclosure).not.toHaveCSS('color', restingTitle);
    await expect(
      disclosure.locator('xpath=ancestor::section[contains(@class,"sniptale-disclosure-shell")][1]')
    ).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.screenshot({
      path: info.outputPath('disclosure-hover.png'),
      animations: 'disabled',
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(right.locator('.tour-object-inspector')).toHaveCSS('animation-name', 'none');
  });
}
