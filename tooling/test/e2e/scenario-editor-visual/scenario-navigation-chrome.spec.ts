import { openProjectMedia, switchScenarioMode } from './scenario-mode';
import { checkInspectorUtility } from '../support/inspector-utilities';
import { expect } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { openVisualHarness } from './scenario-editor-visual.helpers';
import { createTranslator } from '../support/catalog-fixture';

for (const theme of ['light', 'dark'] as const) {
  for (const locale of ['ru', 'en'] as const) {
    test(`scenario navigation chrome ${locale} ${theme}`, async ({ page, hostOrigin }, info) => {
      const t = createTranslator(locale);
      await openVisualHarness(
        page,
        hostOrigin,
        theme,
        locale,
        { width: 1600, height: 1000 },
        'compare',
        { tourFixture: '1' }
      );
      await expect(page.locator('.tour-representation-switch')).toHaveCount(0);
      await expect(page.locator('[data-primary-menu]')).toBeVisible();
      const appearance = page
        .locator('.guide-page-header')
        .getByRole('button', { name: t('scenario.editor.appearance'), exact: true });
      await appearance.click();
      await expect
        .configure({ soft: true, timeout: 1000 })(appearance)
        .toHaveAttribute('aria-pressed', 'true');
      const panel = page.locator('#guide-inspector-panel');
      await expect
        .configure({ soft: true, timeout: 1000 })(
          panel.getByText(t('scenario.editor.guideEntireDocument'), { exact: true })
        )
        .toHaveCount(1);
      await page.locator('.guide-outline a.guide-outline-step').first().click();
      await page.locator('.guide-outline a.guide-outline-step').first().click();
      await expect
        .configure({ soft: true, timeout: 1000 })(appearance)
        .toHaveAttribute('aria-pressed', 'false');
      const row = page.locator('.guide-outline a[aria-current]');
      await expect
        .configure({ soft: true, timeout: 1000 })(row)
        .toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
      await expect(page.locator('#guide-library-panel').getByRole('tablist')).toHaveCount(0);
      await expect(page.locator('#guide-library-panel .guide-inspector-heading h2')).toHaveText(
        t('scenario.editor.outline')
      );
      await expect(
        page.locator('#guide-library-panel [data-ui="shared.workspace-panel.actions"] > button')
      ).toHaveCount(1);

      const rows = page.locator('.guide-outline-row');
      const firstLink = rows.first().locator('a');
      const firstId = await firstLink.getAttribute('href');
      const beforeWidth = (await firstLink.boundingBox())!.width;
      await rows.first().hover();
      expect((await firstLink.boundingBox())!.width).toBe(beforeWidth);
      const menu = rows.first().locator('.guide-action-menu-anchor > button');
      await menu.focus();
      await menu.press('Enter');
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
      await menu.click();
      await page
        .locator('.guide-action-menu')
        .getByRole('button', { name: t('scenario.editor.guideMoveDown'), exact: true })
        .click();
      await expect(rows.nth(1).locator('a')).toHaveAttribute('href', firstId!);
      await page
        .locator('.guide-history-controls')
        .getByRole('button', { name: t('scenario.editor.guideUndo'), exact: true })
        .click();
      await expect(rows.first().locator('a')).toHaveAttribute('href', firstId!);
      for (const button of await panel
        .locator('[data-ui="shared.workspace-panel.actions"] > button')
        .all())
        await checkInspectorUtility(page, button, '6px', 'secondary', '1px');
      await page.screenshot({ path: info.outputPath('guide-navigation.png'), fullPage: false });
      await switchScenarioMode(page, 'tour');
      await appearance.click();
      await expect(appearance).toHaveAttribute('aria-pressed', 'true');
      await expect(
        panel.locator('[data-ui="shared.categorized-inspector.section-heading"]')
      ).toHaveCount(0);
      const slideRows = page.locator('.tour-slide-row');
      await slideRows.first().locator('.tour-slide-select').click();
      await expect(appearance).toHaveAttribute('aria-pressed', 'false');
      const title = slideRows.first().locator('.tour-slide-title');
      await page.mouse.move(0, 0);
      const titleWidth = (await title.boundingBox())!.width;
      await slideRows.first().hover();
      expect((await title.boundingBox())!.width).toBe(titleWidth);
      await expect(slideRows.first().locator('.tour-slide-card')).toHaveCSS(
        'border-top-color',
        'rgba(0, 0, 0, 0)'
      );
      await slideRows
        .first()
        .getByRole('button', { name: t('scenario.editor.tourSlideActions'), exact: true })
        .click();
      await page.keyboard.press('Escape');
      await expect(
        slideRows
          .first()
          .getByRole('button', { name: t('scenario.editor.tourSlideActions'), exact: true })
      ).toBeFocused();
      for (const button of await panel
        .locator('[data-ui="shared.workspace-panel.actions"] > button')
        .all())
        await checkInspectorUtility(page, button, '6px', 'secondary', '1px');
      for (const button of await page
        .locator('#guide-library-panel [data-ui="shared.workspace-panel.actions"] > button')
        .all())
        await checkInspectorUtility(page, button, '6px', 'secondary', '1px');
      await appearance.click();
      await panel.locator('[data-ui="shared.workspace-panel.actions"] > button').last().click();
      await expect(appearance).toHaveAttribute('aria-pressed', 'false');
      await page.screenshot({ path: info.outputPath('tour-navigation.png') });
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const locale of ['ru', 'en'] as const) {
    test(`scenario collapsed and resource chrome ${locale} ${theme}`, async ({
      page,
      hostOrigin,
    }) => {
      const t = createTranslator(locale);
      await openVisualHarness(
        page,
        hostOrigin,
        theme,
        locale,
        { width: 1600, height: 1000 },
        'compare',
        { tourFixture: '1' }
      );
      const library = page.locator('#guide-library-panel');
      await library
        .locator('.guide-panel-heading button[aria-controls="guide-library-panel"]')
        .click();
      const reopen = page.locator('.guide-collapsed-sections');
      await expect(
        reopen.getByRole('button', { name: t('scenario.editor.outline'), exact: true })
      ).toBeVisible();
      await switchScenarioMode(page, 'tour');
      const slides = reopen.getByRole('button', {
        name: t('scenario.editor.tourSlides'),
        exact: true,
      });
      await expect(slides).toBeVisible();
      await expect(slides).toHaveCSS('width', '32px');
      await expect(slides).toHaveCSS('height', '32px');
      await slides.click();
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const locale of ['ru', 'en'] as const) {
    test(`scenario resource headings ${locale} ${theme}`, async ({ page, hostOrigin }, info) => {
      await openVisualHarness(
        page,
        hostOrigin,
        theme,
        locale,
        { width: 1600, height: 1000 },
        'compare',
        { tourFixture: '1' }
      );
      for (const mode of ['scenario.editor.referenceMode', 'scenario.editor.tourMode'] as const) {
        await switchScenarioMode(page, mode === 'scenario.editor.tourMode' ? 'tour' : 'guide');
        await openProjectMedia(page);
        const materials = page.locator('#guide-project-materials');
        await expect(materials).toBeVisible();
        await info.attach(`resources-${mode}`, {
          body: await materials.screenshot(),
          contentType: 'image/png',
        });
        await expect(
          materials.locator('.guide-image-resources h3, .tour-audio-resources h3')
        ).toHaveCount(mode === 'scenario.editor.referenceMode' ? 1 : 2);
        for (const heading of await materials
          .locator('.guide-image-resources h3, .tour-audio-resources h3')
          .all()) {
          await expect(heading).toHaveCSS('line-height', '20px');
          await expect(heading.locator('svg')).toHaveCSS('height', '16px');
          const delta = await heading.evaluate((node) => {
            const icon = node.querySelector('svg')!.getBoundingClientRect();
            const text = node.querySelector('span')!.getBoundingClientRect();
            return Math.abs(icon.y + icon.height / 2 - text.y - text.height / 2);
          });
          expect(delta).toBeLessThanOrEqual(1);
        }
        await page.keyboard.press('Escape');
        await expect(materials).toHaveCount(0);
        await expect(page.locator('[data-primary-menu]')).toBeFocused();
      }
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`scenario narrow navigation ${theme}`, async ({ page, hostOrigin }, info) => {
    await openVisualHarness(
      page,
      hostOrigin,
      theme,
      'ru',
      { width: 1600, height: 1000 },
      'compare',
      { tourFixture: '1' }
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const resize = page.locator('.guide-panel-divider-left');
    await resize.focus();
    for (let index = 0; index < 9; index++) await page.keyboard.press('ArrowLeft');
    await expect(resize).toHaveAttribute('aria-valuenow', '180');
    for (const mode of ['scenario.editor.referenceMode', 'scenario.editor.tourMode'] as const) {
      await switchScenarioMode(page, mode === 'scenario.editor.tourMode' ? 'tour' : 'guide');
      await expect(
        page.locator('#guide-library-panel .guide-panel-heading button').first()
      ).toHaveCSS('transition-duration', /^0s(?:, 0s)*$/);
      const library = page.locator('#guide-library-panel');
      const titles = library.locator('.guide-outline-row a > span:last-child, .tour-slide-title');
      expect(await titles.count()).toBeGreaterThan(0);
      for (const title of await titles.all()) {
        expect((await title.boundingBox())!.width).toBeGreaterThan(65);
      }
      const actions = library.locator('.guide-action-menu-anchor > button').first();
      await actions.focus();
      await actions.press('Enter');
      await expect(page.locator('.guide-action-menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(actions).toBeFocused();
      const overflow = await library.evaluate((node) =>
        [...node.querySelectorAll('button, a')].some(
          (button) => button.getBoundingClientRect().right > node.getBoundingClientRect().right + 1
        )
      );
      expect(overflow).toBe(false);
      await info.attach(`narrow-${mode}`, {
        body: await library.screenshot(),
        contentType: 'image/png',
      });
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [
    { width: 1280, height: 560 },
    { width: 1920, height: 900 },
  ]) {
    test(`scenario autosave drawing ${theme} ${viewport.width}`, async ({
      page,
      hostOrigin,
    }, info) => {
      const t = createTranslator('ru');
      await openVisualHarness(page, hostOrigin, theme, 'ru', viewport, 'compare', {
        tourFixture: '1',
      });
      const trigger = page.locator('[data-ui="autosave-control"] button');
      await trigger.click();
      const toggle = page.getByRole('switch', {
        name: t('editor.documentActions.autosaveSwitch'),
        exact: true,
      });
      const drawing = toggle.locator('xpath=following-sibling::span');
      await expect(drawing).toHaveCSS('width', '20px');
      await expect(drawing).toHaveCSS('height', '20px');
      await expect(drawing.locator('svg')).toBeVisible();
      await page.screenshot({ path: info.outputPath('autosave-compact.png'), fullPage: false });
      const enabled = await toggle.isChecked();
      await toggle.press('Space');
      await expect(toggle).toBeChecked({ checked: !enabled });
      await expect(drawing).toHaveCSS('opacity', !enabled ? '1' : '0');
      await toggle.press('Space');
      await expect(toggle).toBeChecked({ checked: enabled });
      await expect(drawing).toHaveCSS('opacity', enabled ? '1' : '0');
      await toggle.press('Escape');
      await expect(trigger).toBeFocused();
    });
  }
}
