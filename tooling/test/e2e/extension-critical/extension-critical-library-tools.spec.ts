import type { Locator } from '@playwright/test';
import {
  triggerExtensionAction,
  evaluateInTarget,
  sendRuntimeMessageInTarget,
} from '../support/recording-action';
import { test, expect } from '../support/extension-fixture';
import { withViewer } from './web-snapshot-viewer-design.spec.fixture';
import { resolveBrowserViewport } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';

test.use({ actionTimeout: 12_000 });
test.setTimeout(120_000);

async function editorWake(control: Locator) {
  return control.evaluate(() =>
    chrome.runtime.sendMessage({
      type: 'SYNC_PRODUCT_COMMAND',
      requestId: crypto.randomUUID(),
      command: { kind: 'checkpoint-wake' },
      __sniptaleRuntimeFreshness: { issuedAtEpochMs: Date.now(), nonce: crypto.randomUUID() },
    })
  );
}

const selector = {
  dialog: '[data-ui="gallery.libraryPage.dialog"]',
  enter: '[data-ui="gallery.libraryPage.enter"]',
  tab: '[data-ui="gallery.libraryPage.newTab"]',
  back: '[data-ui="library.page.back"]',
  close: '[data-ui="library.page.close"]',
  preview: '[data-ui="gallery.preview.surface"]',
  title: '[data-ui="editor.floating.document-bar.title"]',
  card: '[data-gallery-keyboard-id]',
};

test('Library saves a new image project, returns to preview, then opens the saved project in either host', async ({
  page,
  context,
  extensionId,
}, info) => {
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 450;
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#385555';
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.fillStyle = '#ecb18e';
    paint.beginPath();
    paint.arc(400, 225, 125, 0, Math.PI * 2);
    paint.fill();
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const name = 'library-original.png';
  await page
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles({
      name,
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
  const original = page.getByRole('button', { name, exact: true }).first();
  await original.click();
  const preview = page.locator(selector.preview);
  await expect(preview).toBeVisible();
  const count = context.pages().length;
  await preview.locator(selector.enter).click();
  const dialog = page.locator(selector.dialog);
  const editor = dialog.frameLocator('iframe');
  await expect(editor.locator(selector.title)).toBeVisible();
  expect(context.pages()).toHaveLength(count);
  expect(await dialog.boundingBox()).toEqual({ x: 0, y: 0, ...resolveBrowserViewport() });
  await expect(preview).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  const updated = 'Library amber project';
  await editor.locator(selector.title).click();
  const input = editor.locator('input:focus');
  await input.fill(updated);
  await input.press('Enter');
  await expect(editor.locator(selector.title)).toHaveText(updated);
  await page.screenshot({ path: info.outputPath('library-image.png'), fullPage: false });
  await expect(editorWake(editor.locator(selector.back))).resolves.toMatchObject({
    success: true,
    result: { kind: 'checkpoint-woken' },
  });
  await editor.locator(selector.back).click();
  await expect(dialog).toBeHidden();
  await expect(preview).toBeVisible();
  await preview.locator(selector.enter).click();
  await preview
    .getByRole('button', { name: new RegExp(updated) })
    .first()
    .click();
  await expect(editor.locator(selector.title)).toHaveText(updated);
  await editor.locator(selector.close).click();
  await expect(dialog).toBeHidden();
  await expect(preview).toBeHidden();
  const card = page.locator(selector.card).filter({ hasText: updated });
  await card.hover();
  await expect(card.locator(selector.enter).locator('../..')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: info.outputPath('library-list.png'), fullPage: false });
  const opening = context.waitForEvent('page');
  await card.locator(selector.tab).click();
  const tab = await opening;
  try {
    await expect(tab.locator(selector.title)).toHaveText(updated);
    await expect(tab.locator(selector.close)).toHaveCount(0);
    await expect(tab.locator('[data-ui="gallery.page.root"]')).toHaveCount(0);
    await expect(dialog).toBeHidden();
  } finally {
    await tab.close();
  }
  await page.bringToFront();
  await page.setViewportSize({ width: 1152, height: 560 });
  await page.locator('[data-ui="gallery.header.view-mode"] button').first().click();
  const search = page.locator('[data-ui="gallery.header.search"] input');
  await search.fill('amber');
  await search.press('Enter');
  await expect(page.locator(selector.card)).toHaveCount(1);
  await card.locator('[role="cell"] button[aria-pressed]').first().click();
  await expect(card).toHaveAttribute('data-selected', 'true');
  await card.hover();
  await expect(card.locator(selector.enter).locator('../..')).toHaveCSS('opacity', '1');
  const listWidth = () => card.evaluate((node) => node.closest('.gallery-list')!.clientWidth);
  const chromeWidth = 1152 - (await listWidth());
  for (const width of [901, 900, 899, 601, 600, 599]) {
    await page.setViewportSize({ width: chromeWidth + width, height: 560 });
    await expect.poll(listWidth).toBe(width);
    await card.hover();
    await expect(card.locator(selector.enter)).toBeInViewport({ ratio: 1 });
    await expect(card.locator(selector.tab)).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize({ width: 1152, height: 560 });
  await card.hover();
  await expect(card.locator(selector.enter)).toBeInViewport({ ratio: 1 });
  await expect(card.locator(selector.tab)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('library-row.png'), fullPage: false });
  await card.locator(selector.enter).click();
  await expect(editor.locator(selector.title)).toHaveText(updated);
  await expect(editor.locator(selector.back)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('library-narrow.png'), fullPage: false });
  await editor.locator(selector.close).click();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-selected', 'true');
  await expect(search).toHaveValue('amber');
  await expect
    .poll(() => card.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
});

test('Library hosts the isolated archive and keeps a close action when its toolbar is collapsed', async ({
  page,
  context,
  extensionId,
  hostOrigin,
}, info) => {
  const viewport = resolveBrowserViewport();
  const locale = viewport.width === 1280 ? 'ru' : 'en';
  const theme = locale === 'ru' ? 'dark' : 'light';
  await withViewer(
    context,
    extensionId,
    hostOrigin,
    { viewport, locale, theme },
    info,
    async ({ viewer, snapshotId }) => {
      await expect(viewer.locator(selector.close)).toHaveCount(0);
      await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
      await page.bringToFront();
      const card = page.locator(`[data-gallery-keyboard-id="${snapshotId}"]`);
      await card.hover();
      await card.locator(selector.enter).click();
      const dialog = page.locator(selector.dialog);
      const archive = dialog.frameLocator('iframe');
      const document = archive.frameLocator('iframe').first();
      await expect(document.locator('#authored-text')).toBeVisible();
      await expect(archive.locator('iframe').first()).toHaveAttribute(
        'sandbox',
        'allow-same-origin'
      );
      await expect(archive.locator(selector.back)).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('library-archive.png'), fullPage: false });
      for (const key of ['assetsMode', 'visualMode', 'staticDocumentMode'] as const) {
        const mode = archive.getByRole('tab', {
          name: translate(`webSnapshotViewer.app.${key}`, locale),
          exact: true,
        });
        await mode.click();
        await expect(mode).toHaveAttribute('aria-selected', 'true');
      }
      await expect(document.locator('#authored-text')).toBeVisible();
      const tabId = await page.evaluate(async () => (await chrome.tabs.getCurrent())?.id);
      expect(tabId).toBeDefined();
      const popup = await triggerExtensionAction(context, extensionId, page);
      try {
        const result = await sendRuntimeMessageInTarget(context, popup, {
          type: 'ENABLE_SCREENSHOT_MODE',
          tabId,
        });
        expect(result).toMatchObject({ success: true });
      } finally {
        await evaluateInTarget(context, popup, 'window.close()').catch(() => undefined);
      }
      await expect(archive.locator('[data-ui="content.toolbar.root"]')).toBeVisible();
      await expect(page.locator('[data-ui="content.toolbar.root"]')).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath('library-archive-preparation.png'),
        fullPage: false,
      });
      await archive
        .getByRole('button', { name: translate('webSnapshotViewer.app.collapseToolbar', locale) })
        .click();
      await expect(
        archive.getByRole('button', {
          name: translate('webSnapshotViewer.app.expandToolbar', locale),
        })
      ).toBeVisible();
      await archive.locator(selector.close).click();
      await expect(dialog).toBeHidden();
      await card.hover();
      const opening = context.waitForEvent('page');
      await card.locator(selector.tab).click();
      const standalone = await opening;
      try {
        await expect(
          standalone.frameLocator('iframe').first().locator('#authored-text')
        ).toBeVisible();
        await expect(standalone.locator(selector.close)).toHaveCount(0);
      } finally {
        await standalone.close();
      }
    }
  );
});
test('Library keeps the guide open across image editing and saves before returning to the list', async ({
  page,
  context,
  extensionId,
}, info) => {
  const base = `chrome-extension://${extensionId}/apps/extension/src`;
  await page.goto(`${base}/scenario-editor/index.html`);
  await page.getByRole('button', { name: /^(New project|Новый проект)$/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(Guide|Руководство)$/ })
    .click();
  await expect(page).toHaveURL(/[?&]projectId=/);
  const projectId = new URL(page.url()).searchParams.get('projectId');
  if (!projectId) throw new Error('Missing scenario project ID');
  const title = `Guide ${projectId.slice(0, 8)}`;
  const updated = `Updated instructions ${projectId.slice(0, 8)}`;
  const titleSelector = '.guide-page-header .guide-project-name input';
  const saved = page.locator('.guide-page-header [role="status"]').first();
  await expect(page.locator('[data-ui="library.page.navigation"]')).toHaveCount(0);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#305680';
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.fillStyle = '#ffdb95';
    paint.fillRect(90, 72, 460, 216);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page.locator('.guide-document-empty input[type="file"]').setInputFiles({
    name: 'instructions.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await expect(page.locator('.guide-image-frame img')).toBeVisible();
  await page.locator(titleSelector).fill(title);
  await page.locator(titleSelector).press('Tab');
  await expect(saved).toHaveText(/^(Saved|Сохранено)$/);
  await page.goto(`${base}/gallery/index.html`);
  const cards = page.locator('[data-gallery-keyboard-id]');
  const original = cards.filter({ hasText: title });
  await original.hover();
  const tabCount = context.pages().length;
  await original.locator('[data-ui="gallery.libraryPage.enter"]').click();
  const dialog = page.locator('[data-ui="gallery.libraryPage.dialog"]');
  const guide = dialog.frameLocator('iframe');
  await expect(guide.locator(titleSelector)).toHaveValue(title);
  await expect(guide.locator('[data-ui="library.page.back"]')).toHaveCount(0);
  expect(context.pages()).toHaveLength(tabCount);
  const step = guide.locator('article > header .guide-step-title');
  const stepTitle = 'Open the settings panel';
  await step.fill(stepTitle);
  const image = guide.locator('figure.guide-image-surface');
  const launch = image.locator('[data-edit-image]');
  const nested = guide.frameLocator('.guide-image-editor iframe');
  const apply = nested.locator('[data-ui="editor.floating.document-bar.apply-scenario-button"]');
  await image.click();
  await launch.click();
  await expect(apply).toBeEnabled();
  await expect(editorWake(apply)).resolves.toMatchObject({ success: false });
  await expect(nested.locator('[data-ui="library.page.navigation"]')).toHaveCount(0);
  await nested.locator('[data-ui="editor.floating.document-bar.cancel-scenario-button"]').click();
  await expect(launch).toBeFocused();
  await expect(step).toHaveValue(stepTitle);
  await image.click();
  await launch.click();
  await expect(apply).toBeEnabled();
  await nested.locator('[data-ui="editor.floating.tool-rail.pencil"]').click();
  const canvas = await nested.locator('canvas.upper-canvas').boundingBox();
  if (!canvas) throw new Error('Missing nested image canvas');
  await page.mouse.move(canvas.x + canvas.width * 0.44, canvas.y + canvas.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * 0.56, canvas.y + canvas.height * 0.56, {
    steps: 8,
  });
  await page.mouse.up();
  await page.screenshot({ path: info.outputPath('library-guide-image.png'), fullPage: false });
  await apply.click();
  await expect(guide.locator('.guide-image-editor')).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expect(step).toHaveValue(stepTitle);
  await expect(guide.locator(titleSelector)).toHaveValue(title);
  await page.screenshot({ path: info.outputPath('library-guide.png'), fullPage: false });
  await expect(editorWake(guide.locator(selector.close))).resolves.toMatchObject({ success: true });
  if (resolveBrowserViewport().width === 1280) {
    const viewport = guide.locator('.guide-editor-viewport');
    for (const width of [1281, 1280, 1279, 1152]) {
      await page.setViewportSize({ width, height: 560 });
      await expect(guide.locator(selector.close)).toBeInViewport();
      await expect
        .poll(() => viewport.evaluate((node) => node.scrollWidth > node.clientWidth))
        .toBe(width < 1280);
    }
    await viewport.evaluate((node) => node.scrollTo({ left: node.scrollWidth }));
    await expect.poll(() => viewport.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await viewport.evaluate((node) => node.scrollTo({ left: 0 }));
    await expect(guide.locator(selector.close)).toBeInViewport();
    await page.screenshot({ path: info.outputPath('library-guide-narrow.png'), fullPage: false });
    await page.setViewportSize(resolveBrowserViewport());
  }
  await guide.locator(titleSelector).fill(updated);
  await guide.locator('[data-ui="library.page.close"]').click();
  await expect(dialog).toBeHidden();
  await expect(original).toHaveCount(0);
  const changed = cards.filter({ hasText: updated });
  await changed.hover();
  const opening = context.waitForEvent('page');
  await changed.locator('[data-ui="gallery.libraryPage.newTab"]').click();
  const standalone = await opening;
  try {
    await expect(standalone.locator(titleSelector)).toHaveValue(updated);
    expect(new URL(standalone.url()).searchParams.get('projectId')).toBe(projectId);
    await expect(standalone.locator('article > header .guide-step-title')).toHaveValue(stepTitle);
    await expect(standalone.locator('.guide-image-frame img')).toBeVisible();
    await expect(standalone.locator('[data-ui="library.page.navigation"]')).toHaveCount(0);
    await expect(dialog).toBeHidden();
    await expect(changed).toBeVisible();
  } finally {
    await standalone.close();
  }
});
