import { expect, test, type Locator, type Page } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { startHostServer } from '../support/host-server';
import { seedReviewHistory, seedReviewVideo } from '../support/quick-editor-media-fixture';

const variants = [
  { width: 1280, height: 560, theme: 'light', motion: 'no-preference' },
  { width: 1920, height: 900, theme: 'dark', motion: 'no-preference' },
  { width: 1024, height: 560, theme: 'dark', motion: 'reduce' },
] as const;

async function expectImmediateHover(page: Page, row: Locator) {
  await page.mouse.move(0, 0);
  await row.evaluate((node) => {
    const resting = getComputedStyle(node).backgroundColor;
    node.addEventListener(
      'pointerenter',
      () => {
        requestAnimationFrame(() => {
          const changed = getComputedStyle(node).backgroundColor !== resting;
          node.setAttribute(
            'data-proof-hover',
            String(changed && node.getAnimations().length === 0)
          );
        });
      },
      { once: true }
    );
  });
  await row.hover();
  await expect.soft(row).toHaveAttribute('data-proof-hover', 'true');
}

async function resizeInspector(page: Page, inspector: Locator, change: number) {
  const handle = (await inspector
    .locator('[data-ui="gallery.videoReview.resizeInspector"]')
    .boundingBox())!;
  // Its existing hit target straddles the seam and can be grabbed from the canvas side.
  const x = handle.x + 2;
  const y = handle.y + 12;
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-review-panel-resize'),
      { x, y }
    )
  ).toBe('inspector');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - change, y);
  await page.mouse.up();
}

for (const { width, height, theme, motion } of variants) {
  test(`Track list opens and returns from item settings at ${width}×${height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: motion });
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        false,
        undefined,
        undefined,
        { modeChoice: width === 1280 ? 'basic' : 'advanced' }
      );
      if (width === 1920) await seedReviewHistory(page, true, 35, 0.11);
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();

      const editor = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const track = (name: string) =>
        editor.locator(`[data-review-header-track="${name}"] [data-review-track-select]`);
      const inspector = editor.locator('[data-ui="gallery.videoReview.inspector"]');
      const ruler = editor.locator('[data-ui="gallery.videoReview.ruler"]');
      await track('source').click();
      if (width === 1920) {
        const bounds = (await inspector.boundingBox())!;
        await resizeInspector(page, inspector, 565 - bounds.width);
        await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(565);
      }
      const rulerBox = (await ruler.boundingBox())!;
      await page.mouse.click(rulerBox.x + rulerBox.width / 4, rulerBox.y + 12);
      await editor.getByRole('button', { name: 'Transition', exact: true }).click();
      if (width === 1280) {
        // The saved project starts on the default Track list without a lane click.
        await expect(page).toHaveURL(/mediaId=recording%3Aquick-project%3A/);
        await expect(editor.getByRole('button', { name: 'Autosave: Saved' })).toBeVisible();
        await page.reload();
      } else {
        await track('source').click();
      }
      await inspector.evaluate((node) => {
        const workspace = node.closest('[data-ui="gallery.videoReview.workspace"]')!;
        const scrollHost = workspace.closest('[data-ui="gallery.videoReview.workspaceScroll"]')!;
        node.addEventListener('animationstart', (event) => {
          if (!event.animationName.startsWith('review-inspector-nav-')) return;
          node.dataset['proofMotion'] = [node.dataset['proofMotion'], event.animationName]
            .filter(Boolean)
            .join(' ');
          const surface = event.target;
          const sampleFrame = () => {
            const overflow = Math.max(
              Number(node.dataset['proofOverflow'] ?? '0'),
              workspace.scrollWidth - workspace.clientWidth,
              scrollHost.scrollWidth - scrollHost.clientWidth
            );
            node.dataset['proofOverflow'] = String(overflow);
            if (surface instanceof HTMLElement && surface.hasAttribute('data-nav-transition'))
              requestAnimationFrame(sampleFrame);
          };
          sampleFrame();
        });
      });
      const drawerMotion = () => inspector.getAttribute('data-proof-motion');

      const items = inspector.locator('[data-ui="gallery.videoReview.trackItems"]:visible');
      const source = items.locator('[data-track-item="source"]');
      await expect(source).toContainText('beta-v1.webm');
      await expect(source.getByRole('button')).toHaveCount(0);
      const search = items.getByRole('searchbox');
      await search.fill('transition');
      const item = items.getByRole('button', { name: /Transition/ });
      const checkbox = items.getByRole('checkbox', { name: /Select item Transition/ });
      await expect(item.locator('svg.lucide-chevron-right')).toBeVisible();
      if (width === 1280) await expectImmediateHover(page, items.locator('li[data-track-item]'));
      await checkbox.check();
      await expect(item).toBeVisible();
      await page.screenshot({ path: info.outputPath('track-list.png'), fullPage: false });

      await item.press('Enter');
      const back = inspector.getByRole('button', { name: 'Original video', exact: true });
      await expect(items).toBeHidden();
      await expect(back).toBeFocused();
      if (motion === 'no-preference') {
        await expect.poll(drawerMotion).toBe('review-inspector-nav-forward');
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
      }
      await page.screenshot({ path: info.outputPath('track-settings.png'), fullPage: false });
      if (width === 1280) {
        const preset = inspector
          .locator('[data-ui="gallery.videoReview.cutTransition"]')
          .getByRole('button', { name: 'Transition', exact: true });
        await preset.click();
        const drawer = inspector.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        await expect(drawer).toBeVisible();
        await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(drawer).toBeHidden();
        await expect(preset).toBeFocused();
      }
      if (width === 1920) {
        const settings = inspector.locator('.review-inspector-scroll:visible');
        const contentWidth = () =>
          settings.evaluate((node) => {
            const style = getComputedStyle(node);
            return (
              node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            );
          });
        for (const target of [523, 524, 525]) {
          await resizeInspector(page, inspector, target - (await contentWidth()));
          await expect.poll(contentWidth).toBe(target);
          await expect(back).toBeInViewport();
        }
      }
      await back.press(motion === 'reduce' ? 'Escape' : 'Enter');
      await expect(search).toHaveValue('transition');
      await expect(checkbox).toBeChecked();
      await expect(item).toBeFocused();
      await expect(item).toBeInViewport();
      if (motion === 'reduce') {
        expect(await drawerMotion()).toBeNull();
      } else {
        await expect
          .poll(drawerMotion)
          .toBe('review-inspector-nav-forward review-inspector-nav-back');
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
      }
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);

      if (width === 1280) {
        const previousMotion = await drawerMotion();
        await editor.locator('[data-edit-kind="transition"]').click();
        await expect(back).toBeVisible();
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
        await back.click();
        await expect(item).toBeVisible();
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
        expect(await drawerMotion()).toBe(previousMotion);

        await item.click();
        await expect(back).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(item).toBeFocused();
        await expect(search).toHaveValue('transition');
      }

      if (width === 1920) {
        await track('mouse').click();
        const history = inspector.locator('[data-ui="gallery.videoReview.actionHistory"]:visible');
        const historySearch = history.getByRole('searchbox');
        await historySearch.fill('save recording');
        const historyRow = history.locator('.review-history-row button').nth(16);
        await historyRow.scrollIntoViewIfNeeded();
        await expectImmediateHover(page, historyRow.locator('xpath=..'));
        const results = history.locator('.review-history-results');
        const scrollTop = await results.evaluate((node) => node.scrollTop);
        expect(scrollTop).toBeGreaterThan(0);
        await expect(historyRow.locator('svg.lucide-chevron-right')).toBeVisible();
        await historyRow.press('Enter');
        await expect(
          inspector.locator('[data-ui="gallery.videoReview.actionProperties"]')
        ).toBeVisible();
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
        const beforePreview = await drawerMotion();
        const previewTrigger = editor.getByRole('button', {
          name: 'Preview settings',
          exact: true,
        });
        const preview = inspector.locator('[data-ui="gallery.videoReview.previewInspector"]');
        await previewTrigger.click();
        await expect(preview).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(previewTrigger).toBeFocused();
        await expect(preview).toBeHidden();
        expect(await drawerMotion()).toBe(beforePreview);
        await inspector.getByRole('button', { name: 'Mouse', exact: true }).click();
        await expect(historySearch).toHaveValue('save recording');
        await expect(historyRow).toBeFocused();
        await expect(historyRow).toBeInViewport();
        expect(await results.evaluate((node) => node.scrollTop)).toBe(scrollTop);
        await expect.poll(drawerMotion).toBe(`${beforePreview} review-inspector-nav-back`);
        await expect(inspector.locator('[data-nav-transition]')).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath('recorded-list-return.png'),
          fullPage: false,
        });
      }
      if (motion === 'no-preference') {
        expect(Number(await inspector.getAttribute('data-proof-overflow'))).toBeLessThanOrEqual(1);
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
