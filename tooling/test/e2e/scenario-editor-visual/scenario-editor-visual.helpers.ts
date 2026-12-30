import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, type Browser, type Locator, type Page, type ViewportSize } from '@playwright/test';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import {
  applyHarnessBootstrap,
  SCENARIO_EDITOR_VISUAL_HARNESS_PATH,
} from '../extension-critical.helpers';

export const SCENARIO_VISUAL_THEMES = ['light', 'dark'] as const;
export const SCENARIO_VISUAL_LOCALES = ['ru', 'en'] as const;
export const SCENARIO_VISUAL_VIEWPORTS: Array<{ name: string; size: ViewportSize }> =
  PRIMARY_BROWSER_VIEWPORTS.map(({ name, size }) => ({ name, size: { ...size } }));

export function createPageIssueCollector(page: Page) {
  const issues: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') issues.push(message.text());
  });
  page.on('pageerror', (error) => issues.push(error.message));
  return { assertClean: () => expect(issues.splice(0)).toEqual([]) };
}

export async function openVisualHarness(
  page: Page,
  hostOrigin: string,
  theme: 'light' | 'dark',
  locale: 'ru' | 'en',
  viewport?: ViewportSize,
  stepId = 'compare',
  extraParams?: Record<string, string>
) {
  const url = new URL(`${hostOrigin}${SCENARIO_EDITOR_VISUAL_HARNESS_PATH}`);
  url.searchParams.set('projectId', `guide-${crypto.randomUUID()}`);
  url.searchParams.set('theme', theme);
  url.searchParams.set('locale', locale);
  url.searchParams.set('stepId', stepId);
  for (const [key, value] of Object.entries(extraParams ?? {})) url.searchParams.set(key, value);
  if (viewport) await page.setViewportSize(viewport);
  await applyHarnessBootstrap(page, { preserveMediaLibrary: true });
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main article')).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page
        .locator('main img')
        .evaluateAll(
          (images) =>
            images.length === 2 &&
            images.every(
              (image) =>
                image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
            )
        )
    )
    .toBe(true);
}

export function stateOption(scope: Locator | Page, label: string, value: boolean | string) {
  const name =
    typeof value === 'string' ? value : value ? /^(On|Включено)$/u : /^(Off|Выключено)$/u;
  return scope
    .getByRole('radiogroup', { name: label, exact: true })
    .getByRole('radio', { name, exact: true });
}

export async function openScenarioOutput(page: Page, name: string) {
  await page.locator('[data-primary-menu]').click();
  await page.locator('.guide-action-menu').getByRole('menuitem', { name, exact: true }).click();
}

/** Exercise native save, then open the exact UTF-8 bytes in an empty offline browser context. */
export async function inspectOfflineScenario(
  page: Page,
  browser: Browser,
  save: Locator,
  path: string,
  inspect: (offline: Page) => Promise<void>
) {
  await page.evaluate(() => {
    const chunks: Blob[] = [];
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async () => ({
        createWritable: async () =>
          new WritableStream<Uint8Array>({
            write(chunk) {
              chunks.push(new Blob([new Uint8Array(chunk)]));
            },
            close() {
              Object.defineProperty(window, 'savedScenarioFile', { value: new Blob(chunks) });
            },
          }),
      }),
    });
  });
  await save.click();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'savedScenarioFile') instanceof Blob))
    .toBe(true);
  const html = await page.evaluate(() => {
    const file: unknown = Reflect.get(window, 'savedScenarioFile');
    if (!(file instanceof Blob)) throw new Error('Missing scenario export.');
    return file.text();
  });
  expect(html).not.toContain('chrome-extension://');
  await writeFile(path, html);
  const context = await browser.newContext({ offline: true, viewport: page.viewportSize() });
  try {
    const offline = await context.newPage();
    const external: string[] = [];
    offline.on('request', (request) => {
      if (/^https?:/u.test(request.url())) external.push(request.url());
    });
    await offline.goto(pathToFileURL(path).href);
    await offline.evaluate(() => document.fonts.ready);
    await expect(offline.locator('meta[http-equiv]')).toHaveAttribute(
      'content',
      /font-src data:;/u
    );
    await inspect(offline);
    expect(external).toEqual([]);
  } finally {
    await context.close();
  }
}

/** Measure the same mixed-script phrase through the actual computed face on both surfaces. */
export async function scenarioFontWidth(element: Locator, id: string) {
  await expect
    .poll(() => element.evaluate((node) => getComputedStyle(node).fontFamily))
    .toContain('Sniptale-' + id);
  return element.evaluate(async (node, id) => {
    const phrase = 'Шрифт и Text';
    const font = `700 24px "Sniptale-${id}"`;
    const faces = await document.fonts.load(font, phrase);
    if (!faces.length || !faces.every((face) => face.status === 'loaded'))
      throw new Error('Document font did not load.');
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = `700 24px ${getComputedStyle(node).fontFamily}`;
    return canvas.measureText(phrase).width;
  }, id);
}
