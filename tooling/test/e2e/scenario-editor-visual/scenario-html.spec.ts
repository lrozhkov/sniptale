import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { test } from '../support/extension-fixture';
import { chooseAppearance } from './scenario-editor-visual.appearance-steps';
import {
  applyHarnessBootstrap,
  SCENARIO_EDITOR_VISUAL_HARNESS_PATH,
  SETTINGS_HARNESS_PATH,
} from '../extension-critical.helpers';
import {
  inspectOfflineScenario,
  openScenarioOutput,
  openVisualHarness,
  scenarioFontWidth,
  SCENARIO_VISUAL_VIEWPORTS,
} from './scenario-editor-visual.helpers';

// Compare the extension and the clean profile using the same Chromium text rasterizer.
test.use({ channel: 'chromium' });

test('uploaded library font requires embedding permission and opens offline', async ({
  page,
  hostOrigin,
  browser,
}, info) => {
  const size = { width: 1920, height: 900 };
  await openVisualHarness(page, hostOrigin, 'light', 'en', size);
  const settings = await page.context().newPage();
  await settings.setViewportSize(size);
  await applyHarnessBootstrap(settings, { preserveMediaLibrary: true });
  await settings.goto(`${hostOrigin}${SETTINGS_HARNESS_PATH}?section=fonts`);
  const file = 'packages/ui/src/styles/golos-ui/golos-ui-vf.woff2';
  await settings.locator('[data-ui="font-upload"]').setInputFiles(file);
  const rights = settings.locator('[data-ui="font-rights"]');
  await expect(rights).toBeEnabled();
  await page.bringToFront();
  await page
    .locator('.guide-page-header')
    .getByRole('button', { name: 'Appearance', exact: true })
    .click();
  const panel = page.locator('#guide-inspector-panel');
  await panel.getByRole('group', { name: 'Font', exact: true }).hover();
  await panel.locator('[data-ui="font-toggle"]').click();
  const option = page.locator('[data-ui="font-option"][data-font-id^="face-file-"]');
  await expect(page.locator('[data-font-id="face-golos"]')).toBeVisible();
  await expect(option).toHaveCount(0);
  await expect(page.locator('[data-font-id^="face-system-"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await settings.bringToFront();
  await rights.click();
  const dialog = settings.getByRole('dialog');
  await dialog.getByRole('radio', { name: /^(On|Включено)$/u }).click();
  await dialog
    .locator('textarea')
    .fill(await readFile('packages/ui/src/styles/golos-ui/LICENSE.txt', 'utf8'));
  await dialog.getByRole('button', { name: /^(Save|Сохранить)$/u }).click();
  await expect(rights).toContainText('HTML');
  await settings.close();
  await page.bringToFront();
  await panel.locator('[data-ui="font-trigger"]').click();
  await expect(option).toBeVisible();
  const id = (await option.getAttribute('data-font-id'))!;
  expect(id).toMatch(/^face-file-[a-f0-9]{64}$/u);
  await option.click();
  const title = page.locator('article#compare .guide-step-title');
  const width = await scenarioFontWidth(title, id);
  await panel.locator('[data-ui="font-trigger"]').hover();
  await panel.locator('[data-ui="font-toggle"]').click();
  const row = panel.locator('.sniptale-parameter-row:has(.sniptale-font-field)');
  await expect(row.locator('[data-parameter-label-accessory]')).toContainText('Golos');
  await expect(row.locator('[aria-pressed=true]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('custom-face-quick-mode.png'), fullPage: false });
  await expect(page.getByRole('status').first()).toHaveText('Saved');
  await openScenarioOutput(page, 'Export');
  await inspectOfflineScenario(
    page,
    browser,
    page.getByRole('button', { name: 'Save standalone HTML', exact: true }),
    info.outputPath('uploaded-guide.html'),
    async (offline) => {
      expect(
        await scenarioFontWidth(offline.locator('article#guide-item-compare h2'), id)
      ).toBeCloseTo(width);
      await expect(offline.locator('[data-guide-font-licenses]')).toContainText('Paratype');
      await offline.screenshot({ path: info.outputPath('uploaded-guide.png'), fullPage: false });
    }
  );
});

for (const { name, size } of SCENARIO_VISUAL_VIEWPORTS) {
  test(`guide library font survives reopening and offline export at ${name}`, async ({
    page,
    hostOrigin,
    browser,
  }, info) => {
    await openVisualHarness(page, hostOrigin, 'light', 'en', size);
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: 'Appearance', exact: true })
      .click();
    const panel = page.locator('#guide-inspector-panel');
    const quick = panel.getByRole('group', { name: 'Font', exact: true });
    const toggle = panel.locator('[data-ui="font-toggle"]');
    const initial = await quick.boundingBox();
    await quick.hover();
    await expect(toggle).toHaveCSS('opacity', '1');
    expect(await quick.boundingBox()).toEqual(initial);
    await toggle.click();
    const search = page.locator('[data-ui="font-search"]');
    await expect(search).toBeFocused();
    const menu = page.locator('[data-ui="font-menu"]');
    await expect(menu).toHaveCSS('width', '272px');
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(panel.locator('[data-ui="font-trigger"]')).toHaveCSS('height', '32px');
    await search.fill('Literata');
    await page.screenshot({ path: info.outputPath('guide-font-picker.png'), fullPage: false });
    await page.locator('[data-ui="font-option"][data-font-id="face-literata"]').click();
    await expect(panel.locator('[data-ui="font-trigger"]')).toContainText('Literata');
    const title = page.locator('article#compare .guide-step-title');
    const width = await scenarioFontWidth(title, 'face-literata');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    const reopened = new URL(SCENARIO_EDITOR_VISUAL_HARNESS_PATH, hostOrigin);
    reopened.searchParams.set('projectId', new URL(page.url()).searchParams.get('projectId')!);
    reopened.searchParams.set('stepId', 'compare');
    reopened.searchParams.set('skipSeed', '1');
    await page.goto(reopened.href);
    await expect(title).toBeVisible();
    await expect.poll(() => scenarioFontWidth(title, 'face-literata')).toBe(width);
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: 'Appearance', exact: true })
      .click();
    const restored = panel.locator('[data-ui="font-trigger"]');
    await expect(restored).toContainText('Literata');
    await expect(search).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('guide-font-field.png'), fullPage: false });
    await restored.hover();
    await toggle.click();
    await expect(quick.getByRole('button', { name: 'Serif', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await openScenarioOutput(page, 'Export');
    const reader = page.locator('.guide-read-document article#compare h2');
    expect(await scenarioFontWidth(reader, 'face-literata')).toBeCloseTo(width);
    await page.getByRole('button', { name: 'Print / PDF', exact: true }).click();
    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.guide-print article#compare h2');
    expect(await scenarioFontWidth(printed, 'face-literata')).toBeCloseTo(width);
    await page.pdf({ path: info.outputPath('guide-fonts.pdf'), preferCSSPageSize: true });
    await page.emulateMedia({ media: 'screen' });
    await page.getByRole('button', { name: 'Back to export', exact: true }).click();
    await inspectOfflineScenario(
      page,
      browser,
      page.getByRole('button', { name: 'Save standalone HTML', exact: true }),
      info.outputPath('guide-fonts.html'),
      async (offline) => {
        const exported = offline.locator('article#guide-item-compare h2');
        expect(await scenarioFontWidth(exported, 'face-literata')).toBeCloseTo(width);
        await expect(offline.locator('[data-guide-font-licenses]')).toContainText(/Literata/iu);
        await expect(offline.locator('.guide-reading-nav').first()).not.toHaveCSS(
          'font-family',
          /face-literata/u
        );
        await offline.screenshot({ path: info.outputPath('guide-offline.png'), fullPage: false });
        const open = offline.locator('[data-guide-open]').first();
        await open.locator('..').hover();
        await open.click();
        const caption = offline.locator('[data-guide-viewer] figcaption');
        await expect(caption).toBeVisible();
        expect(await scenarioFontWidth(caption, 'face-literata')).toBeCloseTo(width);
      }
    );
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`saves and opens a self-contained HTML guide in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 900 });
    const name = 'Инструкция <script>alert(1)</script>';
    await page.getByRole('textbox', { name: 'Scenario', exact: true }).fill(name);
    await page
      .locator('article#compare .guide-step-title')
      .fill(
        'A long step title that wraps across multiple lines while its number stays aligned with the first line'
      );
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: 'Appearance', exact: true })
      .click();
    const appearance = page.locator('#guide-inspector-panel');
    await chooseAppearance(appearance, 'Paper theme', theme === 'dark' ? 'Graphite' : 'Warm');
    await chooseAppearance(appearance, 'Number style', theme === 'dark' ? 'Plain' : 'Badge');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await openScenarioOutput(page, 'Export');
    await page.evaluate(() => {
      const chunks: Uint8Array[] = [];
      Object.defineProperty(window, 'showSaveFilePicker', {
        configurable: true,
        value: async () => ({
          createWritable: async () =>
            new WritableStream<Uint8Array>({
              write: (chunk) => {
                chunks.push(chunk);
              },
              close: () => {
                document.documentElement.dataset['fileClosed'] = 'true';
              },
            }),
        }),
      });
      Object.defineProperty(window, 'savedGuideHtml', {
        configurable: true,
        get: () => chunks.map((chunk) => new TextDecoder().decode(chunk)).join(''),
      });
    });
    await page.getByRole('button', { name: 'Save standalone HTML', exact: true }).click();
    await testInfo.attach(`reader-export-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await expect(page.locator('.guide-html-export [role=status]')).toHaveText('HTML saved');
    await expect(page.locator('html')).toHaveAttribute('data-file-closed', 'true');
    const html = await page.evaluate(() => {
      const value: unknown = Reflect.get(window, 'savedGuideHtml');
      if (typeof value !== 'string') throw new Error('Missing file');
      return value;
    });
    expect(html).not.toContain('SNIPTALE_ASSET_');
    await testInfo.attach(`standalone-${theme}.html`, {
      body: Buffer.from(html),
      contentType: 'text/html',
    });
    const external: string[] = [];
    const url = `${hostOrigin}/standalone-guide.html`;
    await page.route(url, (route) => route.fulfill({ body: html, contentType: 'text/html' }));
    page.on('request', (request) => {
      if (request.url() !== url && /^https?:/.test(request.url())) external.push(request.url());
    });
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.locator('script')).toHaveCount(1);
    await expect(page.locator('use')).toHaveCount(2);
    await expect(page.locator('defs image')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Open image', exact: true })).toHaveCount(2);
    const open = page.getByRole('button', { name: 'Open image', exact: true }).first();
    await open.locator('..').hover();
    await expect(open).toHaveCSS('opacity', '1');
    await open.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator('dialog img')
          .evaluate(
            (node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0
          )
      )
      .toBe(true);
    await page.getByRole('button', { name: '100%', exact: true }).click();
    await expect(page.locator('dialog')).toHaveAttribute('data-zoom', 'full');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('.guide-image-frame').first()).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(open).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() =>
        [...document.fonts].some(
          (font) =>
            font.family.replace(/["']/gu, '') === 'Sniptale Text' && font.status === 'loaded'
        )
      )
    ).toBe(true);
    expect(external).toEqual([]);
    const alignment = await page.locator('.guide-read-document > article').evaluateAll((articles) =>
      articles.map((article) => {
        const number = article.querySelector('header > span')!;
        const title = article.querySelector('header > h2')!;
        const badge = number.getBoundingClientRect();
        const heading = title.getBoundingClientRect();
        return Math.abs(
          badge.y +
            badge.height / 2 -
            heading.y -
            parseFloat(getComputedStyle(title).lineHeight) / 2
        );
      })
    );
    expect(Math.max(...alignment)).toBeLessThanOrEqual(1);
    const violation = await page.evaluate(async () => {
      const blocked = new Promise<string>((resolve) =>
        document.addEventListener(
          'securitypolicyviolation',
          (event) => resolve(event.violatedDirective),
          { once: true }
        )
      );
      const script = document.createElement('script');
      script.textContent = 'document.documentElement.dataset.injected = "yes"';
      document.body.append(script);
      return blocked;
    });
    expect(violation).toBe('script-src-elem');
    await expect(page.locator('html')).not.toHaveAttribute('data-injected');
    await expect(page.locator('.guide-document > article').first()).toHaveCSS(
      'color',
      theme === 'dark' ? 'rgb(243, 244, 246)' : 'rgb(48, 41, 31)'
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    await testInfo.attach(`standalone-screen-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await assertStaticImageGeometry(page);
  });
}

async function assertStaticImageGeometry(page: import('@playwright/test').Page) {
  const frame = page.locator('.guide-image-frame').first();
  for (const fit of ['contain', 'cover'] as const) {
    await frame.evaluate((node, fit) => {
      // Keep the original geometry comparison backdrop independent of authored paper contrast.
      node.setAttribute('style', 'width:200px;height:200px;aspect-ratio:1;background:white');
      const svg = node.querySelector('svg')!;
      svg.setAttribute('preserveAspectRatio', fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet');
      svg.style.translate = '10% 5%';
      svg.style.scale = '0.5';
    }, fit);
    const svgPixels = await frame.screenshot();
    await frame.evaluate(async (node, fit) => {
      const svg = node.querySelector('svg')!;
      const img = document.createElement('img');
      img.src = document.querySelector('defs image')!.getAttribute('href')!;
      img.style.cssText = `width:100%;height:100%;object-fit:${fit};translate:10% 5%;scale:0.5`;
      await img.decode();
      svg.style.display = 'none';
      node.append(img);
    }, fit);
    const reference = await frame.screenshot();
    const difference = await page.evaluate(
      async ({ first, second }) => {
        const pixels = async (data: string) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const a = await pixels(first);
        const b = await pixels(second);
        let total = 0;
        let large = 0;
        for (let i = 0; i < a.length; i++) {
          const delta = Math.abs(a[i]! - b[i]!);
          total += delta;
          if (delta > 16) large++;
        }
        return { mean: total / a.length, large: large / a.length };
      },
      { first: svgPixels.toString('base64'), second: reference.toString('base64') }
    );
    // SVG and replaced images can choose slightly different raster interpolation at text edges.
    expect(difference.mean).toBeLessThan(0.5);
    expect(difference.large).toBeLessThan(0.005);
    await frame.evaluate((node) => {
      node.querySelector('img')!.remove();
      node.querySelector('svg')!.style.display = '';
    });
  }
}
