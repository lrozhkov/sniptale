import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { translate } from '../support/catalog-fixture';
import {
  addReviewFocus,
  clickReviewExport,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { startHostServer } from '../support/host-server';
import { syntheticSpeechWav } from '../support/voiceover-speech-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

const originalId = 'recording:beta-v1-recording';

async function selectRulerRange(page: Page, ruler: Locator, start: number, end: number) {
  await ruler.scrollIntoViewIfNeeded();
  const box = (await ruler.boundingBox())!;
  await page.mouse.move(box.x + box.width * start, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * end, box.y + 8, { steps: 5 });
  await page.mouse.up();
}

async function checkChoiceLayout(page: Page, info: TestInfo) {
  const chooser = page.locator('[data-ui="gallery.videoReview.modeChoice"]');
  const basic = chooser.locator('[data-ui="gallery.videoReview.modeChoice.basic"]');
  const advanced = chooser.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]');
  for (const width of [639, 640, 641]) {
    await page.setViewportSize({ width, height: 560 });
    const first = (await basic.boundingBox())!;
    const second = (await advanced.boundingBox())!;
    expect(width < 640 ? second.y > first.y : second.x > first.x).toBe(true);
    expect(await chooser.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await advanced.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`mode-choice-${width}.png`), fullPage: false });
  }
  await page.setViewportSize({ width: 1280, height: 560 });
  await chooser.locator('[id$="-title"], [id$="-description"]').evaluateAll((nodes) => {
    for (const node of nodes) {
      if (!node.textContent) continue;
      const content = node.textContent;
      node.textContent =
        content.length <= 12
          ? `${content} ${content}`
          : `${content} ${content.slice(0, Math.ceil(content.length / 2))}`;
    }
  });
  expect(await chooser.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({
    path: info.outputPath('mode-choice-expanded-copy.png'),
    fullPage: false,
  });
}

async function checkAttachedPanels(page: Page) {
  const workspace = page.locator('[data-ui="gallery.videoReview.workspace"]');
  const inspector = page.locator('[data-review-panel-resize="inspector"]');
  const timeline = page.locator('[data-review-panel-resize="timeline"]');
  const checkBounds = async () => {
    const bounds = await workspace.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        inspector: Math.max(
          320,
          Math.min(
            800,
            node.clientWidth -
              parseFloat(style.paddingLeft || '0') -
              parseFloat(style.paddingRight || '0') -
              512
          )
        ),
        timeline: Math.max(
          120,
          node.clientHeight -
            parseFloat(style.paddingTop || '0') -
            parseFloat(style.paddingBottom || '0') -
            220
        ),
      };
    });
    await expect(inspector).toHaveAttribute('aria-valuemax', String(bounds.inspector));
    await expect(timeline).toHaveAttribute('aria-valuemax', String(bounds.timeline));
  };
  await checkBounds();
  await inspector.press('Home');
  const initial = await inspector.getAttribute('aria-valuenow');
  const box = (await inspector.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 80, box.y + box.height / 2);
  await expect(inspector).not.toHaveAttribute('aria-valuenow', initial!);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(inspector).toHaveAttribute('aria-valuenow', initial!);
  await page.mouse.up();
  const viewport = page.viewportSize()!;
  await page.setViewportSize(
    viewport.width === 1280 ? { width: 1920, height: 900 } : { width: 1280, height: 560 }
  );
  await checkBounds();
  await inspector.press('End');
  await expect(inspector).toHaveAttribute(
    'aria-valuenow',
    (await inspector.getAttribute('aria-valuemax'))!
  );
  await inspector.press('Enter');
  await page.setViewportSize(viewport);
  await checkBounds();
}

for (const variant of [
  {
    locale: 'ru' as const,
    theme: 'light' as const,
    width: 1280,
    height: 560,
    mode: 'basic' as const,
  },
  {
    locale: 'en' as const,
    theme: 'dark' as const,
    width: 1920,
    height: 900,
    mode: 'advanced' as const,
  },
  {
    locale: 'en' as const,
    theme: 'light' as const,
    width: 1280,
    height: 560,
    mode: 'advanced' as const,
  },
  {
    locale: 'ru' as const,
    theme: 'dark' as const,
    width: 1920,
    height: 900,
    mode: 'basic' as const,
  },
]) {
  test(`new quick-editor mode choice ${variant.locale} ${variant.width}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      apiBehavior: { runtimeFallback: 'typed-success' },
      storage: {
        'sniptale-locale-preference': variant.locale,
        'sniptale-theme-preference': variant.theme,
      },
    });
    try {
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        false,
        undefined,
        undefined,
        { modeChoice: 'manual' }
      );
      await page.reload();
      const enter = async () => {
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      };
      await enter();
      const chooser = page.locator('[data-ui="gallery.videoReview.modeChoice"]');
      await expect(chooser).toBeVisible();
      await expect(page.locator('[data-ui="gallery.videoReview.toolbar"]')).toHaveCount(0);
      await expect(chooser).toContainText(label('gallery.videoReview.modeChoiceSwitchHint'));
      const basic = chooser.locator('[data-ui="gallery.videoReview.modeChoice.basic"]');
      const advanced = chooser.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]');
      await expect(basic).toBeFocused();
      const checkNeutralFocus = async (button: typeof basic) => {
        await expect(button).toHaveCSS('outline-style', 'solid');
        await expect(button).toHaveCSS('outline-width', '1px');
        const colors = await button.evaluate((node) => {
          const style = getComputedStyle(node);
          return {
            outline: style.outlineColor,
            secondary: getComputedStyle(node.querySelector('svg')!).color,
          };
        });
        expect(colors.outline).toBe(colors.secondary);
        await expect(button).toHaveCSS('box-shadow', 'none');
      };
      await page.keyboard.press('Tab');
      await expect(advanced).toBeFocused();
      await checkNeutralFocus(advanced);
      await page.keyboard.press('Shift+Tab');
      await expect(basic).toBeFocused();
      await checkNeutralFocus(basic);
      await page.keyboard.press('Escape');
      await expect(chooser).toBeVisible();
      await page.screenshot({ path: info.outputPath('initial-mode-choice.png'), fullPage: false });
      if (variant.locale === 'ru' && variant.width === 1280) await checkChoiceLayout(page, info);
      await chooser
        .getByRole('button', { name: label('gallery.videoReview.back'), exact: true })
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(chooser).toBeVisible();
      if (variant.mode === 'advanced') await page.keyboard.press('Tab');
      await expect(variant.mode === 'basic' ? basic : advanced).toBeFocused();
      await page.keyboard.press(variant.width === 1280 ? 'Space' : 'Enter');
      await expect(chooser).toHaveCount(0);
      const dialog = page.getByRole('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const toggle = button('gallery.videoReview.advancedEditing');
      const assertMode = async (mode: typeof variant.mode) => {
        if (mode === 'basic') await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        else {
          await expect(toggle).toHaveCount(0);
          await expect(button('gallery.videoReview.freezeFrame')).toBeVisible();
        }
      };
      await assertMode(variant.mode);
      await expect(page).not.toHaveURL(/mediaId=recording%3Aquick-project%3A/);
      expect(await readNativeReviewWorkspace(page, originalId)).toBeNull();

      const withRefusal = variant.mode === 'basic';
      if (withRefusal) {
        await page.evaluate(() => {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
            if (
              this.name === 'video_workspaces' &&
              value &&
              typeof value === 'object' &&
              'aggregateId' in value &&
              typeof value.aggregateId === 'string' &&
              value.aggregateId.startsWith('recording:quick-project:')
            ) {
              IDBObjectStore.prototype.put = put;
              Reflect.set(window, 'modeChoiceRefusedProject', value.aggregateId);
              throw new DOMException('Mode choice test storage refusal', 'QuotaExceededError');
            }
            return put.call(this, value, key);
          };
        });
      }
      if (variant.mode === 'advanced') await addReviewFocus(page, variant.locale);
      else {
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        await selectRulerRange(page, ruler, 1 / 12, 4 / 12);
        await button('gallery.videoReview.cutMode').click();
        await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
      }
      let refusedId: unknown;
      let retainedCut: { id: string; start: number; end: number } | undefined;
      if (withRefusal) {
        const retry = button('gallery.videoReview.retry');
        await expect(retry).toBeVisible();
        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        await expect(
          inspector.getByText(label('gallery.videoReview.saveFailed'), { exact: true })
        ).toHaveCount(1);
        refusedId = await page.evaluate(() => Reflect.get(window, 'modeChoiceRefusedProject'));
        if (typeof refusedId !== 'string')
          throw new Error('Project write refusal was not injected');
        expect(await readNativeReviewWorkspace(page, refusedId)).toBeNull();
        const cut = dialog.locator('[data-ui="gallery.videoReview.editBlock"]');
        await expect(cut).toHaveCount(1);
        retainedCut = await cut.evaluate((node) => ({
          id: node.getAttribute('data-review-removal-key')?.slice('edit:'.length) ?? '',
          start: Number(node.getAttribute('data-review-snap-start')),
          end: Number(node.getAttribute('data-review-snap-end')),
        }));
        expect(retainedCut).toEqual({ id: expect.stringMatching(/.+/), start: 2, end: 4 });
        await page.screenshot({
          path: info.outputPath('mode-choice-save-retry.png'),
          fullPage: false,
        });
        await retry.click();
      }
      await expect(page).toHaveURL(/mediaId=recording%3Aquick-project%3A/);
      const projectId = new URL(page.url()).searchParams.get('mediaId')!;
      if (withRefusal) expect(projectId).toBe(refusedId);
      const persisted = () => readNativeReviewWorkspace(page, projectId);
      await expect
        .poll(async () => (await persisted())?.advanced.ui)
        .toMatchObject({
          mode: variant.mode,
          modeSelectionPending: false,
        });
      const firstEdit = (await persisted())?.history[0];
      expect(firstEdit?.target).toBe(variant.mode === 'basic' ? 'edit' : 'advancedContent');
      if (retainedCut) {
        const workspace = await persisted();
        expect(workspace?.history[workspace.cursor - 1]).toMatchObject({
          target: 'edit',
          after: { kind: 'cut', ...retainedCut },
        });
      }
      if (variant.mode === 'advanced') {
        await checkAttachedPanels(page);
        await button('gallery.videoReview.moreActions').click();
        await page
          .getByRole('menuitem', {
            name: label('gallery.videoReview.returnBasicMode'),
            exact: true,
          })
          .click();
      } else {
        await toggle.click();
        await checkAttachedPanels(page);
      }
      const switchedMode = variant.mode === 'basic' ? 'advanced' : 'basic';
      await assertMode(switchedMode);
      await expect.poll(async () => (await persisted())?.advanced.ui.mode).toBe(switchedMode);
      await page.reload();
      await expect(page.locator('[data-ui="gallery.videoReview.toolbar"]')).toBeVisible();
      await expect(chooser).toHaveCount(0);
      await assertMode(switchedMode);
      expect(new URL(page.url()).searchParams.get('mediaId')).toBe(projectId);
      expect((await persisted())?.history[0]).toEqual(firstEdit);
      await page.screenshot({ path: info.outputPath('chosen-mode-reopened.png'), fullPage: false });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const { width, height, theme } of [
  { width: 1280, height: 560, theme: 'light' },
  { width: 1920, height: 900, theme: 'dark' },
] as const) {
  test(`Simple hides saved advanced timeline edits and restores them at ${width}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const dialog = page.getByRole('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: translate(key, 'en'), exact: true });
    try {
      await page.setViewportSize({ width, height });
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
        { modeChoice: 'manual' }
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
      const switchMode = button('gallery.videoReview.advancedEditing');
      const transition = dialog.locator('[data-edit-kind="transition"]');
      const freeze = dialog.locator('[data-ui="gallery.videoReview.freezeBlock"]');
      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const duration = async () => Number(await plane.getAttribute('aria-valuemax'));
      const originalDuration = await duration();
      await button('gallery.videoReview.transitionMode').click();
      await expect(transition).toHaveCount(1);
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const box = (await ruler.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + 8);
      await button('gallery.videoReview.freezeFrame').click();
      await expect(freeze).toHaveCount(1);
      await expect.poll(duration).toBeGreaterThan(originalDuration);
      const advancedDuration = await duration();

      await button('gallery.videoReview.moreActions').click();
      await page
        .getByRole('menuitem', {
          name: translate('gallery.videoReview.returnBasicMode', 'en'),
          exact: true,
        })
        .click();
      await expect(switchMode).toHaveAttribute('aria-pressed', 'false');
      await expect(button('gallery.videoReview.transitionMode')).toHaveCount(0);
      await expect(button('gallery.videoReview.freezeFrame')).toHaveCount(0);
      await expect(transition).toHaveCount(0);
      await expect(freeze).toHaveCount(0);
      await expect.poll(duration).toBeCloseTo(originalDuration, 2);
      await page.screenshot({
        path: info.outputPath('simple-with-hidden-effects.png'),
        fullPage: false,
      });
      if (width === 1920) {
        const download = page.waitForEvent('download');
        await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
        const exported = await readFile(await (await download).path());
        const input = await readFile(new URL('../fixtures/review-vp8-opus.webm', import.meta.url));
        expect(exported.equals(input)).toBe(true);
        await expect
          .poll(async () => {
            const id = new URL(page.url()).searchParams.get('mediaId');
            return id && (await readNativeReviewWorkspace(page, id))?.advanced.ui.mode;
          })
          .toBe('basic');
        await page.reload();
        await expect(switchMode).toHaveAttribute('aria-pressed', 'false');
        await expect(transition).toHaveCount(0);
        await expect(freeze).toHaveCount(0);
      }

      await switchMode.click();
      await expect(switchMode).toHaveCount(0);
      await expect(transition).toHaveCount(1);
      await expect(freeze).toHaveCount(1);
      await expect.poll(duration).toBeCloseTo(advancedDuration, 2);
      {
        const projectId = new URL(page.url()).searchParams.get('mediaId')!;
        const persisted = () => readNativeReviewWorkspace(page, projectId);
        const savedMusic = async () => {
          const workspace = await persisted();
          if (!workspace) throw new Error('Missing saved Gallery project');
          return replayReviewHistory(
            workspace.history,
            workspace.cursor,
            workspace.source,
            reviewDocumentBaseline(workspace)
          ).advancedContent.audio.music;
        };
        const music = dialog.locator('[data-audio-lane="music"]');
        await music.scrollIntoViewIfNeeded();
        await music.evaluate(
          (lane, { encoded, timelineDuration }) => {
            const dataTransfer = new DataTransfer();
            const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
            dataTransfer.items.add(new File([bytes], 'Retained music.wav', { type: 'audio/wav' }));
            const rect = lane.getBoundingClientRect();
            const clientX = rect.x + (rect.width * 2.4) / timelineDuration;
            lane.dispatchEvent(
              new DragEvent('drop', { dataTransfer, clientX, bubbles: true, cancelable: true })
            );
          },
          {
            encoded: Buffer.from(syntheticSpeechWav(8.5)).toString('base64'),
            timelineDuration: advancedDuration,
          }
        );
        const clip = music.locator('[data-audio-id]');
        await expect(clip).toHaveCount(1);
        const clipId = await clip.getAttribute('data-audio-id');
        await expect
          .poll(savedMusic)
          .toEqual([expect.objectContaining({ id: clipId, timeDomain: 'result', duration: 8.5 })]);
        const originalMusic = await savedMusic();
        const freezeId = (await freeze.getAttribute('data-review-removal-key'))?.slice(
          'edit:'.length
        );
        expect(freezeId).toBeTruthy();
        expect(originalMusic[0]!.timelineStart).toBeGreaterThan(2);
        expect(originalMusic[0]!.timelineStart).toBeLessThan(4);
        expect(originalMusic[0]!.timelineStart + originalMusic[0]!.duration).toBeGreaterThan(6);
        const clipBounds = () =>
          clip.evaluate((node) => {
            const box = node.getBoundingClientRect();
            const lane = node.closest('[data-audio-lane]')!.getBoundingClientRect();
            return { left: box.left - lane.left, right: box.right - lane.left };
          });
        const beforeCut = await clipBounds();
        await button('gallery.videoReview.moreActions').click();
        await page
          .getByRole('menuitem', {
            name: translate('gallery.videoReview.returnBasicMode', 'en'),
            exact: true,
          })
          .click();
        await expect(switchMode).toHaveAttribute('aria-pressed', 'false');
        await expect(music).toHaveCount(0);
        const cut = dialog.locator('[data-ui="gallery.videoReview.editBlock"]');
        await selectRulerRange(page, ruler, 1 / 12, 4 / 12);
        await button('gallery.videoReview.cutMode').click();
        await expect(cut).toHaveCount(1);
        await expect
          .poll(async () => {
            const workspace = await persisted();
            return workspace?.history[workspace.cursor - 1];
          })
          .toMatchObject({ target: 'edit', after: { kind: 'cut', start: 2, end: 4 } });
        const retainedMusic = await savedMusic();
        expect(retainedMusic).toEqual([expect.objectContaining(originalMusic[0]!)]);
        expect(retainedMusic[0]?.freezePlacement).toEqual(
          expect.arrayContaining([expect.objectContaining({ freezeId })])
        );

        const beforeRefusal = await persisted();
        await selectRulerRange(page, ruler, 5 / 12, 8 / 12);
        await button('gallery.videoReview.cutMode').click();
        await expect(
          dialog.getByText(translate('gallery.videoReview.simpleConflictHiddenFreeze', 'en'), {
            exact: true,
          })
        ).toBeVisible();
        await expect(cut).toHaveCount(1);
        expect(await persisted()).toEqual(beforeRefusal);
        await switchMode.click();
        await expect(clip).toHaveAttribute('data-audio-id', clipId!);
        await clip.scrollIntoViewIfNeeded();
        const verifyBounds = async () => {
          const after = await clipBounds();
          expect(Math.abs(after.left - beforeCut.left)).toBeLessThanOrEqual(1);
          expect(Math.abs(after.right - beforeCut.right)).toBeLessThanOrEqual(1);
        };
        await verifyBounds();
        await page.screenshot({
          path: info.outputPath('music-retained-after-cut.png'),
          fullPage: false,
        });
        await button('gallery.videoReview.undo').click();
        await expect(cut).toHaveCount(1);
        await expect.poll(savedMusic).toEqual(originalMusic);
        await verifyBounds();
        await button('gallery.videoReview.redo').click();
        await expect.poll(savedMusic).toEqual(retainedMusic);
        await verifyBounds();
        await page.reload();
        await expect(clip).toHaveAttribute('data-audio-id', clipId!);
        await clip.scrollIntoViewIfNeeded();
        await verifyBounds();
        const drag = async (target: Locator, pixels: number) => {
          const box = (await target.boundingBox())!;
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await page.mouse.move(x, y);
          await page.keyboard.down('Alt');
          await page.mouse.down();
          await page.mouse.move(x + pixels, y, { steps: 4 });
          await page.mouse.up();
          await page.keyboard.up('Alt');
        };
        await drag(clip.locator('[data-audio-edge="start"]'), 20);
        await expect.poll(async () => (await savedMusic())[0]?.duration).toBeLessThan(8.5);
        const trimmedBounds = await clipBounds();
        expect(Math.abs(trimmedBounds.left - beforeCut.left - 20)).toBeLessThanOrEqual(1);
        expect(Math.abs(trimmedBounds.right - beforeCut.right)).toBeLessThanOrEqual(1);
        const trimmedClip = (await savedMusic())[0]!;
        expect(trimmedClip.sourceOffset).toBeGreaterThan(0);
        await drag(clip.locator('[data-review-snap-domain="display"]'), 30);
        await expect
          .poll(async () => (await savedMusic())[0]?.freezePlacement)
          .not.toEqual(trimmedClip.freezePlacement);
        const movedBounds = await clipBounds();
        expect(Math.abs(movedBounds.left - trimmedBounds.left - 30)).toBeLessThanOrEqual(1);
        expect(Math.abs(movedBounds.right - trimmedBounds.right - 30)).toBeLessThanOrEqual(1);
        expect((await savedMusic())[0]).toMatchObject({
          id: clipId,
          duration: trimmedClip.duration,
          sourceOffset: trimmedClip.sourceOffset,
        });
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
