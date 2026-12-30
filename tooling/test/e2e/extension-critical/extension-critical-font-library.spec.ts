import { readFile } from 'node:fs/promises';
import { createCanvas } from 'canvas';
import { test, expect } from '../support/extension-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`font files, favorites and permitted local faces survive editor navigation ${name}`, async ({
    page,
    context,
    extensionId,
  }, info) => {
    await page.setViewportSize(size);
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    const settings = base + '/settings/index.html?section=fonts';
    const ui = (value: string) => page.locator(`[data-ui="${value}"]`);
    await page.goto(settings);
    await expect(ui('font-add')).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), ui('font-add').click()]);
    const good = {
      name: 'Example.woff2',
      mimeType: 'font/woff2',
      buffer: await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2'),
    };
    await chooser.setFiles([
      {
        name: 'Broken.woff2',
        mimeType: 'font/woff2',
        buffer: Buffer.from('<script>throw 1</script>'),
      },
      good,
      good,
    ]);
    await expect(page.locator('.settings-font-result')).toHaveCount(3);
    await expect(page.locator('.settings-font-result[data-error=true]')).toHaveCount(1);
    await expect(ui('font-file')).toHaveCount(1);
    await expect(ui('font-rights')).toBeEnabled();
    await page.screenshot({ path: info.outputPath('fonts-settings.png'), fullPage: false });
    await ui('font-rights').click();
    await expect(page.locator('textarea').last()).toBeVisible();
    await page.screenshot({ path: info.outputPath('font-rights.png'), fullPage: false });
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(ui('font-file')).toHaveCount(1);
    const session = await context.newCDPSession(page);
    const permission = { name: 'local-fonts' };
    await session.send('Browser.setPermission', { permission, setting: 'granted' });
    const openImage = async () => {
      await page.goto(base + '/editor/index.html');
      await expect(ui('editor.start')).toBeVisible();
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles({
          name: 'Simple.png',
          mimeType: 'image/png',
          buffer: createCanvas(680, 350).toBuffer('image/png'),
        });
      await ui('editor.floating.tool-rail.text').click();
    };
    await openImage();
    const toolbar = ui('editor.drawing.options');
    await toolbar.locator('[data-ui=font-toggle]').click();
    await expect(ui('font-search')).toBeFocused();
    const trigger = toolbar.locator('[data-ui=font-trigger]');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'grid');
    expect(
      await ui('font-search').evaluate((input) => getComputedStyle(input, '::placeholder').opacity)
    ).toBe('1');
    await expect(trigger).toHaveCSS('height', '28px');
    await expect(trigger.locator('svg').last()).toHaveCSS('rotate', '180deg');
    await expect(trigger.locator('svg').last()).toHaveCSS('transition-property', /rotate/u);
    await expect(ui('font-menu')).toHaveCSS('width', '272px');
    await expect(ui('font-menu')).toBeInViewport({ ratio: 1 });
    const file = page.locator('[data-ui=font-option][data-font-id^="face-file-"]');
    await expect(file).toBeVisible();
    await expect(
      page.locator('[data-ui=font-option]:not([data-font-id^=face-])').first()
    ).toBeAttached();
    await ui('font-search').fill('zzzz-missing-font-zzzz');
    await expect(ui('font-option')).toHaveCount(0);
    await expect(ui('font-menu').getByRole('status')).toBeVisible();
    await ui('font-menu').locator('.sniptale-field-clear').click();
    await expect(ui('font-search')).toHaveValue('');
    await expect(ui('font-search')).toBeFocused();
    await ui('font-search').fill('Golos');
    const favorite = file.locator('xpath=../..').locator('[data-ui="font-star"]');
    await file.hover();
    await favorite.click();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await expect(ui('font-search')).toBeVisible();
    await file.click();
    await expect(trigger).toContainText('Golos');
    await expect
      .poll(() =>
        trigger.locator('.truncate').evaluate((text) => text.scrollWidth <= text.clientWidth)
      )
      .toBe(true);
    await expect(ui('font-search')).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger.locator('svg').last()).not.toHaveClass(/rotate-180/u);
    await page.screenshot({ path: info.outputPath('font-field.png'), fullPage: false });
    await openImage();
    await trigger.click();
    await expect(ui('font-option').first()).toHaveAttribute('data-font-id', /^face-file-/u);
    await expect(ui('font-option').first()).toBeInViewport();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await expect(ui('font-menu')).toBeInViewport({ ratio: 1 });
    expect(
      await ui('font-menu')
        .getByRole('grid')
        .evaluate((grid) => grid.scrollWidth <= grid.clientWidth)
    ).toBe(true);
    await page.screenshot({ path: info.outputPath('font-selector.png'), fullPage: false });
    const system = page.locator('[data-ui=font-option]:not([data-font-id^=face-])').first();
    await system.click();
    await expect(ui('font-search')).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.fonts).some((face) => face.family.includes('face-system-'))
        )
      )
      .toBe(true);
    await session.send('Browser.setPermission', { permission, setting: 'denied' });
    await trigger.click();
    await expect(file).toBeVisible();
    await expect(system).toHaveCount(0);
    await file.hover();
    await favorite.click();
    await expect(favorite).toHaveAttribute('aria-pressed', 'false');
    await ui('font-search').press('Escape');
    await toolbar.locator('[data-ui=font-toggle]').click();
    await expect(trigger).toBeHidden();
    await session.send('Browser.setPermission', { permission, setting: 'prompt' });
    await session.detach();
    await page.goto(settings);
    await expect(ui('font-file')).toHaveCount(1);
    const removeFont = async () => {
      await ui('font-file').locator('button').last().click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await confirm
        .getByRole('button', { name: /Remove from library|Убрать из библиотеки/u })
        .click();
      await expect(ui('font-file')).toHaveCount(0);
    };
    const assetId = await page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const open = indexedDB.open('sniptale-db');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const read = db.transaction('font_library').objectStore('font_library').getAll();
            read.onsuccess = () => resolve(read.result.find((row) => row.assetId).assetId);
            read.onerror = () => reject(read.error);
            db.close();
          };
        })
    );
    const present = () =>
      page.evaluate(async (id) => {
        const root = await navigator.storage.getDirectory();
        const assets = await root.getDirectoryHandle('sniptale-assets');
        const objects = await assets.getDirectoryHandle('objects');
        try {
          await objects.getFileHandle(id);
          return true;
        } catch (error) {
          if (error instanceof DOMException && error.name === 'NotFoundError') return false;
          throw error;
        }
      }, assetId);
    const reader = await context.newPage();
    await reader.setViewportSize(size);
    await reader.goto(settings);
    await reader.evaluate(
      () =>
        new Promise<void>((ready) => {
          void navigator.locks.request(
            'sniptale:assets:resource-readers',
            { mode: 'shared' },
            () => {
              ready();
              return new Promise<void>(() => undefined);
            }
          );
        })
    );
    await removeFont();
    expect(await present()).toBe(true);
    await ui('font-upload').setInputFiles(good);
    await expect(ui('font-file')).toHaveCount(1);
    await expect(page.locator('.settings-font-result')).toContainText(/Restored|Восстановлен/u);
    await reader.close();
    await removeFont();
    await expect.poll(present).toBe(false);
    await ui('font-upload').setInputFiles(good);
    await expect(ui('font-file')).toHaveCount(1);
    await expect(page.locator('.settings-font-result')).toContainText(/Added|Добавлен/u);
    expect(await present()).toBe(false);
    await page.setViewportSize({ width: 1120, height: size.height });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
  });
}
