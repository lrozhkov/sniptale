import { expect, test } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';

const viewports = [
  ...PRIMARY_BROWSER_VIEWPORTS.map(({ size }) => size),
  { width: 1024, height: 560 },
];
for (const size of viewports) {
  const locale = size.width === 1920 ? 'en' : 'ru';
  const theme = size.width === 1920 ? 'light' : 'dark';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  test(`invokes tools of the focused Gallery timeline at ${size.width}×${size.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(size);
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();

      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
      const seek = async (seconds: number) => {
        const box = (await ruler.boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.click(box.x + (box.width * seconds) / duration, box.y + 12);
      };
      const selectTrack = async (name: string) => {
        const select = dialog.locator(
          `[data-review-header-track="${name}"] [data-review-track-select]`
        );
        await select.scrollIntoViewIfNeeded();
        await select.click();
      };
      const tools = dialog.locator('[data-ui="gallery.videoReview.editingTools"]');
      const tool = (key: Parameters<typeof translate>[0]) =>
        tools.getByRole('button', { name: label(key), exact: true });
      const press = async (key: string) => {
        await plane.focus();
        await expect(plane).toBeFocused();
        await page.keyboard.press(key);
      };
      const toolNumbers = () =>
        tools
          .locator('button[aria-keyshortcuts]')
          .evaluateAll((buttons) =>
            buttons.map((entry) => entry.getAttribute('aria-keyshortcuts'))
          );
      const paintedNumbers = () =>
        tools.locator('button[data-review-track-tool]').evaluateAll((buttons) =>
          buttons.map((button) => {
            const corner = getComputedStyle(button, '::before');
            const digit = /^"([1-9])"/.exec(corner.content)?.[1];
            if (!digit) return null;
            const bounds = button.getBoundingClientRect();
            const style = getComputedStyle(button);
            const right =
              bounds.right - parseFloat(style.borderRightWidth) - parseFloat(corner.right);
            const left = right - parseFloat(corner.width);
            const content = button.querySelectorAll('.review-command-content > *');
            // Allow one pixel for subpixel layout and exclude children hidden by caption collapse.
            const clear = [...content].every((child) => {
              const rect = child.getBoundingClientRect();
              return rect.width === 0 || rect.right <= left + 1;
            });
            return clear && left >= bounds.left && right <= bounds.right ? digit : 'overlap';
          })
        );

      await selectTrack('source');
      await seek(2);
      const video = dialog.locator('[data-review-video-clip]').first();
      const actions = dialog.locator('[data-ui="gallery.videoReview.selectionActions"]');
      const split = actions.locator('[data-ui="gallery.videoReview.sequenceSplit"]');
      const cut = actions.locator('[data-ui="gallery.videoReview.sequenceCut"]');
      await expect(split).toHaveCount(0);
      await video.click();
      await expect(split).toBeEnabled();
      await expect(split).toHaveText('');
      await expect(tools.locator('[data-ui="gallery.videoReview.sequenceInsert"]')).toBeEnabled();
      await expect(cut).toHaveCount(0);
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.sequenceClipActions"]')
      ).toHaveCount(0);
      for (const edge of ['start', 'end']) {
        const grip = dialog.locator(`[data-review-clip-target] [data-edge="${edge}"]`);
        await expect(grip).toHaveCSS('opacity', '1');
        await grip.click({ trial: true });
      }
      await press('Control+i');
      await expect(split).toHaveCount(0);
      await expect(cut).toBeVisible();
      const lift = actions.locator('[data-ui="gallery.videoReview.sequenceBackground"]');
      await expect(cut).toHaveText('');
      await expect(lift).toHaveText('');
      await lift.hover();
      await expect(dialog.getByRole('tooltip')).toContainText(
        label('gallery.videoReview.sequenceBackground')
      );
      await cut.hover();
      await expect(dialog.getByRole('tooltip')).toContainText(
        label('gallery.videoReview.sequenceRippleCut')
      );
      await expect(dialog.locator('[data-ui="gallery.videoReview.sequenceSpeed"]')).toBeVisible();
      await video.click();
      await expect(cut).toHaveCount(0);
      await expect(split).toBeVisible();
      await selectTrack('source');
      await expect(split).toHaveCount(0);
      await seek(2);
      const styleAdd = dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]');
      await expect(styleAdd).toBeEnabled();
      await expect(styleAdd).toHaveAttribute('aria-keyshortcuts', '3');
      await expect(tools.locator('[data-ui="gallery.videoReview.sequenceInsert"]')).toHaveAttribute(
        'aria-keyshortcuts',
        '1'
      );
      await expect(
        tools.locator('[data-ui="gallery.videoReview.sequencePosition"]')
      ).toHaveAttribute('aria-keyshortcuts', '4');
      await expect(
        tools.locator(
          [
            '[data-ui="gallery.videoReview.sequenceSplit"]',
            '[data-ui="gallery.videoReview.sequenceSpeedButton"]',
            '[data-ui="gallery.videoReview.sequenceCut"]',
          ].join(',')
        )
      ).toHaveCount(0);
      expect(await toolNumbers()).toEqual(['1', '2', '3', '4']);
      await expect.poll(paintedNumbers).toEqual(['1', '2', '3', '4']);
      await page.screenshot({ path: info.outputPath('lane-shortcut-badges.png'), fullPage: false });
      await styleAdd.hover();
      const hint = dialog.getByRole('tooltip');
      const caption = styleAdd.locator('[data-review-toolbar-label]');
      if (await caption.isVisible()) {
        await expect(caption).toHaveText(label('gallery.videoReview.overlayStyle'));
        await expect(hint).toHaveCount(0);
        await expect.poll(paintedNumbers).toEqual(['1', '2', '3', '4']);
      } else {
        await expect(hint).toContainText(label('gallery.videoReview.overlayStyle'));
        await expect(hint).toContainText('3');
      }
      await page.screenshot({ path: info.outputPath('lane-shortcut-hint.png'), fullPage: false });
      const styleBlocks = dialog.locator('[data-ui="gallery.videoReview.sourceStyleBlock"]');
      await press('3');
      await expect(styleBlocks).toHaveCount(1);
      if (size.width === 1920) {
        const style = styleBlocks.locator('button[aria-pressed]').first();
        await style.click();
        await expect(style).toHaveAttribute('aria-pressed', 'true');
        await press('Control+i');
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
        ).toBeVisible();
      }

      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await selectTrack('zoom');
      await expect(tool('gallery.videoReview.zoomRegionLabel')).toHaveAttribute(
        'aria-keyshortcuts',
        '1'
      );
      await expect(tools.locator('[data-ui="gallery.videoReview.focusAddKey"]')).toHaveCount(0);
      await expect(tools.locator('button[aria-keyshortcuts="6"]')).toHaveCount(0);
      expect(await toolNumbers()).toEqual(['1', '2', '3']);
      await expect.poll(paintedNumbers).toEqual(['1', '2', '3']);
      await press('6');
      await expect(plane).toBeFocused();
      await selectTrack('annotationEffects');
      await expect(tool('gallery.videoReview.focusBorder')).toHaveAttribute(
        'aria-keyshortcuts',
        '3'
      );
      await expect(tool('gallery.videoReview.focusSpotlight')).toHaveAttribute(
        'aria-keyshortcuts',
        '4'
      );
      await selectTrack('zoom');

      if (size.width === 1920) {
        await seek(6);
        await press('1');
        await expect
          .poll(async () => (await persistedReviewContent(page))?.zoom.regions.length)
          .toBe(1);
        const [region] = (await persistedReviewContent(page))!.zoom.regions;
        await seek((region!.start + region!.end) / 2);
        await press('6');
        const marker = dialog.locator('[data-focus-key]:not([data-focus-boundary-mark])');
        await expect(marker).toHaveCount(0);
        const focusInspectorAddKey = inspector.locator(
          '[data-ui="gallery.videoReview.focusInspectorAddKey"]'
        );
        if (!(await focusInspectorAddKey.isVisible())) {
          const pointsTab = inspector.getByRole('tab', {
            name: label('gallery.videoReview.focusPoints'),
            exact: true,
          });
          if (await pointsTab.isVisible()) await pointsTab.click();
        }
        await focusInspectorAddKey.scrollIntoViewIfNeeded();
        await expect(focusInspectorAddKey).toBeEnabled();
        await focusInspectorAddKey.click();
        await expect(marker).toHaveCount(1);
        await marker.click();
        await expect(marker).toHaveAttribute('aria-pressed', 'true');
        await expect(button('gallery.videoReview.selectionInterval')).toBeDisabled();
        const consumed = await plane.evaluate((node) => {
          node.focus();
          const event = new KeyboardEvent('keydown', {
            key: 'i',
            code: 'KeyI',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          });
          node.dispatchEvent(event);
          return event.defaultPrevented;
        });
        expect(consumed).toBe(false);
      }

      await selectTrack(size.width === 1920 ? 'cursorMotion' : 'keyboard');
      await seek(5);
      const keyShortcut = size.width === 1920 ? '4' : '1';
      const addKey = tool('gallery.videoReview.addKeyPress');
      await expect(addKey).toHaveAttribute('aria-keyshortcuts', keyShortcut);
      await expect.poll(paintedNumbers).toEqual(await toolNumbers());
      const chord = inspector.locator('[data-ui="gallery.videoReview.keyboardChord"]');
      const key = chord.getByRole('combobox').first();
      const zoom = dialog.getByRole('slider', {
        name: label('videoEditor.timeline.zoom'),
        exact: true,
      });
      const viewportMenu = dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
      const folded = await viewportMenu.isVisible();
      if (folded) await viewportMenu.click();
      await zoom.focus();
      await page.keyboard.press(keyShortcut);
      await expect(zoom).toBeFocused();
      await expect(chord).toBeHidden();
      if (folded) {
        await page.keyboard.press('Escape');
        await expect(viewportMenu).toBeFocused();
      }
      await press('Control+1');
      await expect(chord).toBeHidden();
      await press('Shift+Digit1');
      await expect(chord).toBeHidden();
      await press(keyShortcut);
      await expect(key).toBeFocused();
      await expect(key).toHaveValue('');
      await press(keyShortcut);
      await expect(plane).toBeFocused();
      await expect(key).toBeVisible();
      await key.fill(keyShortcut);
      await expect(key).toHaveValue(keyShortcut);
      await expect(page.getByRole('listbox')).toBeVisible();
      await key.press('Escape');
      await key.fill('Q');
      await page.getByRole('option', { name: 'Q', exact: true }).click();

      const timeline = async () => (await persistedReviewContent(page))?.interactionTimeline;
      await expect.poll(async () => (await timeline())?.presses.length).toBe(1);
      await press('Control+d');
      await expect
        .poll(async () => (await timeline())?.presses.map((item) => item.keys))
        .toEqual([['Q'], ['Q']]);
      await press('Control+Backspace');
      await expect
        .poll(async () => (await timeline())?.overrides.filter((item) => !item.enabled).length)
        .toBe(1);

      if (size.width === 1920) {
        await selectTrack('annotationEffects');
        await seek(8);
        const addAnnotation = tool('gallery.videoReview.annotationEffectsAdd');
        await expect(addAnnotation).toHaveAttribute('aria-keyshortcuts', '6');
        await expect.poll(paintedNumbers).toEqual(await toolNumbers());
        await press('6');
        const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        const search = drawer.getByRole('searchbox');
        await expect(search).toBeVisible();
        await search.press('1');
        await expect(search).toHaveValue('1');
        await drawer
          .getByRole('button', { name: label('common.actions.cancel'), exact: true })
          .click();
        await expect(drawer).toBeHidden();
        await expect(addAnnotation).toBeFocused();
      }

      const more = button('gallery.videoReview.moreActions');
      await more.focus();
      await page.keyboard.press('ArrowDown');
      const menu = page.getByRole('menu', {
        name: label('gallery.videoReview.moreActions'),
        exact: true,
      });
      await menu
        .getByRole('menuitem', { name: label('gallery.keyboard.title'), exact: true })
        .click();
      const help = dialog.locator('[data-ui="gallery.videoReview.keyboardHelp"]');
      await expect(help).toBeVisible();
      await expect(help).toContainText(/1[–-]9/);
      await expect(help).toContainText(/Ctrl\s*\+\s*D/i);
      if (size.height === 560) {
        expect((await help.boundingBox())!.height).toBeLessThanOrEqual(size.height - 40);
        const commands = help.locator('[data-ui="gallery.videoReview.keyboardCommands"]');
        const top = await commands.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
          return node.scrollTop;
        });
        expect(top).toBeGreaterThan(0);
        await expect(
          help.getByRole('button', { name: label('gallery.preview.copy'), exact: true })
        ).toBeInViewport();
        await expect(
          help.getByRole('button', { name: label('common.actions.close'), exact: true })
        ).toBeInViewport();
      }
      await page.screenshot({ path: info.outputPath('lane-shortcut-help.png'), fullPage: false });
      await help.getByRole('button', { name: label('common.actions.close'), exact: true }).click();
      await expect(help).toBeHidden();
      await expect(more).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width
      );
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
