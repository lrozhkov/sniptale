import type { Page } from '@playwright/test';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { test, expect } from '../support/extension-fixture';

type Profile = { sniptale_settings?: { interaction?: unknown } };

const ui = (page: Page, id: string) => page.locator(`[data-ui="${id}"]`);

async function openImage(page: Page, base: string) {
  await page.goto(`${base}/editor/index.html`);
  await expect(ui(page, 'editor.start')).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#e6ecf5';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#486387';
    context.fillRect(54, 60, 852, 56);
    context.fillStyle = '#96adc8';
    context.fillRect(54, 152, 252, 320);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'Workspace.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
  await expect(ui(page, 'editor.floating.document-bar.title')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`action pointer and editor hints in open windows ${viewport.name}`, async ({
    page,
    context,
    extensionId,
  }, info) => {
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    await page.setViewportSize(viewport.size);
    await page.goto(`${base}/settings/index.html?section=interface-browser&view=interface`);
    // The persistent extension profile is shared by the worker, including across viewports.
    await expect(page.locator('#settings-interface-language')).toBeEnabled();
    const previous = await page.evaluate(async (wide) => {
      const current =
        (await chrome.storage.sync.get<Profile>('sniptale_settings'))['sniptale_settings'] ?? {};
      const { interaction, ...other } = current;
      if (interaction !== undefined) await chrome.storage.sync.set({ sniptale_settings: other });
      const local = await chrome.storage.local.get([
        'sniptale-locale-preference',
        'sniptale-theme-preference',
      ]);
      const locale = localStorage.getItem('sniptale-locale-preference');
      if (wide) {
        localStorage.setItem('sniptale-locale-preference', 'ru');
        await chrome.storage.local.set({
          'sniptale-locale-preference': 'ru',
          'sniptale-theme-preference': 'dark',
        });
      }
      return { interaction, local, locale, wide };
    }, viewport.name === '1920x900');
    const editor = await context.newPage();
    try {
      await page.reload();
      const controls = ui(page, 'settings.interaction');
      const hand = controls.getByRole('radiogroup').first().getByRole('radio');
      await expect(hand.last()).toBeChecked();
      await editor.setViewportSize(viewport.size);
      await openImage(editor, base);
      const pencil = ui(editor, 'editor.floating.tool-rail.pencil');
      const select = ui(editor, 'editor.floating.tool-rail.select');
      const menu = ui(editor, 'editor.floating.document-bar.menu-button');
      const hint = editor.getByRole('tooltip');
      await expect(pencil).toHaveCSS('cursor', 'pointer');
      await pencil.hover();
      await expect(hint).toBeVisible();
      await expect(hint.locator('kbd')).toHaveCount(0);
      await expect(pencil).toHaveAccessibleName(/\S/);
      await editor.keyboard.press('Escape');
      await expect(hint).toHaveCount(0);

      await page.bringToFront();
      await hand.first().click();
      await expect(hand.first()).toBeChecked();
      await expect(pencil).toHaveCSS('cursor', 'default');
      await expect(page.locator('#settings-interaction-mode')).toHaveCSS('cursor', 'default');
      await page.screenshot({
        path: info.outputPath('interface.png'),
        fullPage: false,
        animations: 'disabled',
      });

      await editor.bringToFront();
      await editor.mouse.move(0, 0);
      const resting = await pencil.evaluate((node) => getComputedStyle(node).backgroundColor);
      await pencil.hover();
      await expect(pencil).not.toHaveCSS('background-color', resting);
      await expect(pencil.locator('svg').first()).toHaveCSS('cursor', 'default');
      await menu.click();
      const details = editor.locator('[role="menuitemcheckbox"][data-ui="interaction.details"]');
      const keys = editor.locator('[role="menuitemcheckbox"][data-ui="interaction.keys"]');
      await expect(details).not.toBeChecked();
      await expect(keys).toBeChecked();
      await details.click();
      await expect(details).toBeChecked();
      await expect(keys).toBeEnabled();
      await editor.screenshot({
        path: info.outputPath('editor-menu.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await editor.keyboard.press('Escape');
      await expect(details).toHaveCount(0);
      await select.hover();
      await expect(hint).toHaveCount(1);
      await expect(hint.locator('kbd')).toHaveText('Shift');
      await expect(hint).toContainText((await select.getAttribute('data-hint-description'))!);
      const target = (await select.boundingBox())!;
      const box = (await hint.boundingBox())!;
      expect(
        box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= viewport.size.width &&
          box.y + box.height <= viewport.size.height
      ).toBe(true);
      expect(
        box.x >= target.x + target.width ||
          box.x + box.width <= target.x ||
          box.y >= target.y + target.height ||
          box.y + box.height <= target.y
      ).toBe(true);
      await editor.screenshot({
        path: info.outputPath('expanded.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await hint.hover();
      await expect(hint).toBeVisible();
      await editor.keyboard.press('Escape');
      await expect(hint).toHaveCount(0);
      await menu.click();
      await keys.click();
      await expect(keys).not.toBeChecked();
      await ui(editor, 'editor.floating.document-bar.menu.keyboard').click();
      const dialog = editor.getByRole('dialog').filter({ has: ui(editor, 'interaction.keys') });
      await expect(dialog.locator('kbd').first()).toBeVisible();
      const keyToggle = dialog.locator('[data-ui="interaction.keys"]');
      await keyToggle.scrollIntoViewIfNeeded();
      await expect(keyToggle).toBeInViewport();
      await expect(keyToggle).not.toBeChecked();
      await editor.screenshot({
        path: info.outputPath('commands.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await editor.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await select.hover();
      await expect(hint).toContainText((await select.getAttribute('data-hint-description'))!);
      await expect(hint.locator('kbd')).toHaveCount(0);
      await pencil.click();
      const canvas = editor.locator('[data-ui="editor.canvas.layer"] canvas.upper-canvas').first();
      await canvas.hover();
      const gesture = await canvas.evaluate((element) => getComputedStyle(element).cursor);
      expect(gesture).not.toBe('pointer');
      await page.bringToFront();
      await hand.last().click();
      await expect(hand.last()).toBeChecked();
      await expect(pencil).toHaveCSS('cursor', 'pointer');
      await editor.bringToFront();
      await canvas.hover();
      await expect(canvas).toHaveCSS('cursor', gesture);
    } finally {
      await editor.close();
      await page.evaluate(async ({ interaction, local, locale, wide }) => {
        const saved =
          (await chrome.storage.sync.get<Profile>('sniptale_settings'))['sniptale_settings'] ?? {};
        if (interaction === undefined) delete saved.interaction;
        else saved.interaction = interaction;
        await chrome.storage.sync.set({ sniptale_settings: saved });
        if (wide) {
          if (locale === null) localStorage.removeItem('sniptale-locale-preference');
          else localStorage.setItem('sniptale-locale-preference', locale);
          await chrome.storage.local.remove([
            'sniptale-locale-preference',
            'sniptale-theme-preference',
          ]);
          await chrome.storage.local.set(local);
        }
      }, previous);
    }
  });
}
