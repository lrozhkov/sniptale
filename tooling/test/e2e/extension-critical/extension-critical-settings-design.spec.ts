import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { authoredStyle, withViewer } from './web-snapshot-viewer-design.spec.fixture';
import { expect, test } from '../support/extension-fixture';
import { restartExtensionServiceWorker } from '../support/security-helpers';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';

import { translate } from '../support/catalog-fixture';
import {
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_VIEWS,
  type SettingsSectionId,
} from '../../../../apps/extension/src/platform/navigation/extension-pages/settings-route/codec';

type Locale = 'ru' | 'en';
type Theme = 'light' | 'dark';
const ui = (page: Page, name: string) => page.locator(`[data-ui="${name}"]`);

for (const width of [1280, 1920]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`direct settings gradient editor ${width} ${theme}`, async ({
      page,
      extensionId,
    }, info) => {
      await page.setViewportSize({ width, height: width === 1280 ? 560 : 900 });
      await configure(page, extensionId, 'ru', theme);
      await route(page, extensionId, 'editor-resources', 'gradients');
      const t = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
      await page
        .getByRole('button', { name: t('settings.editor.gradients.add'), exact: true })
        .click();
      const panel = ui(page, 'shared.ui.paint-selector.popup');
      await expect(panel).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(panel.locator('[data-ui="shared.ui.paint-selector.trigger"]')).toHaveCount(0);
      await expect(
        panel.getByRole('button', { name: t('highlighter.paintPicker.solid'), exact: true })
      ).toHaveCount(0);
      await expect(
        panel.getByRole('button', { name: t('highlighter.paintPicker.saveTemplate'), exact: true })
      ).toHaveCount(0);
      const name = panel.getByRole('textbox', {
        name: t('settings.editor.presetName'),
        exact: true,
      });
      const save = panel.getByRole('button', { name: t('common.actions.save'), exact: true });
      await expect(name).toHaveCSS('height', '28px');
      await expect(panel.locator('.sniptale-paint-color > div:first-child button')).toHaveCount(10);
      await expect(save).toBeDisabled();
      const pointChoice = panel.locator('button[aria-haspopup="listbox"]').first();
      await pointChoice.click();
      await page.getByRole('option').first().press('Escape');
      await expect(panel).toBeVisible();
      await expect(pointChoice).toBeFocused();
      await expect(
        panel.locator('[data-ui="shared.ui.paint-selector.stop-toolbar"]').getByRole('textbox')
      ).toHaveAttribute('aria-label', t('settings.editor.presetName'));
      const presetName = `Проверка градиента ${width} ${theme}`;
      await name.fill(presetName);
      await panel
        .getByRole('button', { name: t('highlighter.paintPicker.radial'), exact: true })
        .click();
      const radius = panel.getByRole('spinbutton', {
        name: t('highlighter.paintPicker.radiusX'),
        exact: true,
      });
      await radius.fill('67');
      await radius.press('Enter');
      await expect(save).toBeEnabled();
      await screenshot(page, info, 'gradient-settings-direct');
      await expect(save).toBeInViewport({ ratio: 1 });
      const bounds = (await panel.boundingBox())!;
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(width === 1280 ? 560 : 900);
      await save.click();
      await expect(panel).toHaveCount(0);
      await page.reload();
      await contentReady(page);
      const row = page.locator('[data-settings-collection-item]').filter({ hasText: presetName });
      await expect(row).toHaveCount(1);
      const edit = row.getByRole('button', {
        name: t('settings.collection.actions.edit'),
        exact: true,
      });
      await edit.click();
      await expect(name).toHaveValue(presetName);
      await expect(radius).toHaveValue('67');
      await name.fill('Отменённое изменение');
      await radius.fill('40');
      await radius.press('Enter');
      await panel.getByRole('button', { name: t('common.actions.cancel'), exact: true }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: t('settings.editorDialog.discardAction'), exact: true })
        .click();
      await expect(panel).toHaveCount(0);
      await edit.click();
      await expect(name).toHaveValue(presetName);
      await expect(radius).toHaveValue('67');
      await panel.getByRole('button', { name: t('common.actions.cancel'), exact: true }).click();
      await row
        .getByRole('button', { name: t('settings.collection.actions.menu'), exact: true })
        .click();
      await row
        .getByRole('menuitem', { name: t('settings.collection.actions.delete'), exact: true })
        .click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: t('common.actions.delete'), exact: true })
        .click();
      await expect(row).toHaveCount(0);
    });
  }
}

test.use({ actionTimeout: 10_000 });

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

async function openSettings(page: Page, extensionId: string) {
  await page.goto(
    `chrome-extension://${extensionId}/apps/extension/src/settings/index.html?section=interface-browser&view=interface`
  );
  await expect(page.locator('#settings-interface-language')).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const value: unknown = (await chrome.storage.local.get('sniptale-locale-preference'))[
          'sniptale-locale-preference'
        ];
        return value === 'ru' || value === 'en';
      })
    )
    .toBe(true);
  await settle(page);
}

async function sidebarWheelNavigation(page: Page, info: TestInfo) {
  const nav = page.locator('[data-ui="settings.sidebar.nav-list"]');
  const last = nav.getByRole('button').last();
  const box = (await nav.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 1200);
  await expect(
    last,
    'The sidebar scroll owner must expose its last section to pointer users'
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('sidebar-bottom.png'), fullPage: false });
  await last.click();
  await expect(page).toHaveURL(/section=settings-transfer/);
}

test('native settings sidebar wheel reaches the last section at short height', async ({
  page,
  extensionId,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await configure(page, extensionId, 'en', 'light');
  await interfaceRowRhythm(page, info);
  await neutralThemeChoice(page, 'en', info);
  await sidebarWheelNavigation(page, info);
  await route(page, extensionId, 'access-data', 'permissions');
  await assertFit(page);
  await screenshot(page, info, 'site-access-mode');
});

for (const [width, height, theme] of [
  [1280, 560, 'light'],
  [1920, 900, 'dark'],
] as const) {
  test(`native Russian theme controls fit one row at ${width}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize({ width, height });
    await configure(page, extensionId, 'ru', theme);
    await neutralThemeChoice(page, 'ru', info);
    await verifyThemeActivation(page, 'ru', theme);
  });
}

async function configure(page: Page, extensionId: string, locale: Locale, theme: Theme) {
  await openSettings(page, extensionId);
  await page.locator('#settings-interface-language').click();
  await page
    .getByRole('option', {
      name: locale === 'en' ? 'English' : /^(Russian|Русский)$/u,
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await chrome.storage.local.get('sniptale-locale-preference'))[
            'sniptale-locale-preference'
          ]
      )
    )
    .toBe(locale);
  await page.evaluate(
    async ({ locale, theme }) => {
      localStorage.setItem('sniptale-locale-preference', locale);
      localStorage.setItem('sniptale-theme-preference', theme);
      await chrome.storage.local.set({
        'sniptale-locale-preference': locale,
        'sniptale-theme-preference': theme,
      });
    },
    { locale, theme }
  );
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('#settings-interface-language')).toBeEnabled();
  await settle(page);
}

async function contentReady(page: Page) {
  const content = ui(page, 'settings.page.content-scroll');
  await expect.poll(async () => (await content.innerText()).trim().length).toBeGreaterThan(0);
  await expect(content.locator('.animate-pulse')).toHaveCount(0);
  await settle(page);
}

async function route(page: Page, extensionId: string, section: SettingsSectionId, view?: string) {
  const url = new URL(`chrome-extension://${extensionId}/apps/extension/src/settings/index.html`);
  url.searchParams.set('section', section);
  if (view) url.searchParams.set('view', view);
  await page.goto(url.href);
  await contentReady(page);
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  await settle(page);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false });
}

async function assertFit(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1);
  const content = ui(page, 'settings.page.content-scroll');
  expect(await content.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
    1
  );
  await expect(ui(page, 'settings.sidebar.footer')).toBeInViewport({ ratio: 1 });
  const roles = await content
    .locator('.sniptale-parameter-name:visible, .sniptale-parameter-row:visible')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return {
          name: node.classList.contains('sniptale-parameter-name'),
          size: style.fontSize,
          lineHeight: style.lineHeight,
          weight: style.fontWeight,
          family: style.fontFamily,
          height: node.getBoundingClientRect().height,
        };
      })
    );
  for (const role of roles) {
    if (role.name) {
      expect(role.family).toContain('Sniptale Interface');
      expect(role.size).toBe('13px');
      expect(role.lineHeight).toBe('18px');
      expect(role.weight).toBe('400');
    } else expect(role.height).toBeGreaterThanOrEqual(31.5);
  }
  for (const caption of await page
    .locator(
      '[data-command-caption]:visible, ' +
        'button[data-ui="shared.ui.content-toolbar-button"] > ' +
        '.sniptale-command-content:visible'
    )
    .all()) {
    const fit = await caption.evaluate((node) => {
      const parent = node.closest('button');
      if (!parent) throw new Error('Command content must have a button owner.');
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const bounds = [];
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent?.trim() || text.parentElement?.closest('.sr-only')) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        bounds.push(
          ...Array.from(range.getClientRects()).filter((rect) => rect.width && rect.height)
        );
      }
      if (!bounds.length) return null;
      const b = parent.getBoundingClientRect();
      return {
        text: parent.textContent,
        left: Math.min(...bounds.map((rect) => rect.left)),
        right: Math.max(...bounds.map((rect) => rect.right)),
        parentLeft: b.left,
        parentRight: b.right,
      };
    });
    if (!fit) continue;
    expect(
      fit.left,
      `${fit.text}: command content must remain inside its button`
    ).toBeGreaterThanOrEqual(fit.parentLeft - 1);
    expect(
      fit.right,
      `${fit.text}: command content must remain inside its button`
    ).toBeLessThanOrEqual(fit.parentRight + 1);
  }
}

async function roleColor(target: Locator, role: string) {
  return target.evaluate((node, variable) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--sniptale-${variable})`;
    node.parentElement!.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, role);
}

async function interfaceRowRhythm(page: Page, info: TestInfo) {
  const rows = ui(page, 'settings.page.content-scroll').locator('.sniptale-parameter-row');
  const geometry = await rows.evaluateAll((nodes) =>
    nodes.slice(0, 3).map((node) => ({
      height: node.getBoundingClientRect().height,
      labelTop: node.querySelector('.sniptale-parameter-name')!.getBoundingClientRect().top,
    }))
  );
  expect(geometry).toHaveLength(3);
  for (const row of geometry)
    expect
      .soft(Math.abs(row.height - 36), 'One-line Interface row height must be 36px')
      .toBeLessThanOrEqual(1);
  for (let index = 1; index < geometry.length; index++) {
    expect
      .soft(
        Math.abs(geometry[index]!.labelTop - geometry[index - 1]!.labelTop - 42),
        'Interface label pitch must be 42px'
      )
      .toBeLessThanOrEqual(1);
  }
  const language = page.locator('#settings-interface-language');
  const languageRow = ui(page, 'settings.control-row').filter({ has: language });
  await languageRow.locator('.sniptale-parameter-name').click();
  await expect(
    page.getByRole('listbox'),
    'A parameter name must not open its dropdown'
  ).toHaveCount(0);
  await language.click();
  const menu = page.getByRole('listbox');
  await expect(menu).toBeVisible();
  await settle(page);
  const menuStyle = await menu.evaluate((node) => {
    const style = getComputedStyle(node);
    return { fontSize: style.fontSize, radius: style.borderRadius };
  });
  expect.soft(menuStyle.fontSize).toBe('13px');
  expect.soft(menuStyle.radius).toBe('6px');
  const options = await menu.getByRole('option').evaluateAll((nodes) =>
    nodes.map((node) => ({
      height: node.getBoundingClientRect().height,
      fontSize: getComputedStyle(node).fontSize,
    }))
  );
  expect(options).toHaveLength(2);
  for (const option of options) {
    expect.soft(option.height).toBeGreaterThanOrEqual(35.5);
    expect.soft(option.fontSize).toBe('13px');
  }
  await writeFile(
    info.outputPath('interface-row-menu-geometry.json'),
    JSON.stringify({ geometry, menuStyle, options }, null, 2)
  );
  await screenshot(page, info, 'interface-language-menu');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(language).toBeFocused();
}

async function neutralThemeChoice(page: Page, locale: Locale, info: TestInfo) {
  const themes = page.getByRole('group', {
    name: translate('settings.appearance.themeModeLabel', locale),
    exact: true,
  });
  const selected = themes.locator('button[aria-pressed="true"]');
  const field = themes.locator('xpath=ancestor::*[@data-layout][1]');
  await expect(field).toHaveAttribute('data-layout', 'inline');
  expect(
    await themes.getByRole('button').evaluateAll((buttons) =>
      buttons.every((button) => {
        const bounds = button.getBoundingClientRect();
        const caption = button.querySelector('span')!.getBoundingClientRect();
        return caption.left >= bounds.left - 1 && caption.right <= bounds.right + 1;
      })
    )
  ).toBe(true);
  await expect(selected).toHaveCount(1);
  await expect(
    selected,
    'An ordinary selected property must have no persistent inset shadow'
  ).toHaveCSS('box-shadow', 'none');
  await selected.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(selected).toBeFocused();
  await expect(selected).toHaveCSS('outline-style', 'solid');
  await expect(selected).toHaveCSS('outline-width', '1px');
  await expect(selected).toHaveCSS(
    'outline-color',
    await roleColor(selected, 'color-border-strong')
  );
  await screenshot(page, info, 'theme-keyboard-focus');
}

async function verifyThemeActivation(page: Page, locale: Locale, initial: Theme) {
  const group = page.getByRole('group', {
    name: translate('settings.appearance.themeModeLabel', locale),
    exact: true,
  });
  for (const choice of ['system', 'dark', 'light'] as const) {
    const button = group.getByRole('button', {
      name: translate(`settings.appearance.${choice}Option`, locale),
      exact: true,
    });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(group.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await chrome.storage.local.get('sniptale-theme-preference'))[
              'sniptale-theme-preference'
            ]
        )
      )
      .toBe(choice);
  }
  const dark = group.getByRole('button', {
    name: translate('settings.appearance.darkOption', locale),
    exact: true,
  });
  const box = (await dark.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(dark).toHaveAttribute('aria-pressed', 'false');
  await dark.focus();
  await page.keyboard.press('Space');
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await group
    .getByRole('button', {
      name: translate(`settings.appearance.${initial}Option`, locale),
      exact: true,
    })
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', initial);
}

async function interfaceChoice(page: Page, locale: Locale) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const startup = page.getByRole('button', {
    name: t('settings.appearance.popupStartupAriaLabel'),
    exact: true,
  });
  await startup.click();
  const menu = page.getByRole('option', {
    name: t('settings.appearance.popupStartupOptions.menu'),
    exact: true,
  });
  await menu.click();
  await expect(startup).toContainText(t('settings.appearance.popupStartupOptions.menu'));
  await expect(startup).toBeFocused();
  await page.reload();
  await expect(startup).toContainText(t('settings.appearance.popupStartupOptions.menu'));
}

for (const [width, height, theme] of [
  [1280, 560, 'light'],
  [1920, 900, 'dark'],
] as const) {
  test(`native settings compact dropdown appearance ${width}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize({ width, height });
    await configure(page, extensionId, 'en', theme);
    await interfaceChoice(page, 'en');
    const trigger = page.getByRole('button', {
      name: translate('settings.appearance.popupStartupAriaLabel', 'en'),
      exact: true,
    });
    await trigger.scrollIntoViewIfNeeded();
    await page.mouse.move(10, 10);
    const box = (await trigger.boundingBox())!;
    expect(box.width).toBe(360);
    expect(box.height).toBe(32);
    const tokens = await trigger.evaluate((node) => {
      const probe = document.createElement('span');
      node.append(probe);
      probe.style.backgroundColor = 'var(--sniptale-color-field)';
      probe.style.borderColor = 'var(--sniptale-control-focus-edge)';
      probe.style.color = 'var(--sniptale-color-accent)';
      const style = getComputedStyle(probe);
      const result = {
        resting: style.backgroundColor,
        border: style.borderTopColor,
        accent: style.color,
      };
      probe.remove();
      return result;
    });
    await expect(trigger).toHaveCSS('background-color', tokens.resting);
    await trigger.hover();
    await expect(trigger).toHaveCSS('border-top-color', tokens.border);
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(trigger).toHaveCSS('border-top-color', tokens.border);
    await expect(trigger.locator('.sniptale-select-value')).toHaveCSS('color', tokens.accent);
    const menu = page.getByRole('listbox');
    await expect(menu).toBeInViewport({ ratio: 1 });
    const openTriggerBox = (await trigger.boundingBox())!;
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.x).toBeLessThan(openTriggerBox.x);
    expect(menuBox.x + menuBox.width).toBeCloseTo(openTriggerBox.x + openTriggerBox.width, 0);
    expect(
      menuBox.y >= openTriggerBox.y + openTriggerBox.height ||
        menuBox.y + menuBox.height <= openTriggerBox.y
    ).toBe(true);
    await screenshot(page, info, 'settings-compact-select-open');
    await page.keyboard.press('End');
    await expect(menu.getByRole('option').last()).toBeFocused();
    await expect(menu.getByRole('option').last()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toContainText(
      translate('settings.appearance.popupStartupOptions.menu', 'en')
    );
  });

  test(`native quick action preset dimensions stay visible ${width}`, async ({
    page,
    extensionId,
  }, info) => {
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    await page.setViewportSize({ width, height });
    await configure(page, extensionId, 'en', theme);
    await route(page, extensionId, 'screen-sizes');
    const dialog = page.getByRole('dialog');
    const name = `Recording browser viewport for QA ${randomUUID().slice(0, 8)}`;
    for (const presetHeight of ['1080', '1200']) {
      await page
        .getByRole('button', { name: t('viewportPresets.section.addButton'), exact: true })
        .click();
      await dialog.getByRole('textbox', { name: t('viewportPresets.editor.nameLabel') }).fill(name);
      for (const [label, value] of [
        [t('viewportPresets.editor.widthLabel'), '1920'],
        [t('viewportPresets.editor.heightLabel'), presetHeight],
      ] as const) {
        const input = dialog.getByRole('textbox', { name: label, exact: true });
        await input.fill(value);
        await input.press('Tab');
      }
      await dialog
        .getByRole('button', { name: t('viewportPresets.editor.create'), exact: true })
        .click();
      await expect(dialog).toHaveCount(0);
    }
    await route(page, extensionId, 'quick-actions');
    await page
      .getByRole('button', { name: t('settings.quickActions.addButton'), exact: true })
      .click();
    await dialog
      .getByRole('button', { name: t('settings.quickActions.appearanceCapture'), exact: true })
      .click();
    const trigger = dialog
      .locator('[data-ui="settings.control-row"]')
      .filter({ hasText: t('settings.quickActions.screenEmulationLabel') })
      .getByRole('button', { name: t('settings.quickActions.screenEmulationLabel'), exact: true });
    await trigger.click();
    const triggerBounds = (await trigger.boundingBox())!;
    const valueBounds = (await trigger
      .locator('xpath=ancestor::*[@data-ui="settings.control-row.value"]')
      .boundingBox())!;
    expect(triggerBounds.width).toBeCloseTo(valueBounds.width, 0);
    expect(triggerBounds.width).toBeLessThanOrEqual(360);
    const menu = page.getByRole('listbox');
    const options = menu.getByRole('option').filter({ hasText: name });
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toContainText('1,920 × 1,080');
    await expect(options.nth(1)).toContainText('1,920 × 1,200');
    for (const label of await options.locator('.sniptale-select-value-label-menu').all()) {
      await label.scrollIntoViewIfNeeded();
      const clipped = await label.evaluate((node) => node.scrollHeight > node.clientHeight + 1);
      expect(clipped).toBe(false);
    }
    await screenshot(page, info, 'quick-actions-preset-dimensions');
    await options.nth(1).click();
    await expect(trigger).toContainText('1,920 × 1,200');
    await dialog.getByRole('button', { name: t('common.actions.cancel'), exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: t('settings.editorDialog.discardAction'), exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  });
}

async function paletteFlow(page: Page, locale: Locale, info: TestInfo) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const anchor = ui(page, 'settings.sidebar').getByRole('button').first();
  await anchor.focus();
  await page.keyboard.press('Control+k');
  const palette = ui(page, 'settings.command-palette');
  const searchLabel = t('shared.ui.commandPalettePlaceholder');
  const query = palette.getByRole('searchbox', { name: searchLabel, exact: true });
  await expect(query).toBeFocused();
  await query.fill('unlikely-setting-no-match');
  await expect(palette.getByRole('option')).toHaveCount(0);
  await palette
    .getByRole('button', {
      name: t('shared.ui.clearField').replace('{field}', searchLabel),
      exact: true,
    })
    .click();
  await expect(query).toHaveValue('');
  await expect(query).toBeFocused();
  await expect(palette.getByRole('option')).toHaveCount(SETTINGS_SECTION_IDS.length);
  await query.fill(t('settings.navigation.aiConnections'));
  await expect(palette.getByRole('option')).toHaveCount(1);
  await screenshot(page, info, 'palette-search');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(query).toBeFocused();
  await query.fill(t('settings.navigation.aiConnections'));
  await expect(palette.getByRole('option')).toHaveCount(1);
  await query.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(/section=ai-connections/);
  await contentReady(page);
}

async function providerAndModelFlow(
  page: Page,
  locale: Locale,
  hostOrigin: string,
  info: TestInfo
) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const providers = page.getByRole('region', {
    name: t('settings.aiProviders.providersTitle'),
    exact: true,
  });
  const addProvider = providers.getByRole('button', { name: t('common.actions.add'), exact: true });
  await addProvider.click();
  const dialog = page.getByRole('dialog');
  const submit = dialog.getByRole('button', { name: t('common.actions.add'), exact: true });
  await submit.click();
  await expect.poll(() => dialog.locator('.sniptale-input-error').count()).toBeGreaterThan(0);
  const name = `Settings design ${randomUUID()}`;
  await dialog.locator('input').nth(0).fill(name);
  await dialog.locator('input').nth(1).fill(`${hostOrigin}/v1`);
  await dialog.locator('input[type="password"]').fill('synthetic-design-proof-no-network');
  const discardDraft = async (label: string) => {
    const cancel = dialog.getByRole('button', { name: t('common.actions.cancel'), exact: true });
    await cancel.scrollIntoViewIfNeeded();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, label);
    await cancel.click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: t('settings.editorDialog.discardAction'), exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  };
  await discardDraft('provider-draft');
  await expect(providers).not.toContainText(name);
  await addProvider.click();
  await expect(dialog.locator('input').first()).toHaveValue('');
  await dialog.locator('input').nth(0).fill(name);
  await dialog.locator('input').nth(1).fill(`${hostOrigin}/v1`);
  await dialog.locator('input[type="password"]').fill('synthetic-design-proof-no-network');
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(providers).toContainText(name);
  await page.reload();
  await expect(providers).toContainText(name);
  const models = page.getByRole('region', {
    name: t('settings.aiProviders.modelsTitle'),
    exact: true,
  });
  await models.getByRole('button', { name: t('common.actions.add'), exact: true }).click();
  await submit.scrollIntoViewIfNeeded();
  await submit.click();
  const warning = dialog.getByRole('alert');
  await expect(warning.locator(':scope > span')).toHaveText(
    t('settings.aiProviders.modelProviderChanged')
  );
  await warning
    .getByRole('button', { name: t('settings.aiProviders.modelRefreshConnections'), exact: true })
    .click();
  await dialog
    .getByRole('button', { name: t('settings.aiProviders.modelProviderLabel'), exact: true })
    .click();
  await page.getByRole('option', { name, exact: true }).click();
  await dialog
    .getByRole('button', { name: t('settings.aiProviders.modelManualEntry'), exact: true })
    .click();
  const modelName = dialog.getByPlaceholder(t('settings.aiProviders.modelNamePlaceholder'), {
    exact: true,
  });
  await modelName.fill('Cancelled model draft');
  await dialog
    .getByPlaceholder(t('settings.aiProviders.modelCodePlaceholder'), { exact: true })
    .fill('synthetic-model');
  await discardDraft('model-draft');
  await expect(models).not.toContainText('Cancelled model draft');
}

async function authoredPreviewBoundary(page: Page, extensionId: string, info: TestInfo) {
  await route(page, extensionId, 'annotations', 'numbering');
  const preview = page.locator('.sniptale-settings-preview > span > span > span').first();
  await expect(preview).toBeAttached();
  const read = () =>
    preview.evaluate((node) => {
      const s = getComputedStyle(node);
      return {
        family: s.fontFamily,
        size: s.fontSize,
        weight: s.fontWeight,
        lineHeight: s.lineHeight,
      };
    });
  const before = await read();
  expect(before.family).toContain('Sniptale Text');
  await expect(preview).toHaveText(/\S/);
  const shell = ui(page, 'settings.page.root');
  const interfaceNode = ui(page, 'settings.sidebar').getByRole('button').first();
  const interfaceBefore = await interfaceNode.evaluate((node) => getComputedStyle(node).fontFamily);
  await shell.evaluate((node: HTMLElement) =>
    node.style.setProperty('--sniptale-font-interface', 'monospace')
  );
  await expect(interfaceNode).not.toHaveCSS('font-family', interfaceBefore);
  expect(await read()).toEqual(before);
  await shell.evaluate((node: HTMLElement) =>
    node.style.removeProperty('--sniptale-font-interface')
  );
  await screenshot(page, info, 'authored-numbering-preview');
}

async function settingsRailMarker(page: Page) {
  const marker = ui(page, 'settings.sidebar.active-marker');
  const current = ui(page, 'settings.sidebar.nav-list').locator('[aria-current="page"]');
  await settle(page);
  await expect(marker).toBeVisible();
  expect(await marker.evaluate((node) => node.closest('.sniptale-command-content'))).toBeNull();
  const before = (await marker.boundingBox())!;
  const target = (await current.boundingBox())!;
  expect(Math.abs(before.y + before.height / 2 - target.y - target.height / 2)).toBeLessThanOrEqual(
    0.5
  );
  await current.hover();
  await page.mouse.down();
  const pressed = (await marker.boundingBox())!;
  expect(pressed).toEqual(before);
  await page.mouse.up();
}

async function settingsReorderPreview(page: Page, locale: Locale, info: TestInfo) {
  const root = page.locator('[data-settings-collection-root]').first();
  const rows = root.locator('[data-settings-collection-item]');
  const ids = () =>
    rows.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-settings-collection-item'))
    );
  const before = await ids();
  expect(before.length).toBeGreaterThan(2);
  const handle = rows.first().getByRole('button', {
    name: translate('settings.collection.dragHandle', locale),
    exact: true,
  });
  await handle.scrollIntoViewIfNeeded();
  const origin = (await handle.boundingBox())!;
  const destination = (await rows.nth(1).boundingBox())!;
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(origin.x + origin.width / 2, destination.y + destination.height - 4, {
    steps: 5,
  });
  await expect.poll(ids).toEqual([before[1], before[0], ...before.slice(2)]);
  await settle(page);
  const boxes = await rows.evaluateAll((nodes) =>
    nodes.slice(0, 3).map((node) => {
      const r = node.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    })
  );
  for (let index = 1; index < boxes.length; index++)
    expect(boxes[index]!.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom - 0.5);
  await screenshot(page, info, 'collection-live-reorder');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(ids).toEqual(before);
}

async function voiceTestField(page: Page, locale: Locale, info: TestInfo) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const heading = page.getByRole('heading', {
    name: t('settings.voiceInput.testTitle'),
    exact: true,
  });
  const field = page.getByRole('textbox', {
    name: t('settings.voiceInput.textareaLabel'),
    exact: true,
  });
  await field.scrollIntoViewIfNeeded();
  await expect.soft(heading).toHaveCSS('font-size', '13px', { timeout: 100 });
  await expect.soft(heading).toHaveCSS('font-weight', '600', { timeout: 100 });
  await expect(page.getByText(t('settings.voiceInput.textareaLabel'), { exact: true })).toHaveCount(
    0
  );
  await expect.soft(field).toHaveCSS('border-radius', '6px', { timeout: 100 });
  await expect.soft(field).toHaveCSS('line-height', '20px', { timeout: 100 });
  await expect.soft(field).toHaveCSS('font-weight', '400', { timeout: 100 });
  await expect(field).toHaveCSS('font-family', /Sniptale Text/);
  const placeholder = () =>
    field.evaluate((node) => {
      const style = getComputedStyle(node, '::placeholder');
      return { color: style.color, opacity: style.opacity };
    });
  const color = await roleColor(field, 'color-text-muted-strong');
  await field.hover();
  expect.soft(await placeholder()).toEqual({ color, opacity: '0.85' });
  await field.click();
  expect((await placeholder()).opacity).toBe('0');
  await field.fill('Текст проверки микрофона');
  await expect(field).toHaveValue('Текст проверки микрофона');
  const diagnostics = page
    .locator('summary')
    .filter({ hasText: t('settings.voiceInput.diagnosticsTitle') });
  await diagnostics.click();
  await expect(page.getByText(t('settings.voiceInput.apiStatus'), { exact: true })).toBeVisible();
  await expect(
    page.getByText(t('settings.voiceInput.localPackageUnavailable'), { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(t('settings.voiceInput.localPackageUnavailableDescription'), { exact: true })
  ).toBeVisible();
  await page
    .getByText(t('settings.voiceInput.localPackageUnavailableDescription'), { exact: true })
    .scrollIntoViewIfNeeded();
  await expect(
    page.getByText(t('settings.voiceInput.localPackageUnavailableDescription'), { exact: true })
  ).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole('button', { name: t('settings.voiceInput.install'), exact: true })
  ).toHaveCount(0);
  await expect(field).toHaveValue('Текст проверки микрофона');
  await screenshot(page, info, 'voice-diagnostics');
  await diagnostics.click();
  await field.focus();
  const clear = page.getByRole('button', {
    name: t('shared.ui.clearField').replace('{field}', t('settings.voiceInput.textareaLabel')),
    exact: true,
  });
  await expect(clear).toBeVisible();
  expect(await clear.boundingBox()).toMatchObject({ width: 24, height: 24 });
  await field.fill(Array.from({ length: 30 }, (_, index) => `Строка ${index + 1}`).join('\n'));
  await field.hover();
  await field.evaluate((node) => {
    node.scrollTop = 0;
  });
  await page.mouse.wheel(0, 120);
  await expect.poll(() => field.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  const scrollChrome = await field.evaluate((node) => ({
    width: getComputedStyle(node, '::-webkit-scrollbar').width,
    thumb: getComputedStyle(node, '::-webkit-scrollbar-thumb').cursor,
    track: getComputedStyle(node, '::-webkit-scrollbar-track').cursor,
    buttons: getComputedStyle(node, '::-webkit-scrollbar-button').display,
    corner: getComputedStyle(node, '::-webkit-scrollbar-corner').backgroundColor,
  }));
  expect(scrollChrome).toEqual({
    width: '6px',
    thumb: 'default',
    track: 'default',
    buttons: 'none',
    corner: 'rgba(0, 0, 0, 0)',
  });
  const box = (await field.boundingBox())!;
  const x = box.x + box.width - 3;
  const y = box.y + box.height - 3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 5 });
  await page.mouse.up();
  expect((await field.boundingBox())!.height).toBeGreaterThan(box.height);
  await field.focus();
  await field.press('Tab');
  await expect(clear).toBeFocused();
  await expect(clear).toHaveCSS('outline-color', await roleColor(clear, 'color-focus-ring'));
  await screenshot(page, info, 'voice-test-scroll');
  await clear.press('Enter');
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await field.blur();
  expect.soft(await placeholder()).toEqual({ color, opacity: '0.85' });
  await screenshot(page, info, 'voice-test-field');
}

for (const theme of ['light', 'dark'] as const)
  for (const size of [
    { width: 1280, height: 560 },
    { width: 1920, height: 900 },
  ]) {
    test(`native voice test field ${theme} ${size.width}`, async ({ page, extensionId }, info) => {
      await page.setViewportSize(size);
      await page.addInitScript(() => {
        Object.defineProperty(window, 'SpeechRecognition', {
          configurable: true,
          value: class {
            static async available() {
              return 'unavailable';
            }
          },
        });
      });
      await configure(page, extensionId, 'ru', theme);
      await route(page, extensionId, 'voice-input');
      await voiceTestField(page, 'ru', info);
    });
  }

for (const locale of ['ru', 'en'] as const)
  for (const theme of ['light', 'dark'] as const)
    for (const size of [
      { width: 1280, height: 560 },
      { width: 1920, height: 900 },
    ]) {
      test(`native settings design ${locale} ${theme} ${size.width}x${size.height}`, async ({
        page,
        extensionId,
        hostOrigin,
      }, info) => {
        test.setTimeout(120_000);
        await page.setViewportSize(size);
        await configure(page, extensionId, locale, theme);
        await interfaceRowRhythm(page, info);
        await neutralThemeChoice(page, locale, info);
        await verifyThemeActivation(page, locale, theme);
        await expect(ui(page, 'settings.page.root')).toHaveCSS('font-size', '13px');
        await expect(ui(page, 'settings.page.root')).toHaveCSS('line-height', '18px');
        await expect(ui(page, 'settings.page.root')).toHaveCSS('font-weight', '400');
        await interfaceChoice(page, locale);
        const nav = ui(page, 'settings.sidebar.nav-list');
        await expect(nav.getByRole('button')).toHaveCount(SETTINGS_SECTION_IDS.length);
        for (const [index, section] of SETTINGS_SECTION_IDS.entries()) {
          const button = nav.getByRole('button').nth(index);
          await button.scrollIntoViewIfNeeded();
          await button.click();
          await expect(button).toHaveAttribute('aria-current', 'page');
          await expect(page).toHaveURL((url) => url.searchParams.get('section') === section);
          await contentReady(page);
          await settingsRailMarker(page);
          const collection = ui(page, 'settings.page.content-scroll')
            .locator('section')
            .filter({
              has: page.locator('[data-settings-collection-root]'),
            })
            .last();
          if (await collection.count())
            expect((await collection.boundingBox())!.width).toBeLessThanOrEqual(960.5);
          if (section === 'quick-actions') await settingsReorderPreview(page, locale, info);
          await assertFit(page);
          await screenshot(page, info, `route-${section}`);
        }
        await paletteFlow(page, locale, info);
        await providerAndModelFlow(page, locale, hostOrigin, info);
        await authoredPreviewBoundary(page, extensionId, info);
      });
    }

test('native settings subpages retain content scroll and browser navigation', async ({
  page,
  extensionId,
}, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  await configure(page, extensionId, 'ru', 'light');
  for (const section of SETTINGS_SECTION_IDS) {
    const views = SETTINGS_SECTION_VIEWS[section];
    if (!views.length) continue;
    await route(page, extensionId, section, views[0]);
    const railMarker = ui(page, 'settings.sidebar.active-marker');
    await expect(railMarker).toBeVisible();
    expect(await railMarker.evaluate((node) => node.closest('button'))).toBeNull();
    const tabs = ui(page, 'settings.subpage-tabs').first();
    if (section === 'native-app' && (await tabs.count()) === 0) {
      const enable = page.getByRole('button', {
        name: translate('settings.nativeApp.permissionEnable', 'ru'),
        exact: true,
      });
      for (const view of views) {
        await route(page, extensionId, section, view);
        await expect(enable).toBeEnabled();
        await screenshot(page, info, `subpage-${section}-${view}-permission-gate`);
      }
      continue;
    }
    // The legacy saving/settings URL opens Files. It has no separate tab.
    const tabViews =
      section === 'saving'
        ? ['files', 'templates', 'drafts', 'storage', 'connection', 'queue']
        : views;
    if (section === 'saving') {
      expect([...tabViews, 'settings'].sort()).toEqual([...views].sort());
      await expect(page).toHaveURL(/view=settings/);
      await expect(tabs.getByRole('tab', { selected: true })).toHaveAccessibleName(
        translate('settings.navigation.views.files', 'ru')
      );
      await assertFit(page);
      await screenshot(page, info, 'subpage-saving-settings');
      // Reselecting the current Files tab keeps the alias until a real navigation.
      await tabs
        .getByRole('tab', {
          name: translate('settings.navigation.views.folderTemplates', 'ru'),
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(/view=templates/);
    }
    await expect(tabs.getByRole('tab')).toHaveCount(tabViews.length);
    for (const [index, view] of tabViews.entries()) {
      const button = tabs.getByRole('tab').nth(index);
      await button.scrollIntoViewIfNeeded();
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(button).toHaveAttribute('aria-selected', 'true');
      await expect(page).toHaveURL((url) => url.searchParams.get('view') === view);
      await contentReady(page);
      await assertFit(page);
      await screenshot(page, info, `subpage-${section}-${view}`);
    }
  }
  await route(page, extensionId, 'interface-browser', 'interface');
  const tabs = ui(page, 'settings.subpage-tabs');
  await tabs.getByRole('tab').nth(1).click();
  await expect(page).toHaveURL(/view=context-menu/);
  await page.goBack();
  await expect(page).toHaveURL(/view=interface/);
  await page.goForward();
  await expect(page).toHaveURL(/view=context-menu/);
});

async function assertViewportBounds(page: Page) {
  const bounds = await page.locator('.sniptale-settings-viewport').evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
    return {
      overflow: getComputedStyle(node).overflowX,
      extra: node.scrollWidth - node.clientWidth,
      offset: node.scrollLeft,
    };
  });
  expect(bounds).toEqual({ overflow: 'hidden', extra: 0, offset: 0 });
  await expect(ui(page, 'settings.sidebar.footer').locator('span')).toBeInViewport({ ratio: 1 });
}

test('native settings responsive layouts retain scroll controls and horizontal bounds', async ({
  page,
  extensionId,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await configure(page, extensionId, 'en', 'dark');
  const geometry = [];
  for (const width of [1441, 1440, 1439, 1281, 1280, 1279, 1100]) {
    await page.setViewportSize({ width, height: 560 });
    await settle(page);
    await assertFit(page);
    await assertViewportBounds(page);
    geometry.push(
      await ui(page, 'settings.page.layout').evaluate((node) => ({
        viewport: innerWidth,
        columns: getComputedStyle(node).gridTemplateColumns,
        width: node.getBoundingClientRect().width,
      }))
    );
    await screenshot(page, info, `responsive-${width}`);
  }
  await writeFile(info.outputPath('responsive-geometry.json'), JSON.stringify(geometry, null, 2));
});

test('native AI unlock utility remains usable at its supported popup size', async ({
  page,
  extensionId,
}, info) => {
  await page.setViewportSize({ width: 440, height: 420 });
  await configure(page, extensionId, 'en', 'light');
  const url = new URL(`chrome-extension://${extensionId}/apps/extension/src/settings/index.html`);
  url.searchParams.set('aiUnlock', '1');
  url.searchParams.set('requestId', `synthetic-layout-proof-${randomUUID()}`);
  await page.goto(url.href);
  await expect(ui(page, 'settings.ai-unlock.root')).toBeVisible();
  const dialog = page.getByRole('dialog');
  const passphrase = dialog.locator('input[type="password"]');
  await expect(passphrase).toBeVisible();
  await expect(passphrase).toBeEnabled();
  await passphrase.fill('synthetic-layout-only');
  await expect(passphrase).toHaveAttribute('type', 'password');
  const cancel = dialog.getByRole('button', {
    name: translate('common.actions.cancel', 'en'),
    exact: true,
  });
  await passphrase.press('Tab');
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByRole('button', {
      name: translate('settings.aiProviders.secretProtectionUnlockAction', 'en'),
      exact: true,
    })
  ).toBeInViewport({ ratio: 1 });
  const bounds = (await dialog.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(440);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(420);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1);
  await screenshot(page, info, 'ai-unlock-440x420');
});

async function transferChoices(page: Page, extensionId: string, info: TestInfo) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  await route(page, extensionId, 'settings-transfer');
  const choices = page.getByRole('group', {
    name: t('settings.settingsTransfer.exportKindLabel'),
    exact: true,
  });
  const complete = choices.getByRole('button', {
    name: t('settings.settingsTransfer.completeBackup'),
    exact: true,
  });
  const selective = choices.getByRole('button', {
    name: t('settings.settingsTransfer.selectivePackage'),
    exact: true,
  });
  await expect(complete).toHaveAttribute('aria-pressed', 'true');
  await selective.click();
  const tree = page.getByRole('tree', {
    name: t('settings.settingsTransfer.treeLabel'),
    exact: true,
  });
  await expect(tree).toBeVisible();
  await screenshot(page, info, 'transfer-selective-choice');
  await expect(selective).toHaveAttribute('aria-pressed', 'true');
  await complete.click();
  await expect(complete).toHaveAttribute('aria-pressed', 'true');
  await expect(tree).toHaveCount(0);
}

for (const [width, height, theme] of [
  [1280, 560, 'light'],
  [1920, 900, 'dark'],
] as const) {
  test(`settings transfer search preserves tree selection ${width}`, async ({
    page,
    extensionId,
  }, info) => {
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    await page.setViewportSize({ width, height });
    await configure(page, extensionId, 'en', theme);
    await route(page, extensionId, 'settings-transfer');
    await page
      .getByRole('group', { name: t('settings.settingsTransfer.exportKindLabel'), exact: true })
      .getByRole('button', { name: t('settings.settingsTransfer.selectivePackage'), exact: true })
      .click();
    const tree = page.getByRole('tree', {
      name: t('settings.settingsTransfer.treeLabel'),
      exact: true,
    });
    const selected = tree.locator('li:not([aria-expanded]) input:enabled').first();
    await expect(selected).toBeChecked();
    await selected.uncheck();
    const searchLabel = t('settings.settingsTransfer.searchLabel');
    const search = page.getByLabel(searchLabel, { exact: true });
    await search.scrollIntoViewIfNeeded();
    const widthBefore = (await search.boundingBox())!.width;
    await search.fill('no matching settings for this query');
    await expect(
      page.getByText(t('settings.settingsTransfer.noSearchResults'), { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: t('settings.settingsTransfer.selectFound'), exact: true })
    ).toBeDisabled();
    expect((await search.boundingBox())!.width).toBe(widthBefore);
    const clear = page.getByRole('button', {
      name: t('shared.ui.clearField').replace('{field}', searchLabel),
      exact: true,
    });
    await expect(clear).toBeVisible();
    await screenshot(page, info, 'transfer-search-empty');
    await clear.click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(selected).not.toBeChecked();
  });
}

async function openDrawingPicker(page: Page, base: string) {
  await page.goto(base + '/editor/index.html');
  await expect(ui(page, 'editor.start')).toBeVisible();
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'controls.png',
      mimeType: 'image/png',
      buffer: Buffer.from(bytes, 'base64'),
    });
  await ui(page, 'editor.floating.tool-rail.pencil').click();
  await ui(page, 'editor.floating.tool-properties')
    .locator('[data-ui="shared.ui.color-selector.picker-trigger"]')
    .first()
    .click();
  const picker = ui(page, 'shared.ui.color-selector.picker');
  await expect(picker).toBeVisible();
  return picker;
}

function paletteControls(page: Page) {
  const part = (id: string) => ui(page, 'settings.palette.' + id);
  const family = (id: string) =>
    page.locator(`[data-ui="settings.palette.family"][data-family="${id}"]`);
  const open = (mode: Theme) =>
    page.locator(`[data-ui="settings.palette.open"][data-mode="${mode}"]`);
  const accent = page.locator('[data-ui="settings.palette.field"][data-field="accent"]');
  const value = accent.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
  const picker = ui(page, 'shared.ui.color-selector.picker');
  const swatch = accent.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
  const apply = part('apply');
  return { part, family, open, accent, value, picker, swatch, apply };
}

test('saves versioned interface palettes after a private preview and a two-window conflict', async ({}, info) => {
  const instance = await launchExtensionBrowser({ viewport: { width: 1280, height: 560 } });
  try {
    const { context, extensionId } = instance;
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    const page = await context.newPage();
    await configure(page, extensionId, 'ru', 'dark');
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
    const palette = 'sniptale-interface-palettes';
    const recent = 'sniptale_editor_recent_colors';
    const read = () =>
      page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], palette);
    const preferences = () =>
      page.evaluate(
        (keys) => chrome.storage.local.get(keys),
        [recent, 'sniptale_picker_catalog', 'sniptale_picker_compact']
      );
    expect(await read()).toBeUndefined();
    await page.evaluate((key) => chrome.storage.local.set({ [key]: ['#564321'] }), recent);
    const drawing = await context.newPage();
    await drawing.setViewportSize({ width: 1920, height: 900 });
    const ordinary = await openDrawingPicker(drawing, base);
    const recentColor = ordinary.getByRole('button', { name: /564321/i });
    await expect(recentColor).toBeVisible();
    const initial = await preferences();
    const other = await context.newPage();
    await openSettings(other, extensionId);
    const a = paletteControls(page);
    const b = paletteControls(other);
    // Keep clipboard data in the isolated browser page.
    const paste = (input: ReturnType<Page['locator']>, raw: string) =>
      input.evaluate((node, value) => {
        const data = new DataTransfer();
        data.setData('text/plain', value);
        return node.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
        );
      }, raw);
    const accent = (target: Page) =>
      target
        .locator('html')
        .evaluate((node) =>
          getComputedStyle(node).getPropertyValue('--sniptale-color-accent').trim().toUpperCase()
        );
    const verifyPrivate = async () => {
      expect(await preferences()).toEqual(initial);
      await expect(recentColor).toBeVisible();
    };
    const mode = (id: 'system' | Theme) =>
      page
        .getByRole('group', {
          name: t('settings.appearance.themeModeLabel'),
          exact: true,
        })
        .getByRole('button', { name: t(`settings.appearance.${id}Option`), exact: true });
    await page.bringToFront();
    const tabs = ui(page, 'settings.subpage-tabs').getByRole('tab');
    await tabs.nth(1).click();
    await expect(page).toHaveURL(/view=context-menu/);
    await tabs.first().click();
    await expect(a.open('dark')).toBeEnabled();
    const openingUrl = page.url();
    // A settings write during startup must not turn the first click into a busy error.
    const barrier = 'sniptale:persistence:privacy-erasure';
    const startup = other.evaluate(
      (key) =>
        navigator.locks.request(key, async () => {
          document.documentElement.dataset['startupLock'] = 'held';
          await new Promise<void>((resolve) =>
            window.addEventListener('release-startup', () => resolve(), { once: true })
          );
        }),
      barrier
    );
    await expect(other.locator('html')).toHaveAttribute('data-startup-lock', 'held');
    try {
      await a.open('dark').click();
      await expect(a.part('editor')).toHaveAttribute('aria-busy', 'true');
      await expect
        .poll(() =>
          page.evaluate(async (key) => {
            const { pending } = await navigator.locks.query();
            return pending?.some((lock) => lock.name === key && lock.mode === 'shared');
          }, barrier)
        )
        .toBe(true);
      expect(await read()).toBeUndefined();
    } finally {
      await other.evaluate(() => window.dispatchEvent(new Event('release-startup')));
      await startup;
    }
    await expect(a.family('sniptale')).toHaveAttribute('aria-checked', 'true');
    await expect(a.swatch).toHaveAccessibleDescription('#B4B2FF');
    const prepared: unknown = await read();
    await a.family('sniptale').focus();
    await page.keyboard.press('ArrowRight');
    await expect(a.family('neutral')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(a.family('nature')).toHaveAttribute('aria-checked', 'true');
    await expect(ui(page, 'settings.sidebar.nav-list').locator('button').last()).toBeDisabled();
    await page.goBack();
    await expect(page).toHaveURL(openingUrl);
    await expect(a.family('nature')).toHaveAttribute('aria-checked', 'true');
    await screenshot(page, info, 'palette-local-dark');
    const disclosure = a.part('additional');
    const additional = disclosure.locator('summary');
    const inspectDisclosure = async () => {
      await settle(page);
      return disclosure.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const fields = [...node.querySelectorAll('[data-ui="settings.palette.field"]')];
        return {
          background: getComputedStyle(node).backgroundColor,
          header: getComputedStyle(node.querySelector('summary')!).backgroundColor,
          body: getComputedStyle(node.querySelector('div')!).backgroundColor,
          closed: !node.hasAttribute('open'),
          fields: fields.length,
          inside: fields.every((field) => {
            const box = field.getBoundingClientRect();
            return box.height > 0 && box.top >= rect.top && box.bottom <= rect.bottom;
          }),
        };
      });
    };
    const collapsed = await inspectDisclosure();
    await additional.hover();
    await screenshot(page, info, 'palette-hover-dark');
    const hovered = await inspectDisclosure();
    await page.mouse.move(10, 10);
    const border = page.locator('[data-ui="settings.palette.field"][data-field="border"]');
    await expect(border).toBeHidden();
    await additional.focus();
    await page.keyboard.press('Enter');
    await expect(border).toBeVisible();
    await screenshot(page, info, 'palette-additional-dark');
    const expanded = await inspectDisclosure();
    await disclosure.screenshot({ path: info.outputPath('additional-expanded.png') });
    await writeFile(
      info.outputPath('disclosure.json'),
      JSON.stringify({ collapsed, hovered, expanded }, null, 2)
    );
    await page.keyboard.press('Enter');
    await expect(border).toBeHidden();
    await expect(a.family('nature')).toHaveAttribute('aria-checked', 'true');
    await a.value.click();
    const field = a.accent.locator('input');
    const invalid = ['#11223380', '#1234', 'transparent', '#Z4ZZ27'];
    for (const raw of invalid) {
      expect(await paste(field, raw)).toBe(false);
      await expect(field).toHaveValue(raw);
      await field.fill('');
      await field.pressSequentially(raw);
      await field.press('Enter');
      await expect(field).toHaveValue(raw);
      await expect(a.apply).toBeDisabled();
    }
    expect(await paste(field, '#8deec2')).toBe(false);
    await expect
      .poll(() =>
        a
          .part('preview')
          .evaluate((node) =>
            getComputedStyle(node)
              .getPropertyValue('--sniptale-palette-dark-accent')
              .trim()
              .toUpperCase()
          )
      )
      .toBe('#8DEEC2');
    await a.swatch.click();
    const pickerInput = a.picker.locator('input[type="text"]').first();
    const confirmPicker = a.picker.getByRole('button', {
      name: t('shared.ui.colorSelectorApply'),
      exact: true,
    });
    for (const raw of invalid) {
      expect(await paste(pickerInput, raw)).toBe(false);
      await expect(confirmPicker).toBeDisabled();
      await pickerInput.fill('');
      await pickerInput.pressSequentially(raw);
      await expect(confirmPicker).toBeDisabled();
    }
    expect(await paste(pickerInput, '#112233')).toBe(false);
    await expect(confirmPicker).toBeEnabled();
    await pickerInput.press('Escape');
    await expect(a.picker).toHaveCount(0);
    await expect(a.swatch).toBeFocused();
    await expect
      .poll(() =>
        a
          .part('preview')
          .evaluate((node) =>
            getComputedStyle(node)
              .getPropertyValue('--sniptale-palette-dark-accent')
              .trim()
              .toUpperCase()
          )
      )
      .toBe('#8DEEC2');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(a.swatch).toBeFocused();
    await a.part('cancel').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await expect(a.open('dark')).toBeFocused();
    expect(await read()).toEqual(prepared);
    await tabs.nth(1).click();
    await expect(page).toHaveURL(/view=context-menu/);
    await page.goBack();
    await expect(page).toHaveURL(openingUrl);
    await verifyPrivate();

    await other.bringToFront();
    await b.open('dark').click();
    await b.family('warm').click();
    await page.bringToFront();
    await a.open('dark').click();
    await a.family('nature').click();
    await a.swatch.click();
    await a.picker
      .getByRole('button', { name: t('shared.ui.colorSelectorCompactMode'), exact: true })
      .click();
    await expect(pickerInput).toHaveCount(0);
    await verifyPrivate();
    await a.picker
      .getByRole('button', { name: t('shared.ui.colorSelectorFullMode'), exact: true })
      .click();
    await pickerInput.fill('#8DEEC2');
    await confirmPicker.click();
    await expect(a.picker).toHaveCount(0);
    expect(await read()).toEqual(prepared);
    expect(await accent(other)).toBe('#B4B2FF');
    await verifyPrivate();
    const refusedWrite = other.evaluate(() =>
      navigator.locks.request(
        'sniptale:persistence:privacy-erasure:interface-palette-import',
        async () => {
          document.documentElement.dataset['paletteLock'] = 'held';
          await new Promise<void>((resolve) =>
            window.addEventListener('release-palette-lock', () => resolve(), { once: true })
          );
        }
      )
    );
    try {
      await expect(other.locator('html')).toHaveAttribute('data-palette-lock', 'held');
      await a.apply.click();
      await expect(a.part('editor').getByRole('alert')).toHaveText(
        t('settings.appearance.palette.busy')
      );
      expect(await read()).toEqual(prepared);
      await verifyPrivate();
    } finally {
      await other.evaluate(() => window.dispatchEvent(new Event('release-palette-lock')));
      await refusedWrite;
    }
    await a.apply.click();
    await expect(a.part('editor')).toHaveCount(0);
    await expect.poll(() => accent(other)).toBe('#8DEEC2');
    const committed: unknown = await read();
    expect(committed).toMatchObject({
      revision: 1,
      palettes: { dark: { selected: 'nature', overrides: { nature: { accent: '#8DEEC2' } } } },
    });
    await verifyPrivate();
    await other.bringToFront();
    await b.apply.click();
    await expect(b.part('conflict')).toBeVisible();
    await screenshot(other, info, 'palette-conflict');
    expect(await read()).toEqual(committed);
    await b.part('review').click();
    await expect(b.family('warm')).toHaveAttribute('aria-checked', 'true');
    await b.part('cancel').click();
    await other.getByRole('alertdialog').getByRole('button').last().click();
    await verifyPrivate();
    await page.bringToFront();
    await page.reload();
    await expect(a.open('dark')).toHaveAttribute('data-family', 'nature');
    await expect.poll(() => accent(page)).toBe('#8DEEC2');
    await page.emulateMedia({ colorScheme: 'dark' });
    await mode('system').click();
    await a.open('light').click();
    await a.family('warm').click();
    await a.value.click();
    await field.fill('#8F3');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(field).toHaveValue('#8F3');
    await field.fill('8F381A');
    await field.press('Enter');
    await page.setViewportSize({ width: 1920, height: 900 });
    await screenshot(page, info, 'palette-local-light');
    await a.apply.click();
    await expect.poll(() => accent(page)).toBe('#8F381A');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => accent(page)).toBe('#8DEEC2');
    await mode('dark').click();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(a.open('dark')).toHaveAttribute('data-family', 'nature');
    await verifyPrivate();

    const popup = await context.newPage();
    await popup.setViewportSize({ width: 392, height: 560 });
    await popup.goto(base + '/popup/index.html');
    const toggle = popup.locator('button[data-theme-preference]');
    await expect(toggle).toHaveAttribute('data-theme-preference', 'dark');
    await expect.poll(() => accent(popup)).toBe('#8DEEC2');
    await screenshot(popup, info, 'palette-popup');
    const welcome = await context.newPage();
    await welcome.goto(base + '/settings/index.html?welcome=1');
    await expect(ui(welcome, 'welcome.theme')).toBeVisible();
    await expect.poll(() => accent(welcome)).toBe('#8DEEC2');
    await screenshot(welcome, info, 'palette-welcome');
    await welcome.locator('[data-theme-preview="light"]').click();
    await expect(toggle).toHaveAttribute('data-theme-preference', 'light');
    await expect.poll(() => accent(popup)).toBe('#8F381A');
    await expect.poll(() => accent(page)).toBe('#8F381A');
    await page.bringToFront();
    await a.open('light').click();
    await a.part('reset-all').click();
    await a.part('confirm-reset').click();
    await expect(a.part('editor')).toHaveCount(0);
    await expect.poll(() => accent(popup)).toBe('#4D49C5');
    await expect(a.open('light')).toHaveAttribute('data-family', 'sniptale');
    await verifyPrivate();

    await drawing.bringToFront();
    await ordinary.locator('input[type="text"]').first().fill('#284863');
    await ordinary
      .getByRole('button', { name: t('shared.ui.colorSelectorApply'), exact: true })
      .click();
    await expect.poll(async () => (await preferences())[recent]).toContain('#284863');

    await page.bringToFront();
    await configure(page, extensionId, 'en', 'dark');
    await a.open('dark').click();
    await a.family('neutral').click();
    await a.apply.click();
    await expect(a.part('editor')).toHaveCount(0);
    await page.reload();
    await expect(a.open('dark')).toHaveAttribute('data-family', 'neutral');
    const language = page.locator('#settings-interface-language');
    await language.click();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    const original = await list.evaluate((node) => getComputedStyle(node).backgroundColor);
    await other.evaluate(() => chrome.storage.local.set({ 'sniptale-theme-preference': 'light' }));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(list).toBeVisible();
    await expect(list).not.toHaveCSS('background-color', original);
    await page.keyboard.press('Escape');
    await expect(language).toBeFocused();
    await a.open('light').click();
    await a.family('nature').click();
    await screenshot(page, info, 'palette-local-en');
    expect(collapsed.background).toBe('rgba(0, 0, 0, 0)');
    expect(hovered.background).not.toBe(collapsed.background);
    expect(expanded).toMatchObject({
      background: hovered.background,
      closed: false,
      fields: 6,
      inside: true,
    });
    await a.part('cancel').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
  } catch (error) {
    for (const [index, window] of instance.context.pages().entries()) {
      if (window.url().startsWith('chrome-extension://' + instance.extensionId + '/')) {
        await window
          .screenshot({ path: info.outputPath('failure-' + index + '.png') })
          .catch(() => undefined);
      }
    }
    throw error;
  } finally {
    await closeExtensionBrowser(instance, { removeUserDataDir: true });
  }
});

test('roundtrips interface palettes and rejects stale import after erasure', async ({}, info) => {
  // Erasure needs a fresh profile even when other settings tests share a worker.
  const instance = await launchExtensionBrowser({ viewport: { width: 1280, height: 560 } });
  try {
    const { context, extensionId } = instance;
    const page = await context.newPage();
    await configure(page, extensionId, 'ru', 'light');
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
    const button = (target: Page, name: string) =>
      target.getByRole('button', { name, exact: true });
    const paletteKey = 'sniptale-interface-palettes';
    const markerKey = 'sniptale-interface-palettes-import-session';
    const readPalette = () =>
      page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], paletteKey);
    const readMarker = () =>
      page.evaluate(async (key) => (await chrome.storage.session.get(key))[key], markerKey);
    const original = {
      schemaVersion: 1,
      light: { selected: 'warm', overrides: { warm: { accent: '#8F381A' } } },
      dark: { selected: 'nature', overrides: { nature: { accent: '#8DEEC2' } } },
    };
    const palettes = {
      schemaVersion: 2,
      light: { selected: 'warm', overrides: { warm: { accent: '#8F381A', legacy: true } } },
      dark: { selected: 'nature', overrides: { nature: { accent: '#8DEEC2', legacy: true } } },
    };
    const domains = { 'interface.preferences': { schemaVersion: 1, data: { palettes } } };
    const file = {
      name: 'colors.sniptale-settings.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          format: 'sniptale-settings',
          formatVersion: 1,
          exportKind: 'selective',
          exportedAt: '2026-08-16T12:00:00.000Z',
          source: { appVersion: '1.0.0' },
          domains: { 'interface.preferences': { schemaVersion: 1, data: { palettes: original } } },
        })
      ),
    };
    const field = t('settings.settingsTransfer.fields.palettes');
    const apply = button(page, t('settings.settingsTransfer.apply'));
    const inspect = async () => {
      await page.locator('input[type="file"]').setInputFiles(file);
      await expect(apply).toBeEnabled();
      await expect(page.getByRole('tree').getByText(field, { exact: true })).toBeVisible();
    };
    const erase = async (keep: boolean) => {
      const other = await context.newPage();
      await route(other, extensionId, 'access-data', 'privacy');
      await button(
        other,
        t(keep ? 'settings.privacy.startDelete' : 'settings.privacy.startFactoryReset')
      ).click();
      await button(
        other,
        t(keep ? 'settings.privacy.confirmDelete' : 'settings.privacy.confirmFactoryReset')
      ).click();
      const message = other.getByText(t('settings.privacy.success'), { exact: true });
      const resetMessage = other.getByText(translate('settings.privacy.success', 'en'), {
        exact: true,
      });
      await expect(keep ? message : message.or(resetMessage)).toBeVisible();
      await other.close();
    };
    await route(page, extensionId, 'settings-transfer');
    await button(page, t('settings.settingsTransfer.selectivePackage')).click();
    await expect(page.getByRole('tree').getByText(field, { exact: true })).toBeVisible();
    await page
      .getByRole('tab', { name: t('settings.settingsTransfer.importTab'), exact: true })
      .click();
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    expect(await readPalette()).toBeUndefined();
    await inspect();
    const marker = await readMarker();
    expect(marker).toEqual(expect.any(String));
    expect(await readPalette()).toBeUndefined();
    await screenshot(page, info, 'palette-review');
    await erase(true);
    expect(await readMarker()).toBeUndefined();
    await apply.click();
    const stale = page.getByText(t('settings.settingsTransfer.staleError'), { exact: true });
    await expect(stale).toBeVisible();
    expect(await readPalette()).toBeUndefined();
    await expect(stale).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, 'palette-stale');
    await apply.click();
    await expect(stale).toBeVisible();
    expect(await readPalette()).toBeUndefined();
    await inspect();
    await expect(stale).toHaveCount(0);
    const nextMarker = await readMarker();
    expect(nextMarker).toEqual(expect.any(String));
    expect(nextMarker).not.toBe(marker);
    await restartExtensionServiceWorker(context, page);
    expect(await readMarker()).toBe(nextMarker);
    await apply.click();
    await expect(
      page.getByText(t('settings.settingsTransfer.reportTitle'), { exact: true })
    ).toBeVisible();
    await screenshot(page, info, 'palette-committed');
    const saved = await readPalette();
    expect(saved).toEqual({ generation: expect.any(String), revision: 0, palettes });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const style = getComputedStyle(document.documentElement);
          return ['light', 'dark'].map((mode) =>
            style
              .getPropertyValue('--sniptale-palette-' + mode + '-panel')
              .trim()
              .toUpperCase()
          );
        })
      )
      .toEqual(['#FFFCF8', '#1C2526']);
    expect(await readPalette()).toEqual(saved);
    await page.setViewportSize({ width: 1920, height: 900 });
    await route(page, extensionId, 'settings-transfer', 'export');
    const download = async () => {
      const pending = page.waitForEvent('download');
      await button(page, t('settings.settingsTransfer.download')).click();
      const download = await pending;
      expect(await download.failure()).toBeNull();
      const content = await readFile(await download.path(), 'utf8');
      expect(content).not.toContain(saved.generation);
      expect(content).not.toContain(marker);
      expect(content).not.toContain(nextMarker);
      return JSON.parse(content);
    };
    const backup = await download();
    expect(backup).toMatchObject({ exportKind: 'backup', formatVersion: 1, domains });
    expect(backup.domains['interface.preferences'].data.palettes).toEqual(palettes);
    await button(page, t('settings.settingsTransfer.selectivePackage')).click();
    await button(page, t('settings.settingsTransfer.clearAll')).click();
    await page.getByLabel(t('settings.settingsTransfer.searchLabel'), { exact: true }).fill(field);
    await button(page, t('settings.settingsTransfer.selectFound')).click();
    await screenshot(page, info, 'palette-export');
    expect((await download()).domains).toEqual(domains);
    await erase(true);
    expect(await readPalette()).toEqual(saved);
    expect(await readMarker()).toBeUndefined();
    await erase(false);
    expect(await readPalette()).toBeUndefined();
  } finally {
    await closeExtensionBrowser(instance, { removeUserDataDir: true });
  }
});

async function clearPresetName(page: Page, fieldLabel: string, value: string) {
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('textbox', { name: fieldLabel, exact: true });
  await input.scrollIntoViewIfNeeded();
  await input.fill(value);
  const clear = dialog.getByRole('button', {
    name: translate('shared.ui.clearField', 'en').replace('{field}', fieldLabel),
    exact: true,
  });
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(clear).toHaveCount(0);
  return input;
}

async function cancelPreset(page: Page, info: TestInfo, name: string) {
  const dialog = page.getByRole('dialog');
  const surfaces = ui(page, 'shared.highlighter-manual-inspector-surface');
  for (const surface of await surfaces.all()) {
    const badge = surface.locator('[data-ui="shared.step-badge-preset-editor.inspector"]');
    await expect(surface).toHaveCSS('border-radius', (await badge.count()) ? '0px' : '4px');
  }
  for (const label of await dialog.locator('.sniptale-parameter-name:visible').all()) {
    await expect(label).toHaveCSS('font-family', /Sniptale Interface/);
    await expect(label).toHaveCSS('font-size', '13px');
    await expect(label).toHaveCSS('line-height', '18px');
    await expect(label).toHaveCSS('font-weight', '400');
  }
  const cancel = dialog.getByRole('button', {
    name: translate('common.actions.cancel', 'en'),
    exact: true,
  });
  await cancel.scrollIntoViewIfNeeded();
  await expect(cancel).toBeInViewport({ ratio: 0.99 });
  const bounds = (await dialog.boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(-1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  await screenshot(page, info, name);
  await cancel.click();
  const confirm = page.getByRole('alertdialog');
  await expect
    .poll(async () => (await confirm.isVisible()) || !(await dialog.isVisible()))
    .toBe(true);
  if (await confirm.isVisible()) {
    await confirm
      .getByRole('button', {
        name: translate('settings.editorDialog.discardAction', 'en'),
        exact: true,
      })
      .click();
    await expect(confirm).toHaveCount(0);
  }
  await expect(dialog).toHaveCount(0);
}

async function alignmentProperty(page: Page, info: TestInfo) {
  await page
    .getByRole('dialog')
    .getByRole('tab', { name: translate('content.callout.manualText', 'en'), exact: true })
    .click();
  const group = ui(page, 'shared.callout-alignment');
  const selected = group.locator('.sniptale-glass-bold-button--active');
  await expect(selected).toHaveCount(1);
  const previousLabel = await selected.getAttribute('aria-label');
  const target = group.getByRole('button', {
    name: translate('content.callout.alignRight', 'en'),
    exact: true,
  });
  const expected = await group.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-text-primary)';
    probe.style.backgroundColor = 'var(--sniptale-color-surface-hover)';
    element.append(probe);
    const style = getComputedStyle(probe);
    const result = { color: style.color, background: style.backgroundColor };
    probe.remove();
    return result;
  });
  await page.mouse.move(10, 10);
  await expect.soft(selected).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect.soft(selected).toHaveCSS('color', expected.color);
  await expect.soft(selected).toHaveCSS('background-color', expected.background);
  await expect.soft(target).toHaveAttribute('data-command-press', '');
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await expect.soft(target).toHaveAttribute('data-pressing', 'true');
    await expect(selected).toHaveAttribute('aria-label', previousLabel!);
  } finally {
    await page.mouse.up();
  }
  await expect(target).toHaveClass(/sniptale-glass-bold-button--active/);
  await expect(target).not.toHaveAttribute('data-pressing', 'true');
  await page.mouse.move(10, 10);
  await screenshot(page, info, 'callout-alignment-property');
}

test('native settings preset drafts clear names and cancel without changing their catalogs', async ({
  page,
  extensionId,
}, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  await configure(page, extensionId, 'en', 'light');
  await transferChoices(page, extensionId, info);
  for (const preset of [
    { view: 'borders', add: 'highlighter.section.addButton', name: 'highlighter.editor.nameLabel' },
    {
      view: 'callouts',
      add: 'highlighter.calloutPresets.add',
      name: 'highlighter.calloutPresets.editor.name',
    },
    {
      view: 'numbering',
      add: 'highlighter.stepBadgePresets.add',
      name: 'highlighter.stepBadgePresets.editor.name',
    },
  ] as const) {
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    await route(page, extensionId, 'annotations', preset.view);
    const rows = page.locator('[data-settings-collection-item]');
    await expect.poll(() => rows.count()).toBeGreaterThan(0);
    const catalog = () =>
      rows.evaluateAll((nodes) =>
        nodes.map((node) => ({
          id: node.getAttribute('data-settings-collection-item'),
          title: node.querySelector('.truncate')?.textContent?.trim(),
        }))
      );
    const before = await catalog();
    await page.getByRole('button', { name: t(preset.add), exact: true }).click();
    const createName = await clearPresetName(
      page,
      t(preset.name),
      'A deliberately long editable template name for this draft'
    );
    await createName.fill(`Cancelled create draft ${preset.view}`);
    if (preset.view === 'callouts') await alignmentProperty(page, info);
    await screenshot(page, info, `preset-${preset.view}-create-name`);
    await cancelPreset(page, info, `preset-${preset.view}-create-footer`);
    expect(await catalog()).toEqual(before);
    const edit = rows
      .first()
      .getByRole('button', { name: t('settings.collection.actions.edit'), exact: true });
    await edit.click();
    const dialog = page.getByRole('dialog');
    const name = dialog.getByRole('textbox', { name: t(preset.name), exact: true });
    await expect(name).not.toHaveValue('');
    const storedName = await name.inputValue();
    const editedName = await clearPresetName(page, t(preset.name), `${storedName} draft`);
    await expect(
      dialog.getByRole('button', { name: t('common.actions.save'), exact: true })
    ).toBeDisabled();
    await editedName.fill(`Cancelled edit draft ${preset.view}`);
    if (preset.view === 'callouts') {
      await dialog
        .getByRole('tab', { name: t('content.callout.manualElements'), exact: true })
        .click();
      const title = ui(page, 'shared.callout-inspector.title-disclosure');
      const toggle = title.getByRole('switch', {
        name: t('content.callout.manualTitle'),
        exact: true,
      });
      if (!(await toggle.isChecked())) await toggle.click();
      const configureTitle = title.getByRole('button', {
        name: `${t('content.callout.switchToManual')}: ${t('content.callout.manualTitle')}`,
        exact: true,
      });
      if ((await configureTitle.getAttribute('aria-expanded')) === 'false')
        await configureTitle.click();
      const titleLabel = t('content.callout.titleTextLabel');
      await clearPresetName(page, titleLabel, 'Cancelled callout title draft');
    }
    await cancelPreset(page, info, `preset-${preset.view}-edit-footer`);
    expect(await catalog()).toEqual(before);
    await edit.click();
    await expect(dialog.getByRole('textbox', { name: t(preset.name), exact: true })).toHaveValue(
      storedName
    );
    await cancelPreset(page, info, `preset-${preset.view}-retained-name`);
    await page.reload();
    await contentReady(page);
    expect(await catalog()).toEqual(before);
  }
});

for (const [viewport, theme] of [
  [{ width: 1280, height: 560 }, 'light'],
  [{ width: 1920, height: 900 }, 'dark'],
] as const) {
  test(`native highlighter frame radius uses precision controls ${viewport.width}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize(viewport);
    await configure(page, extensionId, 'en', theme);
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    await route(page, extensionId, 'annotations', 'borders');
    const edit = page
      .locator('[data-settings-collection-item]')
      .first()
      .getByRole('button', {
        name: t('settings.collection.actions.edit'),
        exact: true,
      });
    const dialog = page.getByRole('dialog');
    const appearance = dialog.getByRole('tab', {
      name: t('highlighter.editor.appearanceSection'),
      exact: true,
    });
    await edit.click();
    await appearance.click();
    const label = t('highlighter.editor.radiusLabel');
    const radius = dialog.getByRole('textbox', { name: label, exact: true });
    const row = dialog
      .locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
      .filter({
        has: page.getByRole('textbox', { name: label, exact: true }),
      });
    const original = await radius.inputValue();
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('slider')).toHaveCount(0);
    await expect(radius.locator('xpath=ancestor::*[@data-has-scrub="true"]')).toHaveCount(0);
    await radius.fill('24');
    await radius.press('Enter');
    await radius.focus();
    await radius.press('ArrowUp');
    await expect(radius).toHaveValue('25');
    await radius.hover();
    await row.getByRole('button', { name: `${label} decrease` }).click();
    await expect(radius).toHaveValue('24');
    await screenshot(page, info, 'preset-frame-radius');
    const shadowRow = ui(page, 'highlighter.editor.shadow-spoiler');
    await shadowRow.locator('summary').click();
    await shadowRow.hover();
    await expect(shadowRow.getByRole('slider')).toBeVisible();
    await cancelPreset(page, info, 'preset-frame-radius-cancel');
    await edit.click();
    await appearance.click();
    await expect(radius).toHaveValue(original);
    await cancelPreset(page, info, 'preset-frame-radius-reopened');
  });

  test(`native highlighter CSS drafts keep validation and Clear ${viewport.width}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize(viewport);
    await configure(page, extensionId, 'en', theme);
    const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    for (const variant of [
      {
        view: 'numbering',
        tab: 'content.stepBadge.cssSection',
        label: 'content.stepBadge.cssLabel',
        valid: '[badge]\nborder-radius: 6px;',
        error: `${t('content.stepBadge.cssBlockedProperties')} unsupported-property`,
      },
      {
        view: 'callouts',
        tab: 'content.callout.manualCss',
        label: 'content.callout.cssLabel',
        valid: '[title]\ntext-transform: uppercase;',
        error: t('content.callout.cssSyntaxError'),
      },
    ] as const) {
      await route(page, extensionId, 'annotations', variant.view);
      const edit = page
        .locator('[data-settings-collection-item]')
        .first()
        .getByRole('button', { name: t('settings.collection.actions.edit'), exact: true });
      const dialog = page.getByRole('dialog');
      const openStyles = async () => {
        await edit.click();
        await dialog.getByRole('tab', { name: t(variant.tab), exact: true }).click();
      };
      await openStyles();
      const field = dialog.getByRole('textbox', { name: t(variant.label), exact: true });
      const original = await field.inputValue();
      await field.fill(variant.valid);
      await expect(field).toHaveAttribute('aria-invalid', 'false');
      const longInvalid = `${variant.valid}\n${'\n'.repeat(24)}unsupported-property: 2px;`;
      await field.fill(longInvalid);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAccessibleDescription(variant.error);
      const clear = dialog.getByRole('button', {
        name: t('shared.ui.clearField').replace('{field}', t(variant.label)),
        exact: true,
      });
      await expect(clear).toBeVisible();
      await expect(clear).toHaveCSS('width', '24px');
      const scrollbar = await field.evaluate((node) => ({
        width: getComputedStyle(node, '::-webkit-scrollbar').width,
        corner: getComputedStyle(node, '::-webkit-scrollbar-corner').backgroundColor,
      }));
      expect(scrollbar).toEqual({ width: '6px', corner: 'rgba(0, 0, 0, 0)' });
      await field.hover();
      await field.evaluate((node) => {
        node.scrollTop = 0;
      });
      await page.mouse.wheel(0, 120);
      await expect.poll(() => field.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      await screenshot(page, info, `preset-${variant.view}-css`);
      await clear.click();
      await expect(field).toHaveValue('');
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute('aria-invalid', 'false');
      await cancelPreset(page, info, `preset-${variant.view}-css-cancel`);
      await openStyles();
      await expect(field).toHaveValue(original);
      await cancelPreset(page, info, `preset-${variant.view}-css-reopened`);
    }
  });
}

test('native settings resource create forms clear names and cancel without catalog changes', async ({
  page,
  extensionId,
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  await configure(page, extensionId, 'en', 'light');
  const t = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  for (const resource of [
    {
      section: 'annotations',
      view: 'tags',
      add: 'highlighter.templateTags.add',
      name: 'highlighter.templateTags.name',
      save: 'highlighter.templateTags.add',
    },
    {
      section: 'editor-resources',
      view: 'gradients',
      add: 'settings.editor.gradients.add',
      name: 'settings.editor.presetName',
      save: 'common.actions.save',
    },
    {
      section: 'editor-resources',
      view: 'surfaces',
      add: 'settings.editor.surfaceStyles.add',
      name: 'settings.editor.presetName',
      save: 'common.actions.save',
    },
  ] as const) {
    await route(page, extensionId, resource.section, resource.view);
    const add = page.getByRole('button', { name: t(resource.add), exact: true });
    await expect(add).toBeEnabled();
    const catalog = () =>
      page.locator('[data-settings-collection-item]').evaluateAll((nodes) =>
        nodes.map((node) => ({
          id: node.getAttribute('data-settings-collection-item'),
          title: node.querySelector('.truncate')?.textContent?.trim(),
        }))
      );
    await settle(page);
    const before = await catalog();
    await add.click();
    const name = await clearPresetName(page, t(resource.name), `Cancelled ${resource.view} draft`);
    const dialog = page.getByRole('dialog');
    for (const field of await dialog.locator('.sniptale-input, .sniptale-textarea').all()) {
      const compact =
        resource.view === 'gradients' &&
        (await field.getAttribute('aria-label')) === t(resource.name);
      await expect(field, 'Portal fields retain their standard or compact radius').toHaveCSS(
        'border-radius',
        compact ? '4px' : '6px'
      );
    }
    const save = dialog.getByRole('button', { name: t(resource.save), exact: true });
    await expect(save).toBeDisabled();
    await expect(name).toBeFocused();
    if (resource.view === 'surfaces') {
      const cssLabel = t('content.callout.surfaceStyle.advancedCss');
      const css = dialog.getByRole('textbox', { name: cssLabel, exact: true });
      await css.fill('unsupported-property: 4px;');
      await expect(css).toHaveAttribute('aria-invalid', 'true');
      await expect(css).toHaveAccessibleDescription(t('content.callout.surfaceStyle.cssInvalid'));
      await clearPresetName(page, cssLabel, 'border-radius: 4px;');
      await expect(css).toHaveAttribute('aria-invalid', 'false');
    }
    await cancelPreset(page, info, `resource-${resource.view}-cleared-name`);
    expect(await catalog()).toEqual(before);
    await add.click();
    await expect(dialog.getByRole('textbox', { name: t(resource.name), exact: true })).toHaveValue(
      ''
    );
    await expect(save).toBeDisabled();
    await cancelPreset(page, info, `resource-${resource.view}-reopened-create`);
    expect(await catalog()).toEqual(before);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`native settings navigation and collection roles ${theme}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    await configure(page, extensionId, 'en', theme);
    const tabs = ui(page, 'settings.subpage-tabs').first();
    const active = tabs.getByRole('tab', { selected: true });
    await expect(active).toHaveAttribute('aria-current', 'page');
    const tint = await roleColor(active, 'control-tint');
    const accent = await roleColor(active, 'color-accent');
    await expect(active).toHaveCSS('background-color', tint);
    await expect(active).toHaveCSS('color', accent);
    await active.hover();
    await expect(active).toHaveCSS('background-color', tint);
    await expect(active).toHaveCSS('color', accent);
    await route(page, extensionId, 'screen-sizes');
    const row = page.locator('[data-settings-collection-item]').first();
    const title = row.locator(':scope > div.min-w-0 > div').first();
    const metadata = row.locator(':scope > div.min-w-0 > div').nth(1);
    await expect(metadata).toBeVisible();
    await expect.soft(title).toHaveCSS('font-weight', '400', { timeout: 500 });
    const contrast = await metadata.evaluate((node) => {
      // Resolve color-mix(), alpha and CSS color spaces in the browser's sRGB canvas.
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const paint = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      };
      const layers = [];
      for (let owner: Element | null = node; owner; owner = owner.parentElement) {
        layers.push(getComputedStyle(owner).backgroundColor);
      }
      layers.reverse().forEach(paint);
      const pixel = () => Array.from(context.getImageData(0, 0, 1, 1).data);
      const background = pixel();
      paint(getComputedStyle(node).color);
      const foreground = pixel();
      const luminance = (channels: number[]) =>
        channels.slice(0, 3).reduce((sum, channel, index) => {
          const value = channel / 255;
          const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
        }, 0);
      const a = luminance(foreground);
      const b = luminance(background);
      return { background, foreground, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
    });
    await writeFile(info.outputPath('collection-contrast.json'), JSON.stringify(contrast));
    expect(contrast.background[3]).toBe(255);
    expect
      .soft(contrast.ratio, 'Meaningful row metadata must remain readable')
      .toBeGreaterThanOrEqual(4.5);
    await screenshot(page, info, 'collection-title-and-metadata');
  });
}

async function journalFilterLabels(page: Page) {
  const filters = ui(page, 'settings.events-log.filters');
  const fields = filters.locator(':scope > div > .sniptale-parameter-name');
  await expect(fields).toHaveCount(4);
  const labels = await fields.evaluateAll((nodes) =>
    nodes.map((field) => {
      const range = document.createRange();
      range.selectNodeContents(field);
      const rect = range.getBoundingClientRect();
      return { top: rect.top, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })
  );
  for (const label of labels.slice(1)) {
    await page.mouse.click(label.x, label.y);
    await expect(filters.locator('[aria-expanded="true"]')).toHaveCount(0);
  }
  expect(
    Math.max(...labels.map((label) => label.top)) - Math.min(...labels.map((label) => label.top))
  ).toBeLessThanOrEqual(1);
}

async function journalResizeBounds(page: Page, info: TestInfo) {
  for (const width of [1441, 1440, 1439, 1281, 1280, 1279, 1100]) {
    await page.setViewportSize({ width, height: 560 });
    await settle(page);
    const bounds = await ui(page, 'settings.events-log.table').evaluate((node) => ({
      table: node.getBoundingClientRect().width,
      owner: node.parentElement!.clientWidth,
      scroll: node.parentElement!.scrollWidth,
    }));
    expect(bounds.table).toBeLessThanOrEqual(Math.max(880, bounds.owner) + 1);
    expect(bounds.scroll).toBeLessThanOrEqual(Math.max(880, bounds.owner) + 1);
    await assertViewportBounds(page);
    await screenshot(page, info, `journal-responsive-${width}`);
  }
}

for (const locale of ['ru', 'en'] as const)
  for (const theme of ['light', 'dark'] as const)
    for (const size of [
      { width: 1280, height: 560 },
      { width: 1920, height: 900 },
    ])
      test(`native settings journal bounds ${locale} ${theme} ${size.width}`, async ({
        page,
        extensionId,
      }, info) => {
        await page.setViewportSize(size);
        await configure(page, extensionId, locale, theme);
        await page.evaluate(async () => {
          const time = new Date().toISOString();
          const entries = Array.from({ length: 24 }, (_, index) => ({
            schemaVersion: 1,
            time,
            lastTime: time,
            level: 'info',
            source: index === 1 ? 'diagnostic-source-'.repeat(6) : 'media-preview',
            context: index === 1 ? 'context-'.repeat(10) : 'extension-page',
            message: index === 1 ? 'LongDiagnosticValue'.repeat(45) : `Preview ready ${index + 1}`,
            repeats: 1,
            dropped: 0,
          }));
          await chrome.storage.local.set({
            sniptale_runtime_diagnostic_log: { version: 1, entries },
          });
        });
        await route(page, extensionId, 'events-logs');
        const table = ui(page, 'settings.events-log.table');
        const longRow = table.locator('tbody tr').filter({ hasText: 'LongDiagnosticValue' });
        await expect(longRow).toHaveCount(1);
        await longRow.scrollIntoViewIfNeeded();
        await screenshot(page, info, 'journal-long-values');
        await journalFilterLabels(page);
        const geometry = await table.evaluate((node) => ({
          width: node.getBoundingClientRect().width,
          ownerWidth: node.parentElement!.clientWidth,
          ownerScrollWidth: node.parentElement!.scrollWidth,
          rowHeight: Array.from(node.querySelectorAll('tbody tr'))
            .find((row) => row.textContent?.includes('Preview ready'))!
            .getBoundingClientRect().height,
        }));
        await writeFile(
          info.outputPath('journal-geometry.json'),
          JSON.stringify(
            {
              ...geometry,
              text: await table.innerText(),
            },
            null,
            2
          )
        );
        const headerAlpha = await table.locator('thead').evaluate((node) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d')!;
          context.fillStyle = getComputedStyle(node).backgroundColor;
          context.fillRect(0, 0, 1, 1);
          return context.getImageData(0, 0, 1, 1).data[3];
        });
        expect(headerAlpha).toBe(255);
        expect(geometry.rowHeight).toBeGreaterThanOrEqual(40);
        expect(geometry.rowHeight).toBeLessThanOrEqual(48);
        expect(geometry.width).toBeLessThanOrEqual(Math.max(880, geometry.ownerWidth) + 1);
        expect(geometry.ownerScrollWidth).toBeLessThanOrEqual(
          Math.max(880, geometry.ownerWidth) + 1
        );
        const searchLabel = translate('settings.eventsLogs.search', locale);
        const search = ui(page, 'settings.page.content-scroll').getByLabel(searchLabel, {
          exact: true,
        });
        const searchWidth = (await search.boundingBox())!.width;
        await search.fill('LongDiagnosticValue');
        await expect(table.locator('tbody tr')).toHaveCount(1);
        await expect(longRow).toBeVisible();
        const recent = ui(page, 'settings.events-log.export-recent');
        await expect(recent).toHaveAccessibleName(translate('settings.eventsLogs.export', locale));
        const [download] = await Promise.all([page.waitForEvent('download'), recent.click()]);
        expect(download.suggestedFilename()).toMatch(/\.jsonl$/u);
        const exported: unknown = JSON.parse(await readFile((await download.path())!, 'utf8'));
        expect(exported).toMatchObject({
          source: 'diagnostic-source-'.repeat(6),
          context: 'context-'.repeat(10),
        });
        await search.focus();
        const clear = page.getByRole('button', {
          name: translate('shared.ui.clearField', locale).replace('{field}', searchLabel),
          exact: true,
        });
        await expect(clear).toBeVisible();
        expect((await search.boundingBox())!.width).toBe(searchWidth);
        expect(await clear.boundingBox()).toMatchObject({ width: 24, height: 24 });
        await clear.click();
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
        await expect(table.locator('tbody tr').filter({ hasText: 'Preview ready' })).toHaveCount(
          23
        );
        await ui(page, 'events.logs.rows').evaluate((node) => {
          node.scrollTop = 0;
        });
        await screenshot(page, info, 'journal-ordinary-values');
        if (locale === 'en' && theme === 'light' && size.width === 1280)
          await journalResizeBounds(page, info);
      });

test('keeps content selections, page menus and saved documents intact across palette changes', async ({
  hostOrigin,
}, info) => {
  test.setTimeout(150_000);
  const viewport = { width: 1280, height: 560 };
  const instance = await launchExtensionBrowser({ viewport });
  try {
    const { context, extensionId } = instance;
    const settings = await context.newPage();
    await configure(settings, extensionId, 'en', 'dark');
    const edit = paletteControls(settings);
    const key = 'sniptale-interface-palettes';
    const choose = async (family: 'nature' | 'sniptale') => {
      await edit.open('dark').click();
      await edit.family(family).click();
      await edit.apply.click();
      await expect(edit.part('editor')).toHaveCount(0);
      await expect(edit.open('dark')).toHaveAttribute('data-family', family);
      return settings.evaluate(async (name) => {
        const record = (await chrome.storage.local.get(name))[name];
        return record.palettes.dark;
      }, key);
    };
    const nature = await choose('nature');
    const sniptale = await choose('sniptale');
    const appearances = [
      { theme: 'light', dark: sniptale, panel: '#ffffff' },
      { theme: 'dark', dark: sniptale, panel: '#20222c' },
      { theme: 'dark', dark: nature, panel: '#242527' },
    ] as const;
    // Replay the saved choices without moving focus out of the open menu or ending a drag.
    const publish = (choice: (typeof appearances)[number]) =>
      settings.evaluate(
        async ({ key, theme, dark }) => {
          const record = (await chrome.storage.local.get(key))[key];
          const change: Record<string, unknown> = { 'sniptale-theme-preference': theme };
          if (record.palettes.dark.selected !== dark.selected) {
            change[key] = {
              ...record,
              revision: record.revision + 1,
              palettes: { ...record.palettes, dark },
            };
          }
          await chrome.storage.local.set(change);
        },
        { key, theme: choice.theme, dark: choice.dark }
      );

    // The size toolbar and callout use relative rgb(). Compare the rendered colors in sRGB.
    const panelColor = (panel: Locator) =>
      panel.evaluate((node) => {
        const canvas = document.createElement('canvas');
        const brush = canvas.getContext('2d')!;
        brush.fillStyle = getComputedStyle(node).backgroundColor;
        brush.fillRect(0, 0, 1, 1);
        const pixel = brush.getImageData(0, 0, 1, 1).data;
        return '#' + Array.from(pixel, (byte) => byte.toString(16).padStart(2, '0')).join('');
      });
    const checkPanel = async (panel: Locator, choice: (typeof appearances)[number]) => {
      await expect(panel).toBeVisible();
      await expect(panel).toHaveCSS('color-scheme', choice.theme);
      await expect.poll(() => panelColor(panel)).toBe(choice.panel + 'ff');
    };
    const exercise = async (surface: {
      name: string;
      panel: Locator;
      focus: Locator;
      text: Locator;
      anchor: Locator;
      content: () => Promise<unknown>;
      shell?: Locator;
      mask?: Locator;
      corner?: Locator;
    }) => {
      const { name, panel, anchor, focus, text, shell, mask, corner } = surface;
      const page = panel.page();
      await expect(panel).toBeVisible();
      await expect(focus).toBeVisible();
      await focus.focus();
      await expect(focus).toBeFocused();
      await settle(page);
      await panel.evaluate(async (node) => {
        await Promise.all(
          node
            .getAnimations({ subtree: true })
            .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
            .map((animation) => animation.finished.catch(() => undefined))
        );
      });
      const original = await focus.elementHandle();
      const bounds = async () => ({
        panel: await panel.boundingBox(),
        anchor: await anchor.boundingBox(),
      });
      const position = await bounds();
      expect(position.anchor).not.toBeNull();
      const content = await surface.content();
      const samples = [];
      for (const choice of appearances) {
        await publish(choice);
        await checkPanel(panel, choice);
        if (shell) await checkPanel(shell, choice);
        await settle(page);
        await expect(focus).toBeFocused();
        expect(await original.evaluate((node) => node.isConnected)).toBe(true);
        expect(await bounds()).toEqual(position);
        expect(await surface.content()).toEqual(content);
        const sample = {
          theme: choice.theme,
          family: choice.dark.selected,
          background: await panelColor(panel),
          text: await text.evaluate((node) => getComputedStyle(node).color),
          border: await (shell ?? panel).evaluate(
            (node) => getComputedStyle(node).borderBottomColor
          ),
          mask: await mask?.evaluate((node) => getComputedStyle(node).backgroundColor),
          corner: await corner?.evaluate((node) => {
            const style = getComputedStyle(node);
            return [style.backgroundColor, style.borderTopColor];
          }),
        };
        samples.push(sample);
        await screenshot(
          page,
          info,
          'palette-' + name + '-' + choice.theme + '-' + choice.dark.selected
        );
      }
      expect(new Set(samples.map((sample) => sample.text)).size, name + ' text').toBe(3);
      expect(new Set(samples.map((sample) => sample.border)).size, name + ' edge').toBe(3);
      if (corner) {
        expect(
          new Set(samples.map((sample) => sample.corner?.join('/'))).size,
          name + ' handle'
        ).toBe(3);
      }
      if (mask) {
        expect(samples[1]!.mask).not.toBe(samples[0]!.mask);
        expect(samples[2]!.mask).toBe(samples[1]!.mask);
      }
      await original.dispose();
      await writeFile(
        info.outputPath('palette-' + name + '.json'),
        JSON.stringify({ position, samples })
      );
    };

    // The saved-document fixture registers only this temporary site's origin in this profile.
    await withViewer(
      context,
      extensionId,
      hostOrigin,
      { viewport, locale: 'en', theme: 'light' },
      info,
      async ({ viewer }) => {
        const panel = ui(viewer, 'web-snapshot-viewer.toolbar');
        const text = viewer.frameLocator('iframe').first().locator('#authored-text');
        await exercise({
          name: 'snapshot',
          panel,
          focus: ui(viewer, 'web-snapshot-viewer.mode-tabs').getByRole('tab', { selected: true }),
          text: panel.locator('[data-testid="snapshot-metadata"]'),
          anchor: text,
          content: async () => ({
            source: await authoredStyle(text),
            colors: await text.evaluate((node) => {
              const style = getComputedStyle(node);
              return [style.color, style.backgroundColor, style.colorScheme];
            }),
          }),
        });
      }
    );

    await publish(appearances[0]);
    await settings.evaluate(async () => {
      const { sniptale_settings: previous } = await chrome.storage.sync.get('sniptale_settings');
      await chrome.storage.sync.set({
        sniptale_settings: {
          ...previous,
          contentToolbar: {
            ...previous?.contentToolbar,
            pageControls: {
              ...previous?.contentToolbar?.pageControls,
              'capture-delay': true,
              'capture-size': true,
              'quick-actions': true,
            },
          },
          pageLaunch: {
            enabled: true,
            hoverOnly: false,
            corner: 'bottom-right',
            quickActionsCorner: true,
            quickActionsPopup: true,
            quickActionsToolbar: true,
          },
        },
      });
    });
    const page = await context.newPage();
    await page.goto(hostOrigin);
    await page.bringToFront();
    await page.evaluate(() => {
      const styles = document.createElement('style');
      styles.textContent = [
        'html[data-theme] { --sniptale-color-surface-panel: #ff00ff; --sniptale-color-overlay: lime;',
        '--sniptale-launcher-panel: #ff00ff; --sniptale-color-text-primary: lime;',
        '--sniptale-palette-dark-panel: #ff00ff; --sniptale-palette-light-panel: #ff00ff; }',
        'html[data-theme=dark] body { color-scheme: dark; background: #101015; color: white; }',
        'html[data-theme=light] body { color-scheme: light; background: white; color: #101015; }',
        'button, input, [role=menu], .sniptale-toolbar { color: lime !important;',
        'background: #ff00ff !important; border: 5px solid red !important; }',
        '#annotation-target { position: absolute; left: 140px; top: 310px;',
        'width: 160px; height: 50px; z-index: 5; }',
      ].join('\n');
      document.head.append(styles);
      const target = document.createElement('button');
      target.id = 'annotation-target';
      target.textContent = 'Host target';
      document.body.append(target);
      document.documentElement.dataset['theme'] = 'dark';
      localStorage.setItem('sniptale-theme-preference', 'host');
      localStorage.setItem('sniptale-interface-palettes', 'host-palettes');
      localStorage.setItem('sniptale-palette-paint-hint', 'host-paint');
    });
    const site = () =>
      page.evaluate(() => {
        const target = document.getElementById('annotation-target')!;
        const style = getComputedStyle(target);
        return {
          theme: document.documentElement.dataset['theme'],
          body: getComputedStyle(document.body).backgroundColor,
          storage: Object.entries(localStorage).sort(),
          source: document.querySelector('main')!.innerHTML,
          target: [target.textContent, style.backgroundColor, style.color, style.borderTopColor],
          scroll: [scrollX, scrollY],
        };
      });
    const tabId = await settings.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
      if (tab?.id === undefined) throw new Error('Registered content tab unavailable');
      return tab.id;
    }, page.url());
    const launcher = page.locator('#sniptale-page-launcher');
    const actions = launcher.getByRole('button', { name: 'Quick actions' });
    const runtime = page.locator('#sniptale-extension-root');
    await actions.click();
    const menu = launcher.getByRole('menu');
    const item = menu.getByRole('menuitem').first();
    await expect(runtime).toHaveCount(0);
    await exercise({
      name: 'launcher',
      panel: menu,
      focus: item,
      text: item,
      shell: launcher.locator('.group'),
      anchor: actions,
      content: site,
    });
    await page.emulateMedia({ colorScheme: 'light' });
    await settings.evaluate(() =>
      chrome.storage.local.set({ 'sniptale-theme-preference': 'system' })
    );
    await checkPanel(menu, appearances[0]);
    await page.emulateMedia({ colorScheme: 'dark' });
    await checkPanel(menu, appearances[2]);
    await expect(item).toBeFocused();
    await expect(runtime).toHaveCount(0);
    await publish(appearances[2]);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await actions.click();
    await checkPanel(menu, appearances[2]);
    await page.keyboard.press('Escape');
    await launcher.getByRole('button', { name: 'Open page toolbar' }).click();
    const toolbar = ui(page, 'content.toolbar.root');
    await expect(toolbar).toBeVisible();
    await expect(launcher).toHaveCount(0);
    const quick = ui(page, 'content.quick-actions.trigger');
    await quick.click();
    const dropdown = ui(page, 'content.quick-actions.dropdown').locator('.sniptale-popover-menu');
    const action = dropdown.locator('.sniptale-toolbar-menu-item').first();
    await exercise({
      name: 'toolbar',
      panel: dropdown,
      shell: toolbar,
      focus: action,
      text: action,
      anchor: quick,
      content: site,
    });
    await page.keyboard.press('Escape');
    await expect(dropdown).toHaveCount(0);
    await quick.click();
    await checkPanel(dropdown, appearances[2]);
    await page.keyboard.press('Escape');

    const mode = async (id: 'cursor' | 'highlighter') => {
      await ui(page, 'content.toolbar.mode-selector-button').click();
      await ui(page, 'content.toolbar.mode-option.' + id).click();
    };
    await mode('cursor');
    await ui(page, 'content.toolbar.timer-button').click();
    const timer = ui(page, 'content.toolbar.timer-menu');
    await timer.getByRole('menuitemradio', { name: /^No delay(?:\s|$)/u }).click();
    await expect(timer).toBeHidden();

    // Show an editable recording region without authorizing or starting a recording.
    const regionVisibility = (show: boolean) =>
      settings.evaluate(
        ({ tabId, show }) =>
          chrome.tabs.sendMessage(
            tabId,
            show
              ? {
                  type: 'SHOW_REGION_SELECTOR',
                  regionSelectionCapabilityToken: crypto.randomUUID(),
                  regionSelectionRequestGeneration: crypto.randomUUID(),
                  regionSelectionRequestId: crypto.randomUUID(),
                }
              : { type: 'HIDE_REGION_SELECTOR' }
          ),
        { tabId, show }
      );
    const dimensions = (panel: Locator, frame: Locator) => async () => ({
      site: await site(),
      width: await panel.locator('#sniptale-width-input').inputValue(),
      height: await panel.locator('#sniptale-height-input').inputValue(),
      line: await frame.evaluate((node) => {
        const style = getComputedStyle(node);
        return style.outlineStyle === 'none' ? style.borderTopColor : style.outlineColor;
      }),
    });
    const region = page.locator('#sniptale-region');
    const size = page.locator('#sniptale-region-selector-root .sniptale-content-size-tooltip');
    await regionVisibility(true);
    await expect(region).toHaveCSS('border-top-style', 'dashed');
    const input = size.locator('#sniptale-width-input');
    await input.fill('400');
    await input.press('Enter');
    await expect(region).toHaveCSS('width', '400px');
    await exercise({
      name: 'region',
      panel: size,
      anchor: region,
      focus: input,
      text: input,
      mask: ui(page, 'content.region-mask').first(),
      corner: region.locator('[data-corner="se"]'),
      content: dimensions(size, region),
    });
    await regionVisibility(false);
    await expect(size).toHaveCount(0);
    await regionVisibility(true);
    await checkPanel(size, appearances[2]);
    await regionVisibility(false);
    await expect(size).toHaveCount(0);

    await page.evaluate(() => {
      document.documentElement.dataset['theme'] = 'light';
    });
    const selection = page.locator('.sniptale-selection-container');
    const crop = selection.locator('.sniptale-selection-toolbar');
    const frame = selection.locator('.sniptale-selection-final-frame');
    const startCrop = async (inspectDrag: boolean) => {
      await ui(page, 'content.toolbar.capture-selection-button').click();
      await expect(selection).toBeVisible();
      await page.mouse.move(350, 180);
      await page.mouse.down();
      try {
        await page.mouse.move(710, 370, { steps: 5 });
        if (inspectDrag) {
          const canvas = selection.locator('.sniptale-selection-drag-overlay');
          await expect(canvas).toBeVisible();
          const pixels = () =>
            canvas.evaluate((node: HTMLCanvasElement) => {
              const brush = node.getContext('2d')!;
              const pixel = (x: number, y: number) =>
                Array.from(brush.getImageData(x, y, 1, 1).data);
              return { outside: pixel(5, 5), inside: pixel(500, 240) };
            });
          const before = await site();
          const samples = [];
          for (const choice of appearances) {
            await publish(choice);
            await expect(canvas).toHaveCSS('color-scheme', choice.theme);
            await expect
              .poll(() =>
                canvas.evaluate((node) =>
                  getComputedStyle(node)
                    .getPropertyValue('--sniptale-color-surface-panel')
                    .trim()
                    .toLowerCase()
                )
              )
              .toBe(choice.panel);
            await expect.poll(async () => (await pixels()).outside[3]).toBeGreaterThan(0);
            const sample = await pixels();
            expect(sample.inside[3]).toBe(0);
            expect(sample.outside[3]).toBeGreaterThan(0);
            expect(await site()).toEqual(before);
            samples.push(sample);
          }
          expect(samples[1]).not.toEqual(samples[0]);
          expect(samples[2]).toEqual(samples[1]);
          await writeFile(info.outputPath('palette-drag.json'), JSON.stringify(samples));
        }
      } finally {
        await page.mouse.up();
      }
      await expect(crop).toBeVisible();
      await ui(page, 'content.crop.mode.resize').click();
      await expect(frame).toBeVisible();
      expect(await frame.boundingBox()).toEqual({ x: 350, y: 180, width: 360, height: 190 });
    };
    const closeCrop = async () => {
      await crop.locator('.sniptale-selection-size-cancel-button').click();
      await expect(selection).toHaveCount(0);
    };
    await startCrop(true);
    const width = crop.locator('#sniptale-width-input');
    await exercise({
      name: 'selection',
      panel: crop,
      anchor: frame,
      focus: width,
      text: width,
      mask: selection.locator('.sniptale-shade-top'),
      corner: frame.locator('[data-direction="se"]'),
      content: dimensions(crop, frame),
    });
    await closeCrop();
    await startCrop(false);
    await checkPanel(crop, appearances[2]);
    await closeCrop();

    await mode('highlighter');
    const target = (await page.locator('#annotation-target').boundingBox())!;
    await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
    await expect(page.locator('.sniptale-frame-container')).toHaveCount(1);
    const trigger = page.locator('.sniptale-frame-toolbar-trigger');
    await expect
      .poll(async () => {
        await page.mouse.move(target.x - 3, target.y + 10);
        return trigger.isVisible();
      })
      .toBe(true);
    await trigger.click();
    await page
      .locator('.sniptale-action-toolbar:visible')
      .getByRole('button', {
        name: translate('content.callout.settingsTitle', 'en'),
        exact: true,
      })
      .click();
    await ui(page, 'content.interactive-frame.add-callout').click();
    const card = page.locator('.sniptale-callout').last();
    const comment = card.locator('[contenteditable="true"]').last();
    await comment.fill('Authored annotation');
    await comment.press('Escape');
    await expect(card).toContainText('Authored annotation');
    const panel = ui(page, 'content.callout-settings.popover');
    const open = async () => {
      await card.hover();
      await page.locator('.sniptale-callout-settings-handle').last().click();
      await expect(panel).toBeVisible();
    };
    const close = panel.getByRole('button', {
      name: translate('content.callout.closeSettings', 'en'),
      exact: true,
    });
    await open();
    await exercise({
      name: 'callout',
      panel,
      focus: close,
      text: panel.locator('.sniptale-settings-popover-heading'),
      anchor: card,
      content: async () => ({
        site: await site(),
        comment: await card
          .locator('[contenteditable]')
          .last()
          .evaluate((node) => {
            const style = getComputedStyle(node);
            return [
              node.textContent,
              style.fontFamily,
              style.fontSize,
              style.color,
              style.backgroundColor,
            ];
          }),
      }),
    });
    await close.click();
    await expect(panel).toHaveCount(0);
    await open();
    await checkPanel(panel, appearances[2]);
    await expect(card).toContainText('Authored annotation');
  } finally {
    await closeExtensionBrowser(instance);
  }
});
