// @vitest-environment jsdom

import { InspectorLayout } from '../../compact-inspector-controls/layout';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadUiCatalogFixture,
  prepareUiTranslations,
} from '../../test-support/translations.test-support';
import { createSystemStepBadgePresetCatalog } from '../../../features/highlighter/step-badge-presets/catalog';
import { StepBadgePresetEditor } from './index';

it('edits the automatic numbering type without exposing a concrete badge value', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const preset = createSystemStepBadgePresetCatalog()[0]!;

  await act(async () =>
    root.render(
      <StepBadgePresetEditor
        isOpen
        isSaving={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
        preset={preset}
      />
    )
  );

  expect(document.querySelector<HTMLElement>('[role="dialog"]')?.style.width).toBe('720px');
  expect(document.body.textContent).toContain('123');
  expect(document.body.textContent).toContain('АБВ');
  expect(document.querySelector('input[aria-label="Значение"]')).toBeNull();
  expect(document.querySelector('[data-field-label="Значение"]')).toBeNull();
  const nameInput = document.querySelector<HTMLInputElement>('input[maxlength="64"]');
  const tagAssignment = document.querySelector(
    '[data-ui="shared.annotation-template-tag-assignment"]'
  );
  expect(nameInput?.compareDocumentPosition(tagAssignment as Node)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING
  );

  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'АБВ')
      ?.click()
  );
  expect(document.body.textContent).toContain('Кириллица');
  expect(document.body.textContent).toContain('Latin');

  const inspector = document.querySelector('[data-ui="shared.step-badge-preset-editor.inspector"]');
  expect(inspector).not.toBeNull();
  expect(inspector?.getAttribute('data-hide-section-heading')).toBe('true');
  expect(
    document.querySelector('[data-ui="shared.categorized-inspector.section-heading"]')
  ).toBeNull();
  expect(
    document.querySelector('[data-ui="shared.highlighter-manual-inspector-surface"]')
  ).not.toBeNull();
  expect(document.querySelector('.sniptale-glass-switch')).not.toBeNull();
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(3);
  expect(document.querySelector('.grid-cols-2')).not.toBeNull();
  expect(
    document.querySelector('[data-ui="shared.step-badge-preset-editor.preview-frame"]')
  ).not.toBeNull();

  await act(async () => root.unmount());
  host.remove();
});

it('exposes an editable concrete value when automatic numbering is disabled in a preset', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const source = createSystemStepBadgePresetCatalog()[0]!;
  const preset = {
    ...source,
    settings: { ...source.settings, auto: false, value: '7' },
  };
  const onSave = vi.fn();

  await act(async () =>
    root.render(
      <StepBadgePresetEditor
        isOpen
        isSaving={false}
        onClose={vi.fn()}
        onSave={onSave}
        preset={preset}
      />
    )
  );

  const valueInput = document.querySelector<HTMLInputElement>('input[aria-label="Значение"]');
  expect(valueInput?.value).toBe('7');
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    valueSetter?.call(valueInput, '9');
    valueInput?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Сохранить'
  );
  await act(async () => save?.click());
  expect(onSave.mock.calls[0]?.[0].settings.value).toBe('9');

  await act(async () => root.unmount());
  host.remove();
});

it('starts a new preset with empty tag metadata', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const preset = createSystemStepBadgePresetCatalog()[0]!;
  await act(async () =>
    root.render(
      <StepBadgePresetEditor
        isOpen
        isNew
        isSaving={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
        preset={preset}
      />
    )
  );
  expect(document.body.textContent).toContain('Сохранить');
  await act(async () => root.unmount());
  host.remove();
});

it('clears the migrated preset name without committing or changing the preview', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onSave = vi.fn();
  const preset = createSystemStepBadgePresetCatalog()[0]!;
  try {
    await act(async () =>
      root.render(
        <CommandPressScope value={true}>
          <InspectorLayout>
            <StepBadgePresetEditor
              isOpen
              isSaving={false}
              onClose={vi.fn()}
              onSave={onSave}
              preset={preset}
            />
          </InspectorLayout>
        </CommandPressScope>
      )
    );
    const input = document.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
    const preview = document.querySelector(
      '[data-ui="shared.step-badge-preset-editor.preview-panel"]'
    );
    expect(preview).not.toBeNull();
    const before = preview!.outerHTML;
    const clear = input.parentElement!.querySelector<HTMLButtonElement>('.sniptale-field-clear')!;
    expect(clear).not.toBeNull();
    await act(async () => clear.click());
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(input.maxLength).toBe(64);
    expect(preview!.outerHTML).toBe(before);
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('renders nothing when closed and updates anchor, offsets, numbering, and tabs for a new preset', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onSave = vi.fn();
  const preset = createSystemStepBadgePresetCatalog()[0]!;

  try {
    await act(async () =>
      root.render(
        <StepBadgePresetEditor
          isOpen={false}
          isNew
          isSaving={false}
          onClose={vi.fn()}
          onSave={onSave}
          preset={preset}
        />
      )
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () =>
      root.render(
        <StepBadgePresetEditor
          isOpen
          isNew
          isSaving={false}
          onClose={vi.fn()}
          onSave={onSave}
          preset={preset}
        />
      )
    );

    // Switch numbering type letter -> Latin -> number, then toggle auto off and clear concrete value.
    const findButtonByText = (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent === text
      );
    await act(async () => findButtonByText('АБВ')?.click());
    await act(async () => findButtonByText('Latin')?.click());
    await act(async () => findButtonByText('123')?.click());

    const autoSwitch = document.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => autoSwitch.click());
    const valueInput = document.querySelector<HTMLInputElement>('input[aria-label="Значение"]')!;
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      valueSetter?.call(valueInput, '');
      valueInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(valueInput.parentElement?.querySelector('.sniptale-field-clear')).toBeNull();

    // Update anchor to bottom-right then center, and toggle offsets on and off.
    const anchorButtons = document.querySelectorAll<HTMLButtonElement>(
      '.grid.grid-cols-3 button[aria-pressed]'
    );
    expect(anchorButtons).toHaveLength(9);
    await act(async () => anchorButtons[8]!.click());
    const previewFrame = document.querySelector<HTMLElement>(
      '[data-ui="shared.step-badge-preset-editor.preview-frame"]'
    )!;
    expect(previewFrame.dataset['stepBadgePreviewAnchor']).toBe('bottom-right');

    await act(async () => anchorButtons[4]!.click());
    expect(previewFrame.dataset['stepBadgePreviewAnchor']).toBe('center');

    const offsetButtons = document.querySelectorAll<HTMLButtonElement>(
      '.grid.grid-cols-2 > div:last-child button'
    );
    expect(offsetButtons).toHaveLength(4);
    for (const button of offsetButtons) {
      await act(async () => button.click());
    }
    // Toggle the 'right' offset (index 2) back off to cover removal branch.
    await act(async () => offsetButtons[2]!.click());

    // Switch across Appearance (patching style) and CSS tabs.
    const tabs = document.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(3);
    await act(async () => tabs[1]!.click());
    const appearanceSegment = document.querySelector<HTMLButtonElement>(
      '[data-ui="shared.step-badge-preset-editor.inspector"] button[aria-pressed="false"]'
    );
    if (appearanceSegment) {
      await act(async () => appearanceSegment.click());
    }
    await act(async () => tabs[2]!.click());
    expect(document.querySelector('textarea')).not.toBeNull();

    // Name and save the new preset to verify isNew save payload.
    const nameInput = document.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
    await act(async () => {
      valueSetter?.call(nameInput, '  Custom Step  ');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => findButtonByText('Сохранить')?.click());
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '',
        name: 'Custom Step',
        origin: 'user',
        settings: expect.objectContaining({
          anchor: 'center',
          auto: false,
          offsetDirections: ['up', 'left', 'down'],
        }),
      })
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadUiCatalogFixture>[0]) =>
    loadUiCatalogFixture(locale),
}));

beforeAll(() => prepareUiTranslations('settings', 'ru'));
