import { createEmptyVideoProject } from '../../../../apps/extension/src/features/video/project/factories/creation';
import { fileURLToPath } from 'node:url';
import { openNumericControl } from '../support/inspector-numeric';
import {
  encodedNativeVideoSamples,
  readEncodedAudioWindows,
} from '../support/native-video-export-proof';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { readNativeVideoProject } from '../support/native-video-project';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { parseHydratableVideoProject } from '../../../../apps/extension/src/features/video/project/validation/root';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { checkInspectorLabels } from '../support/inspector-utilities';
import { test } from '../support/extension-fixture';
import {
  countPersistedEffectInstances,
  countResponsiveAnimationFrames,
  createTransitionE2eProject,
  LOTTIE_ANNOTATION_FIXTURE,
  importAndApplyEffect,
  applyBuiltinSourceFilter,
  chooseGlTransition,
  readAnimationFixtureSource,
  importEffectFile,
  importVideoInput,
  openEffectVideoEditorHarness,
  readPreviewCanvasSignature,
} from './extension-critical-video-effects.helpers';
import {
  applyHarnessBootstrap,
  VIDEO_EDITOR_PAUSE_LABEL,
  VIDEO_EDITOR_PLAY_LABEL,
} from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';

test('Lottie catalog enable toggle stays live in Chromium IndexedDB', async ({
  page,
  extensionId,
}) => {
  const hostOrigin = `chrome-extension://${extensionId}`;
  await page.goto(`${hostOrigin}/apps/extension/src/video-editor/index.html`);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page
    .getByRole('button', { name: translate('videoEditor.app.newProjectAction', 'en'), exact: true })
    .click();
  await importEffectFile(page, {
    documentId: 'e2e-title',
    fixturePath: LOTTIE_ANNOTATION_FIXTURE,
    locale: 'en',
  });

  const settings = await page.context().newPage();
  try {
    await settings.goto(
      `${hostOrigin}/apps/extension/src/settings/index.html?section=video-effects`
    );
    const row = settings
      .locator('[data-settings-collection-item]')
      .filter({ hasText: 'E2E e2e-title' });
    const toggle = row.getByRole('switch');
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await page.bringToFront();
    // Headless Chromium keeps both pages focused; deliver the real return-to-editor event.
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    await expect(page.locator('[data-effect-document="e2e-title"]')).toHaveCount(0);
    await settings.bringToFront();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.bringToFront();
    // Headless Chromium keeps both pages focused; deliver the real return-to-editor event.
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    await expect(page.locator('[data-effect-document="e2e-title"]')).toBeVisible();
  } finally {
    await settings.close();
  }
  expect(pageErrors).toEqual([]);
});

test('Lottie playback keeps the video editor responsive', async ({ page, hostOrigin }, info) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await openEffectVideoEditorHarness(page, hostOrigin);
  await importAndApplyEffect(page, {
    documentId: 'e2e-title',
    fixturePath: LOTTIE_ANNOTATION_FIXTURE,
  });
  await verifyEffectInspector(page, info, 'annotation');
  await expect(page.locator('[data-playback-counter="true"]')).toContainText('0:03.0');

  const playButton = page.getByRole('button', { name: VIDEO_EDITOR_PLAY_LABEL, exact: true });
  await expect(playButton).toBeEnabled();
  await playButton.click();

  await expect(page.locator('iframe[src*="effect-runtime-sandbox"]')).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: VIDEO_EDITOR_PAUSE_LABEL, exact: true })
  ).toBeVisible();
  expect(await countResponsiveAnimationFrames(page, 1_500)).toBeGreaterThan(1);

  await page.getByRole('button', { name: VIDEO_EDITOR_PAUSE_LABEL, exact: true }).click();
  expect(pageErrors.filter((message) => /EffectV1|effect runtime/iu.test(message))).toEqual([]);
});

test('source-filter playback keeps video input rendering responsive', async ({
  page,
  hostOrigin,
}, info) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(`${message.location().url}: ${message.text()}`);
    }
  });

  await page.setViewportSize({ height: 2160, width: 3840 });
  await openEffectVideoEditorHarness(page, hostOrigin);
  await importVideoInput(page);
  const visualInputSignature = await readPreviewCanvasSignature(page);
  const sandboxCount = await page.locator('iframe[src*="effect-runtime-sandbox"]').count();
  await applyBuiltinSourceFilter(page);
  const inspector = page.locator('[data-ui="video-editor.inspector.content"]');
  const added = inspector.locator('[data-section="filters"] [data-source-filter-id]');
  await expect(added).toBeVisible();
  await expect(added.locator('button[aria-expanded]').first()).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  await page.screenshot({ path: info.outputPath('applied-filter.png'), fullPage: false });
  await expect
    .poll(
      async () =>
        (await readNativeVideoProject(page))?.clips.flatMap((clip) =>
          clip.type === 'VIDEO' ? (clip.sourceFilters?.filters ?? []) : []
        ).length
    )
    .toBe(1);
  await expect.poll(() => countPersistedEffectInstances(page)).toBe(0);
  await expect
    .poll(() => readPreviewCanvasSignature(page), {
      message: `Source-filter preview did not change. Console errors: ${consoleErrors.join(' | ')}`,
    })
    .not.toBe(visualInputSignature);
  await page.getByRole('button', { name: VIDEO_EDITOR_PLAY_LABEL, exact: true }).click();
  await expect(page.locator('iframe[src*="effect-runtime-sandbox"]')).toHaveCount(sandboxCount);
  expect(await countResponsiveAnimationFrames(page, 2_000)).toBeGreaterThan(1);

  await page.getByRole('button', { name: VIDEO_EDITOR_PAUSE_LABEL, exact: true }).click();
  expect(consoleErrors).toEqual([]);
  expect(pageErrors.filter((message) => /EffectV1|effect runtime/iu.test(message))).toEqual([]);
});

test('GL transition playback keeps the junction responsive', async ({ page, hostOrigin }, info) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  const project = createTransitionE2eProject();
  await page.setViewportSize({ height: 2160, width: 3840 });
  await openEffectVideoEditorHarness(page, hostOrigin, project);
  await expect(page.locator('[data-project-timeline-clip="e2e-transition-leading"]')).toBeVisible();
  const sandboxCount = await page.locator('iframe[src*="effect-runtime-sandbox"]').count();
  const initial = (await readNativeVideoProject(page))?.transitions?.[0];
  if (!initial) throw new Error('Expected a canonical visual join');
  await chooseGlTransition(page);
  const inspector = page.locator('[data-ui="video-editor.inspector.content"]');
  await expect(inspector.locator('[data-ui="shared.ui.gl-transition-fields"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath('applied-transition.png'), fullPage: false });
  await expect
    .poll(async () => (await readNativeVideoProject(page))?.transitions?.[0])
    .toMatchObject({ ...initial, kind: 'gl', selection: { name: 'CrossZoom' } });
  await expect.poll(() => countPersistedEffectInstances(page)).toBe(0);

  await page.getByRole('button', { name: VIDEO_EDITOR_PLAY_LABEL, exact: true }).click();
  await expect(page.locator('iframe[src*="effect-runtime-sandbox"]')).toHaveCount(sandboxCount);
  expect(await countResponsiveAnimationFrames(page, 1_500)).toBeGreaterThan(1);

  const pauseButton = page.getByRole('button', { name: VIDEO_EDITOR_PAUSE_LABEL, exact: true });
  if (await pauseButton.isVisible()) {
    await pauseButton.click();
  } else {
    await expect(
      page.getByRole('button', { name: VIDEO_EDITOR_PLAY_LABEL, exact: true })
    ).toBeVisible();
  }
  expect(consoleErrors).toEqual([]);
});

async function verifyEffectInspector(page: Page, info: TestInfo, kind: string) {
  const panel = page.locator('[data-ui="video-editor.inspector.content"]');
  await expect(panel).toBeVisible();
  if (!(await panel.locator('[data-presentation="all"]').isVisible())) {
    await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
  }
  await expect(panel.locator('[data-effect-instance]').first()).toBeVisible();
  for (const width of [280, 420]) {
    await page
      .locator('[data-ui="video-editor.floating.context-inspector"]')
      .evaluate((node, value) => {
        if (node instanceof HTMLElement) node.style.width = `${value}px`;
      }, width);
    await checkInspectorLabels(panel);
    await expect
      .poll(() => panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
      .toBe(true);
    await page.screenshot({ path: info.outputPath(`${kind}-inspector-${width}.png`) });
    await panel.locator('[data-effect-instance]').first().scrollIntoViewIfNeeded();
    await panel.screenshot({ path: info.outputPath(`${kind}-parameters-${width}.png`) });
  }
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`applied Lottie survives catalog replacement ${viewport.name}`, async ({
    page,
    extensionId,
  }, info) => {
    test.setTimeout(90000);
    page.setDefaultTimeout(10000);
    await page.setViewportSize({ ...viewport.size });
    const origin = `chrome-extension://${extensionId}`;
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const settings = await page.context().newPage();
    await settings.setViewportSize({ ...viewport.size });
    await page.bringToFront();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(`${origin}/apps/extension/src/video-editor/index.html`);
      await page
        .getByRole('button', {
          name: label('videoEditor.app.newProjectAction'),
          exact: true,
        })
        .click();
      await openNativeCatalog(page);
      await importEffectFile(page, {
        documentId: 'e2e-title',
        fixturePath: LOTTIE_ANNOTATION_FIXTURE,
        locale: 'en',
      });
      const document = page.locator('[data-effect-document="e2e-title"]');
      const apply = document.getByRole('button', {
        name: label('videoEditor.effectsLibrary.applyToScene'),
        exact: true,
      });
      await document.hover();
      await apply.click();
      await page.locator('[data-ui="video-editor.materials.close"]').click();
      await expect
        .poll(async () => (await readCurrentCatalogProject(page))?.effectInstances?.length)
        .toBe(1);
      const before = (await readCurrentCatalogProject(page))!;
      const oldInstance = before.effectInstances![0]!;
      expect(oldInstance.controls['accent']).toBe('#5f7cff');
      const host = before.clips.find(
        (clip) => clip.type === 'EFFECT' && clip.effectInstanceId === oldInstance.id
      )!;
      expect(host.transform.rotation).toBe(0);
      expect(host.transform.opacity).toBe(1);
      expect(host.transform.height).toBeGreaterThan(320);
      // Sample the opaque panel interior, away from text and animated foreground.
      const pixel = () =>
        page.locator('[data-preview-stage-canvas]').evaluate(
          (node: HTMLCanvasElement, point) => {
            const scale = Math.min(node.width / point.width, node.height / point.height);
            const x = (node.width - point.width * scale) / 2 + point.x * scale;
            const y = (node.height - point.height * scale) / 2 + point.y * scale;
            const sample = globalThis.document.createElement('canvas');
            sample.width = node.width;
            sample.height = node.height;
            const context = sample.getContext('2d')!;
            context.drawImage(node, 0, 0);
            return Array.from(context.getImageData(Math.round(x), Math.round(y), 1, 1).data);
          },
          {
            width: before.width,
            height: before.height,
            x: host.transform.x + 200,
            y: host.transform.y + 320,
          }
        );
      expect(before.width / before.height).toBe(16 / 9);
      await expect.poll(pixel).toEqual([16, 19, 29, 255]);
      const baselinePixel = await pixel();
      const baselineFrame = await readPreviewCanvasSignature(page);
      await settings.goto(`${origin}/apps/extension/src/settings/index.html?section=video-effects`);
      const row = settings
        .locator('[data-settings-collection-item]')
        .filter({ hasText: 'E2E e2e-title' });
      await expect(row).toHaveCount(1);
      await row
        .getByRole('button', { name: label('settings.collection.actions.delete'), exact: true })
        .click();
      const confirm = settings.getByRole('alertdialog');
      await confirm
        .getByRole('button', { name: label('common.actions.delete'), exact: true })
        .click();
      await expect(row).toHaveCount(0);
      await page.bringToFront();
      // Headless Chromium keeps both pages focused; use the existing catalog return event.
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
      expect(await readCurrentCatalogProject(page)).toEqual(before);
      await expect.poll(() => readPreviewCanvasSignature(page)).toBe(baselineFrame);
      await page.screenshot({
        path: info.outputPath('applied-after-catalog-delete.png'),
        fullPage: false,
      });
      await page.reload();
      await expect(page.locator('[data-ui="video-editor.timeline.surface"]')).toBeVisible();
      expect(await readCurrentCatalogProject(page)).toEqual(before);
      await expect.poll(pixel).toEqual(baselinePixel);
      await openNativeCatalog(page);
      const dock = page.locator('[data-ui="video-editor.effects-library.dock"]');
      const original = await readAnimationFixtureSource(LOTTIE_ANNOTATION_FIXTURE, 'e2e-title');
      const parsedReplacement = parseAnimationTemplateSource(original);
      if (!parsedReplacement.template) throw new Error('Invalid replacement animation');
      const changed = parsedReplacement.template;
      const accent = changed.controls.find((control) => control.id === 'accent');
      if (accent?.kind !== 'color') throw new Error('Replacement colour control unavailable');
      accent.defaultValue = '#00ff00';
      const panelColor = changed.controls.find((control) => control.id === 'panel');
      if (panelColor?.kind !== 'color') throw new Error('Replacement panel control unavailable');
      panelColor.defaultValue = '#ec4899';
      for (const preset of changed.controlPresets ?? [])
        if ('accent' in preset.values) preset.values.accent = '#00ff00';
      const replacement = JSON.stringify(changed);
      expect(replacement).not.toBe(original);
      const chooser = page.waitForEvent('filechooser');
      await dock
        .getByRole('button', { name: label('videoEditor.effectsLibrary.importPack'), exact: true })
        .click();
      await (
        await chooser
      ).setFiles({
        name: 'e2e-title.sniptale-animation.json',
        mimeType: 'application/json',
        buffer: Buffer.from(replacement),
      });
      await page.locator('[data-ui="video-editor.library-tab.annotations"]').click();
      await expect(document).toBeVisible();
      expect(await readCurrentCatalogProject(page)).toEqual(before);
      await expect.poll(pixel).toEqual(baselinePixel);
      await document.hover();
      await document.getByTitle(label('videoEditor.app.materialsAppend'), { exact: true }).click();
      await expect
        .poll(async () => (await readCurrentCatalogProject(page))?.effectInstances?.length)
        .toBe(2);
      const after = (await readCurrentCatalogProject(page))!;
      expect(after.effectInstances!.find(({ id }) => id === oldInstance.id)).toEqual(oldInstance);
      expect(after.effectSnapshots!.find(({ id }) => id === oldInstance.snapshotId)).toEqual(
        before.effectSnapshots!.find(({ id }) => id === oldInstance.snapshotId)
      );
      const added = after.effectInstances!.find(({ id }) => id !== oldInstance.id)!;
      expect(added.controls['accent']).toBe('#00ff00');
      expect(added.startTime).toBe(before.duration);
      expect(added.snapshotId).not.toBe(oldInstance.snapshotId);
      expect(after.effectSnapshots).toHaveLength(2);
      await page.locator('[data-ui="video-editor.materials.close"]').click();
      await page.screenshot({
        path: info.outputPath('applied-after-catalog-reimport.png'),
        fullPage: false,
      });
      expect(errors).toEqual([]);
    } finally {
      await settings.close();
    }
  });
}

async function openNativeCatalog(page: Page) {
  await expect(page.locator('[data-ui="video-editor.timeline.surface"]')).toBeVisible();
  await page
    .locator(
      '[data-ui="video-editor.viewer.open-effects"], [data-ui="video-editor.library-tab.effects"]'
    )
    .first()
    .click();
  await expect(page.locator('[data-ui="video-editor.effects-library.dock"]')).toBeVisible();
  await page.locator('[data-ui="video-editor.library-tab.annotations"]').click();
}

async function readCurrentCatalogProject(page: Page) {
  const id = new URL(page.url()).searchParams.get('project');
  if (!id) throw new Error('The editor URL must identify the saved project.');
  const value = await page.evaluate(
    (projectId) =>
      new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open('sniptale-db');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const read = db
            .transaction('video_projects')
            .objectStore('video_projects')
            .get(projectId);
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
        };
      }),
    id
  );
  return typeof value === 'object' && value !== null && 'project' in value
    ? parseHydratableVideoProject(value.project)
    : null;
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`create GL from cut and restore timing with Undo and Redo ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const project = createTransitionE2eProject();
    project.transitions = [];
    const first = project.clips[0]!;
    const second = project.clips[1]!;
    first.name = 'Opening';
    second.name = 'Ending';
    first.duration = 2;
    second.startTime = 2;
    second.duration = 2;
    project.duration = 4;
    await openEffectVideoEditorHarness(page, hostOrigin, project);
    const clip = page.locator(`[data-project-timeline-clip="${first.id}"]`);
    await clip.click();
    await chooseGlTransition(page);
    const read = async (target: Page = page) => {
      const current = await readNativeVideoProject(target);
      return {
        start: current?.clips.find((item) => item.id === second.id)?.startTime,
        joins: current?.transitions ?? [],
      };
    };
    const applied = {
      start: 1.5,
      joins: [
        {
          kind: 'gl',
          leadingClipId: first.id,
          trailingClipId: second.id,
          duration: 0.5,
          selection: { name: 'CrossZoom' },
        },
      ],
    };
    await expect.poll(() => read()).toMatchObject(applied);
    await expect(page.locator('[data-ui="shared.ui.gl-transition-fields"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath('created-join.png'), fullPage: false });
    await page.keyboard.press('Control+z');
    await expect.poll(() => read()).toEqual({ start: 2, joins: [] });
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => read()).toMatchObject(applied);
    const zone = page.locator('[data-ui="timeline.track-transition-zone"]');
    await expect(zone).toHaveCount(1);
    const reopened = await page.context().newPage();
    try {
      await reopened.setViewportSize(viewport.size);
      await applyHarnessBootstrap(reopened, { preserveMediaLibrary: true });
      await reopened.goto(page.url());
      await reopened.locator(`[data-project-timeline-clip="${first.id}"]`).waitFor();
      await reopened.reload();
      await expect(reopened.locator('[data-ui="timeline.track-transition-zone"]')).toHaveCount(1);
      await expect.poll(() => read(reopened)).toMatchObject(applied);
      const originalId = (await read(reopened)).joins[0]!.id;
      for (const edge of ['start', 'end']) {
        const handle = reopened.locator(`[data-transition-trim="${edge}"]`);
        await handle.scrollIntoViewIfNeeded();
        const box = (await handle.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await reopened.keyboard.down('Alt');
        await reopened.mouse.move(x, y);
        await reopened.mouse.down();
        await reopened.mouse.move(x + (edge === 'start' ? 22 : -22), y, { steps: 5 });
        await reopened.mouse.up();
        await reopened.keyboard.up('Alt');
        await expect.poll(async () => (await read(reopened)).joins[0]?.duration).toBeLessThan(0.5);
        await expect.poll(async () => (await read(reopened)).joins[0]?.id).toBe(originalId);
        await reopened.keyboard.press('Control+z');
        await expect.poll(() => read(reopened)).toMatchObject(applied);
      }
      const moveTrailing = async (delta: number) => {
        const body = reopened.locator(`[data-project-timeline-clip="${second.id}"]`);
        await body.scrollIntoViewIfNeeded();
        const box = (await body.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await reopened.keyboard.down('Alt');
        await reopened.mouse.move(x, y);
        await reopened.mouse.down();
        await reopened.mouse.move(x + (delta * box.width) / 2, y, { steps: 10 });
        await reopened.mouse.up();
        await reopened.keyboard.up('Alt');
      };
      await moveTrailing(0.65);
      await expect
        .poll(async () => (await readNativeVideoProject(reopened))?.inactiveTransitions)
        .toMatchObject([{ id: originalId, selection: { name: 'CrossZoom' } }]);
      await reopened.reload();
      await reopened.locator(`[data-project-timeline-clip="${second.id}"]`).waitFor();
      await expect(reopened.locator('[data-ui="timeline.track-transition-zone"]')).toHaveCount(0);
      await moveTrailing(-0.65);
      await expect
        .poll(async () => (await read(reopened)).joins)
        .toMatchObject([{ id: originalId, selection: { name: 'CrossZoom' } }]);
      await expect(reopened.locator('[data-ui="timeline.track-transition-zone"]')).toHaveCount(1);
      await reopened.screenshot({ path: info.outputPath('restored-pair.png'), fullPage: false });
    } finally {
      await reopened.close();
    }
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`catalog search opens the selected clip filter and motion controls ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    await openEffectVideoEditorHarness(page, hostOrigin);
    await importVideoInput(page);
    const history = page.locator('[data-ui="video-editor.timeline.history-lane"]');
    const historyToggle = page.locator('[data-ui="video-editor.timeline.toolbar.telemetry-lane"]');
    await expect(history).toHaveCount(0);
    await historyToggle.click();
    await history.click();
    await expect(page.locator('[data-ui="video-editor.timeline.toolbar.add-click"]')).toBeVisible();
    await historyToggle.click();
    await expect(history).toHaveCount(0);
    const clip = page.locator('[data-project-timeline-clip]').first();
    await clip.click();
    const add = page.locator('[data-ui="video-editor.timeline.toolbar.add-effect"]');
    await add.press('Enter');
    const dock = page.locator('[data-ui="video-editor.effects-library.dock"]');
    const query = dock.getByPlaceholder(
      translate('videoEditor.sidebar.librarySearchPlaceholder', 'ru')
    );
    await expect(query).toBeVisible();
    await page.screenshot({ path: info.outputPath('catalog-list.png'), fullPage: false });
    await query.fill('zzzzzz');
    await expect(dock.getByRole('status')).toContainText(
      translate('videoEditor.effectsLibrary.noMatches', 'ru')
    );
    await query.fill('размыт');
    await dock
      .getByRole('button', {
        name: translate('videoEditor.sidebar.sourceFiltersAddBlur', 'ru'),
        exact: true,
      })
      .click();
    await expect(page.locator('[data-section="filters"] [data-source-filter-id]')).toBeVisible();
    await expect(dock.locator('[data-source-filter-id]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('catalog-filter.png'), fullPage: false });
    for (const id of ['source-cursor', 'source-styles', 'source-cursor']) {
      await query.fill('');
      await dock.locator(`[data-ui="video-editor.effects-library.add-${id}"]`).click();
      const details = page.locator(`[data-clip-detail="${id}"] > details`);
      await expect(details).toHaveAttribute('open', '');
      await expect(details.locator('summary').first()).toBeInViewport();
      await details.locator('summary').first().click();
      await expect(details).not.toHaveAttribute('open', '');
    }
    await query.fill('3D');
    await dock.locator('[data-ui="video-editor.effects-library.add-3d"]').press('Enter');
    await expect
      .poll(async () =>
        (await readNativeVideoProject(page))?.motionRegions?.map((item) => item.effect)
      )
      .toEqual(['3d']);
    await expect(
      page.locator('[data-ui="video-editor.inspector.content"] [data-section="zoom"]')
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('catalog-3d.png'), fullPage: false });
    const toggle = clip.locator('[data-clip-effects]');
    await toggle.click();
    const row = page.locator('[data-fx-kind="motion"]');
    await expect(row).toHaveCount(1);
    await expect(page.locator('[data-fx-kind="filters"]')).toHaveCount(1);
    const pin = clip.getByRole('button', {
      name: translate('videoEditor.effectsLibrary.pinTimelineEffects', 'ru'),
    });
    await pin.click();
    await expect(clip.locator('[aria-pressed="true"]')).toHaveCount(1);
    await row.scrollIntoViewIfNeeded();
    const box = (await row.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width * 0.45, box.y + box.height / 2);
    const keys = async () => (await readNativeVideoProject(page))?.motionRegions?.[0]?.keys;
    await expect.poll(async () => (await keys())?.length).toBe(3);
    const key = (await keys())![1]!;
    const diamond = row.locator(`[data-fx-key="${key.id}"]`);
    await diamond.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('fx-keys.png'), fullPage: false });
    const from = (await diamond.boundingBox())!;
    const moveKey = async () => {
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + box.width * 0.15, from.y + from.height / 2, {
        steps: 8,
      });
    };
    await moveKey();
    await expect.poll(async () => (await diamond.boundingBox())!.x).toBeGreaterThan(from.x + 1);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect
      .poll(async () => Math.abs((await diamond.boundingBox())!.x - from.x))
      .toBeLessThan(1);
    expect((await keys())![1]).toEqual(key);
    await moveKey();
    await page.mouse.up();
    await expect.poll(async () => (await keys())?.[1]?.at).toBeGreaterThan(key.at);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await keys())?.[1]?.at).toBeCloseTo(key.at, 6);
    await toggle.click();
    await expect(row).toHaveCount(0);
    expect(await keys()).toHaveLength(3);
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`overlapping layers select and rotate only the chosen clip ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const project = createTransitionE2eProject();
    project.transitions = [];
    const upper = project.clips[0]!;
    const lower = project.clips[1]!;
    upper.name = 'Foreground';
    project.tracks[0]!.name = 'Titles';
    if (upper.type === 'TEXT') upper.text = 'First';
    if (lower.type === 'TEXT') lower.text = 'Second';
    lower.name = 'Backdrop';
    for (const clip of project.clips) {
      clip.startTime = 0;
      clip.duration = 2;
      clip.transform.x = (project.width - clip.transform.width) / 2;
      clip.transform.y = (project.height - clip.transform.height) / 2;
    }
    upper.trackId = project.tracks[0]!.id;
    project.tracks.forEach((track, index) => {
      track.order = index;
    });
    await openEffectVideoEditorHarness(page, hostOrigin, project);
    await expect(page.locator(`[data-project-timeline-clip="${lower.id}"]`)).toBeVisible();
    const stage = page.locator('[data-ui="video.preview.stage.root"]');
    const rotate = stage.locator('[data-preview-rotation-handle]');
    await stage.click();
    await expect(rotate).toBeVisible();
    await stage.click({ button: 'right' });
    const items = page.getByRole('menuitemradio');
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText(upper.name);
    await expect(items.first()).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(items).toHaveCount(0);
    await expect(stage).toBeFocused();
    await stage.click({ button: 'right' });
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.last()).toBeFocused();
    await page.screenshot({ path: info.outputPath('overlap.png'), fullPage: false });
    await page.keyboard.press('Enter');
    await expect(items).toHaveCount(0);
    await stage.click({ button: 'right' });
    await expect(items.last()).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    const bounds = (await stage.boundingBox())!;
    await rotate.hover();
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.65, bounds.y + bounds.height / 2, {
      steps: 6,
    });
    await page.mouse.up();
    const read = async () =>
      (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === lower.id)?.transform;
    await expect.poll(async () => (await read())?.rotation).toBeGreaterThan(45);
    expect(await read()).toMatchObject({
      width: lower.transform.width,
      height: lower.transform.height,
    });
    expect(
      (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === upper.id)?.transform
    ).toEqual(upper.transform);
    await page.screenshot({ path: info.outputPath('rotated.png'), fullPage: false });
    await page.keyboard.press('Control+z');
    await expect.poll(read).toEqual(lower.transform);
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`drag built-in tools to an explicit clip at the pointer ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    await openEffectVideoEditorHarness(page, hostOrigin);
    await importVideoInput(page);
    const clip = page.locator('[data-project-timeline-clip]').first();
    await clip.click();
    const id = await clip.getAttribute('data-project-timeline-clip');
    await page.locator('[data-ui="video-editor.timeline.toolbar.add-effect"]').click();
    const dock = page.locator('[data-ui="video-editor.effects-library.dock"]');
    const query = dock.getByPlaceholder(
      translate('videoEditor.sidebar.librarySearchPlaceholder', 'ru')
    );
    await query.fill('размыт');
    const blur = dock.getByRole('button', {
      name: translate('videoEditor.sidebar.sourceFiltersAddBlur', 'ru'),
      exact: true,
    });
    await blur.dragTo(clip);
    await expect(page.locator('[data-section="filters"] [data-source-filter-id]')).toBeVisible();
    await query.fill('3D');
    const tool = dock.locator('[data-ui="video-editor.effects-library.add-3d"]');
    await tool.hover();
    await page.mouse.down();
    const box = (await clip.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    const hint = page.locator('[data-ui="timeline.tool-preview"]');
    await expect(hint).toContainText('–');
    await page.screenshot({ path: info.outputPath('drop-hover.png'), fullPage: false });
    await page.mouse.up();
    await expect(hint).toHaveCount(0);
    await expect
      .poll(async () => (await readNativeVideoProject(page))?.motionRegions)
      .toMatchObject([{ effect: '3d', sourceBinding: { clipId: id } }]);
    const project = (await readNativeVideoProject(page))!;
    const start = project.motionRegions![0]!.startTime;
    const owner = project.clips.find((item) => item.id === id)!;
    expect(start).toBeGreaterThan(owner.startTime);
    expect(start).toBeLessThan(owner.startTime + owner.duration);
    await page.screenshot({ path: info.outputPath('drop-3d.png'), fullPage: false });
    await page.keyboard.press('Control+z');
    await expect
      .poll(async () => (await readNativeVideoProject(page))?.motionRegions ?? [])
      .toEqual([]);
  });

  test(`drag built-in GL to cut without selecting an edge ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const project = createTransitionE2eProject();
    project.transitions = [];
    const first = project.clips[0]!,
      second = project.clips[1]!;
    first.name = 'Opening';
    second.name = 'Ending';
    if (first.type === 'TEXT') first.text = first.name;
    if (second.type === 'TEXT') second.text = second.name;
    first.duration = 2;
    second.startTime = 2;
    second.duration = 2;
    project.duration = 4;
    const track = project.tracks.find((row) => row.id === first.trackId)!;
    track.logicalLanes = [{ id: 'line-1' }, { id: 'line-2' }];
    const third = {
      ...first,
      id: 'lower-a',
      timelineLaneId: 'line-2',
      name: 'Lower opening',
      startTime: 0.5,
      duration: 1.5,
    };
    const fourth = { ...second, id: 'lower-b', timelineLaneId: 'line-2', name: 'Lower ending' };
    project.clips.push(third, fourth);
    await openEffectVideoEditorHarness(page, hostOrigin, project);
    const upperBox = (await page
      .locator(`[data-project-timeline-clip="${first.id}"]`)
      .boundingBox())!;
    const lowerBox = (await page
      .locator(`[data-project-timeline-clip="${third.id}"]`)
      .boundingBox())!;
    expect(lowerBox.y).toBeGreaterThanOrEqual(upperBox.y + upperBox.height);
    const zones = page.locator('[data-ui="timeline.transition-cut-drop"]');
    await expect(zones).toHaveCount(2);
    const lower = viewport.size.width > 1280;
    const [leading, trailing] = lower ? ([third, fourth] as const) : ([first, second] as const);
    const cut = zones.nth(lower ? 1 : 0);
    await expect(cut).toBeVisible();
    await page.locator('[data-ui="video-editor.timeline.toolbar.add-effect"]').click();
    await page.locator('[data-ui="video-editor.library-tab.transitions"]').click();
    const gl = page.locator('[data-ui="video-editor.effects-library.gl"]');
    const name = translate('videoEditor.glTransitions.names.CrossZoom', 'ru');
    await gl
      .getByPlaceholder(translate('videoEditor.sidebar.librarySearchPlaceholder', 'ru'))
      .fill(name);
    const option = gl.getByRole('button', { name, exact: true }).locator('..');
    await option.hover();
    const source = (await option.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2, {
      steps: 4,
    });
    await expect(cut).toHaveCSS('pointer-events', 'auto');
    const target = (await cut.boundingBox())!;
    const row = (await page.locator(`[data-project-timeline-clip="${leading.id}"]`).boundingBox())!;
    expect(target.y + target.height / 2).toBeGreaterThan(row.y);
    expect(target.y + target.height / 2).toBeLessThan(row.y + row.height);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    await expect(
      cut.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
      })
    ).resolves.toBe(true);
    await page.mouse.move(target.x + target.width / 2 + 1, target.y + target.height / 2);
    await expect(page.locator('[data-ui="timeline.cut-pair"]')).toHaveText(
      `${leading.name} → ${trailing.name}`
    );
    await page.screenshot({ path: info.outputPath('drop-cut.png'), fullPage: false });
    await page.mouse.up();
    await expect
      .poll(async () => (await readNativeVideoProject(page))?.transitions)
      .toMatchObject([
        {
          kind: 'gl',
          leadingClipId: leading.id,
          trailingClipId: trailing.id,
          selection: { name: 'CrossZoom' },
        },
      ]);
    await expect(page.locator('[data-ui="shared.ui.gl-transition-fields"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath('drop-gl.png'), fullPage: false });
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Native three material montage through export ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const project = createEmptyVideoProject('Монтаж', 320, 180);
    project.tracks = project.tracks.map((track) => ({
      ...track,
      name: track.kind === 'AUDIO' ? 'Звук 1' : 'Видео 1',
    }));
    project.fps = 30;
    await openEffectVideoEditorHarness(page, hostOrigin, project);
    const read = () => readNativeVideoProject(page);
    const fit = page.locator('[data-ui="video-editor.timeline.toolbar.fit-project"]');
    const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
    const add = page.locator('[data-ui="video-editor.timeline.toolbar.add-effect"]');
    const viewer = page.locator('[data-ui="video-editor.source-viewer"]');
    const clip = (id: string) => page.locator(`[data-project-timeline-clip="${id}"]`);
    const place = async (file: string, count: number, overlay = false) => {
      await page
        .locator('input[type="file"][accept*="video"]')
        .first()
        .setInputFiles(fileURLToPath(new URL('../fixtures/' + file, import.meta.url)));
      await page
        .locator('[data-ui="video-editor.materials"]')
        .getByRole('button', { name: file, exact: true })
        .click();
      await viewer
        .getByTitle(
          translate(
            overlay ? 'videoEditor.app.materialsOverlay' : 'videoEditor.app.materialsAppend',
            'ru'
          ),
          { exact: true }
        )
        .click();
      await expect
        .poll(async () => (await read())?.clips.filter((item) => item.type === 'VIDEO').length)
        .toBe(count);
      await fit.click();
    };
    await place('review-cut-vfr-audio.webm', 1);
    await place('review-cut-vfr.webm', 2);
    const body = (await read())!;
    const [opening, ending] = body.clips
      .filter((item) => item.type === 'VIDEO')
      .sort((a, b) => a.startTime - b.startTime);
    expect(opening!.trackId).toBe(ending!.trackId);
    expect(body.clips.filter((item) => item.type === 'AUDIO')).toHaveLength(1);
    await playhead.press('Home');
    await place('cache-source.webm', 3, true);
    const stacked = (await read())!;
    const top = stacked.clips.find(
      (item) => item.type === 'VIDEO' && item.trackId !== opening!.trackId
    )!;
    expect(top.startTime).toBeCloseTo(0, 5);
    await clip(opening!.id).click();
    await chooseGlTransition(page);
    await expect
      .poll(async () => (await read())?.transitions)
      .toMatchObject([
        {
          leadingClipId: opening!.id,
          trailingClipId: ending!.id,
          selection: { name: 'CrossZoom' },
        },
      ]);
    await fit.click();
    await playhead.press('Home');
    await clip(top.id).click();
    await add.click();
    await page.locator('[data-ui="video-editor.effects-library.add-3d"]').click();
    await expect
      .poll(async () => (await read())?.motionRegions)
      .toMatchObject([{ effect: '3d', sourceBinding: { clipId: top.id } }]);
    await clip(top.id).click({ button: 'right' });
    await page
      .getByRole('menuitem', {
        name: translate('videoEditor.sidebar.inspectorGroupTiming', 'ru'),
        exact: true,
      })
      .click();
    const inspector = page.locator('[data-ui="video-editor.inspector.content"]');
    const rate = await openNumericControl(
      inspector,
      translate('videoEditor.sidebar.playbackRateLabel', 'ru')
    );
    await rate.fill('2');
    await rate.press('Enter');
    const duration = async () => (await read())?.clips.find((item) => item.id === top.id)?.duration;
    await expect.poll(duration).toBeCloseTo(top.duration / 2, 4);
    await clip(top.id).click();
    await page.keyboard.press('Control+z');
    await expect.poll(duration).toBeCloseTo(top.duration, 4);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(duration).toBeCloseTo(top.duration / 2, 4);
    await fit.click();
    const ruler = page.locator('[data-ui="video-editor.timeline.ruler"]');
    const endBox = (await clip(ending!.id).boundingBox())!;
    const origin = (await ruler.boundingBox())!;
    await ruler.click({ position: { x: endBox.x - origin.x + endBox.width * 0.68, y: 10 } });
    await add.click();
    await page.locator('[data-ui="video-editor.effects-library.add-text"]').click();
    await expect
      .poll(async () => (await read())?.clips.some((item) => item.type === 'TEXT'))
      .toBe(true);
    await fit.click();
    const saved = (await read())!;
    expect(saved.assets).toHaveLength(3);
    expect(saved.motionRegions?.[0]?.duration).toBeLessThanOrEqual(top.duration / 2 + 1e-6);
    await page.screenshot({ path: info.outputPath('montage.png'), fullPage: false });
    const worker = await page.context().newPage();
    try {
      await worker.setViewportSize(viewport.size);
      await applyHarnessBootstrap(worker, { preserveMediaLibrary: true });
      await worker.goto(page.url());
      await worker.locator(`[data-project-timeline-clip="${top.id}"]`).waitFor();
      await worker.locator('[data-ui="video-editor.timeline.toolbar.fit-project"]').click();
      await expect(worker.locator('[data-ui="timeline.track-transition-zone"]')).toHaveCount(1);
      const reopened = (await readNativeVideoProject(worker))!;
      expect(reopened.clips).toEqual(saved.clips);
      expect(reopened.motionRegions).toEqual(saved.motionRegions);
      expect(reopened.transitions).toEqual(saved.transitions);
      const blue = reopened.clips.find((item) => item.id === ending!.id)!.startTime + 1.93;
      const frame = worker.locator('[data-preview-stage-canvas]');
      const sample = async () =>
        frame.evaluate((node: HTMLCanvasElement) => {
          const ctx = document.createElement('canvas').getContext('2d')!;
          ctx.drawImage(node, 0, 0, 16, 9);
          const pixel = ctx.getImageData(8, 4, 1, 1).data;
          return pixel[2]! - pixel[0]!;
        });
      const incoming = worker.locator(`[data-project-timeline-clip="${ending!.id}"]`);
      const box = (await incoming.boundingBox())!;
      const scale = box.width / ending!.duration;
      const line = worker.locator('[data-ui="video-editor.timeline.ruler"]');
      await line.click({
        position: { x: box.x - (await line.boundingBox())!.x + scale * 1.93, y: 9 },
      });
      await expect.poll(sample).toBeGreaterThan(170);
      await worker.screenshot({ path: info.outputPath('montage-reopen.png'), fullPage: false });
      const output = await encodedNativeVideoSamples(
        worker,
        hostOrigin,
        reopened,
        'WEBM',
        [3.1, blue, blue + 0.65].map((time, i) => ({
          time,
          x: reopened.width / 2,
          y: reopened.height / 2,
          expected: i === 1 ? [0, 0, 255] : [255, 0, 0],
        }))
      );
      expect(output.duration).toBeCloseTo(reopened.duration, 1);
      for (const point of output.samples)
        expect(point.error, JSON.stringify(point)).toBeLessThan(14);
      const levels = await readEncodedAudioWindows(worker, [0.65, 4.35, blue], 0.04);
      expect(levels[0]).toBeGreaterThan(0.01);
      expect(levels[1]).toBeGreaterThan(0.01);
      expect(levels[2]).toBeLessThan(0.001);
    } finally {
      await worker.close();
    }
  });
}
