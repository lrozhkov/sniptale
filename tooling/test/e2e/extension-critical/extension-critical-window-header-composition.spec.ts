import type { Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { expect, test } from '../support/extension-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { applyHarnessBootstrap, EDITOR_HARNESS_PATH } from '../extension-critical.helpers';

async function geometry(page: Page) {
  return page.evaluate(() => {
    const objects = window.__sniptaleEditorHarness!.getCanvasObjects();
    const source = objects.find((object) => object['sniptaleType'] === 'source-image')!;
    const annotation = objects.find((object) => object['sniptaleType'] === 'text')!;
    const marker = objects.find((object) => object['sniptaleType'] === 'frame-annotation')!;
    return {
      marker: [
        Number(marker['left']),
        Number(marker['top']),
        Number(marker['scaledWidth']),
        Number(marker['scaledHeight']),
      ],
      source: [
        Number(source['left']),
        Number(source['top']),
        Number(source['scaledWidth']),
        Number(source['scaledHeight']),
      ],
      annotation: [
        Number(annotation['left']),
        Number(annotation['top']),
        Number(annotation['scaledWidth']),
        Number(annotation['scaledHeight']),
      ],
    };
  });
}

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`window header switches between automatic and original pixels ${name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    const narrow = size.width === 1280;
    const locale = narrow ? 'en' : 'ru';
    const source = narrow ? { width: 280, height: 180 } : { width: 1800, height: 1440 };
    const text = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    await page.setViewportSize(size);
    const dataUrl = await page.evaluate(({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#c9d6e8';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#2c4664';
      ctx.fillRect(width / 8, height / 6, width / 2, height / 8);
      return canvas.toDataURL('image/png');
    }, source);
    await applyHarnessBootstrap(page, {
      editorBootstrapPayload: { dataUrl, title: 'Header sizing proof' },
      storage: {
        'sniptale-locale-preference': locale,
        'sniptale-theme-preference': narrow ? 'light' : 'dark',
      },
    });
    await page.addInitScript(
      (value) => localStorage.setItem('sniptale-locale-preference', value),
      locale
    );
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await expect
      .poll(() =>
        page.evaluate(() => window.__sniptaleEditorHarness?.getInteractionState().historyReady)
      )
      .toBe(true);
    await page.bringToFront();
    await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
    await page
      .locator('[data-ui="window-header-settings"]')
      .getByRole('button', { name: text('windowHeader.browser'), exact: true })
      .click();
    const headerHeight = () =>
      page.evaluate(() => {
        const layer = window
          .__sniptaleEditorHarness!.getCanvasObjects()
          .find((object) => object['sniptaleType'] === 'browser-frame');
        return Number(layer?.['scaledHeight']);
      });
    const automatic = 86 * Math.min(source.width / 480, source.height / 900);
    await expect.poll(headerHeight).toBeCloseTo(automatic, 2);
    const placement = page
      .locator('summary')
      .filter({ hasText: text('editor.scene.placementSection') });
    const scale = page.getByRole('button', { name: text('windowHeader.scale'), exact: true });
    if (!(await scale.isVisible())) await placement.click();
    await expect(scale).toContainText(text('windowHeader.scaleAuto'));
    await scale.click();
    await page
      .getByRole('option', { name: text('windowHeader.scaleOriginal'), exact: true })
      .click();
    await expect.poll(headerHeight).toBeCloseTo(86, 2);
    expect(
      await page.evaluate(
        () => window.__sniptaleEditorHarness!.exportDocument().browserFrame.scaleMode
      )
    ).toBe('original');
    await page.screenshot({
      path: info.outputPath('original-header.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
    await expect.poll(headerHeight).toBeCloseTo(automatic, 2);
    await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
    await expect.poll(headerHeight).toBeCloseTo(86, 2);
  });

  for (const locale of ['en', 'ru'] as const) {
    test(`window header composition is reversible with annotations and Undo ${name} ${locale}`, async ({
      page,
      hostOrigin,
    }, info) => {
      await page.setViewportSize(size);
      await applyHarnessBootstrap(page, {
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': locale === 'en' ? 'light' : 'dark',
        },
      });
      await page.addInitScript(
        (value) => localStorage.setItem('sniptale-locale-preference', value),
        locale
      );
      await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
        )
        .toBeGreaterThan(0);
      const viewport = (await page.locator('[data-ui="editor.canvas.viewport"]').boundingBox())!;
      await page.locator('[data-ui="editor.floating.tool-rail.text"]').click();
      await page.keyboard.press('Escape');
      await page.mouse.click(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
      await page.keyboard.insertText('Composition proof');
      await page.keyboard.press('Escape');
      await page.locator('[data-ui="content.toolbar.future-frame-step-badge"]').click();
      await page.mouse.click(
        viewport.x + viewport.width / 2 - 100,
        viewport.y + viewport.height / 2
      );
      await page.locator('[data-ui="editor.floating.tool-rail.select"]').click();
      await page.evaluate(() => window.__sniptaleEditorHarness!.clearSelection());
      const initial = await geometry(page);
      const normalized = (value: Awaited<ReturnType<typeof geometry>>) => [
        (value.annotation[0]! - value.source[0]!) / value.source[2]!,
        (value.annotation[1]! - value.source[1]!) / value.source[3]!,
        value.annotation[2]! / value.source[2]!,
        value.annotation[3]! / value.source[3]!,
      ];
      const checkPlacement = async () => {
        const current = await geometry(page);
        const actual = normalized(current);
        normalized(initial)
          .slice(0, 3)
          .forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));
        // Text has fixed internal padding; glyph size and box width follow the source scale.
        expect(
          Math.abs(
            current.annotation[3]! -
              (initial.annotation[3]! * current.source[3]!) / initial.source[3]!
          )
        ).toBeLessThanOrEqual(0.5);
      };
      await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
      const settings = page.locator('[data-ui="window-header-settings"]');
      await settings
        .getByRole('button', { name: translate('windowHeader.application', locale), exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() =>
            window
              .__sniptaleEditorHarness!.getCanvasObjects()
              .some((object) => object['sniptaleType'] === 'browser-frame')
          )
        )
        .toBe(true);
      const disclosure = page
        .locator('summary')
        .filter({ hasText: translate('editor.scene.placementSection', locale) });
      await disclosure.click();
      const choose = async (fit: boolean) => {
        await page
          .getByRole('button', {
            name: translate('windowHeader.placement', locale),
            exact: true,
          })
          .click();
        await page
          .getByRole('option', {
            name: translate(fit ? 'windowHeader.fitCanvas' : 'windowHeader.expandCanvas', locale),
            exact: true,
          })
          .click();
        if (!fit)
          await expect
            .poll(async () => Math.abs((await geometry(page)).source[2]! - initial.source[2]!))
            .toBeLessThan(0.001);
      };
      const expanded = await geometry(page);
      const expectGeometry = async (expected: typeof expanded) => {
        await expect
          .poll(async () => {
            const actual = await geometry(page);
            return Math.max(
              ...(['source', 'marker', 'annotation'] as const).flatMap((key) =>
                actual[key].map(
                  (value, index) =>
                    Math.abs(value - expected[key][index]!) / (key === 'annotation' ? 0.5 : 0.001)
                )
              )
            );
          })
          .toBeLessThanOrEqual(1);
      };
      for (let repeat = 0; repeat < 3; repeat += 1) {
        await choose(true);
        await expect
          .poll(async () => (await geometry(page)).source[2]!)
          .toBeLessThan(initial.source[2]!);
        await checkPlacement();
        const fitted = await geometry(page);
        await choose(false);
        await expectGeometry(expanded);
        await checkPlacement();
        if (repeat === 2) {
          const historyIndex = await page.evaluate(
            () => window.__sniptaleEditorHarness!.getInteractionState().historyIndex
          );
          await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
          await expect
            .poll(() =>
              page.evaluate(
                () => window.__sniptaleEditorHarness!.getInteractionState().historyIndex
              )
            )
            .toBe(historyIndex - 1);
          await expectGeometry(fitted);
          await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
          await expect
            .poll(() =>
              page.evaluate(
                () => window.__sniptaleEditorHarness!.getInteractionState().historyIndex
              )
            )
            .toBe(historyIndex);
          await expectGeometry(expanded);
        }
      }
      expect(expanded.source.slice(2)).toEqual(initial.source.slice(2));
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyMuted)
        )
        .toBe(0);
      await page.screenshot({ path: info.outputPath('header-composition.png'), fullPage: false });
    });
  }
}

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Background and header share reversible composition with Undo ${name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(size);
    await applyHarnessBootstrap(page, {
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await expect
      .poll(() =>
        page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
      )
      .toBeGreaterThan(0);
    const viewport = (await page.locator('[data-ui="editor.canvas.viewport"]').boundingBox())!;
    await page.locator('[data-ui="editor.floating.tool-rail.text"]').click();
    await page.keyboard.press('Escape');
    await page.mouse.click(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
    await page.keyboard.insertText('Mixed composition');
    await page.keyboard.press('Escape');
    await page.locator('[data-ui="content.toolbar.future-frame-step-badge"]').click();
    await page.mouse.click(viewport.x + viewport.width / 2 - 100, viewport.y + viewport.height / 2);
    await page.locator('[data-ui="editor.floating.tool-rail.select"]').click();
    await page.evaluate(() => window.__sniptaleEditorHarness!.clearSelection());
    const initial = await geometry(page);
    const snapshot = async () => ({
      geometry: await geometry(page),
      scene: await page.evaluate(() => ({
        frame: window.__sniptaleEditorHarness!.getInteractionState().frame,
        background: window
          .__sniptaleEditorHarness!.getCanvasObjects()
          .filter((o) => o['sniptaleType'] === 'background')
          .map((o) => [o['scaledWidth'], o['scaledHeight']]),
      })),
    });
    const expectSnapshot = async (expected: Awaited<ReturnType<typeof snapshot>>) => {
      await expect
        .poll(async () => {
          const actual = await snapshot();
          if (JSON.stringify(actual.scene) !== JSON.stringify(expected.scene)) return Infinity;
          return Math.max(
            ...(['source', 'marker', 'annotation'] as const).flatMap((k) =>
              actual.geometry[k].map(
                (v, i) =>
                  Math.abs(v - expected.geometry[k][i]!) / (k === 'annotation' ? 0.5 : 0.001)
              )
            )
          );
        })
        .toBeLessThanOrEqual(1);
    };
    const attachment = async () => {
      const objects = await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects());
      const header = objects.find((o) => o['sniptaleType'] === 'browser-frame');
      const current = await geometry(page);
      if (header) {
        expect(Number(header['left'])).toBeCloseTo(current.source[0]!, 3);
        expect(Number(header['top']) + Number(header['scaledHeight'])).toBeCloseTo(
          current.source[1]!,
          3
        );
        expect(Number(header['scaledWidth'])).toBeCloseTo(current.source[2]!, 3);
      }
      for (const key of ['marker', 'annotation'] as const) {
        expect((current[key][0]! - current.source[0]!) / current.source[2]!).toBeCloseTo(
          (initial[key][0]! - initial.source[0]!) / initial.source[2]!,
          4
        );
        expect(current[key][2]! / current.source[2]!).toBeCloseTo(
          initial[key][2]! / initial.source[2]!,
          4
        );
      }
    };
    const apply = async (action: () => Promise<unknown>) => {
      const before = await snapshot();
      const index = await page.evaluate(
        () => window.__sniptaleEditorHarness!.getInteractionState().historyIndex
      );
      await action();
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex)
        )
        .toBe(index + 1);
      await attachment();
      const after = await snapshot();
      await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
      await expectSnapshot(before);
      await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
      try {
        await expectSnapshot(after);
      } catch (error) {
        await info.attach('restoration-geometry', {
          body: JSON.stringify({ expected: after, actual: await snapshot() }, null, 2),
          contentType: 'application/json',
        });
        throw error;
      }
    };
    const background = () => page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
    const header = () =>
      page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
    const pad = async (value: number) => {
      const input = page.getByRole('textbox', { name: 'Top', exact: true });
      await input.fill(String(value));
      await input.press('Enter');
    };
    const backgroundMode = async (value: string) => {
      await background();
      await page.getByRole('button', { name: 'Canvas size', exact: true }).click();
      await page.getByRole('option', { name: value, exact: true }).click();
    };
    const headerMode = async (value: string) => {
      await header();
      const disclosure = page.locator('summary').filter({ hasText: 'Composition' });
      if (!(await disclosure.evaluate((el) => (el.parentElement as HTMLDetailsElement).open)))
        await disclosure.click();
      await page.getByRole('button', { name: 'Placement', exact: true }).click();
      await page.getByRole('option', { name: value, exact: true }).click();
    };
    await background();
    await apply(() => page.getByRole('button', { name: 'Color', exact: true }).click());
    await apply(() => pad(0));
    const bare = await snapshot();
    await header();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Application', exact: true })
        .click()
    );
    await background();
    await apply(() => pad(60));
    await header();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Off', exact: true })
        .click()
    );
    let state = await snapshot();
    expect(state.scene.background[0]).toEqual([initial.source[2]! + 120, initial.source[3]! + 120]);
    state.geometry.source
      .slice(2)
      .forEach((value, index) => expect(value).toBeCloseTo(initial.source[index + 2]!, 3));
    await background();
    await apply(() => pad(0));
    await expectSnapshot(bare);
    await apply(() => backgroundMode('Fit image'));
    await apply(() => pad(60));
    await apply(() => backgroundMode('Expand canvas'));
    await apply(() => pad(0));
    await expectSnapshot(bare);
    await header();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Application', exact: true })
        .click()
    );
    await apply(() => headerMode('Fit in canvas'));
    const fitted = await snapshot();
    await background();
    await apply(() => pad(60));
    await apply(() => pad(0));
    await expectSnapshot(fitted);
    await apply(() => headerMode('Expand canvas'));
    state = await snapshot();
    state.geometry.source
      .slice(2)
      .forEach((value, index) => expect(value).toBeCloseTo(initial.source[index + 2]!, 3));
    await background();
    await apply(() => pad(48));
    await apply(() => page.getByRole('button', { name: 'Image', exact: true }).click());
    await apply(async () => {
      const blur = page.getByRole('textbox', { name: 'Background blur', exact: true });
      await blur.fill('8');
      await blur.press('Enter');
    });
    const expectImageBackground = async () => {
      const actual = await snapshot();
      const objects = await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects());
      const chrome = objects.find((o) => o['sniptaleType'] === 'browser-frame');
      const frame = actual.scene.frame;
      expect(actual.scene.background[0]).toEqual([
        Math.round(initial.source[2]! + frame.paddingLeft + frame.paddingRight),
        Math.round(
          initial.source[3]! +
            frame.paddingTop +
            frame.paddingBottom +
            Number(chrome?.['scaledHeight'] ?? 0)
        ),
      ]);
    };
    await expectImageBackground();
    await header();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Off', exact: true })
        .click()
    );
    await expectImageBackground();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Browser', exact: true })
        .click()
    );
    await expectImageBackground();
    await apply(() => headerMode('Fit in canvas'));
    await page.locator('[data-ui="editor.floating.layers.mode.canvas-size"]').click();
    const lock = page.getByRole('button', { name: 'Keep aspect ratio', exact: true });
    if ((await lock.getAttribute('aria-pressed')) === 'true') await lock.click();
    const dimensions = page.locator('[data-size-panel-dimensions] input');
    await dimensions.nth(0).fill('400');
    await dimensions.nth(0).press('Tab');
    await dimensions.nth(1).fill('300');
    await dimensions.nth(1).press('Tab');
    await apply(() => page.getByRole('button', { name: 'Crop', exact: true }).last().click());
    expect((await snapshot()).scene.background[0]).toEqual([400, 300]);
    await header();
    await apply(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Application', exact: true })
        .click()
    );
    expect((await snapshot()).scene.background[0]).toEqual([400, 300]);
    await page.screenshot({ path: info.outputPath('mixed-composition.png'), fullPage: false });
  });
}

test('a canvas smaller than padding stays cropped through fitted header changes and history', async ({
  page,
  hostOrigin,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await applyHarnessBootstrap(page, { storage: { 'sniptale-locale-preference': 'en' } });
  await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
  await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
  await expect
    .poll(() => page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0))
    .toBeGreaterThan(0);
  const index = () =>
    page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex);
  const perform = async (action: () => Promise<unknown>) => {
    const before = await index();
    await action();
    await expect.poll(index).toBe(before + 1);
  };
  const bounds = () =>
    page.evaluate(() => {
      const objects = window.__sniptaleEditorHarness!.getCanvasObjects();
      const background = objects.find((o) => o['sniptaleType'] === 'background')!;
      const source = objects.find((o) => o['sniptaleType'] === 'source-image')!;
      return {
        canvas: [background['scaledWidth'], background['scaledHeight']],
        source: [Number(source['scaledWidth']), Number(source['scaledHeight'])],
      };
    });
  await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
  await perform(() => page.getByRole('button', { name: 'Color', exact: true }).click());
  await perform(async () => {
    const padding = page.getByRole('textbox', { name: 'Top', exact: true });
    await padding.fill('60');
    await padding.press('Enter');
  });
  await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
  await perform(() =>
    page
      .locator('[data-ui="window-header-settings"]')
      .getByRole('button', { name: 'Application', exact: true })
      .click()
  );
  await page.locator('summary').filter({ hasText: 'Composition' }).click();
  await perform(async () => {
    await page.getByRole('button', { name: 'Placement', exact: true }).click();
    await page.getByRole('option', { name: 'Fit in canvas', exact: true }).click();
  });
  await page.locator('[data-ui="editor.floating.layers.mode.canvas-size"]').click();
  const lock = page.getByRole('button', { name: 'Keep aspect ratio', exact: true });
  if ((await lock.getAttribute('aria-pressed')) === 'true') await lock.click();
  const dimensions = page.locator('[data-size-panel-dimensions] input');
  await dimensions.nth(0).fill('100');
  await dimensions.nth(0).press('Tab');
  await dimensions.nth(1).fill('100');
  await dimensions.nth(1).press('Tab');
  await perform(() => page.getByRole('button', { name: 'Crop', exact: true }).last().click());
  const cropped = await bounds();
  expect(cropped.canvas).toEqual([100, 100]);
  await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
  const croppedIndex = await index();
  await perform(() =>
    page
      .locator('[data-ui="window-header-settings"]')
      .getByRole('button', { name: 'Browser', exact: true })
      .click()
  );
  const fitted = await bounds();
  expect(fitted.canvas).toEqual([100, 100]);
  await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
  await expect.poll(index).toBe(croppedIndex);
  await expect
    .poll(async () =>
      Math.max(...(await bounds()).source.map((v, i) => Math.abs(v - cropped.source[i]!)))
    )
    .toBeLessThan(0.001);
  expect((await bounds()).canvas).toEqual([100, 100]);
  await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
  await expect.poll(index).toBe(croppedIndex + 1);
  await expect
    .poll(async () =>
      Math.max(...(await bounds()).source.map((v, i) => Math.abs(v - fitted.source[i]!)))
    )
    .toBeLessThan(0.001);
  expect((await bounds()).canvas).toEqual([100, 100]);
  await page.screenshot({ path: info.outputPath('small-canvas.png'), fullPage: false });
});

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  for (const paint of ['solid', 'gradient'] as const) {
    test(`header theme preserves ${paint} background pixels ${name}`, async ({
      page,
      hostOrigin,
    }, info) => {
      await page.setViewportSize(size);
      const dataUrl = await page.evaluate(() => {
        const image = document.createElement('canvas');
        image.width = 2560;
        image.height = 1305;
        const context = image.getContext('2d')!;
        context.fillStyle = '#445566';
        context.fillRect(0, 0, image.width, image.height);
        return image.toDataURL();
      });
      await applyHarnessBootstrap(page, {
        storage: { 'sniptale-locale-preference': 'en' },
        editorBootstrapPayload: { dataUrl, title: 'Header background proof' },
      });
      await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
      await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
        )
        .toBeGreaterThan(0);
      await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
      await page.getByRole('button', { name: 'Color', exact: true }).click();
      const presets = page.locator('[data-ui="editor.frame.paint-presets"]');
      await (
        paint === 'solid'
          ? presets.locator('button[aria-label^="#"]').last()
          : presets.locator('button[aria-label]:not([aria-label^="#"])').first()
      ).click();
      await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
      const settings = page.locator('[data-ui="window-header-settings"]');
      await settings.getByRole('button', { name: 'Application', exact: true }).click();
      await expect
        .poll(() =>
          page.evaluate(() =>
            window
              .__sniptaleEditorHarness!.getCanvasObjects()
              .some((o) => o['sniptaleType'] === 'browser-frame')
          )
        )
        .toBe(true);
      const snapshot = () =>
        page.evaluate(() => {
          const boundary = document
            .querySelector('[data-ui="editor.canvas.document-boundary"]')!
            .getBoundingClientRect();
          const canvas = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')!;
          const rect = canvas.getBoundingClientRect();
          const context = canvas.getContext('2d')!;
          const samples = [0.05, 0.5, 0.95].map((fraction) =>
            Array.from(
              context.getImageData(
                Math.round(((boundary.right - 3 - rect.left) * canvas.width) / rect.width),
                Math.round(
                  ((boundary.top + boundary.height * fraction - rect.top) * canvas.height) /
                    rect.height
                ),
                1,
                1
              ).data
            )
          );
          const state = window.__sniptaleEditorHarness!.getInteractionState();
          return {
            samples,
            frame: state.frame,
            objects: window
              .__sniptaleEditorHarness!.getCanvasObjects()
              .filter((o) => o['sniptaleType'] !== 'browser-frame')
              .map(({ src: _src, ...geometry }) => geometry),
          };
        });
      await page.evaluate(() => window.__sniptaleEditorHarness!.setZoomLevel(0.25));
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyMuted)
        )
        .toBe(0);
      await expect
        .poll(async () => (await snapshot()).samples.every((sample) => sample[3] === 255))
        .toBe(true);
      const before = await snapshot();
      for (const theme of ['Dark', 'Light']) {
        const index = await page.evaluate(
          () => window.__sniptaleEditorHarness!.getInteractionState().historyIndex
        );
        await settings.getByRole('button', { name: theme, exact: true }).click();
        await expect
          .poll(() =>
            page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex)
          )
          .toBe(index + 1);
        await expect.poll(snapshot).toEqual(before);
        await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
        await expect
          .poll(() =>
            page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex)
          )
          .toBe(index);
        await expect.poll(snapshot).toEqual(before);
        await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
        await expect
          .poll(() =>
            page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex)
          )
          .toBe(index + 1);
        await expect.poll(snapshot).toEqual(before);
      }
      await page.screenshot({
        path: info.outputPath(`${paint}-background-header-theme.png`),
        fullPage: false,
      });
    });
  }
}

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`padding refreshes the visible joined browser header ${name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(size);
    const dimensions = { width: 2560, height: 1440 };
    const dataUrl = await page.evaluate(({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#446688';
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL();
    }, dimensions);
    await applyHarnessBootstrap(page, {
      editorBootstrapPayload: { dataUrl, title: 'Padding proof' },
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.addInitScript(() => localStorage.setItem('sniptale-locale-preference', 'en'));
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await expect
      .poll(() =>
        page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
      )
      .toBeGreaterThan(0);
    const history = () =>
      page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex);
    const perform = async (action: () => Promise<unknown>) => {
      const index = await history();
      await action();
      await expect.poll(history).toBe(index + 1);
    };
    await page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
    await perform(() =>
      page
        .locator('[data-ui="window-header-settings"]')
        .getByRole('button', { name: 'Browser', exact: true })
        .click()
    );
    await page.locator('summary').filter({ hasText: 'Composition' }).click();
    await page.getByRole('button', { name: 'Placement', exact: true }).click();
    await perform(() => page.getByRole('option', { name: 'Fit in canvas', exact: true }).click());
    await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
    await perform(() => page.getByRole('button', { name: 'Image', exact: true }).click());
    await page.getByRole('button', { name: 'Canvas size', exact: true }).click();
    await perform(() => page.getByRole('option', { name: 'Fit image', exact: true }).click());
    const pixels = () =>
      page.evaluate(({ width, height }) => {
        const header = window
          .__sniptaleEditorHarness!.getCanvasObjects()
          .find((o) => o['sniptaleType'] === 'browser-frame')!;
        const source = window
          .__sniptaleEditorHarness!.getCanvasObjects()
          .find((o) => o['sniptaleType'] === 'source-image')!;
        const doc = document
          .querySelector('[data-ui="editor.canvas.document-checkerboard"]')!
          .getBoundingClientRect();
        const canvas = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')!;
        const box = canvas.getBoundingClientRect();
        const context = canvas.getContext('2d')!;
        const pixel = (y: number) =>
          Array.from(
            context.getImageData(
              Math.round(
                ((doc.left +
                  ((Number(header['left']) + Number(header['scaledWidth']) * 0.65) * doc.width) /
                    width -
                  box.left) *
                  canvas.width) /
                  box.width
              ),
              Math.round(
                ((doc.top + (y * doc.height) / height - box.top) * canvas.height) / box.height
              ),
              1,
              1
            ).data
          );
        return {
          top: Number(header['top']),
          inside: pixel(Number(header['top']) + 4),
          above: pixel(Number(header['top']) - 4),
          sourceTop: pixel(Number(source['top']) + 4),
          sourceBottom: pixel(Number(source['top']) + Number(source['scaledHeight']) - 4),
        };
      }, dimensions);
    const checkPixels = async (padding: number) => {
      // The light header fill must start at its model edge, never above it.
      await expect.poll(async () => (await pixels()).inside).toEqual([223, 225, 230, 255]);
      await expect.poll(async () => (await pixels()).top).toBeCloseTo(padding, 3);
      await expect.poll(async () => (await pixels()).sourceTop).toEqual([68, 102, 136, 255]);
      await expect.poll(async () => (await pixels()).sourceBottom).toEqual([68, 102, 136, 255]);
      if (padding > 0)
        await expect
          .poll(async () => (await pixels()).above.slice(0, 3))
          .not.toEqual([223, 225, 230]);
    };
    const paddingFields = page.locator('[data-ui="editor.frame.padding-fields"]');
    const paddingInput = paddingFields.getByRole('textbox').first();
    const paddingEntry = paddingFields.locator('.sniptale-numeric-entry').first();
    await paddingEntry.hover();
    await expect(paddingFields.locator('[data-ui="editor.frame.padding-slider"]')).toHaveCount(0);
    await expect(paddingFields.locator('input[type="range"]')).toHaveCount(0);
    await expect(paddingFields.getByRole('slider', { includeHidden: true })).toHaveCount(0);
    for (const padding of [0, 115, 0, 115, 0]) {
      await perform(async () => {
        await paddingEntry.hover();
        const box = (await paddingEntry.boundingBox())!;
        const current = Number(await paddingInput.inputValue());
        const startX = Math.round(box.x + box.width / 2);
        const startY = Math.round(box.y + box.height / 2);
        const delta = padding - current;
        const dragX =
          padding === 0 ? startX - Math.ceil(current / 1.25) - 8 : startX + delta / 1.25;
        await page.keyboard.down('Alt');
        try {
          await page.mouse.move(startX, startY);
          await page.mouse.down();
          await page.mouse.move(dragX, startY, { steps: 8 });
          await expect(paddingInput).toHaveValue(String(padding));
          await checkPixels(padding);
          await page.mouse.up();
        } finally {
          await page.keyboard.up('Alt');
        }
      });
      await checkPixels(padding);
      await page.screenshot({
        path: info.outputPath(`joined-header-padding-${padding}.png`),
        fullPage: false,
      });
    }
    const finalIndex = await history();
    await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
    await expect.poll(history).toBe(finalIndex - 1);
    await checkPixels(115);
    await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
    await expect.poll(history).toBe(finalIndex);
    await checkPixels(0);
  });
}
