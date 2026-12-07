import type { Page, TestInfo } from '@playwright/test';
import { expect } from '../support/extension-fixture';
import type { BrowserContext } from '@playwright/test';
import {
  dragSimplify,
  waitForSimplify,
  readSimplifyStripes,
  readSimplifyGlyph,
} from './extension-critical-simplify-pixels.helpers';

export type SimplifyNativeMode = 'drawing' | 'crop' | 'video-recording';

export async function grantNativeSimplifyCapture(popup: Page) {
  await popup.evaluate(() => {
    const grant = document.createElement('button');
    grant.textContent = 'Grant Simplify capture proof';
    grant.onclick = async () => {
      grant.dataset['granted'] = String(
        await chrome.permissions.request({ origins: ['<all_urls>'] })
      );
    };
    document.body.append(grant);
  });
  const grant = popup.getByRole('button', {
    name: 'Grant Simplify capture proof',
    exact: true,
  });
  await grant.click();
  await expect(grant).toHaveAttribute('data-granted', 'true');
  await popup.evaluate(async () => {
    const stored = await chrome.storage.sync.get('sniptale_settings');
    const current: unknown = stored['sniptale_settings'];
    await chrome.storage.sync.set({
      sniptale_settings: {
        ...(typeof current === 'object' && current !== null ? current : {}),
        captureAction: 'edit',
      },
    });
  });
}

export async function prepareNativeSimplifySource(
  page: Page,
  mode: SimplifyNativeMode,
  prepareContent?: () => Promise<void>
) {
  await page.bringToFront();
  await page.evaluate(() => {
    const target = document.createElement('section');
    target.id = 'simplify-source-proof';
    target.style.cssText = [
      'position:fixed;left:450px;top:180px;width:340px;height:160px;',
      'background:#f4f7fa;color:#173b63;font:24px/28px sans-serif;',
      'white-space:pre;padding:16px;z-index:1',
    ].join('');
    target.textContent = 'Account settings\nContact details\nSave your changes';
    document.body.append(target);
  });
  await prepareContent?.();
  await page.locator('[data-ui="content.toolbar.mode-selector-button"]').click();
  await page
    .locator(`[data-ui="content.toolbar.mode-option.${mode === 'crop' ? 'drawing' : mode}"]`)
    .click();
  if (mode === 'crop') await selectSimplifyCrop(page);
}

async function selectSimplifyCrop(page: Page) {
  if (!(await page.locator('[data-ui="content.toolbar.timer-button"]').count())) {
    await page.locator('[data-ui="content.toolbar.settings-button"]').click();
    await page.locator('[data-ui="content.toolbar.settings.show-hidden-buttons"]').click();
    const compact = page.getByRole('menuitemradio', {
      name: /^(?:Compact menu view|Компактный вид меню)/u,
    });
    if ((await compact.getAttribute('aria-checked')) !== 'true') await compact.click();
    await page.keyboard.press('Escape');
  }
  await page.locator('[data-ui="content.toolbar.timer-button"]').click();
  await page
    .locator('[data-ui="content.toolbar.timer-menu"]')
    .getByRole('menuitemradio', { name: /^(?:No delay|Без задержки)(?:\s|$)/u })
    .click();
  await page.locator('[data-ui="content.toolbar.capture-selection-button"]').click();
  await dragSimplify(page, { x: 400, y: 150 }, { x: 900, y: 390 });
  if (
    (await page.locator('.sniptale-selection-toolbar').getAttribute('data-crop-mode')) !== 'drawing'
  )
    await page.locator('[data-ui="content.crop.mode.drawing"]').click();
  await expect(page.locator('.sniptale-selection-toolbar')).toHaveAttribute(
    'data-crop-mode',
    'drawing'
  );
}

export async function drawNativeAutomaticSimplify(
  page: Page,
  mode: SimplifyNativeMode,
  info: TestInfo
) {
  const scope = nativeDrawingScope(page, mode);
  await scope.locator('[data-ui="content.toolbar.drawing.simplify"]').click();
  const automaticControl = page.locator(
    '[data-ui="content.toolbar.drawing-options.simplify.automatic"]'
  );
  if ((await automaticControl.getAttribute('aria-pressed')) !== 'true')
    await automaticControl.click();
  await page.locator('[data-ui="content.toolbar.drawing-options.simplify.content-text"]').click();
  await page.locator('[data-ui="content.toolbar.drawing-options.simplify.thickness-0.5"]').click();
  const colorToggle = page.locator('[data-ui="content.toolbar.drawing-options.simplify.color"]');
  if ((await colorToggle.getAttribute('aria-pressed')) === 'true') await colorToggle.click();

  const roi = { x: 460, y: 190, width: 320, height: 120 };
  const beforePixels = await page.screenshot({
    path: info.outputPath(`${mode}-source-region.png`),
    clip: roi,
    fullPage: false,
  });
  const probe = { x: roi.x + 12, y: roi.y + 12, width: 90, height: 30 };
  const beforeProbe = await page.screenshot({ clip: probe, fullPage: false });
  await page.mouse.move(460, 190);
  await page.mouse.down();
  await page.mouse.move(780, 310, { steps: 5 });
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]')).toBeVisible();
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]')).toHaveCSS(
    'backdrop-filter',
    'blur(2px)'
  );
  const privateRaster = page.locator('[data-ui="content.drawing.simplify-private"]');
  if (mode === 'video-recording') {
    await expect(privateRaster).toHaveCSS('border-style', 'none');
  } else {
    await expect(privateRaster).toHaveCSS('border-style', 'dashed');
    await expect(privateRaster).toHaveCSS('border-color', 'rgb(37, 99, 235)');
  }
  await page.locator('[data-ui="content.drawing.simplify-private"]').evaluate((node) => {
    const root = node.getRootNode() as ShadowRoot | Document;
    const state = {
      samples: [] as { covered: boolean; present: boolean; capturing: boolean; pending: boolean }[],
      active: true,
    };
    (window as typeof window & { __simplifyFrames?: typeof state }).__simplifyFrames = state;
    const sample = () => {
      if (!state.active) return;
      const mask = root.querySelector<HTMLElement>('[data-ui="content.drawing.simplify-private"]');
      const style = mask && getComputedStyle(mask);
      const capturing =
        root instanceof ShadowRoot
          ? root.host.classList.contains('sniptale-capture-ui-hidden')
          : document.body.classList.contains('sniptale-capture-ui-hidden');
      state.samples.push({
        present: Boolean(mask && mask.getBoundingClientRect().width > 0),
        capturing,
        covered: Boolean(
          mask &&
          style &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          mask.getBoundingClientRect().width > 0
        ),
        pending: mask?.getAttribute('data-simplify-pending') === 'true',
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  const draftPixels = await page.screenshot({ clip: probe, fullPage: false });
  expect(draftPixels.equals(beforeProbe)).toBe(false);
  await page.screenshot({ path: info.outputPath(`${mode}-draft.png`), fullPage: false });
  await page.mouse.up();
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]')).toBeVisible();
  const releasePixels = await page.screenshot({ clip: probe, fullPage: false });
  expect(releasePixels.equals(beforeProbe)).toBe(false);
  await page.screenshot({ path: info.outputPath(`${mode}-release.png`), fullPage: false });
  await waitForSimplify(page);
  await expect(privateRaster).not.toHaveAttribute('data-simplify-pending', 'true');
  await expect(privateRaster).toHaveCSS('backdrop-filter', 'none');
  const frames = await page.evaluate(() => {
    const state = (
      window as typeof window & {
        __simplifyFrames?: {
          samples: { covered: boolean; present: boolean; capturing: boolean; pending: boolean }[];
          active: boolean;
        };
      }
    ).__simplifyFrames;
    if (!state) throw new Error('Simplify frame observation missing');
    state.active = false;
    return state.samples;
  });
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((frame) => frame.present && (frame.covered || frame.capturing))).toBe(true);
  expect(frames.some((frame) => frame.pending)).toBe(true);
  return beforePixels;
}

export async function assertNativeAutomaticRaster(
  page: Page,
  mode: SimplifyNativeMode,
  beforePixels: Buffer,
  info: TestInfo
) {
  const roi = { x: 460, y: 190, width: 320, height: 120 };
  const raster = page.locator('[data-ui="content.drawing.simplify-private"]');
  expect(
    await raster.evaluate(
      (node) => node.shadowRoot === null && !node.querySelector('img,canvas,[src],[href]')
    )
  ).toBe(true);
  await expect(page.locator('#simplify-source-proof')).toHaveText(
    'Account settings\nContact details\nSave your changes'
  );
  await expect(page.locator('#simplify-source-proof')).toHaveCSS(
    'background-color',
    'rgb(244, 247, 250)'
  );
  await expect
    .poll(async () => (await page.screenshot({ clip: roi, fullPage: false })).equals(beforePixels))
    .toBe(false);
  const afterPixels = await page.screenshot({
    path: info.outputPath(`${mode}-automatic-region.png`),
    clip: roi,
    fullPage: false,
  });
  const pixelProof = await page.evaluate(
    async ({ encoded, original }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Pixel proof canvas missing');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      const source = new Image();
      source.src = `data:image/png;base64,${original}`;
      await source.decode();
      context.drawImage(source, 0, 0);
      const previous = context.getImageData(0, 0, image.width, image.height).data;
      let background = 0,
        changed = 0,
        originalColoredInk = 0,
        retainedColoredInk = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const x = (index / 4) % image.width;
        const y = Math.floor(index / (4 * image.width));
        if (x >= 8 && x < image.width - 8 && y >= 8 && y < image.height - 8) {
          // This fixture has saturated blue text; neutral Simplify bars must replace
          // it. A changed/blurred screenshot is not sufficient acceptance evidence.
          if (
            Math.max(previous[index]!, previous[index + 1]!, previous[index + 2]!) -
              Math.min(previous[index]!, previous[index + 1]!, previous[index + 2]!) >
            40
          )
            originalColoredInk++;
          if (
            Math.max(pixels[index]!, pixels[index + 1]!, pixels[index + 2]!) -
              Math.min(pixels[index]!, pixels[index + 1]!, pixels[index + 2]!) >
            40
          )
            retainedColoredInk++;
        }

        if (
          Math.abs(pixels[index]! - previous[index]!) > 8 ||
          Math.abs(pixels[index + 1]! - previous[index + 1]!) > 8 ||
          Math.abs(pixels[index + 2]! - previous[index + 2]!) > 8
        )
          changed++;

        if (
          Math.abs(pixels[index]! - 244) <= 6 &&
          Math.abs(pixels[index + 1]! - 247) <= 6 &&
          Math.abs(pixels[index + 2]! - 250) <= 6
        )
          background++;
      }
      return {
        originalColoredInk,
        retainedColoredInk,
        backgroundRatio: background / (image.width * image.height),
        changedRatio: changed / (image.width * image.height),
      };
    },
    { encoded: afterPixels.toString('base64'), original: beforePixels.toString('base64') }
  );
  expect(pixelProof.originalColoredInk).toBeGreaterThan(100);
  expect(
    pixelProof.retainedColoredInk,
    'Source text must be replaced by neutral bars, not merely blurred'
  ).toBe(0);
  expect(
    pixelProof.backgroundRatio,
    'Automatic Simplify must retain the source background at the requested CSS region'
  ).toBeGreaterThan(0.65);
  expect(
    pixelProof.changedRatio,
    'Automatic Simplify must replace source ink beyond selection handles'
  ).toBeGreaterThan(0.03);
}

export async function assertNativeAutomaticResize(
  page: Page,
  mode: SimplifyNativeMode,
  info: TestInfo
) {
  const scope = nativeDrawingScope(page, mode);
  const raster = page.locator('[data-ui="content.drawing.simplify-private"]');
  let initialStripes: number[] = [];
  await expect
    .poll(async () => {
      initialStripes = await readSimplifyStripes(page);
      return Math.min(...initialStripes);
    })
    .toBeGreaterThan(80);
  await page.screenshot({
    path: info.outputPath(`${mode}-automatic.png`),
    fullPage: false,
    animations: 'disabled',
  });
  await scope.locator('[data-ui="content.toolbar.drawing.select"]').click();
  await page.mouse.click(540, 240);
  const beforeResize = await raster.boundingBox();
  if (!beforeResize) throw new Error('Automatic mask missing before resize');
  await page.mouse.move(780, 250);
  await page.mouse.down();
  await page.mouse.move(820, 250, { steps: 6 });
  await page.screenshot({
    path: info.outputPath(`${mode}-automatic-resize-drag.png`),
    fullPage: false,
  });
  await page.mouse.up();
  await waitForSimplify(page);
  await expect
    .poll(async () => (await raster.boundingBox())?.width ?? 0)
    .toBeGreaterThan(beforeResize.width + 30);
  await expect
    .poll(async () => {
      const resized = await readSimplifyStripes(page);
      return Math.max(...resized.map((width, index) => Math.abs(width - initialStripes[index]!)));
    }, 'Resized automatic masks must recompute original stripe widths instead of stretching them')
    .toBeLessThanOrEqual(2);
  await page.screenshot({
    path: info.outputPath(`${mode}-automatic-resized.png`),
    fullPage: false,
    animations: 'disabled',
  });
}

export async function assertNativeManualMove(page: Page, mode: SimplifyNativeMode, info: TestInfo) {
  const scope = nativeDrawingScope(page, mode);
  const raster = page.locator('[data-ui="content.drawing.simplify-private"]');
  await page.locator('[data-ui="content.toolbar.drawing-options.simplify.automatic"]').click();
  await page.locator('[data-ui="content.toolbar.drawing-options.simplify.manual-image"]').click();
  await waitForSimplify(page);
  const colorToggle = page.locator('[data-ui="content.toolbar.drawing-options.simplify.color"]');
  if ((await colorToggle.getAttribute('aria-pressed')) !== 'true') await colorToggle.click();
  await page
    .locator('[data-ui="content.toolbar.drawing-options.quick-colors"] button[title="#ff7f50"]')
    .click();
  await waitForSimplify(page);
  await scope.locator('[data-ui="content.toolbar.drawing.select"]').click();
  const beforeMove = await raster.boundingBox();
  if (!beforeMove) throw new Error('Accepted Simplify raster missing');
  await dragSimplify(page, { x: 540, y: 240 }, { x: 565, y: 255 });
  await waitForSimplify(page);
  await expect.poll(async () => (await raster.boundingBox())?.x).not.toBe(beforeMove.x);
  if (mode !== 'video-recording') {
    if (mode === 'crop') await page.locator('[data-ui="content.crop.undo"]').click();
    else await page.keyboard.press('Control+z');
    await expect.poll(async () => (await raster.boundingBox())?.x).toBe(beforeMove.x);
    if (mode === 'crop') await page.locator('[data-ui="content.crop.redo"]').click();
    else await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await raster.boundingBox())?.x).not.toBe(beforeMove.x);
  }
  await page.screenshot({
    path: info.outputPath(`${mode}-manual-moved.png`),
    fullPage: false,
  });
}

export async function assertNativeManualResize(
  page: Page,
  mode: SimplifyNativeMode,
  info: TestInfo
) {
  const raster = page.locator('[data-ui="content.drawing.simplify-private"]');
  await page.mouse.click(540, 240);
  const manualBefore = await raster.boundingBox();
  if (!manualBefore) throw new Error('Manual image missing before resize');
  let beforeGlyph = { count: 0, width: 0, height: 0, fillFraction: 0 };
  await expect
    .poll(async () => {
      beforeGlyph = await readSimplifyGlyph(page, manualBefore);
      return (
        beforeGlyph.count > 0 &&
        beforeGlyph.fillFraction > 0.85 &&
        beforeGlyph.width <= 34 &&
        beforeGlyph.height <= 34
      );
    }, 'Large ManualImage tile must contain a capped glyph')
    .toBe(true);
  await page.screenshot({
    path: info.outputPath(`${mode}-manual-before-resize.png`),
    fullPage: false,
    animations: 'disabled',
  });
  const handle = {
    x: manualBefore.x + manualBefore.width,
    y: manualBefore.y + manualBefore.height / 2,
  };
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, handle.y, { steps: 6 });
  const manualDuring = await raster.boundingBox();
  if (!manualDuring) throw new Error('Manual resize preview missing');
  expect(
    (await readSimplifyGlyph(page, manualDuring)).count,
    'ManualImage resize preview must keep only flat fill'
  ).toBe(0);
  await page.screenshot({
    path: info.outputPath(`${mode}-manual-resize-drag.png`),
    fullPage: false,
    animations: 'disabled',
  });
  await page.mouse.up();
  await waitForSimplify(page);
  await expect
    .poll(async () => (await raster.boundingBox())?.width ?? 0)
    .toBeGreaterThan(manualBefore.width + 110);
  await expect
    .poll(async () => {
      const bounds = await raster.boundingBox();
      if (!bounds) return Infinity;
      const glyph = await readSimplifyGlyph(page, bounds);
      if (!glyph.count || glyph.fillFraction <= 0.85) return Infinity;
      return Math.max(
        Math.abs(glyph.width - beforeGlyph.width),
        Math.abs(glyph.height - beforeGlyph.height)
      );
    }, 'Width-only ManualImage resize must preserve actual glyph width and height')
    .toBeLessThanOrEqual(2);
  await page.screenshot({
    path: info.outputPath(`${mode}-manual-resized.png`),
    fullPage: false,
    animations: 'disabled',
  });
}

export async function captureSimplifyToEditor(
  context: BrowserContext,
  page: Page,
  mode: SimplifyNativeMode
) {
  let opened: Promise<Page>;
  if (mode === 'crop') {
    await page.locator('.sniptale-selection-capture-menu-trigger').click();
    opened = context.waitForEvent('page', { timeout: 15_000 });
    await page.locator('[data-ui="content.selection.capture-action-option.edit"]').click();
  } else {
    if (!(await page.locator('[data-ui="content.toolbar.capture-visible-button"]').count())) {
      await page.locator('[data-ui="content.toolbar.settings-button"]').click();
      await page.locator('[data-ui="content.toolbar.settings.show-hidden-buttons"]').click();
      const compact = page.getByRole('menuitemradio', {
        name: /^(?:Compact menu view|Компактный вид меню)/u,
      });
      if ((await compact.getAttribute('aria-checked')) !== 'true') await compact.click();
      await page.keyboard.press('Escape');
    }
    await page.locator('[data-ui="content.toolbar.capture-visible-settings-button"]').click();
    opened = context.waitForEvent('page', { timeout: 15_000 });
    await page.locator('[data-ui="content.toolbar.capture-visible-action.edit"]').click();
  }
  return opened;
}

function nativeDrawingScope(page: Page, mode: SimplifyNativeMode) {
  return mode === 'crop'
    ? page.locator('[data-ui="content.crop.drawing-slot"]')
    : page.locator('[data-ui="content.toolbar.root"]');
}

async function prepareNestedSimplifySource(page: Page) {
  await page.evaluate(() => {
    for (const child of Array.from(document.body.children))
      if (child instanceof HTMLElement && !child.shadowRoot) child.style.display = 'none';
    Object.assign(document.documentElement.style, { overflow: 'hidden', height: '100%' });
    Object.assign(document.body.style, {
      overflow: 'hidden',
      height: '100%',
      margin: '0',
      padding: '0',
    });
    const fixture = document.createElement('div');
    fixture.style.cssText = 'position:fixed;inset:0;background:white;z-index:1';
    const header = document.createElement('div');
    header.style.cssText =
      'position:absolute;left:420px;top:104px;width:700px;height:60px;background:white;' +
      'color:#173b63;font:24px/32px sans-serif';
    const title = document.createElement('div');
    title.textContent = 'Account settings';
    title.style.cssText = 'position:absolute;left:40px;top:8px';
    const button = document.createElement('button');
    button.textContent = 'Apply changes';
    button.style.cssText =
      'position:absolute;left:420px;top:8px;width:160px;height:40px;border:0;background:#1b68b3;' +
      'color:white;font:18px sans-serif';
    header.append(title, button);
    const scroll = document.createElement('div');
    scroll.id = 'simplify-internal-scroll-proof';
    scroll.style.cssText =
      'position:absolute;left:60px;top:180px;width:calc(100% - 120px);height:calc(100% - 200px);' +
      'overflow:auto;background:#f4f7fa';
    const content = document.createElement('div');
    content.style.cssText = 'height:3000px;position:relative';
    for (const top of [60, 340, 620, 900]) {
      const text = document.createElement('div');
      text.textContent = 'Contact information';
      text.style.cssText = `position:absolute;left:400px;top:${top}px;font:24px/32px sans-serif;color:#173b63`;
      content.append(text);
    }
    scroll.append(content);
    fixture.append(header, scroll);
    document.body.append(fixture);
    scroll.scrollTop = 160;
  });
  await page.locator('[data-ui="content.toolbar.mode-selector-button"]').click();
  await page.locator('[data-ui="content.toolbar.mode-option.drawing"]').click();
  await page.locator('[data-ui="content.toolbar.drawing.simplify"]').click();
  const automatic = page.locator('[data-ui="content.toolbar.drawing-options.simplify.automatic"]');
  if ((await automatic.getAttribute('aria-pressed')) !== 'true') await automatic.click();
  await page.locator('[data-ui="content.toolbar.drawing-options.simplify.content-text"]').click();
  const color = page.locator('[data-ui="content.toolbar.drawing-options.simplify.color"]');
  if ((await color.getAttribute('aria-pressed')) === 'true') await color.click();
}

async function sampleNativeSimplifyInk(
  page: Page,
  clip: { x: number; y: number; width: number; height: number }
) {
  const png = await page.screenshot({ clip, fullPage: false, animations: 'disabled' });
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Pixel proof context unavailable');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let blue = 0,
      gray = 0,
      variation = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const pixel = i / 4;
      if (pixel % image.width > 0) variation += Math.abs(pixels[i]! - pixels[i - 4]!);
      if (pixel >= image.width) variation += Math.abs(pixels[i]! - pixels[i - image.width * 4]!);
      const r = pixels[i]!,
        g = pixels[i + 1]!,
        b = pixels[i + 2]!;
      if (r < 100 && b - r > 40 && g - r > 15) blue++;
      if (r >= 100 && r <= 220 && Math.max(r, g, b) - Math.min(r, g, b) <= 45) gray++;
    }
    return { blue, gray, variation: variation / (pixels.length / 4) };
  }, png.toString('base64'));
}

async function waitForNativeSimplifyCount(page: Page, count: number) {
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]')).toHaveCount(count);
  await expect(page.locator('[data-ui="content.drawing.simplify-pending"]')).toHaveCount(0);
  await expect(page.locator('[data-ui="content.drawing.simplify-feedback"]')).toHaveCount(0);
}

export async function assertNativeNestedScrollSimplify(page: Page, info: TestInfo) {
  page.setDefaultTimeout(15_000);
  await prepareNestedSimplifySource(page);
  const word = { x: 464, y: 116, width: 230, height: 30 };
  const button = { x: 850, y: 120, width: 140, height: 26 };
  const original = await sampleNativeSimplifyInk(page, word);
  const originalButton = await sampleNativeSimplifyInk(page, button);
  expect(original.blue).toBeGreaterThan(100);
  await dragSimplify(page, { x: 450, y: 108 }, { x: 1000, y: 160 });
  await waitForNativeSimplifyCount(page, 1);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, word)).blue)
    .toBeLessThan(original.blue * 0.1);
  expect((await sampleNativeSimplifyInk(page, word)).gray).toBeGreaterThan(100);
  const headerMask = page.locator('[data-ui="content.drawing.simplify-private"]').first();
  const beforeScroll = await headerMask.boundingBox();
  if (!beforeScroll) throw new Error('Header mask unavailable');
  const scroll = page.locator('#simplify-internal-scroll-proof');
  await scroll.evaluate((node) => {
    node.scrollTop = 240;
  });
  await expect.poll(async () => (await headerMask.boundingBox())?.y).toBeCloseTo(beforeScroll.y, 0);
  await page.locator('[data-ui="content.toolbar.drawing.select"]').click();
  await page.mouse.click(540, 135);
  await dragSimplify(page, { x: 1000, y: 134 }, { x: 1020, y: 134 });
  await waitForNativeSimplifyCount(page, 1);
  await expect
    .poll(async () => (await headerMask.boundingBox())?.width ?? 0)
    .toBeGreaterThan(beforeScroll.width + 15);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, button)).blue)
    .toBeGreaterThan(originalButton.blue * 0.6);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, word)).gray)
    .toBeGreaterThan(100);
  await page.screenshot({ path: info.outputPath('nested-header-resized.png'), fullPage: false });
  await page.locator('[data-ui="content.toolbar.drawing.simplify"]').click();
  const body = { x: 464, y: 280, width: 250, height: 30 };
  const originalBody = await sampleNativeSimplifyInk(page, body);
  expect(originalBody.blue).toBeGreaterThan(100);
  await page.mouse.move(450, 268);
  await page.mouse.down();
  await page.mouse.move(800, 330, { steps: 8 });
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]').last()).toBeVisible();
  const previewBody = await sampleNativeSimplifyInk(page, body);
  expect(previewBody.variation).toBeLessThan(originalBody.variation * 0.8);
  await page.screenshot({ path: info.outputPath('nested-new-area-blur.png'), fullPage: false });
  await page.mouse.up();
  await waitForNativeSimplifyCount(page, 2);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, body)).blue)
    .toBeLessThan(originalBody.blue * 0.1);
  await scroll.evaluate((node) => {
    node.scrollTop = 440;
  });
  await expect.poll(async () => (await headerMask.boundingBox())?.y).toBeCloseTo(beforeScroll.y, 0);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, button)).blue)
    .toBeGreaterThan(originalButton.blue * 0.6);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, word)).gray)
    .toBeGreaterThan(100);
  await page.screenshot({
    path: info.outputPath('nested-body-clipped-header-fixed.png'),
    fullPage: false,
  });
  const nextBody = { x: 464, y: 362, width: 250, height: 30 };
  const nextOriginal = await sampleNativeSimplifyInk(page, nextBody);
  expect(nextOriginal.blue).toBeGreaterThan(100);
  await dragSimplify(page, { x: 450, y: 350 }, { x: 800, y: 412 });
  await waitForNativeSimplifyCount(page, 3);
  expect((await sampleNativeSimplifyInk(page, nextBody)).blue).toBeLessThan(
    nextOriginal.blue * 0.1
  );
  await page.screenshot({
    path: info.outputPath('new-region-after-stopped-nested-scroll.png'),
    fullPage: false,
  });
}

interface RepeatedSimplifyToolbarFrame {
  capturing: boolean;
  width: number;
  height: number;
  pair: boolean;
  samePair: boolean;
  sameActions: boolean;
  pairVisible: boolean;
  disabled: boolean;
  pending: boolean;
}

export async function assertNativeRepeatedSimplifyToolbar(
  page: Page,
  info: TestInfo,
  mode: 'drawing' | 'crop' = 'drawing'
) {
  await prepareNativeSimplifySource(
    page,
    mode,
    mode === 'crop'
      ? () =>
          page.evaluate(() => {
            const source = document.createElement('div');
            source.style.cssText =
              'position:fixed;left:805px;top:195px;width:90px;height:125px;' +
              'background:white;color:#173b63;font:18px/25px sans-serif;z-index:1';
            source.textContent = 'Second region';
            document.body.append(source);
          })
      : undefined
  );
  await drawNativeAutomaticSimplify(page, mode, info);
  const pair = page.locator('[data-ui="content.toolbar.drawing-options.pair"]');
  await expect(pair).toBeVisible();
  const actions = pair.locator('[data-ui="drawing.selection.actions"]');
  const reveal = actions.locator('[data-ui="drawing.selection.actions.reveal"]');
  const remove = actions.locator('[data-ui="drawing.selection.actions.delete"]');
  const deselect = actions.locator('[data-ui="content.toolbar.drawing-options.deselect"]');
  await reveal.click();
  await expect(reveal).toHaveAttribute('aria-expanded', 'true');
  const trigger = nativeDrawingScope(page, mode).locator(
    '[data-ui="content.toolbar.drawing.simplify"]'
  );
  await trigger.evaluate((button) => {
    const root = button.getRootNode();
    if (!(root instanceof ShadowRoot)) throw new Error('Content UI root unavailable');
    const pairSelector = '[data-ui="content.toolbar.drawing-options.pair"]';
    const actionsSelector = '[data-ui="drawing.selection.actions"]';
    const originalPair = root.querySelector(pairSelector);
    const originalActions = originalPair?.querySelector(actionsSelector);
    if (!originalPair || !originalActions) throw new Error('Selection toolbar unavailable');
    const state = { active: true, frames: [] as RepeatedSimplifyToolbarFrame[] };
    (
      window as typeof window & { __repeatedSimplifyToolbar?: typeof state }
    ).__repeatedSimplifyToolbar = state;
    const record = () => {
      if (!state.active) return;
      const toolbar = button.closest('.sniptale-toolbar, .sniptale-selection-toolbar');
      const bounds = toolbar?.getBoundingClientRect();
      const currentPair = root.querySelector(pairSelector);
      const currentActions = currentPair?.querySelector(actionsSelector);
      const commands = currentActions?.querySelectorAll<HTMLButtonElement>(
        'button:not([data-ui="drawing.selection.actions.reveal"])'
      );
      state.frames.push({
        capturing: root.host.classList.contains('sniptale-capture-ui-hidden'),
        width: bounds?.width ?? 0,
        height: bounds?.height ?? 0,
        pair: Boolean(currentPair),
        samePair: currentPair === originalPair,
        sameActions: currentActions === originalActions,
        pairVisible: Boolean(
          currentPair &&
          currentPair.getBoundingClientRect().width > 0 &&
          getComputedStyle(currentPair).visibility !== 'hidden'
        ),
        disabled: Boolean(commands?.length && [...commands].every((command) => command.disabled)),
        pending: Boolean(root.querySelector('[data-ui="content.drawing.simplify-pending"]')),
      });
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await page.mouse.move(820, 200);
  await page.mouse.down();
  try {
    await page.mouse.move(mode === 'crop' ? 885 : 1050, 320, { steps: 8 });
    await expect(pair).toHaveCount(1);
    await expect(pair).toBeVisible();
    await expect(trigger).toBeVisible();
    await expect(pair.locator('.sniptale-drawing-options-popover')).toHaveCount(2);
    await expect(reveal).toHaveAttribute('aria-expanded', 'true');
    await expect(remove).toBeDisabled();
    await expect(deselect).toBeDisabled();
    await page.screenshot({
      path: info.outputPath('repeated-new-area-toolbar.png'),
      fullPage: false,
    });
  } finally {
    await page.mouse.up();
  }
  await waitForNativeSimplifyCount(page, 2);
  const frames = await page.evaluate(() => {
    const state = (
      window as typeof window & {
        __repeatedSimplifyToolbar?: { active: boolean; frames: RepeatedSimplifyToolbarFrame[] };
      }
    ).__repeatedSimplifyToolbar;
    if (!state) throw new Error('Toolbar samples unavailable');
    state.active = false;
    return state.frames;
  });
  const concealed = frames.filter((frame) => frame.capturing);
  if (mode === 'drawing') expect(concealed.length).toBeGreaterThan(0);
  expect(concealed.every((frame) => frame.width > 0 && frame.height > 0)).toBe(true);
  expect(frames.every((frame) => frame.pair && frame.samePair && frame.sameActions)).toBe(true);
  expect(frames.every((frame) => frame.capturing || frame.pairVisible)).toBe(true);
  const pending = frames.filter((frame) => frame.pending);
  expect(pending.length).toBeGreaterThan(0);
  expect(pending.every((frame) => frame.disabled)).toBe(true);
  await expect(pair).toBeVisible();
  await expect(reveal).toHaveAttribute('aria-expanded', 'true');
  await expect(remove).toBeEnabled();
  await expect(deselect).toBeEnabled();
  const panels = await pair.locator('.sniptale-drawing-options-popover').all();
  expect(panels).toHaveLength(2);
  const first = await panels[0]!.boundingBox(),
    second = await panels[1]!.boundingBox();
  if (!first || !second) throw new Error('Selected toolbar panels unavailable');
  expect(Math.abs(second.x - first.x - first.width - 8)).toBeLessThanOrEqual(1);
  expect(Math.abs(second.y - first.y)).toBeLessThanOrEqual(1);
  await info.attach('repeated-simplify-toolbar-frames.json', {
    body: JSON.stringify(frames, null, 2),
    contentType: 'application/json',
  });
  await page.screenshot({
    path: info.outputPath('repeated-selected-toolbar.png'),
    fullPage: false,
  });
}

export async function assertNativeSimplifyAfterStoppedScroll(page: Page, info: TestInfo) {
  await page.evaluate(() => {
    document.body.style.minHeight = '3000px';
    document.documentElement.style.scrollBehavior = 'auto';
    const target = document.createElement('section');
    target.style.cssText =
      'position:absolute;left:450px;top:960px;width:340px;height:120px;padding:16px;' +
      'background:#f4f7fa;color:#173b63;font:24px/28px sans-serif;white-space:pre;z-index:1';
    target.textContent = 'Fresh viewport source\nCaptured after scrolling';
    document.body.append(target);
  });
  await assertNativeRepeatedSimplifyToolbar(page, info);
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
  const region = { x: 464, y: 376, width: 250, height: 50 };
  const original = await sampleNativeSimplifyInk(page, region);
  expect(original.blue).toBeGreaterThan(100);
  await dragSimplify(page, { x: 460, y: 370 }, { x: 790, y: 470 });
  await waitForNativeSimplifyCount(page, 3);
  await expect
    .poll(async () => (await sampleNativeSimplifyInk(page, region)).blue)
    .toBeLessThan(original.blue * 0.1);
  await page.screenshot({
    path: info.outputPath('new-region-after-stopped-scroll.png'),
    fullPage: false,
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator('[data-ui="content.drawing.simplify-private"]')).toHaveCount(3);
  expect(
    (await sampleNativeSimplifyInk(page, { x: 472, y: 202, width: 240, height: 100 })).gray
  ).toBeGreaterThan(100);
  await page.screenshot({
    path: info.outputPath('prior-regions-preserved-after-return.png'),
    fullPage: false,
  });
}
