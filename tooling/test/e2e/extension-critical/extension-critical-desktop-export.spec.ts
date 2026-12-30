import { expect, test } from '../support/extension-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { NativeRenderMessage } from '../../../../apps/extension/src/contracts/native-app/render';
import { renderOfferSchema } from '@sniptale/runtime-contracts/video/render-jobs';

// Model only the trusted background reply. The actual editor saves the project and checks the MP4.
test('Desktop export requires an explicit Gallery action for a supported saved composition', async ({
  page,
  extensionId,
}, info) => {
  const fixtures = 'packages/runtime-contracts/src/video/render-jobs/fixtures';
  const example = JSON.parse(await readFile(fixtures + '/examples.json', 'utf8'));
  const offer = renderOfferSchema.parse(example.offer);
  const input = 'tooling/test/e2e/fixtures/review-avc-aac.mp4';
  const hash = createHash('sha256')
    .update(await readFile(input))
    .digest('hex');
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[0].size);
  await page.addInitScript(
    ({ offer, hash }) => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      const key = crypto.randomUUID();
      let running = false;
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      Object.defineProperty(chrome.permissions, 'contains', {
        value: (
          permission: chrome.permissions.Permissions,
          callback: (granted: boolean) => void
        ) => {
          if (JSON.stringify(permission) !== JSON.stringify({ origins: ['http://127.0.0.1/*'] }))
            return contains(permission, callback);
          sessionStorage.setItem('permission', 'granted');
          callback(true);
        },
      });
      Object.defineProperty(chrome.permissions, 'request', {
        value: () => {
          // A second request for this host can leave Chrome waiting for another prompt.
          sessionStorage.setItem('permission', 'requested');
        },
      });
      Object.defineProperty(chrome.runtime, 'sendMessage', {
        value: (message: NativeRenderMessage, ...args: unknown[]) => {
          if (message.type !== 'NATIVE_APP_RENDER')
            return Reflect.apply(original, chrome.runtime, [message, ...args]);
          const { action } = message;
          if (action.op === 'check') {
            return original(message).then((reply: unknown) => {
              sessionStorage.setItem('round-trip', JSON.stringify(reply));
              return { success: true, offer };
            });
          }
          const pending = sessionStorage.getItem('prepared-delivery');
          if (pending && action.op === 'resume') {
            return Promise.resolve({
              success: true,
              view: { phase: 'verifying', key, progress: 1000, delivery: JSON.parse(pending) },
            });
          }
          if (action.op === 'confirm') {
            sessionStorage.setItem('verification', String(action.accepted));
            sessionStorage.removeItem('prepared-delivery');
            return Promise.resolve({
              success: true,
              view: { phase: 'saved', key, progress: 1000, outputId: crypto.randomUUID() },
            });
          }
          if (action.op === 'start') {
            if (action.sha256 !== hash || action.target.revision < 1 || running)
              return Promise.resolve({ success: false, error: 'stale' });
            running = true;
            sessionStorage.setItem('submission', 'accepted');
          }
          if (action.op === 'cancel' && action.key === key) {
            running = false;
            return Promise.resolve({
              success: true,
              view: { phase: 'cancelled', key, progress: 10 },
            });
          }
          return Promise.resolve(
            running
              ? { success: true, view: { phase: 'running', key, progress: 10 } }
              : { success: true }
          );
        },
      });
    },
    { offer, hash }
  );
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
  await page.locator('input[type="file"][multiple]').first().setInputFiles(input);
  const item = page
    .locator('[data-gallery-keyboard-id]')
    .getByRole('button', { name: 'review-avc-aac.mp4', exact: true })
    .first();
  await item.click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
  await review
    .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
    .click();
  await review.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
  await review.locator('[data-inspector-tab-motion="presentation"] [role="tab"]').click();
  const edges = review.locator('[data-ui="gallery.videoReview.presentationInspector"]');
  const none = edges.getByRole('button', {
    name: label('gallery.videoReview.presentationNoEffect'),
    exact: true,
  });
  await none.click();
  await expect(edges).toHaveAttribute('aria-busy', 'false');
  await edges.getByRole('tab', { name: label('gallery.videoReview.presentationOutro') }).click();
  await none.click();
  await expect(edges).toHaveAttribute('aria-busy', 'false');
  await review
    .locator('[data-review-header-track="composition"] [data-review-track-select]')
    .click();
  await review.locator('[data-inspector-tab-motion="sequence-background"] [role="tab"]').click();
  const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
  await inspector
    .getByRole('button', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
    .click();
  await inspector.locator('[data-ui="shared.ui.color-selector.value-trigger"]').first().click();
  const hex = inspector.getByRole('textbox', { name: /· HEX$/u }).first();
  await hex.fill('203040');
  await hex.press('Enter');
  await review.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
  const section = review.locator('[data-ui="gallery.videoReview.desktop"]');
  const submit = section.getByRole('button', { name: label('gallery.videoReview.desktop.start') });
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => sessionStorage.getItem('permission'))).toBe('granted');
  for (const { name, size } of [
    ...PRIMARY_BROWSER_VIEWPORTS,
    { name: '1024x560', size: { width: 1024, height: 560 } },
  ]) {
    await page.setViewportSize(size);
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    expect(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({
      path: info.outputPath('desktop-profile-' + name + '.png'),
      fullPage: false,
    });
  }
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[0].size);
  await submit.click();
  await expect(section.locator('[data-desktop-render="running"]')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('permission'))).toBe('granted');
  expect(await page.evaluate(() => sessionStorage.getItem('submission'))).toBe('accepted');
  expect(await page.evaluate(() => sessionStorage.getItem('round-trip'))).toBe('{"success":true}');
  await section
    .getByRole('button', { name: label('gallery.videoReview.cancelExport'), exact: true })
    .click();
  await expect(section.locator('[data-desktop-render="cancelled"]')).toBeVisible();

  // An installed Windows pair can supply its actual result from the synthetic source above.
  const path = process.env.SNIPTALE_DESKTOP_RENDER_SAMPLE;
  if (!path) return;
  const file = await readFile(path);
  const sha256 = createHash('sha256').update(file).digest('hex');
  await page.evaluate(
    async ({ base64, sha256 }) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const assetId = crypto.randomUUID();
      const root = await navigator.storage.getDirectory();
      const assets = await root.getDirectoryHandle('sniptale-assets');
      const objects = await assets.getDirectoryHandle('objects');
      const target = await objects.getFileHandle(assetId, { create: true });
      const output = await target.createWritable();
      await output.write(bytes);
      await output.close();
      sessionStorage.setItem(
        'prepared-delivery',
        JSON.stringify({
          token: crypto.randomUUID(),
          assetId,
          receipt: {
            container: 'mp4',
            video: 'avc',
            audio: 'aac',
            bytes: bytes.length,
            sha256,
            width: 160,
            height: 90,
            durationUs: 12_000_000,
            audioReencoded: true,
            videoReencoded: true,
          },
        })
      );
    },
    { base64: file.toString('base64'), sha256 }
  );
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[1].size);
  await page.reload();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('verification'))).toBe('true');
});
