// @vitest-environment jsdom

import { InspectorLayout } from '../../compact-inspector-controls/layout';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => {
    if (key === 'shared.ui.numericIncrease') return '{field} increase';
    if (key === 'shared.ui.numericDecrease') return '{field} decrease';
    return key;
  },
}));

vi.mock('../../color-selector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../color-selector')>()),
  CompactColorSelector: ({
    label,
    onChange,
    value,
  }: {
    label: string;
    onChange: (value: string) => void;
    value: string;
  }) => (
    <button type="button" data-testid="compact-color-selector" onClick={() => onChange('#123456')}>
      {label}:{value}
    </button>
  ),
}));

vi.mock('./fill-paint-field', () => ({
  HighlighterFillPaintField: ({
    label,
    onChange,
  }: {
    label: string;
    onChange: (value: unknown) => void;
  }) => (
    <button
      type="button"
      data-testid="compact-paint-selector"
      onClick={() => onChange({ kind: 'solid', color: '#123456ff' })}
    >
      {label}
    </button>
  ),
  HighlighterFillSurfaceField: ({
    label,
    onChange,
  }: {
    label: string;
    onChange: (value: unknown) => void;
  }) => (
    <button
      type="button"
      data-testid="surface-selector"
      onClick={() =>
        onChange({
          customCss: '[card] box-shadow: none;',
          fillPaint: { kind: 'solid', color: '#123456ff' },
          inheritCustomCss: true,
        })
      }
    >
      {label}
    </button>
  ),
}));

import { BorderPresetEditorFields } from '.';
import { BorderStyleInspector } from './inspector';
import { createBaseState, type BorderPresetEditorTestState } from '../content.test-support';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function setInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function setNumericInputValue(element: HTMLInputElement, value: string) {
  element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  setInputValue(element, value);
  element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
}

function createState(overrides: Partial<BorderPresetEditorTestState> = {}) {
  return {
    ...createBaseState(),
    radius: 6,
    ...overrides,
  };
}

async function renderFields(
  state: ReturnType<typeof createState>,
  tagAssignment?: React.ReactNode
) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<BorderPresetEditorFields state={state} tagAssignment={tagAssignment} />);
  });
}

function queryFieldElements() {
  const colorSelectors = Array.from(
    container?.querySelectorAll<HTMLButtonElement>('[data-testid="compact-color-selector"]') ?? []
  );

  return {
    colorSelectors,
    nameInput: container?.querySelector('input[type="text"]') as HTMLInputElement,
    paddingInputs: Array.from(
      container?.querySelectorAll<HTMLInputElement>('[data-padding-side] input') ?? []
    ),
    resizeHandle: container?.querySelector('div[style*="ns-resize"]') as HTMLDivElement,
    styleSelect: container?.querySelector<HTMLButtonElement>(
      '[role="group"][aria-label="highlighter.editor.styleLabel"] button[title="highlighter.editor.styleDashed"]'
    ),
    textarea: container?.querySelector('textarea') as HTMLTextAreaElement,
  };
}

function getNumericInput(label: string) {
  const input = container?.querySelector<HTMLInputElement>(
    `input[type="text"][aria-label="${label}"]`
  );
  if (!input) throw new Error(`Missing numeric input: ${label}`);
  return input;
}

function selectCategory(label: string) {
  const button = container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Missing inspector category: ${label}`);
  act(() => button.click());
}

async function interactWithFields(state: ReturnType<typeof createBaseState>) {
  await act(async () => {
    const { colorSelectors, nameInput, styleSelect } = queryFieldElements();
    setInputValue(nameInput, 'Updated preset');
    colorSelectors[0]?.click();
    const widthInput = getNumericInput('highlighter.editor.widthLabel');
    setNumericInputValue(widthInput, '7');
    styleSelect?.click();
  });
  await act(async () => {
    const dashedOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === 'highlighter.editor.styleDashed'
    );
    dashedOption?.click();
  });

  expect(container?.textContent).not.toContain('highlighter.editor.noFill');
  await act(async () => {
    container?.querySelector<HTMLButtonElement>('[data-testid="surface-selector"]')?.click();
  });

  await act(async () => {
    container
      ?.querySelector<HTMLElement>('[data-ui="highlighter.editor.padding-spoiler"] > summary')
      ?.click();
  });
  await act(async () => {
    container?.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click();
  });
  await act(async () => {
    const { paddingInputs } = queryFieldElements();
    const leftPadding = container?.querySelector<HTMLInputElement>(
      '[data-padding-side="left"] input'
    );
    paddingInputs[0]?.focus();
    setInputValue(paddingInputs[0] as HTMLInputElement, '11');
    paddingInputs[0]?.blur();
    leftPadding?.focus();
    setInputValue(leftPadding as HTMLInputElement, '14');
    leftPadding?.blur();
    const radiusInput = getNumericInput('highlighter.editor.radiusLabel');
    setNumericInputValue(radiusInput, '8');
  });

  await act(async () => {
    container
      ?.querySelector<HTMLElement>('[data-ui="highlighter.editor.shadow-spoiler"] > summary')
      ?.click();
  });
  act(() => {
    container
      ?.querySelector<HTMLButtonElement>(
        'button.field-action[aria-label="highlighter.editor.shadowLabel"]'
      )
      ?.click();
  });
  await act(async () => {
    const shadowInput = getNumericInput('highlighter.editor.shadowLabel');
    setInputValue(shadowInput, '100');
  });
  act(() => {
    getNumericInput('highlighter.editor.shadowLabel').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
  });

  selectCategory('highlighter.editor.behaviorSection');
  await act(async () => {
    container
      ?.querySelector<HTMLButtonElement>('[data-ui="highlighter.editor.capture-hide-frame"] button')
      ?.click();
  });

  selectCategory('highlighter.editor.cssSection');
  await act(async () => {
    const { resizeHandle, textarea } = queryFieldElements();
    setInputValue(textarea, 'border-color: blue;');
    resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });

  expect(state.setName).toHaveBeenCalledWith('Updated preset');
  expect(state.setColor).toHaveBeenCalledWith('#123456');
  expect(state.setFillPaint).toHaveBeenCalledWith({ kind: 'solid', color: '#123456ff' });
  expect(state.setCustomCss).toHaveBeenCalledWith('border-color: blue;');
  const paddingUpdates = vi
    .mocked(state.setPadding)
    .mock.calls.map(([update]) => (typeof update === 'function' ? update(state.padding) : update));
  expect(paddingUpdates).toContainEqual({ ...state.padding, top: 11 });
  expect(paddingUpdates).toContainEqual({ ...state.padding, left: 14 });
  expect(state.setStyle).toHaveBeenCalledWith('dashed');
  expect(state.setShadow).toHaveBeenCalledWith(100);
  expect(state.setEffects).toHaveBeenCalledWith(
    expect.objectContaining({ capture: { hideFrame: true } })
  );
  expect(state.handleResizeStart).toHaveBeenCalledOnce();
  expect(state.setWidth).toHaveBeenCalledWith(7);
  expect(state.setRadius).toHaveBeenCalledWith(8);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('BorderPresetEditorFields', () => {
  it('places tag assignment immediately after the preset name', async () => {
    await renderFields(createState(), <div data-testid="tag-assignment">tags</div>);

    const nameInput = queryFieldElements().nameInput;
    const assignment = container?.querySelector('[data-testid="tag-assignment"]');
    expect(nameInput.compareDocumentPosition(assignment as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('renders preview, toggles style and shadow, and wires every editable field', async () => {
    const state = createState();

    await renderFields(state);

    expect(container?.textContent).toContain('highlighter.editor.previewLabel');
    expect(container?.textContent).toContain('highlighter.editor.nameLabel');
    expect(container?.textContent).toContain('highlighter.editor.previewSampleText');
    expect(container?.textContent).not.toContain('highlighter.editor.opacityLabel');
    expect(container?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(
      container?.querySelector('[data-ui="shared.categorized-inspector.section-heading"]')
    ).toBeNull();
    expect(container?.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(
      container?.querySelector('[role="group"][aria-label="highlighter.editor.styleLabel"]')
    ).not.toBeNull();
    const widthRadiusPair = container?.querySelector<HTMLElement>(
      '[data-ui="highlighter.editor.width-radius-pair"]'
    );
    expect(widthRadiusPair).not.toBeNull();
    expect(
      widthRadiusPair?.querySelector('button[aria-label="highlighter.editor.widthLabel increase"]')
    ).not.toBeNull();
    expect(
      widthRadiusPair?.querySelector('button[aria-label="highlighter.editor.radiusLabel increase"]')
    ).not.toBeNull();
    expect(widthRadiusPair?.querySelector('input[type="range"]')).toBeNull();
    expect(
      container?.querySelector(
        '[data-ui="highlighter.editor.padding-spoiler"] .sniptale-disclosure-value'
      )?.textContent
    ).toBe('2 px');
    expect(
      container?.querySelector(
        '[data-ui="highlighter.editor.shadow-spoiler"] .sniptale-disclosure-value'
      )?.textContent
    ).toBe('highlighter.editor.shadowNone');

    await interactWithFields(state);
  });

  it('hides the effects tab in popover mode to avoid duplicating blur/focus controls', async () => {
    const state = createState();
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    await act(async () => {
      root?.render(
        <BorderStyleInspector
          cssDraft=""
          cssError={null}
          mode="popover"
          onChange={vi.fn()}
          onCssDraftChange={vi.fn()}
          style={state}
        />
      );
    });
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((tab) =>
      tab.getAttribute('aria-label')
    );
    expect(tabs).toEqual([
      'highlighter.editor.appearanceSection',
      'highlighter.editor.behaviorSection',
      'highlighter.editor.cssSection',
    ]);
  });

  it('shows css validation feedback when an error is present', async () => {
    await renderFields(createState({ cssError: 'invalid-css' }));
    selectCategory('highlighter.editor.cssSection');

    expect(container?.textContent).toContain('invalid-css');
    expect(container?.querySelector('.border-2')).toBeTruthy();
  });

  it('lets the inline manual CSS field grow without the preset-editor resize owner', async () => {
    const state = createState();
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    await act(async () => {
      root?.render(
        <BorderStyleInspector
          cssDraft=""
          cssError={null}
          onChange={vi.fn()}
          onCssDraftChange={vi.fn()}
          style={state}
        />
      );
    });

    selectCategory('highlighter.editor.cssSection');
    const textarea = container.querySelector('textarea');
    expect(textarea?.className).toContain('resize-y');
    expect(textarea?.rows).toBe(5);
    expect(container.querySelector('div[style*="ns-resize"]')).toBeNull();
  });

  it('uses the same supported blur types as the frame menu', async () => {
    const state = createState();
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    await act(async () => {
      root?.render(
        <BorderStyleInspector
          cssDraft=""
          cssError={null}
          mode="preset-editor"
          onChange={vi.fn()}
          onCssDraftChange={vi.fn()}
          style={state}
        />
      );
    });

    selectCategory('highlighter.editor.effectsSection');
    const blurTypeSelect = container.querySelector<HTMLButtonElement>(
      '[aria-label="highlighter.editor.blurTypeLabel"]'
    );
    act(() => blurTypeSelect?.click());
    const options = [
      ...container.querySelectorAll<HTMLElement>(
        '[role="group"][aria-label="highlighter.editor.blurTypeLabel"] button'
      ),
    ].map((option) => option.textContent);

    expect(options).toEqual([
      'highlighter.editor.blurTypeGaussian',
      'highlighter.editor.blurTypeDistortion',
      'highlighter.editor.blurTypeSolid',
    ]);
  });

  it('writes linked comment and numbering template identifiers through the behavior section', async () => {
    const state = createState();
    const onChange = vi.fn();
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    await act(async () => {
      root?.render(
        <BorderStyleInspector
          cssDraft=""
          cssError={null}
          linkedTemplateOptions={{
            callouts: [{ label: 'Linked comment', value: 'callout-1' }],
            stepBadges: [{ label: 'Linked number', value: 'badge-1' }],
          }}
          onChange={onChange}
          onCssDraftChange={vi.fn()}
          style={state}
        />
      );
    });

    selectCategory('highlighter.editor.behaviorSection');
    expect(
      container?.querySelector(
        '[data-ui="highlighter.editor.linked-templates-spoiler"] .sniptale-disclosure-value'
      )?.textContent
    ).toBe('highlighter.editor.linkedTemplateNone');
    await act(async () => {
      container
        ?.querySelector<HTMLElement>(
          '[data-ui="highlighter.editor.linked-templates-spoiler"] > summary'
        )
        ?.click();
    });
    act(() => {
      container
        ?.querySelector<HTMLButtonElement>(
          '[aria-label="highlighter.editor.linkedCalloutTemplateLabel"]'
        )
        ?.click();
    });
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (candidate) => candidate.textContent === 'Linked comment'
    );
    await act(async () => {
      option?.click();
      await Promise.resolve();
    });

    expect(onChange).toHaveBeenCalledWith({
      effects: expect.objectContaining({
        linkedTemplates: { calloutPresetId: 'callout-1', stepBadgePresetId: null },
      }),
    });
  });
});

it('clears the border preset name through the existing state callback', async () => {
  const state = createState();
  await renderFields(state);
  await act(async () =>
    root?.render(
      <CommandPressScope value={true}>
        <InspectorLayout>
          <BorderPresetEditorFields state={state} />
        </InspectorLayout>
      </CommandPressScope>
    )
  );
  const name = container!.querySelector<HTMLInputElement>(
    'input[aria-label="highlighter.editor.nameLabel"]'
  )!;
  expect(name).not.toBeNull();
  const clear = name.parentElement!.querySelector<HTMLButtonElement>('.sniptale-field-clear')!;
  expect(clear).not.toBeNull();
  await act(async () => clear.click());
  expect(state.setName).toHaveBeenCalledWith('');
  expect(document.activeElement).toBe(name);
  expect(state.setWidth).not.toHaveBeenCalled();
});
