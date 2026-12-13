import { checkLocalWindowIcon, checkRenderedWindowIcon } from '../support/window-header-local-icon';
import { writeFile } from 'node:fs/promises';
import { checkInspectorUtility, checkInspectorLabels } from '../support/inspector-utilities';
import { createVideoProjectMotionRegion } from '../../../../apps/extension/src/features/video/project/motion';
import { expect } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { test } from '../support/extension-fixture';
import { applyHarnessBootstrap, VIDEO_EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { createVideoClipFromAsset } from '../../../../apps/extension/src/features/video/project/factories/clip';
import {
  VideoProjectAssetType,
  VideoTrackKind,
} from '../../../../apps/extension/src/features/video/project/types';
import {
  createVideoProjectAsset,
  createVideoProjectTrack,
} from '../../../../apps/extension/src/features/video/project/factories/creation';
import { createEmptyVideoProject } from '../../../../apps/extension/src/features/video/project/factories/creation';
import { createVideoProjectFromMultiSourceRecording } from '../../../../apps/extension/src/features/video/project/factories/multi-source-recording';
import { createTextClip } from '../../../../apps/extension/src/features/video/project/factories/overlay-clip';

async function checkInspectorScroll(page: Page, panel: Locator, info: TestInfo) {
  const categories = panel.locator('[data-ui="video-editor.inspector.categories"]');
  const rail = categories.locator(':scope > nav');
  const settings = categories.getByRole('tabpanel');
  const header = page.locator('[data-ui="video-editor.inspector.presentation-toggle"]');
  await page.evaluate(() => document.fonts.ready);
  await expect(settings).toHaveCSS('overflow-y', 'auto');
  const bodyBox = (await panel.locator('[data-ui="video-editor.inspector.body"]').boundingBox())!;
  const buttonBox = (await rail.getByRole('tab').first().boundingBox())!;
  expect(buttonBox.x).toBeGreaterThanOrEqual(bodyBox.x);
  const railGeometry = await rail.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return {
      left: box.left + node.clientLeft,
      right: box.left + node.clientLeft + node.clientWidth,
      clippingLeft: (() => {
        let left = box.left;
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowX !== 'visible')
            left = Math.max(left, parent.getBoundingClientRect().left + parent.clientLeft);
        }
        return left;
      })(),
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
      buttons: [...node.querySelectorAll('button')].map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          name: button.getAttribute('aria-label') ?? '',
          top: rect.top,
          left: rect.left,
          right: rect.right,
          width: rect.width,
        };
      }),
    };
  });
  await writeFile(
    info.outputPath('category-rail-geometry.json'),
    JSON.stringify(railGeometry, null, 2)
  );
  expect(railGeometry.scrollWidth).toBe(railGeometry.clientWidth);
  for (const button of railGeometry.buttons) {
    expect(button.left, button.name).toBeGreaterThanOrEqual(railGeometry.clippingLeft + 4);
    expect(button.right, button.name).toBeLessThanOrEqual(railGeometry.right - 4);
    expect(button.width, button.name).toBeGreaterThanOrEqual(28);
    expect(button.top, button.name).toBeCloseTo(railGeometry.buttons[0]!.top, 0);
  }
  const railBox = (await rail.boundingBox())!;
  const headerBox = (await header.boundingBox())!;
  const bounds = (await settings.boundingBox())!;
  const canScroll = await settings.evaluate((node) => node.scrollHeight > node.clientHeight);
  if (page.viewportSize()!.height === 560) expect(canScroll).toBe(true);
  if (canScroll) {
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => settings.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect((await rail.boundingBox())!.y).toBeCloseTo(railBox.y, 0);
    expect((await header.boundingBox())!.y).toBeCloseTo(headerBox.y, 0);
    expect(await panel.evaluate((node) => node.scrollTop)).toBe(0);
    await expect(settings.getByRole('button').last()).toBeInViewport();
    await page.screenshot({
      path: info.outputPath('inspector-settings-scrolled.png'),
      fullPage: false,
    });
  }
  const first = rail.getByRole('tab').first();
  await first.focus();
  await first.press('End');
  await expect(rail.getByRole('tab').last()).toBeFocused();
  await expect(rail.getByRole('tab').last()).toBeInViewport();
  expect((await header.boundingBox())!.y).toBeCloseTo(headerBox.y, 0);
  await rail.getByRole('tab').last().press('Home');
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
}

async function checkInspectorHeadingFont(page: Page) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-ui="shared.categorized-inspector.section-heading"] > span',
    });
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(
      fonts.some(
        (font) => font.isCustomFont && font.familyName === 'Golos UI VF' && font.glyphCount > 0
      )
    ).toBe(true);
  } finally {
    await session.detach();
  }
}

for (const locale of ['ru', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`video inspector presentation ${locale} ${theme}`, async ({ page, hostOrigin }, info) => {
      await page.emulateMedia({ colorScheme: theme });
      const project = createEmptyVideoProject('Inspector');
      const clip = createTextClip(project.tracks[0]!.id, project.width, project.height, 0);
      const secondClip = createTextClip(project.tracks[0]!.id, project.width, project.height, 6);
      project.clips.push(clip, secondClip);
      const motion = createVideoProjectMotionRegion(project, 0);
      project.motionRegions = [motion];
      await applyHarnessBootstrap(page, {
        apiBehavior: { runtimeFallback: 'typed-success' },
        videoProjects: [project],
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.addInitScript(
        (value) => localStorage.setItem('sniptale-locale-preference', value),
        locale
      );
      await page.setViewportSize({ ...PRIMARY_BROWSER_VIEWPORTS[theme === 'dark' ? 0 : 1].size });
      await page.goto(
        `${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}&theme=${theme}`
      );
      await page.locator(`[data-project-timeline-clip="${clip.id}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const panel = page.locator('[data-ui="video-editor.inspector.content"]');
      await page.locator('[data-ui="video-editor.floating.context-inspector"]').evaluate((node) => {
        (node as HTMLElement).style.width = '320px';
      });
      const categories = panel.locator('[data-ui="video-editor.inspector.categories"]');
      await categories
        .getByRole('tab', {
          name: translate('videoEditor.sidebar.inspectorGroupStyle', locale),
          exact: true,
        })
        .click();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: info.outputPath('inspector-categories.png'), fullPage: false });
      await checkInspectorScroll(page, panel, info);
      const active = categories.locator('nav button[aria-selected="true"]');
      await expect
        .poll(() =>
          active.evaluate((node) => {
            const style = getComputedStyle(node);
            const probe = document.createElement('span');
            probe.style.backgroundColor = 'var(--sniptale-color-surface-panel)';
            probe.style.color = 'var(--sniptale-color-text-primary-strong)';
            node.append(probe);
            const expected = getComputedStyle(probe);
            const matches =
              style.backgroundColor === expected.backgroundColor && style.color === expected.color;
            probe.remove();
            return matches;
          })
        )
        .toBe(true);
      await checkInspectorHeadingFont(page);
      const activeName = await active.getAttribute('aria-label');
      await categories.locator('nav button[aria-selected="false"]').first().hover();
      await expect(active).toHaveAttribute('aria-label', activeName!);
      const headings = categories.locator(
        '[data-ui="shared.categorized-inspector.section-heading"]'
      );
      await expect(headings).toHaveCSS('font-size', '14px');
      await expect(headings).toHaveCSS('text-transform', 'none');
      const top = (await headings.boundingBox())!.y;
      for (const button of await categories.locator('nav button').all()) {
        await button.click();
        expect((await headings.boundingBox())!.y).toBeCloseTo(top, 0);
        await checkInspectorLabels(panel);
      }
      await checkInspectorUtility(
        page,
        page.locator('[data-ui="video-editor.inspector.presentation-toggle"]'),
        '4px',
        'secondary'
      );
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      await expect(panel.locator('[data-presentation="all"]')).toBeVisible();
      await checkInspectorUtility(
        page,
        page.locator('[data-ui="video-editor.inspector.presentation-toggle"]'),
        '4px',
        'secondary'
      );
      await checkInspectorUtility(
        page,
        page.locator('[data-ui="video-editor.inspector.close"]'),
        '4px',
        'secondary'
      );
      const height = page.locator('[data-ui="video-editor.inspector.dock-toggle"]');
      await height.click();
      await checkInspectorUtility(page, height, '4px', 'secondary');
      await height.click();
      await page.screenshot({ path: info.outputPath('inspector-utilities.png'), fullPage: false });
      const section = panel.locator('[data-presentation="all"] > section').first();
      const disclosure = section.locator(':scope > details');
      const summary = disclosure.locator(':scope > summary');
      await expect(disclosure).toHaveAttribute('open', '');
      await expect(summary).toHaveCSS('font-size', '14px');
      await expect(summary).toHaveCSS('font-weight', '500');
      await expect(disclosure).toHaveCSS('border-top-width', '0px');
      await expect(summary).toHaveCSS('min-height', '32px');
      const draft = section.getByRole('textbox').first();
      await draft.fill('Draft survives collapse');
      await summary.click();
      await expect(disclosure).not.toHaveAttribute('open', '');
      await expect(draft).toBeHidden();
      await summary.press('Enter');
      await expect(draft).toBeVisible();
      await expect(draft).toHaveValue('Draft survives collapse');
      const numeric = panel.locator('[data-ui="shared.ui.compact-inspector.numeric-row"]').first();
      const input = numeric.getByRole('textbox');
      await input.click();
      await expect(
        numeric.locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
      ).toHaveAttribute('data-focus-appearance', 'accent-box');
      await input.press('Enter');
      const segment = panel
        .locator(
          '[data-ui="shared.ui.compact-inspector.segmented-row"] button[aria-pressed="true"]'
        )
        .first();
      await segment.hover();
      await expect
        .poll(() => segment.evaluate((node) => getComputedStyle(node, '::before').backgroundColor))
        .not.toBe('rgba(0, 0, 0, 0)');
      await expect(segment).toHaveCSS('box-shadow', 'none');
      const color = panel.locator('[data-ui="shared.ui.color-selector.trigger"]').first();
      await expect(color).toHaveAttribute('data-variant', 'swatch');
      await color.scrollIntoViewIfNeeded();
      await expect(color).toContainText('#');
      await color.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').click();
      const palette = page.locator('[data-ui="shared.ui.color-selector.picker"]');
      await expect(palette).toBeVisible();
      await page.screenshot({
        path: info.outputPath('inspector-color-picker.png'),
        fullPage: false,
      });
      await page.keyboard.press('Escape');
      await expect(palette).toHaveCount(0);
      const animation = panel.locator('[data-section="animation"]');
      const animationHeading = animation.locator(':scope > details > summary');
      const animationField = animation
        .locator('[data-ui="shared.ui.compact-inspector.numeric-row"]')
        .first();
      await animationField.scrollIntoViewIfNeeded();
      const headingBox = (await animationHeading.boundingBox())!;
      const fieldBox = (await animationField.boundingBox())!;
      expect(fieldBox.y - headingBox.y - headingBox.height).toBeLessThanOrEqual(9);
      for (const width of [420, 359, 360, 361, 280]) {
        await page
          .locator('[data-ui="video-editor.floating.context-inspector"]')
          .evaluate((node, size) => {
            (node as HTMLElement).style.width = `${size}px`;
          }, width);
        await expect
          .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath(`inspector-${width}.png`), fullPage: false });
      }
      await page.locator('[data-ui="video-editor.viewer.scene"]').click();
      const paint = panel.locator('[data-ui="shared.ui.paint-selector"]').first();
      await expect(paint).toHaveAttribute('data-trigger-variant', 'swatch');
      const paintButton = paint.locator('[data-ui="shared.ui.paint-selector.trigger"]');
      await expect(
        paint.locator('[data-ui="shared.ui.color-selector.value-trigger"]')
      ).toContainText('#');
      await expect(paintButton.locator('[data-ui="shared.ui.paint-selector.preview"]')).toHaveCount(
        1
      );
      await expect(paintButton).toHaveCSS('border-top-width', '0px');
      await paintButton.click();
      await expect(page.locator('[data-ui="shared.ui.paint-selector.popup"]')).toBeVisible();
      await paintButton.click();
      await expect(page.locator('[data-ui="shared.ui.paint-selector.popup"]')).toHaveCount(0);
      await page.locator(`[data-timeline-effect-segment="${motion.id}"]`).click();
      const remove = panel.locator('[data-inspector-tone="danger"]').last();
      await page.mouse.move(0, 0);
      await expect(remove).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(remove).toHaveCSS('justify-content', 'flex-start');
      await remove.hover();
      await expect(remove).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await info.attach('motion-inspector', {
        body: await panel.screenshot(),
        contentType: 'image/png',
      });
      await page.locator('[data-ui="video-editor.timeline.track-select"]').first().click();
      await expect(panel.locator('[data-section="general"]')).toBeVisible();
      await expect(panel.locator('[data-section="display"]')).toBeVisible();
      await expect(panel.locator('[data-section="display"] details details')).toHaveCount(0);
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      await expect(panel.locator('nav button')).toHaveCount(2);
      await panel.locator('nav button').nth(1).click();
      await expect(panel.locator('[data-ui="video-editor.inspector.track-layout"]')).toBeVisible();
      await info.attach('track-inspector', {
        body: await panel.screenshot(),
        contentType: 'image/png',
      });
      await page.locator(`[data-project-timeline-clip="${clip.id}"]`).click();
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      const remembered = panel.locator('[data-presentation="all"] > section > details').first();
      await remembered.locator(':scope > summary').click();
      await expect(remembered).not.toHaveAttribute('open', '');
      await page.locator('[data-ui="video-editor.viewer.scene"]').click();
      await expect(
        panel.locator('[data-presentation="all"] > section > details').first()
      ).toHaveAttribute('open', '');
      await page.locator(`[data-project-timeline-clip="${secondClip.id}"]`).click();
      await expect(remembered).not.toHaveAttribute('open', '');
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      await expect(remembered).not.toHaveAttribute('open', '');
    });
  }
}

for (const locale of ['ru', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`video camera inspector narrow geometry ${locale} ${theme}`, async ({
      page,
      hostOrigin,
    }, info) => {
      const project = createVideoProjectFromMultiSourceRecording({
        name: 'Camera inspector',
        videos: [
          {
            duration: 12,
            filename: 'screen.webm',
            height: 1080,
            mimeType: 'video/webm',
            recordingId: 'screen',
            size: 1024,
            width: 1920,
          },
        ],
        webcamVideo: {
          duration: 12,
          filename: 'camera.webm',
          height: 720,
          mimeType: 'video/webm',
          recordingId: 'camera',
          size: 512,
          width: 1280,
        },
      });
      const track = project.tracks.find((item) => item.role === 'CAMERA')!;
      const clip = project.clips.find((item) => item.trackId === track.id)!;
      await page.emulateMedia({ colorScheme: theme });
      await applyHarnessBootstrap(page, {
        apiBehavior: { runtimeFallback: 'typed-success' },
        videoProjects: [project],
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.addInitScript(
        (value) => localStorage.setItem('sniptale-locale-preference', value),
        locale
      );
      await page.setViewportSize({ width: 1600, height: 1000 });
      await page.goto(`${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
      await page.locator(`[data-project-timeline-clip="${clip.id}"]`).click();
      const panel = page.locator('[data-ui="video-editor.inspector.content"]');
      const controls = panel.locator('[data-ui="video-editor.camera-placement-controls"]');
      await expect(controls).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(
        controls.locator('[data-ui="video-editor.camera-layout-fullframe"]')
      ).toHaveAttribute('aria-label', locale === 'ru' ? 'На весь кадр' : 'Full frame');
      const nested = panel.locator('[data-ui="video-editor.inspector.disclosure"]').first();
      const nestedHeading = nested.locator(':scope > summary');
      await expect(nested).not.toHaveAttribute('open', '');
      await expect(nestedHeading).toHaveCSS('font-weight', '500');
      await expect(nestedHeading).toHaveCSS('font-size', '13px');
      await expect(nestedHeading).toHaveCSS('min-height', '32px');
      await expect(nestedHeading).toHaveCSS('padding-inline-start', '8px');
      await expect(nestedHeading).toHaveCSS('padding-inline-end', '8px');
      await expect(nested).toHaveCSS('border-top-width', '0px');
      await nestedHeading.hover();
      await expect(nestedHeading).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const textBox = (await nestedHeading.locator('h4').boundingBox())!;
      const iconBox = (await nestedHeading.locator('svg').last().boundingBox())!;
      expect(
        Math.abs(textBox.y + textBox.height / 2 - iconBox.y - iconBox.height / 2)
      ).toBeLessThanOrEqual(1);
      await nestedHeading.press('Space');
      await expect(nested).toHaveAttribute('open', '');
      await nestedHeading.click();
      await expect(nested).not.toHaveAttribute('open', '');
      for (const width of [420, 280]) {
        await page
          .locator('[data-ui="video-editor.floating.context-inspector"]')
          .evaluate((node, size) => {
            (node as HTMLElement).style.width = `${size}px`;
          }, width);
        await expect
          .poll(() =>
            controls.evaluate((node) => {
              const bounds = node.getBoundingClientRect();
              return Math.max(
                ...[...node.querySelectorAll('button')].map(
                  (button) => button.getBoundingClientRect().right - bounds.right
                )
              );
            })
          )
          .toBeLessThanOrEqual(1);
        await info.attach(`camera-${width}`, {
          body: await panel.screenshot(),
          contentType: 'image/png',
        });
      }
      const full = controls.locator('[data-ui="video-editor.camera-layout-fullframe"]');
      await full.click();
      await expect(full).toHaveAttribute('aria-pressed', 'true');
      await full.hover();
      await expect(full).toHaveCSS('box-shadow', 'none');
      await panel
        .getByRole('navigation')
        .getByRole('button', {
          name: locale === 'ru' ? 'Стиль' : 'Style',
          exact: true,
        })
        .click();
      for (const width of [420, 380, 360, 340, 320, 280]) {
        await page
          .locator('[data-ui="video-editor.floating.context-inspector"]')
          .evaluate((node, size) => {
            (node as HTMLElement).style.width = `${size}px`;
          }, width);
        await checkInspectorLabels(panel);
        await panel.screenshot({ path: info.outputPath(`camera-style-${width}.png`) });
      }
    });
  }
}

for (const viewport of [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
  { width: 1100, height: 560 },
]) {
  test(`video window header controls ${viewport.width}x${viewport.height}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'dark' });
    const project = createEmptyVideoProject('Window header proof');
    const asset = createVideoProjectAsset(
      'Landscape',
      VideoProjectAssetType.IMAGE,
      { kind: 'recording', recordingId: 'header-image' },
      {
        width: 1280,
        height: 720,
        duration: 5,
        mimeType: 'image/svg+xml',
        size: 200,
        hasAudio: false,
        audioPeaks: null,
      }
    );
    project.assets.push(asset);
    const first = createVideoClipFromAsset(
      project.tracks[0]!.id,
      asset,
      project.width,
      project.height
    );
    const second = createVideoClipFromAsset(
      project.tracks[0]!.id,
      asset,
      project.width,
      project.height,
      6
    );
    project.clips.push(first, second);
    await applyHarnessBootstrap(page, {
      apiBehavior: { runtimeFallback: 'typed-success' },
      videoProjects: [project],
      recordings: [
        {
          id: 'header-image',
          filename: 'landscape.svg',
          mimeType: 'image/svg+xml',
          bytes:
            '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#286b8a"/><circle cx="640" cy="360" r="160" fill="#edc777"/></svg>',
        },
      ],
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}&theme=dark`);
    await page.locator(`[data-project-timeline-clip="${first.id}"]`).click();
    const settings = page.locator('[data-ui="window-header-settings"]');
    await expect(settings).toBeVisible();
    const expectHeaderValue = async (label: string, value: string) => {
      const select = settings.getByRole('button', { name: label, exact: true });
      if (await select.count()) await expect(select).toHaveText(value);
      else
        await expect(settings.getByRole('button', { name: value, exact: true })).toHaveAttribute(
          'aria-pressed',
          'true'
        );
    };
    const chooseHeaderValue = async (label: string, value: string) => {
      const select = settings.getByRole('button', { name: label, exact: true });
      if (await select.count()) {
        await select.click();
        await page.getByRole('option', { name: value, exact: true }).click();
      } else await settings.getByRole('button', { name: value, exact: true }).click();
      await expectHeaderValue(label, value);
    };
    await expectHeaderValue('Type', 'Off');
    await chooseHeaderValue('Type', 'Browser');
    const segmentGeometry = await settings.getByRole('button').evaluateAll((buttons) =>
      buttons
        .filter((button) =>
          ['Windows', 'macOS', 'Linux', 'Light', 'Dark'].includes(button.textContent ?? '')
        )
        .map((button) => {
          const css = getComputedStyle(button);
          return {
            label: button.textContent,
            dropdown: button.getAttribute('aria-haspopup') === 'listbox',
            height: button.getBoundingClientRect().height,
            paddingTop: css.paddingTop,
            paddingBottom: css.paddingBottom,
            lineHeight: css.lineHeight,
            fontSize: css.fontSize,
            minHeight: css.minHeight,
          };
        })
    );
    await writeFile(
      info.outputPath('window-header-segment-geometry.json'),
      JSON.stringify(segmentGeometry, null, 2)
    );
    const styleDropdown = settings.getByRole('button', { name: 'Style', exact: true });
    expect(segmentGeometry).toHaveLength((await styleDropdown.count()) ? 3 : 5);
    for (const geometry of segmentGeometry) {
      expect(geometry.height).toBe(32);
      expect(geometry.minHeight).toBe('32px');
      expect(geometry.lineHeight).toBe('18px');
      expect(geometry.fontSize).toBe('13px');
      expect(geometry.paddingTop).toBe(geometry.paddingBottom);
    }

    await settings
      .getByRole('textbox', { name: 'Tab title', exact: true })
      .fill('Full editor browser');
    await settings
      .getByRole('textbox', { name: 'Website address', exact: true })
      .fill('example.com');
    await expect(
      settings.getByRole('button', { name: 'Use website icon', exact: true })
    ).toHaveAttribute('aria-pressed', 'false');
    await chooseHeaderValue('Style', 'macOS');
    await settings.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(settings.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await settings
      .getByRole('textbox', { name: 'Website address', exact: true })
      .scrollIntoViewIfNeeded();
    await checkLocalWindowIcon(page, settings, 'en');
    await checkRenderedWindowIcon(
      page,
      page.locator('[data-preview-stage-canvas]'),
      info.outputPath('full-icon-detail.png')
    );
    await page.screenshot({ path: info.outputPath('window-header-browser.png'), fullPage: false });
    await page.locator(`[data-project-timeline-clip="${second.id}"]`).click();
    await expectHeaderValue('Type', 'Off');
    await page.locator(`[data-project-timeline-clip="${first.id}"]`).click();
    await expect(settings.getByRole('textbox', { name: 'Tab title', exact: true })).toHaveValue(
      'Full editor browser'
    );
    await expect(
      settings.getByRole('button', { name: 'Upload icon from computer', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await chooseHeaderValue('Type', 'Application');
    await expect(
      settings.getByRole('textbox', { name: 'Website address', exact: true })
    ).toHaveCount(0);
    await expect(
      settings.getByRole('button', { name: 'Use website icon', exact: true })
    ).toHaveCount(0);
    await settings
      .getByRole('textbox', { name: 'Window title', exact: true })
      .fill('Full editor application');
    await chooseHeaderValue('Style', 'Linux');
    await settings.getByRole('button', { name: 'Dark', exact: true }).click();
    await settings
      .getByRole('textbox', { name: 'Window title', exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath('window-header-application.png'),
      fullPage: false,
    });
    await expect
      .poll(() => settings.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeLessThanOrEqual(1);
    if (viewport.width < 1280) {
      const scrollOwner = page.locator('[data-ui="video-editor.workspace.root"]');
      await expect
        .poll(() => scrollOwner.evaluate((node) => node.scrollWidth))
        .toBeGreaterThan(viewport.width);
      await scrollOwner.evaluate((node) => {
        node.scrollLeft = node.scrollWidth;
      });
      await expect.poll(() => scrollOwner.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
      await page.screenshot({
        path: info.outputPath('window-header-horizontal-scroll.png'),
        fullPage: false,
      });
    }
    await chooseHeaderValue('Type', 'Off');
    await expect(settings.getByRole('textbox')).toHaveCount(0);
  });
}

for (const { size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`video track operations ${size.width}`, async ({ page, hostOrigin }, info) => {
    await page.setViewportSize(size);
    const project = createEmptyVideoProject('Track operations');
    project.tracks[0]!.name = 'Screen';
    const overlay = createVideoProjectTrack('Overlay', -1, VideoTrackKind.PRIMARY);
    project.tracks.push(overlay);
    project.clips.push({
      ...createTextClip(overlay.id, project.width, project.height, 0),
      text: 'Overlay',
    });
    await applyHarnessBootstrap(page, {
      apiBehavior: { runtimeFallback: 'typed-success' },
      videoProjects: [project],
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
    const rows = page.locator('[data-ui="video-editor.timeline.track-select"]');
    await expect(rows).toHaveText([/V2.*Overlay/, /V1/]);
    for (const kind of ['audio', 'camera']) {
      await page.locator('[data-ui="video-editor.timeline.toolbar.add-track"]').click();
      await page.locator(`[data-ui="video-editor.timeline.toolbar.add-track.${kind}"]`).click();
    }
    await expect(rows).toHaveText([/V3/, /V2.*Overlay/, /V1/, /A1/]);
    await rows.nth(1).click();
    const panel = page.locator('[data-ui="video-editor.inspector.content"]');
    await panel.getByRole('tab', { name: 'Track display' }).click();
    const down = panel.getByRole('button', { name: 'Move track down' });
    await down.click();
    await expect(rows).toHaveText([/V3/, /V2/, /V1.*Overlay/, /A1/]);
    await expect(down).toBeDisabled();
    await expect(rows.nth(2)).toBeInViewport({ ratio: 0.95 });
    await page.screenshot({ path: info.outputPath('tracks.png'), fullPage: false });
    const remove = panel.getByRole('button', { name: 'Delete track', exact: true });
    await remove.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Clips on track: 1. Linked groups: 0.');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(rows).toHaveCount(4);
    await remove.click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(rows).toHaveCount(3);
    await page.keyboard.press('Control+z');
    await expect(rows).toHaveText([/V3/, /V2/, /V1.*Overlay/, /A1/]);
  });
}

for (const { size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`video split commands ${size.width}`, async ({ page, hostOrigin }, info) => {
    await page.setViewportSize(size);
    const project = createEmptyVideoProject('Cut');
    project.tracks[0]!.name = 'Screen';
    project.tracks.push(createVideoProjectTrack('Overlay', -1, VideoTrackKind.PRIMARY));
    project.clips = project.tracks.map((track) => ({
      ...createTextClip(track.id, project.width, project.height, 0),
      text: track.name,
      name: track.name,
    }));
    project.duration = Math.max(...project.clips.map((clip) => clip.duration));
    await applyHarnessBootstrap(page, {
      apiBehavior: { runtimeFallback: 'typed-success' },
      videoProjects: [project],
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
    const clips = page.locator('[data-project-timeline-clip]');
    const screen = page.locator(`[data-project-timeline-clip="${project.clips[0]!.id}"]`);
    const overlay = page.locator(`[data-project-timeline-clip="${project.clips[1]!.id}"]`);
    await expect(clips).toHaveCount(2);
    await page
      .locator('[data-ui="video-editor.timeline.ruler"]')
      .click({ position: { x: 180, y: 8 } });
    const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
    await expect
      .poll(async () => Number(await playhead.getAttribute('aria-valuenow')))
      .toBeGreaterThan(0);
    const menu = page.getByRole('menu').filter({ hasText: 'Split all available tracks' });
    const split = page.getByRole('button', { name: 'Split', exact: true });
    const selectPair = async () => {
      await screen.click();
      await overlay.click({ modifiers: ['Control'] });
    };
    const undo = async () => {
      await page.keyboard.press('Control+z');
      await expect(clips).toHaveCount(2);
    };
    await selectPair();
    await overlay.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.locator('[data-ui="video-editor.timeline.canvas-scroll"]')).toBeFocused();
    await screen.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.screenshot({ path: info.outputPath('split-menu.png'), fullPage: false });
    await expect(menu.getByRole('menuitem').first()).toBeEnabled();
    await menu.getByRole('menuitem').first().click();
    await expect(clips).toHaveCount(4);
    await undo();
    await page.keyboard.press('Control+Shift+z');
    await expect(clips).toHaveCount(4);
    await undo();
    await screen.click();
    const [upper, lower] = [(await screen.boundingBox())!, (await overlay.boundingBox())!].sort(
      (a, b) => a.y - b.y
    );
    const marquee = page.locator('[data-ui="video-editor.timeline.marquee"]');
    for (const cancel of [true, false]) {
      await page.keyboard.down('Control');
      await page.mouse.move(upper!.x + 50, upper!.y - 4);
      await page.mouse.down();
      await page.mouse.move(lower!.x + 160, lower!.y + lower!.height / 2, { steps: 6 });
      await expect(marquee).toBeVisible();
      if (cancel) await page.keyboard.press('Escape');
      else await page.screenshot({ path: info.outputPath('marquee.png'), fullPage: false });
      await page.mouse.up();
      await page.keyboard.up('Control');
      await expect(marquee).toBeHidden();
      if (cancel) {
        await expect(page.getByRole('button', { name: 'Duplicate', exact: true })).toBeEnabled();
      }
    }
    await split.click();
    await expect(clips).toHaveCount(4);
    await undo();
    await selectPair();
    await page.keyboard.press('s');
    await expect(clips).toHaveCount(4);
    await undo();
    await screen.click();
    await overlay.click({ button: 'right' });
    await expect(menu.getByRole('menuitem').first()).toBeEnabled();
    await menu.getByRole('menuitem').first().click();
    await expect(clips).toHaveCount(3);
    await undo();
    await screen.click();
    await overlay.click({ modifiers: ['Control'] });
    const inspector = page.locator('[data-ui="video-editor.inspector.clip-group"]');
    await inspector.getByRole('button', { name: 'Link clips (2)' }).click();
    await expect(inspector.getByRole('button', { name: 'Unlink clips (2)' })).toBeVisible();
    await screen.click();
    await page.keyboard.press('s');
    await expect(clips).toHaveCount(4);
    await undo();
    await screen.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Unlink clips (2)' }).click();
    await screen.click();
    await page.keyboard.press('s');
    await expect(clips).toHaveCount(3);
    await undo();
    await page.keyboard.press('Control+z');
    await screen.click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Unlink clips (2)' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await screen.click();
    await page.keyboard.press('Shift+s');
    await expect(clips).toHaveCount(4);
    await undo();
    await screen.click({ button: 'right' });
    await menu.getByRole('menuitem').filter({ hasText: 'Split all available tracks' }).click();
    await expect(clips).toHaveCount(4);
  });
}

for (const { size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`video trim commands ${size.width}`, async ({ page, hostOrigin }, info) => {
    await page.setViewportSize(size);
    const project = createEmptyVideoProject('Trim');
    project.tracks[0]!.name = 'Titles';
    project.duration = 6;
    project.clips = ['A', 'B', 'C'].map((name, i) => ({
      ...createTextClip(project.tracks[0]!.id, project.width, project.height, i * 2),
      name,
      text: name,
      duration: 2,
    }));
    await applyHarnessBootstrap(page, {
      apiBehavior: { runtimeFallback: 'typed-success' },
      videoProjects: [project],
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
    const first = page.locator(`[data-project-timeline-clip="${project.clips[0]!.id}"]`);
    const second = page.locator(`[data-project-timeline-clip="${project.clips[1]!.id}"]`);
    const handle = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
    const width = async () => (await first.boundingBox())!.width;
    await expect(first).toBeVisible();
    for (const [command, edge] of [
      ['PageDown', 2],
      ['PageDown', 4],
      ['PageUp', 2],
      ['PageUp', 0],
    ] as const) {
      await handle.press(command);
      await expect(handle).toHaveAttribute('aria-valuenow', String(edge));
    }
    const before = await width();
    const ruler = page.locator('[data-ui="video-editor.timeline.ruler"]');
    await ruler.click({ position: { x: before * 0.65, y: 8 } });
    const target = Number(await handle.getAttribute('aria-valuenow'));
    expect(target).toBeGreaterThan(1);
    expect(target).toBeLessThan(2);
    await first.click({ button: 'right' });
    const roll = page.getByRole('menuitem', { name: /Roll end to playhead/ });
    await expect(roll).toBeEnabled();
    await page.screenshot({ path: info.outputPath('trim-menu.png'), fullPage: false });
    await roll.click();
    await expect.poll(width).toBeLessThan(before - 5);
    await expect.poll(async () => (await second.boundingBox())!.width).toBeGreaterThan(before + 5);
    await expect(handle).toHaveAttribute('aria-valuemax', '6');
    await page.keyboard.press('Control+z');
    await expect.poll(width).toBeCloseTo(before, 0);
    for (const edge of ['start', 'end']) {
      await first.click({ button: 'right' });
      await page.getByRole('menuitem', { name: new RegExp('Ripple trim ' + edge) }).click();
      await expect
        .poll(async () => Number(await handle.getAttribute('aria-valuemax')))
        .toBeCloseTo(edge === 'start' ? 6 - target : 4 + target, 5);
      await page.keyboard.press('Control+z');
      await expect(handle).toHaveAttribute('aria-valuemax', '6');
    }
    const third = page.locator(`[data-project-timeline-clip="${project.clips[2]!.id}"]`);
    const allClips = page.locator('[data-project-timeline-clip]');
    const apply = page.getByRole('menuitem', { name: 'Apply edit' });
    await third.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Overwrite at playhead' }).click();
    await expect(apply).toBeEnabled();
    await expect(page.getByRole('menu')).toContainText('Titles');
    await page.screenshot({ path: info.outputPath('overwrite.png'), fullPage: false });
    await page.getByRole('menuitem', { name: 'Cancel' }).click();
    await expect(handle).toHaveAttribute('aria-valuemax', '6');
    await third.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Overwrite at playhead' }).click();
    await apply.click();
    await expect(handle).toHaveAttribute('aria-valuemax', '4');
    const retained = page.locator('[data-project-timeline-clip][title="B"]');
    await expect(retained).toHaveCount(1);
    expect((await third.boundingBox())!.x).toBeLessThan((await retained.boundingBox())!.x);
    await page.keyboard.press('Control+z');
    await expect(handle).toHaveAttribute('aria-valuemax', '6');
    await first.click();
    await third.click({ modifiers: ['Control'] });
    await first.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Ripple delete' }).click();
    await expect(apply).toBeEnabled();
    await page.screenshot({ path: info.outputPath('ripple.png'), fullPage: false });
    await apply.click();
    await expect(handle).toHaveAttribute('aria-valuemax', '2');
    await expect(allClips).toHaveCount(1);
    await expect(second).toBeVisible();
    await page.keyboard.press('Control+z');
    await expect(handle).toHaveAttribute('aria-valuemax', '6');
    await page.locator('[data-ui="video-editor.timeline.toolbar.fit-project"]').click();
    await expect(allClips).toHaveCount(3);
    await expect(third).toBeVisible();
    await first.click();
    await page.locator('[data-ui="video-editor.timeline.toolbar.fit-selection"]').click();
    await expect.poll(width).toBeGreaterThan(before * 1.3);
    const canvas = page.locator('[data-ui="video-editor.timeline.canvas-scroll"]');
    const viewport = (await canvas.boundingBox())!;
    const start = (await first.boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewport.x + viewport.width - 12, start.y + start.height / 2, {
      steps: 6,
    });
    await expect.poll(async () => canvas.evaluate((node) => node.scrollLeft)).toBeGreaterThan(32);
    await page.screenshot({ path: info.outputPath('edge-scroll.png'), fullPage: false });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('[data-ui="video-editor.timeline.clip-drag-ghost"]')).toHaveCount(0);
    await page.locator('[data-ui="video-editor.timeline.toolbar.fit-project"]').click();
    await expect(allClips).toHaveCount(3);
    await expect(handle).toHaveAttribute('aria-valuemax', '6');
  });
}
