import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { test, expect } from '../support/extension-fixture';

for (const theme of ['light', 'dark'] as const) {
  test(
    `gallery storage menu stays readable over changing content in ${theme}`,
    { tag: `@release-gallery-${theme}` },
    async ({ page, extensionId }, testInfo) => {
      await page.setViewportSize({ width: 1024, height: 640 });
      await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(
        (value) =>
          chrome.storage.local.set({
            'sniptale-theme-preference': value,
            'sniptale-locale-preference': value === 'light' ? 'ru' : 'en',
          }),
        theme
      );
      await page.reload();
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.locator('[data-ui="gallery.header.storage"] > button').click();
      const menu = page.locator('[data-ui="gallery.header.storage-menu"]');
      await expect(menu).toBeVisible();
      await expect(menu.locator('[role="menuitem"]:enabled').first()).toBeFocused();
      await page.evaluate(() => document.fonts.ready);
      const bounds = await menu.boundingBox();
      if (!bounds) throw new Error('Storage menu has no bounds');
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(1024);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(640);
      await menu.evaluate((element) => {
        const backdrop = document.createElement('div');
        backdrop.dataset.testBackdrop = 'true';
        Object.assign(backdrop.style, {
          position: 'absolute',
          inset: '0',
          zIndex: '-1',
          background: 'white',
          pointerEvents: 'none',
        });
        // Place the test content below the menu's own surface in the same parent stacking context.
        const rect = element.getBoundingClientRect();
        const parent = element.parentElement;
        if (!parent) throw new Error('Storage menu parent missing');
        parent.append(backdrop);
        const parentRect = parent.getBoundingClientRect();
        Object.assign(backdrop.style, {
          inset: 'auto',
          left: `${rect.left - parentRect.left}px`,
          top: `${rect.top - parentRect.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          zIndex: '49',
        });
      });
      const clip = {
        x: bounds.x + 12,
        y: bounds.y + 12,
        width: bounds.width - 24,
        height: bounds.height - 24,
      };
      // Wait for two identical frames on each fixed background. Compare the backgrounds once.
      const settledInterior = async () => {
        const capture = () => page.screenshot({ clip, animations: 'disabled' });
        let previous = await capture();
        await expect
          .poll(async () => {
            const current = await capture();
            const stable = current.equals(previous);
            previous = current;
            return stable;
          })
          .toBe(true);
        await expect(menu).toBeVisible();
        expect(await menu.boundingBox()).toEqual(bounds);
        return previous;
      };
      const white = await settledInterior();
      await page.locator('[data-test-backdrop]').evaluate((element) => {
        if (element instanceof HTMLElement)
          element.style.background =
            'repeating-linear-gradient(45deg, black 0 8px, #ff0088 8px 16px)';
      });
      const busy = await settledInterior();
      await page.screenshot({
        path: testInfo.outputPath(`gallery-menu-${theme}.png`),
        fullPage: false,
      });
      expect(
        busy.equals(white),
        'menu interior must shield text and icons from underlying content'
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
    }
  );
}

test('gallery cold and repeated startup show loading before the complete shell', async ({
  page,
  extensionId,
}) => {
  await page.addInitScript(() => {
    const states = new Set<string>();
    new MutationObserver(() => {
      const loading = document.querySelectorAll('[data-ui="gallery.loading"]').length;
      const sidebar = document.querySelectorAll('[data-ui="gallery.sidebar.shell"]').length;
      const header = document.querySelectorAll('[data-ui="gallery.header.storage"]').length;
      if (!loading && !sidebar && !header) return;
      states.add(`${loading}:${sidebar}:${header}`);
      document.documentElement.dataset.galleryLoadingProof = [...states].join(';');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await expect(page.locator('[data-ui="gallery.sidebar.shell"]')).toBeVisible();
    const states = await page.locator('html').getAttribute('data-gallery-loading-proof');
    expect(states?.split(';')).toEqual(['1:0:0', '0:1:1']);
    await expect(page.locator('[data-ui="gallery.loading"]')).toHaveCount(0);
    if (attempt === 0) await page.reload();
  }
});

test('gallery measures its late-mounted grid and scrolls beyond the first virtual rows', async ({
  page,
  extensionId,
}, testInfo) => {
  await page.setViewportSize({ width: 2557, height: 1301 });
  const url = `chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`;
  await page.goto(url);
  await expect(page.locator('[data-ui="gallery.sidebar.shell"]')).toBeVisible();
  await page.evaluate(async (fixture) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(fixture.databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['recordings', 'media_library'], 'readwrite');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    for (let index = 0; index < 160; index += 1) {
      const id = `grid-proof-${index}`;
      tx.objectStore('recordings').put({ ...fixture.records.recordings[0], id });
      tx.objectStore('media_library').put({
        ...fixture.records.media_library[0],
        id: `recording:${id}`,
        filename: `${id}.webm`,
        createdAt: 1000 + index,
        source: { kind: 'recording', recordingId: id },
      });
    }
    await done;
    db.close();
  }, betaV1Fixture);
  await page.reload();
  const surface = page.locator('[data-ui="gallery.content.surface"]');
  const cards = surface.locator('[data-gallery-keyboard-id]');
  await expect(cards.first()).toBeVisible();
  const rightGap = () =>
    surface.evaluate((element) => {
      const cards = Array.from(element.querySelectorAll('[data-gallery-keyboard-id]'));
      const right = Math.max(...cards.map((card) => card.getBoundingClientRect().right));
      return element.getBoundingClientRect().right - right;
    });
  await expect.poll(rightGap).toBeLessThan(40);
  const firstId = await cards.first().getAttribute('data-gallery-keyboard-id');
  await surface.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => cards.first().getAttribute('data-gallery-keyboard-id')).not.toBe(firstId);
  await expect(cards.last()).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(rightGap).toBeLessThan(40);
  await surface.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.locator('[data-ui="gallery.sidebar.toggle"]').click();
  await expect.poll(rightGap).toBeLessThan(40);
  await page.screenshot({ path: testInfo.outputPath('gallery-grid-after-loading.png') });
});
