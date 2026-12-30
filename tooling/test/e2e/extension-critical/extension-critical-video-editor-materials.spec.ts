import { numericControl, openNumericControl } from '../support/inspector-numeric';
import { fitQuickEditSourceCrop } from '../../../../apps/extension/src/features/video/review/advanced/canvas';
import { expect, test, type Page } from '@playwright/test';
import { createVideoProjectCursorTrack } from '../../../../apps/extension/src/features/video/project/defaults';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { chooseInspectorValue } from '../support/inspector-utilities';
import {
  addReviewFocus,
  readFixtureReviewWorkspace,
  seedReviewWebcamBundle,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import {
  readNativeReviewWorkspace,
  seedNativeReviewWorkspace,
  replaceNativeReviewWorkspace,
} from '../support/native-review-workspace';
import { parseVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { createQuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/zoom';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function solidImageUpload(
  page: Page,
  name: string,
  color: string,
  width: number,
  height: number
) {
  const data = await page.evaluate(
    ({ color, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { color, width, height }
  );
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  const locale = index === 0 ? 'en' : 'ru';
  const theme = index === 0 ? 'dark' : 'light';
  test(`Gallery retains authored motion, scene and cursor edits ${viewport.name} ${locale}`, async ({
    page,
  }, info) => {
    test.setTimeout(300000);
    page.setDefaultTimeout(15000);
    await page.setViewportSize({ ...viewport.size });
    await page.emulateMedia({ colorScheme: theme });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      await seedReviewWebcamBundle(page);
      const capturedCursor = createVideoProjectCursorTrack('embedded-fallback');
      capturedCursor.skin.hidden = true;
      capturedCursor.samples = [
        { id: 'handoff-cursor:0', time: 0, x: 0.1, y: 0.2, visible: true },
        { id: 'handoff-cursor:removed', time: 3, x: 0.8, y: 0.7, visible: true },
        { id: 'handoff-cursor:6', time: 6, x: 0.3, y: 0.4, visible: true },
        { id: 'handoff-cursor:outside', time: 8, x: 0.3, y: 0.4, visible: false },
        { id: 'handoff-cursor:return', time: 9, x: 0.7, y: 0.6, visible: true },
        { id: 'handoff-cursor:end', time: 12, x: 0.9, y: 0.8, visible: true },
      ].map((sample) => ({
        ...sample,
        observation: sample.visible ? 'observed' : 'outside',
        captureSegment: sample.time >= 9 ? 1 : 0,
        recordingPoint: sample.visible ? { x: sample.x, y: sample.y } : null,
        x: sample.x * 160,
        y: sample.y * 90,
      }));
      await page.evaluate(async (cursorTrack) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('sniptale-db');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const tx = db.transaction(
          ['media_library', 'recordings', 'asset_owners', 'recording_telemetry'],
          'readwrite'
        );
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
        tx.objectStore('recording_telemetry').put({
          recordingId: 'beta-v1-recording',
          captureMode: 'TAB',
          createdAt: 1,
          updatedAt: 1,
          viewport: null,
          cursorTrack,
          actionEvents: [],
          signals: [
            {
              id: 'handoff-dwell',
              kind: 'cursor-idle',
              startTime: 4.5,
              endTime: 5.5,
              point: { x: 64, y: 36 },
              recordingPoint: { x: 0.4, y: 0.4 },
              data: {},
            },
          ],
        });
        const library = tx.objectStore('media_library');
        const original = library.get('recording:beta-v1-recording');
        original.onsuccess = () =>
          library.put({
            ...original.result,
            id: 'recording:other-recording',
            filename: 'Other.webm',
            originalFilename: 'Other.webm',
            tags: [],
            source: { kind: 'recording', recordingId: 'other-recording' },
          });
        const recording = tx.objectStore('recordings').get('beta-v1-recording');
        recording.onsuccess = () => {
          tx.objectStore('recordings').put({
            ...recording.result,
            id: 'other-recording',
            filename: 'Other.webm',
          });
          tx.objectStore('asset_owners').put({
            assetId: recording.result.assetId,
            ownerId: 'other-recording',
            ownerKind: 'recording',
            role: 'body',
          });
        };
        await done;
        db.close();
      }, capturedCursor);
      await page.reload();
      await page
        .getByRole('button', { name: /: Screen$/ })
        .first()
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get('mediaId')?.startsWith('recording:quick-project:') === true
      );
      const aggregateId = new URL(page.url()).searchParams.get('mediaId')!;
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.cutMode'), exact: true })
        .click();
      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const sourceLane = (await plane.getAttribute('data-active-tool-lane')) === 'source';
      const ruler = plane.locator(
        sourceLane
          ? '[data-ui="gallery.videoReview.sourceLane"]'
          : '[data-ui="gallery.videoReview.ruler"]'
      );
      const box = (await ruler.boundingBox())!;
      const duration = Number(await plane.getAttribute('aria-valuemax'));
      await page.mouse.move(box.x + (box.width * 2) / duration, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + (box.width * 4) / duration, box.y + 12, { steps: 8 });
      await page.mouse.up();
      // Requested endpoints allow one CSS pixel of pointer quantization; safe cut boundaries may snap.
      const pointerTolerance = duration / box.width;
      await expect
        .poll(async () => {
          const saved = await readNativeReviewWorkspace(page, aggregateId);
          if (!saved) return false;
          const cuts = replayReviewHistory(
            saved.history,
            saved.cursor,
            saved.source,
            reviewDocumentBaseline(saved)
          ).edits.filter((edit) => edit.kind === 'cut');
          const cut = cuts[0];
          return (
            cuts.length === 1 &&
            cut !== undefined &&
            Math.abs(cut.requestedStart - 2) <= pointerTolerance &&
            Math.abs(cut.requestedEnd - 4) <= pointerTolerance &&
            cut.start < 3 &&
            cut.end > 3
          );
        })
        .toBe(true);
      const savedWorkspace = (await readNativeReviewWorkspace(page, aggregateId))!;
      const savedCuts = replayReviewHistory(
        savedWorkspace.history,
        savedWorkspace.cursor,
        savedWorkspace.source,
        reviewDocumentBaseline(savedWorkspace)
      ).edits.filter((edit) => edit.kind === 'cut');
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      const legacyWorkspace = (await readNativeReviewWorkspace(page, aggregateId))!;
      expect(
        replayReviewHistory(
          legacyWorkspace.history,
          legacyWorkspace.cursor,
          legacyWorkspace.source,
          reviewDocumentBaseline(legacyWorkspace)
        ).edits.filter((edit) => edit.kind === 'cut')
      ).toEqual(savedCuts);
      const legacyContent = replayReviewHistory(
        legacyWorkspace.history,
        legacyWorkspace.cursor,
        legacyWorkspace.source,
        reviewDocumentBaseline(legacyWorkspace)
      ).advancedContent;
      const legacyHistory = [
        ...legacyWorkspace.history.slice(0, legacyWorkspace.cursor),
        {
          id: 'retained-dormant-focus',
          at: Date.now(),
          target: 'advancedContent' as const,
          before: legacyContent,
          after: {
            ...legacyContent,
            canvas: {
              width: legacyWorkspace.source.width,
              height: legacyWorkspace.source.height,
              crop: { x: 0, y: 0, width: 1, height: 1 },
            },
            zoom: {
              ...legacyContent.zoom,
              regions: [
                ...legacyContent.zoom.regions,
                {
                  ...createQuickEditZoomRegion({
                    id: 'legacy-dormant-focus',
                    at: 0,
                    duration: 12,
                    sourceAnchor: { start: 0, end: 12 },
                  }),
                  dormant: true,
                  linkTo: 'legacy-deleted-target',
                  linkEasing: 'linear',
                  transform: { scale: 4, centerX: 0.9, centerY: 0.9 },
                },
              ],
            },
          },
        },
      ];
      const legacyRow = parseVideoWorkspace({
        ...legacyWorkspace,
        revision: legacyWorkspace.revision + 1,
        history: legacyHistory,
        cursor: legacyHistory.length,
        updatedAt: Date.now(),
      });
      if (!legacyRow) throw new Error('Dormant Gallery fixture is invalid');
      await replaceNativeReviewWorkspace(page, aggregateId, legacyRow);
      await page.goto(
        `${host.origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(aggregateId)}&mode=edit&theme=${theme}`
      );
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.scene'), exact: true })
        .click();
      const galleryFocusRow = dialog.locator('[data-ui="cursorFocusPath.timelineKeys"]');
      await galleryFocusRow.dblclick({
        position: { x: ((await galleryFocusRow.boundingBox())!.width * 4.5) / duration, y: 10 },
      });
      const galleryFocus = dialog.locator('[data-ui="cursorFocusPath.inspector"]:visible');
      await galleryFocus.getByRole('textbox', { name: 'X', exact: true }).fill('0.35');
      await galleryFocus.getByRole('textbox', { name: 'X', exact: true }).press('Enter');
      await expect
        .poll(async () => {
          const saved = (await readNativeReviewWorkspace(page, aggregateId))!;
          return replayReviewHistory(
            saved.history,
            saved.cursor,
            saved.source,
            reviewDocumentBaseline(saved)
          ).advancedContent.cursorFocusPath;
        })
        .toMatchObject({
          segments: expect.arrayContaining([
            expect.objectContaining({
              keys: expect.arrayContaining([
                expect.objectContaining({ anchor: 'manual', x: 0.35 }),
              ]),
            }),
          ]),
        });
      const authoredWorkspace = (await readNativeReviewWorkspace(page, aggregateId))!;
      const authoredCursorKey = replayReviewHistory(
        authoredWorkspace.history,
        authoredWorkspace.cursor,
        authoredWorkspace.source,
        reviewDocumentBaseline(authoredWorkspace)
      )
        .advancedContent.cursorFocusPath!.segments.flatMap((segment) => segment.keys)
        .find((key) => key.anchor === 'manual' && key.x === 0.35)!;
      // Pointer placement has a one CSS pixel tolerance.
      expect(Math.abs(authoredCursorKey.time - 4.5)).toBeLessThan(
        duration / (await galleryFocusRow.boundingBox())!.width
      );
      await page.screenshot({
        path: info.outputPath('gallery-authored-cursor.png'),
        fullPage: false,
      });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.trackSettings'), exact: true })
        .click();
      const webcamSwitch = dialog
        .locator('[data-review-header-track="webcam"]')
        .getByRole('switch');
      await expect(dialog.locator('[data-ui="gallery.videoReview.webcamTrack"]')).toBeVisible();
      await expect(webcamSwitch).toHaveAttribute('aria-checked', 'true');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.trackSettings'), exact: true })
        .click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.webcamSettings'), exact: true })
        .click();
      const galleryCamera = dialog.locator('[data-ui="gallery.videoReview.webcamInspector"]');
      await expect(galleryCamera).toBeVisible();
      const cameraSection = async (key: Parameters<typeof translate>[0]) => {
        const category = galleryCamera
          .locator('[data-ui="gallery.videoReview.inspectorCategories"] nav')
          .getByRole('button', { name: label(key), exact: true });
        if (await category.count()) await category.click();
      };
      await cameraSection('gallery.videoReview.webcamLayout');
      await chooseInspectorValue(
        page,
        galleryCamera,
        label('gallery.videoReview.webcamPlacement'),
        label('gallery.videoReview.webcamPlacement_top-left')
      );
      const galleryZoom = numericControl(
        galleryCamera,
        label('videoEditor.sidebar.cameraCropZoom')
      );
      await (
        await openNumericControl(galleryCamera, label('videoEditor.sidebar.cameraCropZoom'))
      ).fill('1.5');
      await galleryZoom.press('Enter');
      await cameraSection('gallery.videoReview.webcamAppearance');
      const galleryMirror = galleryCamera.getByRole('switch', {
        name: label('gallery.videoReview.webcamMirror'),
        exact: true,
      });
      await galleryMirror.click();
      await expect(galleryMirror).toHaveAttribute('aria-checked', 'true');
      await cameraSection('gallery.videoReview.webcamTiming');
      const galleryOffset = galleryCamera.getByRole('textbox', {
        name: label('gallery.videoReview.webcamOffset'),
        exact: true,
      });
      const authoredOffset = index === 0 ? 0.5 : -0.5;
      await galleryOffset.fill(String(authoredOffset));
      await galleryOffset.press('Enter');
      await dialog
        .locator('video')
        .first()
        .evaluate((video) => {
          video.currentTime = 5;
        });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.webcamAddPosition'), exact: true })
        .click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.webcamPosition"]')).toHaveCount(1);
      const cameraLane = dialog.locator('[data-ui="gallery.videoReview.webcamTrack"]');
      await cameraLane.scrollIntoViewIfNeeded();
      const cameraLaneBox = (await cameraLane.boundingBox())!;
      await page.mouse.move(
        cameraLaneBox.x + (cameraLaneBox.width * 8) / duration,
        cameraLaneBox.y + cameraLaneBox.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        cameraLaneBox.x + (cameraLaneBox.width * 9) / duration,
        cameraLaneBox.y + cameraLaneBox.height / 2,
        { steps: 6 }
      );
      await page.mouse.up();
      await expect(
        cameraLane.getByRole('button', { name: label('gallery.videoReview.webcamHidden') })
      ).toHaveCount(1);
      await page.screenshot({
        path: info.outputPath('gallery-authored-camera.png'),
        fullPage: false,
      });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.scene'), exact: true })
        .click();
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const sceneGroup = async (key: Parameters<typeof translate>[0]) => {
        const category = inspector
          .locator('[data-ui="gallery.videoReview.inspectorCategories"] nav')
          .getByRole('button', { name: label(key), exact: true });
        if (await category.count()) await category.click();
      };
      await sceneGroup('gallery.videoReview.canvas');
      await chooseInspectorValue(
        page,
        inspector,
        label('videoEditor.sidebar.canvasFormatLabel'),
        '1:1'
      );
      await chooseInspectorValue(
        page,
        inspector,
        label('gallery.videoReview.framingCanvasCrop'),
        label('gallery.videoReview.sourceCropEnable')
      );
      await sceneGroup('gallery.videoReview.windowHeader');
      const headerSettings = inspector.locator('[data-ui="window-header-settings"]');
      await chooseInspectorValue(
        page,
        headerSettings,
        label('windowHeader.type'),
        label('windowHeader.browser')
      );
      await chooseInspectorValue(
        page,
        headerSettings,
        label('windowHeader.style'),
        label('windowHeader.windows')
      );
      const title = headerSettings.getByRole('textbox', {
        name: label('windowHeader.tabTitle'),
        exact: true,
      });
      await title.fill('Editable transferred window');
      await title.press('Tab');
      await sceneGroup('gallery.videoReview.background');
      await chooseInspectorValue(
        page,
        inspector,
        label('gallery.videoReview.backgroundZoom'),
        label('gallery.videoReview.backgroundZoomWindow')
      );
      await chooseInspectorValue(
        page,
        inspector.locator('.review-background-kinds'),
        label('gallery.videoReview.background'),
        label('gallery.videoReview.backgroundSolid')
      );
      for (const [key, value] of [
        ['gallery.videoReview.backgroundPadding', '8'],
        ['gallery.videoReview.backgroundCornerRadius', '6'],
        ['gallery.videoReview.backgroundShadow', '60'],
      ] as const) {
        const field = numericControl(inspector, label(key));
        await (await openNumericControl(inspector, label(key))).fill(value);
        await field.press('Enter');
      }
      const readAuthoredScene = async () => {
        const workspace = await readNativeReviewWorkspace(page, aggregateId);
        return workspace
          ? replayReviewHistory(
              workspace.history,
              workspace.cursor,
              workspace.source,
              reviewDocumentBaseline(workspace)
            ).advancedContent
          : undefined;
      };
      const backgroundUpload = await solidImageUpload(
        page,
        'Transferred background.png',
        '#2050a0',
        32,
        32
      );
      await chooseInspectorValue(
        page,
        inspector.locator('.review-background-kinds'),
        label('gallery.videoReview.background'),
        label('gallery.videoReview.backgroundImage')
      );
      await inspector
        .locator('[data-ui="gallery.videoReview.backgroundInspector"] input[type="file"]')
        .setInputFiles(backgroundUpload);
      await expect
        .poll(async () => (await readAuthoredScene())?.background)
        .toMatchObject({ enabled: true, type: 'image' });
      if (index === 1) {
        await chooseInspectorValue(
          page,
          inspector.locator('.review-background-kinds'),
          label('gallery.videoReview.background'),
          label('gallery.videoReview.backgroundSolid')
        );
      }
      await sceneGroup('gallery.videoReview.watermark');
      const galleryWatermark = inspector.locator(
        '[data-ui="gallery.videoReview.watermarkInspector"]'
      );
      await chooseInspectorValue(
        page,
        galleryWatermark,
        label('gallery.videoReview.watermark'),
        label('gallery.videoReview.watermarkImage')
      );
      const logoUpload = await solidImageUpload(page, 'Transferred logo.png', '#e02030', 32, 16);
      await galleryWatermark.locator('input[type="file"]').setInputFiles(logoUpload);
      await expect
        .poll(async () => (await readAuthoredScene())?.watermark?.image)
        .toMatchObject({ width: 32, height: 16 });
      const galleryLogoSize = galleryWatermark.getByRole('textbox', {
        name: label('gallery.videoReview.watermarkSize'),
        exact: true,
      });
      await galleryLogoSize.fill('30');
      await galleryLogoSize.press('Enter');
      await galleryWatermark
        .locator('[data-ui="watermark.anchors"]')
        .getByRole('button', {
          name: label('gallery.videoReview.watermarkAnchor_bottom-right'),
          exact: true,
        })
        .click();
      if (index === 1) {
        await chooseInspectorValue(
          page,
          galleryWatermark,
          label('gallery.videoReview.watermark'),
          label('gallery.videoReview.watermarkText')
        );
        const text = galleryWatermark.getByRole('textbox', {
          name: label('gallery.videoReview.watermarkText'),
          exact: true,
        });
        await text.fill('Saved branded text');
        await text.press('Enter');
      }
      await page.screenshot({
        path: info.outputPath('gallery-authored-scene.png'),
        fullPage: false,
      });
      await plane.focus();
      await page.keyboard.press('Home');
      await expect
        .poll(async () => Number(await plane.getAttribute('aria-valuenow')))
        .toBeCloseTo(0, 3);
      await addReviewFocus(page);
      const galleryMotion = dialog.locator('[data-ui="gallery.videoReview.zoomInspector"]');
      await expect(galleryMotion).toBeVisible();
      await chooseInspectorValue(
        page,
        galleryMotion,
        label('videoEditor.sidebar.cursorFocusMode'),
        label(
          index === 0
            ? 'videoEditor.sidebar.cursorFocusFixed'
            : 'videoEditor.sidebar.cursorFocusFollow'
        )
      );
      const focusRuler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      for (const sourceTime of [4, 8]) {
        await focusRuler.scrollIntoViewIfNeeded();
        const focusRulerBox = (await focusRuler.boundingBox())!;
        const focusDuration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.click(
          focusRulerBox.x + (focusRulerBox.width * sourceTime) / focusDuration,
          focusRulerBox.y + 12
        );
        await addReviewFocus(page);
        await chooseInspectorValue(
          page,
          galleryMotion,
          label('videoEditor.sidebar.cursorFocusMode'),
          label(
            index === 0
              ? 'videoEditor.sidebar.cursorFocusFixed'
              : 'videoEditor.sidebar.cursorFocusFollow'
          )
        );
      }
      const galleryLink = dialog.locator('[data-ui="gallery.videoReview.zoomLink"]');
      await expect(galleryLink).toHaveCount(1);
      await galleryLink.click();
      await expect(galleryLink).toHaveAttribute('data-connected', 'true');
      for (const [typeKey, kind] of [
        ['gallery.videoReview.focusBorder', 'border'],
        ['gallery.videoReview.focusSpotlight', 'spotlight'],
      ] as const) {
        await plane.focus();
        await page.keyboard.press('Home');
        await dialog
          .getByRole('button', { name: label('gallery.videoReview.focusRangeTool'), exact: true })
          .click();
        await dialog
          .locator('[data-ui="gallery.videoReview.editingTools"]')
          .getByRole('button', { name: label('gallery.videoReview.focusType'), exact: true })
          .click();
        await page.getByRole('option', { name: label(typeKey), exact: true }).click();
        await addReviewFocus(page);
        const authored = (await readAuthoredScene())!.zoom.regions.find((region) => region[kind])!;
        const block = dialog.locator(`[data-review-removal-key="focus:${authored.id}"]`);
        const end = block.locator('[data-zoom-edge="end"]');
        await end.scrollIntoViewIfNeeded();
        const edge = (await end.boundingBox())!;
        const row = await block.evaluate((element) => {
          const rect = element.parentElement!.getBoundingClientRect();
          return { x: rect.x, width: rect.width };
        });
        const sourceDuration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
        await page.mouse.down();
        await page.mouse.move(
          edge.x +
            edge.width / 2 +
            (row.width * (0.5 - (authored.sourceAnchor?.end ?? authored.end))) / sourceDuration,
          edge.y + edge.height / 2,
          { steps: 8 }
        );
        await page.mouse.up();
        await expect
          .poll(async () =>
            Math.abs(
              ((await readAuthoredScene())!.zoom.regions.find((region) => region.id === authored.id)
                ?.sourceAnchor?.end ?? -1) - 0.5
            )
          )
          .toBeLessThanOrEqual(sourceDuration / row.width + 1e-6);
      }
      await page.screenshot({
        path: info.outputPath('gallery-authored-motion.png'),
        fullPage: false,
      });
      const gallery = (await readNativeReviewWorkspace(page, aggregateId))!;
      expect(gallery.project?.name).toBeTruthy();
      expect(gallery.project?.lifecycle.storageClass).toBe('library');
      const document = replayReviewHistory(
        gallery.history,
        gallery.cursor,
        gallery.source,
        reviewDocumentBaseline(gallery)
      );
      expect(document.edits.some((edit) => edit.kind === 'cut')).toBe(true);
      const scene = {
        source: gallery.source,
        canvas: document.advancedContent.canvas,
        windowHeader: document.advancedContent.windowHeader,
        background: document.advancedContent.background,
      };
      expect(scene.canvas).toMatchObject({ width: 90, height: 90, crop: { width: 0.5625 } });
      expect(scene.windowHeader).toMatchObject({
        kind: 'browser',
        style: 'windows',
        title: 'Editable transferred window',
      });
      expect(scene.background).toMatchObject({
        enabled: true,
        type: index === 0 ? 'image' : 'solid',
        zoomBehavior: 'window',
        layout: { padding: 8, cornerRadius: 6, shadow: { intensity: 60 } },
      });
      expect(document.advancedContent.zoom.regions).toHaveLength(6);
      expect(document.advancedContent.zoom.regions.some((region) => region.linkTo)).toBe(true);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  test(`basic Gallery retains appearance edits after reopening ${viewport.name}`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    await page.setViewportSize({ ...viewport.size });
    const locale = index === 0 ? 'en' : 'ru',
      theme = index === 0 ? 'dark' : 'light';
    await page.emulateMedia({ colorScheme: theme });
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const host = await startHostServer();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const advanced = dialog.getByRole('button', {
        name: label('gallery.videoReview.advancedEditing'),
        exact: true,
      });
      await advanced.click();
      await expect(advanced).toHaveAttribute('aria-pressed', 'true');
      {
        await expect
          .poll(() => new URL(page.url()).searchParams.get('mediaId'))
          .toMatch(/^recording:quick-project:/);
        // Open a project that already has an outer crop. New projects use clip placement.
        const legacyUrl = page.url();
        const legacyId = new URL(legacyUrl).searchParams.get('mediaId')!;
        await page.goto(host.origin + GALLERY_HARNESS_PATH);
        const project = (await readNativeReviewWorkspace(page, legacyId))!;
        const { width, height } = project.source;
        const before = replayReviewHistory(
          project.history,
          project.cursor,
          project.source,
          reviewDocumentBaseline(project)
        ).advancedContent;
        const after = {
          ...before,
          canvas: { width, height, crop: { x: 0, y: 0, width: 1, height: 1 } },
        };
        const history = [
          ...project.history.slice(0, project.cursor),
          { id: 'legacy-crop', target: 'advancedContent' as const, at: Date.now(), before, after },
        ];
        await seedNativeReviewWorkspace(page, {
          ...project,
          revision: project.revision + 1,
          history,
          cursor: history.length,
        });
        await page.goto(legacyUrl);
        await expect(dialog).toBeVisible();
      }
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.scene'), exact: true })
        .click();
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const galleryGroup = async (key: Parameters<typeof translate>[0]) => {
        const category = inspector
          .locator('[data-ui="gallery.videoReview.inspectorCategories"] nav')
          .getByRole('button', { name: label(key), exact: true });
        if (await category.count()) await category.click();
      };
      await galleryGroup('gallery.videoReview.canvas');
      await chooseInspectorValue(
        page,
        inspector,
        label('videoEditor.sidebar.canvasFormatLabel'),
        '1:1'
      );
      await chooseInspectorValue(
        page,
        inspector,
        label('gallery.videoReview.framingCanvasCrop'),
        label('gallery.videoReview.sourceCropEnable')
      );
      await galleryGroup('gallery.videoReview.windowHeader');
      const galleryHeader = inspector.locator('[data-ui="window-header-settings"]');
      await chooseInspectorValue(
        page,
        galleryHeader,
        label('windowHeader.type'),
        label('windowHeader.browser')
      );
      await chooseInspectorValue(
        page,
        galleryHeader,
        label('windowHeader.style'),
        label('windowHeader.macos')
      );
      await chooseInspectorValue(
        page,
        galleryHeader,
        label('windowHeader.theme'),
        label('windowHeader.dark')
      );
      const authoredTitle = 'Retained Gallery header';
      const galleryTitle = galleryHeader.getByRole('textbox', {
        name: label('windowHeader.tabTitle'),
        exact: true,
      });
      await galleryTitle.fill(authoredTitle);
      await galleryTitle.press('Tab');
      await galleryGroup('gallery.videoReview.background');
      await chooseInspectorValue(
        page,
        inspector,
        label('gallery.videoReview.backgroundZoom'),
        label(
          index === 0
            ? 'gallery.videoReview.backgroundZoomWindow'
            : 'gallery.videoReview.backgroundZoomContent'
        )
      );
      await chooseInspectorValue(
        page,
        inspector.locator('.review-background-kinds'),
        label('gallery.videoReview.background'),
        label('gallery.videoReview.backgroundSolid')
      );
      for (const [key, value] of [
        ['gallery.videoReview.backgroundPadding', '8'],
        ['gallery.videoReview.backgroundCornerRadius', '6'],
        ['gallery.videoReview.backgroundShadow', '60'],
      ] as const) {
        const field = numericControl(inspector, label(key));
        await (await openNumericControl(inspector, label(key))).fill(value);
        await field.press('Enter');
      }
      await chooseInspectorValue(
        page,
        inspector.locator('.review-background-kinds'),
        label('gallery.videoReview.background'),
        label('gallery.videoReview.backgroundImage')
      );
      await inspector
        .locator('[data-ui="gallery.videoReview.backgroundInspector"] input[type="file"]')
        .setInputFiles(await solidImageUpload(page, 'Retained background.png', '#2050a0', 32, 32));
      const backgroundBlur = numericControl(inspector, label('editor.scene.backgroundBlurAmount'));
      await (
        await openNumericControl(inspector, label('editor.scene.backgroundBlurAmount'))
      ).fill('2');
      await backgroundBlur.press('Enter');
      if (index === 1)
        await chooseInspectorValue(
          page,
          inspector.locator('.review-background-kinds'),
          label('gallery.videoReview.background'),
          label('gallery.videoReview.backgroundNone')
        );
      await galleryGroup('gallery.videoReview.watermark');
      const galleryWatermark = inspector.locator(
        '[data-ui="gallery.videoReview.watermarkInspector"]'
      );
      await chooseInspectorValue(
        page,
        galleryWatermark,
        label('gallery.videoReview.watermark'),
        label('gallery.videoReview.watermarkImage')
      );
      await galleryWatermark
        .locator('input[type="file"]')
        .setInputFiles(await solidImageUpload(page, 'Retained watermark.png', '#e02030', 32, 16));
      const logoSize = galleryWatermark.getByRole('textbox', {
        name: label('gallery.videoReview.watermarkSize'),
        exact: true,
      });
      await logoSize.fill('30');
      await logoSize.press('Enter');
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('gallery.videoReview.returnBasicMode') })
        .click();
      await expect(advanced).toHaveAttribute('aria-pressed', 'false');
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
        .toBe('basic');
      await page.reload();
      await expect(advanced).toHaveAttribute('aria-pressed', 'false');
      const source = (await readFixtureReviewWorkspace(page))!;
      const document = replayReviewHistory(
        source.history,
        source.cursor,
        source.source,
        reviewDocumentBaseline(source)
      );
      const canvas = document.advancedContent.canvas!;
      const crop = fitQuickEditSourceCrop(source.source, canvas, canvas.crop);
      const header = document.advancedContent.windowHeader!;
      expect(header).toMatchObject({
        kind: 'browser',
        style: 'macos',
        theme: 'dark',
        title: authoredTitle,
      });
      expect(source.advanced.ui.mode).toBe('basic');
      expect(canvas).toMatchObject({ width: 90, height: 90, crop: { width: 0.5625 } });
      expect(crop).toMatchObject({ width: 0.5625, height: 1 });
      expect(document.advancedContent.background).toMatchObject({
        layout: { padding: 8, cornerRadius: 6, shadow: { intensity: 60 } },
      });
      await page.screenshot({ path: info.outputPath('basic-appearance.png'), fullPage: false });
      expect(errors).toEqual([]);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
