// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGradientPaint, createSolidPaint } from '@sniptale/foundation/paint';
import { CompactPaintSelector } from '.';
import { InspectorLayout } from '../compact-inspector-controls/layout';

const mountedRoots = new Set<ReturnType<typeof createReactRoot>>();
function createRoot(container: Element) {
  const root = createReactRoot(container);
  mountedRoots.add(root);
  const unmount = root.unmount.bind(root);
  root.unmount = () => {
    mountedRoots.delete(root);
    unmount();
  };
  return root;
}
afterEach(() => {
  act(() => {
    for (const root of mountedRoots) root.unmount();
  });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const gradientPresetState = vi.hoisted(() => ({ enabled: true }));

vi.mock('../../composition/gradient-preset-resources/use-gradient-preset-catalog', () => ({
  useGradientPresetCatalog: () => ({
    presets: [
      {
        customized: false,
        enabled: gradientPresetState.enabled,
        favorite: false,
        gradient: {
          angle: 135,
          interpolation: 'oklab',
          repeat: { enabled: false, span: 1 },
          stops: [
            { id: 'template-start', color: '#f97316ff', position: 0, midpoint: 0.5 },
            { id: 'template-end', color: '#ec4899ff', position: 1, midpoint: 0.5 },
          ],
          type: 'linear',
        },
        id: 'template-sunset',
        isDefault: true,
        name: 'Sunset',
        order: 0,
        origin: 'system',
      },
    ],
  }),
}));

beforeEach(() => {
  gradientPresetState.enabled = true;
});

function selectPaintMode(popup: Element, mode: 'solid' | 'linear' | 'radial' | 'conic') {
  const label = mode === 'linear' ? 'gradient' : mode;
  popup
    .querySelector<HTMLButtonElement>(`button[aria-label="highlighter.paintPicker.${label}"]`)!
    .click();
}
function showAdvanced(popup: Element) {
  act(() =>
    popup
      .querySelector<HTMLButtonElement>('button[aria-label="highlighter.paintPicker.advanced"]')!
      .click()
  );
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

it.each(['default', 'swatch'] as const)(
  'renders %s trigger with a labeled value and transparency preview',
  (variant) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <CompactPaintSelector
          triggerVariant={variant}
          label="Fill"
          title="Fill"
          value={createSolidPaint('#00000000')}
          onChange={vi.fn()}
        />
      )
    );
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.paint-selector.trigger"]'
    )!;
    const preview = trigger.querySelector<HTMLElement>(
      '[data-ui="shared.ui.paint-selector.preview"]'
    )!;
    expect(host.textContent).toContain('Fill');
    expect(trigger.getAttribute('aria-label')).toBe('Fill');
    if (variant === 'swatch') {
      expect(trigger.textContent).not.toContain('Fill');
      expect(trigger.querySelector('.lucide-palette')).not.toBeNull();
    }
    expect(trigger.textContent).toContain('#00000000');
    expect(preview.style.backgroundImage).toMatch(/,\s*var\(--sniptale-swatch-checkerboard\)$/u);
    expect(preview.style.backgroundSize).toBe('100% 100%, 8px 8px');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBeNull();
    act(() => root.unmount());
    host.remove();
  }
);

it('uses a single gradient summary button with no palette icon and restores it after Cancel', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  let stop = 0;
  act(() =>
    root.render(
      <CompactPaintSelector
        triggerVariant="swatch"
        label="Fill"
        title="Fill"
        value={createGradientPaint('#fff', () => String(++stop))}
        onChange={onChange}
      />
    )
  );
  const selector = '[data-ui="shared.ui.paint-selector.trigger"]';
  const trigger = host.querySelector<HTMLButtonElement>(selector)!;
  expect(trigger.querySelector('svg')).toBeNull();
  expect(trigger.textContent).toContain('highlighter.paintPicker.linear');
  act(() => trigger.click());
  const popup = document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() => selectPaintMode(popup, 'radial'));
  expect(host.querySelector(selector)).toBe(trigger);
  expect(trigger.textContent).toContain('highlighter.paintPicker.radial');
  act(() => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(trigger.textContent).toContain('highlighter.paintPicker.linear');
  expect(onChange).not.toHaveBeenCalled();
});

it.each(['default', 'swatch'] as const)(
  '%s uses one popup owner, switches modes, applies, and never nests a color popup',
  (variant) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onChange = vi.fn();
    act(() =>
      root.render(
        <CompactPaintSelector
          triggerVariant={variant}
          label="Fill"
          title="Fill"
          value={createSolidPaint('#f00')}
          onChange={onChange}
        />
      )
    );
    act(() =>
      host.querySelector<HTMLButtonElement>('[data-ui="shared.ui.paint-selector.trigger"]')!.click()
    );
    const popup = document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')!;
    expect(popup).not.toBeNull();
    expect(
      popup.querySelectorAll('[data-ui="shared.ui.color-selector.editor-panel"]')
    ).toHaveLength(1);
    expect(popup.querySelector('[data-ui="shared.ui.color-selector.picker"]')).toBeNull();
    const modeGroup = popup.querySelector(
      '[role="group"][aria-label="highlighter.paintPicker.mode"]'
    )!;
    expect(
      Array.from(modeGroup.querySelectorAll('button')).map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual([
      'highlighter.paintPicker.solid',
      'highlighter.paintPicker.gradient',
      'highlighter.paintPicker.presets',
    ]);
    expect(
      modeGroup
        .querySelector('[aria-label="highlighter.paintPicker.solid"]')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    expect(popup.querySelector('[aria-label="highlighter.paintPicker.radial"]')).toBeNull();
    act(() => selectPaintMode(popup, 'linear'));
    expect(
      popup.querySelector('[data-ui="shared.ui.paint-selector.gradient-editor"]')
    ).not.toBeNull();
    expect(
      popup.querySelectorAll(
        '[data-ui="shared.ui.paint-selector.rail"] button[aria-label^="highlighter.paintPicker.gradientStop"]'
      )
    ).toHaveLength(2);
    const buttons = Array.from(popup.querySelectorAll<HTMLButtonElement>('button'));
    act(() =>
      buttons
        .find((button) => button.textContent?.includes('shared.ui.colorSelectorApply'))
        ?.click()
    );
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({
      kind: 'gradient',
      gradient: { type: 'linear' },
    });
    act(() => root.unmount());
    host.remove();
  }
);

it('copies a gradient template into the matching editable mode', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={onChange}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() =>
    popup
      .querySelector<HTMLButtonElement>('[aria-label="highlighter.paintPicker.presets"]')!
      .click()
  );
  expect(popup.querySelector('[data-ui="shared.ui.paint-selector.templates"]')).not.toBeNull();
  act(() =>
    popup
      .querySelector<HTMLButtonElement>(
        '[aria-label="highlighter.paintPicker.configureTemplate: Sunset"]'
      )!
      .click()
  );
  expect(
    popup.querySelector('[data-ui="shared.ui.paint-selector.gradient-editor"]')
  ).not.toBeNull();
  expect(popup.querySelector('[data-ui="shared.ui.paint-selector.templates"]')).toBeNull();
  act(() =>
    Array.from(popup.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'shared.ui.colorSelectorApply')!
      .click()
  );
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'gradient',
      gradient: expect.objectContaining({ type: 'linear' }),
    })
  );
  act(() => root.unmount());
  host.remove();
});

it('selects a template in place without switching to the editor', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const layer = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.layer"]')!;
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() =>
    popup
      .querySelector<HTMLButtonElement>('[aria-label="highlighter.paintPicker.presets"]')!
      .click()
  );
  act(() => popup.querySelector<HTMLButtonElement>('[aria-label="Sunset"]')!.click());

  expect(popup.querySelector('[data-ui="shared.ui.paint-selector.templates"]')).not.toBeNull();
  expect(popup.querySelector<HTMLButtonElement>('[aria-label="Sunset"]')?.ariaPressed).toBe('true');
  expect(layer.style.width).toBe('620px');

  act(() => root.unmount());
  host.remove();
});

it('limits modes and advanced gradient controls for legacy-backed consumers', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        allowedModes={['solid', 'linear']}
        showGradientAdvancedControls={false}
        label="Background"
        title="Background"
        value={createSolidPaint('#f00')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  expect(popup.querySelector('[aria-label="highlighter.paintPicker.radial"]')).toBeNull();
  expect(popup.querySelector('[aria-label="highlighter.paintPicker.conic"]')).toBeNull();
  act(() => selectPaintMode(popup, 'linear'));
  expect(popup.querySelector('[aria-label="highlighter.paintPicker.advanced"]')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

it('uses compact design-system selects and steppers for gradient controls', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() => selectPaintMode(popup, 'linear'));
  showAdvanced(popup);

  expect(popup.querySelector('select')).toBeNull();
  expect(popup.querySelectorAll('[data-ui="shared.ui.compact-select"]')).toHaveLength(3);
  expect(
    popup.querySelector('button[aria-label="highlighter.paintPicker.position +"]')
  ).not.toBeNull();
  expect(
    popup
      .querySelector<HTMLInputElement>('input[aria-label="highlighter.paintPicker.angle"]')
      ?.closest('.sniptale-picker-number')
  ).not.toBeNull();

  act(() => root.unmount());
  host.remove();
});

it('keeps the paint popup open when selecting interpolation and repeat options', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() => selectPaintMode(popup, 'linear'));
  showAdvanced(popup);

  const chooseOption = (triggerLabel: string, optionLabel: string) => {
    act(() => popup.querySelector<HTMLButtonElement>(`[aria-label="${triggerLabel}"]`)!.click());
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (button) => button.textContent?.includes(optionLabel)
    )!;
    act(() => {
      option.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      option.click();
    });
    expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(popup);
  };

  chooseOption(
    'highlighter.paintPicker.interpolation',
    'highlighter.paintPicker.interpolationOklch'
  );
  chooseOption('highlighter.paintPicker.repeat', 'highlighter.paintPicker.repeatEnabled');

  act(() => root.unmount());
  host.remove();
});

it('lets an owned compact listbox close itself on Escape before the paint popup', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() => selectPaintMode(popup, 'linear'));
  showAdvanced(popup);
  const trigger = popup.querySelector<HTMLButtonElement>(
    '[aria-label="highlighter.paintPicker.interpolation"]'
  )!;
  trigger.focus();
  act(() => trigger.click());
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();

  act(() =>
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );

  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(popup);
  act(() => root.unmount());
  host.remove();
});

it('keeps gradient templates in a bounded scroll region with compact configure controls', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() =>
    popup
      .querySelector<HTMLButtonElement>('[aria-label="highlighter.paintPicker.presets"]')!
      .click()
  );
  const templates = popup.querySelector<HTMLElement>(
    '[data-ui="shared.ui.paint-selector.templates"]'
  )!;
  act(() =>
    templates
      .querySelector<HTMLButtonElement>('[aria-label="highlighter.paintPicker.templateGrid"]')!
      .click()
  );
  const copy = templates.querySelector<HTMLButtonElement>(
    '[aria-label="highlighter.paintPicker.configureTemplate: Sunset"]'
  )!;
  const scroll = templates.querySelector<HTMLElement>(
    '[data-ui="shared.ui.paint-selector.template-scroll"]'
  )!;
  expect(scroll.className).toContain('overflow-y-auto');
  expect(copy.querySelector('.lucide-settings-2')).not.toBeNull();
  expect(copy.closest('.group')?.className).toContain('h-11');
  expect(templates.querySelector('.lucide-copy')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

it('shows a localized empty state when no compatible gradient templates are enabled', () => {
  gradientPresetState.enabled = false;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() =>
    popup
      .querySelector<HTMLButtonElement>('[aria-label="highlighter.paintPicker.presets"]')!
      .click()
  );

  expect(
    popup.querySelector('[data-ui="shared.ui.paint-selector.templates-empty"]')?.textContent
  ).toBe('highlighter.paintPicker.presetsEmpty');
  act(() => root.unmount());
  host.remove();
});

it('does not expose pointer-opened select options as keyboard-focused controls', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  await act(nextFrame);
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  expect(document.activeElement).toBe(popup);
  act(() => selectPaintMode(popup, 'linear'));
  showAdvanced(popup);
  const trigger = popup.querySelector<HTMLButtonElement>(
    '[aria-label="highlighter.paintPicker.interpolation"]'
  )!;
  act(() => trigger.click());
  await act(nextFrame);
  expect(document.activeElement).toBe(popup);

  act(() => root.unmount());
  host.remove();
});

it('marks eyedropper activity synchronously before native outside events can dismiss the popup', () => {
  vi.stubGlobal(
    'EyeDropper',
    class {
      open() {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        return new Promise<{ sRGBHex: string }>(() => undefined);
      }
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  const eyedropper = popup.querySelector<HTMLButtonElement>(
    '[aria-label="shared.ui.colorSelectorEyedropper"]'
  )!;
  act(() => {
    eyedropper.click();
  });

  expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(popup);
  act(() => root.unmount());
  vi.unstubAllGlobals();
  host.remove();
});

it('uses a compact solid-color layout and shows the palette in the same dialog', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        palette={['#123456', '#abcdef']}
        value={createSolidPaint('#ffffff')}
        onChange={onChange}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const layer = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.layer"]')!;
  const popup = layer.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  expect(layer.style.width).toBe('300px');
  expect(popup.querySelector('[data-ui="shared.ui.paint-selector.presets"]')).toBeNull();
  const paletteColor = popup.querySelector<HTMLButtonElement>('[aria-label="Fill: #123456"]')!;
  act(() => paletteColor.click());
  act(() =>
    Array.from(popup.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'shared.ui.colorSelectorApply')!
      .click()
  );
  expect(onChange).toHaveBeenCalledWith(createSolidPaint('#123456'));
  act(() => root.unmount());
  host.remove();
});

it('cancels preview on repeated trigger, Escape and when disabled while open', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const reset = vi.fn();
  const render = (disabled = false) =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        disabled={disabled}
        value={createSolidPaint('#f00')}
        onChange={vi.fn()}
        onPreviewReset={reset}
      />
    );
  act(() => render());
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const search = document.createElement('input');
  search.type = 'search';
  search.setAttribute('data-picker-local-escape', '');
  document.body.append(search);
  act(() => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  search.remove();
  expect(reset).not.toHaveBeenCalled();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(reset).toHaveBeenCalledOnce();
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  act(() => render(true));
  expect(reset).toHaveBeenCalledTimes(2);
  act(() => render());
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  expect(reset).toHaveBeenCalledTimes(3);
  expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

it('keeps dismissal and focus traversal inside a Shadow DOM paint popup', async () => {
  const host = document.createElement('div');
  const shadowRoot = host.attachShadow({ mode: 'open' });
  const mount = document.createElement('div');
  shadowRoot.append(mount);
  document.body.append(host);
  const root = createRoot(mount);
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#f00')}
        onChange={vi.fn()}
      />
    )
  );
  act(() => mount.querySelector<HTMLButtonElement>('button')!.click());
  await act(nextFrame);
  const popup = shadowRoot.querySelector<HTMLElement>(
    '[data-ui="shared.ui.paint-selector.popup"]'
  )!;
  const mode = popup.querySelector<HTMLButtonElement>(
    'button[aria-label="highlighter.paintPicker.gradient"]'
  )!;
  act(() => {
    mode.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    mode.click();
  });
  expect(shadowRoot.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(popup);
  const colorField = popup.querySelector<HTMLInputElement>('input')!;
  act(() => {
    colorField.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
  });
  expect(shadowRoot.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(popup);
  const focusable = Array.from(
    popup.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled)'
    )
  );
  mode.focus();
  const internalTab = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  act(() => mode.dispatchEvent(internalTab));
  expect(internalTab.defaultPrevented).toBe(false);
  focusable.at(-1)!.focus();
  const wrapForward = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  act(() => focusable.at(-1)!.dispatchEvent(wrapForward));
  expect(wrapForward.defaultPrevented).toBe(true);
  expect(shadowRoot.activeElement).toBe(focusable[0]);
  const wrapBackward = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  act(() => focusable[0]!.dispatchEvent(wrapBackward));
  expect(wrapBackward.defaultPrevented).toBe(true);
  expect(shadowRoot.activeElement).toBe(focusable.at(-1));
  act(() => root.unmount());
  host.remove();
});

it('traps focus in the dialog and restores it to the trigger on close', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#f00')}
        onChange={vi.fn()}
      />
    );
  });
  const trigger = host.querySelector<HTMLButtonElement>('button')!;
  act(() => trigger.click());
  await act(nextFrame);
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  const focusable = Array.from(
    popup.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled)'
    )
  );
  expect(document.activeElement).toBe(popup);
  act(() =>
    popup.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  expect(document.activeElement).toBe(focusable.at(-1));
  focusable.at(-1)!.focus();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
  expect(document.activeElement).toBe(focusable[0]);
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await act(nextFrame);
  expect(document.activeElement).toBe(trigger);
  act(() => root.unmount());
  host.remove();
});

it('changes a newly created gradient without selecting a template', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  act(() =>
    root.render(
      <CompactPaintSelector
        label="Fill"
        title="Fill"
        value={createSolidPaint('#ffffff')}
        onChange={onChange}
      />
    )
  );
  act(() => host.querySelector<HTMLButtonElement>('button')!.click());
  const popup = document.querySelector<HTMLElement>('[data-ui="shared.ui.paint-selector.popup"]')!;
  act(() => selectPaintMode(popup, 'linear'));
  const color = popup.querySelector<HTMLInputElement>(
    'input[aria-label="shared.ui.colorSelectorHex"]'
  )!;
  act(() => changeInput(color, '#123456'));
  act(() =>
    Array.from(popup.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'shared.ui.colorSelectorApply')!
      .click()
  );
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'gradient',
      gradient: expect.objectContaining({
        stops: expect.arrayContaining([expect.objectContaining({ color: '#123456ff' })]),
      }),
    })
  );
  act(() => root.unmount());
  host.remove();
});

it('marks only the solid framed paint value and clears the marker for gradients', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (
    value: ReturnType<typeof createSolidPaint> | ReturnType<typeof createGradientPaint>
  ) =>
    act(() =>
      root.render(
        <InspectorLayout>
          <CompactPaintSelector label="Fill" title="Fill" value={value} onChange={vi.fn()} />
        </InspectorLayout>
      )
    );
  render(createSolidPaint('#00000080'));
  expect(host.querySelector('.sniptale-paint-value')?.hasAttribute('data-framed-color')).toBe(true);
  expect(host.querySelector('.sniptale-framed-color-value')).not.toBeNull();
  let id = 0;
  render(createGradientPaint('#fff', () => String(++id)));
  expect(host.querySelector('.sniptale-paint-value')?.hasAttribute('data-framed-color')).toBe(
    false
  );
  expect(host.querySelector('.sniptale-framed-color-value')).toBeNull();
  root.unmount();
  host.remove();
});
