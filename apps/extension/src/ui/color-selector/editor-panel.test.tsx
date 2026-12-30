// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ColorEditorPanel } from './editor-panel';

it('is body-only and resynchronizes when the selected stop changes', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const props = {
    formatMode: 'hex' as const,
    eyedropper: {
      eyedropperAvailable: false,
      eyedropperPressed: false,
      handleEyedropperPick: vi.fn(async () => undefined),
    },
    onColorChange: vi.fn(),
    onCycleFormatMode: vi.fn(),
    onSelectTransparent: vi.fn(),
  };
  act(() => root.render(<ColorEditorPanel {...props} color="#111111ff" />));
  expect(host.querySelector('[data-ui="shared.ui.color-selector.editor-panel"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Apply');
  act(() => root.render(<ColorEditorPanel {...props} color="#ff000080" />));
  expect(host.querySelector('input[type="text"]')?.getAttribute('value')).toBe('#FF0000');
  expect(host.querySelector('input[type="number"]')?.getAttribute('value')).toBe('50');
  act(() => root.unmount());
  host.remove();
});

it('keeps the compact variant to the plane and stacked sliders', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ColorEditorPanel
        compact
        color="#12345680"
        formatMode="rgb"
        eyedropper={{
          eyedropperAvailable: true,
          eyedropperPressed: false,
          handleEyedropperPick: async () => undefined,
        }}
        onColorChange={() => undefined}
        onCycleFormatMode={() => undefined}
        onSelectTransparent={() => undefined}
      />
    )
  );
  expect(host.querySelectorAll('input[type="range"]')).toHaveLength(2);
  expect(host.querySelectorAll('input[type="number"]')).toHaveLength(1);
  expect(host.querySelector('[data-ui="shared.ui.color-selector.mode-label-row"]')).toBeNull();
  expect(host.querySelector('.sniptale-color-plane-ring')).not.toBeNull();
  expect(host.querySelectorAll('circle[stroke="#000"]')).toHaveLength(0);
  act(() => root.unmount());
  host.remove();
});

it('checks pasted and typed local HEX before conversion and preserves an unfinished input', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onColorChange = vi.fn();
  const onLocalInputChange = vi.fn();
  try {
    act(() =>
      root.render(
        <ColorEditorPanel
          localOnly
          allowAlpha={false}
          allowTransparent={false}
          formatMode="hex"
          color="#111111"
          eyedropper={{
            eyedropperAvailable: false,
            eyedropperPressed: false,
            handleEyedropperPick: vi.fn(async () => undefined),
          }}
          onColorChange={onColorChange}
          onLocalInputChange={onLocalInputChange}
          onCycleFormatMode={vi.fn()}
          onSelectTransparent={vi.fn()}
        />
      )
    );
    const input = host.querySelector<HTMLInputElement>('input[type="text"]')!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    for (const raw of ['#11223380', '#1234', 'transparent', '112z33', '#123', '#112233\n']) {
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', { value: { getData: () => raw } });
      act(() => {
        input.dispatchEvent(paste);
      });
      expect(onLocalInputChange).toHaveBeenLastCalledWith(raw);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
    }
    expect(onColorChange).not.toHaveBeenCalled();
    act(() => {
      set.call(input, '112233');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(onColorChange).toHaveBeenCalledExactlyOnceWith('#112233');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
