import { openNumericControl } from '../support/inspector-numeric';
import { readNativeVideoProject } from '../support/native-video-project';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { reviewVisualAnchorSourceRange } from '../../../../apps/extension/src/features/video/review/visual-anchor';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
} from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { chooseInspectorValue } from '../support/inspector-utilities';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import {
  addReviewFocus,
  clickReviewExport,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { webcamVideoPixels } from '../support/quick-editor-webcam-proof';

async function openGalleryRecording(
  page: Page,
  origin: string,
  locale: 'en' | 'ru',
  theme: 'dark' | 'light'
) {
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: {
      'sniptale-locale-preference': locale,
      'sniptale-theme-preference': theme,
      sniptale_quick_preview_preferences: {
        rasterPreset: '720p',
        frameRate: '30',
        pausedQuality: 'same',
      },
    },
  });
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 4 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0], container = dialog) =>
    container.getByRole('button', { name: translate(key, locale), exact: true });
  await button('gallery.videoReview.advancedEditing').click();
  return { dialog, button, plane: dialog.locator('[data-ui="gallery.videoReview.timePlane"]') };
}

async function timelinePosition(plane: Locator, time: number) {
  const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
  await ruler.scrollIntoViewIfNeeded();
  const box = await ruler.boundingBox();
  if (!box) throw new Error('The timeline ruler is unavailable');
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  return { x: box.x + (box.width * time) / duration, y: box.y + 12 };
}

async function seek(page: Page, plane: Locator, time: number) {
  const position = await timelinePosition(plane, time);
  await page.mouse.click(position.x, position.y);
}

async function persistedReviewDocument(page: Page) {
  const projectId = new URL(page.url()).searchParams.get('mediaId');
  if (!projectId?.startsWith('recording:quick-project:')) return undefined;
  const workspace = await readNativeReviewWorkspace(page, projectId);
  if (!workspace) return undefined;
  return replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
}

async function persistedReviewContent(page: Page) {
  return (await persistedReviewDocument(page))?.advancedContent;
}

async function persistedRegionById(page: Page, id: string) {
  return (await persistedReviewContent(page))?.zoom.regions.find((region) => region.id === id);
}

const FOCUS_TOOL_LABELS = {
  zoom: 'gallery.videoReview.zoomRegionLabel',
  spotlight: 'gallery.videoReview.focusSpotlight',
  lens: 'gallery.videoReview.focusLens',
  border: 'gallery.videoReview.focusBorder',
  '3d': 'gallery.videoReview.focus3d',
} as const;

type FocusFamily = keyof typeof FOCUS_TOOL_LABELS;

async function dragRulerRange(page: Page, plane: Locator, start: number, end: number) {
  const from = await timelinePosition(plane, start);
  const to = await timelinePosition(plane, end);
  await page.mouse.move(from.x + 0.1, from.y + 3);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y + 3, { steps: 8 });
  await page.mouse.up();
}

async function addFocusFamily(
  page: Page,
  dialog: Locator,
  plane: Locator,
  locale: 'en' | 'ru',
  kind: FocusFamily,
  start: number,
  end: number
) {
  const beforeIds = new Set(
    (await persistedReviewContent(page))?.zoom.regions.map((region) => region.id) ?? []
  );
  await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
  const tool = dialog.locator('[data-ui="gallery.videoReview.focusTools"]').getByRole('button', {
    name: translate(FOCUS_TOOL_LABELS[kind], locale),
    exact: true,
  });
  await dragRulerRange(page, plane, start, end);
  await tool.click();
  let createdId: string | undefined;
  await expect
    .poll(async () => {
      const created = (await persistedReviewContent(page))?.zoom.regions.find(
        (region) => !beforeIds.has(region.id)
      );
      createdId = created?.id;
      return createdId;
    })
    .toBeTruthy();
  const clearLoop = dialog.locator('[data-ui="gallery.videoReview.loopSummary"] button');
  if (await clearLoop.isVisible()) await clearLoop.click();
  if ((await tool.getAttribute('aria-pressed')) === 'true') await tool.click();
  return createdId!;
}

async function addFocusKeyFromInspector(inspector: Locator, locale: 'en' | 'ru') {
  await backToPointList(inspector);
  const addKey = inspector.locator('[data-ui="gallery.videoReview.focusInspectorAddKey"]');
  if (!(await addKey.isVisible())) {
    const pointsTab = inspector.getByRole('tab', {
      name: translate('gallery.videoReview.focusPoints', locale),
      exact: true,
    });
    if (await pointsTab.isVisible()) await pointsTab.click();
  }
  await addKey.scrollIntoViewIfNeeded();
  await expect(addKey).toBeEnabled();
  await addKey.click();
}

async function addTwoFocusKeys(
  page: Page,
  dialog: Locator,
  plane: Locator,
  locale: 'en' | 'ru',
  regionId: string,
  firstTime: number,
  secondTime: number
) {
  const pill = dialog.locator(`[data-review-removal-key="focus:${regionId}"]`).first();
  await expect(pill).toBeVisible();
  if ((await pill.getAttribute('aria-pressed')) !== 'true') {
    await pill.scrollIntoViewIfNeeded();
    const box = (await pill.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height / 2);
  }
  const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
  await seek(page, plane, firstTime);
  await addFocusKeyFromInspector(inspector, locale);
  await seek(page, plane, secondTime);
  await addFocusKeyFromInspector(inspector, locale);
  await expect
    .poll(async () => (await persistedRegionById(page, regionId))?.keys?.length ?? 0)
    .toBe(4);
  const region = (await persistedRegionById(page, regionId))!;
  expect(region.keys?.[0]?.at).toBe(0);
  expect(region.keys?.at(-1)?.at).toBe(1);
  return { pill, region };
}

async function dragTrimGrip(page: Page, grip: Locator, deltaX: number, xFraction = 0.5) {
  await grip.scrollIntoViewIfNeeded();
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width * xFraction;
  const y = box.y + box.height / 2;
  expect(
    await grip.evaluate(
      (node, point) => {
        const target = document.elementFromPoint(point.x, point.y);
        return node.contains(target)
          ? 'grip'
          : {
              point,
              target: target?.outerHTML.slice(0, 220),
              bounds: node.getBoundingClientRect().toJSON(),
            };
      },
      {
        x,
        y,
      }
    )
  ).toEqual('grip');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y, { steps: 6 });
  await page.mouse.up();
}

const pointDrawer = (inspector: Locator) =>
  inspector.locator('[data-ui="gallery.videoReview.pointDrawer"]');

async function expectPointFormAlignment(drawer: Locator, locale: 'en' | 'ru') {
  const preview = drawer.locator('[data-ui="gallery.videoReview.zoomPreview"] > div:has(canvas)');
  await expect(preview).toBeVisible();
  const previewBox = (await preview.boundingBox())!;
  const scale = drawer.locator(
    `.sniptale-parameter-row:has(button[aria-label="${translate('gallery.videoReview.zoomScale', locale)}"])`
  );
  const animation = drawer
    .locator('summary')
    .filter({ hasText: translate('videoEditor.sidebar.inspectorGroupAnimation', locale) });
  const outgoing = drawer.locator('[data-ui="gallery.videoReview.focusKeyTransition"]');
  const blur = drawer.locator(
    '[data-ui="gallery.videoReview.motionBlurSettings"][data-phase="key"]'
  );
  for (const [name, locator] of [
    ['scale', scale.locator('.sniptale-parameter-value')],
    ['animation disclosure', animation.locator('svg').last()],
    ['outgoing curve', outgoing.locator('.sniptale-parameter-value')],
    ['motion blur', blur.locator('.sniptale-parameter-value')],
  ] as const) {
    const box = (await locator.boundingBox())!;
    expect(Math.abs(box.x + box.width - previewBox.x - previewBox.width), name).toBeLessThanOrEqual(
      1
    );
  }
  for (const [name, locator] of [
    ['scale', scale.locator('.sniptale-parameter-name')],
    ['animation disclosure', animation.locator('h3')],
    ['outgoing curve', outgoing.locator('.sniptale-parameter-name')],
    ['motion blur', blur.locator('.sniptale-parameter-name')],
  ] as const) {
    const box = (await locator.boundingBox())!;
    expect(Math.abs(box.x - previewBox.x), name).toBeLessThanOrEqual(1);
  }
}

async function backToPointList(inspector: Locator) {
  const drawer = pointDrawer(inspector);
  if (await drawer.isVisible()) {
    await drawer.locator('header button').first().click();
    await expect(drawer).toBeHidden();
  }
}

async function interiorKeyPositions(page: Page) {
  return (
    (await persistedReviewContent(page))?.zoom.regions[0]?.keys
      ?.filter(({ at }) => at > 0 && at < 1)
      .map(({ id, at }) => ({ id, at })) ?? []
  );
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  const locale = viewport.name === '1280x560' ? 'ru' : 'en';
  const theme = locale === 'ru' ? 'dark' : 'light';
  test(`adds, selects, and drags Focus keyframes (${viewport.name})`, async ({ page }, info) => {
    await page.setViewportSize(viewport.size);
    const host = await startHostServer();
    try {
      const { dialog, plane, button } = await openGalleryRecording(
        page,
        host.origin,
        locale,
        theme
      );
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.editingTools"]');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await seek(page, plane, 0.65);
      await addReviewFocus(page, locale);
      await expect(toolbar.locator('[data-ui="gallery.videoReview.focusAddKey"]')).toHaveCount(0);

      const focus = dialog.locator('[data-review-removal-key^="focus:"]');
      await expect(focus).toHaveCount(1);
      const markers = focus.locator('[data-focus-key]:not([data-focus-boundary-mark])');
      const at = async (position: number) => {
        await focus.scrollIntoViewIfNeeded();
        const pill = (await focus.boundingBox())!;
        return { x: pill.x + pill.width * position, y: pill.y + pill.height / 2 };
      };

      const initialBody = await at(0.72);
      await page.mouse.click(initialBody.x, initialBody.y);
      await seek(page, plane, 1);
      await addFocusKeyFromInspector(inspector, locale);
      await expect(markers).toHaveCount(1);
      await expect(markers.first()).toHaveAttribute('aria-pressed', 'true');
      const body = await at(0.72);
      await page.mouse.dblclick(body.x, body.y);
      await expect(markers).toHaveCount(2);
      await expect.poll(() => interiorKeyPositions(page)).toHaveLength(2);
      const initial = await interiorKeyPositions(page);
      expect(initial[0]!.at).toBeLessThan(initial[1]!.at);

      const first = focus.locator(`[data-focus-key="${initial[0]!.id}"]`);
      const second = focus.locator(`[data-focus-key="${initial[1]!.id}"]`);
      await first.click();
      await expect(first).toHaveAttribute('aria-pressed', 'true');
      const region = (await persistedReviewContent(page))!.zoom.regions[0]!;
      const firstTime = region.start + initial[0]!.at * (region.end - region.start);
      await expect
        .poll(async () => Math.abs(Number(await plane.getAttribute('aria-valuenow')) - firstTime))
        .toBeLessThanOrEqual(1 / 60 + 0.001);

      const box = (await first.boundingBox())!;
      const neighbor = (await second.boundingBox())!;
      const beyond = neighbor.x + neighbor.width / 2 + (await focus.boundingBox())!.width * 0.1;
      const markerY = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, markerY);
      await page.mouse.down();
      await page.mouse.move(beyond, markerY, { steps: 8 });
      await page.mouse.up();
      await expect
        .poll(async () => (await interiorKeyPositions(page))[0]?.at ?? 0)
        .toBeGreaterThan(initial[0]!.at);
      const moved = await interiorKeyPositions(page);
      expect(moved.map((key) => key.id)).toEqual(initial.map((key) => key.id));
      expect(moved[0]!.at).toBeLessThan(moved[1]!.at);
      expect(moved[1]!.at).toBe(initial[1]!.at);
      await button('gallery.videoReview.undo').click();
      await expect.poll(() => interiorKeyPositions(page)).toEqual(initial);

      const livePreview = dialog.locator('[data-ui="gallery.videoReview.liveSeekFrame"]');
      const liveSeek = dialog.locator('[data-ui="gallery.videoReview.liveSeekToggle"]');
      if ((await liveSeek.getAttribute('aria-pressed')) !== 'true') await liveSeek.click();
      await page.mouse.move(box.x + box.width / 2, markerY);
      await expect(livePreview).toBeVisible();
      await page.mouse.down();
      await page.mouse.move(beyond, markerY, { steps: 8 });
      await page.keyboard.press('Escape');
      await page.mouse.move(beyond, markerY - 200, { steps: 4 });
      await page.mouse.up();
      await expect(livePreview).toBeHidden();
      await expect.poll(() => interiorKeyPositions(page)).toEqual(initial);

      const away = await timelinePosition(plane, 3.7);
      const empty = await at(0.48);
      await page.mouse.click(away.x, empty.y);
      await expect(focus).toHaveAttribute('aria-pressed', 'false');
      await expect(first).toHaveCSS('opacity', '0');
      await page.mouse.move(empty.x, empty.y);
      await expect(first).toHaveCSS('opacity', '1');
      await page.mouse.dblclick(empty.x, empty.y);
      await expect(focus).toHaveAttribute('aria-pressed', 'true');
      await expect(markers).toHaveCount(2);
      await expect.poll(() => interiorKeyPositions(page)).toEqual(initial);

      const clickVisibleKeyframeFirstHit = async (marker: Locator) => {
        const glyph = marker.locator('span').first();
        await expect(glyph).toBeVisible();
        const glyphBox = (await glyph.boundingBox())!;
        const hit = {
          x: glyphBox.x + glyphBox.width / 2,
          y: glyphBox.y + glyphBox.height / 2,
        };
        expect(
          await marker.evaluate(
            (node, point) => node.contains(document.elementFromPoint(point.x, point.y)),
            hit
          )
        ).toBe(true);
        await page.mouse.click(hit.x, hit.y);
        await expect(marker).toHaveAttribute('aria-pressed', 'true');
        await expect(pointDrawer(inspector)).toBeVisible();
      };

      await expect(first).toHaveAttribute('aria-pressed', 'false');
      await expect(pointDrawer(inspector)).toBeHidden();
      await clickVisibleKeyframeFirstHit(first);
      await clickVisibleKeyframeFirstHit(focus.locator('[data-focus-boundary-mark="start"]'));

      await page.mouse.click(away.x, empty.y);
      await expect(focus).toHaveAttribute('aria-pressed', 'false');
      await page.mouse.move(empty.x, empty.y);
      await expect(second).toHaveCSS('opacity', '1');
      await clickVisibleKeyframeFirstHit(second);

      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      });
      await page.screenshot({
        path: info.outputPath('focus-keyframe-markers.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`moves a Cursor Motion point in one undo step (${viewport.name})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const host = await startHostServer();
    try {
      const { dialog, plane, button } = await openGalleryRecording(
        page,
        host.origin,
        locale,
        theme
      );
      await seek(page, plane, 0.5);
      await dialog
        .locator('[data-review-header-track="cursorMotion"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.cursorMotionAdd').click();
      const motion = dialog.locator('[data-review-removal-key^="cursor-motion:"]');
      const markers = motion.locator('[data-motion-point]:not([data-focus-boundary-mark])');
      const points = async () => (await persistedReviewContent(page))?.cursorMotions?.[0]?.points;
      await expect(motion).toHaveCount(1);
      await expect.poll(points).toHaveLength(2);
      await seek(page, plane, 1.15);
      const addPoint = dialog.locator('[data-ui="gallery.videoReview.cursorMotionAddPoint"]');
      await addPoint.click();
      await expect(markers).toHaveCount(1);
      await motion.scrollIntoViewIfNeeded();
      const bounds = (await motion.boundingBox())!;
      await page.mouse.dblclick(bounds.x + bounds.width * 0.72, bounds.y + bounds.height / 2);
      await expect(markers).toHaveCount(2);
      await expect.poll(points).toHaveLength(4);
      const original = (await points())!;

      await markers.first().click();
      await expect(markers.first()).toHaveAttribute('aria-pressed', 'true');
      const first = (await markers.first().boundingBox())!;
      const second = (await markers.last().boundingBox())!;
      const y = first.y + first.height / 2;
      await page.mouse.move(first.x + first.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(second.x + second.width / 2 + bounds.width * 0.1, y, { steps: 8 });
      await page.mouse.up();
      await expect
        .poll(async () => (await points())?.[1]?.at ?? 0)
        .toBeGreaterThan(original[1]!.at);
      const moved = (await points())!;
      expect(moved.map((point) => point.id)).toEqual(original.map((point) => point.id));
      expect(moved[1]!.at).toBeLessThan(moved[2]!.at);
      expect(moved[0]).toEqual(original[0]);
      expect(moved[3]).toEqual(original[3]);
      await button('gallery.videoReview.undo').click();
      await expect.poll(points).toEqual(original);
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await backToPointList(inspector);
      const pathTab = inspector.getByRole('tab', {
        name: translate('gallery.videoReview.cursorMotionPathTitle', locale),
        exact: true,
      });
      if (await pathTab.isVisible()) await pathTab.click();
      const rows = inspector.locator('[data-motion-point-row]');
      await expect(rows.first()).toContainText(
        translate('gallery.videoReview.focusKeyStart', locale)
      );
      await expect(rows.last()).toContainText(translate('gallery.videoReview.focusKeyEnd', locale));
      const overlay = dialog.locator('[data-ui="gallery.videoReview.cursorMotionPath"]');
      const canvasPoint = (id: string) => overlay.locator(`[data-cursor-motion-point="${id}"]`);
      await expect(canvasPoint(original[0]!.id)).toHaveAccessibleName(
        translate('gallery.videoReview.focusKeyStart', locale)
      );
      const firstPointLabel = translate('gallery.videoReview.cursorMotionPoint', locale).replace(
        '{number}',
        '1'
      );
      await expect(rows.nth(1)).toHaveAccessibleName(firstPointLabel);
      await expect(canvasPoint(original[1]!.id)).toHaveAccessibleName(firstPointLabel);
      await expect(canvasPoint(original[1]!.id).locator('..').locator('text')).toHaveText('1');
      await expect(canvasPoint(original[3]!.id)).toHaveAccessibleName(
        translate('gallery.videoReview.focusKeyEnd', locale)
      );
      await expect(motion.locator('[data-focus-boundary-mark]')).toHaveCount(2);
      const motionStart = motion.locator('[data-focus-boundary-mark="start"]');
      const motionEnd = motion.locator('[data-focus-boundary-mark="end"]');
      await motionStart.click();
      await expect(motionStart).toHaveAttribute('aria-pressed', 'true');
      await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
      await motionEnd.click();
      await expect(motionEnd).toHaveAttribute('aria-pressed', 'true');
      await motionStart.press('Enter');
      await motionEnd.press('Enter');
      await expect(motionEnd).toHaveAttribute('aria-pressed', 'true');
      await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
      const readMotion = async () => (await persistedReviewContent(page))?.cursorMotions?.[0];
      const originalMotion = (await readMotion())!;
      for (const edge of ['start', 'end'] as const) {
        await dragTrimGrip(
          page,
          motion.locator(`[data-motion-edge="${edge}"]`),
          (edge === 'start' ? 1 : -1) * bounds.width * 0.12
        );
        await expect
          .poll(async () => {
            const trimmed = (await readMotion())!;
            return edge === 'start'
              ? trimmed.start - originalMotion.start
              : originalMotion.end - trimmed.end;
          })
          .toBeGreaterThan(0.08);
      }
      expect((await readMotion())?.points).toEqual(original);
      await page.screenshot({
        path: info.outputPath('cursor-motion-markers.png'),
        fullPage: false,
      });
      const pointDrawerPanel = pointDrawer(inspector);
      const deletePoint = button('gallery.videoReview.cursorMotionDeletePoint', pointDrawerPanel);
      await motionEnd.click();
      await expect(deletePoint).toHaveCount(0);
      await motionEnd.press('Delete');
      await expect(motionEnd).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(points).toEqual(original);
      await markers.first().click();
      await markers.first().press('Delete');
      await expect(markers).toHaveCount(1);
      await markers.first().click();
      await deletePoint.click();
      await expect.poll(points).toEqual([original[0], original[3]]);
      await expect(rows).toHaveCount(0);
      await expect(pointDrawerPanel).toBeHidden();
      await expect(motion.locator('[data-focus-boundary-mark]')).toHaveCount(0);
      await button('gallery.videoReview.undo').click();
      await expect(markers).toHaveCount(1);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`edits Focus keyframe pose, transition, and Cursor Motion easing (${viewport.name})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const host = await startHostServer();
    try {
      const { dialog, plane, button } = await openGalleryRecording(
        page,
        host.origin,
        locale,
        theme
      );
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await seek(page, plane, 0.5);
      await addReviewFocus(page, locale);

      const focus = dialog.locator('[data-review-removal-key^="focus:"]');
      await expect(focus).toHaveCount(1);
      await focus.scrollIntoViewIfNeeded();
      const pill = (await focus.boundingBox())!;
      await page.mouse.click(pill.x + pill.width * 0.3, pill.y + pill.height / 2);

      // Author two keyframes on Zoom.
      await seek(page, plane, 0.9);
      await addFocusKeyFromInspector(inspector, locale);
      await seek(page, plane, 1.6);
      await addFocusKeyFromInspector(inspector, locale);
      await expect.poll(() => interiorKeyPositions(page)).toHaveLength(2);
      const beforeEdit = (await persistedReviewContent(page))!.zoom.regions[0]!.keys!;
      expect(beforeEdit).toHaveLength(4);

      // Select first key via timeline marker, drag directly on the stage zoom target, and verify only key 1 changed.
      const firstMarker = focus.locator(`[data-focus-key="${beforeEdit[1]!.id}"]`);
      await firstMarker.click();
      await expect(firstMarker).toHaveAttribute('aria-pressed', 'true');
      const stageTarget = dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]');
      await expect(stageTarget).toBeVisible();
      const stageBox = (await stageTarget.boundingBox())!;
      await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        stageBox.x + stageBox.width / 2 + 40,
        stageBox.y + stageBox.height / 2 + 24,
        { steps: 6 }
      );
      await page.mouse.up();
      await expect
        .poll(async () => {
          const keys = (await persistedReviewContent(page))?.zoom.regions[0]?.keys;
          return keys?.[1]?.family === 'zoom' ? keys[1].transform.centerX : null;
        })
        .not.toBe(beforeEdit[1]!.family === 'zoom' ? beforeEdit[1]!.transform.centerX : null);
      const afterDrag = (await persistedReviewContent(page))!.zoom.regions[0]!.keys!;
      expect(afterDrag[0]).toEqual(beforeEdit[0]);
      expect(afterDrag.slice(2)).toEqual(beforeEdit.slice(2));

      // The drawer shows the easing for the segment leaving the selected key.
      const drawer = pointDrawer(inspector);
      await expect(drawer).toBeVisible();
      await backToPointList(inspector);
      const rows = inspector.locator('[data-focus-key-row]');
      await expect(rows).toHaveCount(4);
      await rows.nth(1).scrollIntoViewIfNeeded();
      await rows.nth(1).click();
      await expect(drawer).toBeVisible();
      const transitionGroup = drawer.locator('[data-ui="gallery.videoReview.focusKeyTransition"]');
      await expect(transitionGroup).toBeVisible();
      await chooseInspectorValue(
        page,
        transitionGroup,
        translate('gallery.videoReview.focusCurveType', locale),
        translate('gallery.videoReview.focusKeyHold', locale)
      );
      await expect
        .poll(
          async () => (await persistedReviewContent(page))?.zoom.regions[0]?.keys?.[1]?.transition
        )
        .toBe('hold');

      await backToPointList(inspector);
      await rows.last().scrollIntoViewIfNeeded();
      await rows.last().click();
      await expect(drawer).toBeVisible();
      await expect(transitionGroup).toHaveCount(0);

      const resetSource = (await persistedReviewContent(page))!.zoom.regions[0]!;
      await focus.scrollIntoViewIfNeeded();
      const plate = (await focus.boundingBox())!;
      await page.mouse.click(plate.x + plate.width * 0.35, plate.y + plate.height / 2);
      await expect(stageTarget).toHaveCount(0);
      await expect(drawer).toBeHidden();
      await rows.first().click();
      await button('gallery.videoReview.focusKeyNext', drawer).click();
      await expect(firstMarker).toHaveAttribute('aria-pressed', 'true');
      await button('gallery.videoReview.zoomResetPosition', drawer).click();
      const resetKeys = [
        resetSource.keys![0]!,
        { ...resetSource.keys![1]!, transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 } },
        ...resetSource.keys!.slice(2),
      ];
      await expect
        .poll(async () => (await persistedRegionById(page, resetSource.id))?.keys)
        .toEqual(resetKeys);
      expect((await persistedRegionById(page, resetSource.id))?.transform).toEqual(
        resetSource.transform
      );

      // Cursor Motion per-point outgoing easing: present on nonterminal point, absent on terminal point.
      await dialog
        .locator('[data-review-header-track="cursorMotion"] [data-review-track-select]')
        .click();
      await seek(page, plane, 0.5);
      await button('gallery.videoReview.cursorMotionAdd').click();
      await backToPointList(inspector);
      await inspector
        .getByRole('tab', { name: translate('gallery.videoReview.cursorMotionPathTitle', locale) })
        .click();
      const motionRows = inspector.locator('[data-motion-point-row]');
      await expect(motionRows).toHaveCount(0);
      await seek(page, plane, 1.15);
      await dialog.locator('[data-ui="gallery.videoReview.cursorMotionAddPoint"]').click();
      await backToPointList(inspector);
      await expect(motionRows).toHaveCount(3);
      await motionRows.first().scrollIntoViewIfNeeded();
      await motionRows.first().click();
      const motionEasing = inspector.locator(
        '[data-ui="gallery.videoReview.cursorMotionPointEasing"]'
      );
      await expect(motionEasing).toBeVisible();
      await chooseInspectorValue(
        page,
        motionEasing,
        translate('gallery.videoReview.focusCurveType', locale),
        translate('gallery.videoReview.focusKeyHold', locale)
      );
      await expect
        .poll(
          async () => (await persistedReviewContent(page))?.cursorMotions?.[0]?.points?.[0]?.easing
        )
        .toBe('hold');
      const title = drawer.getByRole('heading', { level: 2 });
      const cursorTitle = translate('gallery.videoReview.cursorMotionTrack', locale);
      const startTitle = translate('gallery.videoReview.focusKeyStart', locale);
      const endTitle = translate('gallery.videoReview.focusKeyEnd', locale);
      await expect(title).toHaveText(`${cursorTitle} · ${startTitle}`);
      const previous = button('gallery.videoReview.focusKeyPrev', drawer);
      const next = button('gallery.videoReview.focusKeyNext', drawer);
      await expect(previous).toBeDisabled();
      const previousBox = (await previous.boundingBox())!;
      const nextBox = (await next.boundingBox())!;
      const header = drawer.locator('header');
      const headerHeight = (await header.boundingBox())!.height;
      expect(nextBox.width).toBeGreaterThanOrEqual(32);
      expect(nextBox.height).toBeGreaterThanOrEqual(32);
      expect(previousBox.width).toBe(nextBox.width);
      expect(previousBox.height).toBe(nextBox.height);
      await next.press('Enter');
      await expect(motionRows.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await next.press('Enter');
      await expect(motionRows.last()).toHaveAttribute('aria-pressed', 'true');
      await expect(title).toHaveText(`${cursorTitle} · ${endTitle}`);
      expect((await header.boundingBox())!.height).toBe(headerHeight);
      await expect(next).toBeDisabled();
      await expect(drawer.locator('header button').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(motionRows.last()).toBeFocused();
      await motionRows.last().click();
      await expect(motionEasing).toHaveCount(0);
      const cursorPoints = async () =>
        (await persistedReviewContent(page))?.cursorMotions?.[0]?.points;
      const beforeEndEdit = (await cursorPoints())!;
      await button('gallery.videoReview.cursorMotionPointX', drawer).click();
      const endX = drawer.getByRole('spinbutton', {
        name: translate('gallery.videoReview.cursorMotionPointX', locale),
        exact: true,
      });
      await endX.fill('68');
      await endX.press('Escape');
      await expect(drawer).toBeVisible();
      expect(await cursorPoints()).toEqual(beforeEndEdit);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await motionRows.last().click();
      await button('gallery.videoReview.cursorMotionPointX', drawer).click();
      await endX.fill('72');
      await endX.press('Enter');
      await expect.poll(async () => (await cursorPoints())?.at(-1)?.x).toBeCloseTo(0.72);
      expect((await cursorPoints())?.[0]).toEqual(beforeEndEdit[0]);

      await page.screenshot({
        path: info.outputPath('focus-keyframe-inspector-canvas.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`edits Spotlight, Lens, Border, and 3D selected keyframe poses on stage (${viewport.name})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const host = await startHostServer();
    try {
      const { dialog, plane } = await openGalleryRecording(page, host.origin, locale, theme);

      for (const scenario of [
        { kind: 'spotlight', start: 0.5, end: 2.5, firstKey: 0.9, secondKey: 1.8 },
        { kind: 'lens', start: 3.0, end: 5.0, firstKey: 3.4, secondKey: 4.3 },
        { kind: 'border', start: 5.5, end: 7.5, firstKey: 5.9, secondKey: 6.8 },
      ] as const) {
        const regionId = await addFocusFamily(
          page,
          dialog,
          plane,
          locale,
          scenario.kind,
          scenario.start,
          scenario.end
        );
        const { pill, region: beforeRegion } = await addTwoFocusKeys(
          page,
          dialog,
          plane,
          locale,
          regionId,
          scenario.firstKey,
          scenario.secondKey
        );
        const beforeKeys = beforeRegion.keys!;
        const firstMarker = pill.locator(`[data-focus-key="${beforeKeys[1]!.id}"]`);
        await firstMarker.click();
        await expect(firstMarker).toHaveAttribute('aria-pressed', 'true');

        const frame = dialog.locator('[data-ui="gallery.videoReview.stage"] [data-focus-frame]');
        await expect(frame).toBeVisible();
        const frameBox = (await frame.boundingBox())!;
        await page.mouse.move(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(
          frameBox.x + frameBox.width / 2 + 30,
          frameBox.y + frameBox.height / 2 + 18,
          { steps: 6 }
        );
        await page.mouse.up();

        const beforeAreaX =
          beforeKeys[1]!.family === 'border'
            ? beforeKeys[1]!.border.area.x
            : beforeKeys[1]!.family === 'spotlight' || beforeKeys[1]!.family === 'lens'
              ? beforeKeys[1]!.spotlight.area.x
              : null;
        await expect
          .poll(async () => {
            const key = (await persistedRegionById(page, regionId))?.keys?.[1];
            if (!key) return null;
            if (key.family === 'border') return key.border.area.x;
            if (key.family === 'spotlight' || key.family === 'lens') return key.spotlight.area.x;
            return null;
          })
          .not.toBe(beforeAreaX);

        const afterRegion = (await persistedRegionById(page, regionId))!;
        expect(afterRegion.keys?.[1]?.id).toBe(beforeKeys[1]!.id);
        expect(afterRegion.keys?.[0]).toEqual(beforeKeys[0]);
        expect(afterRegion.keys?.slice(2)).toEqual(beforeKeys.slice(2));
        if (scenario.kind === 'border') {
          expect(afterRegion.border).toEqual(beforeRegion.border);
          const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
          const drawer = pointDrawer(inspector);
          await backToPointList(inspector);
          const animation = inspector.locator(
            '[data-ui="gallery.videoReview.focusOverviewAnimation"] details'
          );
          if ((await animation.getAttribute('open')) === null)
            await animation.locator(':scope > summary').click();
          await expect(
            animation.getByRole('group', {
              name: translate('gallery.videoReview.borderHold', locale),
            })
          ).toBeVisible();
          await firstMarker.click();
          await expect(drawer).toBeVisible();
          await backToPointList(inspector);
          const row = inspector.locator(`[data-focus-key-row="${beforeKeys[1]!.id}"]`);
          await expect(row).toBeVisible();
          await expect(row).toBeFocused();
        } else {
          expect(afterRegion.spotlight).toEqual(beforeRegion.spotlight);
        }
        if (scenario.kind === 'spotlight') {
          const preview = pointDrawer(
            dialog.locator('[data-ui="gallery.videoReview.inspector"]')
          ).locator('[data-ui="gallery.videoReview.zoomPreview"]');
          await expect(preview).toHaveAttribute('data-status', 'ready');
          const miniFrame = preview.locator('[data-focus-frame]');
          await miniFrame.scrollIntoViewIfNeeded();
          const mini = (await miniFrame.boundingBox())!;
          const stage = (await frame.boundingBox())!;
          const clip = (box: typeof mini, inset: number) => ({
            x: Math.floor(box.x + inset),
            y: Math.floor(box.y + box.height / 2 - 4),
            width: 6,
            height: 8,
          });
          // These probes sit inside the old opening and away from the frame outline and handles.
          const miniClip = clip(mini, 8);
          const stageClip = clip(stage, 26);
          const pixels = async (area: typeof miniClip) =>
            (await page.screenshot({ clip: area, fullPage: false })).toString('base64');
          const miniBefore = await pixels(miniClip);
          const stageBefore = await pixels(stageClip);
          const x = mini.x + mini.width / 2;
          const y = mini.y + mini.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 26, y, { steps: 6 });
          await expect.poll(() => pixels(miniClip)).not.toBe(miniBefore);
          await expect.poll(() => pixels(stageClip)).not.toBe(stageBefore);
          expect((await persistedRegionById(page, regionId))?.keys?.[1]).toEqual(
            afterRegion.keys?.[1]
          );
          await page.mouse.up();
          await expect
            .poll(async () => (await persistedRegionById(page, regionId))?.keys?.[1])
            .not.toEqual(afterRegion.keys?.[1]);
          const saved = (await persistedRegionById(page, regionId))!.keys!;
          expect(saved[0]).toEqual(beforeKeys[0]);
          expect(saved.slice(2)).toEqual(beforeKeys.slice(2));
          await page.screenshot({
            path: info.outputPath('spotlight-point-inspector-drag.png'),
            fullPage: false,
          });
        }
      }

      // 3D: edit selected keyframe directly via the stage spatial tilt handle (never 2D zoom target).
      const spatialId = await addFocusFamily(page, dialog, plane, locale, '3d', 8.0, 10.0);
      const { pill: spatialPill, region: beforeSpatial } = await addTwoFocusKeys(
        page,
        dialog,
        plane,
        locale,
        spatialId,
        8.4,
        9.3
      );
      const beforeSpatialKeys = beforeSpatial.keys!;
      const spatialMarker = spatialPill.locator(`[data-focus-key="${beforeSpatialKeys[1]!.id}"]`);
      await spatialMarker.click();
      await expect(spatialMarker).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]')).toHaveCount(0);

      const spatialTools = dialog.locator('[data-ui="gallery.videoReview.spatialTools"]');
      await chooseInspectorValue(
        page,
        spatialTools,
        translate('gallery.videoReview.spatialAxis', locale),
        'X'
      );
      const stageTilt = dialog.locator(
        '[data-ui="gallery.videoReview.stageSpatialTarget"] [data-spatial-handle="tilt"]'
      );
      await expect(stageTilt).toBeVisible();
      const tiltBox = (await stageTilt.boundingBox())!;
      await page.mouse.move(tiltBox.x + tiltBox.width / 2, tiltBox.y + tiltBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(tiltBox.x + tiltBox.width * 0.65, tiltBox.y + tiltBox.height * 0.35, {
        steps: 10,
      });
      await page.mouse.up();

      const beforeAngles =
        beforeSpatialKeys[1]!.family === '3d'
          ? `${beforeSpatialKeys[1]!.perspective.rotateX}:${beforeSpatialKeys[1]!.perspective.rotateY}`
          : null;
      await expect
        .poll(async () => {
          const key = (await persistedRegionById(page, spatialId))?.keys?.[1];
          return key?.family === '3d'
            ? `${key.perspective.rotateX}:${key.perspective.rotateY}`
            : null;
        })
        .not.toBe(beforeAngles);

      const afterSpatial = (await persistedRegionById(page, spatialId))!;
      expect(afterSpatial.keys?.[1]?.id).toBe(beforeSpatialKeys[1]!.id);
      expect(afterSpatial.keys?.[0]).toEqual(beforeSpatialKeys[0]);
      expect(afterSpatial.keys?.slice(2)).toEqual(beforeSpatialKeys.slice(2));
      expect(afterSpatial.perspective).toEqual(beforeSpatial.perspective);
      expect(afterSpatial.transform).toEqual(beforeSpatial.transform);
      const beforeTilt = beforeSpatialKeys[1]!;
      const afterTilt = afterSpatial.keys![1]!;
      if (beforeTilt.family !== '3d' || afterTilt.family !== '3d')
        throw new Error('The spatial effect must retain its 3D key');
      expect(afterTilt.perspective.rotateX).not.toBe(beforeTilt.perspective.rotateX);
      expect(afterTilt.perspective.rotateY).toBe(beforeTilt.perspective.rotateY);

      await page.screenshot({
        path: info.outputPath('focus-keyframe-all-families-stage.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('fits the Focus drawer at 523/524/525px and handles Follow and Cut-hidden keys (1920x900)', async ({
  page,
}, info) => {
  const locale = 'en';
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[1].size);
  const host = await startHostServer();
  try {
    const { dialog, plane, button } = await openGalleryRecording(
      page,
      host.origin,
      locale,
      'light'
    );
    const toolbar = dialog.locator('[data-ui="gallery.videoReview.editingTools"]');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');

    // Add a Cursor Motion clip over [0.5, 2.5] so global Follow is genuinely available via UI.
    await seek(page, plane, 0.5);
    await dialog
      .locator('[data-review-header-track="cursorMotion"] [data-review-track-select]')
      .click();
    await button('gallery.videoReview.cursorMotionAdd').click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorMotions?.length ?? 0)
      .toBe(1);

    const regionId = await addFocusFamily(page, dialog, plane, locale, 'zoom', 0.5, 3.0);
    const { pill, region: initialRegion } = await addTwoFocusKeys(
      page,
      dialog,
      plane,
      locale,
      regionId,
      1.2,
      2.4
    );
    const initialKeys = initialRegion.keys!;
    const firstMarker = pill.locator(`[data-focus-key="${initialKeys[1]!.id}"]`);
    await firstMarker.click();
    await expect(firstMarker).toHaveAttribute('aria-pressed', 'true');

    // Global Follow toggle preserves manual key poses and renders the manual-key ghost on stage.
    const drawer = pointDrawer(inspector);
    await expect(drawer).toBeVisible();
    await backToPointList(inspector);
    const followTarget = inspector.locator('[data-ui="camera.followTarget"]');
    const followCursorButton = followTarget.getByRole('button', {
      name: translate('editor.scene.cameraFollowCursor', locale),
      exact: true,
    });
    const followManualButton = followTarget.getByRole('button', {
      name: translate('editor.scene.cameraFollowManual', locale),
      exact: true,
    });
    await expect(followCursorButton).toBeEnabled();
    await followCursorButton.click();
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.followCursor)
      .toBe(true);
    await firstMarker.click();
    await expect(dialog.locator('[data-ui="gallery.videoReview.manualKeyGhost"]')).toBeVisible();
    await expect(dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]')).toHaveCount(0);
    expect((await persistedRegionById(page, regionId))?.keys).toEqual(initialKeys);

    await backToPointList(inspector);
    await followManualButton.click();
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.followCursor)
      .toBe(false);
    await firstMarker.click();
    await expect(dialog.locator('[data-ui="gallery.videoReview.manualKeyGhost"]')).toHaveCount(0);
    await expect(dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]')).toBeVisible();
    expect((await persistedRegionById(page, regionId))?.keys).toEqual(initialKeys);

    // Cover the established layout breakpoint while the point drawer owns the scrollport.
    await expect(drawer).toBeVisible();

    const scroll = dialog.locator('.review-inspector-scroll');
    const resizeHandle = dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
    const contentWidth = () =>
      scroll.evaluate((node) => {
        const style = getComputedStyle(node);
        return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
    for (const target of [523, 524, 525]) {
      for (
        let attempt = 0;
        attempt < 3 && Math.abs((await contentWidth()) - target) > 0.5;
        attempt++
      ) {
        const current = await contentWidth();
        const box = (await resizeHandle.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 20);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + current - target, box.y + 20, { steps: 4 });
        await page.mouse.up();
      }
      await expect
        .poll(async () => Math.abs((await contentWidth()) - target))
        .toBeLessThanOrEqual(1);
      expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(
        await drawer
          .locator('.review-preset-scroll')
          .evaluate((node) => node.scrollWidth <= node.clientWidth)
      ).toBe(true);
      const easingLabel = drawer.locator(
        '[data-ui="gallery.videoReview.focusKeyTransition"] .sniptale-parameter-name'
      );
      await expect(easingLabel).toHaveText('Curve');
      expect(await easingLabel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expectPointFormAlignment(drawer, locale);
      await page.screenshot({
        path: info.outputPath(`focus-keyframes-inspector-${target}.png`),
        fullPage: false,
      });
    }

    // Cut-hidden keyframe shows notice/recovery, suppresses stage handles, and Undo restores it.
    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await dragRulerRange(page, plane, 0.9, 1.5);
    await button('gallery.videoReview.cutMode', toolbar).click();
    const clearLoop = dialog.locator('[data-ui="gallery.videoReview.loopSummary"] button');
    if (await clearLoop.isVisible()) await clearLoop.click();
    await expect
      .poll(async () =>
        Boolean((await persistedReviewDocument(page))?.edits.some((edit) => edit.kind === 'cut'))
      )
      .toBe(true);

    await dialog.locator(`[data-review-removal-key="focus:${regionId}"]`).first().click();
    await backToPointList(inspector);
    const hiddenRow = inspector.locator(`[data-focus-key-row="${initialKeys[1]!.id}"]`);
    await hiddenRow.scrollIntoViewIfNeeded();
    await hiddenRow.click();
    await expect(hiddenRow).toHaveAttribute('data-keyframe-unreachable', 'true');
    await expect(
      inspector.locator('[data-ui="gallery.videoReview.focusKeyHiddenNotice"]')
    ).toBeVisible();
    const recover = inspector.locator('[data-ui="gallery.videoReview.focusKeyRecover"]');
    await expect(recover).toBeVisible();
    await expect(dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]')).toHaveCount(0);

    const visibleMarker = pill.locator(`[data-focus-key="${initialKeys[2]!.id}"]`);
    const validPosition = await timelinePosition(plane, 2.1);
    const acrossCut = await timelinePosition(plane, 0.72);
    await visibleMarker.scrollIntoViewIfNeeded();
    const marker = (await visibleMarker.boundingBox())!;
    const markerY = marker.y + marker.height / 2;
    await page.mouse.move(marker.x + marker.width / 2, markerY);
    await page.mouse.down();
    await page.mouse.move(validPosition.x, markerY);
    await page.mouse.move(acrossCut.x, markerY);
    await page.mouse.up();
    const region = (await persistedRegionById(page, regionId))!;
    const anchor = reviewVisualAnchorSourceRange(region.visualAnchor!);
    await expect
      .poll(async () => {
        const at = (await persistedRegionById(page, regionId))?.keys?.[2]?.at ?? 0;
        return Math.abs(anchor.start + (anchor.end - anchor.start) * at - 2.1);
      })
      .toBeLessThanOrEqual(0.04);
    await expect(visibleMarker).toBeVisible();
    await button('gallery.videoReview.undo').click();
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.keys)
      .toEqual(initialKeys);

    await recover.click();
    await expect(hiddenRow).not.toHaveAttribute('data-keyframe-unreachable', 'true');
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.keys?.[1]?.at)
      .not.toBe(initialKeys[1]!.at);
    expect((await persistedRegionById(page, regionId))?.keys?.[2]).toEqual(initialKeys[2]);
    await button('gallery.videoReview.undo').click();
    await expect(hiddenRow).toHaveAttribute('data-keyframe-unreachable', 'true');

    await button('gallery.videoReview.undo').click();
    await expect
      .poll(async () =>
        Boolean((await persistedReviewDocument(page))?.edits.some((edit) => edit.kind === 'cut'))
      )
      .toBe(false);
    if (!(await hiddenRow.isVisible())) {
      await dialog.locator(`[data-review-removal-key="focus:${regionId}"]`).first().click();
    }
    await expect(hiddenRow).toBeVisible();
    await expect(hiddenRow).not.toHaveAttribute('data-keyframe-unreachable', 'true');
    await expect(
      inspector.locator('[data-ui="gallery.videoReview.focusKeyHiddenNotice"]')
    ).toHaveCount(0);
    expect((await persistedRegionById(page, regionId))?.keys).toEqual(initialKeys);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('exports interpolated Focus keyframes over the same held source frame', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[1].size);
  const host = await startHostServer();
  try {
    const { dialog, plane, button } = await openGalleryRecording(page, host.origin, 'en', 'light');
    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await seek(page, plane, 1);
    await button('gallery.videoReview.freezeFrame').click();
    const readFreeze = async () =>
      (await persistedReviewDocument(page))?.edits.find((edit) => edit.kind === 'freeze');
    await expect.poll(readFreeze).toBeTruthy();
    const freeze = (await readFreeze())!;
    const start = freeze.start;
    const regionId = await addFocusFamily(
      page,
      dialog,
      plane,
      'en',
      'zoom',
      start + 0.03,
      start + 1.97
    );
    const { region } = await addTwoFocusKeys(
      page,
      dialog,
      plane,
      'en',
      regionId,
      start + 0.46,
      start + 1.54
    );
    expect(region.start).toBeGreaterThanOrEqual(start);
    expect(region.end).toBeLessThanOrEqual(start + freeze.duration);
    const first = region.keys![1]!;
    const last = region.keys![2]!;
    if (first.family !== 'zoom' || last.family !== 'zoom')
      throw new Error('The recorded focus interval must retain its Zoom keys');

    const stageTarget = dialog.locator('[data-ui="gallery.videoReview.zoomTarget"]');
    await expect(stageTarget).toBeVisible();
    const box = (await stageTarget.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + box.width * 0.26, y, { steps: 8 });
    await page.mouse.up();

    await expect
      .poll(async () => {
        const key = (await persistedRegionById(page, regionId))?.keys?.[2];
        return key?.family === 'zoom' ? key.transform.centerX : last.transform.centerX;
      })
      .toBeLessThan(last.transform.centerX - 0.08);
    expect((await persistedRegionById(page, regionId))?.keys?.[1]).toEqual(first);

    const downloading = page.waitForEvent('download');
    await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
    const download = await downloading;
    const path = info.outputPath('focus-keyframes-over-freeze.webm');
    await download.saveAs(path);
    expect(await download.failure()).toBeNull();
    const columns = [0.12, 0.22, 0.32, 0.42, 0.52, 0.62, 0.72, 0.82, 0.92];
    const decoded = await webcamVideoPixels(
      page,
      (await readFile(path)).toString('base64'),
      [0.56, 1, 1.44].flatMap((offset) =>
        columns.map((x) => ({ time: start + offset, x, y: 0.72 }))
      )
    );
    const frames = [0, 1, 2].map((index) =>
      decoded.pixels.slice(index * columns.length, (index + 1) * columns.length)
    );
    // All three output frames share the identical frozen input, so the shift comes from Focus.
    for (const [a, b] of [
      [0, 1],
      [1, 2],
    ] as const) {
      const distance = frames[a]!.reduce(
        (total, pixel, x) =>
          total +
          pixel
            .slice(0, 3)
            .reduce((sum, channel, c) => sum + Math.abs(channel - frames[b]![x]![c]!), 0),
        0
      );
      expect(distance).toBeGreaterThan(60);
    }
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('keeps Focus keyframe inspector scrollable without horizontal overflow at 1200x560', async ({
  page,
}, info) => {
  const locale = 'ru';
  await page.setViewportSize({ width: 1200, height: 560 });
  const host = await startHostServer();
  try {
    const { dialog, plane } = await openGalleryRecording(page, host.origin, locale, 'dark');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const scroll = dialog.locator('.review-inspector-scroll');

    const regionId = await addFocusFamily(page, dialog, plane, locale, 'zoom', 0.5, 2.5);
    const { region } = await addTwoFocusKeys(page, dialog, plane, locale, regionId, 0.9, 1.8);
    await backToPointList(inspector);

    const firstRow = inspector.locator(`[data-focus-key-row="${region.keys![1]!.id}"]`);
    await firstRow.scrollIntoViewIfNeeded();
    await firstRow.click();
    const drawer = pointDrawer(inspector);
    await expect(drawer).toBeVisible();

    const transitionGroup = drawer.locator('[data-ui="gallery.videoReview.focusKeyTransition"]');
    await transitionGroup.scrollIntoViewIfNeeded();
    await chooseInspectorValue(
      page,
      transitionGroup,
      translate('gallery.videoReview.focusCurveType', locale),
      translate('gallery.videoReview.focusKeyHold', locale)
    );
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.keys?.[1]?.transition)
      .toBe('hold');

    const deleteKeyButton = drawer.locator(
      '[data-ui="gallery.videoReview.focusInspectorDeleteKey"]'
    );
    await deleteKeyButton.scrollIntoViewIfNeeded();
    await expect(deleteKeyButton).toBeVisible();
    await expect(deleteKeyButton).toBeEnabled();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(
      await drawer
        .locator('.review-preset-scroll')
        .evaluate((node) => node.scrollWidth <= node.clientWidth)
    ).toBe(true);

    await page.screenshot({
      path: info.outputPath('focus-keyframes-1200x560.png'),
      fullPage: false,
    });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('saves the selected Zoom key scale from the field and mini preview', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    const { dialog, plane, button } = await openGalleryRecording(page, host.origin, 'en', 'dark');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    await seek(page, plane, 0.5);
    await addReviewFocus(page, 'en');
    await seek(page, plane, 0.9);
    await addFocusKeyFromInspector(inspector, 'en');
    await expect.poll(() => interiorKeyPositions(page)).toHaveLength(1);
    const region = (await persistedReviewContent(page))!.zoom.regions[0]!;
    const key = region.keys![1]!;
    const marker = dialog.locator(`[data-focus-key="${key.id}"]`);
    await marker.click();
    await expect(marker).toHaveAttribute('aria-pressed', 'true');
    const framing = inspector.getByRole('tab', {
      name: translate('gallery.videoReview.zoomPreview', 'en'),
      exact: true,
    });
    if (await framing.isVisible()) await framing.click();
    const mini = inspector.locator('[data-ui="gallery.videoReview.zoomPreview"]');
    await expect(mini).toHaveAttribute('data-status', 'ready');
    const miniFrame = mini.locator('[data-focus-frame]');
    const initialWidth = (await miniFrame.boundingBox())!.width;
    await button('gallery.videoReview.zoomScale', inspector).click();
    const scale = inspector.getByRole('spinbutton', {
      name: translate('gallery.videoReview.zoomScale', 'en'),
      exact: true,
    });
    await expect(scale).toHaveValue('1.5');
    await scale.fill('2.2');
    await scale.press('Enter');
    await expect
      .poll(async () => {
        const updated = (await persistedRegionById(page, region.id))?.keys?.find(
          ({ id }) => id === key.id
        );
        return updated?.family === 'zoom' ? updated.transform.scale : null;
      })
      .toBe(2.2);
    const slider = inspector.getByRole('slider', { name: 'Scale', exact: true });
    await expect(slider).toHaveValue('2.2');
    await slider.focus();
    await slider.press('ArrowRight');
    await expect
      .poll(async () => {
        const updated = (await persistedRegionById(page, region.id))?.keys?.[1];
        return updated?.family === 'zoom' ? updated.transform.scale : null;
      })
      .toBeCloseTo(2.25, 3);
    const sliderBox = (await slider.boundingBox())!;
    const pointerY = sliderBox.y + sliderBox.height / 2;
    await page.mouse.move(sliderBox.x + sliderBox.width * 0.43, pointerY);
    await page.mouse.down();
    await page.mouse.move(sliderBox.x + sliderBox.width * 0.72, pointerY, { steps: 5 });
    const draggedScale = Number(await slider.inputValue());
    expect(draggedScale).toBeGreaterThan(2.5);
    await page.mouse.move(sliderBox.x + sliderBox.width * 0.72, pointerY + 65, { steps: 4 });
    await page.mouse.up();
    const readScale = async () => {
      const updated = (await persistedRegionById(page, region.id))?.keys?.[1];
      return updated?.family === 'zoom' ? updated.transform.scale : 4;
    };
    await expect.poll(readScale).toBeCloseTo(draggedScale, 3);
    await expect
      .poll(async () => (await miniFrame.boundingBox())!.width)
      .toBeLessThan(initialWidth * 0.85);
    await expect(mini).toHaveAttribute('data-status', 'ready');
    const grip = mini.locator('[data-resize="se"]');
    await miniFrame.hover();
    const widthBeforeResize = (await miniFrame.boundingBox())!.width;
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 26, y + 14, { steps: 5 });
    await page.mouse.up();
    await expect.poll(readScale).toBeLessThan(draggedScale - 0.02);
    const acceptedScale = await readScale();
    await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(acceptedScale, 2);
    await expect
      .poll(async () => (await miniFrame.boundingBox())!.width)
      .toBeGreaterThan(widthBeforeResize + 6);
    await page.screenshot({ path: info.outputPath('zoom-key-scale.png'), fullPage: false });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`adjusts Zoom endpoints and trims independently (${viewport.name})`, async ({
    page,
  }, info) => {
    const locale = viewport.name === '1280x560' ? 'ru' : 'en';
    const host = await startHostServer();
    try {
      await page.setViewportSize(viewport.size);
      const { dialog, plane, button } = await openGalleryRecording(
        page,
        host.origin,
        locale,
        'dark'
      );
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const regionId = await addFocusFamily(page, dialog, plane, locale, 'zoom', 0.5, 2.5);
      const presentation = inspector.locator(
        '[data-ui="gallery.videoReview.inspectorPresentation"]'
      );
      const allSettings = inspector.locator('[data-presentation="all"]');
      await expect(presentation).toBeVisible();
      if ((await presentation.getAttribute('aria-pressed')) !== 'true') await presentation.click();
      const phaseName = (key: Parameters<typeof translate>[0]) =>
        `${translate('videoEditor.sidebar.inspectorGroupAnimation', locale)} · ${translate(key, locale)}`;
      for (const phase of ['zoomTransitionIn', 'zoomTransitionOut'] as const) {
        const summary = allSettings.locator('summary').filter({
          hasText: phaseName(`gallery.videoReview.${phase}`),
        });
        await expect(summary).toBeVisible();
        expect(
          await summary.evaluate((node) => node.parentElement?.parentElement?.closest('details'))
        ).toBeNull();
        await summary.scrollIntoViewIfNeeded();
      }
      await page.screenshot({ path: info.outputPath('zoom-all-settings.png'), fullPage: false });
      await presentation.click();
      await expect(inspector.locator('[data-presentation="tabs"]')).toBeVisible();
      const before = (await persistedRegionById(page, regionId))!;
      const readKeys = async () => (await persistedRegionById(page, regionId))?.keys ?? [];
      await seek(page, plane, 1.4);
      await addFocusKeyFromInspector(inspector, locale);
      await expect.poll(readKeys).toHaveLength(3);
      const firstAttempt = await readKeys();
      expect(firstAttempt[0]).toMatchObject({ at: 0, family: 'zoom', transform: before.transform });
      expect(firstAttempt[2]).toMatchObject({ at: 1, family: 'zoom', transform: before.transform });
      await button('gallery.videoReview.undo').click();
      await expect.poll(readKeys).toHaveLength(0);

      await seek(page, plane, 1.4);
      await addFocusKeyFromInspector(inspector, locale);
      await expect.poll(readKeys).toHaveLength(3);
      const originalKeys = await readKeys();
      const pill = dialog.locator(`[data-review-removal-key="focus:${regionId}"]`);
      await expect(pill).not.toContainText(/1[.,]5×/u);

      const drawer = pointDrawer(inspector);
      await expect(drawer).toBeVisible();
      const start = inspector.locator('[data-focus-boundary="start"]');
      const end = inspector.locator('[data-focus-boundary="end"]');
      await expect(start).toHaveAttribute('data-focus-boundary-state', 'authored');
      await expect(end).toHaveAttribute('data-focus-boundary-state', 'authored');
      await expect(
        inspector.locator(`[data-focus-key-row="${originalKeys[1]!.id}"]`)
      ).toHaveAttribute('aria-pressed', 'true');

      await button('gallery.videoReview.zoomScale', inspector).click();
      const scale = inspector.getByRole('spinbutton', {
        name: translate('gallery.videoReview.zoomScale', locale),
        exact: true,
      });
      await scale.fill(locale === 'ru' ? '2,2' : '2.2');
      await scale.press('Enter');
      await expect
        .poll(async () => (await readKeys())[1])
        .toMatchObject({
          id: originalKeys[1]!.id,
          family: 'zoom',
          transform: { scale: 2.2 },
        });
      expect((await readKeys())[0]).toEqual(originalKeys[0]);
      expect((await readKeys())[2]).toEqual(originalKeys[2]);

      await backToPointList(inspector);
      await expect(
        inspector.locator(`[data-focus-key-row="${originalKeys[1]!.id}"]`)
      ).toBeFocused();
      await start.click();
      await expect(drawer).toBeVisible();
      const startMarker = pill.getByRole('button', {
        name: translate('gallery.videoReview.focusKeyStart', locale),
        exact: true,
      });
      const endMarker = pill.getByRole('button', {
        name: translate('gallery.videoReview.focusKeyEnd', locale),
        exact: true,
      });
      await expect(startMarker).toHaveAttribute('aria-pressed', 'true');
      await button('gallery.videoReview.zoomScale', inspector).click();
      await scale.fill(locale === 'ru' ? '1,2' : '1.2');
      await scale.press('Enter');
      const transition = inspector.locator('[data-ui="gallery.videoReview.focusKeyTransition"]');
      await chooseInspectorValue(
        page,
        transition,
        translate('gallery.videoReview.focusCurveType', locale),
        translate('gallery.videoReview.focusKeyHold', locale)
      );
      await expect
        .poll(async () => (await readKeys())[0])
        .toMatchObject({
          id: originalKeys[0]!.id,
          at: 0,
          transform: { scale: 1.2 },
          transition: 'hold',
        });

      await backToPointList(inspector);
      await expect(start.locator('.review-cursor-point-chevron')).toBeVisible();
      const restingBackground = await start.evaluate(
        (button) => getComputedStyle(button).backgroundColor
      );
      await start.hover();
      await expect
        .poll(() => start.evaluate((button) => getComputedStyle(button).backgroundColor))
        .not.toBe(restingBackground);
      await expect(start).toHaveCSS('cursor', 'pointer');
      await page.screenshot({
        path: info.outputPath('focus-point-list-hover.png'),
        fullPage: false,
      });
      await end.click();
      await expect(drawer).toBeVisible();
      await expect(endMarker).toHaveAttribute('aria-pressed', 'true');
      await startMarker.click();
      await expect(startMarker).toHaveAttribute('aria-pressed', 'true');
      await endMarker.click();
      await expect(endMarker).toHaveAttribute('aria-pressed', 'true');
      await startMarker.press('Enter');
      await endMarker.press('Space');
      await expect(endMarker).toHaveAttribute('aria-pressed', 'true');
      const keyed = await readKeys();
      expect(keyed[2]).toEqual(originalKeys[2]);
      await expect(
        drawer.getByRole('button', { name: translate('gallery.videoReview.focusKeyNext', locale) })
      ).toBeDisabled();
      const preview = drawer.locator('[data-ui="gallery.videoReview.zoomPreview"]');
      await expect(preview).toHaveAttribute('data-view', 'area');
      await expect(
        drawer.getByText(translate('gallery.videoReview.zoomPreviewResult', locale), {
          exact: true,
        })
      ).toHaveCount(0);
      const exit = drawer.getByRole('group', {
        name: translate('gallery.videoReview.zoomTransitionOut', locale),
        exact: true,
      });
      await chooseInspectorValue(
        page,
        exit,
        translate('gallery.videoReview.focusCurveType', locale),
        translate('gallery.videoReview.focusCurveLinear', locale)
      );
      await expect
        .poll(async () => (await persistedRegionById(page, regionId))?.exit.type)
        .toBe('linear');
      await page.screenshot({ path: info.outputPath('zoom-endpoints.png'), fullPage: false });

      await backToPointList(inspector);
      const entranceName = translate('gallery.videoReview.zoomTransitionIn', locale);
      await expect(inspector.getByRole('group', { name: entranceName, exact: true })).toHaveCount(
        0
      );
      await start.click();
      const enter = drawer.getByRole('group', {
        name: entranceName,
        exact: true,
      });
      await chooseInspectorValue(
        page,
        enter,
        translate('gallery.videoReview.focusCurveType', locale),
        translate('gallery.videoReview.focusCurveLinear', locale)
      );
      await expect
        .poll(async () => (await persistedRegionById(page, regionId))?.enter.type)
        .toBe('linear');
      await pill.locator(`[data-focus-key="${originalKeys[1]!.id}"]`).click();
      await expectPointFormAlignment(drawer, locale);
      const keyBlur = drawer.locator(
        '[data-ui="gallery.videoReview.motionBlurSettings"][data-phase="key"]'
      );
      const blurGroup = keyBlur.getByRole('radiogroup', {
        name: translate('gallery.videoReview.motionBlur', locale),
        exact: true,
      });
      if (await blurGroup.count()) {
        const blurOff = blurGroup.getByRole('radio', {
          name: translate('shared.ui.stateChoice.off', locale),
          exact: true,
        });
        const blurOn = blurGroup.getByRole('radio', {
          name: translate('shared.ui.stateChoice.on', locale),
          exact: true,
        });
        await expect(blurOff).toHaveAttribute('aria-checked', 'true');
        await expect(blurOn).toHaveAttribute('aria-checked', 'false');
        await blurOn.click();
        await expect(blurOn).toHaveAttribute('aria-checked', 'true');
        await expect(blurOff).toHaveAttribute('aria-checked', 'false');
      } else {
        const blurSwitch = keyBlur.getByRole('switch', {
          name: translate('gallery.videoReview.motionBlur', locale),
          exact: true,
        });
        await expect(blurSwitch).toHaveAttribute('aria-checked', 'false');
        await blurSwitch.click();
        await expect(blurSwitch).toHaveAttribute('aria-checked', 'true');
      }
      const strengthName = translate('gallery.videoReview.motionBlurStrength', locale);
      await keyBlur.getByRole('button', { name: strengthName, exact: true }).click();
      const strength = keyBlur.getByRole('spinbutton', { name: strengthName, exact: true });
      await strength.fill('75');
      await strength.press('Enter');
      await expect
        .poll(async () => (await readKeys())[1])
        .toMatchObject({
          id: originalKeys[1]!.id,
          motionBlur: { enabled: true, strength: 0.75 },
        });
      const blurredKeys = await readKeys();
      expect(blurredKeys[0]).toEqual(keyed[0]);
      expect(blurredKeys[2]).toEqual(keyed[2]);

      const from = await timelinePosition(plane, before.start);
      const to = await timelinePosition(plane, before.start + 0.25);
      for (const edge of ['start', 'end'] as const) {
        await dragTrimGrip(
          page,
          pill.locator(`[data-zoom-edge="${edge}"]`),
          (edge === 'start' ? 1 : -1) * (to.x - from.x)
        );
        await expect
          .poll(async () => {
            const trimmed = (await persistedRegionById(page, regionId))!;
            return edge === 'start' ? trimmed.start - before.start : before.end - trimmed.end;
          })
          .toBeGreaterThan(0.1);
      }
      const trimmed = (await persistedRegionById(page, regionId))!;
      expect(trimmed.keys).toEqual(blurredKeys);
      expect(trimmed.enter.type).toBe('linear');
      await endMarker.click();
      const parent = translate('gallery.videoReview.zoomRegionLabel', locale);
      const point = translate('gallery.videoReview.focusKeyEnd', locale);
      await expect(drawer.getByRole('heading', { level: 2 })).toHaveText(`${parent} · ${point}`);
      const phaseHeading = (key: Parameters<typeof translate>[0]) =>
        `${translate('videoEditor.sidebar.inspectorGroupAnimation', locale)} · ${translate(key, locale)}`;
      const deleteKey = drawer.locator('[data-ui="gallery.videoReview.focusInspectorDeleteKey"]');
      await expect(
        drawer
          .locator('summary')
          .filter({ hasText: phaseHeading('gallery.videoReview.zoomTransitionOut') })
      ).toBeVisible();
      await expect(deleteKey).toHaveCount(0);
      await endMarker.press('Delete');
      await expect(endMarker).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(readKeys).toEqual(blurredKeys);

      await startMarker.click();
      await expect(
        drawer
          .locator('summary')
          .filter({ hasText: phaseHeading('gallery.videoReview.zoomTransitionIn') })
      ).toBeVisible();
      await expect(
        drawer
          .locator('summary')
          .filter({ hasText: phaseHeading('gallery.videoReview.focusKeyTransition') })
      ).toBeVisible();
      await expect(deleteKey).toHaveCount(0);
      await drawer
        .locator('summary')
        .filter({
          hasText: phaseHeading('gallery.videoReview.focusKeyTransition'),
        })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('zoom-start-animations.png'),
        fullPage: false,
      });

      const interior = pill.locator(`[data-focus-key="${originalKeys[1]!.id}"]`);
      await interior.click();
      await deleteKey.click();
      await expect.poll(readKeys).toHaveLength(0);
      await expect(drawer).toBeHidden();
      await expect(inspector.locator('[data-focus-key-row]')).toHaveCount(0);
      await seek(page, plane, 1.4);
      await addFocusKeyFromInspector(inspector, locale);
      await expect.poll(readKeys).toHaveLength(3);
      const recreated = await readKeys();
      expect(recreated[0]).toMatchObject({ at: 0, transform: before.transform });
      expect(recreated[2]).toMatchObject({ at: 1, transform: before.transform });
      await button('gallery.videoReview.undo').click();
      await expect.poll(readKeys).toHaveLength(0);
      await button('gallery.videoReview.undo').click();
      await expect.poll(readKeys).toEqual(blurredKeys);
      await endMarker.click();
      await backToPointList(inspector);
      await expect(end).toBeVisible();
      await expect(end).toBeFocused();
      await button('gallery.videoReview.zoomTrack', inspector.locator('header').first()).click();
      await expect(pill).toHaveAttribute('aria-pressed', 'false');
      await expect(end).toBeHidden();
      await expect(drawer).toBeHidden();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('keeps a near-edge Zoom key and its trim grip independently draggable', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    const { dialog, plane, button } = await openGalleryRecording(page, host.origin, 'en', 'dark');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
    const start = button('gallery.videoReview.timelineStart');
    if (await start.isEnabled()) await start.click();
    await expect(plane).toHaveAttribute('aria-valuenow', '0');
    await button(
      'gallery.videoReview.zoomRegionLabel',
      dialog.locator('[data-ui="gallery.videoReview.focusTools"]')
    ).click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.zoom.regions)
      .toHaveLength(1);
    const original = (await persistedReviewContent(page))!.zoom.regions[0]!;
    const regionId = original.id;
    expect(original.start).toBe(0);
    await seek(page, plane, original.start + 0.045);
    await addFocusKeyFromInspector(inspector, 'en');
    await expect.poll(() => interiorKeyPositions(page)).toHaveLength(1);
    const [key] = await interiorKeyPositions(page);
    expect(key!.at).toBeGreaterThan(0);
    const pill = dialog.locator(`[data-review-removal-key="focus:${regionId}"]`);
    await pill.scrollIntoViewIfNeeded();
    const marker = pill.locator(`[data-focus-key="${key!.id}"]`);
    const grip = pill.locator('[data-zoom-edge="start"]');
    const markerBox = (await marker.boundingBox())!;
    const gripBox = (await grip.boundingBox())!;
    const markerX = markerBox.x + markerBox.width / 2;
    const markerY = markerBox.y + markerBox.height / 2;
    const trimX = gripBox.x + gripBox.width / 2;
    const trimY = gripBox.y + gripBox.height / 2;
    expect(markerX).toBeLessThan(gripBox.x + gripBox.width);
    const hitTarget = (locator: Locator, x: number, y: number) =>
      locator.evaluate(
        (node, point) => {
          const target = document.elementFromPoint(point.x, point.y);
          return node.contains(target)
            ? 'match'
            : { point, element: target?.outerHTML.slice(0, 160) };
        },
        { x, y }
      );
    expect(await hitTarget(marker, markerX, markerY)).toEqual('match');
    expect(await hitTarget(grip, trimX, trimY)).toEqual('match');
    await page.screenshot({
      path: info.outputPath('zoom-near-edge-hit-targets.png'),
      fullPage: false,
    });

    await page.mouse.move(markerX, markerY);
    await page.mouse.down();
    await page.mouse.move(markerX + 34, markerY, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => (await interiorKeyPositions(page))[0]?.at ?? 0)
      .toBeGreaterThan(key!.at + 0.05);

    const moved = (await marker.boundingBox())!;
    const movedX = moved.x + moved.width / 2;
    const movedY = moved.y + moved.height / 2;
    await page.mouse.move(movedX, movedY);
    await page.mouse.down();
    await page.mouse.move(1, movedY, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => (await interiorKeyPositions(page))[0]?.at ?? 1)
      .toBeLessThan(0.01);
    expect((await interiorKeyPositions(page))[0]?.at).toBeGreaterThan(0);
    const boundary = pill.locator('[data-focus-boundary-mark="start"]');
    await expect(boundary).toHaveCount(1);
    await expect(pill.locator('[data-focus-key]:not([data-focus-boundary-mark])')).toHaveCount(1);
    const afterClamp = (await marker.boundingBox())!;
    const clampedX = afterClamp.x + afterClamp.width / 2;
    const clampedY = afterClamp.y + afterClamp.height / 2;
    const boundaryBox = (await boundary.boundingBox())!;
    const boundaryX = boundaryBox.x + boundaryBox.width / 2;
    const boundaryY = boundaryBox.y + boundaryBox.height / 2;
    expect(await hitTarget(boundary, boundaryX, boundaryY)).toEqual('match');
    expect(await hitTarget(marker, clampedX, clampedY)).toEqual('match');
    await page.mouse.move(clampedX, clampedY);
    await page.mouse.down();
    await page.mouse.move(clampedX + 34, clampedY, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => (await interiorKeyPositions(page))[0]?.at ?? 0)
      .toBeGreaterThan(0.05);

    await page.mouse.move(trimX, trimY);
    await page.mouse.down();
    await page.mouse.move(trimX + 18, trimY, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.start ?? 0)
      .toBeGreaterThan(original.start + 0.08);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('selects both Zoom endpoints when a short interval starts at the timeline origin', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    const { dialog, plane } = await openGalleryRecording(page, host.origin, 'en', 'dark');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const regionId = await addFocusFamily(page, dialog, plane, 'en', 'zoom', 0, 0.055);
    const region = (await persistedRegionById(page, regionId))!;
    expect(region.start).toBeLessThan(0.01);
    await seek(page, plane, (region.start + region.end) / 2);
    await addFocusKeyFromInspector(inspector, 'en');
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))?.keys)
      .toHaveLength(3);

    const pill = dialog.locator(`[data-review-removal-key="focus:${regionId}"]`);
    const drawer = pointDrawer(inspector);
    await pill.scrollIntoViewIfNeeded();
    expect((await pill.boundingBox())!.width).toBeLessThan(7);
    for (const edge of ['start', 'end'] as const) {
      const marker = pill.locator(`[data-focus-boundary-mark="${edge}"]`);
      const box = (await marker.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(marker).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
      await expect(drawer.getByRole('heading', { level: 2 })).toHaveText(
        edge === 'start' ? /^Zoom\s*·\s*Start$/ : /^Zoom\s*·\s*End$/
      );
    }
    await page.screenshot({
      path: info.outputPath('zoom-short-interval-endpoints.png'),
      fullPage: false,
    });
    const interior = pill.locator('[data-focus-key]:not([data-focus-boundary-mark])');
    const interiorBox = (await interior.boundingBox())!;
    await page.mouse.click(
      interiorBox.x + interiorBox.width / 2,
      interiorBox.y + interiorBox.height / 2
    );
    await expect(interior).toHaveAttribute('aria-pressed', 'true');
    await dragTrimGrip(page, pill.locator('[data-zoom-edge="end"]'), 35);
    await expect
      .poll(async () => (await persistedRegionById(page, regionId))!.end)
      .toBeGreaterThan(region.end + 0.1);

    // Start cannot extend left from time zero. Use a second narrow interval with room on the left.
    const nextId = await addFocusFamily(page, dialog, plane, 'en', 'zoom', 1, 1.055);
    const nextRegion = (await persistedRegionById(page, nextId))!;
    await seek(page, plane, (nextRegion.start + nextRegion.end) / 2);
    await addFocusKeyFromInspector(inspector, 'en');
    await expect.poll(async () => (await persistedRegionById(page, nextId))?.keys).toHaveLength(3);
    const nextPill = dialog.locator(`[data-review-removal-key="focus:${nextId}"]`);
    expect((await nextPill.boundingBox())!.width).toBeLessThan(7);
    // With both handles under two CSS pixels, aim toward the outer edge, away from rounding at the join.
    await dragTrimGrip(page, nextPill.locator('[data-zoom-edge="start"]'), -35, 0.2);
    await expect
      .poll(async () => (await persistedRegionById(page, nextId))!.start)
      .toBeLessThan(nextRegion.start - 0.1);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`uses manual 3D poses and gates interval composition on cursor data (${viewport.name})`, async ({
    page,
  }, info) => {
    const locale = viewport.name === '1280x560' ? 'ru' : 'en';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const host = await startHostServer();
    try {
      await page.setViewportSize(viewport.size);
      const { dialog, plane, button } = await openGalleryRecording(
        page,
        host.origin,
        locale,
        'dark'
      );
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const regionId = await addFocusFamily(page, dialog, plane, locale, '3d', 0.5, 2.5);
      const { pill, region } = await addTwoFocusKeys(
        page,
        dialog,
        plane,
        locale,
        regionId,
        1.15,
        1.85
      );
      const key = region.keys![1]!;
      const marker = pill.locator(`[data-focus-key="${key.id}"]`);
      const drawer = pointDrawer(inspector);
      const composition = inspector.locator('[data-ui="camera.composition"]');
      const assertCompositionUnavailable = async () => {
        await expect(composition).toBeVisible();
        expect(await composition.evaluate((node) => node.closest('fieldset')?.disabled)).toBe(true);
      };
      const readRegion = () => persistedRegionById(page, regionId);
      await backToPointList(inspector);
      await assertCompositionUnavailable();
      await marker.click();
      await expect(drawer).toBeVisible();
      await expect(drawer.locator('[data-ui="camera.composition"]')).toHaveCount(0);
      const angle = drawer.getByRole('textbox', {
        name: label('gallery.videoReview.perspectiveY'),
        exact: true,
      });
      await angle.fill('24');
      await angle.press('Enter');
      await expect
        .poll(async () => (await readRegion())?.keys?.[1])
        .toMatchObject({ perspective: { rotateY: 24 } });
      const saved = (await readRegion())!.keys!;
      expect(saved[0]).toEqual(region.keys![0]);
      expect(saved[2]).toEqual(region.keys![2]);
      expect(saved[3]).toEqual(region.keys![3]);

      await dialog
        .locator('[data-review-header-track="cursorMotion"] [data-review-track-select]')
        .click();
      await seek(page, plane, 0.75);
      await button('gallery.videoReview.cursorMotionAdd').click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorMotions?.length)
        .toBe(1);
      await pill.press('Enter');
      await expect(pill).toHaveAttribute('aria-pressed', 'true');
      await chooseInspectorValue(
        page,
        composition,
        label('editor.scene.cameraComposition'),
        label('editor.scene.cameraCompositionLeft')
      );
      await expect.poll(async () => (await readRegion())?.cursorComposition?.mode).toBe('left');
      expect((await readRegion())?.keys).toEqual(saved);
      await inspector.locator(`[data-focus-key-row="${key.id}"]`).click();
      await expect(drawer.locator('[data-ui="camera.composition"]')).toHaveCount(0);
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.stageSpatialTarget"]')
      ).toBeVisible();
      await expect(drawer.locator('[data-ui="gallery.videoReview.zoomPreview"]')).toHaveAttribute(
        'data-status',
        'ready'
      );
      await page.screenshot({ path: info.outputPath('keyed-3d-manual.png'), fullPage: false });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  const locale = viewport.name === '1280x560' ? 'ru' : 'en';
  const theme = viewport.name === '1280x560' ? 'dark' : 'light';
  test(
    'keeps keyed Zoom and Cursor Motion trim grips unclipped with independent hit testing ' +
      `(${viewport.name}, ${theme})`,
    async ({ page }, info) => {
      await page.setViewportSize(viewport.size);
      const host = await startHostServer();
      try {
        const { dialog, plane, button } = await openGalleryRecording(
          page,
          host.origin,
          locale,
          theme
        );
        const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        const hitTarget = (locator: Locator, x: number, y: number) =>
          locator.evaluate(
            (node, point) => {
              const target = document.elementFromPoint(point.x, point.y);
              return node.contains(target)
                ? 'match'
                : { point, element: target?.outerHTML.slice(0, 160) };
            },
            { x, y }
          );
        const expectGripUnclipped = async (
          pill: Locator,
          edgeAttr: 'data-zoom-edge' | 'data-motion-edge'
        ) => {
          for (const edge of ['start', 'end'] as const) {
            const grip = pill.locator(`[${edgeAttr}="${edge}"]`);
            await expect(grip).toBeVisible();
            const metrics = await grip.evaluate((node) => {
              const parent = node.parentElement!;
              const pillRect = parent.getBoundingClientRect();
              const pillStyle = getComputedStyle(parent);
              const borderTop = parseFloat(pillStyle.borderTopWidth) || 0;
              const borderBottom = parseFloat(pillStyle.borderBottomWidth) || 0;
              const pillInnerTop = pillRect.top + borderTop;
              const pillInnerBottom = pillRect.bottom - borderBottom;
              const pillInnerHeight = pillInnerBottom - pillInnerTop;
              const gripRect = node.getBoundingClientRect();
              const afterStyle = getComputedStyle(node, '::after');
              return {
                topDelta: Math.abs(gripRect.top - pillInnerTop),
                bottomDelta: Math.abs(gripRect.bottom - pillInnerBottom),
                heightDelta: Math.abs(gripRect.height - pillInnerHeight),
                centerDelta: Math.abs(
                  gripRect.top + gripRect.height / 2 - (pillInnerTop + pillInnerHeight / 2)
                ),
                afterHeight: parseFloat(afterStyle.height) || 0,
              };
            });
            expect(metrics.topDelta, `${edgeAttr}=${edge} top alignment`).toBeLessThanOrEqual(1);
            expect(metrics.bottomDelta, `${edgeAttr}=${edge} bottom alignment`).toBeLessThanOrEqual(
              1
            );
            expect(
              metrics.heightDelta,
              `${edgeAttr}=${edge} full inner height`
            ).toBeLessThanOrEqual(1);
            expect(metrics.centerDelta, `${edgeAttr}=${edge} vertical center`).toBeLessThanOrEqual(
              1
            );
            expect(metrics.afterHeight, `${edgeAttr}=${edge} bar height`).toBeGreaterThanOrEqual(
              14
            );
          }
        };

        // 1. Keyed Zoom: unclipped trim grips + independent near-edge, boundary, interior, and trim hit testing & drag.
        const regionId = await addFocusFamily(page, dialog, plane, locale, 'zoom', 0.5, 2.5);
        const zoomBefore = (await persistedRegionById(page, regionId))!;
        const rulerBox = (await ruler.boundingBox())!;
        const nearEdgeOffset = Math.max(0.02, (6 / rulerBox.width) * duration);
        const { pill: zoomPill, region: keyedZoom } = await addTwoFocusKeys(
          page,
          dialog,
          plane,
          locale,
          regionId,
          zoomBefore.start + nearEdgeOffset,
          1.6
        );
        await zoomPill.scrollIntoViewIfNeeded();
        await expectGripUnclipped(zoomPill, 'data-zoom-edge');

        const zoomStartGrip = zoomPill.locator('[data-zoom-edge="start"]');
        const zoomEndGrip = zoomPill.locator('[data-zoom-edge="end"]');
        const zoomStartBoundary = zoomPill.locator('[data-focus-boundary-mark="start"]');
        const zoomEndBoundary = zoomPill.locator('[data-focus-boundary-mark="end"]');
        const zoomNearKey = zoomPill.locator(`[data-focus-key="${keyedZoom.keys![1]!.id}"]`);
        const zoomMidKey = zoomPill.locator(`[data-focus-key="${keyedZoom.keys![2]!.id}"]`);
        const zoomStartGripBox = (await zoomStartGrip.boundingBox())!;
        const zoomNearKeyBox = (await zoomNearKey.boundingBox())!;
        const zoomNearX = zoomNearKeyBox.x + zoomNearKeyBox.width / 2;
        const zoomNearY = zoomNearKeyBox.y + zoomNearKeyBox.height / 2;
        expect(zoomNearX).toBeLessThan(zoomStartGripBox.x + zoomStartGripBox.width);
        for (const target of [
          zoomStartBoundary,
          zoomEndBoundary,
          zoomNearKey,
          zoomMidKey,
          zoomStartGrip,
          zoomEndGrip,
        ]) {
          const box = (await target.boundingBox())!;
          expect(await hitTarget(target, box.x + box.width / 2, box.y + box.height / 2)).toEqual(
            'match'
          );
        }

        await page.mouse.move(zoomNearX, zoomNearY);
        await page.mouse.down();
        await page.mouse.move(zoomNearX + 32, zoomNearY, { steps: 6 });
        await page.mouse.up();
        await expect
          .poll(async () => (await persistedRegionById(page, regionId))?.keys?.[1]?.at ?? 0)
          .toBeGreaterThan(keyedZoom.keys![1]!.at + 0.03);
        const zoomAfterKeyDrag = (await persistedRegionById(page, regionId))!;
        expect(zoomAfterKeyDrag.start).toBeCloseTo(zoomBefore.start, 4);
        expect(zoomAfterKeyDrag.end).toBeCloseTo(zoomBefore.end, 4);

        const trimStep =
          (await timelinePosition(plane, zoomBefore.start + 0.2)).x -
          (await timelinePosition(plane, zoomBefore.start)).x;
        for (const edge of ['start', 'end'] as const) {
          await dragTrimGrip(
            page,
            zoomPill.locator(`[data-zoom-edge="${edge}"]`),
            (edge === 'start' ? 1 : -1) * trimStep
          );
          await expect
            .poll(async () => {
              const current = (await persistedRegionById(page, regionId))!;
              return edge === 'start'
                ? current.start - zoomAfterKeyDrag.start
                : zoomAfterKeyDrag.end - current.end;
            })
            .toBeGreaterThan(0.08);
        }
        expect((await persistedRegionById(page, regionId))?.keys).toEqual(zoomAfterKeyDrag.keys);

        // 2. Keyed CursorMotion: unclipped trim grips + independent near-edge,
        // boundary, interior, and trim hit testing & drag.
        await seek(page, plane, 0.5);
        await dialog
          .locator('[data-review-header-track="cursorMotion"] [data-review-track-select]')
          .click();
        await button('gallery.videoReview.cursorMotionAdd').click();
        const motionPill = dialog.locator('[data-review-removal-key^="cursor-motion:"]').first();
        await expect(motionPill).toBeVisible();
        const readMotion = async () => (await persistedReviewContent(page))?.cursorMotions?.[0];
        await expect.poll(async () => (await readMotion())?.points.length ?? 0).toBe(2);
        const motionInitial = (await readMotion())!;
        const addPoint = dialog.locator('[data-ui="gallery.videoReview.cursorMotionAddPoint"]');
        await seek(page, plane, motionInitial.start + nearEdgeOffset);
        await addPoint.click();
        await expect.poll(async () => (await readMotion())?.points.length ?? 0).toBe(3);
        await seek(page, plane, motionInitial.start + 1.4);
        await addPoint.click();
        await expect.poll(async () => (await readMotion())?.points.length ?? 0).toBe(4);
        const keyedMotion = (await readMotion())!;
        await motionPill.scrollIntoViewIfNeeded();
        await expectGripUnclipped(motionPill, 'data-motion-edge');

        const motionStartGrip = motionPill.locator('[data-motion-edge="start"]');
        const motionEndGrip = motionPill.locator('[data-motion-edge="end"]');
        const motionStartBoundary = motionPill.locator('[data-focus-boundary-mark="start"]');
        const motionEndBoundary = motionPill.locator('[data-focus-boundary-mark="end"]');
        const motionNearPoint = motionPill.locator(
          `[data-motion-point="${keyedMotion.points[1]!.id}"]`
        );
        const motionMidPoint = motionPill.locator(
          `[data-motion-point="${keyedMotion.points[2]!.id}"]`
        );
        const motionStartGripBox = (await motionStartGrip.boundingBox())!;
        const motionNearBox = (await motionNearPoint.boundingBox())!;
        const motionNearX = motionNearBox.x + motionNearBox.width / 2;
        const motionNearY = motionNearBox.y + motionNearBox.height / 2;
        expect(motionNearX).toBeLessThan(motionStartGripBox.x + motionStartGripBox.width);
        for (const target of [
          motionStartBoundary,
          motionEndBoundary,
          motionNearPoint,
          motionMidPoint,
          motionStartGrip,
          motionEndGrip,
        ]) {
          const box = (await target.boundingBox())!;
          expect(await hitTarget(target, box.x + box.width / 2, box.y + box.height / 2)).toEqual(
            'match'
          );
        }

        await page.mouse.move(motionNearX, motionNearY);
        await page.mouse.down();
        await page.mouse.move(motionNearX + 32, motionNearY, { steps: 6 });
        await page.mouse.up();
        await expect
          .poll(async () => (await readMotion())?.points[1]?.at ?? 0)
          .toBeGreaterThan(keyedMotion.points[1]!.at + 0.02);
        const motionAfterPointDrag = (await readMotion())!;
        expect(motionAfterPointDrag.start).toBeCloseTo(motionInitial.start, 4);
        expect(motionAfterPointDrag.end).toBeCloseTo(motionInitial.end, 4);

        for (const edge of ['start', 'end'] as const) {
          await dragTrimGrip(
            page,
            motionPill.locator(`[data-motion-edge="${edge}"]`),
            (edge === 'start' ? 1 : -1) * trimStep
          );
          await expect
            .poll(async () => {
              const current = (await readMotion())!;
              return edge === 'start'
                ? current.start - motionAfterPointDrag.start
                : motionAfterPointDrag.end - current.end;
            })
            .toBeGreaterThan(0.08);
        }
        expect((await readMotion())?.points).toEqual(motionAfterPointDrag.points);

        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          );
        });
        await page.screenshot({
          path: info.outputPath('keyed-trim-grips-geometry.png'),
          fullPage: false,
        });
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}

for (const family of ['3d', 'zoom', 'spotlight', 'lens', 'border'] as const) {
  test(`opens Gallery keyed ${family} as editable Native clip motion through the saved copy`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    const host = await startHostServer();
    try {
      const { dialog, plane } = await openGalleryRecording(page, host.origin, 'en', 'light');
      const id = await addFocusFamily(page, dialog, plane, 'en', family, 0.5, 2.5);
      const { region } = await addTwoFocusKeys(
        page,
        dialog,
        plane,
        'en',
        id,
        family === 'border' ? 1.5 : 0.9,
        1.8
      );
      const mediaId = new URL(page.url()).searchParams.get('mediaId')!;
      await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
      await dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]').click();
      await expect
        .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
        .toBe(1);
      const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
      const source = await readNativeReviewWorkspace(page, mediaId);
      expect(source).toBeDefined();
      await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
      const timeline = page.locator('[data-ui="video-editor.timeline.surface"]');
      await expect(timeline).toBeVisible();
      // The test source contains saturated colour bars. Wait for the accepted frame after reload.
      const picture = () =>
        expect
          .poll(() =>
            page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement) => {
              const sample = document.createElement('canvas');
              sample.width = 16;
              sample.height = 9;
              const ctx = sample.getContext('2d')!;
              ctx.drawImage(node, 0, 0, 16, 9);
              const pixels = ctx.getImageData(0, 0, 16, 9).data;
              let bars = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                if (Math.abs(pixels[i]! - pixels[i + 1]!) > 90) bars++;
              }
              return bars;
            })
          )
          .toBeGreaterThan(10);
      const project = (await readNativeVideoProject(page))!;
      const part = project.motionRegions!.find((item) => item.keys?.[0]?.family === family)!;
      expect(part.keys).toEqual(region.keys);
      expect(project.clips.find((clip) => clip.id === part.sourceBinding?.clipId)?.type).toBe(
        'VIDEO'
      );
      await page.reload();
      await expect(timeline).toBeVisible();
      expect((await readNativeVideoProject(page))?.motionRegions).toEqual(project.motionRegions);
      await page.locator(`[data-timeline-effect-segment="${part.id}"]`).click();
      const keys = page.locator('[data-ui="video-editor.motion.keys"]');
      await keys
        .getByRole('button', { name: translate('gallery.videoReview.focusKeyNext', 'en') })
        .click();
      const framing = page.locator(
        '[data-ui="video-editor.framing-preview"] button[data-video-editor-local-navigation="true"]'
      );
      if (family === 'zoom' || family === '3d') await expect(framing).toBeEnabled();
      if (family !== '3d') {
        const { label, value, expected } = (
          {
            zoom: {
              label: 'videoEditor.sidebar.motionScaleLabel',
              value: '235',
              expected: { transform: { scale: 2.35 } },
            },
            lens: {
              label: 'gallery.videoReview.focusLensMagnification',
              value: '3',
              expected: { spotlight: { magnification: 3 } },
            },
            border: {
              label: 'gallery.videoReview.borderWidth',
              value: '12',
              expected: { border: { width: 12 } },
            },
            spotlight: {
              label: 'gallery.videoReview.focusStrength',
              value: '39',
              expected: { spotlight: { strength: 0.39 } },
            },
          } as const
        )[family];
        const field = await openNumericControl(
          family === 'lens' ? page.locator('[data-ui="video-editor.motion.spotlight"]') : page,
          translate(label, 'en')
        );
        await field.fill(value);
        await field.press('Enter');
        const readKeys = async () =>
          (await readNativeVideoProject(page))?.motionRegions?.find((item) => item.id === part.id)
            ?.keys;
        await expect
          .poll(async () => (await readKeys())?.[1])
          .toMatchObject({ family, ...expected });
        const nextKeys = (await readKeys())!;
        expect(nextKeys[0]).toEqual(region.keys![0]);
        expect(nextKeys.slice(2)).toEqual(region.keys!.slice(2));
        await field.scrollIntoViewIfNeeded();
        await picture();
        if (family === 'border') {
          // Count orange stroke rows on the video surface, excluding the SVG selection.
          await expect
            .poll(() =>
              page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement) => {
                const canvas = document.createElement('canvas');
                canvas.width = 320;
                canvas.height = 180;
                const ctx = canvas.getContext('2d')!;
                ctx.drawImage(node, 0, 0, 320, 180);
                const pixels = ctx.getImageData(140, 32, 40, 26).data;
                let orange = 0;
                for (let i = 0; i < pixels.length; i += 4)
                  if (
                    pixels[i]! > 220 &&
                    Math.abs(pixels[i + 1]! - 136) < 26 &&
                    pixels[i + 2]! < 40
                  )
                    orange++;
                return orange;
              })
            )
            .toBeGreaterThan(40);
        }
        await page.screenshot({
          path: info.outputPath(`native-${family}-key.png`),
          fullPage: false,
        });
        await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
        await expect.poll(readKeys).toEqual(region.keys);
        await page.locator('[data-ui="video-editor.timeline.toolbar.redo"]').click();
        await expect.poll(readKeys).toEqual(nextKeys);
        if (family !== 'zoom') {
          const area = page.locator('[data-preview-stage-focus-area]');
          await expect(area).toBeVisible();
          const rect = (await area.boundingBox())!;
          const x = rect.x + rect.width / 2,
            y = rect.y + rect.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 42, y + 10, { steps: 4 });
          await page.mouse.up();
          const left = (items: typeof nextKeys) => {
            const key = items[1]!;
            if (key.family === 'border') return key.border.area.x;
            if (key.family === 'spotlight' || key.family === 'lens') return key.spotlight.area.x;
            throw new Error('Missing focus area');
          };
          await expect
            .poll(async () => left((await readKeys())!))
            .toBeGreaterThan(left(nextKeys) + 0.03);
          await expect.poll(async () => (await area.boundingBox())?.x).toBeGreaterThan(rect.x + 30);
          const moved = (await readKeys())!;
          expect(moved[0]).toEqual(nextKeys[0]);
          expect(moved.slice(2)).toEqual(nextKeys.slice(2));
          await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
          await expect.poll(readKeys).toEqual(nextKeys);
        }
        await page.reload();
        await expect(timeline).toBeVisible();
        expect(await readKeys()).toEqual(nextKeys);
        expect(await readNativeReviewWorkspace(page, mediaId)).toEqual(source);
        return;
      }
      await page.screenshot({ path: info.outputPath('picked-gallery-3d.png'), fullPage: false });
      await keys
        .getByRole('button', { name: translate('gallery.videoReview.focusDeleteKey', 'en') })
        .click();
      await expect
        .poll(async () =>
          (await readNativeVideoProject(page))?.motionRegions
            ?.find((item) => item.id === part.id)
            ?.keys?.map((key) => key.id)
        )
        .toEqual(region.keys!.filter((_, i) => i !== 1).map((key) => key.id));
      await page.screenshot({ path: info.outputPath('opened-gallery-3d.png'), fullPage: false });
      const owner = project.clips.find((clip) => clip.id === part.sourceBinding?.clipId)!;
      if (owner.type !== 'VIDEO') throw Error('Missing recording placement');
      await page.locator(`[data-material-id="${owner.assetId}"] button[draggable="true"]`).click();
      await page
        .getByRole('button', {
          name: translate('videoEditor.app.sourceOverlay', 'en'),
          exact: true,
        })
        .click();
      const overlay = async () =>
        (await readNativeVideoProject(page))?.clips.find(
          (clip) => clip.type === 'VIDEO' && clip.trackId !== owner.trackId
        );
      await expect.poll(overlay).toBeDefined();
      const second = (await overlay())!;
      expect(second.startTime).toBeCloseTo(0.9, 1);
      const zooms = async () =>
        (await readNativeVideoProject(page))?.motionRegions?.filter((item) => !item.effect);
      for (const clip of [second, owner]) {
        await page
          .locator(`[data-project-timeline-clip="${clip.id}"]`)
          .click({ position: { x: 18, y: 12 } });
        await page.locator('[data-ui="video-editor.timeline.toolbar.add-effect"]').press('Enter');
        await page.locator('[data-ui="video-editor.effects-library.add-zoom"]').press('Enter');
        await page.locator('[data-ui="video-editor.materials.close"]').click();
        await expect
          .poll(async () => (await zooms())?.some((item) => item.sourceBinding?.clipId === clip.id))
          .toBe(true);
      }
      await picture();
      const beforeReload = (await readNativeVideoProject(page))!;

      const pair = (await zooms())!;
      expect(pair).toHaveLength(2);
      expect(pair[0]!.startTime).toBeCloseTo(pair[1]!.startTime, 6);
      await page.reload();
      await expect(timeline).toBeVisible();
      expect((await readNativeVideoProject(page))?.motionRegions).toEqual(
        beforeReload.motionRegions
      );
      expect(beforeReload.sceneEdges?.intro).toMatchObject({ enabled: true, duration: 0.4 });
      // Time zero is deliberately black. Seek into both zooms, beyond the Gallery fade-in.
      const ruler = page.locator('[data-ui="video-editor.timeline.ruler"]');
      const trackBounds = (await page
        .locator(`[data-project-timeline-clip="${second.id}"]`)
        .boundingBox())!;
      const rulerBounds = (await ruler.boundingBox())!;
      await page.mouse.click(
        trackBounds.x + (trackBounds.width * 0.5) / second.duration,
        rulerBounds.y + 10
      );
      const handle = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
      await expect
        .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
        .toBeCloseTo(second.startTime + 0.5, 1);
      await picture();
      await page.screenshot({ path: info.outputPath('overlap-native.png'), fullPage: false });
      expect(await readNativeReviewWorkspace(page, mediaId)).toEqual(source);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('reactivates a suppressed Gallery zoom copy after moving it on the Native timeline', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const host = await startHostServer();
  try {
    const { dialog, plane } = await openGalleryRecording(page, host.origin, 'en', 'light');
    const id = await addFocusFamily(page, dialog, plane, 'en', 'zoom', 0.5, 2.5);
    const pill = dialog.locator(`[data-review-removal-key="focus:${id}"]`).first();
    if ((await pill.getAttribute('aria-pressed')) !== 'true') await pill.click();
    const duplicate = dialog.getByRole('button', {
      name: translate('gallery.videoReview.focusDuplicate', 'en'),
      exact: true,
    });
    await duplicate.click();
    const readCopy = async () =>
      (await persistedReviewContent(page))?.zoom.regions.find(
        (item) => item.overlapPolicy === 'suppress'
      );
    await expect.poll(readCopy).toBeDefined();
    const copy = (await readCopy())!;
    const mediaId = new URL(page.url()).searchParams.get('mediaId')!;
    await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
    await dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]').click();
    await expect
      .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
      .toBe(1);
    const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
    const source = await readNativeReviewWorkspace(page, mediaId);
    await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
    const timeline = page.locator('[data-ui="video-editor.timeline.surface"]');
    await expect(timeline).toBeVisible();
    const read = async () =>
      (await readNativeVideoProject(page))?.motionRegions?.find((part) =>
        part.id.includes(copy.id)
      );
    const before = (await read())!;
    expect(before.overlapPolicy).toBe('suppress');
    const segment = page.locator(
      `[data-timeline-effect-segment="${before.id}"] button[data-timeline-item-muted]`
    );
    await expect(segment).toHaveAttribute('data-timeline-item-muted', 'true');
    await expect(segment).toHaveAttribute(
      'title',
      translate('gallery.videoReview.focusOverlapConflict', 'en')
    );
    await segment.scrollIntoViewIfNeeded();
    const box = (await segment.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + box.width * 1.6, y, { steps: 10 });
    await page.mouse.up();
    await expect
      .poll(async () => (await read())?.startTime)
      .toBeGreaterThan(before.startTime + before.duration);
    await expect(segment).toHaveAttribute('data-timeline-item-muted', 'false');
    const moved = await read();
    await page.screenshot({ path: info.outputPath('zoom-reactivated.png'), fullPage: false });
    await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
    await expect.poll(read).toEqual({
      ...before,
      focusArea: null,
      motionBlurAmount: 0,
      overlayZoomMode: 'LOCK_OVERLAYS',
    });
    await expect(segment).toHaveAttribute('data-timeline-item-muted', 'true');
    await page.locator('[data-ui="video-editor.timeline.toolbar.redo"]').click();
    await expect.poll(read).toEqual(moved);
    await page.reload();
    await timeline.waitFor();
    expect(await read()).toEqual(moved);
    await expect(segment).toHaveAttribute('data-timeline-item-muted', 'false');
    expect(await readNativeReviewWorkspace(page, mediaId)).toEqual(source);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
