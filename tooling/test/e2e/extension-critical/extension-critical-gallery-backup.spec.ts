import { expect, test, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  seedReviewVideo,
  clickReviewExport,
  recordingCount,
  expectReviewColorBars,
} from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

import { DB_NAME } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core.stores';

async function workspaceIds(page: Page) {
  return page.evaluate(
    async (name) =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const ids = db
            .transaction('video_workspaces', 'readonly')
            .objectStore('video_workspaces')
            .getAllKeys();
          ids.onerror = () => reject(ids.error);
          ids.onsuccess = () => resolve(ids.result.map(String));
          db.close();
        };
      }),
    DB_NAME
  );
}

type Archive = { filename: string; bytes: number[] };
type Label = (key: Parameters<typeof translate>[0]) => string;

async function restore(target: Page, saved: Archive, label: Label, duplicate = false) {
  await target.locator('[data-ui="gallery.header.storage"] > button').click();
  await target
    .getByRole('menuitem', { name: label('gallery.app.importBackup'), exact: true })
    .click();
  await target.locator('input[accept=".zip,application/zip"]').setInputFiles({
    name: saved.filename,
    mimeType: 'application/zip',
    buffer: Buffer.from(saved.bytes),
  });
  if (duplicate) {
    await target
      .getByRole('button', { name: label('gallery.importModal.conflictActionLabel'), exact: true })
      .click();
    await target
      .getByRole('option', { name: label('gallery.importModal.duplicateTitle'), exact: true })
      .click();
  }
  await target
    .getByRole('button', { name: label('gallery.importModal.restore'), exact: true })
    .click();
}

async function restoredWorkspace(
  page: Page,
  id: string,
  original: NonNullable<Awaited<ReturnType<typeof readNativeReviewWorkspace>>>
) {
  const restored = await readNativeReviewWorkspace(page, id);
  expect(restored?.history).toEqual(original.history);
  expect(restored?.source).toEqual(original.source);
  expect(restored?.advanced).toEqual(original.advanced);
  return restored!;
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'dark', autosave: false },
  { width: 1920, height: 900, locale: 'en', theme: 'light', autosave: true },
] as const) {
  test(`editor and library backups retain independent projects ${variant.width}`, async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(120_000);
    page.setDefaultTimeout(15_000);
    await page.setViewportSize(variant);
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const libraryBackup = () =>
      page.getByRole('button', { name: label('gallery.app.selectionBackup'), exact: true });
    const more = review.getByRole('button', {
      name: label('gallery.videoReview.moreActions'),
      exact: true,
    });
    const menu = page.getByRole('menu', {
      name: label('gallery.videoReview.moreActions'),
      exact: true,
    });
    const backup = () =>
      menu.getByRole('menuitem', { name: label('gallery.app.selectionBackup'), exact: true });
    const openMenu = async (keyboard = false, original = false) => {
      await expect(more).toBeInViewport();
      if (keyboard) {
        await more.focus();
        await page.keyboard.press('ArrowUp');
        await expect(backup()).toBeEnabled();
        await expect(menu.getByRole('menuitem').last()).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(backup()).toBeFocused();
      } else await more.click();
      await expect(menu).toBeVisible();
      await expect(
        menu.getByRole('menuitem', { name: label('videoEditor.app.newProjectAction'), exact: true })
      ).toBeEnabled();
      await expect(
        menu.getByRole('menuitem', { name: label('gallery.keyboard.title'), exact: true })
      ).toBeEnabled();
      if (original) await expect(backup()).toHaveCount(0);
      else await expect(backup()).toBeEnabled();
    };
    const fileCount = () => page.evaluate(() => window.__sniptaleHarness!.getSavedFiles().length);
    const latestArchive = () =>
      page.evaluate(() => window.__sniptaleHarness!.getSavedFiles().at(-1)!);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await libraryBackup().click();
      await expect.poll(fileCount).toBe(1);
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(
        review.getByRole('button', { name: label('gallery.app.selectionBackup'), exact: true })
      ).toHaveCount(0);
      await expect(
        review
          .locator('header')
          .getByRole('button', { name: label('videoEditor.app.newProjectAction'), exact: true })
      ).toHaveCount(0);
      await openMenu(false, true);
      await page.screenshot({ path: info.outputPath('more-basic.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      await expect(review).toBeVisible();
      if (!variant.autosave) {
        await review.locator('[data-ui="autosave-control"] button').first().click();
        await page.getByRole('switch').focus();
        await page.keyboard.press('Space');
        await expect(page.getByRole('switch')).not.toBeChecked();
        await page.keyboard.press('Escape');
      }
      const writeNote = async (text: string) => {
        await expect(more).toBeEnabled();
        const add = review.locator('[data-ui="gallery.videoReview.feedAddComment"]');
        if (!(await add.isVisible()))
          await review
            .getByRole('button', { name: label('gallery.videoReview.comments'), exact: true })
            .click();
        await add.click();
        await review
          .getByRole('textbox', { name: label('gallery.videoReview.commentText'), exact: true })
          .fill(text);
      };
      const saveNote = () =>
        review
          .getByRole('button', { name: label('gallery.videoReview.save'), exact: true })
          .click();
      await writeNote('Saved first note');
      await saveNote();
      await writeNote('Portable current note');
      if (!variant.autosave) {
        await page.evaluate(() => {
          const original = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker')!;
          Object.defineProperty(window, 'showSaveFilePicker', {
            configurable: true,
            value: async () => {
              Object.defineProperty(window, 'showSaveFilePicker', original);
              throw new DOMException('Fixture file access refused', 'NotAllowedError');
            },
          });
        });
        await openMenu();
        await backup().click();
        await expect(
          review.getByText(label('gallery.videoReview.backupFailed'), { exact: true })
        ).toBeVisible();
        expect(await fileCount()).toBe(1);
      }
      await openMenu(true);
      await page.keyboard.press('Enter');
      await expect.poll(fileCount).toBe(2);
      const saved = await latestArchive();
      const source = 'recording:beta-v1-recording';
      const projectId = () => new URL(page.url()).searchParams.get('mediaId');
      await expect.poll(projectId).toMatch(/^recording:quick-project:/);
      const first = projectId()!;
      const original = await readNativeReviewWorkspace(page, first);
      expect(JSON.stringify(original?.history)).toContain('Portable current note');
      await openMenu();
      await menu
        .getByRole('menuitem', { name: label('videoEditor.app.newProjectAction'), exact: true })
        .click();
      await expect.poll(projectId).toBe(source);
      await writeNote('Independent note');
      await saveNote();
      await openMenu();
      await backup().click();
      await expect.poll(fileCount).toBe(3);
      await expect.poll(projectId).toMatch(/^recording:quick-project:/);
      const second = projectId()!;
      expect(second).not.toBe(first);
      await review
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await expectReviewColorBars(page);
      await openMenu();
      await page.screenshot({ path: info.outputPath('more-advanced.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await review.locator('[data-ui="gallery.videoReview.openExport"]').click();
      await expect(review.locator('[data-ui="gallery.videoReview.exportSection"]')).toBeVisible();
      await expect(
        review.getByRole('button', { name: label('gallery.app.selectionBackup'), exact: true })
      ).toHaveCount(0);
      await openMenu();
      await expect(backup()).toBeInViewport();
      await page.screenshot({ path: info.outputPath('more-export.png'), fullPage: false });
      await page.keyboard.press('Escape');
      const base = host.origin + GALLERY_HARNESS_PATH;
      const home = base + '?theme=' + variant.theme;
      await page.goto(home);
      await page.locator('[data-ui="gallery.header.storage"] > button').click();
      await page
        .getByRole('menuitem', { name: label('gallery.app.exportBackup'), exact: true })
        .click();
      await page
        .getByRole('button', { name: label('gallery.backupExportModal.export'), exact: true })
        .click();
      await expect.poll(fileCount).toBe(1);
      const full = await latestArchive();
      const other = await readNativeReviewWorkspace(page, second);
      expect(JSON.stringify(other?.history)).toContain('Independent note');
      expect(JSON.stringify(other?.history)).not.toContain('Portable current note');
      expect(other?.sourceMediaId).toBe(source);
      expect(original?.sourceMediaId).toBe(source);
      await restore(page, saved, label, true);
      await expect.poll(() => workspaceIds(page)).toHaveLength(3);
      const copy = (await workspaceIds(page)).find((id) => id !== first && id !== second)!;
      await restoredWorkspace(page, copy, original!);
      await restoredWorkspace(page, second, other!);

      for (const [scope, archive] of [
        ['selected', saved],
        ['full', full],
      ] as const) {
        const clean = await browser.newContext({
          viewport: { width: variant.width, height: variant.height },
        });
        try {
          const target = await clean.newPage();
          target.setDefaultTimeout(15000);
          await applyHarnessBootstrap(target, {
            preserveMediaLibrary: true,
            storage: {
              'sniptale-locale-preference': variant.locale,
              'sniptale-theme-preference': variant.theme,
            },
          });
          await target.goto(home);
          await target.locator('[data-ui="gallery.page.root"]').waitFor();
          expect(await workspaceIds(target)).toEqual([]);
          await restore(target, archive, label);
          const ids = scope === 'full' ? [first, second].sort() : [first];
          await expect.poll(() => workspaceIds(target)).toEqual(ids);
          const recovered = await restoredWorkspace(target, first, original!);
          if (scope === 'full') {
            const sibling = await restoredWorkspace(target, second, other!);
            expect(sibling.sourceMediaId).toBe(recovered.sourceMediaId);
            expect(sibling.sourceAssetId).toBe(recovered.sourceAssetId);
            await target
              .locator('[data-ui="gallery.import-progress"]')
              .getByRole('button', { name: label('common.actions.close'), exact: true })
              .click();
            const sourceCard = target.locator('[data-gallery-keyboard-id="' + source + '"]');
            await sourceCard
              .getByRole('button', { name: 'beta-v1.webm', exact: true })
              .first()
              .click();
            const usage = target.locator('[data-ui="gallery.preview.projectUsage"]');
            await usage.locator('summary').click();
            await expect(usage.locator('[data-ui="gallery.videoReview.related"]')).toHaveCount(2);
            await usage
              .getByRole('button', {
                name: label('gallery.preview.removeFromOriginals'),
                exact: true,
              })
              .scrollIntoViewIfNeeded();
            await target.screenshot({ path: info.outputPath('usage.png'), fullPage: false });
            await usage
              .getByRole('button', {
                name: label('gallery.preview.removeFromOriginals'),
                exact: true,
              })
              .click();
            await expect(sourceCard).toHaveCount(0);
            await target.goto(home);
            const card = target.locator(
              '[data-gallery-keyboard-id="quick-edit-project:' + first + '"]'
            );
            await card.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
            const inspector = target.locator('[data-ui="gallery.preview.inspector"]');
            await inspector
              .getByRole('button', { name: label('gallery.app.selectionBackup'), exact: true })
              .click();
            await expect
              .poll(() => target.evaluate(() => window.__sniptaleHarness!.getSavedFiles().length))
              .toBe(1);
            await inspector.locator('[data-ui="gallery.videoReview.enter"]').click();
          } else {
            await target.goto(
              base + '?mode=edit&mediaId=' + encodeURIComponent(first) + '&theme=' + variant.theme
            );
          }
          const opened = target.locator('[data-ui="gallery.videoReview.dialog"]');
          await expect(opened.locator('canvas[data-preview-front=true]').first()).toBeVisible();
          const note = opened.getByText('Portable current note', { exact: true });
          if (!(await note.isVisible()))
            await opened
              .getByRole('button', { name: label('gallery.videoReview.comments'), exact: true })
              .click();
          await expect(note.first()).toBeVisible();
          await target.screenshot({ path: info.outputPath(scope + '.png'), fullPage: false });
          if (scope === 'full') {
            const count = await recordingCount(target);
            await clickReviewExport(
              (key) => opened.getByRole('button', { name: label(key), exact: true }),
              'gallery.videoReview.exportVideo'
            );
            await expect.poll(() => recordingCount(target), { timeout: 30000 }).toBe(count + 1);
            await restoredWorkspace(target, first, original!);
            await restoredWorkspace(target, second, other!);
          }
        } finally {
          await clean.close();
        }
      }
    } finally {
      await page.close();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
