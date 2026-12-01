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

async function expectStableTabSelection(
  row: Locator,
  select: () => Promise<void>,
  target: Locator
) {
  await target.scrollIntoViewIfNeeded();
  await row.evaluate((node) => {
    const scroll = node.closest('[data-ui="gallery.videoReview.workspaceScroll"]');
    const normalizedLeft = () => scroll?.scrollLeft ?? 0;
    const bounds = () =>
      [...node.querySelectorAll('[role="tab"]')].flatMap((tab) => {
        const { x, y, width, height } = tab.getBoundingClientRect();
        return [x + normalizedLeft(), y, width, height];
      });
    const before = bounds();
    const listener = new AbortController();
    const sampleFrames = () => {
      listener.abort();
      let frame = 0;
      let movement = 0;
      const sample = () => {
        bounds().forEach((value, index) => {
          movement = Math.max(movement, Math.abs(value - before[index]!));
        });
        if (++frame < 12) requestAnimationFrame(sample);
        else node.setAttribute('data-proof-tab-movement', String(movement));
      };
      requestAnimationFrame(sample);
    };
    node.removeAttribute('data-proof-tab-movement');
    node.addEventListener('click', sampleFrames, { signal: listener.signal, capture: true });
    node.addEventListener('keydown', sampleFrames, { signal: listener.signal, capture: true });
  });
  await select();
  await expect(target).toHaveAttribute('aria-selected', 'true');
  await expect(target).toBeFocused();
  await expect(row).toHaveAttribute('data-proof-tab-movement', /.+/);
  expect(Number(await row.getAttribute('data-proof-tab-movement'))).toBeLessThanOrEqual(1);
}

async function expectTrackHeading(
  heading: Locator,
  track: string,
  section: string,
  visibleSection: boolean
) {
  const breadcrumb = heading.locator('[data-ui="gallery.videoReview.trackHeadingSection"]');
  if (visibleSection) {
    await expect(breadcrumb).toBeVisible();
    await expect(breadcrumb).toHaveText(section);
  } else {
    await expect(breadcrumb).toBeHidden();
    await expect(heading).toHaveAccessibleName(track);
  }
}

async function expectConsistentTabFit(
  page: Page,
  inspector: Locator,
  tabs: Locator,
  narrow: number,
  wide: number
) {
  const sizeTo = async (width: number) => {
    const current = (await inspector.boundingBox())!.width;
    if (current !== width) await resizeInspector(page, inspector, width - current);
    await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(width);
    return tabs.evaluate(
      (row) =>
        new Promise<{ layout: string | undefined; widths: number[] }>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve({
                layout: row.dataset['trackLayout'],
                widths: [...row.querySelectorAll('[role="tab"]')].map(
                  (tab) => tab.getBoundingClientRect().width
                ),
              })
            )
          )
        )
    );
  };
  let low = narrow;
  let high = wide;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    await sizeTo(narrow);
    if ((await sizeTo(middle)).layout === 'icons') low = middle;
    else high = middle;
  }
  for (const width of [high - 1, high, high + 1]) {
    await sizeTo(narrow);
    const fromNarrow = await sizeTo(width);
    await sizeTo(wide);
    const fromWide = await sizeTo(width);
    expect(fromWide, `track tab fit at ${width}px`).toEqual(fromNarrow);
  }
  await sizeTo(wide);
}

for (const { width, height, theme, motion } of variants) {
  test(`Track and Style tabs stay in place at ${width}×${height}`, async ({ page }, info) => {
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
        { modeChoice: 'advanced' }
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();

      const editor = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const inspector = editor.locator('[data-ui="gallery.videoReview.inspector"]');
      const track = (name: string) =>
        editor.locator(`[data-review-header-track="${name}"] [data-review-track-select]`);
      const main = inspector
        .locator('[data-ui="gallery.videoReview.trackWorkspace"]')
        .getByRole('tablist')
        .first();
      const heading = inspector.getByRole('heading', { level: 2 }).first();
      await track('source').click();
      const initialWidth = (await inspector.boundingBox())!.width;
      if (width === 1920) {
        await resizeInspector(page, inspector, 565 - initialWidth);
        await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(565);
      }
      const list = main.getByRole('tab', { name: 'Track', exact: true });
      const canvas = main.getByRole('tab', { name: 'Canvas', exact: true });
      const style = main.getByRole('tab', { name: 'Style', exact: true });
      await expect(main.getByRole('tab')).toHaveCount(6);
      await expect(list).toHaveAttribute('aria-selected', 'true');
      await expectStableTabSelection(main, () => canvas.click(), canvas);
      await expectTrackHeading(heading, 'Original video', 'Canvas', width !== 1920);
      await expectStableTabSelection(main, () => canvas.press('ArrowRight'), style);
      await expectTrackHeading(heading, 'Original video', 'Style', width !== 1920);

      const nested = inspector
        .locator('[data-ui="gallery.videoReview.sourceStyleInspector"]')
        .getByRole('tablist');
      const background = nested.getByRole('tab', { name: 'Background', exact: true });
      const header = nested.getByRole('tab', { name: 'Header', exact: true });
      const filter = nested.getByRole('tab', { name: 'Filter', exact: true });
      await expect(background).toHaveAttribute('aria-selected', 'true');
      await expectStableTabSelection(nested, () => header.click(), header);
      await expectStableTabSelection(nested, () => header.press('End'), filter);
      await expectTrackHeading(heading, 'Original video', 'Style', width !== 1920);
      if (width === 1920) {
        const scroll = inspector.getByRole('tabpanel', { name: 'Style', exact: true });
        const contentWidth = () =>
          scroll.evaluate((node) => {
            const style = getComputedStyle(node);
            return (
              node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            );
          });
        for (const target of [523, 524, 525]) {
          await resizeInspector(page, inspector, target - (await contentWidth()));
          await expect.poll(contentWidth).toBe(target);
          await expectStableTabSelection(nested, () => background.click(), background);
          await expectStableTabSelection(nested, () => background.press('End'), filter);
        }
        const wideWidth = (await inspector.boundingBox())!.width;
        await resizeInspector(page, inspector, initialWidth - wideWidth);
        await expectTrackHeading(heading, 'Original video', 'Style', true);
        await resizeInspector(page, inspector, wideWidth - initialWidth);
        await expectTrackHeading(heading, 'Original video', 'Style', false);
        const presentation = main.getByRole('tab', { name: 'Beginning and ending', exact: true });
        await expectStableTabSelection(main, () => presentation.click(), presentation);
        await expectTrackHeading(heading, 'Original video', 'Beginning and ending', true);
        await expectStableTabSelection(main, () => presentation.press('ArrowLeft'), style);
        await expectTrackHeading(heading, 'Original video', 'Style', false);
        await expectConsistentTabFit(page, inspector, main, initialWidth, wideWidth);
      }
      await page.screenshot({
        path: info.outputPath('source-style-navigation.png'),
        fullPage: false,
      });

      await track('cursorMotion').click();
      const appearance = main.getByRole('tab', { name: 'Appearance', exact: true });
      const path = main.getByRole('tab', { name: 'Cursor focus path', exact: true });
      await expect(main.getByRole('tab')).toHaveCount(3);
      await expectStableTabSelection(main, () => appearance.click(), appearance);
      await expectStableTabSelection(main, () => appearance.press('End'), path);
      await expectTrackHeading(heading, 'Cursor', 'Cursor focus path', false);
      await page.screenshot({ path: info.outputPath('cursor-navigation.png'), fullPage: false });

      await track('music').click();
      const volume = main.getByRole('tab', { name: 'Volume', exact: true });
      await expect(main.getByRole('tab')).toHaveCount(2);
      await expectStableTabSelection(main, () => volume.click(), volume);
      await expectTrackHeading(heading, 'Music', 'Volume', false);
      await page.screenshot({ path: info.outputPath('music-navigation.png'), fullPage: false });

      await track('source').click();
      await expect(style).toHaveAttribute('aria-selected', 'true');
      await expectStableTabSelection(main, () => style.press('Home'), list);
      await expectTrackHeading(heading, 'Original video', 'Track', width !== 1920);
      await track('keyboard').click();
      await expect(main).toHaveCount(0);
      await expect(heading).toHaveText('Keyboard');
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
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
        { modeChoice: 'advanced' }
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
        await expect(inspector.locator('[role="tablist"][data-variant="track"]')).toHaveAttribute(
          'data-track-layout',
          'icons'
        );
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
        const hiddenTabs = inspector.locator('[role="tablist"][data-variant="track"]');
        await hiddenTabs.evaluate((row) => {
          const workspace = row.closest('[hidden]')!;
          const shell = row.closest('[data-ui="gallery.videoReview.inspector"]')!;
          const observer = new MutationObserver(() => {
            if (workspace.hasAttribute('hidden')) return;
            observer.disconnect();
            const section = shell.querySelector(
              '[data-ui="gallery.videoReview.trackHeadingSection"]'
            );
            row.setAttribute(
              'data-proof-first-restored-layout',
              row.getAttribute('data-track-layout')!
            );
            row.setAttribute('data-proof-first-restored-section', section?.textContent ?? '');
          });
          observer.observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
        });
      }
      await back.press(motion === 'reduce' ? 'Escape' : 'Enter');
      await expect(search).toHaveValue('transition');
      await expect(checkbox).toBeChecked();
      await expect(item).toBeFocused();
      await expect(item).toBeInViewport();
      if (width === 1920) {
        const tabs = inspector.locator('[role="tablist"][data-variant="track"]');
        await expect(tabs).toHaveAttribute('data-proof-first-restored-layout', 'labels');
        await expect(tabs).toHaveAttribute('data-proof-first-restored-section', '');
      }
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
