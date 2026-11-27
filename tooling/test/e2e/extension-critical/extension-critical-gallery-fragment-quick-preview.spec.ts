import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { closeExtensionBrowser, launchExtensionBrowser } from '../support/extension-browser-launch';
import { startHostServer } from '../support/host-server';
import {
  clickReviewExport,
  recordingCount,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';

const modalSelector = 'dialog[data-ui="gallery.videoReview.quickPreview"]';
const parentSelector = '[data-ui="gallery.videoReview.dialog"]';
type LabelKey = Parameters<typeof translate>[0];

async function openReview(page: Page, origin: string, locale: 'ru' | 'en') {
  const theme = locale === 'ru' ? 'dark' : 'light';
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
  });
  await page.goto(origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  return page.locator(parentSelector);
}

async function selectFragment(page: Page, review: Locator, start: number, end: number) {
  const timePlane = review.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = timePlane.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  const duration = Number(await timePlane.getAttribute('aria-valuemax'));
  const x = (time: number) => box.x + (box.width * time) / duration;
  await page.mouse.move(x(start), box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x(end), box.y + 12, { steps: 8 });
  await page.mouse.up();
}

async function decodeArtifact(data: Uint8Array<ArrayBuffer>) {
  const input = new Input({ source: new BlobSource(new Blob([data])), formats: ALL_FORMATS });
  try {
    expect(await input.getDurationFromMetadata()).toBeCloseTo(2, 1);
    expect(await input.getPrimaryVideoTrack()).not.toBeNull();
    expect(await input.getPrimaryAudioTrack()).not.toBeNull();
  } finally {
    input.dispose();
  }
}

async function checkPreviewWidth(page: Page, preview: Locator) {
  const box = (await preview.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
  expect(box.y + box.height).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) + 1);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width);
}

for (const variant of PRIMARY_BROWSER_VIEWPORTS) {
  test(`plays the produced fragment and only downloads on explicit action at ${variant.name}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(variant.size);
    const locale = variant.size.width === 1920 ? 'ru' : 'en';
    const label = (key: LabelKey) => translate(key, locale);
    const host = await startHostServer();
    try {
      const review = await openReview(page, host.origin, locale);
      const toolbar = review.locator('[data-ui="gallery.videoReview.toolbar"]');
      const trigger = toolbar.getByRole('button', {
        name: label('gallery.videoReview.quickPreviewSelection'),
        exact: true,
      });
      await expect(trigger).toBeDisabled();
      await expect(
        toolbar.getByRole('button', {
          name: label('gallery.videoReview.downloadSelection'),
          exact: true,
        })
      ).toHaveCount(0);
      await selectFragment(page, review, 2, 5);
      await expect(trigger).toBeEnabled();

      const downloads: string[] = [];
      page.on('download', (download) => downloads.push(download.suggestedFilename()));
      await trigger.click();
      const preview = page.locator(modalSelector);
      await expect(preview).toBeVisible();
      const video = preview.locator('video');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).readyState))
        .toBeGreaterThanOrEqual(2);
      const outputUrl = await video.getAttribute('src');
      expect(outputUrl).toMatch(/^blob:/);
      expect(downloads).toEqual([]);
      expect(await recordingCount(page)).toBe(1);
      await expect
        .poll(() =>
          page.evaluate(() =>
            navigator.locks.request(
              'sniptale:persistence:privacy-erasure:transition',
              { mode: 'exclusive', ifAvailable: true },
              (lock) => !!lock
            )
          )
        )
        .toBe(true);

      await preview.focus();
      await page.keyboard.press('Space');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime))
        .toBeGreaterThan(0.1);
      await page.keyboard.press('Space');
      await expect
        .poll(() => video.evaluate((node) => (node as HTMLVideoElement).paused))
        .toBe(true);
      expect(
        await review
          .locator('video')
          .first()
          .evaluate((node) => (node as HTMLVideoElement).paused)
      ).toBe(true);
      await checkPreviewWidth(page, preview);
      await page.screenshot({ path: info.outputPath('quick-preview-ready.png'), fullPage: false });

      const expand = preview.getByRole('button', {
        name: label('videoEditor.stage.enterFullscreen'),
        exact: true,
      });
      await expand.click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
      await expect(video).toHaveAttribute('src', outputUrl!);
      await page.screenshot({
        path: info.outputPath('quick-preview-fullscreen.png'),
        fullPage: false,
      });
      await page.keyboard.press('Escape');
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
      await expect(preview).toBeVisible();
      await expect(video).toHaveAttribute('src', outputUrl!);

      const renderedHash = await video.evaluate(async (node) => {
        const response = await fetch((node as HTMLVideoElement).currentSrc);
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        return Array.from(new Uint8Array(digest), (value) =>
          value.toString(16).padStart(2, '0')
        ).join('');
      });
      const downloadButton = preview.getByRole('button', {
        name: label('gallery.videoReview.quickPreviewDownload'),
        exact: true,
      });
      const downloading = page.waitForEvent('download');
      await downloadButton.click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(/_fragment-2\.000-4\.000\.webm$/);
      await page.keyboard.press('Escape');
      await expect(preview).toHaveCount(0);
      await expect(review).toBeVisible();
      await expect(trigger).toBeFocused();
      const bytes = Uint8Array.from(await readFile(await download.path()));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(renderedHash);
      await decodeArtifact(bytes);
      expect(downloads).toHaveLength(1);

      const direct = page.waitForEvent('download');
      await clickReviewExport(
        (key) => review.getByRole('button', { name: label(key), exact: true }),
        'gallery.videoReview.exportSelection'
      );
      expect((await direct).suggestedFilename()).toMatch(/_fragment-2\.000-4\.000\.webm$/);
      await expect(preview).toHaveCount(0);
      expect(downloads).toHaveLength(2);
      expect(await recordingCount(page)).toBe(1);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function installPreviewStreamGate(page: Page) {
  await page.evaluate(() => {
    const openStream = File.prototype.stream;
    File.prototype.stream = function () {
      const fileStream = openStream.call(this);
      if (!this.name.includes('_fragment-') || !document.body.hasAttribute('data-preview-arm')) {
        return fileStream;
      }
      document.body.removeAttribute('data-preview-arm');
      let waiting = true;
      return fileStream.pipeThrough(
        new TransformStream({
          async transform(chunk, controller) {
            if (waiting) {
              waiting = false;
              document.body.setAttribute('data-preview-held', 'true');
              await new Promise<void>((resolve, reject) => {
                window.addEventListener(
                  'release-quick-preview',
                  () => {
                    document.body.removeAttribute('data-preview-held');
                    if (document.body.hasAttribute('data-preview-render-failure')) {
                      document.body.removeAttribute('data-preview-render-failure');
                      reject(new Error('Fixture refused preview stream'));
                    } else resolve();
                  },
                  { once: true }
                );
              });
            }
            controller.enqueue(chunk);
          },
        })
      );
    };
    document.body.setAttribute('data-preview-arm', 'true');
  });
}

test('cancels pending preview and recovers without a download at short and narrow sizes', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1024, height: 560 });
  const host = await startHostServer();
  const label = (key: LabelKey) => translate(key, 'en');
  try {
    const review = await openReview(page, host.origin, 'en');
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const workspace = review.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
    await expect(workspace).toHaveCSS('overflow-x', 'auto');
    await selectFragment(page, review, 2, 5);
    await installPreviewStreamGate(page);
    const trigger = review.getByRole('button', {
      name: label('gallery.videoReview.quickPreviewSelection'),
      exact: true,
    });
    await trigger.scrollIntoViewIfNeeded();
    await expect(trigger).toBeInViewport();
    await trigger.click();
    const preview = page.locator(modalSelector);
    await expect(preview.getByRole('progressbar')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await page.screenshot({ path: info.outputPath('quick-preview-pending.png'), fullPage: false });
    const cancel = preview.getByRole('button', {
      name: label('gallery.videoReview.quickPreviewCancel'),
    });
    await expect(cancel).toBeInViewport();
    await cancel.click();
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    const retry = preview.getByRole('button', { name: label('gallery.videoReview.retry') });
    await expect(retry).toBeEnabled();
    await expect(preview.locator('video')).toHaveCount(0);
    await retry.click();
    await expect
      .poll(() =>
        preview.locator('video').evaluate((node) => (node as HTMLVideoElement).readyState)
      )
      .toBeGreaterThanOrEqual(2);
    for (const width of [983, 984, 985, 1279, 1280, 1281]) {
      await page.setViewportSize({ width, height: 560 });
      await checkPreviewWidth(page, preview);
      await expect(
        preview.getByRole('button', {
          name: label('gallery.videoReview.quickPreviewDownload'),
        })
      ).toBeInViewport();
    }
    await page.setViewportSize({ width: 1024, height: 560 });
    await page.screenshot({
      path: info.outputPath('quick-preview-narrow-ready.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(review).toBeVisible();
    await page.evaluate(() => {
      document.body.setAttribute('data-preview-arm', 'true');
      document.body.setAttribute('data-preview-render-failure', 'true');
    });
    await trigger.click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    await expect(preview.getByRole('alert')).toBeVisible();
    await expect(preview.locator('video')).toHaveCount(0);
    await expect(retry).toBeEnabled();
    await page.screenshot({ path: info.outputPath('quick-preview-failed.png'), fullPage: false });
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);

    await page.evaluate(() => document.body.setAttribute('data-preview-arm', 'true'));
    await trigger.click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('release-quick-preview')));
    await expect(trigger).toBeEnabled();
    await expect(trigger).toBeFocused();

    expect(downloads).toEqual([]);
    expect(await recordingCount(page)).toBe(1);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function openInstalledReview(page: Page, origin: string) {
  await page.goto(origin + '/gallery/index.html');
  await page.evaluate(() => chrome.storage.local.set({ 'sniptale-locale-preference': 'en' }));
  await page.reload();
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  return page.locator(parentSelector);
}

async function openPrivacyDeletion(context: BrowserContext, origin: string) {
  const settings = await context.newPage();
  await settings.goto(origin + '/settings/index.html');
  await selectPrivacyDeletion(settings);
  return settings;
}

async function selectPrivacyDeletion(settings: Page) {
  await settings.getByRole('button', { name: 'Access and data', exact: true }).click();
  await settings.getByRole('button', { name: 'Privacy', exact: true }).click();
  await settings.getByRole('button', { name: 'Delete Data', exact: true }).click();
}

test('verified local-data deletion revokes a ready preview in another extension tab', async ({}, info) => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    const trigger = review.getByRole('button', { name: 'Quick preview', exact: true });
    await trigger.click();

    const preview = page.locator(modalSelector);
    const video = preview.locator('video');
    await expect
      .poll(() => video.evaluate((node) => (node as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2);
    const previewUrl = (await video.getAttribute('src'))!;
    const downloads: string[] = [];
    page.on('download', (file) => downloads.push(file.suggestedFilename()));
    await page.screenshot({
      path: info.outputPath('before-local-data-erasure.png'),
      fullPage: false,
    });

    // Both pages use the actual installed extension in a disposable Chromium profile.
    const settings = await openPrivacyDeletion(context, origin);
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();

    // Inspect the original page before focusing it, so a library refresh cannot mask stale bytes.
    const retained = await page.evaluate(async (url) => {
      try {
        return (await fetch(url)).ok;
      } catch {
        return false;
      }
    }, previewUrl);
    expect(retained).toBe(false);
    await expect(preview).toHaveCount(0);
    if ((await trigger.isVisible()) && (await trigger.isEnabled())) {
      await trigger.click();
      await expect(preview).toHaveCount(0);
    }
    expect(downloads).toEqual([]);
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});

async function holdSharedGate(page: Page, name: string) {
  await page.evaluate(
    (name) =>
      new Promise<void>((held) => {
        const permitReleased = new Promise<void>((release) => {
          Reflect.set(window, 'releaseTestPersistence', release);
        });
        void navigator.locks.request(name, { mode: 'shared' }, async () => {
          held();
          await permitReleased;
        });
      }),
    name
  );
  return () =>
    page.evaluate(() => {
      const release = Reflect.get(window, 'releaseTestPersistence') as () => void;
      release();
    });
}

async function expectErasedMediaInventory(settings: Page, transition: string) {
  await expect
    .poll(() =>
      settings.evaluate(async (name) => {
        const locks = await navigator.locks.query();
        return [...locks.held, ...locks.pending].filter(
          (lock) => lock.name === name || lock.name === 'sniptale:library-maintenance'
        ).length;
      }, transition)
    )
    .toBe(0);
  const hasAssetRoot = await settings.evaluate(async () => {
    try {
      await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets');
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return false;
      throw error;
    }
  });
  expect(hasAssetRoot).toBe(false);
  expect(
    await settings.evaluate(async () =>
      (await indexedDB.databases()).some((database) => database.name === 'sniptale-db')
    )
  ).toBe(false);
}

test('a preview queued behind verified erasure cannot recreate the asset root', async () => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    const settings = await openPrivacyDeletion(context, origin);
    const transition = 'sniptale:persistence:privacy-erasure:transition';

    // Release only once both product operations are queued.
    const releaseSharedGate = await holdSharedGate(settings, transition);
    const pending = () =>
      settings.evaluate(
        async (name) =>
          (await navigator.locks.query()).pending
            .filter((lock) => lock.name === name)
            .map((lock) => lock.mode),
        transition
      );
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect.poll(pending).toEqual(['exclusive']);
    await review.getByRole('button', { name: 'Quick preview', exact: true }).click();
    await expect(page.locator(modalSelector).getByRole('progressbar')).toBeVisible();
    await expect.poll(pending).toEqual(['exclusive', 'shared']);
    await releaseSharedGate();

    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();
    await expect(page.locator(modalSelector)).toHaveCount(0);
    await expectErasedMediaInventory(settings, transition);
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});

test('preview finishing in a visible window does not start maintenance during erasure', async () => {
  test.setTimeout(90_000);
  const launched = await launchExtensionBrowser({
    extensionBuildDir: process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? '.tmp/e2e-builds/test',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0].size,
  });
  try {
    const { context, extensionId } = launched;
    const page = await context.newPage();
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const review = await openInstalledReview(page, origin);
    await selectFragment(page, review, 2, 5);
    await installPreviewStreamGate(page);
    await review.getByRole('button', { name: 'Quick preview', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-preview-held', 'true');

    const settingsUrl = origin + '/settings/index.html';
    const opening = context.waitForEvent('page', { predicate: (candidate) => candidate !== page });
    await page.evaluate(async (url) => {
      await chrome.windows.create({ url, type: 'popup', focused: false });
    }, settingsUrl);
    const settings = await opening;
    await settings.waitForURL(settingsUrl);
    await selectPrivacyDeletion(settings);

    const transition = 'sniptale:persistence:privacy-erasure:transition';
    const mutation = 'sniptale:persistence:privacy-erasure';
    const releaseMutation = await holdSharedGate(settings, mutation);
    await settings.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect
      .poll(() =>
        settings.evaluate(async (name) => {
          const locks = await navigator.locks.query();
          return (
            locks.held.some((entry) => entry.name === name && entry.mode === 'shared') &&
            locks.pending.some((entry) => entry.name === name && entry.mode === 'exclusive')
          );
        }, transition)
      )
      .toBe(true);

    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
    await page.evaluate(() => {
      window.addEventListener('sniptale:asset-resource-released', () => {
        document.body.setAttribute('data-preview-advisory-visibility', document.visibilityState);
      });
      window.dispatchEvent(new Event('release-quick-preview'));
    });
    await expect
      .poll(() =>
        settings.evaluate(
          async ([transitionName, mutationName]) => {
            const locks = await navigator.locks.query();
            return (
              locks.held.some(
                (entry) => entry.name === transitionName && entry.mode === 'exclusive'
              ) &&
              locks.pending.some(
                (entry) => entry.name === mutationName && entry.mode === 'exclusive'
              )
            );
          },
          [transition, mutation]
        )
      )
      .toBe(true);

    const preview = page.locator(modalSelector);
    await expect(preview.locator('video')).toBeVisible();
    const advisory = await page.locator('body').getAttribute('data-preview-advisory-visibility');
    await releaseMutation();
    await expect(settings.getByText('Local data deleted.', { exact: true })).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expectErasedMediaInventory(settings, transition);
    expect(advisory).toBeNull();
  } finally {
    await closeExtensionBrowser(launched, { removeUserDataDir: true });
  }
});
