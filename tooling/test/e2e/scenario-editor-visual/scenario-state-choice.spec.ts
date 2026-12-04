import { expect } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { openVisualHarness, stateOption } from './scenario-editor-visual.helpers';

test('scenario state choices keep localized names, keyboard focus and the accepted value', async ({
  page,
  hostOrigin,
}, info) => {
  await openVisualHarness(
    page,
    hostOrigin,
    'light',
    'ru',
    { width: 1920, height: 900 },
    'compare',
    {
      tourFixture: '1',
    }
  );
  const commands = page.locator('.guide-page-header');
  await commands.getByRole('button', { name: 'Интерактивный тур', exact: true }).click();
  await commands.getByRole('button', { name: 'Оформление', exact: true }).click();
  const inspector = page.locator('#guide-inspector-panel');
  await inspector.getByRole('tab', { name: 'Воспроизведение', exact: true }).click();
  const divider = page.locator('.guide-panel-divider-right');
  await divider.press('Home');
  const label = 'Автозапуск';
  const off = stateOption(inspector, label, false);
  const on = stateOption(inspector, label, true);
  const group = inspector.getByRole('radiogroup', { name: label, exact: true });
  const control = group.locator('..');
  const sibling = inspector
    .getByRole('radiogroup', { name: 'Повтор тура', exact: true })
    .locator('..');
  await expect(control).toHaveAttribute('data-display', 'full');
  await expect(off).toHaveText('Выключено');
  await expect(on).toHaveText('Включено');
  await expect(off).toHaveCSS('min-height', '32px');
  const box = (await control.boundingBox())!;
  const nextRow = (await sibling.boundingBox())!;
  expect(box.x).toBeCloseTo(nextRow.x, 0);
  expect(nextRow.y - box.y).toBe(36);
  await expect(group.getByRole('radio', { checked: true })).toHaveCount(1);

  const undo = commands.getByRole('button', { name: 'Отменить', exact: true });
  const initiallyOn = await on.isChecked();
  const selected = initiallyOn ? on : off;
  await expect(undo).toBeDisabled();
  await selected.click();
  await expect(undo).toBeDisabled();
  await selected.press('ArrowRight');
  const next = initiallyOn ? off : on;
  await expect(next).toBeChecked();
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute('tabindex', '0');
  await expect(selected).toHaveAttribute('tabindex', '-1');
  await expect(undo).toBeEnabled();

  const resizeControl = (width: number) =>
    control.evaluate((node, size) => {
      node.style.inlineSize = `${size}px`;
    }, width);
  await resizeControl(100);
  await expect(control).toHaveAttribute('data-display', 'full');
  await next.press('Tab');
  await expect(control).toHaveAttribute('data-display', 'short');
  await expect(off).toHaveText('Выкл');
  await expect(on).toHaveText('Вкл');
  await expect(next).toBeChecked();
  await page.screenshot({ path: info.outputPath('state-choice-short.png') });

  // Keep the host selector after the radio group is replaced by the compact representation.
  const host = inspector
    .locator('[data-ui="shared.ui.compact-inspector.state-choice"]')
    .filter({ hasText: label })
    .locator('.sniptale-state-choice');
  await resizeControl(48);
  await expect(host).toHaveAttribute('data-display', 'switch');
  const compact = host.getByRole('switch', { name: label, exact: true });
  if (initiallyOn) await expect(compact).not.toBeChecked();
  else await expect(compact).toBeChecked();
  await host.evaluate((node) => {
    node.style.removeProperty('inline-size');
  });
  await expect(control).toHaveAttribute('data-display', 'full');
  await undo.click();
  await expect(selected).toBeChecked();
  await page.screenshot({ path: info.outputPath('state-choice-full.png') });
});

test('scenario modes restore their own navigation and name the resource destination', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'dark', 'en', { width: 1920, height: 900 }, 'compare', {
    tourFixture: '1',
  });
  const commands = page.locator('.guide-page-header');
  const library = page.locator('#guide-library-panel');
  const resources = library.getByRole('tab', { name: 'Resources', exact: true });
  const slides = library.getByRole('tab', { name: 'Slides', exact: true });
  const tour = commands.getByRole('button', { name: 'Interactive tour', exact: true });
  const guide = commands.getByRole('button', { name: 'Guide', exact: true });
  await resources.click();
  await tour.click();
  await expect(slides).toHaveAttribute('aria-selected', 'true');
  await library.locator('.tour-slide-select').filter({ hasText: 'Tour after' }).click();
  await guide.click();
  await expect(resources).toHaveAttribute('aria-selected', 'true');
  await tour.click();
  await expect(slides).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#guide-inspector-panel .guide-inspector-heading h2')).toHaveText(
    'Tour after'
  );
  await expect(commands.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

  const replace = commands.getByRole('button', { name: 'Replace image', exact: true });
  await replace.click();
  await expect(page.getByRole('dialog', { name: 'Image for slide “Tour after”' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(replace).toBeFocused();
});
