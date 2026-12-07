// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import {
  createStepBadgeSettingsFromTemplate,
  DEFAULT_STEP_BADGE_TEMPLATE,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { StepBadgeManualSettings } from '../../../composition/frame-annotation-controls/step-badge/manual';

it('organizes manual numbering settings by compact tabs and updates bound color sources', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settings = createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE);
  const onSettingsChange = vi.fn();

  await act(async () => {
    root.render(
      <StepBadgeManualSettings
        frameId="frame-1"
        frameVisuals={{ borderColor: '#f97316', borderWidth: 4 }}
        isAuto
        onAlphabetChange={vi.fn()}
        onAnchorChange={vi.fn()}
        onAutoModeChange={vi.fn()}
        onOffsetToggle={vi.fn()}
        onSettingsChange={onSettingsChange}
        onTypeChange={vi.fn()}
        onValueChange={vi.fn()}
        settings={settings}
      />
    );
  });

  const tabs = [...host.querySelectorAll<HTMLButtonElement>('nav button[role="tab"]')];
  expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Нумерация', 'Вид', 'Стили']);
  expect(host.querySelector('[data-ui="shared.step-badge-style-inspector"]')).not.toBeNull();
  expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('input[aria-label="Значение"]')).toBeNull();
  expect(
    host.querySelector('[data-ui="content.step-badge.position-controls"] button[title="top-left"]')
  ).not.toBeNull();

  await act(async () => tabs[1]?.click());
  const backgroundField = host.querySelector<HTMLElement>('[data-color-role="background"]');
  expect(backgroundField).not.toBeNull();
  const backgroundSourceSelect = backgroundField?.querySelector<HTMLButtonElement>(
    '[data-ui="shared.highlighter-preset-editor.bound-color-source-select"] button'
  );
  expect(backgroundSourceSelect).not.toBeNull();
  await act(async () => backgroundSourceSelect?.click());
  const frameFillOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent?.includes('Заливка рамки')
  );
  expect(frameFillOption).not.toBeUndefined();
  await act(async () => frameFillOption?.click());
  expect(onSettingsChange).toHaveBeenCalledWith(
    expect.objectContaining({
      style: expect.objectContaining({ backgroundColorSource: 'frame-fill' }),
    })
  );

  await act(async () => tabs[2]?.click());
  expect(
    host.querySelector('textarea[aria-label]') ?? host.querySelector('textarea')
  ).not.toBeNull();

  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('shows the concrete value on every surface only when automatic numbering is off', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settings = createStepBadgeSettingsFromTemplate(DEFAULT_STEP_BADGE_TEMPLATE);
  const commonProps = {
    frameId: 'future-frame-step-badge',
    frameVisuals: { borderColor: '#f97316', borderWidth: 4 },
    isAuto: true,
    onAlphabetChange: vi.fn(),
    onAnchorChange: vi.fn(),
    onAutoModeChange: vi.fn(),
    onOffsetToggle: vi.fn(),
    onSettingsChange: vi.fn(),
    onTypeChange: vi.fn(),
    onValueChange: vi.fn(),
    settings,
  };

  await act(async () => root.render(<StepBadgeManualSettings {...commonProps} />));
  expect(host.querySelector('input[aria-label="Значение"]')).toBeNull();

  await act(async () =>
    root.render(
      <StepBadgeManualSettings
        {...commonProps}
        isAuto={false}
        settings={{ ...settings, auto: false, value: '7' }}
      />
    )
  );
  const valueInput = host.querySelector<HTMLInputElement>('input[aria-label="Значение"]');
  expect(valueInput).not.toBeNull();
  expect(valueInput?.value).toBe('7');

  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
