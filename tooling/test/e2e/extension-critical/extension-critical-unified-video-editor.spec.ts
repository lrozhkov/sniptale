import { readFile } from 'node:fs/promises';
import { test as base, expect, type Page } from '@playwright/test';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { translate } from '../support/catalog-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import {
  seedReviewWebcamBundle,
  clickReviewExport,
  expectReviewColorBars,
} from '../support/quick-editor-media-fixture';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';

// Each case inspects an entire profile and can keep several editors open.
const test = base.extend<{ extension: Awaited<ReturnType<typeof launchExtensionBrowser>> }>({
  extension: async ({}, use) => {
    const launched = await launchExtensionBrowser();
    try {
      await use(launched);
    } finally {
      await closeExtensionBrowser(launched, { removeUserDataDir: true });
    }
  },
});
const secondId = 'recording:beta-v1-recording';
const dialog = '[data-ui="gallery.videoReview.dialog"]';

/** The clock is screen one. The second display has colour bars and a separate camera. */
async function seedGroup(page: Page) {
  await seedReviewWebcamBundle(page);
  const files = await Promise.all(
    ['review-webcam-clock-10fps.webm', 'review-voice-speech.wav'].map(async (name) =>
      (await readFile(new URL('../fixtures/' + name, import.meta.url))).toString('base64')
    )
  );
  await page.evaluate(
    async ({ fixture, files }) => {
      const dir = await (
        await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
      ).getDirectoryHandle('objects');
      const tracks = await Promise.all(
        files.map(async (encoded, index) => {
          const id = index ? 'separate-mic' : 'first-display';
          const assetId = id + '-asset';
          const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
          const writer = await (
            await dir.getFileHandle(assetId, { create: true })
          ).createWritable();
          await writer.write(bytes);
          await writer.close();
          const filename = index ? 'mic.wav' : 'screen-one.webm';
          const recordingGroup = {
            groupId: 'webcam-proof',
            role: index ? 'microphone' : 'display',
            order: index ? 3 : 0,
            sourceLabel: index ? 'Voice' : 'Display one',
          };
          return {
            id,
            assetId,
            filename,
            recordingGroup,
            size: bytes.length,
            mimeType: index ? 'audio/wav' : 'video/webm',
          };
        })
      );
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(fixture.databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction(
          ['recordings', 'media_library', 'asset_refs', 'asset_owners'],
          'readwrite'
        );
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
        for (const store of ['recordings', 'media_library']) {
          for (const [index, id] of ['beta-v1-recording', 'webcam-clock'].entries()) {
            const table = tx.objectStore(store);
            const request = table.get(store === 'recordings' ? id : 'recording:' + id);
            request.onsuccess = () =>
              table.put({
                ...request.result,
                recordingGroup: {
                  ...request.result.recordingGroup,
                  sourceLabel: index ? 'Camera' : 'Display two',
                  order: index + 1,
                },
              });
          }
        }
        for (const { assetId, ...track } of tracks) {
          const { id, mimeType, size } = track;
          tx.objectStore('recordings').put({ ...fixture.records.recordings[0], ...track, assetId });
          tx.objectStore('media_library').put({
            ...fixture.records.media_library[0],
            ...track,
            id: 'recording:' + id,
            originalFilename: track.filename,
            source: { kind: 'recording', recordingId: id },
            width: 160,
            height: 90,
            duration: 12,
          });
          tx.objectStore('asset_refs').put({
            ...fixture.records.asset_refs[0],
            assetId,
            mimeType,
            size,
            location: { kind: 'opfs', objectKey: 'objects/' + assetId },
          });
          tx.objectStore('asset_owners').put({
            ...fixture.records.asset_owners[0],
            ownerId: id,
            assetId,
          });
        }
        await done;
      } finally {
        db.close();
      }
    },
    { fixture: betaV1Fixture, files }
  );
}

async function counts(page: Page) {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const stores = ['recordings', 'video_projects', 'video_workspaces'];
    const tx = db.transaction(stores, 'readonly');
    try {
      return await Promise.all(
        stores.map(
          (store) =>
            new Promise<number>((resolve, reject) => {
              const request = tx.objectStore(store).count();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            })
        )
      );
    } finally {
      db.close();
    }
  }, betaV1Fixture.databaseName);
}

async function cutSelection(page: Page) {
  const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
  const lane = await plane.getAttribute('data-active-tool-lane');
  const target = plane.locator(
    lane === 'source'
      ? '[data-ui="gallery.videoReview.sourceLane"]'
      : '[data-ui="gallery.videoReview.ruler"]'
  );
  const box = (await target.boundingBox())!;
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  const x = (t: number) => box.x + (box.width * t) / duration;
  const y = box.y + (lane === 'source' ? 2 : 12);
  await page.mouse.move(x(2.1), y);
  await page.mouse.down();
  await page.mouse.move(x(4.1), y, { steps: 8 });
  await page.mouse.up();
}

async function closeEditor(page: Page) {
  await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page.getByRole('menuitem', { name: /^(Close|Закрыть)$/u }).click();
  await expect(page.locator(dialog)).toHaveCount(0);
}

async function checkRenderedEdit(page: Page, output: string, locale: 'en' | 'ru') {
  const editor = page.locator(dialog);
  const downloading = page.waitForEvent('download', { timeout: 60000 });
  await clickReviewExport(
    (key) => editor.getByRole('button', { name: translate(key, locale), exact: true }),
    'gallery.videoReview.downloadVideo'
  );
  const download = await downloading;
  await download.saveAs(output);
  const bytes = await readFile(output);
  const result = await page.evaluate(async (encoded) => {
    const data = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const audio = new AudioContext();
    const url = URL.createObjectURL(new Blob([data], { type: 'video/webm' }));
    try {
      const video = document.createElement('video');
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('error', () => reject(Error('Failed to decode export')));
        video.onloadedmetadata = () => {
          video.currentTime = 1.5;
        };
        video.onseeked = () => resolve();
        video.src = url;
      });
      const probe = document.createElement('canvas').getContext('2d')!;
      probe.drawImage(video, 0, 0, 64, 36);
      const rgba = probe.getImageData(0, 0, 64, 36).data;
      const red = rgba.some(
        (v, i) => i % 4 === 0 && v > 150 && rgba[i + 1]! < 100 && rgba[i + 2]! < 100
      );
      const green = rgba.some(
        (v, i) => i % 4 === 1 && v > 150 && rgba[i - 1]! < 100 && rgba[i + 1]! < 100
      );
      const sound = await audio.decodeAudioData(data.buffer);
      return {
        red,
        green,
        duration: sound.duration,
        audible: sound.getChannelData(0).some((value) => Math.abs(value) > 0.01),
      };
    } finally {
      URL.revokeObjectURL(url);
      await audio.close();
    }
  }, bytes.toString('base64'));
  expect(result).toMatchObject({ red: true, green: true, audible: true });
  // The cut removes 2 s from the 12.008 s fixture. Allow one video frame and codec padding.
  expect(Math.abs(result.duration - 10.008)).toBeLessThan(0.08);
}

test('popup, group, review, inspector and separate tabs keep the second screen and one saved edit', async ({
  extension,
}, info) => {
  const { context, extensionId } = extension;
  const page = await context.newPage();
  test.setTimeout(150_000);
  context.setDefaultTimeout(12000);
  const locale = page.viewportSize()!.width === 1280 ? 'ru' : 'en';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const base = 'chrome-extension://' + extensionId + '/apps/extension/src/';
  const gallery = base + 'gallery/index.html';
  const snap = (target: Page, name: string) =>
    target.screenshot({
      path: info.outputPath(name + '.png'),
      fullPage: false,
      animations: 'disabled',
    });
  await page.goto(gallery);
  await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
  await page.evaluate(async (locale) => {
    await chrome.storage.local.set({ 'sniptale-locale-preference': locale });
    localStorage.setItem('sniptale-locale-preference', locale);
  }, locale);
  await seedGroup(page);
  const popup = await context.newPage();
  await popup.goto(base + 'popup/index.html');
  await popup.locator('[data-ui="popup.app.tabs"] button[data-page="menu"]').click();
  const waitForEditor = () =>
    context.waitForEvent('page', {
      predicate: async (candidate) => {
        await candidate.waitForLoadState('domcontentloaded');
        return candidate.url().startsWith(base + 'video-editor/index.html');
      },
    });
  const [editor] = await Promise.all([
    waitForEditor(),
    popup
      .locator('[data-ui="popup.menu.workspace"]')
      .getByRole('button', { name: /^(Video editor|Редактор видео)$/u })
      .click(),
  ]);
  const start = editor.locator('[data-ui="editor.start"]');
  await expect(start).toBeVisible();
  await snap(editor, 'welcome');
  await expect.soft(start.locator('section')).toHaveCSS('margin-block-start', '32px');
  await expect(editor.locator('[data-ui="gallery.page.root"]')).toHaveCount(0);
  const startTitle = label('videoEditor.app.documentTitle');
  expect.soft(await editor.title()).toBe(startTitle);
  expect.soft(await editor.locator('html').getAttribute('lang')).toBe(locale);
  const picker = editor.locator('[data-ui="video.start.picker"]');
  const selectGroup = async () => {
    await editor.locator('[data-ui="editor.start.actions"] button').first().click();
    await picker
      .getByText(/screen-one\.webm|beta-v1\.webm/u)
      .first()
      .click();
    await expect(
      picker.getByText(label('gallery.videoReview.startMainScreen'), { exact: true })
    ).toBeVisible();
    await expect(picker.getByText(/1 · Display one/u)).toBeVisible();
    await expect(picker.getByText(/2 · Display two/u)).toBeVisible();
    await expect(picker.getByText(/Camera|Voice/u)).toHaveCount(0);
  };
  await selectGroup();
  await snap(editor, 'group');
  await editor.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect(await counts(editor)).toEqual([4, 0, 0]);
  await selectGroup();
  await picker.getByText(/2 · Display two/u).click();
  const review = editor.locator(dialog);
  await expect(editor).toHaveURL((url) => url.searchParams.get('mediaId') === secondId);
  await review.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
  await expect(editor).toHaveURL((url) => url.searchParams.has('workspaceId'));
  const saved = editor.url();
  const workspaceId = new URL(saved).searchParams.get('workspaceId')!;
  expect(workspaceId).not.toEqual(secondId);
  await expect(review.locator('canvas[data-preview-front=true]').first()).toBeVisible();
  await expect(review.locator('[data-ui="gallery.videoReview.webcamOverlay"]')).toBeVisible();
  await expect
    .soft(review.locator('[data-ui="gallery.videoReview.inspector"]'))
    .toHaveCSS('padding-inline-start', '12px');
  await expect(review.locator('[data-review-header-track="source"]')).toHaveCSS(
    'padding-inline-start',
    '8px'
  );
  await review
    .getByRole('button', { name: label('gallery.videoReview.cutMode'), exact: true })
    .click();
  await cutSelection(editor);
  const cut = (target: Page) =>
    target.locator(dialog).getByRole('button', { name: /^(Cut|Вырезано) · [0-9.,]+ – [0-9.,]+$/u });
  await expect(cut(editor)).toBeVisible();
  const cutLabel = await cut(editor).getAttribute('aria-label');
  await expect(
    review.getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
  ).toBeEnabled();
  await cut(editor).focus();
  await editor.keyboard.press('Control+z');
  await expect(cut(editor)).toHaveCount(0);
  await expect(
    review.getByRole('button', { name: label('gallery.videoReview.redo'), exact: true })
  ).toBeEnabled();
  await review.locator('[data-ui="gallery.videoReview.moreActions"]').focus();
  await editor.keyboard.press('Control+Shift+z');
  await expect(cut(editor)).toBeVisible();
  await expect(editor).not.toHaveTitle(startTitle);
  await snap(editor, 'cut');
  await closeEditor(editor);
  const recent = editor.locator('[data-ui="editor.start.project"]');
  await expect(recent).toHaveCount(1);
  expect.soft(await editor.title()).toBe(startTitle);
  expect((await readNativeReviewWorkspace(editor, workspaceId))?.sourceMediaId).toBe(secondId);
  await recent.click();
  await expect(editor).toHaveURL(saved);
  await expect(cut(editor)).toBeVisible();
  await closeEditor(editor);
  await page.bringToFront();
  await page.goto(gallery);
  const card = page.locator('[data-ui="gallery.recording-group.card"]');
  await expect(card).toBeVisible();
  await card.focus();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: label('gallery.preview.reviewMenu') });
  await expect(menu).toBeVisible();
  await snap(page, 'group-menu');
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  const viewport = page.viewportSize()!;
  await card.evaluate((element) => {
    element.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: innerWidth - 24,
        clientY: innerHeight - 24,
        button: 2,
      })
    );
  });
  const bounds = await menu.boundingBox();
  expect.soft(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
  expect.soft(bounds!.x + bounds!.width).toBeGreaterThan(viewport.width - 40);
  await snap(page, 'lower-edge');
  if (viewport.width === 1920) {
    await page.keyboard.press('ArrowDown');
    const second = menu.getByRole('menuitem').nth(1);
    await expect(second).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 560 });
    await expect.soft(menu).toBeInViewport({ ratio: 1, timeout: 2000 });
    await expect.soft(second).toBeFocused();
    await snap(page, 'resized-menu');
    await page.setViewportSize(viewport);
  }
  await page.keyboard.press('Escape');
  await card.locator('[data-ui="gallery.videoReview.menu"]').click();
  await menu.getByText(label('gallery.videoReview.enter'), { exact: true }).click();
  await expect(menu.getByText(/1 · Display one/u)).toBeVisible();
  await expect.soft(menu.getByText(label('gallery.videoReview.startMainHint'))).toBeVisible();
  await expect(menu.locator('img')).toHaveCount(2);
  await expect
    .poll(() =>
      menu
        .locator('img')
        .evaluateAll((elements) =>
          elements.every((item) => (item as HTMLImageElement).naturalWidth > 0)
        )
    )
    .toBe(true);
  await snap(page, 'screens');
  await menu.getByText(/2 · Display two/u).click();
  await expect(menu.getByRole('menuitem')).toHaveCount(3);
  await menu.getByRole('menuitem').nth(1).click();
  await expect(cut(page)).toBeVisible();
  expect(await cut(page).getAttribute('aria-label')).toBe(cutLabel);
  await expect(page).toHaveURL((url) => url.searchParams.get('mediaId') === workspaceId);
  await expectReviewColorBars(page);
  await snap(page, 'gallery-overlay');
  await closeEditor(page);
  await card
    .getByRole('button', { name: /Display two/u })
    .first()
    .click();
  const inspector = page.locator('[data-ui="gallery.preview.inspector"]');
  await inspector.locator('[data-ui="gallery.videoReview.enter"]').click();
  const tabs = inspector.locator('[data-ui="gallery.videoReview.newTab"]');
  await expect(tabs).toHaveCount(2);
  const name = inspector.locator('input').first();
  await name.fill('Draft name');
  const before = page.url();
  await snap(page, 'inspector');
  const [newTab] = await Promise.all([waitForEditor(), tabs.first().click()]);
  await expect(newTab).toHaveURL(saved);
  await expect(cut(newTab)).toBeVisible();
  expect(await cut(newTab).getAttribute('aria-label')).toBe(cutLabel);
  await expect(page).toHaveURL(before);
  await expect(name).toHaveValue('Draft name');
  expect(await counts(page)).toEqual([4, 0, 1]);
  await expectReviewColorBars(newTab);
  await snap(newTab, 'separate');
  await closeEditor(newTab);
  await page.bringToFront();
  await inspector.locator('.gallery-preview-related').first().click();
  await expect(cut(page)).toBeVisible();
  await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page
    .getByRole('menuitem', { name: label('gallery.videoReview.back'), exact: true })
    .click();
  await expect(inspector).toBeVisible();
  await expect(name).toHaveValue('Draft name');
  await expect(inspector.locator('[data-ui="gallery.videoReview.enter"]')).toBeFocused();
  await editor.bringToFront();
  await recent.click();
  await expect(cut(editor)).toBeVisible();
  await checkRenderedEdit(editor, info.outputPath('screen-two.webm'), locale);
  expect(await counts(editor)).toEqual([4, 0, 1]);
});

test('a stale standalone writer keeps its text while Gallery saves and can retry after reload', async ({
  extension,
}, info) => {
  const { context, extensionId } = extension;
  const page = await context.newPage();
  test.setTimeout(120000);
  context.setDefaultTimeout(15000);
  const base = 'chrome-extension://' + extensionId + '/apps/extension/src/';
  const locale = page.viewportSize()!.width === 1280 ? 'ru' : 'en';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const button = (target: Page, key: Parameters<typeof translate>[0]) =>
    target.locator(dialog).getByRole('button', { name: label(key), exact: true });
  const field = (target: Page) =>
    target
      .locator(dialog)
      .getByRole('textbox', { name: label('gallery.videoReview.commentText'), exact: true });
  const note = async (target: Page, text: string) => {
    const add = target.locator('[data-ui="gallery.videoReview.feedAddComment"]');
    if (!(await add.isVisible())) await button(target, 'gallery.videoReview.comments').click();
    await add.click();
    await field(target).fill(text);
    await button(target, 'gallery.videoReview.save').click();
  };
  await page.goto(base + 'video-editor/index.html');
  await page.evaluate(async (locale) => {
    await chrome.storage.local.set({ 'sniptale-locale-preference': locale });
    localStorage.setItem('sniptale-locale-preference', locale);
  }, locale);
  await page.locator('[data-ui="editor.start.actions"] button').first().click();
  await page
    .locator('[data-ui="video.start.picker"] input[type=file]')
    .setInputFiles('tooling/test/e2e/fixtures/review-vp8-opus.webm');
  await expect(page.locator('[data-ui="gallery.videoReview.modeChoice.basic"]')).toBeVisible();
  const original = page.url();
  expect(new URL(original).searchParams.has('mediaId')).toBe(true);
  await page.reload();
  await expect(page).toHaveURL(original);
  await page.locator('[data-ui="gallery.videoReview.modeChoice.basic"]').click();
  await note(page, 'Seed');
  await expect(page).toHaveURL((url) => url.searchParams.has('workspaceId'));
  const saved = page.url();
  const id = new URL(saved).searchParams.get('workspaceId')!;
  const history = async () => JSON.stringify((await readNativeReviewWorkspace(page, id))?.history);
  await expect.poll(history).toContain('Seed');
  await page.reload();
  await expect(page).toHaveURL(saved);
  await expect(button(page, 'gallery.videoReview.comments')).toBeEnabled();
  await expect(page.locator('[data-ui="gallery.page.root"]')).toHaveCount(0);
  const gallery = await context.newPage();
  await gallery.goto(base + 'gallery/index.html?mode=edit&mediaId=' + encodeURIComponent(id));
  await expect(gallery.locator(dialog)).toBeVisible();
  await note(gallery, 'Saved in Gallery');
  await expect.poll(history).toContain('Saved in Gallery');
  await page.bringToFront();
  const retry = 'Keep my change';
  await note(page, retry);
  await expect(
    page.getByText(label('gallery.videoReview.conflict'), { exact: true }).first()
  ).toBeVisible();
  const localEdit = page.locator(dialog).getByRole('button', { name: retry, exact: true });
  await expect(localEdit).toHaveText(retry);
  const pendingText = await localEdit.innerText();
  expect(await history()).not.toContain(retry);
  await page.screenshot({ path: info.outputPath('conflict.png'), fullPage: false });
  const reload = page.getByRole('button', {
    name: label('gallery.videoReview.reload'),
    exact: true,
  });
  await reload.click();
  const confirmation = page.getByRole('alertdialog', {
    name: label('gallery.videoReview.reload'),
    exact: true,
  });
  await confirmation
    .getByRole('button', { name: label('gallery.videoReview.reload'), exact: true })
    .click();
  await expect(confirmation).toBeHidden();
  await expect(localEdit).toHaveCount(0);
  await expect(page.getByText('Saved in Gallery', { exact: true })).toBeVisible();
  await note(page, pendingText);
  await expect.poll(history).toContain(retry);
  expect(await history()).toContain('Saved in Gallery');
  await page.reload();
  await expect(page).toHaveURL(saved);
  await expect(button(page, 'gallery.videoReview.comments')).toBeEnabled();
  await button(page, 'gallery.videoReview.comments').click();
  await expect(page.getByText(retry, { exact: true })).toBeVisible();
  await expect(page.getByText('Saved in Gallery', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('accepted.png'), fullPage: false });
});
