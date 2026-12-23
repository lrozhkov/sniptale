// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NumberField } from './number-field';
import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: vi.fn(),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderNumberField(onChange: (value: number) => void, inspector = false, value = 16) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    const field = <NumberField label="Size" value={value} min={10} max={20} onChange={onChange} />;
    root?.render(inspector ? <InspectorLayout>{field}</InspectorLayout> : field);
  });
}

function input() {
  const element = document.querySelector<HTMLInputElement>('[aria-label="Size"]');
  if (!element) {
    throw new Error('Missing size input');
  }
  return element;
}

function change(value: string) {
  const element = input();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

it('uses focused wheel steps with the numeric draft, bounds and retained focus', () => {
  const onChange = vi.fn();
  renderNumberField(onChange);
  act(() => input().focus());
  act(() => change('19'));
  onChange.mockClear();
  const forward = new WheelEvent('wheel', {
    altKey: true,
    bubbles: true,
    cancelable: true,
    deltaY: -1,
  });
  act(() => input().dispatchEvent(forward));
  expect(input().value).toBe('20');
  expect(onChange).toHaveBeenLastCalledWith(20);
  expect(forward.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(input());
  act(() => {
    input().dispatchEvent(
      new WheelEvent('wheel', { altKey: true, bubbles: true, cancelable: true, deltaY: 1 })
    );
    input().dispatchEvent(
      new WheelEvent('wheel', { altKey: true, bubbles: true, cancelable: true, deltaY: 1 })
    );
  });
  expect(input().value).toBe('18');
  expect(onChange.mock.calls).toEqual([[20], [19], [18]]);
});

it('covers number field clamping and keyboard commit behavior', () => {
  const onChange = vi.fn();
  renderNumberField(onChange);

  act(() => change('30'));
  input().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
  input().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));

  expect(onChange).toHaveBeenCalledWith(20);
});

it('covers number field invalid draft recovery and stepper keyboard controls', () => {
  const onChange = vi.fn();
  renderNumberField(onChange);

  act(() => change('bad'));
  act(() => input().dispatchEvent(new FocusEvent('blur', { bubbles: true })));
  const increase = document.querySelector<HTMLButtonElement>(
    '[aria-label="Size editor.compact.increaseAriaSuffix"]'
  );
  const decrease = document.querySelector<HTMLButtonElement>(
    '[aria-label="Size editor.compact.decreaseAriaSuffix"]'
  );
  if (!increase || !decrease) {
    throw new Error('Missing number field stepper buttons');
  }
  // Native button keyboard activation dispatches a click with detail zero.
  act(() => increase.click());
  act(() => decrease.click());

  expect(onChange).toHaveBeenNthCalledWith(1, 17);
  expect(onChange).toHaveBeenNthCalledWith(2, 16);
  expect(input().value).toBe('16');
});

it('selects the complete numeric draft on focus for replacement typing', async () => {
  renderNumberField(vi.fn());
  act(() => input().focus());
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(input().selectionStart).toBe(0);
  expect(input().selectionEnd).toBe(input().value.length);
});

it('keeps the inspector name passive while direct numeric editing and stepping remain available', async () => {
  const onChange = vi.fn();
  renderNumberField(onChange, true);
  const name = [...container!.querySelectorAll('span')].find(
    (node) => node.textContent === 'Size'
  )!;
  act(() => name.click());
  expect(document.activeElement).not.toBe(input());
  expect(onChange).not.toHaveBeenCalled();
  act(() => input().focus());
  expect(document.activeElement).toBe(input());
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(input().selectionStart).toBe(0);
  expect(input().selectionEnd).toBe(input().value.length);
  act(() => change('18'));
  act(() => input().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
  expect(onChange).toHaveBeenLastCalledWith(18);
  const increase = container!.querySelector<HTMLButtonElement>(
    '[aria-label="Size editor.compact.increaseAriaSuffix"]'
  )!;
  increase.setPointerCapture = vi.fn();
  act(() =>
    increase.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
  );
  act(() => increase.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
  expect(input().value).toBe('19');
  expect(onChange).toHaveBeenLastCalledWith(19);
});

it('renders a finite fallback without committing malformed source data on mount', () => {
  const change = vi.fn();
  renderNumberField(change, true, Number.NaN);
  expect(input().value).toBe('0');
  expect(change).not.toHaveBeenCalled();
});
