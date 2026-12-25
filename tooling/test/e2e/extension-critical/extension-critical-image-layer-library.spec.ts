import { applyHarnessBootstrap, EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { expect, test } from '../support/extension-fixture';
import { translate } from '../support/catalog-fixture';
import { installBrowserLocaleBeforeNavigation } from '../../support/browser-preferences';

for (const viewport of [
  { width: 1280, height: 560, locale: 'en', theme: 'light' },
  { width: 1920, height: 900, locale: 'ru', theme: 'dark' },
] as const) {
  test(`image insertion library inside layers at ${viewport.width}×${viewport.height}`, async ({
    page,
    hostOrigin,
  }, info) => {
    const text = (key: Parameters<typeof translate>[0]) => translate(key, viewport.locale);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await applyHarnessBootstrap(page, {
      storage: {
        'sniptale-locale-preference': viewport.locale,
        'sniptale-theme-preference': viewport.theme,
      },
    });
    await installBrowserLocaleBeforeNavigation(page, viewport.locale);
    await page.addInitScript(() => {
      const makePng = (width: number, height: number, color: string) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d')!;
        context.fillStyle = color;
        context.fillRect(0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png');
        const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]!), (byte) => byte.charCodeAt(0));
        return { dataUrl, blob: new Blob([bytes], { type: 'image/png' }) };
      };
      const { dataUrl } = makePng(420, 260, '#314574');
      const buildAsset = (
        id: string,
        kind: 'image' | 'screenshot',
        filename: string,
        tags: string[]
      ) => {
        const { blob } = makePng(120, 80, kind === 'screenshot' ? '#38a8dd' : '#dc8140');
        const createdAt = 1700000000000;
        return {
          entry: {
            id,
            kind,
            filename,
            tags,
            blob,
            createdAt,
            updatedAt: createdAt,
            source: { kind: 'screenshot' as const },
            originalFilename: filename,
            size: blob.size,
            mimeType: 'image/png',
            width: 120,
            height: 80,
            duration: null,
            sourceUrl: kind === 'screenshot' ? 'https://dashboard.example.test/' : null,
            sourceTitle: null,
            sourceFavicon: null,
          },
          thumbnail: {
            assetId: id,
            blob: makePng(12, 8, '#8292a3').blob,
            createdAt,
            updatedAt: createdAt,
            width: 12,
            height: 8,
          },
        };
      };
      window.__sniptaleHarnessBootstrap = {
        ...window.__sniptaleHarnessBootstrap,
        editorBootstrapPayload: { dataUrl, title: 'Image library proof' },
        mediaLibrary: [
          buildAsset('library-dashboard', 'screenshot', 'Dashboard', ['work']),
          buildAsset('library-poster', 'image', 'Poster.png', ['art']),
        ],
      };
    });
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await page.bringToFront();
    const ui = (id: string) => page.locator(`[data-ui="${id}"]`);
    await expect
      .poll(() =>
        page.evaluate(() => window.__sniptaleEditorHarness?.getInteractionState().historyReady)
      )
      .toBe(true);
    await ui('editor.floating.layers.mode.layers').click();
    const menuButton = ui('editor.floating.document-bar.menu-button');
    await menuButton.click();
    const images = ui('editor.recent-images.item');
    await expect(images).toHaveCount(3);
    await expect(images.first()).toHaveAttribute('aria-current', 'true');
    const menuBox = (await ui('editor.recent-images.panel').getByRole('menu').boundingBox())!;
    const barBox = (await ui('editor.floating.document-bar.surface').boundingBox())!;
    expect(Math.abs(menuBox.x - barBox.x)).toBeLessThanOrEqual(8);
    await page.keyboard.press('End');
    await expect(images.last()).toBeFocused();
    await page.screenshot({
      path: info.outputPath('recent-images.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(menuButton).toBeFocused();
    const trigger = ui('editor.layers.add-image');
    await trigger.click();
    const drawer = ui('editor.layers.image-library');
    const items = drawer.locator('[data-ui="editor.layers.image-library.item"]');
    const search = drawer.getByRole('searchbox');
    await expect(items.filter({ hasText: 'Poster.png' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Dashboard' })).toHaveCount(1);
    await expect(search).toBeFocused();
    const frame = ui('editor.layers.panel-frame');
    expect(
      await drawer.evaluate((node) => !!node.closest('[data-ui="editor.layers.panel-frame"]'))
    ).toBe(true);
    await expect(frame.locator('[data-ui="editor.layers.panel-header"]')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('image-library.png'), animations: 'disabled' });

    await drawer
      .getByRole('button', { name: text('editor.imageLayerLibrary.image'), exact: true })
      .click();
    await expect(items.filter({ hasText: 'Poster.png' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Dashboard' })).toHaveCount(0);
    await drawer
      .getByRole('button', { name: text('editor.imageLayerLibrary.screenshot'), exact: true })
      .click();
    await search.fill('work dashboard.example.test');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('Dashboard');
    const initial = await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects());
    await drawer.locator('[data-ui="editor.layers.image-library.open-preview"]').click();
    const preview = ui('editor.layers.image-library.preview-image');
    await expect(preview).toBeVisible();
    await expect
      .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(120);
    expect(await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects())).toEqual(
      initial
    );
    await page.screenshot({ path: info.outputPath('image-preview.png'), animations: 'disabled' });
    if (viewport.width === 1280) {
      await drawer
        .getByRole('button', { name: text('editor.imageLayerLibrary.backToLibrary'), exact: true })
        .click();
      await expect(search).toHaveValue('work dashboard.example.test');
    }
    await ui('editor.layers.image-library.insert').click();
    await expect(drawer).toHaveCount(0);
    await expect(frame.getByText('Dashboard', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window
              .__sniptaleEditorHarness!.getCanvasObjects()
              .find((object) => object['sniptaleType'] === 'image')?.['sourceWidth']
        )
      )
      .toBe(120);
    const sourceId = initial.find((object) => object['sniptaleType'] === 'source-image')?.[
      'sniptaleId'
    ];
    expect(sourceId).toBeTruthy();
    expect(
      await page.evaluate(
        (id) =>
          window
            .__sniptaleEditorHarness!.getCanvasObjects()
            .some((object) => object['sniptaleId'] === id),
        sourceId
      )
    ).toBe(true);
    await trigger.click();
    const file = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png'));
    const choosing = page.waitForEvent('filechooser');
    await drawer
      .getByRole('button', { name: text('editor.imageLayerLibrary.fromComputer'), exact: true })
      .click();
    await (
      await choosing
    ).setFiles({
      name: 'Computer image.png',
      mimeType: 'image/png',
      buffer: Buffer.from(file.split(',')[1]!, 'base64'),
    });
    await expect(drawer).toHaveCount(0);
    await expect(frame.getByText('Computer image.png', { exact: true })).toBeVisible();

    if (viewport.width === 1920) {
      await page.evaluate(() => {
        const read = FileReader.prototype.readAsDataURL;
        FileReader.prototype.readAsDataURL = function (blob) {
          if (!(blob instanceof File) || blob.name !== 'Dashboard') {
            read.call(this, blob);
            return;
          }
          FileReader.prototype.readAsDataURL = read;
          document.body.dataset.libraryReadPending = 'true';
          document.addEventListener('releaseLibraryRead', () => read.call(this, blob), {
            once: true,
          });
        };
      });
      await trigger.click();
      await drawer
        .locator('[data-ui="editor.layers.image-library.item"]')
        .filter({ hasText: 'Dashboard' })
        .click();
      const insert = ui('editor.layers.image-library.insert');
      await insert.click();
      await expect(page.locator('body')).toHaveAttribute('data-library-read-pending', 'true');
      await ui('editor.floating.document-bar.menu-button').click();
      const recent = ui('editor.recent-images.panel');
      await recent.locator('[data-asset-id="library-poster"]').click();
      await expect(recent).toHaveCount(0);
      await expect(ui('editor.floating.document-bar.title')).toContainText('Poster');
      await page.evaluate(() => document.dispatchEvent(new Event('releaseLibraryRead')));
      await expect(insert).toBeEnabled();
      expect(
        await page.evaluate(() =>
          window.__sniptaleEditorHarness!.getCanvasObjects().map((object) => object['sniptaleType'])
        )
      ).toEqual(['source-image']);
    }
  });
}
