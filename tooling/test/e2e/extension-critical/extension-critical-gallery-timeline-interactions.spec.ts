import { createQuickEditSpotlight } from '../../../../apps/extension/src/features/video/project/scene/focus-appearance';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { replaceNativeReviewWorkspace } from '../support/native-review-workspace';
import { inspectVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import {
  addReviewTextFragment,
  type ReviewTextDocument,
} from '../../../../apps/extension/src/features/video/review/text-document';
import { createQuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/zoom';

import { readReviewAnnotationEffectDocument } from '../../../../apps/extension/src/features/video/review/annotation-effects/validation';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  readFixtureReviewWorkspace,
  seedReviewVideo,
  seedReviewWebcamBundle,
} from '../support/quick-editor-media-fixture';
import { persistedReviewContent, syntheticSpeechWav } from '../support/voiceover-speech-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function gesture(page: Page, lane: Locator, start: number, end?: number) {
  await lane.scrollIntoViewIfNeeded();
  const box = await lane.boundingBox();
  if (!box) throw new Error('Timeline lane is absent');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * start, y);
  await page.mouse.down();
  if (end !== undefined) await page.mouse.move(box.x + box.width * end, y, { steps: 6 });
  await page.mouse.up();
}

async function inspectResizeGuide(page: Page, dialog: Locator) {
  const block = dialog.locator('[data-ui="gallery.videoReview.editBlock"]').first();
  await block.hover();
  const edge = block.locator('[data-edge="end"]');
  await edge.hover();
  const box = await edge.boundingBox();
  if (!box) throw new Error('Source resize handle is absent');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2, { steps: 3 });
  const guide = dialog.locator('[data-ui="gallery.videoReview.hoverTime"][data-resizing]');
  await expect(guide).toBeVisible();
  const bounds = await block.boundingBox();
  const marker = await guide.boundingBox();
  if (!bounds || !marker) throw new Error('Resize geometry is absent');
  expect(Math.abs(marker.x - bounds.x - bounds.width)).toBeLessThanOrEqual(1);
  const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  await viewport.evaluate((node) => {
    node.scrollTop = 60;
  });
  const viewportBox = await viewport.boundingBox();
  const labelBox = await guide.locator(':scope > span').boundingBox();
  if (!viewportBox || !labelBox) throw new Error('Resize label is absent');
  expect(labelBox.y).toBeGreaterThanOrEqual(viewportBox.y - 1);
  expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(viewportBox.y + viewportBox.height + 1);
  const colors = await guide.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.backgroundColor =
      'color-mix(in srgb, var(--sniptale-color-text-primary) 60%, transparent)';
    node.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const playhead = document.querySelector('[data-ui="gallery.videoReview.playhead"]')!;
    return {
      actual: getComputedStyle(node).backgroundColor,
      expected,
      playhead: getComputedStyle(playhead).backgroundColor,
    };
  });
  expect(colors.actual).toBe(colors.expected);
  expect(colors.actual).not.toBe(colors.playhead);
  return guide;
}

async function withTimelineZoom(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  change: (zoom: Locator) => Promise<void>
) {
  const selector = { name: translate('videoEditor.timeline.zoom', locale), exact: true };
  const inline = dialog.getByRole('slider', selector);
  if (await inline.isVisible()) {
    await change(inline);
    return;
  }
  await dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]').click();
  const popover = page.locator('[data-ui="gallery.videoReview.viewportPopover"]');
  const zoom = popover.getByRole('slider', selector);
  await change(zoom);
  await zoom.press('Escape');
  await expect(popover).toHaveCount(0);
}

async function inspectTimelinePanes(dialog: Locator, scroll = false) {
  const panes = dialog.locator('[data-ui="gallery.videoReview.timelinePanes"]');
  const aligned = async () => {
    await expect
      .poll(() =>
        panes.evaluate((node) => {
          const headers = [...node.querySelectorAll<HTMLElement>('[data-review-header-track]')];
          const viewport = node.querySelector<HTMLElement>(
            '[data-ui="gallery.videoReview.timelineViewport"]'
          );
          return Math.max(
            0,
            ...headers.map((header) => {
              const body = node.querySelector<HTMLElement>(
                `[data-review-track="${header.dataset.reviewHeaderTrack}"]`
              );
              if (!body) return Infinity;
              const a = header.getBoundingClientRect();
              // Source markers can occupy space above the visible strip.
              const strip = body.querySelector('[data-ui="gallery.videoReview.sourceLane"]');
              const b = (strip ?? body).getBoundingClientRect();
              return Math.max(
                Math.abs(a.top - b.top),
                Math.abs(a.bottom - b.bottom),
                // Horizontal scrolling moves the rows inside the fixed time viewport.
                Math.abs(a.right - (b.left + (viewport?.scrollLeft ?? 0)))
              );
            })
          );
        })
      )
      .toBeLessThanOrEqual(1);
  };
  await aligned();
  if (!scroll) return;
  const left = dialog.locator('[data-ui="gallery.videoReview.trackListViewport"]');
  const right = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  await expect
    .poll(() => left.evaluate((node) => node.scrollHeight - node.clientHeight))
    .toBeGreaterThan(0);
  for (const [surface, amount] of [
    [left, 1],
    [right, 0.5],
    [left, 0],
  ] as const) {
    await surface.evaluate((node, fraction) => {
      node.scrollTop = (node.scrollHeight - node.clientHeight) * fraction;
    }, amount);
    await expect
      .poll(async () =>
        Math.abs(
          (await left.evaluate((node) => node.scrollTop)) -
            (await right.evaluate((node) => node.scrollTop))
        )
      )
      .toBeLessThanOrEqual(1);
    await aligned();
  }
  const clipping = await panes.evaluate((node) => {
    const left = node.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.trackListViewport"]'
    )!;
    const right = node.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timelineViewport"]'
    )!;
    const header = left.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackHeader"]')!;
    return {
      separated: header.getBoundingClientRect().right <= right.getBoundingClientRect().left + 1,
      labelOverflow: getComputedStyle(left).overflowX,
      labelBar: left.offsetWidth - left.clientWidth,
      timeBar: right.offsetWidth - right.clientWidth,
      rangeDifference: Math.abs(
        left.scrollHeight - left.clientHeight - (right.scrollHeight - right.clientHeight)
      ),
    };
  });
  expect(clipping).toMatchObject({ separated: true, labelOverflow: 'hidden' });
  expect(clipping.rangeDifference).toBeLessThanOrEqual(1);
  expect(clipping.labelBar).toBe(0);
  expect(clipping.timeBar).toBeGreaterThan(0);
}

async function inspectTrackControls(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  screenshotPath: string
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const settings = dialog.getByRole('button', {
    name: label('gallery.videoReview.trackSettings'),
    exact: true,
  });
  await settings.click();
  for (const track of [
    'source',
    'keyboard',
    'mouse',
    'cursorMotion',
    'zoom',
    'text',
    'annotationEffects',
    'originalAudio',
    'voiceover',
    'music',
  ]) {
    await expect(dialog.locator(`[data-review-track="${track}"]`)).toHaveCount(1);
  }
  await expect(dialog.locator('[data-review-header-track="webcam"]')).toHaveCount(0);
  await inspectTimelinePanes(dialog);
  const textToggle = dialog.locator('[data-review-header-track="text"] [role="switch"]');
  await textToggle.uncheck();
  await settings.click();
  await expect(dialog.locator('[data-review-track="text"]')).toHaveCount(0);
  await settings.click();
  await dialog.locator('[data-review-header-track="text"] [role="switch"]').check();
  await expect(dialog.locator('[data-review-header-track="text"] [role="switch"]')).toBeChecked();
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  await dialog.locator('[data-review-track="music"]').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: screenshotPath.replace('.png', '-audio.png'),
    fullPage: false,
    animations: 'disabled',
  });
  await settings.click();
  await expect(dialog.locator('[data-review-track="text"]')).toHaveCount(1);
}

async function inspectPinnedTracks(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  screenshotPath: string
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const command = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const rows = dialog.locator('[data-review-header-track]');
  const first = async () =>
    (
      await rows.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-review-header-track'))
      )
    ).slice(0, 2);
  const source = dialog.locator('[data-review-header-track="source"]');
  const text = dialog.locator('[data-review-header-track="text"]');
  const sourcePin = source.getByRole('button', {
    name: `${label('gallery.videoReview.trackPinned')}: ${label('gallery.videoReview.sourceVideo')}`,
    exact: true,
  });
  const textPin = text.locator('.review-track-pin');
  const tooltip = dialog.getByRole('tooltip');
  await expect(sourcePin).toHaveAttribute('aria-pressed', 'true');
  await expect(sourcePin).toHaveAttribute(
    'data-review-hint',
    label('gallery.videoReview.unpinTrack')
  );
  await expect(textPin).toHaveAttribute('data-review-hint', label('gallery.videoReview.pinTrack'));
  await source.getByRole('switch').hover();
  await expect(tooltip).toHaveText(label('gallery.videoReview.sourceTrackAlwaysEnabled'));
  await expect(text.getByRole('switch')).toHaveAttribute(
    'data-review-hint',
    label('gallery.videoReview.disableTrack')
  );
  await expect(rows.first()).toHaveAttribute('data-review-header-track', 'source');
  await textPin.press('Enter');
  await expect(textPin).toHaveAttribute('aria-pressed', 'true');
  await expect(textPin).toHaveAttribute(
    'data-review-hint',
    label('gallery.videoReview.unpinTrack')
  );
  await expect(textPin).toBeFocused();
  await expect.poll(first).toEqual(['source', 'text']);
  const labels = dialog.locator('[data-ui="gallery.videoReview.trackListViewport"]');
  const time = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  await labels.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect.poll(() => time.evaluate((node) => node.scrollTop)).toBe(0);
  await page.mouse.move(0, 0);
  await textPin.hover();
  await expect(tooltip).toHaveText(label('gallery.videoReview.unpinTrack'));
  const captions = text.getByRole('button', { name: label('gallery.videoReview.captionsEnabled') });
  const captionsOn = (await captions.getAttribute('aria-pressed')) === 'true';
  await captions.hover();
  await expect(tooltip).toHaveText(
    label(
      captionsOn ? 'gallery.videoReview.hideVideoCaptions' : 'gallery.videoReview.showVideoCaptions'
    )
  );
  const textReorder = text.locator('.review-track-reorder');
  await textReorder.press('Home');
  await expect.poll(first).toEqual(['text', 'source']);
  await expect(textReorder).toBeFocused();
  await textReorder.dragTo(source.locator('.review-track-reorder'));
  await expect.poll(first).toEqual(['source', 'text']);
  await dialog.locator('[data-review-header-track="keyboard"] .review-track-reorder').press('Home');
  await expect.poll(first).toEqual(['source', 'text']);
  await inspectTimelinePanes(dialog);
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  const settings = command('gallery.videoReview.trackSettings');
  await settings.click();
  await inspectPinnedScroll(page, dialog, screenshotPath.replace('.png', '-scrolled.png'));
  await inspectOverflowingPins(dialog);

  await settings.click();
  const collapse = command('gallery.videoReview.collapseTracks');
  await expect(collapse.locator('.lucide-chevrons-down')).toBeVisible();
  await collapse.click();
  const expand = command('gallery.videoReview.expandTracks');
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(expand.locator('.lucide-chevrons-up')).toBeVisible();
  await expect(command('gallery.videoReview.trackSettings')).toBeDisabled();
  await expect(rows).toHaveCount(2);
  await expect.poll(first).toEqual(['source', 'text']);
  await expect(dialog.locator('[data-review-track="keyboard"]')).toHaveCount(0);
  await inspectTimelinePanes(dialog);
  await page.screenshot({
    path: screenshotPath.replace('.png', '-collapsed.png'),
    fullPage: false,
    animations: 'disabled',
  });
  await expand.click();
  await expect(command('gallery.videoReview.trackSettings')).toBeEnabled();
  await expect(rows).not.toHaveCount(2);
  await command('gallery.videoReview.trackSettings').click();
  await textPin.click();
  await expect(textPin).toHaveAttribute('aria-pressed', 'false');
  await expect(rows.first()).toHaveAttribute('data-review-header-track', 'source');
}

async function inspectTimelineSelectionColor(
  page: Page,
  dialog: Locator,
  speed: Locator,
  color: string,
  screenshotPath: string
) {
  const source = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
  const edits = source.locator('[data-ui="gallery.videoReview.editBlock"]');
  for (const [index, start] of [0.15, 0.55].entries()) {
    if ((await speed.getAttribute('aria-pressed')) !== 'true') await speed.click();
    await gesture(page, source, start, start + 0.18);
    await expect(edits).toHaveCount(index + 1);
  }
  await edits.first().locator('button[aria-pressed]').press('Enter');
  await expect(edits.first()).toHaveCSS('border-top-color', color);
  await expect(edits.first()).toHaveCSS('border-top-width', '1px');
  await edits
    .last()
    .locator('button[aria-pressed]')
    .click({ modifiers: ['Control'] });
  await expect(source.locator('[data-review-multi-selected="true"]')).toHaveCount(2);
  for (const edit of await edits.all()) {
    await expect(edit).toHaveCSS('border-top-color', color);
    await expect(edit).toHaveCSS('border-top-width', '1px');
  }
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
}

async function inspectCompactTrackWidth(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  outputPath: (name: string) => string
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const toolbar = dialog.locator('[data-ui="gallery.videoReview.trackControls"]');
  const width = toolbar.locator('[data-ui="gallery.videoReview.trackListWidth"]');
  const source = dialog.locator('[data-review-header-track="source"]');
  const sourceWidth = () => source.evaluate((node) => node.getBoundingClientRect().width);
  const offsets = () =>
    source.evaluate((header) => {
      const panes = header.closest('[data-ui="gallery.videoReview.timelinePanes"]')!;
      const lane = panes.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!;
      const label = header.getBoundingClientRect();
      const body = lane.getBoundingClientRect();
      return Math.max(Math.abs(label.right - body.left), Math.abs(label.top - body.top));
    });
  const normal = await sourceWidth();
  await expect.poll(offsets).toBeLessThanOrEqual(1);
  const select = source.getByRole('button', { name: label('gallery.videoReview.sourceVideo') });
  const status = dialog
    .locator('[data-review-header-track="keyboard"]')
    .getByRole('button', { name: label('gallery.videoReview.historyEffectsEnabled') });
  const pinnedOnly = toolbar.getByRole('button', {
    name: label('gallery.videoReview.collapseTracks'),
  });
  expect((await width.boundingBox())!.x).toBeLessThan((await pinnedOnly.boundingBox())!.x);
  await expect(width).toHaveAccessibleName(label('gallery.videoReview.compactTrackListWidth'));
  await expect(width.locator('.lucide-chevrons-left')).toBeVisible();
  await width.click();
  await expect(width).toHaveAccessibleName(label('gallery.videoReview.normalTrackListWidth'));
  await expect(width.locator('.lucide-chevrons-right')).toBeVisible();
  const more = toolbar.getByRole('button', { name: label('gallery.videoReview.moreActions') });
  await expect(toolbar.getByRole('button')).toHaveCount(2);
  await expect.poll(sourceWidth).toBeLessThan(normal);
  await expect(select.locator('svg')).toBeVisible();
  await expect(select.locator('.review-track-label-slot')).toHaveCSS('clip-path', 'inset(50%)');
  await expect(status).toHaveCount(1);
  await expect(status).toBeVisible();
  await expect.poll(offsets).toBeLessThanOrEqual(1);
  await page.screenshot({ path: outputPath('compact-track-width.png'), fullPage: false });

  const menu = dialog.getByRole('menu', { name: label('gallery.videoReview.moreActions') });
  const item = (key: Parameters<typeof translate>[0]) =>
    menu.getByRole('menuitem', { name: label(key), exact: true });
  await more.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await expect(item('gallery.videoReview.collapseTracks')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await page.screenshot({ path: outputPath('compact-track-menu.png'), fullPage: false });
  await item('gallery.videoReview.collapseTracks').click();
  const text = dialog.locator('[data-review-header-track="text"]');
  await expect(text).toHaveCount(0);
  await more.click();
  await expect(item('gallery.videoReview.trackSettings')).toBeDisabled();
  await item('gallery.videoReview.expandTracks').click();
  await expect(text).toHaveCount(1);
  const textHeight = () => text.evaluate((node) => node.getBoundingClientRect().height);
  const normalHeight = await textHeight();
  await more.click();
  await item('gallery.videoReview.compactTrackHeight').click();
  await expect.poll(textHeight).toBeLessThan(normalHeight);
  await more.click();
  await item('gallery.videoReview.normalTrackHeight').click();
  await expect.poll(textHeight).toBe(normalHeight);
  await more.click();
  await item('gallery.videoReview.trackSettings').click();
  const settings = toolbar.getByRole('button', {
    name: label('gallery.videoReview.trackSettings'),
  });
  await expect(settings).toHaveAttribute('aria-pressed', 'true');
  await expect(settings).toBeFocused();
  await expect(source.getByRole('switch')).toBeVisible();
  await expect(width.locator('.lucide-chevrons-left')).toBeVisible();
  await expect.poll(offsets).toBeLessThanOrEqual(1);
  await settings.click();
  await width.click();
  await width.click();
  await expect(select.locator('[data-track-label]')).toBeVisible();
  await expect.poll(sourceWidth).toBeGreaterThanOrEqual(normal);

  if (page.viewportSize()!.width >= 1280) return;
  await width.click();
  const zoom = dialog.getByRole('slider', {
    name: label('videoEditor.timeline.zoom'),
    exact: true,
  });
  await zoom.press('End');
  const time = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  const sourceX = () => source.evaluate((node) => node.getBoundingClientRect().x);
  const beforeScroll = await sourceX();
  await expect
    .poll(() => time.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeGreaterThan(0);
  await time.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await expect.poll(() => time.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(sourceX).toBe(beforeScroll);
}

async function inspectPinnedScroll(page: Page, dialog: Locator, screenshotPath: string) {
  const time = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  const labels = dialog.locator('[data-ui="gallery.videoReview.trackListViewport"]');
  const resize = dialog.locator('[data-review-panel-resize="timeline"]');
  const scrollRange = () => time.evaluate((node) => node.scrollHeight - node.clientHeight);
  for (let index = 0; index < 8 && (await scrollRange()) < 40; index++)
    await resize.press('ArrowDown');
  expect(await scrollRange()).toBeGreaterThanOrEqual(40);
  await time.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect.poll(() => labels.evaluate((node) => node.scrollTop)).toBe(0);
  const position = () =>
    dialog
      .locator('[data-review-header-track],[data-review-track]')
      .evaluateAll((nodes) =>
        nodes
          .filter((node) =>
            ['source', 'text', 'keyboard'].includes(
              node.getAttribute('data-review-header-track') ??
                node.getAttribute('data-review-track') ??
                ''
            )
          )
          .map((node) => node.getBoundingClientRect().top)
      );
  const before = await position();
  expect(before).toHaveLength(6);
  for (const [surface, other, top] of [
    [labels, time, 32],
    [time, labels, 16],
  ] as const) {
    await surface.evaluate((node, value) => {
      node.scrollTop = value;
    }, top);
    await expect.poll(() => other.evaluate((node) => node.scrollTop)).toBe(top);
    const after = await position();
    for (const [index, y] of after.entries()) {
      const expected = before[index]! - (index % 3 === 2 ? top : 0);
      expect(Math.abs(y - expected)).toBeLessThanOrEqual(1);
    }
    const hitTrack = await labels.locator('[data-review-header-track="text"]').evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return document
        .elementFromPoint(rect.left + rect.width / 2, rect.bottom - 2)
        ?.closest('[data-review-header-track]')
        ?.getAttribute('data-review-header-track');
    });
    expect(hitTrack).toBe('text');
  }
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  await time.evaluate((node) => {
    node.scrollTop = 0;
  });
}

async function inspectOverflowingPins(dialog: Locator) {
  const resize = dialog.locator('[data-review-panel-resize="timeline"]');
  const labels = dialog.locator('[data-ui="gallery.videoReview.trackListViewport"]');
  const time = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  await resize.press('Home');
  await labels.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const visibleTail = () =>
    labels.evaluate((node) => {
      const stack = node
        .querySelector('[data-review-track-group="pinned"]')!
        .getBoundingClientRect();
      const tail = node
        .querySelector('[data-review-header-track="music"]')!
        .getBoundingClientRect();
      return (
        Math.min(node.getBoundingClientRect().bottom, tail.bottom) -
        Math.max(tail.top, stack.bottom)
      );
    });
  await expect.poll(visibleTail).toBeGreaterThan(0);
  await inspectTimelinePanes(dialog);
  await resize.press('End');
  await time.evaluate((node) => {
    node.scrollTop = 0;
  });
}

type TrackViewport = {
  width: number;
  height: number;
  locale: 'ru' | 'en';
  theme: 'light' | 'dark';
};

async function withTrackTimeline(
  page: Page,
  variant: TrackViewport,
  inspect: (
    dialog: Locator,
    command: (key: Parameters<typeof translate>[0]) => Locator
  ) => Promise<void>
) {
  await page.setViewportSize({ width: variant.width, height: variant.height });
  const host = await startHostServer();
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': variant.locale,
        'sniptale-theme-preference': variant.theme,
      },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('dialog');
    const command = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: translate(key, variant.locale), exact: true });
    const advanced = command('gallery.videoReview.advancedEditing');
    if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
    await command('gallery.videoReview.trackSettings').click();
    const textToggle = dialog.locator('[data-review-header-track="text"] [role="switch"]');
    await textToggle.check();
    const resize = dialog.locator('[data-review-panel-resize="timeline"]');
    for (let index = 0; index < 5; index++) await resize.press('ArrowUp');
    await inspect(dialog, command);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

test('Gallery toolbar mutation does not recalculate the whole timeline', async ({ page }) => {
  await withTrackTimeline(
    page,
    { width: 1920, height: 900, locale: 'en', theme: 'dark' },
    async (dialog, command) => {
      await command('gallery.videoReview.trackSettings').click();
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      const timeline = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      await expect(toolbar).toBeVisible();
      await expect(timeline).toBeVisible();
      const session = await page.context().newCDPSession(page);
      type TraceEvent = {
        name: string;
        ts: number;
        pid: number;
        tid: number;
        args?: { elementCount?: number };
      };
      const events: TraceEvent[] = [];
      session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
      const complete = new Promise<void>((resolve) =>
        session.once('Tracing.tracingComplete', () => resolve())
      );
      try {
        await session.send('Tracing.start', {
          categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing',
        });
        try {
          await timeline.evaluate((plane) => {
            const controls = document.querySelector('[data-ui="gallery.videoReview.toolbar"]')!;
            const denseLane = document.createElement('div');
            denseLane.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
            for (let index = 0; index < 512; index++) {
              denseLane.append(document.createElement('span'));
            }
            plane.append(denseLane);
            plane.getBoundingClientRect();

            const control = document.createElement('span');
            control.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
            try {
              performance.mark('review-style-probe-start');
              controls.append(control);
              plane.getBoundingClientRect();
              control.remove();
              plane.getBoundingClientRect();
              performance.mark('review-style-probe-end');
            } finally {
              control.remove();
              denseLane.remove();
            }
          });
        } finally {
          await session.send('Tracing.end');
          await complete;
        }
        const start = events.find((event) => event.name === 'review-style-probe-start');
        const end = events.find((event) => event.name === 'review-style-probe-end');
        expect(start).toBeDefined();
        expect(end).toBeDefined();
        const recalculations = events
          .filter(
            (event) =>
              event.name === 'UpdateLayoutTree' &&
              event.pid === start!.pid &&
              event.tid === start!.tid &&
              event.ts >= start!.ts &&
              event.ts <= end!.ts
          )
          .map((event) => event.args?.elementCount ?? 0);
        expect(recalculations.length).toBeGreaterThan(0);
        expect(Math.max(...recalculations)).toBeGreaterThan(0);
        // A local toolbar mutation may restyle nearby controls, not the 512 unrelated nodes.
        // Element count, unlike elapsed time, does not depend on CPU or worker load.
        expect(Math.max(...recalculations)).toBeLessThan(256);
      } finally {
        await session.detach();
      }
    }
  );
});

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
  { width: 1200, height: 560, locale: 'en', theme: 'light' },
] as const) {
  test(`Gallery pinned tracks ${variant.width}`, async ({ page }, info) => {
    await withTrackTimeline(page, variant, async (dialog, command) => {
      await inspectPinnedTracks(page, dialog, variant.locale, info.outputPath('track-pins.png'));
      await command('gallery.videoReview.trackSettings').click();
      await inspectTimelineSelectionColor(
        page,
        dialog,
        command('gallery.videoReview.speedMode'),
        variant.theme === 'dark' ? 'rgb(118, 118, 118)' : 'rgb(150, 150, 150)',
        info.outputPath('timeline-selection.png')
      );
      if (variant.width < 1280) {
        await withTimelineZoom(page, dialog, variant.locale, async (zoom) => {
          await zoom.press('End');
          await expect(zoom).toHaveValue('100');
        });
        const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
        const header = dialog.locator('[data-review-header-track="source"]');
        const headerX = async () => (await header.boundingBox())?.x;
        const before = await headerX();
        expect(before).toBeDefined();
        await expect
          .poll(() => viewport.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeGreaterThan(0);
        await viewport.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await expect.poll(() => viewport.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
        await expect.poll(headerX).toBe(before);
      }
    });
  });

  test(`Gallery compact track width ${variant.width}`, async ({ page }, info) => {
    await withTrackTimeline(page, variant, async (dialog, command) => {
      await command('gallery.videoReview.trackSettings').click();
      await inspectCompactTrackWidth(page, dialog, variant.locale, (name) => info.outputPath(name));
    });
  });

  test(`Gallery track re-enable + menu ${variant.width} ${variant.theme}`, async ({
    page,
  }, info) => {
    await withTrackTimeline(page, variant, async (dialog, command) => {
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      const settings = command('gallery.videoReview.trackSettings');
      const plus = dialog.locator('[data-ui="gallery.videoReview.trackControlsAdd"]');
      const addMenu = page.locator('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
      const widthToggle = dialog.locator('[data-ui="gallery.videoReview.trackListWidth"]');
      const panes = dialog.locator('[data-ui="gallery.videoReview.timelinePanes"]');
      const readPaneRowAlignment = () =>
        panes.evaluate((node) =>
          Array.from(node.querySelectorAll<HTMLElement>('[data-review-header-track]')).map(
            (header) => {
              const track = header.dataset.reviewHeaderTrack ?? '';
              const body = node.querySelector<HTMLElement>(`[data-review-track="${track}"]`);
              if (!body) {
                return { track, missing: true, top: Infinity, bottom: Infinity, gap: Infinity };
              }
              const a = header.getBoundingClientRect();
              const b = body.getBoundingClientRect();
              return {
                track,
                missing: false,
                top: a.top - b.top,
                bottom: a.bottom - b.bottom,
                gap: b.left - a.right,
              };
            }
          )
        );

      // withTrackTimeline opens Track settings and checks text; close settings first.
      await settings.click();
      await expect(plus).toHaveCount(0);
      const readGutterWidth = () =>
        panes.evaluate((node) =>
          Number.parseFloat(getComputedStyle(node).getPropertyValue('--review-label-width'))
        );
      const gutterBefore = await readGutterWidth();

      const baselineByTrack = new Map<string, { top: number; bottom: number; gap: number }>();
      await expect
        .poll(async () => {
          const rows = await readPaneRowAlignment();
          if (rows.length === 0 || rows.some((row) => row.missing || Math.abs(row.gap) > 1)) {
            return false;
          }
          baselineByTrack.clear();
          for (const row of rows) {
            baselineByTrack.set(row.track, { top: row.top, bottom: row.bottom, gap: row.gap });
          }
          return true;
        })
        .toBe(true);

      const expectPaneAlignment = async (expectedCount: number) => {
        await expect
          .poll(async () => {
            const rows = await readPaneRowAlignment();
            if (rows.length !== expectedCount) return Infinity;
            return Math.max(
              0,
              ...rows.map((row) => {
                const base = baselineByTrack.get(row.track);
                if (row.missing || !base) return Infinity;
                return Math.max(
                  Math.abs(row.top - base.top),
                  Math.abs(row.bottom - base.bottom),
                  Math.abs(row.gap),
                  Math.abs(row.gap - base.gap)
                );
              })
            );
          })
          .toBeLessThanOrEqual(1);
      };

      // Exclude annotationEffects and text via Track settings, then close Track settings.
      await settings.click();
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [role="switch"]')
        .uncheck();
      await dialog.locator('[data-review-header-track="text"] [role="switch"]').uncheck();
      await settings.click();

      await expect(dialog.locator('[data-review-track="annotationEffects"]')).toHaveCount(0);
      await expect(dialog.locator('[data-review-track="text"]')).toHaveCount(0);
      await expect(plus).toBeVisible();

      // + renders immediately right of Track settings with zero gutter clipping.
      const settingsBox = (await settings.boundingBox())!;
      const plusBox = (await plus.boundingBox())!;
      const controlsBox = (await dialog
        .locator('[data-ui="gallery.videoReview.trackControls"]')
        .boundingBox())!;
      expect(plusBox.x).toBeGreaterThanOrEqual(settingsBox.x + settingsBox.width - 1);
      expect(plusBox.x + plusBox.width).toBeLessThanOrEqual(controlsBox.x + controlsBox.width + 1);
      expect(await readGutterWidth()).toBeGreaterThanOrEqual(Math.max(157, gutterBefore));
      await plus.hover();
      expect(await plus.boundingBox()).toEqual(plusBox);
      await expectPaneAlignment(baselineByTrack.size - 2);

      // Hidden in compactWidth and restored in full width.
      await widthToggle.click();
      await expect(plus).toHaveCount(0);
      await widthToggle.click();
      await expect(plus).toBeVisible();

      // Keyboard open, theme-safe portal, screenshot, Escape focus return.
      await plus.focus();
      await page.keyboard.press('ArrowDown');
      await expect(addMenu).toBeVisible();
      await expect(
        addMenu.locator('xpath=ancestor::*[@data-floating-ui-root="true"]')
      ).toHaveAttribute('data-theme', variant.theme);
      await page.screenshot({
        path: info.outputPath('track-reenable-menu.png'),
        fullPage: false,
      });
      await page.keyboard.press('Escape');
      await expect(addMenu).toHaveCount(0);
      await expect(plus).toBeFocused();

      // Keyboard Shift+Tab from open + menu closes menu and moves focus to adjacent Track settings; Tab returns to +.
      await page.keyboard.press('ArrowDown');
      await expect(addMenu).toBeVisible();
      await page.keyboard.press('Shift+Tab');
      await expect(addMenu).toHaveCount(0);
      await expect(settings).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(plus).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(addMenu).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(addMenu).toHaveCount(0);
      await expect(plus).not.toBeFocused();
      await expect(settings).not.toBeFocused();
      await plus.focus();

      // Re-enable annotationEffects via keyboard Enter.
      await page.keyboard.press('ArrowDown');
      const annotationItem = addMenu.getByRole('menuitem', {
        name: label('gallery.videoReview.annotationEffects'),
        exact: true,
      });
      await expect(annotationItem).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(addMenu).toHaveCount(0);
      await expect(dialog.locator('[data-review-track="annotationEffects"]')).toHaveCount(1);
      await expect(plus).toBeVisible();

      // Re-enable last excluded track (text): + unmounts and focus falls back to trackSettings.
      await plus.click();
      await addMenu
        .getByRole('menuitem', { name: label('gallery.videoReview.textTrack'), exact: true })
        .click();
      await expect(dialog.locator('[data-review-track="text"]')).toHaveCount(1);
      await expect(plus).toHaveCount(0);
      await expect(settings).toBeFocused();
      await expect.poll(readGutterWidth).toBe(gutterBefore);
      await expectPaneAlignment(baselineByTrack.size);
    });
  });
}

async function inspectNotes(page: Page, dialog: Locator, locale: 'ru' | 'en', basic: boolean) {
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: translate(key, locale), exact: true }).first();
  await button('gallery.videoReview.trackSettings').click();
  for (const track of ['keyboard', 'mouse']) {
    await dialog.locator(`[data-review-header-track="${track}"] [role="switch"]`).uncheck();
  }
  await button('gallery.videoReview.trackSettings').click();
  for (const track of ['keyboard', 'mouse']) {
    await expect(dialog.locator(`[data-review-track="${track}"]`)).toHaveCount(0);
  }
  if (basic) {
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page
      .getByRole('menuitem', {
        name: translate('gallery.videoReview.returnBasicMode', locale),
        exact: true,
      })
      .click();
    await expect(button('gallery.videoReview.advancedEditing')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  }
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const duration = Number(await ruler.getAttribute('aria-valuemax'));
  await gesture(page, ruler, 0.4, 0.6);
  await button('gallery.videoReview.comments').click();
  await dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]').click();
  const field = dialog.getByRole('textbox', {
    name: translate('gallery.videoReview.commentText', locale),
    exact: true,
  });
  await field.fill('Ruler note');
  await button('gallery.videoReview.save').click();
  const readNote = async () => {
    const workspace = await readFixtureReviewWorkspace(page);
    const operation = workspace?.history.filter((item) => item.target === 'annotation').at(-1);
    return operation?.target === 'annotation' ? operation.after : null;
  };
  await expect.poll(readNote).toMatchObject({ text: 'Ruler note', anchor: { kind: 'range' } });
  const note = await readNote();
  if (note?.anchor.kind !== 'range') throw new Error('Saved range note is absent');
  expect(note.anchor.start).toBeCloseTo(duration * 0.4, 1);
  expect(note.anchor.end).toBeCloseTo(duration * 0.6, 1);
  await dialog
    .locator('[data-ui="gallery.videoReview.sourceLane"] button[title="Ruler note"]')
    .click();
  await button('gallery.videoReview.clearPlaybackRange').click();
  await gesture(page, ruler, 0.7);
  await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').focus();
  await page.keyboard.press('m');
  await field.fill('Playhead note');
  await button('gallery.videoReview.save').click();
  await expect.poll(readNote).toMatchObject({ text: 'Playhead note', anchor: { kind: 'point' } });
  const point = await readNote();
  if (point?.anchor.kind !== 'point') throw new Error('Saved point note is absent');
  expect(point.anchor.time).toBeCloseTo(duration * 0.7, 1);
}

async function inspectWorkspaceColor(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  screenshotPath: string
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
  const surface = dialog.locator('[data-ui="gallery.videoReview.workspaceSurface"]');
  const original = await surface.evaluate((node) => getComputedStyle(node).backgroundColor);
  const field = dialog
    .locator('[data-ui="shared.ui.compact-inspector.color-field"]')
    .filter({ hasText: label('gallery.videoReview.workspaceColor') });
  const open = () => field.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').click();
  await open();
  const hex = page.getByRole('textbox', { name: label('shared.ui.colorSelectorHex'), exact: true });
  await hex.fill('#c83456');
  await expect(surface).toHaveCSS('background-color', 'rgb(200, 52, 86)');
  await page.screenshot({ path: screenshotPath, fullPage: false });
  await page.keyboard.press('Escape');
  await expect(surface).toHaveCSS('background-color', original);
  await open();
  await hex.fill('#123456');
  await page
    .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
    .click();
  await expect(surface).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  const originalTheme = await surface.evaluate((node) => {
    const owner = node.closest<HTMLElement>('[data-theme]')!;
    const theme = owner.dataset['theme']!;
    owner.dataset['theme'] = theme === 'dark' ? 'light' : 'dark';
    return theme;
  });
  await expect(surface).not.toHaveCSS('background-color', 'rgb(18, 52, 86)');
  await open();
  await hex.fill('#abcdef');
  await page
    .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
    .click();
  await expect(surface).toHaveCSS('background-color', 'rgb(171, 205, 239)');
  await dialog
    .getByRole('button', {
      name: label('gallery.videoReview.workspaceColorAutomatic'),
      exact: true,
    })
    .click();
  await surface.evaluate((node, theme) => {
    node.closest<HTMLElement>('[data-theme]')!.dataset['theme'] = theme;
  }, originalTheme);
  await expect(surface).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  return surface;
}

for (const variant of [
  { width: 1280, height: 560, theme: 'light', locale: 'ru' },
  { width: 1280, height: 560, theme: 'dark', locale: 'en' },
  { width: 1920, height: 900, theme: 'light', locale: 'en' },
  { width: 1920, height: 900, theme: 'dark', locale: 'ru' },
  { width: 1200, height: 560, theme: 'light', locale: 'ru' },
] as const) {
  test(`Gallery timeline lanes ${variant.width} ${variant.theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const historyLength = async () => {
      const workspace = await readFixtureReviewWorkspace(page);
      if (!workspace) throw new Error('Review workspace is absent');
      return workspace.history.length;
    };
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const advanced = button('gallery.videoReview.advancedEditing');
      if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
      await expect.poll(async () => (await persistedReviewContent(page))?.zoom.enabled).toBe(true);
      const resize = dialog.locator('[data-review-panel-resize="timeline"]');
      await resize.focus();
      for (let index = 0; index < 5; index++) await resize.press('ArrowUp');
      await expect
        .poll(() => dialog.locator('video').evaluate((node: HTMLVideoElement) => node.readyState))
        .toBeGreaterThanOrEqual(2);
      const text = dialog.locator('[data-ui="gallery.videoReview.textTrack"]');
      const annotations = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const beforeSeek = await historyLength();
      await gesture(page, text, 0.25);
      await expect
        .poll(async () => Number(await plane.getAttribute('aria-valuenow')))
        .toBeCloseTo(3, 1);
      await expect
        .poll(() => dialog.locator('video').evaluate((node: HTMLVideoElement) => node.currentTime))
        .toBeCloseTo(3, 1);
      await gesture(page, annotations, 0.5);
      await expect
        .poll(async () => Number(await plane.getAttribute('aria-valuenow')))
        .toBeCloseTo(6, 1);
      expect(await historyLength()).toBe(beforeSeek);
      const trackSelect = (track: string) =>
        dialog.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
      const background = (lane: Locator) =>
        lane.evaluate((node) => getComputedStyle(node).backgroundColor);
      await expect(trackSelect('annotationEffects')).toHaveAttribute('aria-pressed', 'true');
      const selectedAnnotationColor = await background(annotations);
      const unselectedTextColor = await background(text);
      await trackSelect('text').click();
      await expect(trackSelect('text')).toHaveAttribute('aria-pressed', 'true');
      await expect(text).toHaveCSS('background-color', selectedAnnotationColor);
      await expect(annotations).toHaveCSS('background-color', unselectedTextColor);
      expect(selectedAnnotationColor).not.toBe(unselectedTextColor);
      expect(unselectedTextColor).not.toBe('rgba(0, 0, 0, 0)');
      const density = button('gallery.videoReview.compactTrackHeight');
      for (const count of [0, 1, 2]) {
        if (count) {
          await trackSelect('text').click();
          await dialog
            .locator('[data-ui="gallery.videoReview.toolbar"]')
            .getByRole('button', {
              name: label('gallery.videoReview.textFragmentAdd'),
              exact: true,
            })
            .click();
          await dialog
            .getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
            .fill(`Caption ${count}`);
        }
        await expect(text.locator('[data-text-id]')).toHaveCount(count);
        if (count)
          await expect
            .poll(async () =>
              (await persistedReviewContent(page))?.text?.fragments.map(({ text }) => text)
            )
            .toEqual(Array.from({ length: count }, (_, index) => `Caption ${index + 1}`));
        for (const compact of [false, true]) {
          if (((await density.getAttribute('aria-pressed')) === 'true') !== compact)
            await density.click();
          const step = compact ? 28 : 36;
          await expect(text).toHaveCSS('height', `${Math.max(1, count) * step}px`);
          await expect(annotations).toHaveCSS('height', `${step}px`);
          const tops = await text
            .locator('[data-text-id]')
            .evaluateAll((nodes) =>
              nodes
                .map(
                  (node) =>
                    node.getBoundingClientRect().top -
                    node.parentElement!.getBoundingClientRect().top
                )
                .sort((a, b) => a - b)
            );
          expect(tops).toEqual(Array.from({ length: count }, (_, index) => index * step + 2));
          const insets = await text.locator('[data-text-id]').evaluateAll((nodes) =>
            nodes.map((node) => {
              const style = getComputedStyle(node);
              return [style.paddingLeft, style.paddingRight];
            })
          );
          expect(insets).toEqual(Array.from({ length: count }, () => ['12px', '12px']));
          await text.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: info.outputPath(`text-${count}-${compact ? 'compact' : 'normal'}.png`),
            fullPage: false,
          });
        }
      }
      const beforeRange = await historyLength();
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      await gesture(page, ruler, 0.1, 0.2);
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
      ).toHaveCount(1);
      const source = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
      await gesture(page, source, 0.3, 0.5);
      await expect(dialog.locator('[data-ui="gallery.videoReview.sourceRange"]')).toHaveCount(0);
      await expect(dialog.locator('[data-ui="gallery.videoReview.sourceDrawPreview"]')).toHaveCount(
        0
      );
      expect(await historyLength()).toBe(beforeRange);
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
      ).toHaveCount(0);
      await trackSelect('source').click();
      const duration = Number(await ruler.getAttribute('aria-valuemax'));
      await gesture(page, ruler, 0.4, 0.6);
      const speedBlock = source.locator('[data-ui="gallery.videoReview.editBlock"]');
      const readSpeedBounds = () =>
        speedBlock.evaluate((block) => ({
          start: Number(block.getAttribute('data-review-snap-start')),
          end: Number(block.getAttribute('data-review-snap-end')),
        }));
      const readSourceEditHistory = async () => {
        const workspace = await readFixtureReviewWorkspace(page);
        return workspace?.history.filter((operation) => operation.target === 'edit');
      };
      await button('gallery.videoReview.speedMode').click();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
      await expect(dialog.locator('[data-ui="gallery.videoReview.sourceDrawPreview"]')).toHaveCount(
        0
      );
      await expect.poll(historyLength).toBe(beforeRange + 1);
      const sourceEdits = await readSourceEditHistory();
      expect(sourceEdits).toEqual([
        expect.objectContaining({
          after: expect.objectContaining({
            kind: 'speed',
            start: expect.closeTo(duration * 0.4, 1),
            end: expect.closeTo(duration * 0.6, 1),
          }),
        }),
      ]);
      const speedBounds = await readSpeedBounds();
      await button('gallery.videoReview.undo').click();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(0);
      await button('gallery.videoReview.redo').click();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
      await button('gallery.videoReview.clearPlaybackRange').click();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
      ).toHaveCount(0);
      const guide = await inspectResizeGuide(page, dialog);
      await page.screenshot({ path: info.outputPath('resize-guide.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(guide).toHaveCount(0);
      await expect.poll(readSpeedBounds).toEqual(speedBounds);
      await page.screenshot({
        path: info.outputPath('source-tools-and-ruler.png'),
        fullPage: false,
      });
      await inspectTimelinePanes(dialog);
      await inspectTrackControls(
        page,
        dialog,
        variant.locale,
        info.outputPath('track-settings.png')
      );
      const workspaceSurface = await inspectWorkspaceColor(
        page,
        dialog,
        variant.locale,
        info.outputPath('workspace-picker.png')
      );
      await page.screenshot({ path: info.outputPath('workspace-color.png'), fullPage: false });
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.workspaceColors)
        .toEqual({ [variant.theme]: '#123456ff' });
      await inspectNotes(page, dialog, variant.locale, variant.width === 1920);
      await page.screenshot({
        path: info.outputPath('notes-range-and-point.png'),
        fullPage: false,
      });
      if (variant.width === 1920) {
        await advanced.click();
        await expect
          .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
          .toBe('advanced');
      }
      await page.reload();
      await expect(dialog).toBeVisible();
      await expect(workspaceSurface).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await expect(text.locator('[data-text-id]')).toHaveCount(2);
      await expect.poll(readSpeedBounds).toEqual(speedBounds);
      expect(await readSourceEditHistory()).toEqual(sourceEdits);
      await dialog
        .locator('[data-ui="gallery.videoReview.sourceLane"] button[title="Ruler note"]')
        .click();
      await expect(dialog.getByText('Ruler note', { exact: true }).first()).toBeVisible();
      if (variant.width < 1280) {
        const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth - node.clientWidth;
        });
        await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
        await page.screenshot({
          path: info.outputPath('timeline-horizontal-scroll.png'),
          fullPage: false,
        });
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

async function seedDensityRows(page: Page, count: number, adjacent = false) {
  const saved = await readFixtureReviewWorkspace(page);
  if (!saved) throw new Error('Density workspace is absent');
  const before = replayReviewHistory(
    saved.history,
    saved.cursor,
    saved.source,
    reviewAdvancedContentBaseline(saved.advanced)
  ).advancedContent;
  const source = await readFile(
    'tooling/test/e2e/fixtures/lottie/neutral.sniptale-animation.json',
    'utf8'
  );
  const document = readReviewAnnotationEffectDocument(source);
  if (!document) throw new Error('Density effect is invalid');
  const sha256 = createHash('sha256').update(source).digest('hex');
  const snapshot = {
    id: `effect:${sha256}`,
    schemaVersion: 'sniptale.animation.v1' as const,
    kind: 'standalone' as const,
    documentId: document.id,
    sha256,
    source,
    retainedByteLength: Buffer.byteLength(source),
    assets: [],
  };
  const ranges = Array.from({ length: count }, (_, i) => ({
    start: adjacent ? i + 1 : 1,
    end: adjacent ? i + 2 : 4,
  }));
  let text: ReviewTextDocument = { version: 1, fragments: [] };
  for (const [i, range] of ranges.entries()) {
    const result = addReviewTextFragment(text, {
      id: `density-text-${i}`,
      ...range,
      text: `Text ${i}`,
      timeDomain: 'source',
    });
    if (!result.ok) throw new Error('Density text is invalid');
    text = result.document;
  }
  const clips = ranges.map((range, i) => ({
    id: `density-audio-${i}`,
    assetId: before.audio.voiceover[0]!.assetId,
    timelineStart: range.start,
    duration: range.end - range.start,
    sourceOffset: 0,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }));
  const after = {
    ...before,
    text,
    zoom: {
      ...before.zoom,
      enabled: true,
      regions: ranges.map((range, i) => ({
        ...createQuickEditZoomRegion({
          id: `density-focus-${i}`,
          at: range.start,
          duration: range.end - range.start,
        }),
        ...(i ? { spotlight: createQuickEditSpotlight() } : {}),
      })),
    },
    annotationEffects: {
      enabled: true,
      instances: ranges.map((range, i) => ({
        id: `density-effect-${i}`,
        snapshotId: snapshot.id,
        enabled: true,
        ...range,
        attachment: 'viewport' as const,
        transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
        controls: { accent: '#5f7cff' },
        order: i,
      })),
    },
    webcam: { ...before.webcam!, hiddenRanges: [{ id: 'density-hidden', start: 1, end: 4 }] },
    audio: {
      ...before.audio,
      original: {
        ...before.audio.original,
        ranges: [],
        mutes: ranges.map((range, i) => ({
          id: `density-gain-${i}`,
          kind: 'range' as const,
          ...range,
          volume: 0.5,
        })),
      },
      voiceover: clips,
      music: clips.map((clip) => ({ ...clip, id: `music-${clip.id}` })),
    },
  };
  const history = [
    ...saved.history.slice(0, saved.cursor),
    { id: crypto.randomUUID(), at: Date.now(), target: 'advancedContent' as const, before, after },
  ];
  const inspected = inspectVideoWorkspace({
    ...saved,
    revision: saved.revision + 1,
    updatedAt: Date.now(),
    history,
    cursor: history.length,
    effectSnapshots: [snapshot],
  });
  const row = inspected.workspace;
  if (!row)
    throw new Error(`Density fixture failed workspace admission: ${JSON.stringify(inspected)}`);
  await replaceNativeReviewWorkspace(page, row.aggregateId, row);
}

for (const variant of [
  { width: 1280, height: 560, theme: 'light', locale: 'ru' },
  { width: 1920, height: 900, theme: 'dark', locale: 'en' },
] as const) {
  test(`interval track density ${variant.width}`, async ({ page }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('dialog');
    const open = async () => {
      await page.reload();
      await page.getByRole('button', { name: /: Screen$/ }).click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    };
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewWebcamBundle(page);
      await open();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
        .toBe('advanced');
      const settings = dialog.getByRole('button', {
        name: label('gallery.videoReview.trackSettings'),
        exact: true,
      });
      await settings.click();
      await dialog.locator('[data-review-header-track="webcam"] [role="switch"]').check();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.webcam?.assetId)
        .toMatch(/^project-asset:/);
      await settings.click();
      await dialog
        .locator('[data-review-header-track="voiceover"] [data-review-track-select]')
        .click();
      await dialog
        .locator('[data-ui="gallery.videoReview.toolbar"]')
        .getByRole('button', { name: label('gallery.videoReview.audioImport'), exact: true })
        .click();
      const drawer = page.locator('[data-ui="music.library.drawer"]');
      await drawer.locator('input[type="file"]').setInputFiles({
        name: 'density.wav',
        mimeType: 'audio/wav',
        buffer: syntheticSpeechWav(4),
      });
      await expect(drawer).toHaveCount(0);
      await expect
        .poll(async () => (await persistedReviewContent(page))?.audio.voiceover.length)
        .toBe(1);
      const setZoom = (value: string) =>
        withTimelineZoom(page, dialog, variant.locale, async (zoom) => {
          await zoom.fill(value);
          await expect(zoom).toHaveValue(value);
        });
      for (const [count, adjacent] of [
        [1, false],
        [2, false],
        [3, false],
        [3, true],
      ] as const) {
        await seedDensityRows(page, count, adjacent);
        await page.reload();
        await expect(dialog).toBeVisible();
        for (const compact of [false, true]) {
          const density = dialog.getByRole('button', {
            name: label('gallery.videoReview.compactTrackHeight'),
            exact: true,
          });
          if (((await density.getAttribute('aria-pressed')) === 'true') !== compact)
            await density.click();
          const rows = adjacent ? 1 : count;
          const step = compact ? 28 : 36;
          for (const [laneSelector, bodySelector, rowCount] of [
            ['[data-ui="gallery.videoReview.zoomLane"]', ':scope > [role="button"]', rows],
            ['[data-ui="gallery.videoReview.textTrack"]', '[data-text-id]', rows],
            [
              '[data-ui="gallery.videoReview.annotationEffectsLane"]',
              '[data-annotation-effect-id]',
              rows,
            ],
            [
              '[data-original-audio-lane]',
              '[data-ui="gallery.videoReview.originalAudioRange"]',
              rows,
            ],
            ['[data-audio-lane="voiceover"]', '[data-audio-id]', rows],
            ['[data-audio-lane="music"]', '[data-audio-id]', rows],
            [
              '[data-ui="gallery.videoReview.webcamTrack"]',
              '[data-ui="gallery.videoReview.webcamHiddenMarker"]',
              1,
            ],
          ] as const) {
            const lane = dialog.locator(laneSelector);
            await expect(lane).toBeAttached();
            await expect(lane).toHaveCSS('height', `${rowCount * step}px`);
            const bodies = lane.locator(bodySelector);
            await expect(bodies).toHaveCount(
              rowCount === 1 && laneSelector.includes('webcam') ? 1 : count
            );
            const rects = await bodies.evaluateAll((nodes) =>
              nodes.map((node) => {
                const box = node.getBoundingClientRect();
                const lane = node.parentElement!.getBoundingClientRect();
                return { top: box.top - lane.top, height: box.height };
              })
            );
            for (const rect of rects)
              expect(Math.abs(rect.height - (step - 4))).toBeLessThanOrEqual(1);
            const tops = [...new Set(rects.map((rect) => rect.top))].sort((a, b) => a - b);
            expect(tops).toHaveLength(rowCount);
            for (const [i, top] of tops.entries())
              expect(Math.abs(top - (2 + i * step))).toBeLessThanOrEqual(1);
            if (
              count === 3 &&
              !adjacent &&
              (laneSelector.includes('zoomLane') || laneSelector.includes('music'))
            ) {
              await lane.scrollIntoViewIfNeeded();
              await page.screenshot({
                path: info.outputPath(
                  `density-${compact}-${laneSelector.includes('zoomLane') ? 'top' : 'bottom'}.png`
                ),
                fullPage: false,
              });
            }
          }
          await inspectTimelinePanes(dialog, count === 3 && !adjacent);
          if (count === 3 && !adjacent) {
            await setZoom('50');
            const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
            await viewport.evaluate((node) => {
              node.scrollLeft = node.scrollWidth;
            });
            await expect
              .poll(() => viewport.evaluate((node) => node.scrollLeft))
              .toBeGreaterThan(0);
            await inspectTimelinePanes(dialog, true);
            await page.screenshot({
              path: info.outputPath(`panes-${compact}.png`),
              fullPage: false,
            });
            await setZoom('0');
          }
        }
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
