import type { Locator, Page, TestInfo } from '@playwright/test';
import { createTranslator } from '../support/catalog-fixture';
import { closeExtensionBrowser, launchExtensionBrowser } from '../support/extension-browser-launch';
import { expect, test } from '../support/extension-fixture';

const key = 'sniptale-interface-palettes';
const part = (page: Page, id: string) => page.locator('[data-ui="settings.palette.' + id + '"]');
const read = (page: Page) =>
  page.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key);
const accent = (element: Locator) =>
  element.evaluate((node) =>
    getComputedStyle(node).getPropertyValue('--sniptale-palette-light-accent').trim().toUpperCase()
  );

async function prepare(page: Page, id: string, language: 'en' | 'ru') {
  const url = 'chrome-extension://' + id + '/apps/extension/src/settings/index.html';
  await page.goto(url + '?section=interface-browser&view=interface');
  await expect(page.locator('#settings-interface-language')).toBeEnabled();
  await page.evaluate(
    (locale) =>
      chrome.storage.local.set({
        'sniptale-theme-preference': 'light',
        'sniptale-locale-preference': locale,
        sniptale_welcome_shown: true,
      }),
    language
  );
  await page.reload();
  await expect(page.locator('#settings-interface-language')).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('lang', language);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  return url;
}

async function capture(page: Page, info: TestInfo, file: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await page.screenshot({ path: info.outputPath(file + '.png') });
}

async function checkPickerFocus(page: Page, field: Locator) {
  const focusColor = (target: Locator) =>
    target.evaluate((node) =>
      getComputedStyle(node).getPropertyValue('--sniptale-color-field-focus').trim().toUpperCase()
    );
  // The saved accent changes the outer focus color. Only the standard palette may paint the picker.
  const standardFocus = await focusColor(field);
  expect(standardFocus).toBe('#737D98');
  expect(await focusColor(page.locator('html'))).not.toBe(standardFocus);
  await field.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').click();
  await page.locator('.sniptale-picker-formats').getByRole('button', { name: 'RGB' }).click();
  const channel = page.locator('.sniptale-picker-number:visible').first();
  await channel.locator('input').click();
  await expect(channel).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('ArrowLeft');
  await expect(channel).toHaveCSS('outline-width', '1px');
  await expect(channel).toHaveCSS('outline-color', 'rgb(115, 125, 152)');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(channel).toHaveCSS('outline-width', '2px');
  await expect(channel).toHaveCSS('outline-offset', '1px');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.keyboard.press('Escape');
  await expect(channel).toHaveCount(0);
}

test('protects the first action and recovers a palette after explicit warning consent', async ({}, info) => {
  const instance = await launchExtensionBrowser({ viewport: { width: 1280, height: 560 } });
  try {
    const page = await instance.context.newPage();
    await prepare(page, instance.extensionId, 'ru');
    const t = createTranslator('ru');
    const ui = (id: string) => part(page, id);
    const open = page.locator('[data-ui="settings.palette.open"][data-mode="light"]');
    const root = page.locator('html');
    const field = page.locator('[data-ui="settings.palette.field"][data-field="accent"]');
    const enter = async (value: string) => {
      await field.locator('[data-ui="shared.ui.color-selector.value-trigger"]').click();
      const input = field.locator('input');
      await input.fill(value);
      await input.press('Enter');
    };
    const recoveryHeight = () =>
      ui('recovery').evaluate((node) => node.getBoundingClientRect().height);
    await expect.poll(recoveryHeight).toBeLessThanOrEqual(1);
    const position = await open.boundingBox();
    await page.keyboard.press('Tab');
    await expect(ui('open-standard')).toBeFocused();
    await expect.poll(recoveryHeight).toBeGreaterThan(1);
    // Losing focus on pointer down must not move the opener before pointer up.
    expect(await open.boundingBox()).toEqual(position);
    await open.click();
    await expect(ui('editor')).toBeVisible();
    await expect(ui('family').first()).toBeVisible();
    await page.locator('[data-ui="settings.palette.family"][data-family="warm"]').click();
    const before: unknown = await read(page);
    await enter('#FFFFFF');
    await expect(ui('apply')).toBeDisabled();
    await expect(ui('contrast').getByRole('alert')).toBeVisible();
    await ui('suggest').click();
    await expect(ui('apply')).toBeDisabled();
    await ui('confirm-shade').click();
    await expect(ui('contrast')).toHaveCount(0);
    await enter('#737373');
    await expect(ui('apply')).toHaveText(t('settings.appearance.palette.saveAnyway'));
    await expect(ui('apply')).not.toBeFocused();
    await expect(ui('contrast').getByRole('status')).toBeVisible();
    await page.mouse.move(10, 10);
    await ui('suggest').focus();
    await ui('contrast').scrollIntoViewIfNeeded();
    await capture(page, info, 'warning-ru');
    expect(await read(page)).toEqual(before);
    await ui('apply').press('Enter');
    await expect(ui('undo')).toBeEnabled();
    await expect.poll(() => accent(root)).toBe('#737373');
    const applied: unknown = await read(page);
    const expected = {
      generation: expect.any(String),
      revision: 1,
      palettes: {
        schemaVersion: 2,
        light: { selected: 'warm', overrides: { warm: { accent: '#737373' } } },
        dark: { selected: 'sniptale', overrides: {} },
      },
    };
    expect(applied).toEqual(expected);
    expect(
      await page.evaluate(() => localStorage.getItem('sniptale-palette-paint-hint'))
    ).toBeNull();
    await page.reload();
    await expect.poll(() => accent(root)).toBe('#737373');
    await expect(ui('undo')).toHaveCount(0);
    await expect.poll(recoveryHeight).toBeGreaterThan(1);
    await expect(ui('open-standard')).toBeInViewport();
    expect(await accent(ui('open-standard'))).toBe('#4D49C5');
    await open.click();
    await checkPickerFocus(page, field);
    await ui('cancel').click();
    expect(await read(page)).toEqual(applied);
    await ui('open-standard').click();
    await expect.poll(() => accent(root)).toBe('#4D49C5');
    await capture(page, info, 'standard-ru');
    await ui('exit-standard').press('Enter');
    await expect.poll(() => accent(root)).toBe('#737373');
    await ui('open-standard').press('Enter');
    await ui('open-appearance').press('Enter');
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui('contrast')).toBeVisible();
    await ui('reset-family').click();
    await expect(ui('contrast')).toHaveCount(0);
    expect(await read(page)).toEqual(applied);
    await ui('apply').click();
    await ui('undo').click();
    await expect(ui('confirm-undo')).toBeEnabled();
    await expect(ui('confirm-undo')).not.toBeFocused();
    const reset: unknown = await read(page);
    expect(reset).toMatchObject({
      revision: 2,
      palettes: { light: { selected: 'warm', overrides: {} } },
    });
    await page.keyboard.press('Escape');
    await expect(ui('undo')).toBeFocused();
    expect(await read(page)).toEqual(reset);
    await ui('undo').press('Enter');
    await ui('confirm-undo').click();
    await expect(ui('undo')).toHaveCount(0);
    await ui('exit-standard').click();
    await expect.poll(() => accent(root)).toBe('#737373');
    expect(await read(page)).toEqual({ ...expected, revision: 3 });
    await page.emulateMedia({ forcedColors: 'active' });
    await ui('open-standard').focus();
    await expect(ui('open-standard')).toHaveCSS('forced-color-adjust', 'auto');
    await capture(page, info, 'forced-ru');
    const popup = await instance.context.newPage();
    await popup.setViewportSize({ width: 392, height: 560 });
    await popup.goto(
      'chrome-extension://' + instance.extensionId + '/apps/extension/src/popup/index.html'
    );
    const settings = popup.locator('[data-ui="popup.footer.settings-button"]');
    await expect(settings).toBeVisible();
    await expect.poll(() => accent(popup.locator('html'))).toBe('#737373');
    await settings.focus();
    await expect(settings).toBeFocused();
    await capture(popup, info, 'popup-ru');
    // The popup closes on Enter. Its original button cannot receive the keyup.
    const [reopened] = await Promise.all([
      instance.context.waitForEvent('page'),
      popup.waitForEvent('close'),
      popup.keyboard.down('Enter'),
    ]);
    await reopened.keyboard.up('Enter');
    await expect(reopened).toHaveURL(/\/settings\/index\.html/);
    await expect(part(reopened, 'open-standard')).toBeInViewport();
    await part(reopened, 'open-standard').click();
    await expect.poll(() => accent(reopened.locator('html'))).toBe('#4D49C5');
    expect(await read(reopened)).toEqual({ ...expected, revision: 3 });
  } finally {
    await closeExtensionBrowser(instance, { removeUserDataDir: true });
  }
});

test('binds the import warning to the selected file and protects hidden family edits', async ({}, info) => {
  const instance = await launchExtensionBrowser({ viewport: { width: 1920, height: 900 } });
  try {
    const page = await instance.context.newPage();
    const url = await prepare(page, instance.extensionId, 'en');
    const t = createTranslator('en');
    const palettes = {
      schemaVersion: 2,
      light: {
        selected: 'warm',
        overrides: { warm: { accent: '#737373' }, sniptale: { secondary: '#737373' } },
      },
      dark: { selected: 'nature', overrides: {} },
    };
    const choose = async (date: string) => {
      const chooser = page.waitForEvent('filechooser');
      await page
        .getByRole('button', { name: t('settings.settingsTransfer.chooseFile'), exact: true })
        .click();
      await (
        await chooser
      ).setFiles({
        name: 'colors.sniptale-settings.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            format: 'sniptale-settings',
            formatVersion: 1,
            exportKind: 'selective',
            exportedAt: date,
            source: { appVersion: '1.0.0' },
            domains: { 'interface.preferences': { schemaVersion: 1, data: { palettes } } },
          })
        ),
      });
    };
    await page.goto(url + '?section=settings-transfer');
    await page
      .getByRole('tab', { name: t('settings.settingsTransfer.importTab'), exact: true })
      .click();
    const apply = page.getByRole('button', {
      name: t('settings.settingsTransfer.apply'),
      exact: true,
    });
    const consent = page.getByLabel(t('settings.settingsTransfer.paletteContrastConfirm'), {
      exact: true,
    });
    const controls = page.getByRole('group', {
      name: t('settings.settingsTransfer.apply'),
      exact: true,
    });
    // The first choice overlaps exclusive storage admission. It must not be queued across erasure.
    await expect(
      page.getByRole('button', { name: t('settings.settingsTransfer.chooseFile'), exact: true })
    ).toBeEnabled();
    const transition = 'sniptale:persistence:privacy-erasure';
    const writerActive = () =>
      page.evaluate(async (name) => {
        const { held = [], pending = [] } = await navigator.locks.query();
        return [...held, ...pending].some(
          (lock) =>
            lock.mode === 'exclusive' && (lock.name === name || lock.name === name + ':transition')
        );
      }, transition);
    const blocked = page.evaluate(async (lockName) => {
      await navigator.locks.request(
        lockName,
        { mode: 'exclusive' },
        () =>
          new Promise<void>((resolve) => {
            window.addEventListener('release-import', () => resolve(), { once: true });
            document.documentElement.dataset.importBarrier = 'held';
          })
      );
    }, transition);
    await expect(page.locator('html')).toHaveAttribute('data-import-barrier', 'held');
    try {
      expect(await writerActive()).toBe(true);
      await choose('2026-08-16T12:00:00.000Z');
      await expect(page.getByRole('alert')).toHaveText(
        t('settings.settingsTransfer.paletteImportUnavailable')
      );
      await expect(consent).toHaveCount(0);
      expect(await read(page)).toBeUndefined();
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event('release-import')));
      await blocked;
    }
    // The startup writer can still be queued behind the barrier. A retry is a new selection.
    await expect.poll(writerActive).toBe(false);
    const marker = 'sniptale-interface-palettes-import-session';
    expect(
      await page.evaluate(async (name) => (await chrome.storage.session.get(name))[name], marker)
    ).toBeUndefined();
    await choose('2026-08-16T12:00:00.000Z');
    await expect(consent).toBeEnabled();
    await expect(apply).toBeDisabled();
    await expect(controls).toContainText(t('settings.appearance.palette.sniptale'));
    await expect(controls).toContainText(t('settings.appearance.palette.warm'));
    await consent.click();
    await expect(apply).toBeEnabled();
    await choose('2026-08-17T12:00:00.000Z');
    await expect(apply).toBeDisabled();
    await expect(consent).toBeEnabled();
    await consent.focus();
    await capture(page, info, 'import-en');
    const importGroup = page.locator('[data-ui="settings.group"]').filter({
      has: page.getByText(t('settings.settingsTransfer.strategy'), { exact: true }),
    });
    expect((await controls.boundingBox())?.width).toBe((await importGroup.boundingBox())?.width);
    expect(await read(page)).toBeUndefined();
    await page.keyboard.press('Space');
    await expect(apply).toBeEnabled();
    await apply.press('Enter');
    await expect(
      page.getByText(t('settings.settingsTransfer.reportTitle'), { exact: true })
    ).toBeVisible();
    expect(await read(page)).toEqual({ generation: expect.any(String), revision: 0, palettes });
    await expect.poll(() => accent(page.locator('html'))).toBe('#737373');
    await expect(part(page, 'open-standard')).toBeInViewport();
    await part(page, 'open-standard').click();
    await part(page, 'open-appearance').click();
    const open = page.locator('[data-ui="settings.palette.open"][data-mode="light"]');
    await expect(open).toBeFocused();
    await open.press('Enter');
    await expect(part(page, 'apply')).toHaveText(t('settings.appearance.palette.saveAnyway'));
    await capture(page, info, 'warning-en');
    await part(page, 'cancel').click();
    await expect(open).toBeFocused();
  } finally {
    await closeExtensionBrowser(instance, { removeUserDataDir: true });
  }
});
