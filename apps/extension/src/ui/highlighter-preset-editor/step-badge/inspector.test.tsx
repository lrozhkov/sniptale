// @vitest-environment jsdom

import { InspectorLayout } from '../../compact-inspector-controls/layout';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadUiCatalogFixture,
  prepareUiTranslations,
} from '../../test-support/translations.test-support';
import {
  createStepBadgeSettingsFromTemplate,
  DEFAULT_STEP_BADGE_TEMPLATE,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { StepBadgeAppearanceSection } from './inspector';
import { StepBadgeCssSection } from './inspector-css';

it('renders linked size and semantic color controls', () => {
  const markup = renderToStaticMarkup(
    <StepBadgeAppearanceSection
      frame={{ borderColor: '#f97316', borderWidth: 4 }}
      onChange={vi.fn()}
      settings={createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE)}
    />
  );
  expect(markup).toContain('Размер и цвета');
  expect(markup).toContain('От рамки');
  expect(markup).toContain('Цвет рамки');
  expect(markup).toContain('Толщина обводки');
});

it('stores only valid safe custom CSS', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <StepBadgeCssSection
        onChange={onChange}
        settings={createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE)}
      />
    )
  );
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    valueSetter?.call(textarea, '[badge]\nborder-radius: 6px;');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ style: expect.objectContaining({ customCss: textarea.value }) })
  );
  onChange.mockClear();
  await act(async () => {
    valueSetter?.call(textarea, '[badge]\nposition: fixed;');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(textarea.getAttribute('aria-invalid')).toBe('true');
  await act(async () => root.unmount());
  host.remove();
});

it('switches from linked sizing without a visual jump and routes color source changes', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <StepBadgeAppearanceSection
        frame={{ borderColor: '#f97316', borderWidth: 4 }}
        onChange={onChange}
        settings={createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE)}
      />
    )
  );
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')];
  const customSize = buttons.find((button) => button.textContent === 'Свой');
  await act(async () => customSize?.click());
  const sizePatch = onChange.mock.calls[0]?.[0];
  expect(sizePatch.style.sizeSource).toBe('custom');
  expect(sizePatch.style.diameter).toBe(29);
  const backgroundField = host.querySelector<HTMLElement>('[data-color-role="background"]');
  const backgroundSelect = backgroundField?.querySelector<HTMLButtonElement>(
    '[data-ui="shared.highlighter-preset-editor.bound-color-source-select"] button'
  );
  await act(async () => backgroundSelect?.click());
  const frameFillOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === 'Заливка рамки'
  );
  await act(async () => frameFillOption?.click());
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      style: expect.objectContaining({ backgroundColorSource: 'frame-fill' }),
    })
  );
  await act(async () => root.unmount());
  host.remove();
});

it('uses canonical parameter stacks and compact inline outline spoiler in appearance groups', () => {
  const settings = createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE);
  const content = (
    <StepBadgeAppearanceSection
      frame={{ borderColor: '#f97316', borderWidth: 4 }}
      onChange={vi.fn()}
      settings={settings}
    />
  );
  const migrated = renderToStaticMarkup(<InspectorLayout>{content}</InspectorLayout>);
  expect(migrated.match(/class="sniptale-parameter-stack"/g)).toHaveLength(3);
  expect(migrated).toContain('Цвет рамки');
  expect(migrated).toContain('data-ui="shared.step-badge-appearance.outline-spoiler"');
  expect(migrated).toContain('data-summary-layout="inline"');
  expect(migrated).toContain('data-layout="inline"');
  expect(migrated).toContain('2 px · Поверхность');
});

it('shows 0 px outline summary when outline width is zero and routes outline width edits', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const settings = createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE);
  settings.style.outlineWidth = 0;
  await act(async () =>
    root.render(
      <StepBadgeAppearanceSection
        frame={{ borderColor: '#f97316', borderWidth: 4 }}
        onChange={onChange}
        settings={settings}
      />
    )
  );
  const spoiler = host.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.step-badge-appearance.outline-spoiler"]'
  )!;
  expect(spoiler).not.toBeNull();
  expect(spoiler.open).toBe(false);
  expect(spoiler.querySelector('.sniptale-disclosure-value')?.textContent).toBe('0 px');
  await act(async () => spoiler.querySelector<HTMLElement>('summary')?.click());
  const outlineInput = host.querySelector<HTMLInputElement>('input[aria-label="Толщина обводки"]')!;
  await act(async () => {
    outlineInput.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      outlineInput,
      '3'
    );
    outlineInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    outlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ style: expect.objectContaining({ outlineWidth: 3 }) })
  );
  await act(async () => root.unmount());
  host.remove();
});

it('commits typed fractional diameters as whole pixels', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const settings = createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE);
  settings.style.sizeSource = 'custom';
  await act(async () =>
    root.render(
      <StepBadgeAppearanceSection
        frame={{ borderColor: '#f97316', borderWidth: 4 }}
        onChange={onChange}
        settings={settings}
      />
    )
  );
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Диаметр"]')!;
  expect(field).not.toBeNull();
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, '48.6');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      style: expect.objectContaining({ diameter: 49 }),
    })
  );
  await act(async () => root.unmount());
  host.remove();
});

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadUiCatalogFixture>[0]) =>
    loadUiCatalogFixture(locale),
}));

beforeAll(() => prepareUiTranslations('settings', 'ru'));
