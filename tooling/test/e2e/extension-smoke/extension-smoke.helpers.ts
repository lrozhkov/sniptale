import {
  PALETTE_FAMILIES,
  paletteContrast,
  resolvePalette,
  type PaletteColors,
  type PaletteMode,
} from '../../../../apps/extension/src/contracts/settings/palette-colors';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

type ThemeSurfaceScope = Pick<Page, 'locator'> | FrameLocator;

export async function expectThemeSurfaceToggle(scope: ThemeSurfaceScope): Promise<void> {
  const themeSurface = scope.locator('[data-ui="design-system.theme-surface"]');
  const pageRoot = scope.locator('[data-ui="design-system.page.root"]');
  const darkPreviewButton = scope.locator('[data-ui="design-system.theme-preview.dark"]');
  const lightPreviewButton = scope.locator('[data-ui="design-system.theme-preview.light"]');

  await expect(themeSurface).toBeVisible();
  await expect(pageRoot).toBeVisible();
  await expect(themeSurface).toHaveAttribute('data-theme', 'light');

  await darkPreviewButton.evaluate((button) => {
    if (button instanceof HTMLButtonElement) {
      button.click();
    }
  });
  await expect(themeSurface).toHaveAttribute('data-theme', 'dark');

  await lightPreviewButton.evaluate((button) => {
    if (button instanceof HTMLButtonElement) {
      button.click();
    }
  });
  await expect(themeSurface).toHaveAttribute('data-theme', 'light');
}

export async function expectFloatingPreviewContained(countdownContainer: Locator): Promise<void> {
  const containment = await countdownContainer.evaluate((element) => {
    const previewFrameElement = element.closest('[data-ui="design-system.preview-frame"]');
    if (!(previewFrameElement instanceof HTMLElement) || !(element instanceof HTMLElement)) {
      return null;
    }

    const frameRect = previewFrameElement.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);

    return {
      position: style.position,
      topWithin: elementRect.top >= frameRect.top - 1,
      leftWithin: elementRect.left >= frameRect.left - 1,
      bottomWithin: elementRect.bottom <= frameRect.bottom + 1,
      rightWithin: elementRect.right <= frameRect.right + 1,
    };
  });

  expect(containment).not.toBeNull();
  expect(containment?.position).toBe('absolute');
  expect(containment?.topWithin).toBe(true);
  expect(containment?.leftWithin).toBe(true);
  expect(containment?.bottomWithin).toBe(true);
  expect(containment?.rightWithin).toBe(true);
}

export async function captureDesignSystemScreenshot(page: Page, testInfo: TestInfo): Promise<void> {
  await mkdir(testInfo.outputDir, { recursive: true });
  await page.screenshot({
    path: testInfo.outputPath('design-system-theme-surface.png'),
    fullPage: true,
  });
}

function rgb(hex: string) {
  return (
    'rgb(' +
    [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)).join(', ') +
    ')'
  );
}

async function checkPaletteSurfaces(sample: Locator, colors: PaletteColors) {
  const field = sample.getByRole('textbox');
  await expect(field).toHaveCSS('background-color', rgb(colors.field));
  await expect(field).toHaveCSS('color', rgb(colors.text));
  await expect(sample.locator('.palette-try')).toHaveCSS('background-color', rgb(colors.accent));
  await expect(sample.locator('.palette-try')).toHaveCSS('color', rgb(colors.onAccent));
  await expect(sample.locator('.palette-tracks [aria-pressed=true]')).toHaveCSS(
    'background-color',
    rgb(colors.selected)
  );
  await expect(sample.locator('[role="switch"]')).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(() =>
      sample
        .getByRole('switch')
        .evaluate((node) => getComputedStyle(node, '::before').backgroundColor)
    )
    .toBe(rgb(colors.accent));
  const ratios = {
    textOnField: paletteContrast(colors.text, colors.field),
    textOnAccent: paletteContrast(colors.onAccent, colors.accent),
    accentOnPanel: paletteContrast(colors.accent, colors.panel),
    focusOnPanel: paletteContrast(colors.focus, colors.panel),
    danger: 0,
    warning: 0,
  };
  for (const state of ['danger', 'warning'] as const) {
    const status = sample.locator('[data-state="' + state + '"]');
    await expect(status).toHaveCSS('color', rgb(colors[state]));
    const composed = await status.evaluate((node) => {
      const bg = getComputedStyle(node.parentElement!)
        .backgroundColor.match(/[.\d]+/gu)!
        .map(Number);
      const overlay = getComputedStyle(node)
        .backgroundColor.match(/[.\d]+/gu)!
        .map(Number);
      const alpha = overlay[3] ?? 1;
      return (
        '#' +
        bg
          .slice(0, 3)
          .map((value, index) =>
            Math.round(value * (1 - alpha) + overlay[index]! * alpha)
              .toString(16)
              .padStart(2, '0')
          )
          .join('')
      );
    });
    ratios[state] = paletteContrast(colors[state], composed);
    expect(ratios[state]).toBeGreaterThanOrEqual(4.5);
  }
  await field.press('Tab');
  await sample.locator('.palette-try').press('Shift+Tab');
  await expect(field).toHaveCSS('outline-color', rgb(colors.focus));
  await expect(field).toHaveCSS('outline-style', 'solid');
  return ratios;
}

async function checkPaletteMenu(page: Page, sample: Locator, theme: PaletteMode, info: TestInfo) {
  const button = sample.locator('[data-ui="shared.ui.glass-select"] button');
  await button.click();
  const menu = page.locator('[data-ui="shared.ui.glass-select.portal-surface"]');
  await expect(menu).toBeVisible();
  const mounted = await menu.elementHandle();
  const paint = async () => menu.evaluate((node) => getComputedStyle(node).backgroundImage);
  const previous = resolvePalette(theme, 'warm');
  await expect(menu).toHaveCSS('background-color', rgb(previous.panel));
  await expect(menu.getByRole('option').nth(1)).toHaveCSS('color', rgb(previous.text));
  // Warm and Nature share the same neutral surfaces. Switch through a distinct canvas
  // so a stale gradient is observable in both modes while the same menu stays open.
  const warm = await paint();
  expect(warm).toContain('linear-gradient');
  const standard = resolvePalette(theme, 'sniptale');
  await sample.locator('[data-palette-choice="sniptale"]').press('Enter');
  await expect(menu).toHaveCSS('background-color', rgb(standard.panel));
  await expect.poll(paint).not.toBe(warm);
  const old = await paint();
  expect(old).toContain('linear-gradient');
  await sample.locator('[data-palette-choice="nature"]').press('Enter');
  const next = resolvePalette(theme, 'nature');
  await expect(menu).toHaveAttribute('data-theme', theme);
  await expect(menu).toHaveCSS('background-color', rgb(next.panel));
  await expect.poll(paint).toBe(warm);
  expect(await paint()).not.toBe(old);
  expect(await paint()).toContain('linear-gradient');
  await expect(menu.getByRole('option').nth(1)).toHaveCSS('color', rgb(next.text));
  await expect
    .poll(() =>
      menu.evaluate((node) =>
        getComputedStyle(node).getPropertyValue('--sniptale-color-surface-panel').trim()
      )
    )
    .toBe(next.panel);
  await expect(page.locator('[data-token="--sniptale-color-accent"]')).toHaveText(next.accent);
  expect(await menu.evaluate((node, initial) => node === initial, mounted)).toBe(true);
  await page.screenshot({
    path: info.outputPath(theme + '-palette-menu.png'),
    fullPage: false,
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

async function checkAccentCorrection(sample: Locator, theme: PaletteMode, info: TestInfo) {
  const field = sample.getByRole('textbox');
  const current = resolvePalette(theme, 'nature');
  await field.fill('red');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill(current.panel);
  await expect(sample.locator('.palette-try')).toBeDisabled();
  await sample.locator('.palette-feedback button').click();
  const suggestion = await field.inputValue();
  await expect(sample.locator('.palette-try')).toHaveCSS('background-color', rgb(current.accent));
  await field.press('Enter');
  await expect(sample.locator('.palette-try')).toHaveCSS('background-color', rgb(suggestion));
  await checkPaletteSurfaces(sample, resolvePalette(theme, 'nature', { accent: suggestion }));
  await sample.screenshot({
    path: info.outputPath(theme + '-override.png'),
    animations: 'disabled',
  });
  await sample.locator('.palette-actions button:last-of-type').click();
  await expect(field).toHaveValue(current.accent);
  await expect(sample.locator('.palette-try')).toHaveCSS('background-color', rgb(current.accent));
}

export async function checkLocalPalettes(page: Page, info: TestInfo) {
  const surface = page.locator('[data-ui="design-system.theme-surface"]');
  const sample = surface.locator('[data-ui="design-system.palette-preview"]');
  const observations = [];
  for (const mode of ['light', 'dark'] as const) {
    await page.locator('[data-ui="design-system.theme-preview.' + mode + '"]').click();
    await expect(surface).toHaveAttribute('data-theme', mode);
    await expect(surface).toHaveAttribute('data-palette', 'sniptale');
    for (const family of PALETTE_FAMILIES) {
      const choice = sample.locator('[data-palette-choice="' + family + '"]');
      await choice.click();
      await page.mouse.move(2, 2);
      const colors = resolvePalette(mode, family);
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await expect(surface).toHaveCSS('background-color', rgb(colors.canvas));
      await expect(page.locator('[data-token="--sniptale-color-accent"]')).toHaveText(
        colors.accent
      );
      await expect(page.locator('[data-token="--sniptale-color-surface-panel"]')).toHaveText(
        colors.panel
      );
      const ratios = await checkPaletteSurfaces(sample, colors);
      observations.push({ mode, family, colors, ratios });
      await sample.screenshot({
        path: info.outputPath(mode + '-' + family + '.png'),
        animations: 'disabled',
      });
      await page.setViewportSize({ width: 1920, height: 900 });
      expect(await checkPaletteSurfaces(sample, colors)).toEqual(ratios);
      await sample.screenshot({
        path: info.outputPath(mode + '-' + family + '-wide.png'),
        animations: 'disabled',
      });
      await page.setViewportSize({ width: 1280, height: 560 });
    }
    await checkPaletteMenu(page, sample, mode, info);
    await checkAccentCorrection(sample, mode, info);
    await sample.getByRole('switch').click();
    await expect(sample.locator('.palette-tracks button').last()).toBeDisabled();
    await sample.getByRole('switch').click();
  }
  await writeFile(info.outputPath('contrast.json'), JSON.stringify(observations, null, 2));
  for (const width of [739, 740, 741]) {
    await page.setViewportSize({ width, height: 560 });
    expect(await sample.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
}
