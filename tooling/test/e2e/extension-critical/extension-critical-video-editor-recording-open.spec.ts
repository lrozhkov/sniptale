import { test, expect } from '../support/extension-fixture';
import { expectReviewColorBars, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';

for (const reviewed of [false, true]) {
  test(`recording opens in the editor after metadata admission (reviewed=${reviewed})`, async ({
    page,
    extensionId,
  }, info) => {
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    await page.goto(`${base}/gallery/index.html`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12 },
      false,
      false,
      undefined,
      undefined,
      { modeChoice: 'manual' }
    );
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const source = 'recording:beta-v1-recording';
    let previous: string | null = null;
    if (reviewed) {
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get('mediaId')?.startsWith('recording:quick-project:') === true
      );
      previous = new URL(page.url()).searchParams.get('mediaId');
      if (!previous) throw new Error('Review identity missing');
      expect((await readNativeReviewWorkspace(page, previous))?.sourceMediaId).toBe(source);
    }
    await page.goto(`${base}/video-editor/index.html?id=beta-v1-recording`);
    await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
    await expect(page).toHaveURL((url) => url.searchParams.has('workspaceId'));
    const id = new URL(page.url()).searchParams.get('workspaceId');
    if (!id) throw new Error('Review identity missing');
    if (previous) {
      expect(id).not.toBe(previous);
      expect((await readNativeReviewWorkspace(page, previous))?.sourceMediaId).toBe(source);
    }
    expect((await readNativeReviewWorkspace(page, id))?.sourceMediaId).toBe(source);
    await expectReviewColorBars(page);
    await page.screenshot({ path: info.outputPath('opened-recording.png'), fullPage: false });
  });
}
