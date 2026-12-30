// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InspectorLayout } from '../../../../../ui/compact-inspector-controls/layout';
import { buildAppearanceThemeOptions } from '../copy';
import { ThemeChips } from './theme-chips';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState() {
  return {
    locale: 'ru',
    preference: 'system',
    resolvedTheme: 'light',
    setPreference: vi.fn(),
    themeOptions: buildAppearanceThemeOptions('ru'),
  };
}

async function renderWithState(state: ReturnType<typeof createState>) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(
      <InspectorLayout>
        <ThemeChips state={state as never} />
      </InspectorLayout>
    );
  });
}

describe('ThemeChips', () => {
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

  it('renders a compact text-only inspector segmented selector with tooltips and forwards changes', async () => {
    const state = createState();

    await renderWithState(state);

    const group = container?.querySelector('[data-ui="shared.ui.compact-inspector.segmented-row"]');
    expect(group).toBeTruthy();
    expect(group?.hasAttribute('data-visible-icons')).toBe(false);
    expect(group?.hasAttribute('data-icon-only')).toBe(false);
    expect(container?.querySelectorAll('svg')).toHaveLength(0);
    expect(container?.textContent).toContain(state.themeOptions[0].label);
    expect(container?.textContent).toContain(state.themeOptions[1].label);
    expect(container?.textContent).toContain(state.themeOptions[2].label);
    const buttons = [...(group?.querySelectorAll('button') ?? [])];
    expect(buttons.map((button) => button.textContent)).toEqual(
      state.themeOptions.map((option) => option.label)
    );
    for (const [index, button] of buttons.entries()) {
      const hint = document.getElementById(button.getAttribute('aria-describedby') ?? '');
      expect(hint?.hidden).toBe(true);
      expect(hint?.textContent).toBe(state.themeOptions[index]!.description);
    }
    expect(buttons.map((button) => button.getAttribute('title'))).toEqual(
      state.themeOptions.map((option) => option.description)
    );
    expect(container?.querySelector('[aria-pressed="true"]')?.textContent).toContain(
      state.themeOptions[0].label
    );

    const lightButton = container?.querySelector('button:nth-of-type(2)') as HTMLButtonElement;
    expect(lightButton).toBeTruthy();

    await act(async () => {
      lightButton.click();
    });

    expect(state.setPreference).toHaveBeenCalledWith('light');
  });
});
