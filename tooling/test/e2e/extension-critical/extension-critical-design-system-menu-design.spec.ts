import { writeFile } from 'node:fs/promises';
import { test, expect } from '../support/extension-fixture';
import { translate } from '../support/catalog-fixture';

const compositions = [
  { locale: 'ru', theme: 'light', viewport: { width: 1280, height: 560 } },
  { locale: 'en', theme: 'dark', viewport: { width: 1280, height: 560 } },
  { locale: 'en', theme: 'light', viewport: { width: 1920, height: 900 } },
  { locale: 'ru', theme: 'dark', viewport: { width: 1920, height: 900 } },
] as const;

for (const composition of compositions) {
  test(`native catalog content menus ${composition.locale} ${composition.theme} ${composition.viewport.width}`, async ({
    page,
    extensionId,
  }, info) => {
    await page.setViewportSize(composition.viewport);
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    await page.goto(`${base}/settings/index.html?section=interface-browser&view=interface`);
    const language = page.locator('#settings-interface-language');
    await expect(language).toBeEnabled();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            typeof (await chrome.storage.local.get('sniptale-locale-preference'))[
              'sniptale-locale-preference'
            ]
        )
      )
      .toBe('string');
    await language.click();
    await page
      .getByRole('option', {
        name: composition.locale === 'en' ? 'English' : /^(Russian|Русский)$/u,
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
      .toBe(composition.locale);
    await page.goto(`${base}/design-system/index.html`);
    await page.locator(`[data-ui="design-system.theme-preview.${composition.theme}"]`).click();
    await expect(page.locator('[data-ui="design-system.theme-surface"]')).toHaveAttribute(
      'data-theme',
      composition.theme
    );
    const search = page.getByPlaceholder(
      translate('designSystem.page.searchPlaceholder', composition.locale),
      { exact: true }
    );
    await page.locator('a[href$="#overview"]').click();
    await expect(page.locator('.component-list')).toHaveCount(0);
    await expect(page.locator('#tokens dd').first()).not.toHaveText('—');
    await page
      .getByRole('link')
      .filter({ hasText: translate('designSystem.page.componentsTitle', composition.locale) })
      .click();
    await expect(page.locator('.component-list')).toBeVisible();
    await search.fill('shared.ui.compact-inspector-controls');
    await page.locator('.component-list [data-page="choice"]').click();
    const fps = page.locator('.component-sample [data-command-surface="field"]').first();
    await expect(fps).toHaveAttribute('aria-pressed', 'true');
    for (const pressed of [false, true]) {
      await fps.click({ position: { x: 6, y: 12 } });
      await page.mouse.move(1, 1);
      await expect(fps).toHaveAttribute('aria-pressed', String(pressed));
      await expect(fps).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(fps).not.toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
    }
    const shadows = [];
    const triggers = page.locator('.component-sample button[aria-haspopup="listbox"]');
    for (const trigger of await triggers.all()) {
      await trigger.click();
      const list = page.locator('[role="listbox"]:visible');
      await expect(list).toBeVisible();
      shadows.push(await list.evaluate((el) => getComputedStyle(el).boxShadow));
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
    }
    expect(shadows).toHaveLength(2);
    expect(new Set(shadows).size).toBe(1);
    expect(shadows[0]).not.toBe('none');
    await page.locator('.component-list [data-page="color"]').click();
    const field = page.locator('.sniptale-framed-color-value[data-alpha]').first();
    const hex = field.locator('.inspector-hex-editor');
    await hex.scrollIntoViewIfNeeded();
    const edge = await hex.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.right - 1, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(edge.x, edge.y);
    await expect(hex.locator('input')).toBeFocused();
    await expect(hex).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Escape');
    await field.locator('.alpha-value > button').click();
    const alpha = field.locator('.alpha-value input');
    await expect(alpha).toBeFocused();
    await expect(alpha).toHaveCSS('outline-style', 'none');
    for (const value of ['1', '60', '100']) {
      await alpha.fill(value);
      expect(await alpha.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await page.locator('.component-list [data-page="inspector"]').click();
    const groups = page.locator('.component-sample details.sniptale-disclosure');
    await expect(groups.first()).toBeVisible();
    for (const group of await groups.all()) {
      const header = group.locator(':scope > summary');
      await expect(header).toBeVisible();
      expect(await header.evaluate((el) => el.clientWidth === el.parentElement?.clientWidth)).toBe(
        true
      );
    }
    const group = groups.first();
    const initiallyOpen = await group.evaluate((el) => el.hasAttribute('open'));
    await group.locator(':scope > summary').click();
    await expect.poll(() => group.evaluate((el) => el.hasAttribute('open'))).toBe(!initiallyOpen);
    await search.fill('shared.ui.command-palette');
    await expect(page.locator('.component-sample .sniptale-compact-palette')).toHaveCount(2);
    await search.fill('product.ui.confirm-dialog');
    const confirm = page.locator('.component-sample .sniptale-confirm-dialog').first();
    await expect(confirm.locator('.sniptale-modal-header-sm')).toHaveCSS(
      'border-bottom-width',
      '0px'
    );
    await expect(confirm.locator('.sniptale-confirm-actions')).toHaveCSS('border-top-width', '0px');
    for (const id of ['product.ui.form-controls', 'product.ui.glass-controls']) {
      await search.fill(id);
      await page.locator('.component-list [data-page="input"]').click();
      const fields = page.locator(
        '.component-sample .sniptale-input,.component-sample .sniptale-textarea'
      );
      await expect(fields.first()).toBeVisible();
      if (id === 'product.ui.form-controls')
        await expect(
          page.locator('.component-sample textarea.sniptale-textarea').first()
        ).toBeVisible();
      for (const field of await fields.all()) {
        const radius = await field.evaluate((element) =>
          getComputedStyle(element).getPropertyValue('--sniptale-control-radius').trim()
        );
        await expect(field).toHaveCSS('border-radius', radius);
        await expect(field).toHaveCSS('background-image', 'none');
        await expect(field).toHaveCSS('box-shadow', 'none');
      }
    }
    await search.fill('product.ui.toolbar-menu');
    await page.screenshot({ path: info.outputPath('catalog-search.png'), fullPage: false });
    const searchFrame = search.locator('..');
    await expect(searchFrame).toHaveCSS('height', '32px');
    await expect(searchFrame).toHaveCSS('border-top-width', '1px');
    await expect(searchFrame).toHaveCSS('box-shadow', 'none');
    const clearSearch = searchFrame.getByRole('button');
    await expect(clearSearch).toHaveCSS('width', '24px');
    await clearSearch.click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await search.fill('product.ui.toolbar-menu');

    await page
      .getByRole('button', {
        name: translate('designSystem.page.filtersButton', composition.locale),
        exact: true,
      })
      .click();
    const usage = page.getByPlaceholder(
      translate('designSystem.page.usageSearchPlaceholder', composition.locale),
      { exact: true }
    );
    await usage.fill('missing-surface-9876');
    const noUsages = page.getByText(
      translate('designSystem.page.usageSearchEmpty', composition.locale),
      { exact: true }
    );
    await expect(noUsages).toBeVisible();
    await expect(usage.locator('..')).toHaveCSS('height', '32px');
    await page.screenshot({ path: info.outputPath('catalog-usage-filter.png'), fullPage: false });
    await usage.locator('..').getByRole('button').click();
    await expect(usage).toHaveValue('');
    await expect(usage).toBeFocused();
    await expect(noUsages).toHaveCount(0);
    await expect(search).toHaveValue('product.ui.toolbar-menu');
    await page
      .getByRole('button', {
        name: translate('designSystem.page.hideFiltersButton', composition.locale),
        exact: true,
      })
      .click();
    if (composition.locale === 'ru' && composition.theme === 'light') {
      for (const width of [739, 740, 741, 1100, 1279, 1280, 1281]) {
        await page.setViewportSize({ ...composition.viewport, width });
        await expect(searchFrame).toHaveCSS('height', '32px');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width
        );
      }
      await page.setViewportSize(composition.viewport);
    }
    const menus = page.locator('.sniptale-toolbar-menu');
    await expect(menus).toHaveCount(3);
    await expect(
      menus
        .first()
        .getByText(composition.locale === 'en' ? 'Native size' : 'Нативный размер', { exact: true })
    ).toBeVisible();
    await expect(
      menus
        .last()
        .getByText(composition.locale === 'en' ? 'Current viewport' : 'Текущий размер окна', {
          exact: true,
        })
    ).toBeVisible();
    const observations = [];
    for (const [index, menu] of (await menus.all()).entries()) {
      await menu.scrollIntoViewIfNeeded();
      await expect(menu).toBeVisible();
      await menu.evaluate(async (element) => {
        await element.ownerDocument.fonts.ready;
        await Promise.allSettled(
          element
            .getAnimations({ subtree: true })
            .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
            .map((animation) => animation.finished)
        );
      });
      await page.screenshot({
        path: info.outputPath(`catalog-content-menu-${index}.png`),
        fullPage: false,
      });
      observations.push(
        await menu.evaluate((element) => ({
          radius: getComputedStyle(element).borderRadius,
          token: getComputedStyle(element).getPropertyValue('--sniptale-radius-md').trim(),
          padding: getComputedStyle(element).padding,
          heading: Array.from(element.querySelectorAll('.sniptale-toolbar-menu-title')).map(
            (title) => {
              const css = getComputedStyle(title);
              return {
                size: css.fontSize,
                line: css.lineHeight,
                weight: css.fontWeight,
                transform: css.textTransform,
                tracking: css.letterSpacing,
              };
            }
          ),
          rows: Array.from(element.querySelectorAll('.sniptale-toolbar-menu-item')).map((row) => {
            const css = getComputedStyle(row);
            const glyph = row.querySelector('svg');
            return {
              minimum: css.minHeight,
              padding: css.padding,
              size: css.fontSize,
              line: css.lineHeight,
              glyph: glyph?.getBoundingClientRect().width,
            };
          }),
        }))
      );
    }
    const path = info.outputPath('catalog-content-menu-geometry.json');
    await writeFile(path, JSON.stringify(observations, null, 2));
    await info.attach('catalog-content-menu-geometry', { path, contentType: 'application/json' });
    for (const menu of observations) {
      expect.soft(menu.radius).toBe(menu.token);
      expect.soft(menu.padding).toBe('5px');
      for (const heading of menu.heading)
        expect.soft(heading).toEqual({
          size: '12px',
          line: '16px',
          weight: '500',
          transform: 'none',
          tracking: 'normal',
        });
      for (const row of menu.rows) {
        expect.soft(row.minimum).toBe('32px');
        expect.soft(row.padding).toBe('6px 8px');
        expect.soft([row.size, row.line]).toEqual(['13px', '18px']);
        expect.soft(row.glyph).toBeCloseTo(16, 1);
      }
    }
  });
}
