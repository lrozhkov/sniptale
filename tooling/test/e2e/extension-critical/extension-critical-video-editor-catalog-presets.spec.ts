import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { resourcePresetBundle } from './extension-critical-video-editor-resource-bundle.fixture';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  SETTINGS_HARNESS_PATH,
} from '../extension-critical.helpers';

const variants: readonly {
  width: number;
  height: number;
  locale: 'en' | 'ru';
  theme: 'light' | 'dark';
}[] = [{ width: 1920, height: 900, locale: 'ru', theme: 'dark' }];
for (const variant of variants) {
  test('Settings catalog and embedded resources survive a Gallery backup in a clean profile', async ({
    page: source,
    browser,
  }, info) => {
    test.setTimeout(120_000);
    const { locale, theme, width, height } = variant;
    let page = source;
    page.setDefaultTimeout(10_000);
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(
      (value) => localStorage.setItem('sniptale-locale-preference', value),
      locale
    );
    let restoredContext: Awaited<ReturnType<typeof browser.newContext>> | undefined;
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const labelTitle = locale === 'en' ? 'Resource proof' : 'Проверка ресурсов';
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(
        `${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects&theme=${theme}`
      );
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const dock = page.locator('[data-ui="settings.video-effects"]');
      await expect(dock).toBeVisible();
      const chooser = page.waitForEvent('filechooser');
      await dock
        .getByRole('button', { name: label('videoEditor.effectsLibrary.importMany'), exact: true })
        .click();
      await (
        await chooser
      ).setFiles({
        name: 'resource.sniptale-animations.zip',
        mimeType: 'application/zip',
        buffer: await resourcePresetBundle(),
      });
      const resource = dock
        .locator('[data-settings-collection-item]')
        .filter({ hasText: labelTitle });
      await expect(resource.first()).toBeVisible();
      const storage = await page.evaluate(() => chrome.storage.local.get(null));
      await applyHarnessBootstrap(page, { preserveMediaLibrary: true, storage });
      const sourceHashes = await readCatalogResourceHashes(page);
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.header.storage"] > button').click();
      await page
        .getByRole('menuitem', { name: label('gallery.app.exportBackup'), exact: true })
        .click();
      const backup = page
        .getByRole('dialog')
        .getByRole('button', { name: label('gallery.backupExportModal.export'), exact: true });
      await backup.scrollIntoViewIfNeeded();
      await backup.click();
      const files = () =>
        page.evaluate(
          () =>
            window.__sniptaleHarness
              ?.getSavedFiles()
              .filter((file) => file.filename.endsWith('.zip')) ?? []
        );
      await expect.poll(async () => (await files()).length).toBe(1);
      const archive = (await files())[0]!;
      await writeFile(info.outputPath('resource-catalog-backup.zip'), Buffer.from(archive.bytes));
      restoredContext = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
      });
      page = await restoredContext.newPage();
      page.setDefaultTimeout(10_000);
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(
        (value) => localStorage.setItem('sniptale-locale-preference', value),
        locale
      );
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      await page.locator('[data-ui="gallery.header.storage"] > button').click();
      await page
        .getByRole('menuitem', { name: label('gallery.app.importBackup'), exact: true })
        .click();
      await page.locator('input[accept=".zip,application/zip"]').setInputFiles({
        name: 'resource-catalog.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(archive.bytes),
      });
      await page
        .getByRole('button', { name: label('gallery.importModal.restore'), exact: true })
        .click();
      await expect(
        page.getByText(label('gallery.importModal.progressCompleted'), { exact: true })
      ).toBeVisible();
      const hashes = await readCatalogResourceHashes(page);
      expect(hashes).toEqual(sourceHashes);
      expect(hashes).toHaveLength(1);
      await page.screenshot({ path: info.outputPath('catalog-restored.png'), fullPage: false });
      await writeFile(info.outputPath('catalog-resources.json'), JSON.stringify({ hashes }));
      await page.goto(
        `${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects&theme=${theme}`
      );
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const restored = page
        .locator('[data-settings-collection-item]')
        .filter({ hasText: labelTitle });
      await expect(restored.first()).toBeVisible();
      await expect(restored.first().getByRole('switch')).toBeChecked();
    } finally {
      await restoredContext?.close();
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function readCatalogResourceHashes(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('sniptale-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const entries = await new Promise<unknown[]>((resolve, reject) => {
        const request = db
          .transaction('video_animation_packages')
          .objectStore('video_animation_packages')
          .getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const result: string[] = [];
      const hash = async (bytes: Uint8Array<ArrayBuffer>) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (value) =>
          value.toString(16).padStart(2, '0')
        ).join('');
      for (const entry of entries) {
        if (
          !entry ||
          typeof entry !== 'object' ||
          !('documents' in entry) ||
          !Array.isArray(entry.documents)
        )
          throw new Error('Invalid restored catalogue.');
        for (const item of entry.documents) {
          if (
            !item ||
            typeof item !== 'object' ||
            typeof item.source !== 'string' ||
            typeof item.sha256 !== 'string' ||
            (await hash(new TextEncoder().encode(item.source))) !== item.sha256
          )
            throw new Error('Missing restored source.');
          const source: unknown = JSON.parse(item.source);
          if (
            !source ||
            typeof source !== 'object' ||
            !('resources' in source) ||
            !Array.isArray(source.resources)
          )
            throw new Error('Invalid restored resources.');
          for (const resource of source.resources) {
            if (
              !resource ||
              typeof resource !== 'object' ||
              typeof resource.base64 !== 'string' ||
              typeof resource.sha256 !== 'string'
            )
              throw new Error('Missing embedded resource.');
            const bytes = Uint8Array.from(atob(resource.base64), (char) => char.charCodeAt(0));
            const digest = await hash(bytes);
            if (digest !== resource.sha256 || bytes.length !== resource.byteLength)
              throw new Error('Restored resource integrity failed.');
            result.push(digest);
          }
        }
      }
      return result;
    } finally {
      db.close();
    }
  });
}
