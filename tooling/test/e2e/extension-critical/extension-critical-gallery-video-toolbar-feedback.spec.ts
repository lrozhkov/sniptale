import { expect, test, type Locator, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  seedReviewVideo,
  seedReviewWebcamBundle,
  seedReviewHistory,
  installReviewModeChoice,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

async function openToolbarReview(page: Page, origin: string) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': 'dark' },
  });
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}?theme=dark`);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(
    page,
    'review-vp8-opus.webm',
    { width: 160, height: 90, duration: 12 },
    false,
    true
  );
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  await page.evaluate(() => document.fonts.ready);
}

async function readToolbarGeometry(toolbar: Locator) {
  return toolbar.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const transport = node.querySelector('[data-toolbar-transport]')!.getBoundingClientRect();
    const leading = node.querySelector('[data-toolbar-side="leading"]');
    const commands = Array.from(node.querySelectorAll('button,input,select'))
      .filter((control) => !control.closest('[role="dialog"],[role="menu"]'))
      .map((control) => ({
        label: control.getAttribute('aria-label') ?? control.textContent?.trim() ?? '',
        rect: control.getBoundingClientRect(),
        leading: leading?.contains(control),
      }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0);
    const collisions: string[] = [];
    for (const [index, first] of commands.entries()) {
      for (const second of commands.slice(index + 1)) {
        const overlapX =
          Math.min(first.rect.right, second.rect.right) -
          Math.max(first.rect.left, second.rect.left);
        const overlapY =
          Math.min(first.rect.bottom, second.rect.bottom) -
          Math.max(first.rect.top, second.rect.top);
        if (overlapX > 1 && overlapY > 1) collisions.push(first.label + ' / ' + second.label);
      }
    }
    const leadingCommands = commands.filter((command) => command.leading);
    const leadingLeft = Math.min(...leadingCommands.map(({ rect }) => rect.left));
    const leadingRight = Math.max(...leadingCommands.map(({ rect }) => rect.right));
    const leftInset = bounds.left + parseFloat(style.paddingLeft);
    return {
      height: bounds.height,
      layout: node.getAttribute('data-layout'),
      center: Math.abs(transport.x + transport.width / 2 - bounds.x - bounds.width / 2),
      leadingOffset: Math.abs(
        (leadingLeft + leadingRight - leftInset - transport.left + parseFloat(style.columnGap)) / 2
      ),
      insets: [
        Math.min(...commands.map(({ rect }) => rect.top)) -
          bounds.top -
          parseFloat(style.borderTopWidth),
        bounds.bottom -
          parseFloat(style.borderBottomWidth) -
          Math.max(...commands.map(({ rect }) => rect.bottom)),
      ],
      collisions,
      outside: commands
        .filter(({ rect }) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1)
        .map(({ label }) => label),
    };
  });
}

test('timeline toolbar A centers playback and fits editing commands', async ({ page }, info) => {
  const host = await startHostServer();
  const button = (key: Parameters<typeof translate>[0]) =>
    page.getByRole('button', { name: translate(key, 'ru'), exact: true });
  try {
    await openToolbarReview(page, host.origin);
    const toolbar = page.locator('.review-timeline-toolbar');
    const play = button('gallery.videoReview.play');
    const pause = button('gallery.videoReview.pause');
    const expectAligned = async () => {
      await expect
        .poll(() => readToolbarGeometry(toolbar).then(({ center }) => center))
        .toBeLessThanOrEqual(1);
      const { collisions, outside, insets, leadingOffset, height, layout } =
        await readToolbarGeometry(toolbar);
      expect(collisions).toEqual([]);
      expect(outside).toEqual([]);
      expect(Math.abs(insets[0]! - insets[1]!)).toBeLessThanOrEqual(1);
      expect(leadingOffset).toBeLessThanOrEqual(1);
      expect(layout).toBe('balanced');
      expect(height).toBeLessThanOrEqual(42);
    };
    const positions = async (...controls: Locator[]) =>
      Promise.all(
        controls.map(async (control) => {
          const box = await control.boundingBox();
          expect(box).not.toBeNull();
          return [box!.x, box!.y, box!.width, box!.height].map(Math.round);
        })
      );
    await expectAligned();
    const viewportMenu = toolbar.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
    const viewportPopover = page.locator('[data-ui="gallery.videoReview.viewportPopover"]');
    const inlineZoom = toolbar.getByRole('slider', {
      name: translate('videoEditor.timeline.zoom', 'ru'),
      exact: true,
    });
    const viewportFolded = (await toolbar.getAttribute('data-viewport-folded')) === 'true';
    if (viewportFolded) {
      await expect(viewportMenu).toBeVisible();
      await expect(inlineZoom).toBeHidden();
      await viewportMenu.press('ArrowDown');
      const zoom = viewportPopover.getByRole('slider', {
        name: translate('videoEditor.timeline.zoom', 'ru'),
        exact: true,
      });
      await expect(zoom).toBeFocused();
      await zoom.press('End');
      await expect(zoom).toHaveValue('100');
      await viewportPopover
        .getByRole('button', { name: translate('gallery.videoReview.fit', 'ru') })
        .click();
      await expect(zoom).toHaveValue('0');
      await page.keyboard.press('Escape');
      await expect(viewportPopover).toBeHidden();
      await expect(viewportMenu).toBeFocused();
    } else {
      await expect(inlineZoom).toBeVisible();
      await expect(viewportMenu).toBeHidden();
      await inlineZoom.focus();
      await inlineZoom.press('End');
      await expect(inlineZoom).toHaveValue('100');
      await toolbar
        .getByRole('button', { name: translate('gallery.videoReview.fit', 'ru') })
        .click();
      await expect(inlineZoom).toHaveValue('0');
    }
    await button('gallery.videoReview.advancedEditing').click();
    const insert = toolbar.locator('[data-ui="gallery.videoReview.sequenceInsert"]');
    const position = toolbar.locator('[data-ui="gallery.videoReview.sequencePosition"]');
    const more = toolbar.locator('[data-ui="gallery.videoReview.moreActions"]');
    const exportButton = toolbar.locator('[data-ui="gallery.videoReview.openExport"]');
    for (const [width, height] of [
      [1280, 720],
      [1280, 560],
      [1920, 900],
      [2560, 1280],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expectAligned();
      await expect(play).toHaveCSS('width', '32px');
      await expect(play).toHaveCSS('height', '32px');
      await expect(insert).toHaveCSS('font-size', '12px');
      await expect(insert.locator('svg')).toHaveCSS('width', '16px');
      await expect(position).toHaveCSS('font-size', '12px');
      await expect(position.locator('svg')).toHaveCSS('width', '16px');
      const radius = await play.evaluate((node) => getComputedStyle(node).borderTopLeftRadius);
      expect(parseFloat(radius)).toBeGreaterThanOrEqual(16);
      const idle = await positions(play, insert, position, exportButton, more);
      await insert.hover();
      expect(await positions(play, insert, position, exportButton, more)).toEqual(idle);
      await play.click();
      await expect(pause).toBeVisible();
      expect(await positions(pause, insert, position, exportButton, more)).toEqual(idle);
      await pause.click();
      const lane = (track: string) =>
        page.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
      await lane('zoom').click();
      await expectAligned();
      await expect(toolbar.locator('[data-ui="gallery.videoReview.focusAddKey"]')).toHaveCount(0);
      const [zoomPlay, zoomExport, zoomMore] = await positions(play, exportButton, more);
      // Folded toolbar mode tightens the transport gap on source -> zoom, shifting play.x by up to 1 CSS px while keeping play y/size and other controls unchanged.
      expect(Math.abs(zoomPlay![0]! - idle[0]![0]!)).toBeLessThanOrEqual(1);
      expect(zoomPlay!.slice(1)).toEqual(idle[0]!.slice(1));
      expect([zoomExport, zoomMore]).toEqual([idle[3], idle[4]]);
      await lane('source').click();
      await expectAligned();
      await page.screenshot({
        path: info.outputPath(`toolbar-a-${width}x${height}.png`),
        fullPage: false,
      });
    }
    for (const width of [1279, 1280, 1281]) {
      await page.setViewportSize({ width, height: 720 });
      await expectAligned();
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await addReviewFocus(page, 'ru');
    const focus = page.locator('[data-review-removal-key^="focus:"]').first();
    await expect(focus).toBeVisible();
    await expectAligned();
    const stable = await positions(play, exportButton, more);
    await focus.click();
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    await expectAligned();
    expect(await positions(play, exportButton, more)).toEqual(stable);
    await focus.hover();
    expect((await focus.getAttribute('title')) ?? '').toBe('');
    await page.keyboard.press('Escape');
    expect((await focus.getAttribute('title')) ?? '').toBe('');
    await page.screenshot({
      path: info.outputPath('toolbar-a-focus-selection.png'),
      fullPage: false,
    });
    const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
    const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
    const rulerBounds = (await ruler.boundingBox())!;
    const duration = Number(await plane.getAttribute('aria-valuemax'));
    await page.mouse.click(rulerBounds.x + (rulerBounds.width * 5) / duration, rulerBounds.y + 12);
    await addReviewFocus(page, 'ru');
    const lastFocus = page.locator('[data-review-removal-key^="focus:"]').last();
    await focus.click();
    const resetPosition = toolbar.getByRole('button', {
      name: translate('gallery.videoReview.zoomResetPosition', 'ru'),
      exact: true,
    });
    await expect(resetPosition).toBeEnabled();
    const beforeMultiSelect = await positions(play, exportButton, more);
    await lastFocus.click({ modifiers: ['Control'] });
    const selectionCount = toolbar.locator('.review-selection-count');
    await expect(selectionCount).toBeVisible();
    expect(await positions(play, exportButton, more)).toEqual(beforeMultiSelect);
    const countBounds = (await selectionCount.boundingBox())!;
    const activeRuler = (await ruler.boundingBox())!;
    expect.soft(countBounds.y + countBounds.height).toBeLessThanOrEqual(activeRuler.y + 1);
    const rulerX = countBounds.x + countBounds.width / 2;
    const beforeSeek = Number(await plane.getAttribute('aria-valuenow'));
    await page.mouse.click(rulerX, activeRuler.y + 12);
    await expect
      .configure({ soft: true })
      .poll(async () => Number(await plane.getAttribute('aria-valuenow')), { timeout: 2500 })
      .toBeGreaterThan(beforeSeek + 0.25);
    await expect(selectionCount).toHaveCount(0);
    await focus.click();
    await expect(resetPosition).toBeEnabled();
    await page.locator('[data-review-header-track="text"] [data-review-track-select]').click();
    await page
      .locator('[data-ui="gallery.videoReview.textDocument"] [data-text-add-trigger]')
      .click();
    const phraseText = page
      .locator('[data-ui="gallery.videoReview.textPhraseDrawer"]')
      .getByRole('textbox', {
        name: translate('gallery.videoReview.speechText', 'ru'),
        exact: true,
      });
    await phraseText.fill('Проверка подсказки');
    await button('gallery.videoReview.textPhraseBack').click();
    const phrase = page.locator('[data-review-track-content] [data-text-id]').first();
    await phrase.hover();
    await expect(page.locator('.review-timeline-hint')).toContainText('Проверка подсказки');

    await page.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(viewportMenu).toBeVisible();
    await expect(inlineZoom).toBeHidden();
    await viewportMenu.press('ArrowDown');
    const popoverZoom = viewportPopover.getByRole('slider', {
      name: translate('videoEditor.timeline.zoom', 'ru'),
      exact: true,
    });
    await expect(popoverZoom).toBeFocused();
    await popoverZoom.press('End');
    await expect(popoverZoom).toHaveValue('100');
    await viewportPopover
      .getByRole('button', { name: translate('gallery.videoReview.fit', 'ru') })
      .click();
    await expect(popoverZoom).toHaveValue('0');
    await page.keyboard.press('Escape');
    await expect(viewportPopover).toBeHidden();
    await expect(viewportMenu).toBeFocused();

    await page.setViewportSize({ width: 1920, height: 900 });
    await expect(inlineZoom).toBeVisible();
    await inlineZoom.focus();
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(viewportMenu).toBeVisible();
    await expect.soft(viewportMenu).toBeFocused({ timeout: 2500 });
    await viewportMenu.focus();
    await page.setViewportSize({ width: 1920, height: 900 });
    await expect(inlineZoom).toBeVisible();
    await expect.soft(inlineZoom).toBeFocused({ timeout: 2500 });
    await page.setViewportSize({ width: 1280, height: 720 });
    await viewportMenu.click();
    await expect(viewportPopover).toBeVisible();
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.keyboard.press('Escape');
    await expect(viewportPopover).toBeHidden();
    await expect(inlineZoom).toBeVisible();
    await expect.soft(inlineZoom).toBeFocused({ timeout: 2500 });
    await page.locator('[data-review-header-track="source"] [data-review-track-select]').click();

    const clock = toolbar.getByRole('timer');
    const readClockTotal = async () =>
      ((await clock.getAttribute('aria-label')) ?? '').split('/')[1]?.trim() ?? '';
    const parseClockSeconds = (value: string) => {
      const [minutes, seconds, extra] = value.split(':');
      if (extra !== undefined || !minutes || !seconds) return Number.NaN;
      return Number(minutes) * 60 + Number(seconds);
    };
    await expect(clock).toBeVisible();
    const initialClockSeconds = parseClockSeconds(await readClockTotal());
    expect(initialClockSeconds).toBeCloseTo(duration, 1);
    const videoClips = page.locator('[data-review-video-clip]');
    await expect(videoClips).toHaveCount(1);

    await button('gallery.videoReview.timelineStart').click();
    const cutRuler = (await ruler.boundingBox())!;
    await page.mouse.move(cutRuler.x + (cutRuler.width * 1) / duration, cutRuler.y + 12);
    await page.mouse.down();
    await page.mouse.move(cutRuler.x + (cutRuler.width * 3) / duration, cutRuler.y + 12, {
      steps: 8,
    });
    await page.mouse.up();
    const sequenceCut = toolbar.locator('[data-ui="gallery.videoReview.sequenceCut"]');
    await expect(sequenceCut).toBeEnabled();
    await sequenceCut.click();
    const clearLoop = toolbar.locator('[data-ui="gallery.videoReview.loopSummary"] button');
    if (await clearLoop.isVisible()) await clearLoop.click();
    await expect(videoClips).toHaveCount(2);
    await expect(clock).toBeVisible();
    await expect
      .poll(async () => parseClockSeconds(await readClockTotal()))
      .toBeLessThan(initialClockSeconds - 1);
    await expect
      .poll(async () => Number(await plane.getAttribute('aria-valuemax')))
      .toBeLessThan(duration - 1);
    const cutClip = videoClips.last();
    await cutClip.click();
    await expect(toolbar.locator('[data-ui="gallery.videoReview.sequenceSplit"]')).toBeVisible();
    const notes = button('gallery.videoReview.comments');
    await notes.click();
    await expect(notes).toHaveAttribute('aria-pressed', 'true');
    await expect(notes).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const selectionActions = toolbar.locator('[data-ui="gallery.videoReview.selectionActions"]');
    const deleteSlot = selectionActions.locator('[data-selection-slot="delete"]');
    const ripple = selectionActions.locator('[data-ui="gallery.videoReview.sequenceRipple"]');
    const historySeparator = toolbar
      .locator(
        '[data-ui="gallery.videoReview.noteHistoryTools"] > [data-ui="gallery.videoReview.toolbar.separator"]'
      )
      .first();
    const undo = button('gallery.videoReview.undo');
    await expect(ripple).toBeVisible();
    await expect(historySeparator).toBeVisible();
    await expect(selectionActions.locator('button:visible').last()).toHaveAttribute(
      'data-ui',
      'gallery.videoReview.sequenceRipple'
    );
    const selectionActionsBounds = (await selectionActions.boundingBox())!;
    const deleteBounds = (await deleteSlot.boundingBox())!;
    const rippleBounds = (await ripple.boundingBox())!;
    const separatorBounds = (await historySeparator.boundingBox())!;
    const undoBounds = (await undo.boundingBox())!;
    const deleteToRippleGap = rippleBounds.x - (deleteBounds.x + deleteBounds.width);
    expect(deleteToRippleGap).toBeGreaterThanOrEqual(0);
    expect(deleteToRippleGap).toBeLessThanOrEqual(4);
    expect(
      Math.abs(
        selectionActionsBounds.x +
          selectionActionsBounds.width -
          (rippleBounds.x + rippleBounds.width)
      )
    ).toBeLessThanOrEqual(1);
    const rippleToSeparatorGap = separatorBounds.x - (rippleBounds.x + rippleBounds.width);
    const separatorToUndoGap = undoBounds.x - (separatorBounds.x + separatorBounds.width);
    expect(separatorBounds.width).toBeGreaterThan(0);
    expect(rippleToSeparatorGap).toBeGreaterThanOrEqual(0);
    expect(rippleToSeparatorGap).toBeLessThanOrEqual(8);
    expect(separatorToUndoGap).toBeGreaterThanOrEqual(0);
    expect(separatorToUndoGap).toBeLessThanOrEqual(8);
    for (const [width, height] of [
      [1920, 900],
      [1280, 720],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expectAligned();
      if (width === 1920) {
        await expect(exportButton.locator('[data-review-toolbar-label]')).toBeVisible();
        await expect(notes.locator('[data-review-toolbar-label]')).toBeVisible();
      }
      await page.screenshot({
        path: info.outputPath(`toolbar-a-reference-state-${width}.png`),
        fullPage: false,
      });
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('timeline toolbar A exposes batch audio commands to a mouse', async ({ page }, info) => {
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
  const button = (root: Page | Locator, key: Parameters<typeof translate>[0]) =>
    root.getByRole('button', { name: label(key), exact: true });
  try {
    await openToolbarReview(page, host.origin);
    await button(page, 'gallery.videoReview.advancedEditing').click();
    const toolbar = page.locator('.review-timeline-toolbar');
    for (const [track, command] of [
      ['voiceover', 'gallery.videoReview.audioImport'],
      ['music', 'gallery.videoReview.musicLibrary'],
    ] as const) {
      await page
        .locator(`[data-review-header-track="${track}"] [data-review-track-select]`)
        .click();
      await button(toolbar, command).click();
      const library = page.getByRole('dialog', {
        name: label('gallery.videoReview.musicLibrary'),
        exact: true,
      });
      await library
        .locator('input[type="file"]')
        .setInputFiles('tooling/test/e2e/fixtures/review-voice-speech.wav');
      await expect(library).toBeHidden();
    }
    const voice = page.locator('[data-audio-lane="voiceover"] [data-audio-id]').first();
    const music = page.locator('[data-audio-lane="music"] [data-audio-id]').first();
    const markers = page.locator('[data-review-multi-selected]');
    const selectAudio = async () => {
      await voice.click();
      await music.click({ modifiers: ['Control'] });
      await expect(toolbar.locator('.review-selection-count')).toBeVisible();
      await expect(markers).toHaveCount(2);
    };
    const rail = toolbar.locator('.review-selection-specific-actions');
    const clickVisibleCommand = async (command: Locator) => {
      await expect(command).toBeEnabled();
      const fullyVisible = await command.evaluate((node) => {
        const container =
          node.closest('.review-selection-specific-actions') ??
          node.closest('.review-timeline-selection-actions')!;
        const limit = container.getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        return (
          bounds.width >= 32 &&
          bounds.height >= 32 &&
          bounds.left >= limit.left - 1 &&
          bounds.right <= limit.left + container.clientWidth + 1 &&
          bounds.top >= limit.top - 1 &&
          bounds.bottom <= limit.top + container.clientHeight + 1
        );
      });
      expect(fullyVisible).toBe(true);
      const bounds = (await command.boundingBox())!;
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    };
    await page.evaluate(() => {
      const originalQuery = document.querySelectorAll;
      let scans = 0;
      document.querySelectorAll = new Proxy(originalQuery, {
        apply(target, receiver, args) {
          if (args[0] === '[data-review-multi-selected]') scans++;
          return Reflect.apply(target, receiver, args);
        },
      });
      Reflect.set(window, 'readGallerySelectionMarkerScans', () => {
        document.querySelectorAll = originalQuery;
        return scans;
      });
    });
    await voice.click();
    await music.click();
    const ordinaryScans = await page.evaluate(() =>
      Reflect.get(window, 'readGallerySelectionMarkerScans')()
    );
    expect(ordinaryScans).toBe(0);
    const positions = () =>
      toolbar
        .locator(
          '[data-toolbar-transport], [data-ui="gallery.videoReview.openExport"], ' +
            '[data-ui="gallery.videoReview.moreActions"]'
        )
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [x, y, width, height].map(Math.round);
          })
        );
    const phases = [
      [1280, 560, 'gallery.videoReview.timelineSelectionMute'],
      [1280, 720, 'gallery.videoReview.timelineSelectionUnmute'],
      [1920, 900, 'gallery.videoReview.timelineSelectionMute'],
    ] as const;
    for (const [width, height, toggle] of phases) {
      await page.setViewportSize({ width, height });
      await voice.click();
      await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
      const idle = await positions();
      await selectAudio();
      await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
      expect(await positions()).toEqual(idle);
      expect(
        await rail.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      await clickVisibleCommand(button(rail, toggle));
      const next =
        toggle === 'gallery.videoReview.timelineSelectionMute'
          ? 'gallery.videoReview.timelineSelectionUnmute'
          : 'gallery.videoReview.timelineSelectionMute';
      await expect(button(rail, next)).toBeEnabled();
      const clear = button(toolbar, 'gallery.videoReview.timelineSelectionClear');
      await page.screenshot({
        path: info.outputPath(`batch-audio-toolbar-${width}x${height}.png`),
        fullPage: false,
      });
      if (height === 720) await clear.press('Enter');
      else await clickVisibleCommand(clear);
      await expect(toolbar.locator('.review-selection-count')).toHaveCount(0);
      await expect(markers).toHaveCount(0);
      expect(await positions()).toEqual(idle);
    }

    const outerWidth = await toolbar.evaluate((node) => {
      const style = getComputedStyle(node);
      return (
        innerWidth -
        node.clientWidth +
        parseFloat(style.paddingLeft) +
        parseFloat(style.paddingRight)
      );
    });
    const wideRailBreakpoint = 1440 + Math.round(outerWidth);
    await selectAudio();
    for (const width of [wideRailBreakpoint - 1, wideRailBreakpoint, wideRailBreakpoint + 1]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(rail).toHaveCSS('width', width < wideRailBreakpoint ? '54px' : '104px');
      expect(
        await rail.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      const { collisions, outside } = await readToolbarGeometry(toolbar);
      expect(collisions).toEqual([]);
      expect(outside).toEqual([]);
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const width of [1280, 1920])
  for (const theme of ['light', 'dark'] as const)
    test(`toolbar feedback ${width} ru ${theme}`, async ({ page }, info) => {
      const host = await startHostServer();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
      const button = (key: Parameters<typeof translate>[0]) =>
        page.getByRole('button', { name: label(key), exact: true });
      try {
        await page.setViewportSize({ width, height: width === 1280 ? 560 : 900 });
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': 'ru',
            'sniptale-theme-preference': theme,
          },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(
          page,
          'review-vp8-opus.webm',
          { width: 160, height: 90, duration: 12 },
          false,
          true
        );
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        await button('gallery.videoReview.advancedEditing').click();
        await page.evaluate(() => document.fonts.ready);
        const toolbar = page.locator('.review-timeline-toolbar');
        const lane = (track: string) =>
          page.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
        const insert = toolbar.locator('[data-ui="gallery.videoReview.sequenceInsert"]');
        const position = toolbar.locator('[data-ui="gallery.videoReview.sequencePosition"]');
        const sequenceCut = toolbar.locator('[data-ui="gallery.videoReview.sequenceCut"]');
        const sequenceSplit = toolbar.locator('[data-ui="gallery.videoReview.sequenceSplit"]');
        await expect(lane('source')).toHaveAttribute('aria-pressed', 'true');
        await expect(insert).toBeVisible();
        await expect(position).toBeVisible();
        await expect(sequenceCut).toHaveCount(0);
        await expect(sequenceSplit).toHaveCount(0);
        await expect(button('gallery.videoReview.zoomRegionLabel')).toHaveCount(0);
        const autosave = toolbar.locator('[data-ui="autosave-control"] button');
        await autosave.click();
        const autosaveToggle = page.getByRole('switch', {
          name: label('editor.documentActions.autosaveSwitch'),
          exact: true,
        });
        const drawing = autosaveToggle.locator('xpath=following-sibling::span');
        await expect.poll(async () => (await drawing.boundingBox())!.width).toBe(40);
        await expect(drawing).toHaveCSS('height', '28px');
        expect(await drawing.evaluate((node) => getComputedStyle(node, '::before').height)).toBe(
          '2px'
        );
        expect(await drawing.evaluate((node) => getComputedStyle(node, '::after').width)).toBe(
          '16px'
        );
        await page.screenshot({ path: info.outputPath('autosave-compact.png'), fullPage: false });
        await autosaveToggle.press('Escape');
        await expect(autosave).toBeFocused();
        const exportButton = toolbar.locator('[data-ui="gallery.videoReview.openExport"]');
        const more = toolbar.locator('[data-ui="gallery.videoReview.moreActions"]');
        const help = page.getByRole('menuitem', {
          name: label('gallery.keyboard.title'),
          exact: true,
        });
        const openHelp = async () => {
          await more.click();
          await help.click();
        };
        const density = button('gallery.videoReview.compactTrackHeight');
        await button('gallery.videoReview.trackSettings').click();
        await page.screenshot({ path: info.outputPath('track-settings.png'), fullPage: false });
        const densityBox = (await density.boundingBox())!;
        const settingsBox = (await button('gallery.videoReview.trackSettings').boundingBox())!;
        expect.soft(densityBox.x + densityBox.width).toBeLessThanOrEqual(settingsBox.x);
        await expect(
          page.locator('[data-ui="gallery.videoReview.trackControls"]').getByRole('button', {
            name: label('gallery.videoReview.compactTrackHeight'),
            exact: true,
          })
        ).toBeVisible();
        const trackSwitch = page.locator('[data-review-header-track="zoom"]').getByRole('switch');
        await expect.soft(trackSwitch).toHaveClass(/sniptale-glass-switch/);
        await lane('zoom').click();
        await expect(lane('zoom')).toHaveAttribute('aria-pressed', 'true');
        await expect(insert).toHaveCount(0);
        await expect(position).toHaveCount(0);
        await trackSwitch.click();
        await expect(lane('source')).toHaveAttribute('aria-pressed', 'true');
        await expect(insert).toBeVisible();
        await expect(position).toBeVisible();
        await expect(trackSwitch).toHaveAttribute('aria-checked', 'false');
        await trackSwitch.press('Space');
        await expect(trackSwitch).toHaveAttribute('aria-checked', 'true');
        await density.click();
        await expect(density).toHaveAttribute('aria-pressed', 'true');
        await expect.soft(density.locator('svg')).toHaveClass(/lucide-chevrons-up-down/);
        await density.click();
        await expect.soft(density.locator('svg')).toHaveClass(/lucide-chevrons-down-up/);
        await button('gallery.videoReview.trackSettings').click();
        const helpBox = (await more.boundingBox())!;
        const exportBox = (await exportButton.boundingBox())!;
        expect.soft(helpBox.x).toBeGreaterThanOrEqual(exportBox.x + exportBox.width);
        await openHelp();
        await expect(page.locator('dialog[open]')).toHaveCount(2);
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();
        for (const key of ['gallery.videoReview.undo', 'gallery.videoReview.redo'] as const)
          await expect.soft(button(key).locator('[data-review-toolbar-label]')).toHaveCount(0);
        await expect(button('gallery.videoReview.editHistoryTitle')).toHaveCount(0);
        await more.click();
        await page
          .getByRole('menuitem', {
            name: label('gallery.videoReview.editHistoryTitle'),
            exact: true,
          })
          .click();
        await expect(more).toBeFocused();
        await expect(button('gallery.videoReview.historyReset')).toBeVisible();
        await page.mouse.move(0, 0);
        await expect.soft(insert).toHaveCSS('font-weight', '400');
        await insert.hover();
        await expect.soft(insert).toHaveCSS('font-weight', '450');
        await page.screenshot({ path: info.outputPath('toolbar-hover.png'), fullPage: false });
        const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
        const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
        const rulerBounds = (await ruler.boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        const clock = toolbar.getByRole('timer');
        const readClockTotal = async () =>
          ((await clock.getAttribute('aria-label')) ?? '').split('/')[1]?.trim() ?? '';
        const parseClockSeconds = (value: string) => {
          const [minutesPart, secondsPart, ...rest] = value.split(':');
          if (rest.length > 0 || !minutesPart || !secondsPart) return Number.NaN;
          const [wholeSeconds, fractionSeconds, ...extraDots] = secondsPart.split('.');
          if (
            extraDots.length > 0 ||
            !/^\d+$/.test(minutesPart) ||
            !wholeSeconds ||
            !/^\d+$/.test(wholeSeconds) ||
            (fractionSeconds !== undefined && !/^\d+$/.test(fractionSeconds))
          ) {
            return Number.NaN;
          }
          return Number(minutesPart) * 60 + Number(secondsPart);
        };
        await expect(clock).toBeVisible();
        const initialClockTotal = await readClockTotal();
        const initialClockSeconds = parseClockSeconds(initialClockTotal);
        expect(initialClockSeconds).toBeCloseTo(duration, 1);
        const videoClips = page.locator('[data-review-video-clip]');
        await expect(videoClips).toHaveCount(1);
        await page.mouse.click(
          rulerBounds.x + (rulerBounds.width * 2) / duration,
          rulerBounds.y + 12
        );
        await videoClips.first().click();
        await expect(sequenceSplit).toBeEnabled();
        await sequenceSplit.click();
        await expect(videoClips).toHaveCount(2);
        await button('gallery.videoReview.undo').click();
        await expect(videoClips).toHaveCount(1);
        const cutRuler = (await ruler.boundingBox())!;
        await page.mouse.move(cutRuler.x + (cutRuler.width * 1) / duration, cutRuler.y + 12);
        await page.mouse.down();
        await page.mouse.move(cutRuler.x + (cutRuler.width * 3) / duration, cutRuler.y + 12, {
          steps: 8,
        });
        await page.mouse.up();
        await expect(sequenceCut).toBeEnabled();
        await sequenceCut.click();
        const clearLoop = toolbar.locator('[data-ui="gallery.videoReview.loopSummary"] button');
        if (await clearLoop.isVisible()) await clearLoop.click();
        await expect(videoClips).toHaveCount(2);
        await expect(clock).toBeVisible();
        await expect
          .poll(async () => parseClockSeconds(await readClockTotal()))
          .toBeLessThan(initialClockSeconds - 1);
        await expect
          .poll(async () => Number(await plane.getAttribute('aria-valuemax')))
          .toBeLessThan(duration - 1);
        await button('gallery.videoReview.undo').click();
        await expect(videoClips).toHaveCount(1);
        await expect.poll(readClockTotal).toBe(initialClockTotal);
        await expect
          .poll(async () => Number(await plane.getAttribute('aria-valuemax')))
          .toBeCloseTo(duration, 2);
        await lane('zoom').focus();
        await lane('zoom').press('Enter');
        await expect(lane('zoom')).toHaveAttribute('aria-pressed', 'true');
        await expect(insert).toHaveCount(0);
        await expect(position).toHaveCount(0);
        await expect(button('gallery.videoReview.zoomRegionLabel')).toBeVisible();
        await page.screenshot({ path: info.outputPath('zoom-lane-tools.png'), fullPage: false });
        await lane('originalAudio').click();
        await expect(button('gallery.videoReview.originalAudioRange')).toBeVisible();
        await expect(insert).toHaveCount(0);
        await expect(position).toHaveCount(0);
        await lane('text').click();
        await expect(lane('text')).toHaveAttribute('aria-pressed', 'true');
        await expect(button('gallery.videoReview.originalAudioRange')).toHaveCount(0);
        await page.screenshot({ path: info.outputPath('text-lane-actions.png'), fullPage: false });
        await lane('source').focus();
        await lane('source').press('Space');
        await expect(button('gallery.videoReview.play')).toBeVisible();
        await expect(lane('source')).toHaveAttribute('aria-pressed', 'true');
        await expect(insert).toBeVisible();
        await expect(insert).toBeEnabled();
        await expect(position).toBeVisible();
        await expect(position).toBeEnabled();
        await expect(sequenceCut).toHaveCount(0);
        await expect(sequenceSplit).toHaveCount(0);
        await addReviewFocus(page, 'ru');
        await button('gallery.videoReview.undo').click();
        await expect(button('gallery.videoReview.redo')).toBeEnabled();
        await button('gallery.videoReview.redo').click();
        await button('gallery.videoReview.play').click();
        const pause = button('gallery.videoReview.pause');
        await expect.soft(pause.locator('svg rect')).toHaveCount(2);
        await pause.click();
        await expect(button('gallery.videoReview.play')).toBeVisible();
        if (width === 1280 && theme === 'light') {
          await lane('annotationEffects').click();
          await expect(insert).toHaveCount(0);
          await expect(position).toHaveCount(0);
          const addAnnotation = button('gallery.videoReview.annotationEffectsAdd');
          await addAnnotation.click();
          const catalog = page.getByRole('region', {
            name: label('gallery.videoReview.annotationEffectsChoose'),
            exact: true,
          });
          await catalog.getByRole('button', { name: 'Главная мысль', exact: true }).click();
          await expect(
            catalog.getByRole('button', { name: 'Применить', exact: true }).last()
          ).toBeEnabled();
          await page.screenshot({
            path: info.outputPath('annotation-choice.png'),
            fullPage: false,
          });
          await catalog.getByRole('button', { name: 'Отмена', exact: true }).click();
          await expect(addAnnotation).toHaveAttribute('aria-expanded', 'false');
          await page.setViewportSize({ width: 1100, height: 560 });
          const scroll = page.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
          await expect(scroll).toHaveCSS('overflow-x', 'auto');
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
          ).toBe(true);
          expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
          const geometry = await readToolbarGeometry(toolbar);
          expect(geometry.collisions).toEqual([]);
          expect(geometry.outside).toEqual([]);
          await scroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
          await expect(more).toBeInViewport();
          await openHelp();
          await page.keyboard.press('Escape');
          await expect(more).toBeFocused();
          await page.screenshot({ path: info.outputPath('below-minimum.png'), fullPage: false });
        }
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });

test('shadow review comment keeps Space and text navigation outside video shortcuts', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'ru' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12 },
      false,
      true
    );
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page
      .getByRole('button', {
        name: translate('gallery.videoReview.advancedEditing', 'ru'),
        exact: true,
      })
      .click();
    const editor = page.locator('[data-ui="gallery.videoReview.dialog"]');
    await editor.evaluate((node) => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;left:30px;top:30px;z-index:2147483647';
      const field = document.createElement('textarea');
      field.setAttribute('aria-label', 'Design review comment');
      overlay.attachShadow({ mode: 'open' }).append(field);
      node.append(overlay);
    });
    const comment = page.getByRole('textbox', { name: 'Design review comment' });
    await comment.fill('Замечание');
    await comment.press('Space');
    await comment.pressSequentially('по кадру');
    await expect(comment).toHaveValue('Замечание по кадру');
    await comment.press('Home');
    await comment.press('Delete');
    await expect(comment).toHaveValue('амечание по кадру');
    const play = page.getByRole('button', {
      name: translate('gallery.videoReview.play', 'ru'),
      exact: true,
    });
    await expect(play).toBeVisible();
    await page.screenshot({ path: info.outputPath('shadow-comment-typing.png'), fullPage: false });
    await play.click();
    await expect(
      page.getByRole('button', { name: translate('gallery.videoReview.pause', 'ru'), exact: true })
    ).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('project, track context and direct focus commands preserve camera information and Undo', async ({
  page,
}, info) => {
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const button = (key: Parameters<typeof translate>[0]) =>
    page.getByRole('button', { name: label(key), exact: true });
  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await installReviewModeChoice(page, 'advanced');
    await seedReviewWebcamBundle(page);
    await seedReviewHistory(page);
    await page.reload();
    await page.getByRole('button', { name: 'Screen or window: Screen', exact: true }).click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await page.locator('[data-ui="gallery.videoReview.projectInfo"]').waitFor();
    const inspector = page.locator('[data-ui="gallery.videoReview.inspector"]');
    const toolbar = page.locator('[data-ui="gallery.videoReview.toolbar"]');
    const mode = button('gallery.videoReview.advancedEditing');
    const project = inspector.locator('[data-ui="gallery.videoReview.projectInfo"]');
    await expect(project).toBeVisible();
    const camera = project.locator('[data-ui="gallery.videoReview.projectCameraInfo"]');
    await expect(camera).toContainText('camera-clock.webm');
    await expect(camera).toContainText('160 × 90');
    await project.locator('button.review-project-title').click();
    const name = project.getByRole('textbox', {
      name: label('videoEditor.app.projectNameLabel'),
      exact: true,
    });
    await name.fill('Context project');
    await name.press('Enter');
    await expect(page).toHaveTitle('Context project');
    await page.evaluate(async () =>
      chrome.storage.local.set({ 'sniptale-locale-preference': 'ru' })
    );
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page).toHaveTitle('Context project');
    await page.evaluate(async () =>
      chrome.storage.local.set({ 'sniptale-locale-preference': 'en' })
    );
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Context project');
    await expect(
      inspector.locator('[data-ui="gallery.videoReview.inspectorNavigation"]')
    ).toHaveCount(0);
    expect(await mode.evaluate((el) => el.nextElementSibling?.getAttribute('data-ui'))).toBe(
      'gallery.videoReview.openExport'
    );
    const lane = (track: string) =>
      page.locator(`[data-review-header-track="${track}"] [data-review-track-select]`);
    await lane('originalAudio').click();
    await expect(inspector.locator('header h2')).toHaveText(
      label('gallery.videoReview.audioOriginal')
    );
    await toolbar
      .getByRole('button', { name: label('gallery.videoReview.comments'), exact: true })
      .click();
    await inspector
      .locator('header')
      .getByRole('button', { name: label('gallery.videoReview.audioOriginal'), exact: true })
      .click();
    await expect(inspector.locator('header h2')).toHaveText(
      label('gallery.videoReview.audioOriginal')
    );
    await mode.click();
    await lane('originalAudio').click();
    await expect(inspector).toContainText(label('gallery.videoReview.volume'));
    await expect(inspector).not.toContainText(label('gallery.videoReview.recognitionTitle'));
    await expect(
      inspector.getByRole('button', { name: label('gallery.videoReview.speechTitle'), exact: true })
    ).toHaveCount(0);
    const controls = page.locator('[data-ui="gallery.videoReview.trackControls"]');
    await expect(
      controls.getByRole('button', { name: label('gallery.videoReview.telemetry'), exact: true })
    ).toBeVisible();
    await expect(
      toolbar.getByRole('button', { name: label('gallery.videoReview.telemetry'), exact: true })
    ).toHaveCount(0);
    await mode.click();
    await lane('zoom').click();
    const tools = toolbar.locator('[data-ui="gallery.videoReview.focusTools"]');
    await expect(tools.getByRole('button')).toHaveCount(4);
    const zoom = tools.getByRole('button', {
      name: label('gallery.videoReview.zoomRegionLabel'),
      exact: true,
    });
    await zoom.click();
    const zoomLane = page.locator('[data-ui="gallery.videoReview.zoomLane"]');
    await zoomLane.scrollIntoViewIfNeeded();
    const box = (await zoomLane.boundingBox())!;
    const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
    const duration = Number(await plane.getAttribute('aria-valuemax'));
    await page.mouse.move(box.x + box.width / duration, box.y + box.height - 5);
    await page.mouse.down();
    await expect(zoom).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(box.x + (box.width * 3) / duration, box.y + box.height - 5, { steps: 5 });
    await page.mouse.up();
    const plate = page.locator('[data-review-removal-key^="focus:"]');
    await expect(plate).toHaveCount(1);
    await plate.click();
    await expect(lane('zoom')).toHaveAttribute('aria-pressed', 'true');
    const floating = page.locator('[data-ui="gallery.videoReview.selectionActions"]');
    await expect(floating).toBeVisible();
    await expect(floating.getByRole('button')).toHaveCount(3);
    const actions = inspector.locator('[data-section="actions"]');
    await expect(actions).toContainText(label('gallery.videoReview.zoomDelete'));
    const ys = await floating
      .getByRole('button')
      .evaluateAll((es) => es.map((e) => e.getBoundingClientRect().y));
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(1);
    await expect(floating).toHaveAttribute('data-tail-side', 'bottom');
    const handles = plate.locator('.review-timeline-resize-handle');
    await expect(handles).toHaveCount(2);
    await page.mouse.move(2, 2);
    await expect(handles.first()).toHaveCSS('opacity', '1');
    expect(await handles.first().evaluate((el) => getComputedStyle(el, '::after').height)).toBe(
      '16px'
    );
    await page.screenshot({
      path: info.outputPath('project-context-actions.png'),
      fullPage: false,
    });
    await floating
      .getByRole('button', { name: label('gallery.videoReview.zoomDelete'), exact: true })
      .click();
    await expect(plate).toHaveCount(0);
    await button('gallery.videoReview.undo').click();
    await expect(plate).toHaveCount(1);
    await page.setViewportSize({ width: 1280, height: 560 });
    await expect(mode).toBeInViewport();
    await expect(controls.getByRole('button').first()).toBeInViewport();
    await page.screenshot({ path: info.outputPath('context-toolbar-short.png'), fullPage: false });
    // Controlled microphone input still uses the production recorder and a native MediaRecorder take.
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => {
          const audio = new AudioContext();
          const oscillator = audio.createOscillator();
          const destination = audio.createMediaStreamDestination();
          oscillator.connect(destination);
          oscillator.start();
          return destination.stream;
        },
      });
    });
    await lane('voiceover').click();
    await button('gallery.videoReview.recordVoiceover').click();
    const recorder = page.locator('[data-ui="gallery.videoReview.voiceoverInspector"]');
    await expect(recorder).toBeVisible();
    const recordingNavigation = page.locator('[data-ui="gallery.videoReview.recordingNavigation"]');
    const showRecordingSection = async (key: Parameters<typeof translate>[0]) => {
      await recordingNavigation.getByRole('button').click();
      await page.getByRole('option', { name: label(key), exact: true }).click();
    };
    await recorder
      .getByRole('button', { name: label('videoEditor.app.recordAudioStart'), exact: true })
      .click();
    await expect(
      recorder.getByRole('button', { name: label('videoEditor.app.recordAudioStop'), exact: true })
    ).toBeVisible();
    await showRecordingSection('gallery.videoReview.scene');
    await expect(recorder).toBeHidden();
    await expect(inspector.locator('.review-inspector-scroll')).toHaveAttribute('inert');
    await showRecordingSection('gallery.videoReview.recordVoiceover');
    // Elapsed capture time is required to produce an actual decodable take.
    await page.waitForTimeout(1200);
    await recorder
      .getByRole('button', { name: label('videoEditor.app.recordAudioStop'), exact: true })
      .click();
    const trim = recorder.locator('[data-ui="video-editor.audio-recording.trim-panel"]');
    await expect(trim).toBeVisible();
    const retainedTake = await trim.elementHandle();
    await showRecordingSection('gallery.videoReview.comments');
    await expect(trim).toBeAttached();
    await expect(trim).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 560 });
    await showRecordingSection('gallery.videoReview.recordVoiceover');
    await expect(trim).toBeVisible();
    expect(await trim.evaluate((node, before) => node === before, retainedTake)).toBe(true);
    await expect(
      recorder.getByRole('button', { name: label('videoEditor.app.recordAudioSave'), exact: true })
    ).toBeEnabled();
    await page.screenshot({
      path: info.outputPath('retained-recording-navigation.png'),
      fullPage: false,
    });
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('toolbar A stays in one row when selecting and clearing a playback range', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await openToolbarReview(page, host.origin);
    await page
      .getByRole('button', {
        name: translate('gallery.videoReview.advancedEditing', 'ru'),
        exact: true,
      })
      .click();
    const toolbar = page.locator('.review-timeline-toolbar');
    const ruler = page.locator('[data-ui="gallery.videoReview.ruler"]');
    const loop = toolbar.locator('[data-ui="gallery.videoReview.loopSummary"]');
    const clear = loop.getByRole('button', {
      name: translate('gallery.videoReview.clearPlaybackRange', 'ru'),
      exact: true,
    });
    const notes = toolbar.getByRole('button', {
      name: translate('gallery.videoReview.comments', 'ru'),
      exact: true,
    });
    const exportButton = toolbar.locator('[data-ui="gallery.videoReview.openExport"]');
    const wideBreakpoint = await toolbar.evaluate(
      (node) => 1440 + Math.round(innerWidth - node.getBoundingClientRect().width + 16)
    );
    for (const [width, height] of [
      [1280, 560],
      [1280, 720],
      [wideBreakpoint - 1, 720],
      [wideBreakpoint, 720],
      [wideBreakpoint + 1, 720],
      [1920, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
      const idle = await readToolbarGeometry(toolbar);
      const box = (await ruler.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.2, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.7, box.y + 12, { steps: 8 });
      await page.mouse.up();
      await expect(loop).toBeVisible();
      await expect(clear).toBeEnabled();
      await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
      const range = await readToolbarGeometry(toolbar);
      expect(range.height).toBe(idle.height);
      expect(range.center).toBeLessThanOrEqual(1);
      expect(range.leadingOffset).toBeLessThanOrEqual(1);
      expect(range.collisions).toEqual([]);
      expect(range.outside).toEqual([]);
      expect(Math.abs(range.insets[0]! - range.insets[1]!)).toBeLessThanOrEqual(1);
      if ((await exportButton.getAttribute('data-caption-hidden')) !== null)
        expect(await notes.getAttribute('data-caption-hidden')).not.toBeNull();
      await page.screenshot({
        path: info.outputPath(`toolbar-range-${width}x${height}.png`),
        fullPage: false,
      });
      if (height === 720) await clear.press('Enter');
      else await clear.click();
      await expect(loop).toHaveCount(0);
      await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
      expect((await readToolbarGeometry(toolbar)).height).toBe(idle.height);
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const theme of ['dark', 'light'] as const)
  test(`timeline toolbar A responsive zoom slider fits inline and folded (${theme})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const button = (key: Parameters<typeof translate>[0]) =>
      page.getByRole('button', { name: translate(key, 'ru'), exact: true });
    const toolbar = page.locator('.review-timeline-toolbar');
    const waitForToolbarLayout = async () => {
      await toolbar.evaluate(async (node) => {
        const transport = node.querySelector('[data-toolbar-transport]');
        const snapshot = () => {
          const rect = node.getBoundingClientRect();
          const transportWidth = transport ? transport.getBoundingClientRect().width : 0;
          return [
            Math.round(rect.width),
            Math.round(transportWidth),
            node.getAttribute('data-layout') ?? '',
            node.getAttribute('data-viewport-folded') ?? '',
            node.getAttribute('data-labels') ?? '',
            node.getAttribute('data-compact-tools') ?? '',
          ].join(':');
        };
        await new Promise<void>((resolve) => {
          let observed = false;
          let dirty = true;
          let stableFrames = 0;
          let last = '';
          const observer = new ResizeObserver(() => {
            observed = true;
            dirty = true;
            stableFrames = 0;
          });
          observer.observe(node);
          if (transport) observer.observe(transport);
          const step = () => {
            const current = snapshot();
            if (observed && !dirty && current === last) {
              stableFrames += 1;
              if (stableFrames >= 2) {
                observer.disconnect();
                resolve();
                return;
              }
            } else {
              last = current;
              dirty = false;
              stableFrames = 0;
            }
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
      });
    };
    const setViewportAndSettleToolbar = async (width: number, height: number) => {
      await page.setViewportSize({ width, height });
      await waitForToolbarLayout();
    };
    const expectAligned = async () => {
      await expect
        .poll(() => readToolbarGeometry(toolbar).then(({ center }) => center))
        .toBeLessThanOrEqual(1);
      const { collisions, outside, insets, leadingOffset, height, layout } =
        await readToolbarGeometry(toolbar);
      expect(collisions).toEqual([]);
      expect(outside).toEqual([]);
      expect(Math.abs(insets[0]! - insets[1]!)).toBeLessThanOrEqual(1);
      expect(leadingOffset).toBeLessThanOrEqual(1);
      expect(layout).toBe('balanced');
      expect(height).toBeLessThanOrEqual(42);
    };
    try {
      await page.setViewportSize({ width: 1920, height: 900 });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        true
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await page.evaluate(() => document.fonts.ready);
      const advanced = button('gallery.videoReview.advancedEditing');
      if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
      await waitForToolbarLayout();
      await expectAligned();

      // Inline zoom slider at 1920x900: 32px hit height, 78 < width <= 140, wheel/keyboard/Fit, no pointer shift.
      const inlineSlider = toolbar.locator('input[data-zoom-presentation="inline"]');
      await expect(inlineSlider).toBeVisible();
      const inlineBox = (await inlineSlider.boundingBox())!;
      expect(Math.round(inlineBox.height)).toBe(32);
      expect(inlineBox.width).toBeGreaterThan(78);
      expect(inlineBox.width).toBeLessThanOrEqual(140);

      const play = button('gallery.videoReview.play');
      const exportButton = toolbar.locator('[data-ui="gallery.videoReview.openExport"]');
      const fitButton = toolbar.getByRole('button', {
        name: translate('gallery.videoReview.fit', 'ru'),
        exact: true,
      });
      const beforeHover = await Promise.all([play.boundingBox(), exportButton.boundingBox()]);
      await inlineSlider.hover();
      await fitButton.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(inlineSlider).toBeFocused();
      const afterFocus = await Promise.all([play.boundingBox(), exportButton.boundingBox()]);
      expect(afterFocus).toEqual(beforeHover);
      await expect
        .poll(() => inlineSlider.evaluate((node) => node.matches(':focus-visible')))
        .toBe(true);
      await expect(inlineSlider).toHaveCSS('outline-offset', '-2px');

      await inlineSlider.press('End');
      await expect(inlineSlider).toHaveValue('100');
      await fitButton.click();
      await expect(inlineSlider).toHaveValue('0');
      await inlineSlider.dispatchEvent('wheel', { deltaY: -120 });
      await expect.poll(async () => Number(await inlineSlider.inputValue())).toBeGreaterThan(0);
      await fitButton.click();
      await expect(inlineSlider).toHaveValue('0');
      await page.screenshot({
        path: info.outputPath(`zoom-slider-inline-${theme}-1920x900.png`),
        fullPage: false,
      });

      // Folded popover slider at 1280x560 and 1280x720: 32px height, width >= 120, theme-safe portal.
      for (const height of [560, 720] as const) {
        await setViewportAndSettleToolbar(1280, height);
        await expectAligned();
        const trigger = toolbar.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
        await expect(trigger).toBeVisible();
        await trigger.press('ArrowDown');
        const popover = page.locator('[data-ui="gallery.videoReview.viewportPopover"]');
        await expect(popover).toBeVisible();
        await expect(popover.locator('xpath=parent::*')).toHaveAttribute('data-theme', theme);
        const menuSlider = popover.locator('input[data-zoom-presentation="menu"]');
        await expect(menuSlider).toBeFocused();
        const menuBox = (await menuSlider.boundingBox())!;
        expect(Math.round(menuBox.height)).toBe(32);
        expect(menuBox.width).toBeGreaterThanOrEqual(120);
        if (height === 560) {
          await page.screenshot({
            path: info.outputPath(`zoom-slider-popover-${theme}-1280x560.png`),
            fullPage: false,
          });
        }
        await menuSlider.press('End');
        await expect(menuSlider).toHaveValue('100');
        await popover
          .getByRole('button', { name: translate('gallery.videoReview.fit', 'ru'), exact: true })
          .click();
        await expect(menuSlider).toHaveValue('0');
        await page.keyboard.press('Escape');
        await expect(popover).toBeHidden();
        await expect(trigger).toBeFocused();
      }

      if (theme === 'dark') {
        // B_min (1279/1280/1281) and B_sel (1465/1466/1467).
        for (const width of [1279, 1280, 1281, 1465, 1466, 1467]) {
          await setViewportAndSettleToolbar(width, 720);
          await expectAligned();
        }
        // Sample the balanced interval [1280, 1920] without assuming global monotonicity
        // (caption fallback and the 1440px container rule can introduce multiple transitions).
        const readFoldState = async (width: number) => {
          await setViewportAndSettleToolbar(width, 720);
          return toolbar.evaluate((node) => ({
            folded: node.getAttribute('data-viewport-folded') === 'true',
            labels: node.getAttribute('data-labels') ?? '',
          }));
        };
        const sampleWidths = new Set<number>([1280, 1465, 1466, 1467, 1920]);
        for (let width = 1280; width <= 1920; width += 20) sampleWidths.add(width);
        const sortedSamples = [...sampleWidths].sort((a, b) => a - b);
        const sampled = new Map<number, { folded: boolean; labels: string }>();
        const getSample = async (width: number) => {
          const cached = sampled.get(width);
          if (cached) return cached;
          const state = await readFoldState(width);
          sampled.set(width, state);
          return state;
        };
        for (const width of sortedSamples) await getSample(width);

        // Subdivide intervals where label-collapse state changes to catch narrow non-monotone fold islands.
        for (let i = 0; i < sortedSamples.length - 1; i += 1) {
          const left = sortedSamples[i]!;
          const right = sortedSamples[i + 1]!;
          const leftState = sampled.get(left)!;
          const rightState = sampled.get(right)!;
          if (leftState.folded === rightState.folded && leftState.labels !== rightState.labels) {
            for (let width = left + 4; width < right; width += 4) await getSample(width);
          }
        }

        // Refine every observed fold transition interval [left, right] to exact 1px boundaries.
        const refinedWidths = [...sampled.keys()].sort((a, b) => a - b);
        const transitions: Array<{ width: number; beforeFolded: boolean; afterFolded: boolean }> =
          [];
        for (let i = 0; i < refinedWidths.length - 1; i += 1) {
          let low = refinedWidths[i]!;
          let high = refinedWidths[i + 1]!;
          const lowFolded = sampled.get(low)!.folded;
          const highFolded = sampled.get(high)!.folded;
          if (lowFolded === highFolded) continue;
          while (low + 1 < high) {
            const mid = Math.floor((low + high) / 2);
            const { folded } = await getSample(mid);
            if (folded === lowFolded) low = mid;
            else high = mid;
          }
          transitions.push({ width: high, beforeFolded: lowFolded, afterFolded: highFolded });
        }

        expect(transitions.length).toBeGreaterThanOrEqual(1);
        expect(sampled.get(1280)!.folded).toBe(true);
        expect(sampled.get(1920)!.folded).toBe(false);

        const trigger = toolbar.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
        const transitionWidths = new Set(transitions.map((t) => t.width));
        const verifyFoldAt = async (width: number, expectedFolded: boolean) => {
          await setViewportAndSettleToolbar(width, 720);
          await expectAligned();
          if (expectedFolded) {
            await expect(toolbar).toHaveAttribute('data-viewport-folded', 'true');
            await expect(trigger).toBeVisible();
          } else {
            await expect(toolbar).not.toHaveAttribute('data-viewport-folded', 'true');
            const box = (await toolbar
              .locator('input[data-zoom-presentation="inline"]')
              .boundingBox())!;
            expect(Math.round(box.height)).toBe(32);
            expect(box.width).toBeGreaterThanOrEqual(78);
            expect(box.width).toBeLessThanOrEqual(140);
          }
        };

        for (const { width: bFold, beforeFolded, afterFolded } of transitions) {
          await verifyFoldAt(bFold - 1, beforeFolded);
          await verifyFoldAt(bFold, afterFolded);
          if (bFold + 1 <= 1920 && !transitionWidths.has(bFold + 1)) {
            await verifyFoldAt(bFold + 1, afterFolded);
          }
        }
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
