import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { test, expect } from '../support/extension-fixture';

const VIEWPORT = { width: 1280, height: 720 };
const CASES = [
  { locale: 'ru', theme: 'light' },
  { locale: 'en', theme: 'dark' },
] as const;

for (const [name, path] of [
  ['image', '/apps/extension/src/editor/index.html'],
  ['video', '/apps/extension/src/video-editor/index.html'],
  ['scenario', '/apps/extension/src/scenario-editor/index.html'],
] as const) {
  for (const appearance of CASES) {
    const action =
      name === 'video' ? 'opens and cancels video selection' : 'starts and creates at HD';
    test(
      `${name} editor ${action} in ${appearance.locale}/${appearance.theme}`,
      { tag: `@release-${name}-${appearance.locale}-${appearance.theme}` },
      async ({ page, extensionId }, testInfo) => {
        const viewport =
          appearance.locale === 'ru' ? PRIMARY_BROWSER_VIEWPORTS[0] : PRIMARY_BROWSER_VIEWPORTS[1];
        await page.setViewportSize(name === 'video' ? viewport.size : VIEWPORT);
        await page.goto(`chrome-extension://${extensionId}${path}`);
        await page.evaluate(async ({ locale, theme }) => {
          await chrome.storage.local.set({
            'sniptale-locale-preference': locale,
            'sniptale-theme-preference': theme,
          });
          localStorage.setItem('sniptale-locale-preference', locale);
          localStorage.setItem('sniptale-theme-preference', theme);
        }, appearance);
        await page.reload();
        await expect(page.locator('[data-ui="editor.start"]')).toBeVisible();
        await expect(page.locator('[data-ui="editor.start"] button').first()).toBeVisible();
        await expect(page.locator('[data-ui="editor.start"] button').nth(1)).toBeVisible();
        await expect(page.locator('[data-ui="editor.start"] h1')).toBeVisible();
        if (name === 'video') {
          const start = page.locator('[data-ui="editor.start"]');
          await expect(start.locator('h1')).toHaveText(
            translate('gallery.videoReview.editorTitle', appearance.locale)
          );
          await expect(page.locator('[data-ui="editor.start.project"]')).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ path: testInfo.outputPath('start.png'), fullPage: false });
          await start
            .getByRole('button', {
              name: translate('gallery.videoReview.startChooseVideo', appearance.locale),
            })
            .click();
          const picker = page.locator('[data-ui="video.start.picker"]');
          await expect(picker).toBeVisible();
          await page.screenshot({
            path: testInfo.outputPath('picker.png'),
            fullPage: false,
            animations: 'disabled',
          });
          await page.keyboard.press('Escape');
          await expect(picker).toBeHidden();
          await expect(start).toBeVisible();
          await expect(page.locator('[data-ui="gallery.videoReview.dialog"]')).toHaveCount(0);
          await start
            .getByRole('button', {
              name: translate('gallery.videoReview.startChooseVideo', appearance.locale),
            })
            .click();
          await picker
            .locator('input[type=file]')
            .setInputFiles('tooling/test/e2e/fixtures/review-vp9-opus.webm');
          const advanced = page.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]');
          // Worker profiles retain imports from previous starts.
          const copy = picker.getByRole('button', {
            name: translate('gallery.videoReview.startImportCopy', appearance.locale),
            exact: true,
          });
          await expect(advanced.or(copy)).toBeVisible();
          if (await copy.isVisible()) await copy.click();
          await advanced.click();
          const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
          await expect(dialog.locator('canvas[data-preview-front=true]').first()).toBeVisible();
          await expect(page.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
          return;
        }
        await testInfo.attach(`${name}-${appearance.locale}-${appearance.theme}-hd`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        if (name === 'image') {
          await expect(page.locator('[data-ui="editor.page.root"]')).toBeVisible();
          await expect(page.locator('[data-ui="editor.canvas.layer"]')).toBeAttached();
        }
        if (name === 'scenario') await expect(page.locator('.guide-page-header')).toHaveCount(0);
        await page.locator('[data-ui="editor.start"] button').first().click();
        if (name === 'scenario') {
          const guideChoice = page.getByRole('button', {
            name: translate('scenario.editor.referenceMode', appearance.locale),
          });
          await expect(guideChoice).toBeVisible();
          await guideChoice.click();
        }
        await expect(page.locator('[data-ui="editor.start"]')).toHaveCount(0);
      }
    );
  }
}

test(
  'scenario recent project reopens from the start page',
  { tag: '@release-scenario-reopen' },
  async ({ page, extensionId }) => {
    const path = '/apps/extension/src/scenario-editor/index.html';
    await page.setViewportSize(VIEWPORT);
    await page.goto(`chrome-extension://${extensionId}${path}`);
    await expect(page.locator('[data-ui="editor.start"]')).toBeVisible();
    await page.locator('[data-ui="editor.start"] button').first().click();
    const guideChoice = page.locator('button[aria-describedby="scenario-create-guide"]');
    await expect(guideChoice).toBeVisible();
    await guideChoice.click();
    await expect(page.locator('[data-ui="editor.start"]')).toHaveCount(0);
    await expect(page).toHaveURL((url) => Boolean(url.searchParams.get('projectId')));
    const projectId = new URL(page.url()).searchParams.get('projectId');
    await page.goto(`chrome-extension://${extensionId}${path}`);
    const recent = page.locator('[data-ui="editor.start.project"]').first();
    await expect(recent).toBeVisible();
    await recent.click();
    await expect(page.locator('[data-ui="editor.start"]')).toHaveCount(0);
    await expect(page).toHaveURL((url) => url.searchParams.get('projectId') === projectId);
  }
);

test('video editor recovers from a retired link and scrolls below minimum width', async ({
  page,
  extensionId,
}, info) => {
  const path = `chrome-extension://${extensionId}/apps/extension/src/video-editor/index.html`;
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[0].size);
  await page.goto(path + '?project=old');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('[data-ui="editor.start"]')).toHaveCount(0);
  await page.getByRole('button').click();
  await expect(page).toHaveURL(path);
  const surface = page.locator('.sniptale-compact-workspace').first();
  const start = page.locator('[data-ui="editor.start"]');
  await expect(start).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1279, 1280, 1281, 1130]) {
    await page.setViewportSize({ width, height: 560 });
    const right = await surface.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
      return node.scrollLeft;
    });
    expect(right).toBe(Math.max(0, 1280 - width));
    await expect(start.locator('button').last()).toBeInViewport();
    await page.screenshot({ path: info.outputPath('start-' + width + '.png'), fullPage: false });
  }
});
