import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { createVideoProjectFromRecording } from '../../../../apps/extension/src/features/video/project/factories/creation';
import { isValidVideoProject } from '../../../../apps/extension/src/features/video/project/validation';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { startHostServer } from '../support/host-server';
import { readNativeVideoProject } from '../support/native-video-project';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
} from '../extension-critical.helpers';

enableGpuPreviewProof();

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Native opens an old Cache preference in Live at ${viewport.name}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      const filename = 'review-avc-padded-color.mp4';
      const bytes = await readFile(new URL(`../fixtures/${filename}`, import.meta.url));
      const project = createVideoProjectFromRecording({
        recordingId: 'beta-v1-recording',
        filename,
        width: 1904,
        height: 984,
        duration: 2,
        size: bytes.length,
        mimeType: 'video/mp4',
        hasAudio: false,
      });
      expect(isValidVideoProject(project)).toBe(true);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        videoProjects: [project],
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': 'light',
          sniptale_video_editor_preview_preferences: {
            renderer: 'gpu',
            frameRate: 'project',
            showFrameRate: true,
            mode: 'cache',
            rasterPreset: '720p',
            zoom: 'fit',
          },
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, filename, { width: 1904, height: 984, duration: 2 });
      await page.goto(
        `${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}&theme=light`
      );
      const toolbar = page.locator('[data-ui="video-editor.timeline.toolbar"]');
      const canvas = page.locator('[data-preview-stage-canvas]');
      const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
      const play = toolbar.getByRole('button', {
        name: translate('videoEditor.timeline.play', 'en'),
        exact: true,
      });
      const pause = toolbar.getByRole('button', {
        name: translate('videoEditor.timeline.pause', 'en'),
        exact: true,
      });
      await expect(canvas).toBeVisible();
      const settings = page.locator('[data-ui="video.preview.display-settings"]');
      await settings.click();
      await expect(page.locator('input[value="cache"]')).toHaveCount(0);
      await expect(page.locator('input[value="live"]')).toHaveCount(0);
      await expect(page.locator('input[value="720p"]')).toBeChecked();
      await page.screenshot({ path: info.outputPath('live-settings.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await play.click();
      await expect(pause).toBeVisible();
      await expect
        .poll(async () => Number(await playhead.getAttribute('aria-valuenow')))
        .toBeGreaterThan(0.2);
      await pause.click();
      await playhead.press('Home');
      await expect.poll(async () => Number(await playhead.getAttribute('aria-valuenow'))).toBe(0);
      await expect(canvas).toBeVisible();
      expect((await readNativeVideoProject(page, project.id))?.id).toBe(project.id);
      expect(errors).toEqual([]);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
