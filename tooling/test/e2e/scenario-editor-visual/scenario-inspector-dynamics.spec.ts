import { openProjectMedia, switchScenarioMode } from './scenario-mode';
import { expect } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { createTranslator } from '../support/catalog-fixture';
import {
  stateOption,
  openVisualHarness,
  SCENARIO_VISUAL_THEMES,
} from './scenario-editor-visual.helpers';

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`inspector dynamics and inner geometry in ${theme}`, async ({ page, hostOrigin }, info) => {
    await openVisualHarness(
      page,
      hostOrigin,
      theme,
      'en',
      { width: 1600, height: 1000 },
      'compare',
      {
        tourFixture: '1',
      }
    );
    const panel = page.locator('#guide-inspector-panel');
    await panel
      .getByRole('navigation')
      .getByRole('tab', { name: 'Appearance', exact: true })
      .click();
    const gap = await panel.locator('.guide-style-accent').evaluate((node) => {
      const group = node.closest('.guide-inspector-group')!;
      return (
        group.nextElementSibling!.getBoundingClientRect().top - node.getBoundingClientRect().bottom
      );
    });
    expect.soft(gap).toBeGreaterThanOrEqual(12);
    await switchScenarioMode(page, 'tour');
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: 'Appearance', exact: true })
      .click();
    await panel.getByRole('navigation').getByRole('tab', { name: 'Playback', exact: true }).click();
    const toggle = stateOption(panel, 'Autoplay', true);
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await expect
      .configure({ soft: true })
      .poll(() =>
        toggle.evaluate((node) => {
          const track = node.getBoundingClientRect();
          const thumb = node.firstElementChild!.getBoundingClientRect();
          return Math.round(track.right - thumb.right);
        })
      )
      .toBe(4);
    const numeric = panel.locator('[data-ui="shared.ui.compact-inspector.numeric-row"]').first();
    await numeric.hover();
    const slider = numeric.locator('input[type="range"]');
    await numeric.locator('span').first().hover();
    const idleThumb = await slider.screenshot();
    await slider.hover();
    const hoveredThumb = await slider.screenshot({ animations: 'disabled' });
    expect.soft(idleThumb.equals(hoveredThumb)).toBe(false);
    await slider.click();
    await page.mouse.move(700, 100);
    await expect
      .soft(numeric.locator('[data-ui="shared.ui.compact-inspector.numeric-range-scrub"]'))
      .toHaveCSS('opacity', '0');
    await numeric.hover();
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toBeFocused();
    await page.mouse.move(700, 100);
    await expect(
      numeric.locator('[data-ui="shared.ui.compact-inspector.numeric-range-scrub"]')
    ).toHaveCSS('opacity', '1');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Tab');
    await expect(
      numeric.locator('[data-ui="shared.ui.compact-inspector.numeric-range-scrub"]')
    ).toHaveCSS('opacity', '0');
    await info.attach(`dynamics-${theme}`, {
      body: await panel.screenshot(),
      contentType: 'image/png',
    });
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  for (const locale of ['ru', 'en'] as const) {
    test(`inspector headers, contextual actions and resources in ${locale} ${theme}`, async ({
      page,
      hostOrigin,
    }, info) => {
      const ru = locale === 'ru';
      await openVisualHarness(
        page,
        hostOrigin,
        theme,
        locale,
        { width: 1600, height: 1000 },
        'compare',
        { tourFixture: '1' }
      );
      const panel = page.locator('#guide-inspector-panel');
      await panel
        .getByRole('navigation')
        .getByRole('tab', { name: ru ? 'Оформление' : 'Appearance', exact: true })
        .click();
      const choice = panel
        .locator(
          '[data-ui="shared.ui.compact-inspector.segmented-row"] button[aria-pressed="false"]'
        )
        .first();
      const segmentFill = () =>
        choice.evaluate((node) => getComputedStyle(node, '::before').backgroundColor);
      const idle = await segmentFill();
      await choice.hover();
      await expect.poll(segmentFill).not.toBe(idle);
      await expect(choice).toHaveAttribute('aria-pressed', 'false');
      await switchScenarioMode(page, 'tour');
      await panel
        .getByRole('navigation')
        .getByRole('tab', { name: ru ? 'Действия' : 'Actions', exact: true })
        .click();
      await panel
        .getByRole('button', { name: ru ? 'Точка действия' : 'Hotspot', exact: true })
        .click();
      await panel
        .getByRole('button', {
          name: ru ? 'К настройкам слайда' : 'Back to slide settings',
          exact: true,
        })
        .click();
      const title = panel.locator('.guide-inspector-heading h2');
      const bounds: number[] = [];
      for (const name of [
        ru ? 'Слайд' : 'Slide',
        ru ? 'Камера' : 'Camera',
        ru ? 'Действия' : 'Actions',
        ru ? 'Воспроизведение' : 'Playback',
      ]) {
        const tab = panel.getByRole('navigation').getByRole('tab', { name, exact: true });
        if ((await tab.getAttribute('aria-selected')) !== 'true') {
          await expect(tab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await tab.hover();
          await expect(tab).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await expect(tab).toHaveAttribute('aria-selected', 'false');
        }
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(tab).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        bounds.push(await title.evaluate((node) => node.getBoundingClientRect().top));
      }
      expect(Math.max(...bounds) - Math.min(...bounds)).toBeLessThanOrEqual(1);
      await panel
        .getByRole('navigation')
        .getByRole('tab', { name: ru ? 'Действия' : 'Actions', exact: true })
        .click();
      const add = panel.getByRole('button', { name: ru ? 'Добавить' : 'Add', exact: true });
      await expect(add).toHaveCSS('width', '32px');
      await expect(add).toHaveCSS('height', '32px');
      await panel.locator('.tour-object-list').evaluate(async (list) => {
        await Promise.all(list.getAnimations().map((animation) => animation.finished));
      });
      const row = panel.locator('.tour-object-item').first();
      const actions = row.locator('.tour-object-item-actions');
      await page.mouse.move(700, 100);
      await expect(actions).toHaveCSS('opacity', '0');
      const before = await row.locator('.tour-object-row').boundingBox();
      await row.hover();
      await expect(actions).toHaveCSS('opacity', '1');
      expect(await row.locator('.tour-object-row').boundingBox()).toEqual(before);
      await expect
        .soft(panel.locator('ol.tour-object-list > li'))
        .toHaveCount(await panel.locator('.tour-object-item').count());
      await expect.soft(row.locator('.tour-object-row > svg')).toHaveCount(2);
      const iconAction = actions.locator('button:not(:disabled)').first();
      const idleColor = await iconAction.evaluate((node) => getComputedStyle(node).color);
      await iconAction.hover();
      await expect.soft(iconAction).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
      await expect.soft(iconAction).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect.soft(iconAction).not.toHaveCSS('color', idleColor);
      const dividerGap = await row.evaluate(
        (node) =>
          node.getBoundingClientRect().bottom -
          node.querySelector('.tour-object-row')!.getBoundingClientRect().bottom
      );
      expect(Math.abs(dividerGap)).toBeLessThanOrEqual(1);
      await page.mouse.move(700, 100);
      await row.locator('.tour-object-row').focus();
      await page.keyboard.press('Tab');
      await expect(actions).toHaveCSS('opacity', '1');
      expect(await actions.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      await info.attach(`objects-${locale}-${theme}`, {
        body: await page.screenshot({
          path: info.outputPath(`objects-${locale}-${theme}.png`),
          fullPage: false,
        }),
        contentType: 'image/png',
      });
      const library = page.locator('#guide-library-panel');
      await expect(library.getByRole('tablist')).toHaveCount(0);
      await openProjectMedia(page);
      const materials = page.locator('#guide-project-materials');
      await expect(materials).toBeVisible();
      await expect(materials.locator('.guide-resource-footer')).toHaveCount(0);
      const images = materials.locator('.guide-image-resources');
      const previewButton = images
        .getByRole('button', {
          name: ru ? 'Посмотреть изображение' : 'View image',
          exact: true,
        })
        .first();
      await images.locator('.tour-resource-row').first().hover();
      await previewButton.click();
      const previewDialog = page.locator('#tour-resource-preview');
      await expect(previewDialog).toBeVisible();
      await expect.soft(library.locator('#tour-resource-preview')).toHaveCount(0);
      const previewBounds = await previewDialog.boundingBox();
      expect.soft(previewBounds!.x + previewBounds!.width).toBeGreaterThan(800);
      await page.keyboard.press('Escape');
      await expect(previewButton).toBeFocused();
      await expect(
        images.getByRole('button', {
          name: ru ? 'Загрузить изображение' : 'Upload image',
          exact: true,
        })
      ).toHaveCount(0);
      await images
        .locator('.guide-image-upload-compact .guide-action-menu-anchor > button')
        .click();
      await expect(
        page.getByRole('button', {
          name: ru ? 'Загрузить изображение' : 'Upload image',
          exact: true,
        })
      ).toBeVisible();
      await page
        .getByRole('button', { name: ru ? 'Библиотека изображений' : 'Image library', exact: true })
        .click();
      await expect(page.locator('#guide-resource-drawer')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(
        images.locator('.guide-image-upload-compact .guide-action-menu-anchor > button')
      ).toBeFocused();
      await expect(
        materials.locator('.tour-audio-resources .tour-audio-acquisition')
      ).toBeVisible();
      await materials.locator('.tour-audio-acquisition input[type="file"]').setInputFiles({
        name: 'Narration.wav',
        mimeType: 'audio/wav',
        buffer: silentAudio(),
      });
      await expect(materials.locator('.tour-audio-resource')).toHaveCount(1);
      await expect(materials.locator('.tour-audio-acquisition [aria-expanded]')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(materials).toHaveCount(0);
      await expect(page.locator('[data-primary-menu]')).toBeFocused();
      await panel
        .getByRole('navigation')
        .getByRole('tab', { name: ru ? 'Действия' : 'Actions', exact: true })
        .click();
      await panel.locator('[data-inspector-object]').first().click();
      await openProjectMedia(page);
      await expect(materials).toBeVisible();
      await materials.locator('.tour-audio-resource').hover();
      await materials
        .getByRole('button', {
          name: ru ? 'Озвучить выбранное' : 'Attach to selection',
          exact: true,
        })
        .click();
      await expect(
        materials.getByRole('button', { name: ru ? 'Привязки: 1' : 'Bindings: 1', exact: true })
      ).toBeVisible();
      await materials.locator('.tour-audio-resource .tour-audio-name').click();
      await expect(materials.locator('[data-tour-narration-preview]')).toBeVisible();
      await info.attach(`resources-full-${locale}-${theme}`, {
        body: await page.screenshot({
          path: info.outputPath(`resources-full-${locale}-${theme}.png`),
          fullPage: false,
        }),
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');
      await expect(materials).toHaveCount(0);
      await expect(page.locator('[data-primary-menu]')).toBeFocused();
      const resize = page.locator('.guide-panel-divider-left');
      await resize.focus();
      for (let index = 0; index < 9; index++) await page.keyboard.press('ArrowLeft');
      await expect(resize).toHaveAttribute('aria-valuenow', '180');
      expect(
        await library.evaluate((node) =>
          [...node.querySelectorAll('button')]
            .filter(
              (button) =>
                button.getBoundingClientRect().right > node.getBoundingClientRect().right + 1
            )
            .map((button) => button.textContent)
        )
      ).toEqual([]);
      await info.attach(`resources-${locale}-${theme}`, {
        body: await page.screenshot({
          path: info.outputPath(`resources-${locale}-${theme}.png`),
          fullPage: false,
        }),
        contentType: 'image/png',
      });
      await switchScenarioMode(page, 'guide');
      await openProjectMedia(page);
      await expect(materials).toBeVisible();
      await expect(materials.locator('.guide-image-upload-compact [aria-expanded]')).toHaveCount(1);
      const guideRow = materials.locator('.guide-resource-row').first();
      await guideRow.hover();
      const guidePreview = guideRow.getByRole('button', {
        name: ru ? 'Посмотреть изображение' : 'Preview image',
        exact: true,
      });
      await guidePreview.click();
      await expect(page.locator('#guide-resource-preview')).toBeVisible();
      await expect(materials.locator('#guide-resource-preview')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(guidePreview).toBeFocused();
      await info.attach(`guide-resources-${locale}-${theme}`, {
        body: await page.screenshot({
          path: info.outputPath(`guide-resources-${locale}-${theme}.png`),
          fullPage: false,
        }),
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');
      await expect(materials).toHaveCount(0);
      await expect(page.locator('[data-primary-menu]')).toBeFocused();
    });
  }
}

function silentAudio(): Buffer {
  const dataSize = 16000;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}

for (const [locale, size] of [
  ['ru', { width: 1280, height: 560 }],
  ['en', { width: 1920, height: 900 }],
] as const) {
  test(`tour inspector keeps navigation and field accessories stable ${locale}`, async ({
    page,
    hostOrigin,
  }, info) => {
    const ru = locale === 'ru';
    await openVisualHarness(page, hostOrigin, ru ? 'light' : 'dark', locale, size, 'compare', {
      tourFixture: '1',
    });
    await switchScenarioMode(page, 'tour');
    const panel = page.locator('#guide-inspector-panel');
    const category = (name: string) =>
      panel.getByRole('navigation').getByRole('tab', { name, exact: true });
    await category(ru ? 'Действия' : 'Actions').click();
    await panel
      .getByRole('button', { name: ru ? 'Точка действия' : 'Hotspot', exact: true })
      .click();
    const back = panel.getByRole('button', {
      name: ru ? 'К настройкам слайда' : 'Back to slide settings',
      exact: true,
    });
    await expect(
      panel.locator(':scope > .guide-panel-heading').getByRole('button', {
        name: ru ? 'К настройкам слайда' : 'Back to slide settings',
        exact: true,
      })
    ).toBeVisible();
    await category(ru ? 'Текст' : 'Text').click();
    const field = panel.getByRole('textbox', { name: ru ? 'Текст' : 'Text', exact: true });
    await field.fill('A useful explanation');
    await field.blur();
    await field.hover();
    const wrapper = field.locator('..');
    const clear = wrapper.locator('.sniptale-field-clear');
    const microphone = wrapper.locator('[data-ui="scenario.voice-input"]');
    await expect(clear).toBeVisible();
    await expect(microphone).toBeVisible();
    await page.screenshot({
      path: info.outputPath('text-field-hover.png'),
      animations: 'disabled',
      fullPage: false,
    });
    const hoverBackground = await field.evaluate((node) => getComputedStyle(node).backgroundColor);
    await clear.hover();
    await expect(clear).toHaveCSS('opacity', '1');
    await expect(microphone).toHaveCSS('opacity', '1');
    await expect(field).toHaveCSS('background-color', hoverBackground);
    const clearBox = await clear.boundingBox();
    const microphoneBox = await microphone.boundingBox();
    expect(Math.abs(clearBox!.y - microphoneBox!.y)).toBeLessThanOrEqual(1);
    await clear.click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await category(ru ? 'Оформление' : 'Appearance').click();
    await panel
      .getByRole('button', { name: ru ? 'Вид акцента' : 'Focus style', exact: true })
      .click();
    await page.getByRole('option', { name: ru ? 'Подсветка' : 'Highlight', exact: true }).click();
    const x = panel.getByRole('textbox', { name: 'X', exact: true });
    await expect(x).toHaveCount(1);
    const region = page.locator('.tour-stage-host .tour-mask[data-tour-object-id]');
    const before = await region.getAttribute('style');
    await x.fill('20');
    await x.press('Enter');
    await expect(region).not.toHaveAttribute('style', before!);
    const after = await region.getAttribute('style');
    await page.getByRole('button', { name: ru ? 'Отменить' : 'Undo', exact: true }).click();
    await expect(region).toHaveAttribute('style', before!);
    await page.getByRole('button', { name: ru ? 'Повторить' : 'Redo', exact: true }).click();
    await expect(region).toHaveAttribute('style', after!);
    const rail = panel.getByRole('navigation');
    const topBefore = (await rail.boundingBox())!.y;
    await panel.locator('.guide-panel-scroll').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    if (size.height === 560)
      expect(
        await panel.locator('.guide-panel-scroll').evaluate((node) => node.scrollTop)
      ).toBeGreaterThan(0);
    expect(Math.abs((await rail.boundingBox())!.y - topBefore)).toBeLessThanOrEqual(1);
    await expect(back).toBeInViewport();
    await page.screenshot({
      path: info.outputPath('fixed-inspector-navigation.png'),
      fullPage: false,
    });
    await back.click();
    await expect(panel.locator('[data-inspector-object]:focus')).toHaveCount(1);
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: ru ? 'Оформление' : 'Appearance', exact: true })
      .click();
    await category(ru ? 'Воспроизведение' : 'Playback').click();
    const minimumLabel = ru ? 'Минимум' : 'Minimum';
    const minimum = panel.getByRole('textbox', { name: minimumLabel, exact: true });
    await minimum.fill('120.3');
    await minimum.press('Enter');
    await expect(minimum).toHaveValue('120.3');
    await minimum.press('Tab');
    await panel.locator('.sniptale-parameter-name').filter({ hasText: minimumLabel }).hover();
    const range = panel.getByRole('slider', {
      name: createTranslator(locale)('shared.ui.numericSliderLabel').replace(
        '{field}',
        minimumLabel
      ),
      exact: true,
    });
    await expect(range).toHaveAttribute('max', '10');
    await range.focus();
    await expect(minimum).toHaveValue('120.3');
    await range.press('Tab');
    await expect(minimum).toHaveValue('120.3');
  });
}
