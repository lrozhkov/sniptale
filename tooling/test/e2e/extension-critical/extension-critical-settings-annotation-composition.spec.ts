import type { Locator, Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { test, expect } from '../support/extension-fixture';

const text = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');

async function configure(page: Page, extensionId: string, theme: 'light' | 'dark') {
  const base = `chrome-extension://${extensionId}/apps/extension/src/settings/index.html`;
  await page.goto(`${base}?section=interface-browser&view=interface`);
  await expect(page.locator('#settings-interface-language')).toBeEnabled();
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
  await page.evaluate(async (theme) => {
    localStorage.setItem('sniptale-locale-preference', 'ru');
    await chrome.storage.local.set({
      'sniptale-locale-preference': 'ru',
      'sniptale-theme-preference': theme,
    });
  }, theme);
  return base;
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
    test(`annotation template parameter roles ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      const base = await configure(page, extensionId, theme);
      await page.goto(`${base}?section=annotations&view=borders`);
      await page
        .getByRole('button', { name: text('highlighter.section.addButton'), exact: true })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await settle(page);
      await page.screenshot({ path: info.outputPath('border-template-idle.png'), fullPage: false });
      const name = dialog.getByRole('textbox').first();
      await expect(name).toHaveClass(/sniptale-input/);
      await expect(
        dialog.getByText(text('highlighter.editor.nameLabel'), { exact: true })
      ).toHaveCSS('font-weight', '400');
      const legend = dialog.locator('[data-ui="shared.annotation-template-tag-assignment"] legend');
      await expect(legend).toHaveCSS('font-size', '13px');
      await expect(legend).toHaveCSS('font-weight', '400');
      await name.fill('Cancelled template composition');
      await verifyTagAssignment(dialog, page);
      const appearanceTab = dialog.getByRole('tab', {
        name: text('highlighter.editor.appearanceSection'),
        exact: true,
      });
      await expect(appearanceTab).toHaveAttribute('aria-selected', 'true');
      const surface = dialog.locator('[data-ui="shared.ui.surface-style-selector"]');
      const row = surface.locator('.sniptale-parameter-row');
      await expect(row).toBeVisible();
      await expect(row.locator('.sniptale-parameter-name')).toHaveCSS('font-size', '13px');
      await expect(row.locator('.sniptale-parameter-name')).toHaveCSS('font-weight', '400');
      await settle(page);
      await page.screenshot({ path: info.outputPath('border-template-fill.png'), fullPage: false });
      const paddingDisclosure = dialog.locator('[data-ui="highlighter.editor.padding-spoiler"]');
      await dialog.locator('[data-ui="highlighter.editor.padding-spoiler"] > summary').click();
      await expect(paddingDisclosure).toHaveAttribute('open', '');
      const padding = dialog.locator('[data-ui="shared.linked-padding-fields"]');
      await expect(padding).toBeVisible();
      const paddingLabel = padding.getByText(text('highlighter.editor.paddingLinked'), {
        exact: true,
      });
      await expect(paddingLabel).toHaveCSS('font-size', '13px');
      await expect(paddingLabel).toHaveCSS('font-weight', '400');
      await settle(page);
      const paddingField = padding
        .locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
        .first();
      await expect(paddingField).toBeVisible();
      expect((await paddingField.boundingBox())!.height).toBeGreaterThanOrEqual(32);
      await page.screenshot({
        path: info.outputPath('border-geometrySection.png'),
        fullPage: false,
      });
      const shadowDisclosure = dialog.locator('[data-ui="highlighter.editor.shadow-spoiler"]');
      await dialog.locator('[data-ui="highlighter.editor.shadow-spoiler"] > summary').click();
      await expect(shadowDisclosure).toHaveAttribute('open', '');
      await expect(
        shadowDisclosure.getByRole('slider', {
          name: text('highlighter.editor.shadowLabel'),
          exact: true,
        })
      ).toBeVisible();
      await settle(page);
      await page.screenshot({ path: info.outputPath('border-shadowSection.png'), fullPage: false });
      const effectsTab = dialog.getByRole('tab', {
        name: text('highlighter.editor.effectsSection'),
        exact: true,
      });
      await effectsTab.click();
      await expect(effectsTab).toHaveAttribute('aria-selected', 'true');
      await expect(
        dialog.getByText(text('highlighter.editor.blurSection'), { exact: true })
      ).toBeVisible();
      await expect(
        dialog.getByText(text('highlighter.editor.focusSection'), { exact: true })
      ).toBeVisible();
      await settle(page);
      await page.screenshot({
        path: info.outputPath('border-effectsSection.png'),
        fullPage: false,
      });
      const behaviorTab = dialog.getByRole('tab', {
        name: text('highlighter.editor.behaviorSection'),
        exact: true,
      });
      await behaviorTab.click();
      await expect(behaviorTab).toHaveAttribute('aria-selected', 'true');
      await expect(
        dialog.locator('[data-ui="highlighter.editor.capture-hide-frame"]')
      ).toBeVisible();
      await settle(page);
      await page.screenshot({
        path: info.outputPath('border-behaviorSection.png'),
        fullPage: false,
      });
      const cssTab = dialog.getByRole('tab', {
        name: text('highlighter.editor.cssSection'),
        exact: true,
      });
      await cssTab.click();
      await expect(cssTab).toHaveAttribute('aria-selected', 'true');
      const css = dialog.getByRole('textbox', {
        name: text('highlighter.editor.customCssLabel'),
        exact: true,
      });
      await expect(css).toHaveAttribute('title', text('highlighter.editor.customCssHint'));
      await css.fill('border-radius: 12px;');
      await settle(page);
      await page.screenshot({ path: info.outputPath('border-template-css.png'), fullPage: false });
      await dialog
        .getByRole('button', { name: text('common.actions.cancel'), exact: true })
        .click();
      await discardDirtyDialog(dialog, page, 'Cancelled template composition');
    });
  }
}

async function discardDirtyDialog(dialog: Locator, page: Page, cancelledName: string) {
  const discardConfirm = dialog.getByRole('alertdialog', {
    name: text('settings.editorDialog.discardTitle'),
    exact: true,
  });
  await expect(discardConfirm).toBeVisible();
  await discardConfirm
    .getByRole('button', { name: text('settings.editorDialog.discardAction'), exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(cancelledName, { exact: true })).toHaveCount(0);
}

async function verifyTagAssignment(dialog: Locator, page: Page) {
  const tags = dialog.getByRole('button', {
    name: text('highlighter.templateTags.assignmentLabel'),
    exact: true,
  });
  await tags.click();
  const option = page.getByRole('menuitemcheckbox').first();
  await option.click();
  await expect(option).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await tags.click();
  await option.click();
  await expect(option).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
    test(`annotation CSS editors retain errors and quiet names ${theme} ${viewport.name}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize(viewport.size);
      const base = await configure(page, extensionId, theme);
      for (const preset of [
        {
          view: 'callouts',
          add: 'highlighter.calloutPresets.add',
          name: 'highlighter.calloutPresets.editor.name',
          section: 'content.callout.manualCss',
          id: 'sniptale-callout-custom-css',
          hint: 'content.callout.cssHint',
          invalid: '[card]\nposition: fixed;',
        },
        {
          view: 'numbering',
          add: 'highlighter.stepBadgePresets.add',
          name: 'highlighter.stepBadgePresets.editor.name',
          section: 'content.stepBadge.cssSection',
          id: 'sniptale-step-badge-custom-css',
          hint: 'content.stepBadge.cssHint',
          invalid: '[badge]\nposition: fixed;',
        },
      ] as const) {
        await page.goto(`${base}?section=annotations&view=${preset.view}`);
        await page.getByRole('button', { name: text(preset.add), exact: true }).click();
        const dialog = page.getByRole('dialog');
        const name = dialog.getByRole('textbox', { name: text(preset.name), exact: true });
        await expect(name).toHaveAttribute('placeholder', text(preset.name));
        await expect(name).toHaveClass(/sniptale-input/);
        await name.fill('Cancelled CSS draft');
        await dialog.getByRole('tab', { name: text(preset.section), exact: true }).click();
        const css = dialog.locator(`#${preset.id}`);
        const feedback = dialog.locator(`#${preset.id}-help`);
        await expect(css).toHaveAttribute('title', text(preset.hint));
        await expect(feedback).toHaveClass('sr-only');
        await css.fill(preset.invalid);
        await expect(css).toHaveAttribute('aria-invalid', 'true');
        await expect(feedback).not.toHaveClass('sr-only');
        await expect(feedback).toHaveCSS('font-size', '12px');
        await feedback.scrollIntoViewIfNeeded();
        await settle(page);
        await page.screenshot({
          path: info.outputPath(`${preset.view}-css-error.png`),
          fullPage: false,
        });
        await css.fill('');
        await expect(css).toHaveAttribute('aria-invalid', 'false');
        await expect(feedback).toHaveClass('sr-only');
        await settle(page);
        await page.screenshot({
          path: info.outputPath(`${preset.view}-css-empty.png`),
          fullPage: false,
        });
        const cancel = dialog.getByRole('button', {
          name: text('common.actions.cancel'),
          exact: true,
        });
        await cancel.scrollIntoViewIfNeeded();
        await expect(cancel).toBeInViewport({ ratio: 1 });
        await cancel.click();
        await discardDirtyDialog(dialog, page, 'Cancelled CSS draft');
      }
    });
  }
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });
}

test('annotation template compact layout retains actual scroll owners', async ({
  page,
  extensionId,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const base = await configure(page, extensionId, 'light');
  for (const width of [719, 720, 721, 959, 960, 961, 1100]) {
    await page.setViewportSize({ width, height: 560 });
    await page.goto(`${base}?section=annotations&view=borders`);
    const addButton = page.getByRole('button', {
      name: text('highlighter.section.addButton'),
      exact: true,
    });
    await expect(addButton).toBeVisible();
    await settle(page);
    const viewport = page.locator('.sniptale-settings-viewport');
    expect(await viewport.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    const sidebarWidth = await page
      .locator('.sniptale-settings-sidebar')
      .evaluate((node) => node.getBoundingClientRect().width);
    const expectedSidebarWidth = width <= 720 ? 56 : width <= 960 ? 204 : 240;
    expect(Math.abs(sidebarWidth - expectedSidebarWidth)).toBeLessThanOrEqual(2);
    const contentScroll = page.locator('[data-ui="settings.page.content-scroll"]');
    const contentMetrics = await contentScroll.evaluate((node) => ({
      clientHeight: node.clientHeight,
      clientWidth: node.clientWidth,
      overflowY: getComputedStyle(node).overflowY,
      scrollHeight: node.scrollHeight,
      scrollWidth: node.scrollWidth,
    }));
    expect(['auto', 'scroll']).toContain(contentMetrics.overflowY);
    expect(contentMetrics.scrollHeight).toBeGreaterThan(contentMetrics.clientHeight);
    expect(contentMetrics.scrollWidth).toBeLessThanOrEqual(contentMetrics.clientWidth + 1);
    await addButton.click();
    const dialog = page.locator('.sniptale-highlighter-preset-editor-dialog');
    await expect(dialog).toBeVisible();
    const dialogRect = await dialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top };
    });
    expect(dialogRect.left).toBeGreaterThanOrEqual(-1);
    expect(dialogRect.right).toBeLessThanOrEqual(width + 1);
    expect(dialogRect.top).toBeGreaterThanOrEqual(-1);
    expect(dialogRect.bottom).toBeLessThanOrEqual(561);
    const dialogBodyOverflowY = await dialog
      .locator('.sniptale-modal-body-sm')
      .evaluate((node) => getComputedStyle(node).overflowY);
    expect(['auto', 'scroll']).toContain(dialogBodyOverflowY);
    const surface = dialog.locator('[data-ui="shared.ui.surface-style-selector"]');
    await expect(surface).toBeVisible();
    await surface.scrollIntoViewIfNeeded();
    const surfaceMetrics = await surface.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        clientWidth: node.clientWidth,
        left: rect.left,
        right: rect.right,
        scrollWidth: node.scrollWidth,
      };
    });
    expect(surfaceMetrics.scrollWidth).toBeLessThanOrEqual(surfaceMetrics.clientWidth + 1);
    expect(surfaceMetrics.left).toBeGreaterThanOrEqual(dialogRect.left - 1);
    expect(surfaceMetrics.right).toBeLessThanOrEqual(dialogRect.right + 1);
    const cancel = dialog.getByRole('button', { name: text('common.actions.cancel'), exact: true });
    await cancel.scrollIntoViewIfNeeded();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    const cancelRect = await cancel.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    });
    expect(cancelRect.left).toBeGreaterThanOrEqual(dialogRect.left - 1);
    expect(cancelRect.right).toBeLessThanOrEqual(dialogRect.right + 1);
    await settle(page);
    await page.screenshot({
      path: info.outputPath(`annotation-footer-${width}.png`),
      fullPage: false,
    });
    await cancel.click();
    await expect(dialog).toHaveCount(0);
  }
});
