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
    const leftTabs = library.getByRole('tablist');
    const resources = leftTabs.getByRole('tab', {
      name: t('scenario.editor.guideResources'),
      exact: true,
    });
    const outline = leftTabs.getByRole('tab', { name: t('scenario.editor.outline'), exact: true });
    await expect(leftTabs).toHaveAttribute('data-variant', 'track');
    const tabBox = (await leftTabs.boundingBox())!;
    const closeBox = (await library
      .locator('.guide-panel-heading button[aria-controls="guide-library-panel"]')
      .boundingBox())!;
    expect(tabBox.y + tabBox.height / 2).toBeCloseTo(closeBox.y + closeBox.height / 2, 0);
    for (const tab of [outline, resources]) {
      const button = (await tab.boundingBox())!;
      for (const selector of ['.review-inspector-tab-label', 'svg']) {
        const child = (await tab.locator(selector).boundingBox())!;
        expect(child.y + child.height / 2).toBeCloseTo(button.y + button.height / 2, 0);
      }
    }
    await outline.press('ArrowRight');
    await expect(resources).toBeFocused();
    await expect(resources).toHaveAttribute('aria-selected', 'true');
    await expect(
      library.getByRole('tabpanel', { name: t('scenario.editor.guideResources'), exact: true })
    ).toBeVisible();
    await resources.press('ArrowLeft');
    await expect(outline).toBeFocused();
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
    const mode = header.getByRole('button', {
      name: t('scenario.editor.referenceMode'),
      exact: true,
    });
    await expect(mode).toHaveAttribute('aria-pressed', 'true');
    await expect(mode).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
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
    await header.getByRole('button', { name: t('scenario.editor.tourMode'), exact: true }).click();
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
    await disclosure.hover();
    await expect(disclosure).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.screenshot({
      path: info.outputPath('disclosure-hover.png'),
      animations: 'disabled',
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(right.locator('.tour-object-inspector')).toHaveCSS('animation-name', 'none');
  });
}
