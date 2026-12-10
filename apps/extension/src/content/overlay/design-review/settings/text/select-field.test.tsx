// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TextSelectField } from './select-field';
import { OverflowHintScope } from '../../../../../ui/compact-inspector-controls/overflow-hint';
import { getFontFamilyOptions } from './options';

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function renderField(onChange = vi.fn()) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);

  act(() => {
    root?.render(
      <OverflowHintScope>
        <TextSelectField
          disabled={false}
          label="Font"
          options={[
            { label: 'Inter', value: 'Inter' },
            { label: 'Arial', value: 'Arial' },
          ]}
          value="Inter"
          onChange={onChange}
        />
      </OverflowHintScope>
    );
  });

  return onChange;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  document.body.replaceChildren();
});

it('commits selected option values through CompactSelect', async () => {
  const onChange = renderField();

  await act(async () => {
    document.querySelector<HTMLButtonElement>('button[aria-label="Font"]')?.click();
  });
  await act(async () => {
    Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="option"]'))
      .find((option) => option.textContent === 'Arial')
      ?.click();
  });

  expect(onChange).toHaveBeenCalledWith('Arial');
});

it('shows chosen font text and only gives a hint when its rendered label is clipped', async () => {
  const callbacks = new Map<Element, ResizeObserverCallback>();
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(element: Element) {
      callbacks.set(element, this.callback);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const render = (value: string) =>
    act(() =>
      root?.render(
        <OverflowHintScope>
          <TextSelectField
            disabled={false}
            label="Font"
            options={getFontFamilyOptions(value)}
            value={value}
            onChange={vi.fn()}
          />
        </OverflowHintScope>
      )
    );
  const metric = (element: HTMLElement, width: number, scroll: number) => {
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: width });
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: scroll });
    act(() => callbacks.get(element)?.([], {} as ResizeObserver));
  };
  try {
    render('arial, sans-serif');
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Font"]')!;
    const label = trigger.querySelector<HTMLElement>('.truncate')!;
    expect(label.textContent).toBe('Arial');
    expect(trigger.hasAttribute('title')).toBe(false);
    metric(label, 100, 50);
    expect(label.hasAttribute('title')).toBe(false);
    metric(label, 20, 50);
    expect(label.title).toBe('Arial');
    metric(label, 100, 50);
    expect(label.hasAttribute('title')).toBe(false);
    render('"Long Custom Family", serif');
    const updated = trigger.querySelector<HTMLElement>('.truncate')!;
    metric(updated, 40, 180);
    expect(updated.title).toBe('Long Custom Family');
    await act(async () => trigger.click());
    const option = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button[role="option"]')
    ).find((button) => button.textContent === 'Long Custom Family')!;
    expect(option.hasAttribute('title')).toBe(false);
    const optionLabel = option.querySelector<HTMLElement>('.truncate')!;
    metric(optionLabel, 200, 150);
    expect(optionLabel.hasAttribute('title')).toBe(false);
    metric(optionLabel, 60, 150);
    expect(optionLabel.title).toBe('Long Custom Family');
  } finally {
    vi.unstubAllGlobals();
  }
});
