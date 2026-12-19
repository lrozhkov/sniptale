import {
  readNativeReviewWorkspaceValue,
  replaceNativeReviewWorkspace,
} from '../support/native-review-workspace';
import { reviewAdvancedContentBaseline } from '../../../../apps/extension/src/features/video/review/document';
import { expect, test } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { parseVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';

for (const locale of ['en', 'ru'] as const) {
  test(`saved review failure preserves data and exposes diagnostics (${locale})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(
      locale === 'ru' ? { width: 1280, height: 560 } : { width: 1920, height: 900 }
    );
    const server = await startHostServer();
    const failures: unknown[] = [];
    page.on('console', async (message) => {
      if (message.type() !== 'error') return;
      const [, event, details] = await Promise.all(message.args().map((arg) => arg.jsonValue()));
      if (event === 'video-review-open-failed') failures.push(details);
    });
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': locale === 'ru' ? 'dark' : 'light',
        },
      });
      await page.goto(
        `${server.origin}${GALLERY_HARNESS_PATH}?theme=${locale === 'ru' ? 'dark' : 'light'}`
      );
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12.01,
      });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const video = dialog.locator('video').first();
      await expect(video).toBeVisible();
      const readProjectId = () => new URL(page.url()).searchParams.get('mediaId');
      await expect.poll(readProjectId).toContain('beta-v1-recording');
      expect(await dialog.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
      await page.screenshot({ path: info.outputPath('editor.png'), fullPage: false });
      if (locale === 'ru') {
        const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        for (const width of [1253, 1254, 1255, 1279, 1280, 1281, 1100]) {
          await page.setViewportSize({ width, height: 560 });
          expect(await dialog.boundingBox()).toEqual({ x: 0, y: 0, width, height: 560 });
          const offset = await scroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
            return node.scrollLeft;
          });
          expect(offset).toBe(Math.max(0, 1254 - width));
        }
        await expect(
          dialog.getByRole('button', { name: label('common.actions.close'), exact: true })
        ).toBeInViewport();
        await page.setViewportSize({ width: 1280, height: 560 });
      }
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.speedMode'), exact: true })
        .click();
      await expect.poll(readProjectId).toMatch(/^recording:quick-project:/);
      const projectId = readProjectId()!;
      const editUrl = page.url();
      const readWorkspace = () => readNativeReviewWorkspaceValue(page, projectId);
      await expect
        .poll(async () => parseVideoWorkspace(await readWorkspace())?.history.length ?? 0)
        .toBeGreaterThan(0);
      const saved = parseVideoWorkspace(await readWorkspace());
      if (!saved) throw new Error('Saved Gallery project could not be read');
      const close = dialog.getByRole('button', {
        name: label('common.actions.close'),
        exact: true,
      });
      await close.click();
      await expect(dialog).toHaveCount(0);
      expect(readProjectId()).toBeNull();
      await page.goto(editUrl);
      await expect(video).toBeVisible();
      await close.click();

      const content = reviewAdvancedContentBaseline(saved.advanced);
      const corrupt = {
        ...saved,
        cursor: 0,
        history: [
          { id: 'no-op', at: 1, target: 'advancedContent', before: content, after: content },
        ],
      };
      await replaceNativeReviewWorkspace(page, projectId, corrupt);
      await page.goto(editUrl);
      const alert = dialog.getByRole('alert');
      const failureText = label('gallery.videoReview.workspaceLoadFailed');
      await expect(alert).toContainText(failureText);
      const retry = dialog.getByRole('button', {
        name: label('gallery.videoReview.retry'),
        exact: true,
      });
      await expect(retry).toBeInViewport();
      await retry.click();
      await expect(alert).toContainText(failureText);
      const failure = {
        stage: 'workspace',
        reason: 'invalid',
        validation: {
          check: 'history-replay',
          reason: 'no-change',
          operationIndex: 0,
          target: 'advancedContent',
          cursor: 0,
          historyLength: 1,
        },
      };
      await expect.poll(() => failures).toEqual([failure, failure]);
      expect(await readWorkspace()).toEqual(corrupt);
      await page.screenshot({
        path: info.outputPath('saved-review-load-failure.png'),
        fullPage: false,
      });
      await replaceNativeReviewWorkspace(page, projectId, saved);
      await retry.click();
      await expect(video).toBeVisible();
      await expect(alert).toBeHidden();
      expect(parseVideoWorkspace(await readWorkspace())).toEqual(saved);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
