import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { clickReviewExport, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { translate } from '../support/catalog-fixture';

const emptyFacets = {
  created: [],
  updated: [],
  format: [],
  size: [],
  resolution: [],
  duration: [],
  source: [],
};

async function libraryCounts(page: Page) {
  return page.evaluate(async (database) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(database);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(['media_library', 'asset_refs'], 'readonly');
      const count = (store: string) =>
        new Promise<number>((resolve, reject) => {
          const request = tx.objectStore(store).count();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      return await Promise.all([count('media_library'), count('asset_refs')]);
    } finally {
      db.close();
    }
  }, betaV1Fixture.databaseName);
}

async function seedMusic(page: Page, source: 'project-asset' | 'recording' | 'stored-asset') {
  const bytes = await readFile(new URL('../fixtures/review-voice-speech.wav', import.meta.url));
  await page.evaluate(
    async ({ encoded, database, source }) => {
      const body = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const objects = await (
        await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
      ).getDirectoryHandle('objects');
      const writer = await (
        await objects.getFileHandle('music-body', { create: true })
      ).createWritable();
      await writer.write(body);
      await writer.close();
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(database);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(
        ['media_library', 'project_assets', 'recordings', 'asset_refs', 'asset_owners'],
        'readwrite'
      );
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      tx.objectStore('asset_refs').put({
        assetId: 'music-body',
        createdAt: 1,
        mimeType: 'audio/wav',
        size: body.length,
        sha256: null,
        location: { kind: 'opfs', objectKey: 'objects/music-body' },
      });
      for (let index = 0; index < 36; index++) {
        const key = `music-${index}`;
        const kind = index === 0 ? source : 'project-asset';
        const id =
          kind === 'project-asset'
            ? `project-asset:${key}`
            : kind === 'recording'
              ? `recording:${key}`
              : key;
        const locator =
          kind === 'project-asset'
            ? { kind, projectAssetId: key }
            : kind === 'recording'
              ? { kind, recordingId: key }
              : { kind, assetId: 'music-body' };
        const filename = `Song ${String(index).padStart(2, '0')} — long musical filename for the Library.wav`;
        tx.objectStore('media_library').put({
          id,
          source: locator,
          kind: 'audio',
          filename,
          originalFilename: filename,
          createdAt: index + 1,
          updatedAt: index + 1,
          mimeType: 'audio/wav',
          size: body.length,
          duration: null,
          width: null,
          height: null,
          sourceUrl: null,
          sourceTitle: null,
          sourceFavicon: null,
          tags: index % 2 ? [] : ['music'],
          workspaceRevision: 0,
        });
        if (kind !== 'stored-asset')
          tx.objectStore(kind === 'recording' ? 'recordings' : 'project_assets').put({
            id: key,
            assetId: 'music-body',
            createdAt: 1,
            mimeType: 'audio/wav',
            size: body.length,
            ...(kind === 'recording' ? { filename } : {}),
          });
        tx.objectStore('asset_owners').put({
          ownerKind: kind === 'stored-asset' ? 'media-library' : kind,
          ownerId: kind === 'stored-asset' ? id : key,
          role: kind === 'stored-asset' ? 'source' : 'body',
          assetId: 'music-body',
        });
      }
      await done;
      db.close();
    },
    { encoded: bytes.toString('base64'), database: betaV1Fixture.databaseName, source }
  );
}

async function openAudioDrawer(
  review: Locator,
  lane: 'music' | 'voiceover',
  label: (key: Parameters<typeof translate>[0]) => string
) {
  const pickerLabel =
    lane === 'voiceover' ? 'gallery.videoReview.audioImport' : 'gallery.videoReview.musicLibrary';
  await review.locator(`[data-review-header-track="${lane}"] [data-review-track-select]`).click();
  const trigger = review
    .locator('[data-ui="gallery.videoReview.timeline"]')
    .getByRole('button', { name: label(pickerLabel), exact: true });
  await trigger.click();
  return trigger;
}

async function closeReview(
  page: Page,
  review: Locator,
  label: (key: Parameters<typeof translate>[0]) => string
) {
  await review
    .getByRole('button', { name: label('gallery.videoReview.moreActions'), exact: true })
    .click();
  const menu = page.getByRole('menu', {
    name: label('gallery.videoReview.moreActions'),
    exact: true,
  });
  await menu.getByRole('menuitem', { name: label('common.actions.close'), exact: true }).click();
  await expect(review).toHaveCount(0);
}

async function reopenSavedReview(page: Page, review: Locator, projectTitle = 'beta-v1.webm') {
  const enter = page.locator('[data-ui="gallery.videoReview.enter"]');
  await enter.click();
  await expect(enter).toHaveAttribute('aria-expanded', 'true');
  const projectChoice = enter
    .locator('..')
    .locator(`button.gallery-preview-related[title="${projectTitle}"]`);
  await expect(projectChoice).toHaveCount(1);
  await projectChoice.click();
  await expect(review).toBeVisible();
}

async function revealDrawerAtRight(review: Locator) {
  const workspaceScroll = review.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
  await expect
    .poll(() => workspaceScroll.evaluate((node) => node.scrollWidth > node.clientWidth))
    .toBe(true);
  const scrollLeft = await workspaceScroll.evaluate((node) => {
    node.scrollLeft = node.scrollWidth - node.clientWidth;
    return node.scrollLeft;
  });
  expect(scrollLeft).toBeGreaterThan(0);
  await expect
    .poll(() =>
      workspaceScroll.evaluate((node) =>
        Math.abs(node.scrollWidth - node.clientWidth - node.scrollLeft)
      )
    )
    .toBeLessThanOrEqual(1);
}

async function resizeGridToWidth(page: Page, review: Locator, grid: Locator, targetWidth: number) {
  const resize = review.locator('[data-ui="gallery.videoReview.resizeInspector"]');
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await grid.evaluate((node) => node.clientWidth);
    if (Math.abs(current - targetWidth) <= 0.5) break;
    const box = (await resize.boundingBox())!;
    const center = box.x + box.width / 2;
    await page.mouse.move(center, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(center + current - targetWidth, box.y + 20, { steps: 4 });
    await page.mouse.up();
  }
  await expect
    .poll(() =>
      grid.evaluate((node, expected) => Math.abs(node.clientWidth - expected), targetWidth)
    )
    .toBeLessThanOrEqual(1);
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'dark', source: 'project-asset' },
  { width: 1920, height: 900, locale: 'en', theme: 'light', source: 'recording' },
  { width: 960, height: 560, locale: 'en', theme: 'dark', source: 'stored-asset' },
  {
    width: 1280,
    height: 560,
    locale: 'ru',
    theme: 'dark',
    source: 'project-asset',
    lane: 'voiceover',
  },
  {
    width: 1920,
    height: 900,
    locale: 'en',
    theme: 'light',
    source: 'stored-asset',
    lane: 'voiceover',
  },
] as const) {
  test(
    [
      'music Library preserves source and in-inspector drawer workflow ',
      String(variant.width),
      '/',
      String('lane' in variant ? variant.lane : 'music'),
    ].join(''),
    async ({ page }, info) => {
      await page.setViewportSize({ width: variant.width, height: variant.height });
      const host = await startHostServer();
      const lane = 'lane' in variant ? variant.lane : 'music';
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': variant.locale,
            'sniptale-theme-preference': variant.theme,
            sniptale_gallery_saved_views: {
              version: 1,
              views: [
                {
                  id: 'audio-tagged',
                  name: 'Music tagged',
                  folderFilter: 'audio',
                  createdAt: 1,
                  updatedAt: 1,
                  filters: { activeTags: ['music'], scope: 'all', facetFilters: emptyFacets },
                },
                {
                  id: 'all-media',
                  name: 'All media',
                  folderFilter: 'all',
                  createdAt: 1,
                  updatedAt: 1,
                  filters: { activeTags: [], scope: 'all', facetFilters: emptyFacets },
                },
                {
                  id: 'empty-audio-view',
                  name: 'Unmatched audio',
                  folderFilter: 'audio',
                  createdAt: 1,
                  updatedAt: 1,
                  filters: { activeTags: ['no-such-tag'], scope: 'all', facetFilters: emptyFacets },
                },
                {
                  id: 'images',
                  name: 'Images only',
                  folderFilter: 'screenshot',
                  createdAt: 1,
                  updatedAt: 1,
                  filters: { activeTags: [], scope: 'all', facetFilters: emptyFacets },
                },
              ],
            },
          },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await seedMusic(page, variant.source);
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
        await review
          .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
          .click();
        const trigger = await openAudioDrawer(review, lane, label);

        // Deterministic containment guard: stays inside inspector without a second modal dialog.
        await expect(page.locator('dialog[open]')).toHaveCount(1);
        await expect(
          page.locator(
            'dialog[open]:not([data-ui="gallery.videoReview.dialog"]) [data-ui="music.library.drawer"]'
          )
        ).toHaveCount(0);
        const drawerHost = inspector.locator(
          '.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]'
        );
        await expect(drawerHost).toBeVisible();
        const drawer = drawerHost.locator('[data-ui="music.library.drawer"]');
        await expect(drawer).toBeVisible();
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          );
        });
        await drawerHost.evaluate(async (node) => {
          const animations = node.getAnimations();
          if (animations.length > 0) {
            await Promise.allSettled(animations.map((animation) => animation.finished));
          }
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          );
        });
        const inspectorBox = (await inspector.boundingBox())!;
        const drawerBox = (await drawerHost.boundingBox())!;
        expect(Math.abs(drawerBox.x - inspectorBox.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(drawerBox.y - inspectorBox.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(drawerBox.width - inspectorBox.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(drawerBox.height - inspectorBox.height)).toBeLessThanOrEqual(1);
        expect(
          await drawerHost.evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);

        const search = drawer.getByRole('searchbox');
        const filter = drawer.getByRole('button', {
          name: label('gallery.videoReview.musicFilter'),
          exact: true,
        });
        const upload = drawer.getByRole('button', {
          name: label('gallery.videoReview.musicUpload'),
          exact: true,
        });
        const cancel = drawer.getByRole('button', {
          name: label('common.actions.cancel'),
          exact: true,
        });
        const addFooter = drawer.locator('.review-preset-footer-apply');
        const list = drawer.locator('[data-ui="music.library.list"]');
        const grid = drawer.locator('.review-preset-grid');

        await expect(search).toBeFocused();
        expect((await search.boundingBox())!.x).toBeLessThan((await filter.boundingBox())!.x);
        await expect(upload).toHaveCSS('height', '32px');
        expect(
          await upload
            .locator('.review-preset-audio-reference-label')
            .evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);
        await expect(addFooter).toBeDisabled();

        if (variant.width < 1280) {
          await revealDrawerAtRight(review);
          expect(
            await drawerHost.evaluate((node) => node.scrollWidth - node.clientWidth)
          ).toBeLessThanOrEqual(1);
        }

        // Check 1-column <-> 2-column grid breakpoint neighbors (B-1=494, B=495, B+1=496).
        if (variant.width === 1280 && lane === 'music') {
          const initialWidth = await grid.evaluate((node) => node.clientWidth);
          for (const [targetWidth, expectedColumns] of [
            [494, 1],
            [495, 2],
            [496, 2],
          ] as const) {
            await resizeGridToWidth(page, review, grid, targetWidth);
            const columns = await grid.evaluate(
              (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
            );
            expect(columns).toBe(expectedColumns);
            expect(
              await drawerHost.evaluate((node) => node.scrollWidth - node.clientWidth)
            ).toBeLessThanOrEqual(1);
            await expect(search).toBeInViewport({ ratio: 1 });
            await expect(upload).toBeInViewport({ ratio: 1 });
            await expect(cancel).toBeInViewport({ ratio: 1 });
            await expect(addFooter).toBeInViewport({ ratio: 1 });
            await page.screenshot({
              path: info.outputPath(`music-library-grid-${targetWidth}.png`),
              fullPage: false,
            });
          }
          await resizeGridToWidth(page, review, grid, initialWidth);
        }

        // Scroll pinning & lazy pagination through all 36 items.
        const header = drawer.locator('.review-preset-header');
        const footer = drawer.locator('.review-preset-footer');
        const headerY = (await header.boundingBox())!.y;
        const searchY = (await search.boundingBox())!.y;
        const footerY = (await footer.boundingBox())!.y;
        const items = drawer.locator('[role="listitem"]');
        await expect
          .poll(() => list.evaluate((node) => node.scrollHeight > node.clientHeight))
          .toBe(true);
        for (let step = 0; step < 6; step++) {
          const beforeCount = await items.count();
          await list.evaluate((node) => {
            node.scrollTop = node.scrollHeight;
          });
          if (beforeCount >= 36) break;
          await expect.poll(() => items.count()).toBeGreaterThan(beforeCount);
        }
        await expect(items).toHaveCount(36);
        await list.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        const lastItem = items.last();
        await expect(lastItem).toBeInViewport({ ratio: 1 });
        await expect(lastItem.locator('.review-preset-card')).toBeEnabled();
        expect(
          await list.evaluate((scrollNode) => {
            const listItems = scrollNode.querySelectorAll('[role="listitem"]');
            const last = listItems.item(listItems.length - 1);
            if (!last) return false;
            const scrollRect = scrollNode.getBoundingClientRect();
            const itemRect = last.getBoundingClientRect();
            return (
              itemRect.height > 0 &&
              itemRect.top >= scrollRect.top - 1 &&
              itemRect.bottom <= scrollRect.bottom + 1
            );
          })
        ).toBe(true);
        expect(Math.abs((await header.boundingBox())!.y - headerY)).toBeLessThanOrEqual(1);
        expect(Math.abs((await search.boundingBox())!.y - searchY)).toBeLessThanOrEqual(1);
        expect(Math.abs((await footer.boundingBox())!.y - footerY)).toBeLessThanOrEqual(1);
        await expect(upload).toBeInViewport({ ratio: 1 });
        await expect(cancel).toBeInViewport({ ratio: 1 });
        await expect(addFooter).toBeInViewport({ ratio: 1 });
        expect(
          await drawerHost.evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);
        await page.screenshot({
          path: info.outputPath('music-library-scroll.png'),
          fullPage: false,
        });
        await list.evaluate((node) => {
          node.scrollTop = 0;
        });

        // Saved view filter & search parity.
        await filter.click();
        const categories = drawer.locator('.review-preset-categories');
        await expect(categories).toBeVisible();
        await expect(
          categories.getByRole('button', { name: 'Images only', exact: true })
        ).toHaveCount(0);
        await categories.getByRole('button', { name: 'Unmatched audio', exact: true }).click();
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(0);
        await expect(
          drawer.getByText(
            label('gallery.videoReview.musicViewEmpty').replace(
              '{all}',
              label('gallery.videoReview.musicAll')
            ),
            { exact: true }
          )
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath('music-empty-view.png'),
          fullPage: false,
        });
        await categories
          .getByRole('button', { name: label('gallery.videoReview.musicAll'), exact: true })
          .click();
        await expect(drawer.locator('.review-preset-count')).toContainText('36');
        await categories.getByRole('button', { name: 'Music tagged', exact: true }).click();
        await search.fill('Song 01');
        await search.press('Enter');
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(0);
        await search.fill('Song 00');
        await search.press('Enter');
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(1);
        await categories.getByRole('button', { name: 'All media', exact: true }).click();
        await search.fill('');
        await search.press('Enter');
        await expect(drawer.locator('.review-preset-count')).toContainText('36');
        await categories
          .getByRole('button', { name: label('gallery.videoReview.musicAll'), exact: true })
          .click();
        await search.fill('not-existing');
        await search.press('Enter');
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(0);
        await expect(
          drawer.getByText(label('gallery.videoReview.musicSearchEmpty'), { exact: true })
        ).toBeVisible();
        await expect(cancel).toBeVisible();
        await search.fill('Song 00');
        await search.press('Enter');
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(1);
        await search.press('Space');
        await expect
          .poll(() =>
            review
              .locator('video')
              .first()
              .evaluate((node: HTMLVideoElement) => node.paused)
          )
          .toBe(true);
        await search.fill('Song 00');
        await search.press('Enter');

        // Footer buttons stay on one non-overlapping row.
        await expect
          .poll(async () => {
            const boxes = await Promise.all([
              upload.boundingBox(),
              cancel.boundingBox(),
              addFooter.boundingBox(),
            ]);
            if (boxes.some((box) => !box)) return false;
            const [uploadBox, cancelBox, addBox] = boxes;
            return (
              uploadBox!.x + uploadBox!.width <= cancelBox!.x + 1 &&
              cancelBox!.x + cancelBox!.width <= addBox!.x + 1
            );
          })
          .toBe(true);
        await page.screenshot({
          path: info.outputPath('music-library-search.png'),
          fullPage: false,
        });

        // Separate audition does not commit; Escape closes drawer, stops preview, restores focus.
        const row = drawer.locator('[role="listitem"]').first();
        await row
          .getByRole('button', { name: `${label('gallery.videoReview.musicPlay')}:` })
          .click();
        await expect(
          row.getByRole('button', { name: `${label('gallery.videoReview.musicStop')}:` })
        ).toBeVisible();
        await expect(addFooter).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
        await expect(review).toBeVisible();
        await expect(trigger).toBeFocused();
        await expect
          .poll(() =>
            review
              .locator('video')
              .first()
              .evaluate((node: HTMLVideoElement) => node.paused)
          )
          .toBe(true);

        // Reopen, select draft, and add via footer Add button.
        const addTrigger = await openAudioDrawer(review, lane, label);
        if (variant.width < 1280) await revealDrawerAtRight(review);
        await expect(drawer).toBeVisible();
        await expect(
          drawer.getByRole('button', {
            name: `${label('gallery.videoReview.musicStop')}:`,
          })
        ).toHaveCount(0);
        await search.fill('Song 00');
        await search.press('Enter');
        await expect(drawer.locator('[role="listitem"]')).toHaveCount(1);
        await row.locator('.review-preset-card').click();
        await expect(addFooter).toBeEnabled();
        await addFooter.click();
        await expect(drawer).toHaveCount(0);
        await expect(addTrigger).toBeFocused();
        await expect(review.locator(`[data-audio-lane="${lane}"] [data-audio-id]`)).toHaveCount(1);
        await page.screenshot({ path: info.outputPath('music-inserted.png'), fullPage: false });
        await expect.poll(() => libraryCounts(page)).toEqual([37, 2]);
        const button = (key: Parameters<typeof translate>[0]) =>
          review.getByRole('button', { name: label(key), exact: true });
        const clips = review.locator(`[data-audio-lane="${lane}"] [data-audio-id]`);
        const selectedId = await clips.first().getAttribute('data-audio-id');
        await button('gallery.videoReview.undo').click();
        await expect(clips).toHaveCount(0);
        expect(await libraryCounts(page)).toEqual([37, 2]);
        await button('gallery.videoReview.redo').click();
        await expect(clips).toHaveCount(1);
        await expect(clips.first()).toHaveAttribute('data-audio-id', selectedId!);
        await closeReview(page, review, label);
        await reopenSavedReview(page, review);
        await expect(clips).toHaveCount(1);
        await expect(clips.first()).toHaveAttribute('data-audio-id', selectedId!);
        if (variant.width === 1920) {
          const download = page.waitForEvent('download');
          await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
          const result = await download;
          await result.saveAs(info.outputPath('library-music.webm'));
          expect(await result.failure()).toBeNull();
          expect(
            (await readFile(info.outputPath('library-music.webm'))).byteLength
          ).toBeGreaterThan(0);
        }

        // Undo frees the captured insertion position while retaining the selected source in history.
        await button('gallery.videoReview.undo').click();
        await expect(clips).toHaveCount(0);
        const uploadTrigger = await openAudioDrawer(review, lane, label);
        if (variant.width < 1280) await revealDrawerAtRight(review);
        await expect(drawer).toBeVisible();
        const chooser = page.waitForEvent('filechooser');
        await upload.click();
        await (
          await chooser
        ).setFiles({
          name: 'Uploaded music.wav',
          mimeType: 'audio/wav',
          buffer: await readFile(new URL('../fixtures/review-voice-speech.wav', import.meta.url)),
        });
        await expect(drawer).toHaveCount(0);
        await expect(uploadTrigger).toBeFocused();
        await expect(clips).toHaveCount(1);
        const uploadedId = await clips.first().getAttribute('data-audio-id');
        expect(uploadedId).not.toBe(selectedId);
        await expect.poll(() => libraryCounts(page)).toEqual([38, 3]);
        await button('gallery.videoReview.undo').click();
        await expect(clips).toHaveCount(0);
        expect(await libraryCounts(page)).toEqual([38, 3]);
        await button('gallery.videoReview.redo').click();
        await expect(clips).toHaveCount(1);
        await expect(clips.first()).toHaveAttribute('data-audio-id', uploadedId!);
        await closeReview(page, review, label);
        await reopenSavedReview(page, review);
        await expect(clips).toHaveCount(1);
        await expect(clips.first()).toHaveAttribute('data-audio-id', uploadedId!);
        expect(await libraryCounts(page)).toEqual([38, 3]);
        await page.screenshot({
          path: info.outputPath('music-upload-reopened.png'),
          fullPage: false,
        });
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
