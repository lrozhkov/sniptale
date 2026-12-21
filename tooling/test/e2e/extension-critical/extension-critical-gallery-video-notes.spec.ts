import { expect, test, type Locator, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const viewport of PRIMARY_BROWSER_VIEWPORTS)
  for (const locale of ['ru', 'en'] as const)
    for (const theme of ['light', 'dark'] as const) {
      const variant = { locale, theme };
      test(`quick editor note composition ${viewport.name} (${variant.locale}/${variant.theme})`, async ({
        page,
      }, testInfo) => {
        const host = await startHostServer();
        const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
        const dialog = page.locator('dialog');
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        try {
          await page.setViewportSize(viewport.size);
          await applyHarnessBootstrap(page, {
            preserveMediaLibrary: true,
            storage: {
              'sniptale-locale-preference': variant.locale,
              'sniptale-theme-preference': variant.theme,
            },
          });
          await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
          await page.locator('[data-ui="gallery.page.root"]').waitFor();
          await seedReviewVideo(page, 'review-vp8-opus.webm', {
            width: 160,
            height: 90,
            duration: 12,
          });
          await page.reload();
          await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
          await page.locator('[data-ui="gallery.videoReview.enter"]').click();
          const source = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
          const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
          await ruler.scrollIntoViewIfNeeded();
          const rulerBox = (await ruler.boundingBox())!;
          await page.mouse.move(rulerBox.x + rulerBox.width / 6, rulerBox.y + rulerBox.height / 2);
          await page.mouse.down();
          await page.mouse.move(rulerBox.x + rulerBox.width / 3, rulerBox.y + rulerBox.height / 2, {
            steps: 5,
          });
          await page.mouse.up();
          await button('gallery.videoReview.comments').click();
          await dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]').click();
          const form = dialog.locator('[data-ui="gallery.videoReview.commentComposer"]');
          const field = form.getByRole('textbox', {
            name: label('gallery.videoReview.commentText'),
            exact: true,
          });
          await expect(field).toBeFocused();
          await expect(button('gallery.videoReview.save')).toBeDisabled();
          await field.fill('A saved note');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Shift+Tab');
          await expect(field).toBeFocused();
          const created = await noteFormStyle(form);
          expect(created.cardBorderColor).not.toBe(created.accent);
          expect(created.cardBorderColor).toBe(created.focusBorder);
          expect(created.cardBorderWidth).toBe('1px');
          expect(created.cardPadding).toBe('8px');
          expect(created.outerBorderWidth).toBe('0px');
          expect(created.fieldBorderWidth).toBe('0px');
          expect(created.fieldPadding).toBe('0px');
          await checkNoteComposition(
            form,
            field,
            button('gallery.videoReview.discard'),
            button('gallery.videoReview.save')
          );
          await page.screenshot({ path: testInfo.outputPath('new-note.png'), fullPage: false });
          await button('gallery.videoReview.save').click();
          const marker = dialog.locator(
            '[data-ui="gallery.videoReview.rulerRow"] [data-review-task-rail] button[title="A saved note"]'
          );
          await expect(marker).toBeVisible();
          const markerBox = (await marker.boundingBox())!;
          const noteSourceBox = (await source.boundingBox())!;
          expect(markerBox.height).toBe(16);
          expect(markerBox.y + markerBox.height).toBeLessThanOrEqual(noteSourceBox.y);
          expect(markerBox.width).toBeGreaterThan(16);
          const row = dialog.locator('.review-inspector-list > li');
          await expect(row).toHaveCount(1);
          await expect(row).toHaveAttribute('data-selected', 'true');
          await expect(row.locator('[data-note-row]')).toHaveAttribute('aria-pressed', 'true');
          await row.locator('[data-note-row]').click();
          await row.hover();
          const edit = row.getByRole('button', {
            name: label('gallery.videoReview.editComment'),
            exact: true,
          });
          const remove = row.getByRole('button', {
            name: label('gallery.videoReview.deleteSelected'),
            exact: true,
          });
          await expect(remove).toBeVisible();
          expect(await remove.textContent()).toBe('');
          const editBox = (await edit.boundingBox())!,
            deleteBox = (await remove.boundingBox())!;
          expect(deleteBox.width).toBe(32);
          expect(deleteBox.height).toBe(32);
          expect(deleteBox.y).toBe(editBox.y);
          expect(deleteBox.x).toBeGreaterThan(editBox.x);
          await expect(remove).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await expect(remove).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
          const danger = await remove.evaluate((node) => {
            const probe = document.createElement('span');
            probe.style.color = 'var(--sniptale-color-danger)';
            node.append(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
          });
          await expect(remove).not.toHaveCSS('color', danger);
          await remove.hover();
          await expect(remove).toHaveCSS('color', danger);
          await expect(remove).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await expect(remove).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
          await edit.hover();
          await expect(remove).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await expect(remove).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
          const previewBeforeEdit = await noteTextGeometry(row.locator('.review-note-text'));
          await edit.click();
          await expect(field).toBeFocused();
          const editGeometry = await noteTextGeometry(field);
          expectNoteTextGeometryMatch(previewBeforeEdit, editGeometry);
          await page.keyboard.press('Tab');
          await page.keyboard.press('Shift+Tab');
          await expect(field).toBeFocused();
          expect(await noteFormStyle(form)).toEqual(created);
          await expect(row).toHaveCSS('padding', '8px');
          await expect(row).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await field.fill('Canceled change');
          await button('gallery.videoReview.discard').click();
          await expect(row).toContainText('A saved note');
          await row.hover();
          await edit.click();
          await checkNoteComposition(
            form,
            field,
            button('gallery.videoReview.discard'),
            button('gallery.videoReview.save')
          );
          const multilineText =
            'First line of a longer note that wraps cleanly across lines\nSecond line\nThird line';
          await field.fill(multilineText);
          await button('gallery.videoReview.save').click();
          await expect(row).toContainText('Third line');
          const multilinePreview = await noteTextGeometry(row.locator('.review-note-text'));
          expect(multilinePreview.height).toBeGreaterThanOrEqual(54);
          await row.locator('[data-note-row]').dblclick();
          await expect(field).toBeFocused();
          const multilineEdit = await noteTextGeometry(field);
          expectNoteTextGeometryMatch(multilinePreview, multilineEdit);
          await field.fill('An edited note');
          await page.keyboard.press('Tab');
          await expect(form).toBeVisible();
          await expect(form.locator('button:enabled').first()).toBeFocused();
          await page.screenshot({ path: testInfo.outputPath('edit-note.png'), fullPage: false });
          await button('gallery.videoReview.save').click();
          await expect(row).toContainText('An edited note');
          await row.locator('[data-note-row]').click();
          await row.hover();
          await remove.click();
          await expect(row).toHaveCount(0);
          await button('gallery.videoReview.undo').click();
          if (
            (await button('gallery.videoReview.comments').getAttribute('aria-pressed')) !== 'true'
          ) {
            await button('gallery.videoReview.comments').click();
          }
          await expect(row).toContainText('An edited note');
          await button('common.actions.close').click();
          await page
            .getByRole('button', { name: label('gallery.preview.openReview'), exact: true })
            .click();
          await button('gallery.videoReview.comments').click();
          await expect(row).toContainText('An edited note');
          await row.locator('[data-note-row]').click();
          await expect(remove).toBeVisible();
          if (variant.locale === 'en' && variant.theme === 'dark') {
            if (viewport.size.width === 1920) {
              await button('gallery.videoReview.advancedEditing').click();
              await button('gallery.videoReview.comments').click();
            }
            const add = dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]');
            await expect(
              dialog.locator('[data-ui="gallery.videoReview.headerAddComment"]')
            ).toHaveCount(0);
            const original = row.filter({ hasText: 'An edited note' }).locator('[data-note-row]');
            await expect(add).toBeVisible();
            await original.dblclick();
            await expect(field).toBeFocused();
            expect(await field.evaluate((node: HTMLTextAreaElement) => node.selectionStart)).toBe(
              'An edited note'.length
            );
            await field.fill('Saved while switching');
            await add.click();
            await expect(row.filter({ hasText: 'Saved while switching' })).toBeVisible();
            await expect(field).toBeFocused();
            await expect(field).toHaveValue('');
            await field.fill('A second note');
            await field.press('Control+Enter');
            const secondItem = row.filter({ hasText: 'A second note' });
            const second = secondItem.locator('[data-note-row]');
            await expect(secondItem).toHaveAttribute('data-selected', 'true');
            await expect(second).toHaveAttribute('aria-pressed', 'true');
            await expect(second).toBeFocused();
            const firstItem = row.filter({ hasText: 'Saved while switching' });
            const firstUnselected = await noteTextGeometry(firstItem.locator('.review-note-text'));
            await firstItem.locator('[data-note-row]').click();
            await expect(firstItem).toHaveAttribute('data-selected', 'true');
            const firstSelected = await noteTextGeometry(firstItem.locator('.review-note-text'));
            expectNoteTextGeometryMatch(firstUnselected, firstSelected);
            await second.click();
            await expect(secondItem).toHaveAttribute('data-selected', 'true');
            await second.dblclick();
            await field.fill('Discarded at the keyboard');
            await field.press('Escape');
            await expect(form).toHaveCount(0);
            await expect(second).toBeFocused();
            await expect(add).toBeVisible();
            const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
            expect(
              await inspector.evaluate((node) => node.scrollWidth - node.clientWidth)
            ).toBeLessThanOrEqual(1);
            await page.screenshot({
              path: testInfo.outputPath('notes-after-switch.png'),
              fullPage: false,
            });
            if (viewport.size.width === 1280) {
              await page.setViewportSize({ width: 1200, height: 560 });
              await expect(add).toBeVisible();
              expect(
                await inspector.evaluate((node) => node.scrollWidth - node.clientWidth)
              ).toBeLessThanOrEqual(1);
              await second.dblclick();
              await field.fill('');
              await add.click();
              await expect(
                dialog.locator('[data-ui="gallery.videoReview.commentRefusal"]')
              ).toBeVisible();
              await expect(field).toBeFocused();
              await field.press('Escape');
              await expect(second).toBeVisible();
              const span = (await ruler.boundingBox())!;
              await page.mouse.click(span.x + span.width / 4, span.y + span.height / 2);
              const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
              const currentTime = async () => Number(await plane.getAttribute('aria-valuenow'));
              await expect.poll(currentTime).toBeCloseTo(3, 1);
              await row
                .filter({ hasText: 'Saved while switching' })
                .locator('[data-ui="gallery.videoReview.noteTimestamp"]')
                .click();
              await expect.poll(currentTime).toBeCloseTo(2, 1);
            }
          }
          if (variant.locale === 'en' && variant.theme === 'dark' && viewport.size.width === 1920) {
            await button('gallery.videoReview.moreActions').click();
            await page
              .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
              .click();
          } else await button('common.actions.close').click();
        } finally {
          await new Promise<void>((resolve) => host.server.close(() => resolve()));
        }
      });
    }

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`quick editor note draft navigation via previewSettings ${viewport.name} (en/dark)`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    try {
      await page.setViewportSize(viewport.size);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': 'dark',
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12,
      });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await button('gallery.videoReview.comments').click();
      await dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]').click();
      const form = dialog.locator('[data-ui="gallery.videoReview.commentComposer"]');
      const field = form.getByRole('textbox', {
        name: label('gallery.videoReview.commentText'),
        exact: true,
      });
      await expect(field).toBeFocused();
      const noteText = 'Draft saved via previewSettings';
      await field.fill(noteText);
      await waitForUiSettled(page);
      await page.screenshot({ path: testInfo.outputPath('note-draft.png'), fullPage: false });

      await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
      await expect(form).toHaveCount(0);
      const marker = dialog.locator(
        `[data-ui="gallery.videoReview.rulerRow"] [data-review-task-rail] button[title="${noteText}"]`
      );
      await expect(marker).toBeVisible();
      const previewInspector = dialog.locator('[data-ui="gallery.videoReview.previewInspector"]');
      await expect(previewInspector).toBeVisible();
      await dialog
        .getByRole('tab', { name: label('gallery.videoReview.canvas'), exact: true })
        .click();
      await expect(
        previewInspector.locator('[data-ui="gallery.videoReview.canvasSettings"]')
      ).toBeVisible();
      await waitForUiSettled(page);
      await page.screenshot({
        path: testInfo.outputPath('scene-canvas-after-draft.png'),
        fullPage: false,
      });

      await button('gallery.videoReview.exportSection').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.exportSection"]')).toBeVisible();
      await waitForUiSettled(page);
      await page.screenshot({
        path: testInfo.outputPath('export-after-draft.png'),
        fullPage: false,
      });

      await button('gallery.videoReview.comments').click();
      const row = dialog.locator('.review-inspector-list > li');
      await expect(row).toHaveCount(1);
      await expect(row.locator('.review-note-text')).toHaveText(noteText);
      await waitForUiSettled(page);
      await page.screenshot({
        path: testInfo.outputPath('returned-note.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function waitForUiSettled(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
}

async function noteFormStyle(form: Locator) {
  return form.evaluate((node) => {
    const card = node.closest<HTMLElement>('.review-note-card')!;
    const cardStyle = getComputedStyle(card);
    const style = getComputedStyle(node);
    const field = node.querySelector('textarea')!;
    const fieldStyle = getComputedStyle(field);
    const color = (token: string) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      node.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    return {
      width: node.getBoundingClientRect().width,
      cardPadding: cardStyle.padding,
      cardBorderWidth: cardStyle.borderTopWidth,
      cardBorderColor: cardStyle.borderTopColor,
      outerBorderWidth: style.borderTopWidth,
      fieldWidth: field.getBoundingClientRect().width,
      fieldPadding: fieldStyle.padding,
      fieldBorderWidth: fieldStyle.borderTopWidth,
      accent: color('--sniptale-color-accent'),
      focusBorder: color('--sniptale-color-field-focus'),
    };
  });
}

async function noteTextGeometry(node: Locator) {
  return node.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      fontFamily: style.fontFamily,
      paddingTop: style.paddingTop,
      paddingLeft: style.paddingLeft,
    };
  });
}

function expectNoteTextGeometryMatch(
  before: Awaited<ReturnType<typeof noteTextGeometry>>,
  after: Awaited<ReturnType<typeof noteTextGeometry>>
) {
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
  expect(after.fontSize).toBe(before.fontSize);
  expect(after.lineHeight).toBe(before.lineHeight);
  expect(after.fontFamily).toBe(before.fontFamily);
  expect(after.paddingTop).toBe(before.paddingTop);
  expect(after.paddingLeft).toBe(before.paddingLeft);
}

async function checkNoteComposition(form: Locator, field: Locator, cancel: Locator, save: Locator) {
  await cancel.focus();
  await cancel.hover();
  const fieldBox = (await field.boundingBox())!;
  const cancelBox = (await cancel.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  const voice = form.locator('.sniptale-textarea-accessory');
  expect(cancelBox.y - (fieldBox.y + fieldBox.height)).toBeGreaterThanOrEqual(4);
  expect(cancelBox.x).toBeGreaterThanOrEqual(fieldBox.x);
  expect(Math.abs(cancelBox.y - saveBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(saveBox.x + saveBox.width - (fieldBox.x + fieldBox.width))).toBeLessThanOrEqual(
    1
  );
  expect(fieldBox.width).toBeGreaterThan(220);
  await expect(cancel).toHaveCSS('border-top-width', '0px');
  await expect(save).toHaveAttribute('data-command-primary', 'true');
  await expect(save).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(save).toHaveCSS('border-top-width', '0px');
  if ((await voice.locator('button').count()) > 0) {
    await expect(voice).toHaveCSS('opacity', '1');
    const voiceBox = (await voice.boundingBox())!;
    expect(voiceBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
    expect(voiceBox.x).toBeGreaterThanOrEqual(fieldBox.x - 1);
    expect(voiceBox.x + voiceBox.width).toBeLessThanOrEqual(cancelBox.x + 1);
  }
  await field.focus();
}
