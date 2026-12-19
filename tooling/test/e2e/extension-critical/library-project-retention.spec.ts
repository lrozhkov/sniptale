import { expect, test } from '@playwright/test';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import {
  addReviewFocus,
  seedReviewVideo,
  expectReviewColorBars,
} from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';

for (const viewport of [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
]) {
  test(`retains one video project across menu, Trash and restore at ${viewport.width}`, async ({}, info) => {
    test.setTimeout(120000);
    const launched = await launchExtensionBrowser({ viewport });
    const { context, extensionId } = launched;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const base = 'chrome-extension://' + extensionId + '/apps/extension/src/';
      const home = base + 'gallery/index.html';
      const sourceId = betaV1Fixture.records.media_library[0]!.id;
      const theme = viewport.width === 1920 ? 'dark' : 'light';
      await page.goto(home);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await page.evaluate(async (theme) => {
        await chrome.storage.local.set({
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': theme,
        });
        localStorage.setItem('sniptale-locale-preference', 'en');
        localStorage.setItem('sniptale-theme-preference', theme);
      }, theme);
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12.01,
      });
      await page.evaluate(async (fixture) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(fixture.databaseName);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const tx = db.transaction(['media_library', 'recordings'], 'readwrite');
          const done = new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
          for (const [store, key] of [
            ['media_library', fixture.records.media_library[0]!.id],
            ['recordings', fixture.records.recordings[0]!.id],
          ]) {
            const request = tx.objectStore(store!).get(key!);
            request.onsuccess = () =>
              tx.objectStore(store!).put({
                ...request.result,
                lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: Date.now() },
              });
          }
          await done;
        } finally {
          db.close();
        }
      }, betaV1Fixture);
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await expect(
        page.getByRole('button', { name: 'Save to library', exact: true })
      ).toBeVisible();
      const keepSource = viewport.width === 1920;
      const sourceCard = page.locator('[data-gallery-keyboard-id="' + sourceId + '"]');
      const promote = page.getByRole('button', { name: 'Save to library', exact: true });
      if (keepSource) {
        await promote.click();
        await expect(promote).toHaveCount(0);
      }
      expect(await readNativeReviewWorkspace(page, sourceId)).toBeNull();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const advanced = dialog.getByRole('button', { name: 'Advanced editing', exact: true });
      await expect(advanced).toBeVisible();
      if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
      await addReviewFocus(page, 'en');
      const currentId = () => new URL(page.url()).searchParams.get('mediaId');
      await expect.poll(currentId).toMatch(/^recording:quick-project:/);
      const id = currentId()!;
      expect(id).not.toBe(sourceId);
      await expect
        .poll(async () => (await readNativeReviewWorkspace(page, id))?.history.length ?? 0)
        .toBeGreaterThan(0);
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page.getByRole('menuitem', { name: 'Close', exact: true }).click();
      await expect(dialog).toBeHidden();
      if (keepSource) {
        await sourceCard.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await expect(promote).toHaveCount(0);
      } else {
        await expect(sourceCard).toHaveCount(0);
        const source = await page.evaluate(
          async ({ name, id }) =>
            new Promise((resolve, reject) => {
              const request = indexedDB.open(name);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const db = request.result;
                const row = db
                  .transaction('media_library', 'readonly')
                  .objectStore('media_library')
                  .get(id);
                row.onsuccess = () => resolve(row.result);
                row.onerror = () => reject(row.error);
                db.close();
              };
            }),
          { name: betaV1Fixture.databaseName, id: sourceId }
        );
        expect(source).toMatchObject({
          lifecycle: { storageClass: 'library' },
          savedIndependently: false,
        });
      }
      await page.screenshot({
        path: info.outputPath('source-promoted-without-reload.png'),
        fullPage: false,
      });
      await page.reload();
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      expect(await readNativeReviewWorkspace(page, id)).not.toBeNull();
      const projects = page
        .locator('[data-gallery-folder="video-project"]')
        .getByRole('button')
        .first();
      await expect(projects).toBeVisible();
      await projects.click();
      await expect(
        page
          .locator('[data-ui="gallery.content.surface"]')
          .locator(`[data-gallery-keyboard-id="quick-edit-project:${id}"]`)
      ).toHaveCount(1);
      await page.screenshot({
        path: info.outputPath('saved-quick-edit-catalogue.png'),
        fullPage: false,
      });
      const saved = await readNativeReviewWorkspace(page, id);
      expect(saved?.sourceMediaId).toBe(sourceId);
      const card = page.locator('[data-gallery-keyboard-id="quick-edit-project:' + id + '"]');
      const menu = page.getByRole('menu', { name: 'Video actions', exact: true });
      await card.click({ button: 'right' });
      const [tab] = await Promise.all([
        context.waitForEvent('page', {
          predicate: async (candidate) => {
            await candidate.waitForLoadState('domcontentloaded');
            return candidate.url().startsWith(base + 'video-editor/index.html');
          },
        }),
        menu.getByRole('menuitem', { name: 'Open in new tab', exact: true }).click(),
      ]);
      await expect(tab.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
      const target = new URL(tab.url());
      expect([...target.searchParams]).toEqual([['workspaceId', id]]);
      if (viewport.width === 1280) {
        await tab.locator('[data-ui="gallery.videoReview.moreActions"]').click();
        await tab.locator('[data-ui="gallery.videoReview.newProject"]').click();
        const choice = tab.locator('[data-ui="gallery.videoReview.modeChoice.basic"]');
        await expect(choice).toBeVisible();
        await expect(tab).toHaveURL((url) => url.searchParams.get('mediaId') === sourceId);
        await tab.reload();
        await expect(choice).toBeVisible();
        await tab.screenshot({ path: info.outputPath('new-from-retained.png'), fullPage: false });
        expect((await readNativeReviewWorkspace(tab, id))?.history).toEqual(saved?.history);
      }
      await tab.close();
      await page.bringToFront();
      expect(currentId()).toBeNull();
      await card.locator('[data-ui="gallery.videoReview.menu"]').click();
      await menu.getByRole('menuitem', { name: 'Open project', exact: true }).click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
      await expect.poll(currentId).toBe(id);
      expect(new URL(page.url()).searchParams.get('mode')).toBe('edit');
      await expectReviewColorBars(page);
      expect((await readNativeReviewWorkspace(page, id))?.history).toEqual(saved?.history);
      await page.screenshot({ path: info.outputPath('reopened-quick-edit.png'), fullPage: false });
      await page.goto(home);
      await projects.click();

      await card.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      const preview = page.locator('[data-ui="gallery.preview.surface"]');
      await preview.getByLabel('Filename', { exact: true }).fill('Retained edit');
      await page.keyboard.press('Escape');
      await expect
        .poll(async () => (await readNativeReviewWorkspace(page, id))?.project?.name)
        .toBe('Retained edit');
      await card.getByRole('button', { name: 'Retained edit', exact: true }).first().click();
      await preview
        .locator('[data-ui="gallery.preview.lifecycle-actions"]')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await page
        .locator('[data-ui="gallery.deletion.menu"]')
        .getByRole('menuitem', { name: 'Move to Trash Bin', exact: true })
        .click();
      await expect
        .poll(async () => (await readNativeReviewWorkspace(page, id))?.project?.lifecycle.trashedAt)
        .toBeGreaterThan(0);
      async function checkLinkedProject(available: boolean) {
        await page.goto(home);
        await sourceCard.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        const usage = preview.locator('[data-ui="gallery.preview.projectUsage"]');
        await usage.locator('summary').click();
        await expect(usage).toContainText('Retained edit');
        await expect(usage.locator('[data-ui="gallery.videoReview.newTab"]')).toHaveCount(
          available ? 1 : 0
        );
        await expect(usage.locator('button.gallery-preview-related')).toHaveCount(
          available ? 1 : 0
        );
        await page.screenshot({
          path: info.outputPath(available ? 'link-restored.png' : 'link-trashed.png'),
          fullPage: false,
        });
        await page.keyboard.press('Escape');
      }
      if (keepSource) await checkLinkedProject(false);
      await page
        .locator(
          '[data-ui="gallery.sidebar.footer"] button:not([data-ui="gallery.sidebar.toggle"])'
        )
        .click();
      await card.getByRole('button', { name: 'Retained edit', exact: true }).first().click();
      await page.screenshot({
        path: info.outputPath('quick-edit-project-trash.png'),
        fullPage: false,
      });
      await expect(preview.locator('[data-ui="gallery.videoReview.enter"]')).toHaveCount(0);
      await expect(preview.locator('[data-ui="gallery.videoReview.newTab"]')).toHaveCount(0);
      await preview.locator('[data-ui="gallery.preview.restore"]').click();
      await expect
        .poll(async () => (await readNativeReviewWorkspace(page, id))?.project?.lifecycle.trashedAt)
        .toBeUndefined();
      expect((await readNativeReviewWorkspace(page, id))?.history).toEqual(saved?.history);
      if (keepSource) await checkLinkedProject(true);
      await page.goto(home);
      await projects.click();
      await card.getByRole('button', { name: 'Retained edit', exact: true }).first().click();
      await preview
        .locator('[data-ui="gallery.preview.lifecycle-actions"]')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      const editor = await page.context().newPage();
      await editor.setViewportSize(viewport);
      await editor.goto(target.href);
      await expect(editor.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
      await page.bringToFront();
      const deletion = page.locator('[data-ui="gallery.deletion.menu"]');
      await deletion.getByRole('menuitem', { name: 'Delete permanently', exact: true }).click();
      await deletion.getByRole('menuitem', { name: 'Click again to confirm', exact: true }).click();
      await expect(
        page.getByText('Could not complete the action. Please try again.', { exact: true })
      ).toBeVisible();
      expect((await readNativeReviewWorkspace(page, id))?.history).toEqual(saved?.history);
      await editor.close();
      await card.getByRole('button', { name: 'Retained edit', exact: true }).first().click();
      await preview
        .locator('[data-ui="gallery.preview.lifecycle-actions"]')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await deletion.getByRole('menuitem', { name: 'Delete permanently', exact: true }).click();
      await deletion.getByRole('menuitem', { name: 'Click again to confirm', exact: true }).click();
      await expect.poll(() => readNativeReviewWorkspace(page, id)).toBeNull();
      await page.goto(home);
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      if (keepSource) await expect(sourceCard).toBeVisible();
      else await expect(sourceCard).toHaveCount(0);
      await expect(
        page.locator(`[data-gallery-keyboard-id="quick-edit-project:${id}"]`)
      ).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath('source-after-project-purge.png'),
        fullPage: false,
      });
    } finally {
      await closeExtensionBrowser(launched, { removeUserDataDir: true });
    }
  });
}
