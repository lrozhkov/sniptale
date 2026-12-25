// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { PresetList, PresetRow } from './list';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderPresetRow(onApply = vi.fn(), onParentPointerDown = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <div onPointerDown={onParentPointerDown}>
        <PresetRow
          item={{
            id: 'line-2',
            label: 'Линия 2',
            selected: false,
            supplement: <span data-supplement="true">Review</span>,
            onApply,
          }}
        />
      </div>
    );
  });

  return { onApply, onParentPointerDown };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

it('applies a template row without leaking pointer ownership to parent popovers', () => {
  const { onApply, onParentPointerDown } = renderPresetRow();
  const row = container?.querySelector<HTMLButtonElement>('[data-editor-template-card="line-2"]');
  const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;
  expect(row?.querySelector('[data-supplement="true"]')?.textContent).toBe('Review');

  act(() => {
    row?.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true }));
    row?.click();
  });

  expect(onParentPointerDown).not.toHaveBeenCalled();
  expect(onApply).toHaveBeenCalledOnce();
});

it('renders grouped preset rows with canonical tokens, empty fallback, and save action', () => {
  const onSave = vi.fn();
  const onApply = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <PresetList
        emptyLabel="No presets"
        saveLabel="Save preset"
        onSave={onSave}
        groups={[
          {
            id: 'system',
            label: 'System',
            templates: [
              {
                id: 'thin',
                label: 'Thin line',
                preview: <svg data-preview="thin" />,
                selected: true,
                system: true,
                onApply,
              },
            ],
          },
          { id: 'empty', label: 'Hidden', templates: [] },
        ]}
      />
    );
  });

  const row = container.querySelector<HTMLButtonElement>('[data-preset-row="thin"]');
  expect(row?.className).toContain('min-h-[var(--sniptale-control-height)]');
  expect(row?.className).toContain('rounded-[var(--sniptale-control-radius)]');
  expect(row?.className).toContain('bg-[color:var(--sniptale-color-field-selected)]');
  expect(row?.querySelector('[data-preview="thin"]')).not.toBeNull();
  expect(container.textContent).not.toContain('Hidden');

  const saveButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.includes('Save preset')
  );
  expect(saveButton?.className).toContain('min-h-[var(--sniptale-control-height)]');
  act(() => {
    saveButton?.click();
  });
  expect(onSave).toHaveBeenCalledOnce();

  act(() => {
    root?.render(
      <PresetList
        emptyLabel="No presets"
        groups={[{ id: 'empty', label: 'Empty', templates: [] }]}
      />
    );
  });
  expect(container.textContent).toContain('No presets');
  expect(container.innerHTML).toContain('rounded-[var(--sniptale-radius-md)]');
});
