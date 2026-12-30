import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { videoTrack } from '../../../../apps/extension/src/features/video/review/montage/clips';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { startHostServer } from '../support/host-server';
import { chooseInspectorValue } from '../support/inspector-utilities';
import { seedNativeReviewWorkspace } from '../support/native-review-workspace';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';

const execute = promisify(execFile);

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  test('Gallery trims a header above another clip, ' + viewport.name, async ({ page }, info) => {
    test.setTimeout(150000);
    page.setDefaultTimeout(15000);
    await page.setViewportSize({ ...viewport.size });
    const theme = index === 0 ? 'dark' : 'light';
    const locale = index === 0 ? 'en' : 'ru';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const host = await startHostServer();
    try {
      // The white line is a scale landmark. The lower clip uses the blue half of the same file.
      const source = info.outputPath('document.webm');
      await execute('/usr/bin/ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=160x90:r=15:d=6',
        '-vf',
        "drawbox=x=0:y=8:w=160:h=6:c=white:t=fill,drawbox=c=blue:t=fill:enable='gte(t,3)'",
        '-c:v',
        'libvpx',
        '-g',
        '15',
        '-an',
        '-y',
        source,
      ]);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'document.webm',
        { width: 160, height: 90, duration: 6 },
        false,
        false,
        { bytes: await readFile(source), mimeType: 'video/webm' }
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      await expect
        .poll(() => new URL(page.url()).searchParams.get('mediaId'))
        .toMatch(/^recording:quick-project:/);
      await expect(dialog.locator('[data-review-video-clip]')).toHaveCount(1);
      const url = page.url();
      const saved = (await readFixtureReviewWorkspace(page))!;
      const sequence = saved.baseline!.sequence!;
      const bottom = sequence.tracks[0]!;
      const clip = bottom.clips[0]!;
      const header = videoTrack('header-track', {
        ...clip,
        id: 'header',
        occurrenceId: 'header-instance',
        sourceEnd: 3,
      });
      sequence.tracks = [{ ...bottom, clips: [{ ...clip, sourceStart: 3 }] }, header];
      await page.goto(host.origin + GALLERY_HARNESS_PATH);
      await seedNativeReviewWorkspace(page, { ...saved, revision: saved.revision + 1 });
      await page.goto(url);
      const item = (id: string) => dialog.locator('[data-ui="gallery.videoReview.' + id + '"]');
      const handles = item('framingFrame');
      const headerClip = dialog.locator('[data-review-video-clip="header"]');
      const readCrop = async () => {
        const current = (await readFixtureReviewWorkspace(page))!;
        const doc = replayReviewHistory(
          current.history,
          current.cursor,
          current.source,
          reviewDocumentBaseline(current)
        );
        return doc.sequence!.tracks.find((track) => track.id === header.id)!.clips[0]!.framing
          ?.crop;
      };
      const select = async () => {
        await headerClip.click();
        const tab = dialog.getByRole('tab', {
          name: label('gallery.videoReview.framingTitle'),
          exact: true,
        });
        await expect(tab.or(item('framingEdit')).first()).toBeVisible();
        if (await tab.isVisible()) await tab.click();
        await expect(item('framingEdit')).toBeEnabled();
      };
      await expect(headerClip).toBeVisible();
      const clock = item('ruler');
      const area = (await clock.boundingBox())!;
      await clock.click({ position: { x: area.width / 2, y: 8 } });
      await select();
      await expect(handles).toHaveCount(0);
      await item('framingEdit').click();
      await expect(handles).toBeVisible();
      await item('framingEditor')
        .getByRole('button', { name: label('gallery.videoReview.framingCrop'), exact: true })
        .click();
      const frame = (await handles.boundingBox())!;
      const grip = handles.locator('[data-resize="s"]');
      await grip.hover();
      await page.mouse.down();
      await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height * 0.3, { steps: 6 });
      await page.mouse.up();
      await expect
        .poll(async () => (await handles.boundingBox())!.height)
        .toBeLessThan(frame.height * 0.4);
      await page.screenshot({ path: info.outputPath('draft.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await expect(handles).toHaveCount(0);
      await expect(item('framingEdit')).toBeFocused();
      expect(await readCrop()).toBeUndefined();
      await item('framingEdit').click();
      const edges = item('framingEdges');
      const input = item('framingBottom').locator('input');
      if (!(await input.isVisible())) await edges.locator('summary').click();
      await input.fill('66');
      await input.press('Enter');
      await item('framingApply').click();
      await expect(handles).toHaveCount(0);
      await expect.poll(async () => (await readCrop())?.height).toBeCloseTo(24 / 90);
      await button('gallery.videoReview.undo').click();
      await expect.poll(readCrop).toBeUndefined();
      await button('gallery.videoReview.redo').click();
      await expect.poll(async () => (await readCrop())?.height).toBeCloseTo(24 / 90);
      await page.reload();
      await expect(headerClip).toBeVisible();
      await expect(handles).toHaveCount(0);
      const ruler = item('ruler');
      const bounds = (await ruler.boundingBox())!;
      await ruler.click({ position: { x: bounds.width / 2, y: 8 } });
      const front = dialog.locator('canvas[data-preview-front=true]').first();
      await expect
        .poll(() =>
          front.evaluate((canvas: HTMLCanvasElement) => {
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.drawImage(canvas, 0, 0, 160, 90);
            const pixel = (y: number) => ctx.getImageData(80, y, 1, 1).data;
            return pixel(4)[0]! > 160 && pixel(10)[1]! > 160 && pixel(60)[2]! > 160;
          })
        )
        .toBe(true);
      await page.screenshot({ path: info.outputPath('after-reopen.png'), fullPage: false });
      if (index === 0) {
        await item('moreActions').click();
        await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.formatLabel'),
          'WebM'
        );
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(page, dialog, label('gallery.videoReview.exportCodec'), 'VP9');
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.resolutionLabel'),
          label('gallery.videoReview.exportSceneSize')
        );
        const download = page.waitForEvent('download');
        await button('gallery.videoReview.downloadVideo').click();
        const output = info.outputPath('header.webm');
        await (await download).saveAs(output);
        const { stdout } = await execute(
          '/usr/bin/ffmpeg',
          [
            '-v',
            'error',
            '-i',
            output,
            '-ss',
            '1',
            '-frames:v',
            '1',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-',
          ],
          { encoding: 'buffer' }
        );
        expect(stdout.length).toBe(160 * 90 * 3);
        const pixel = (y: number) => [...stdout.subarray((y * 160 + 80) * 3, (y * 160 + 81) * 3)];
        expect(pixel(4)[0]).toBeGreaterThan(180);
        expect(pixel(10)[1]).toBeGreaterThan(180);
        expect(pixel(22)[0]).toBeGreaterThan(180);
        expect(pixel(25)[2]).toBeGreaterThan(180);
        expect(pixel(60)[2]).toBeGreaterThan(180);
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
