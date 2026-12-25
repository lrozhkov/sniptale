// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { buildSearchableProjectPickerPreviews } from './design-system';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderNode(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<CommandPressScope value={true}>{node}</CommandPressScope>);
  });
}

async function updateInput(input: HTMLInputElement | null | undefined, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

  await act(async () => {
    valueSetter?.call(input, value);
    input?.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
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

describe('buildSearchableProjectPickerPreviews', () => {
  it('builds real interactive sidebar-style previews with search, selection, and local creation', async () => {
    const previews = buildSearchableProjectPickerPreviews('en');

    expect(previews.map((preview) => preview.previewId)).toEqual([
      'shared.ui.searchable-project-picker.default',
      'shared.ui.searchable-project-picker.empty',
    ]);

    renderNode(
      <>
        {previews[0]?.preview}
        {previews[1]?.preview}
      </>
    );

    const defaultFrame = container?.querySelector<HTMLElement>(
      '[data-ui="design-system.searchable-project-picker.default"]'
    );
    const emptyFrame = container?.querySelector<HTMLElement>(
      '[data-ui="design-system.searchable-project-picker.empty"]'
    );

    expect(defaultFrame?.className).toContain('--sniptale-radius-md');
    expect(defaultFrame?.className).toContain('--sniptale-control-edge');
    expect(defaultFrame?.innerHTML).not.toContain('rounded-[24px]');
    expect(defaultFrame?.innerHTML).not.toContain('rounded-[18px]');
    expect(defaultFrame?.innerHTML).not.toContain('rounded-[14px]');

    const defaultRows = () =>
      Array.from(
        defaultFrame?.querySelectorAll<HTMLButtonElement>(
          '[data-ui="design-system.searchable-project-picker.default.project"]'
        ) ?? []
      );
    expect(defaultRows().map((row) => row.textContent?.trim())).toEqual([
      'Team onboarding',
      'Release checklist',
      'Support escalation',
    ]);
    expect(defaultRows()[1]?.getAttribute('aria-pressed')).toBe('true');

    // Real local selection
    act(() => {
      defaultRows()[0]?.click();
    });
    expect(defaultRows()[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(defaultRows()[1]?.getAttribute('aria-pressed')).toBe('false');

    // Real local search & creation
    const defaultInput = defaultFrame?.querySelector<HTMLInputElement>(
      '[data-ui="design-system.searchable-project-picker.default.search-input"]'
    );
    await updateInput(defaultInput, 'Support');
    expect(defaultRows().map((row) => row.textContent?.trim())).toEqual(['Support escalation']);

    await updateInput(defaultInput, '  QA smoke  ');
    const defaultCreate = defaultFrame?.querySelector<HTMLButtonElement>(
      '[data-ui="design-system.searchable-project-picker.default.create-button"]'
    );
    expect(defaultCreate).not.toBeNull();
    act(() => {
      defaultCreate?.click();
    });
    expect(defaultInput?.value).toBe('');
    expect(defaultRows().map((row) => row.textContent?.trim())).toEqual([
      'Team onboarding',
      'Release checklist',
      'Support escalation',
      'QA smoke',
    ]);
    expect(defaultRows()[3]?.getAttribute('aria-pressed')).toBe('true');

    // Empty variant starts empty and supports creating the first project locally
    expect(emptyFrame?.textContent).toContain('No projects yet.');
    const emptyInput = emptyFrame?.querySelector<HTMLInputElement>(
      '[data-ui="design-system.searchable-project-picker.empty.search-input"]'
    );
    await updateInput(emptyInput, 'First scenario');
    const emptyCreate = emptyFrame?.querySelector<HTMLButtonElement>(
      '[data-ui="design-system.searchable-project-picker.empty.create-button"]'
    );
    act(() => {
      emptyCreate?.click();
    });
    const emptyRows = Array.from(
      emptyFrame?.querySelectorAll<HTMLButtonElement>(
        '[data-ui="design-system.searchable-project-picker.empty.project"]'
      ) ?? []
    );
    expect(emptyRows.map((row) => row.textContent?.trim())).toEqual(['First scenario']);
    expect(emptyRows[0]?.getAttribute('aria-pressed')).toBe('true');
  });
});
