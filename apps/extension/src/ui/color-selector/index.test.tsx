// @vitest-environment jsdom

import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { FloatingFocusOwnerProvider } from '../../composition/frame-annotation-controls/popover/hooks';
import * as pickerPreferences from '../../composition/picker-preferences/use-picker-preferences';
import { CompactColorSelector } from './index';
import { ColorAlphaValue } from './inspector-alpha-value';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const RECENT_COLORS = [
  '#111111',
  '#222222',
  '#333333',
  '#444444',
  '#555555',
  '#666666',
  '#777777',
  '#888888',
  '#999999',
  '#aaaaaa',
  '#bbbbbb',
];
const PALETTE = [
  '#abcdef',
  '#fedcba',
  '#135790',
  '#2468ac',
  '#0f766e',
  '#f97316',
  '#2563eb',
  '#e11d48',
  '#18181b',
  '#fafafa',
  '#14b8a6',
];

function renderSelector(props: Partial<React.ComponentProps<typeof CompactColorSelector>> = {}) {
  if (!container) {
    throw new Error('Test container is not initialized');
  }

  act(() => {
    root?.render(
      <>
        <CompactColorSelector
          title="Grid color"
          label="Grid color"
          value="#123456"
          recentColors={RECENT_COLORS}
          palette={PALETTE}
          onChange={() => undefined}
          {...props}
        />
      </>
    );
  });
}

function getButton(label: string) {
  return Array.from(document.body.querySelectorAll('button') ?? []).find(
    (button) => button.textContent?.includes(label) || button.getAttribute('aria-label') === label
  ) as HTMLButtonElement | undefined;
}

function getTextInput(label: string) {
  return Array.from(document.body.querySelectorAll('input') ?? []).find(
    (input) => input.getAttribute('aria-label') === label
  ) as HTMLInputElement | undefined;
}

async function changeInput(label: string, value: string) {
  const input = getTextInput(label);
  if (!input) {
    throw new Error(`${label} input not found`);
  }

  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  await act(async () => {
    input.focus();
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
  });
}

async function clickButton(label: string) {
  await act(async () => {
    getButton(label)?.click();
  });
}

async function openPicker() {
  await clickButton('shared.ui.colorSelectorChooseColor');
}

async function openPalette() {
  await openPicker();
}

it('shows an unlabeled palette above the picker controls for drawing tools', async () => {
  renderSelector({ pickerOnly: true, paletteInPicker: true, recentColors: [], palette: PALETTE });
  const trigger = document.querySelector('[data-ui="shared.ui.color-selector.trigger"]');
  expect(trigger?.querySelectorAll('button')).toHaveLength(1);
  expect(trigger?.querySelector('.sniptale-framed-color-value')).toBeNull();
  await openPicker();
  const picker = document.querySelector('[data-ui="shared.ui.color-selector.picker"]');
  expect(
    picker?.querySelectorAll('[data-ui="shared.ui.color-selector.picker-palette"] button')
  ).toHaveLength(10);
  expect(picker?.textContent).not.toContain('shared.ui.colorSelectorPalette');
  expect(picker?.textContent).not.toContain('shared.ui.colorSelectorRecentColors');
});

it('keeps the palette available inside the generic inspector picker', async () => {
  renderSelector({ palette: PALETTE });
  await openPicker();
  expect(
    document.querySelector('[data-ui="shared.ui.color-selector.picker-palette"]')
  ).not.toBeNull();
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders the compact trigger with the current hex value and ten swatches per section', async () => {
  renderSelector();

  expect(container?.textContent).not.toContain('Grid color');
  expect(container?.textContent).toContain('#123456'.toUpperCase());
  expect(container?.textContent).not.toContain('shared.ui.colorSelectorTransparent');

  await openPalette();

  expect(document.body.textContent).toContain('shared.ui.colorSelectorRecentColors');
  expect(
    document.querySelector('[data-ui="shared.ui.color-selector.picker-palette"]')
  ).not.toBeNull();

  const swatches = Array.from(document.body.querySelectorAll('button[title]') ?? []).filter(
    (button) => button.getAttribute('aria-label')?.startsWith('Grid color: #')
  );
  const swatchRows = document.body.querySelectorAll('div.grid-cols-10') ?? [];

  expect(swatches).toHaveLength(20);
  expect(swatchRows).toHaveLength(2);
});

it('places the floating palette above content inspector overlays', async () => {
  renderSelector();

  await openPalette();

  const layer = document.body.querySelector('[data-ui="shared.ui.color-selector.picker-layer"]');
  expect(layer?.className).toContain('z-[2147483647]');
});

it('omits empty recent and palette sections from the expanded body', async () => {
  renderSelector({ palette: [], recentColors: [] });

  await openPalette();

  expect(document.body.textContent).not.toContain('shared.ui.colorSelectorRecentColors');
  expect(document.body.textContent).not.toContain('shared.ui.colorSelectorPalette');
});

it('commits a recent swatch only after applying the picker', async () => {
  const onChange = vi.fn();
  renderSelector({ onChange });

  await openPalette();
  await act(async () => {
    (
      Array.from(document.body.querySelectorAll('button[title]') ?? []).find(
        (button) => button.getAttribute('title') === '#111111'
      ) as HTMLButtonElement | undefined
    )?.click();
  });

  expect(onChange).not.toHaveBeenCalled();
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenCalledWith('#111111');
});

it('restores recent RGBA and preserves current alpha when choosing a palette color', async () => {
  const onChange = vi.fn();
  renderSelector({
    onChange,
    value: '#12345640',
    recentColors: ['#11111180'],
    palette: ['#abcdef'],
  });

  await openPalette();
  await act(async () => {
    (
      Array.from(document.body.querySelectorAll('button[title]') ?? []).find(
        (button) => button.getAttribute('title') === '#11111180'
      ) as HTMLButtonElement | undefined
    )?.click();
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(container?.textContent).toContain('#11111180');

  await act(async () => {
    (
      Array.from(document.body.querySelectorAll('button[title]') ?? []).find(
        (button) => button.getAttribute('title') === '#ABCDEF'
      ) as HTMLButtonElement | undefined
    )?.click();
  });
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenLastCalledWith('#abcdef80');
});

it('preserves stored palette alpha instead of replacing it with the current alpha', async () => {
  const onChange = vi.fn();
  renderSelector({ onChange, value: '#12345640', palette: ['#abcdef80'] });

  await openPalette();
  await act(async () => {
    (
      Array.from(document.body.querySelectorAll('button[title]') ?? []).find(
        (button) => button.getAttribute('title') === '#ABCDEF80'
      ) as HTMLButtonElement | undefined
    )?.click();
  });

  expect(onChange).not.toHaveBeenCalled();
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenCalledWith('#abcdef80');
});

it('does not inherit zero alpha from the semantic transparent value for palette colors', async () => {
  const onChange = vi.fn();
  renderSelector({ onChange, value: 'transparent', palette: ['#abcdef'] });

  await openPalette();
  await act(async () => {
    (
      Array.from(document.body.querySelectorAll('button[title]') ?? []).find(
        (button) => button.getAttribute('title') === '#ABCDEF'
      ) as HTMLButtonElement | undefined
    )?.click();
  });

  expect(onChange).not.toHaveBeenCalled();
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenCalledWith('#abcdef');
});

it('keeps picker edits preview-only until apply, then commits once', async () => {
  const onChange = vi.fn();
  const onPreviewChange = vi.fn();
  renderSelector({ onChange, onPreviewChange });

  await openPicker();
  await changeInput('shared.ui.colorSelectorHex', '#c83456');

  expect(onPreviewChange).toHaveBeenCalledWith('#c83456');
  expect(onChange).not.toHaveBeenCalled();

  await clickButton('shared.ui.colorSelectorApply');

  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('#c83456');
});

it('routes alpha previews through the transactional draft for cancel and apply', async () => {
  const onChange = vi.fn();
  const onPreviewChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ onChange, onPreviewChange, onPreviewReset });

  await openPicker();
  await changeInput('shared.ui.colorSelectorAlpha', '25');
  expect(onPreviewChange).toHaveBeenLastCalledWith('#12345640');
  await clickButton('shared.ui.colorSelectorCancel');
  expect(onPreviewReset).toHaveBeenLastCalledWith('#123456');
  expect(onChange).not.toHaveBeenCalled();

  await openPicker();
  await changeInput('shared.ui.colorSelectorAlpha', '50');
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenCalledWith('#12345680');
});

it('rolls preview back to the committed value when the picker closes without apply', async () => {
  const onPreviewChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ onPreviewChange, onPreviewReset });

  await openPicker();
  await changeInput('shared.ui.colorSelectorHex', '#abcdef');
  await clickButton('shared.ui.colorSelectorCancel');

  expect(onPreviewChange).toHaveBeenCalledWith('#abcdef');
  expect(onPreviewReset).toHaveBeenCalledWith('#123456');
  expect(document.body.textContent).toContain('#123456'.toUpperCase());
  expect(document.body.textContent).not.toContain('#ABCDEF');
});

it('returns focus to the color trigger after Apply and Cancel', async () => {
  renderSelector();
  const trigger = getButton('shared.ui.colorSelectorChooseColor');
  expect(trigger).toBeDefined();

  for (const action of ['shared.ui.colorSelectorCancel', 'shared.ui.colorSelectorApply']) {
    await openPicker();
    const input = getTextInput('shared.ui.colorSelectorHex');
    input?.focus();
    expect(document.activeElement).toBe(input);
    await clickButton(action);
    expect(document.activeElement).toBe(trigger);
  }
});

it('renders the translated transparent value in the picker trigger', () => {
  renderSelector({ value: 'transparent' });

  expect(container?.textContent).toContain('shared.ui.colorSelectorTransparent');
});

it('previews zero alpha and commits it only on apply', async () => {
  const onChange = vi.fn();
  const onPreviewChange = vi.fn();
  renderSelector({ onChange, onPreviewChange });

  await openPicker();
  await changeInput('shared.ui.colorSelectorAlpha', '0');

  expect(onPreviewChange).toHaveBeenCalledWith('#12345600');
  expect(onChange).not.toHaveBeenCalled();
  expect(getButton('shared.ui.colorSelectorApply')).toBeDefined();

  await clickButton('shared.ui.colorSelectorApply');

  expect(onChange).toHaveBeenCalledWith('#12345600');
});

it('reopens the picker with its palette after cancellation', async () => {
  renderSelector();

  await openPicker();
  expect(getButton('shared.ui.colorSelectorApply')).toBeDefined();

  await clickButton('shared.ui.colorSelectorCancel');
  await openPalette();
  expect(
    document.querySelector('[data-ui="shared.ui.color-selector.picker-palette"]')
  ).not.toBeNull();
  expect(getButton('shared.ui.colorSelectorApply')).toBeDefined();
});

it('closes the expanded recent-colors palette on outside click', async () => {
  renderSelector();

  await openPalette();
  expect(document.body.textContent).toContain('shared.ui.colorSelectorRecentColors');

  await act(async () => {
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });

  expect(document.body.textContent).not.toContain('shared.ui.colorSelectorRecentColors');
});

it('hides the picker and rolls back when the color trigger is clicked again', async () => {
  const onChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ onChange, onPreviewReset });
  await openPicker();
  await changeInput('shared.ui.colorSelectorHex', '#abcdef');
  await openPicker();

  expect(getButton('shared.ui.colorSelectorApply')).toBeUndefined();
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreviewReset).toHaveBeenCalledWith('#123456');
});

it('closes the picker on escape and rolls back the draft without committing it', async () => {
  const onChange = vi.fn();
  const onPreviewChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ onChange, onPreviewChange, onPreviewReset });

  await openPicker();
  await changeInput('shared.ui.colorSelectorHex', '#abcdef');

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(getButton('shared.ui.colorSelectorApply')).toBeUndefined();
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreviewReset).toHaveBeenCalledWith('#123456');
});

it('keeps palette preview cancellation on the existing owner in swatch mode', async () => {
  const onChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ triggerVariant: 'swatch', floatingPlacement: 'side', onChange, onPreviewReset });
  const picker = getButton('shared.ui.colorSelectorChooseColor')!;
  await act(async () => {
    picker.focus();
    picker.click();
  });
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[title="#ABCDEF"]')!.click()
  );
  expect(onChange).not.toHaveBeenCalled();
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(document.querySelector('[data-ui="shared.ui.color-selector.picker"]')).toBeNull();
  expect(onPreviewReset).toHaveBeenCalledWith('#123456');
  expect(document.activeElement).toBe(picker);
});

it('scopes picker portals to the image editor and respects shared focus modality', async () => {
  // Unrelated consumer outside .sniptale-image-workspace does not receive editor picker scope.
  renderSelector();
  await openPicker();
  const nonEditorLayer = document.body.querySelector<HTMLElement>(
    '[data-ui="shared.ui.color-selector.picker-layer"]'
  );
  expect(nonEditorLayer?.className).not.toContain('sniptale-image-picker-layer');
  await clickButton('shared.ui.colorSelectorCancel');

  // Editor-owned selector opts its body-portaled picker layer into the unified editor focus scope.
  const focusOwner = createFloatingFocusOwner({
    getModalityRoot: () => document.documentElement,
  });
  const unbind = focusOwner.bind();
  try {
    act(() => {
      root?.render(
        <FloatingFocusOwnerProvider focusOwner={focusOwner}>
          <div className="sniptale-image-workspace">
            <CompactColorSelector
              title="Workspace background"
              label="Workspace background"
              value="#808080"
              recentColors={RECENT_COLORS}
              palette={PALETTE}
              onChange={() => undefined}
            />
          </div>
        </FloatingFocusOwnerProvider>
      );
    });

    await openPicker();
    const editorLayer = document.body.querySelector<HTMLElement>(
      '[data-ui="shared.ui.color-selector.picker-layer"]'
    );
    expect(editorLayer?.className).toContain('sniptale-image-picker-layer');

    const trigger = getButton('shared.ui.colorSelectorChooseColor')!;
    // Pointer cancel keeps trigger focus quiet.
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'pointer'
    );
    await clickButton('shared.ui.colorSelectorCancel');
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    // Keyboard apply restores trigger focus without pointer suppression.
    await openPicker();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'keyboard'
    );
    await clickButton('shared.ui.colorSelectorApply');
    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);
  } finally {
    unbind();
  }
});

it('commits an alpha drag when the parent echoes preview and restores it on Escape', () => {
  const change = vi.fn();
  function PreviewField() {
    const [preview, setPreview] = React.useState<number | null>(null);
    return (
      <ColorAlphaValue
        copy={{ alpha: 'Alpha', editAlpha: 'Edit', invalid: String }}
        value={preview ?? 100}
        disabled={false}
        errorTarget={React.useRef<HTMLDivElement>(null)}
        onPreview={setPreview}
        onChange={change}
      />
    );
  }
  act(() => root!.render(<PreviewField />));
  const field = container!.querySelector<HTMLButtonElement>('.alpha-value button')!;
  const pointer = (type: string, clientX: number) => {
    act(() => {
      field.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1, clientX })
      );
    });
  };
  pointer('pointerdown', 125);
  pointer('pointermove', 0);
  expect(field.getAttribute('aria-label')).toBe('Alpha, 50%');
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(field.getAttribute('aria-label')).toBe('Alpha, 100%');
  expect(change).not.toHaveBeenCalled();
  pointer('pointerdown', 125);
  pointer('pointermove', 0);
  pointer('pointerup', 0);
  expect(change.mock.calls).toEqual([[50]]);
});

it('keeps local catalog, density, preview and acceptance away from shared picker history', async () => {
  const preferences = vi.spyOn(pickerPreferences, 'usePickerPreferences');
  const onChange = vi.fn();
  const onPreviewReset = vi.fn();
  renderSelector({ localOnly: true, onChange, onPreviewReset });
  await openPicker();
  expect(getButton('shared.ui.colorSelectorCompactMode')).toBeDefined();
  await clickButton('shared.ui.colorSelectorCompactMode');
  await clickButton('shared.ui.colorSelectorFullMode');
  await clickButton('shared.ui.colorCatalogSearch');
  expect(getButton('shared.ui.colorCatalogSearch')?.getAttribute('aria-pressed')).toBe('true');
  await clickButton('shared.ui.colorCatalogSearch');
  expect(getTextInput('shared.ui.colorSelectorAlpha')).toBeUndefined();
  expect(document.body.textContent).not.toContain('shared.ui.colorSelectorRecentColors');
  const hex = 'shared.ui.colorSelectorHex';
  await changeInput(hex, '#1234');
  expect(getTextInput(hex)?.value).toBe('#1234');
  expect(getButton('shared.ui.colorSelectorApply')?.disabled).toBe(true);
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).not.toHaveBeenCalled();
  await clickButton('shared.ui.colorSelectorCancel');
  expect(onPreviewReset).toHaveBeenCalledWith('#123456');
  await openPicker();
  await changeInput(hex, '112233');
  await clickButton('shared.ui.colorSelectorApply');
  expect(onChange).toHaveBeenCalledExactlyOnceWith('#112233');
  expect(preferences).not.toHaveBeenCalled();
  renderSelector({});
  expect(preferences).toHaveBeenCalled();
});
