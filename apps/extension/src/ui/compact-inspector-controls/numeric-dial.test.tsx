// @vitest-environment jsdom

import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { NumericRow, NumericValueField } from './numeric';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(node);
  });
  return container;
}

function setInputValue(field: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function createPointerEvent(type: string, init: PointerEventInit & { pointerType?: string } = {}) {
  const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;
  const event = new PointerEventCtor(type, init);
  Object.defineProperty(event, 'pointerId', { configurable: true, value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', {
    configurable: true,
    value: init.pointerType ?? 'mouse',
  });
  return event;
}

function increaseButton(host: HTMLElement, label: string) {
  const ariaLabel = translate('shared.ui.numericIncrease').replace('{field}', label);
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`);
  if (!button) {
    throw new Error(`numeric increase button missing: ${ariaLabel}`);
  }
  return button;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

it.each([true, false])(
  'cancels an active dial preview on unmount (withCancel=%s)',
  (withCancel) => {
    const onPreviewValue = vi.fn();
    const onCommitValue = vi.fn();
    const onCancelValue = vi.fn();
    const host = mount(
      <NumericRow
        appearance="plain"
        label="Opacity"
        value={40}
        min={0}
        max={100}
        step={1}
        scrub={{ min: 0, max: 100, step: 1 }}
        rangePresentation="field"
        onPreviewValue={onPreviewValue}
        onCommitValue={onCommitValue}
        onCancelValue={withCancel ? onCancelValue : undefined}
      />
    );
    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;

    act(() => slider.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true })));
    act(() => setInputValue(slider, '65'));
    expect(onPreviewValue).toHaveBeenCalledExactlyOnceWith(65);
    expect(onCommitValue).not.toHaveBeenCalled();

    act(() => {
      root?.unmount();
      root = null;
    });

    if (withCancel) {
      expect(onCancelValue).toHaveBeenCalledExactlyOnceWith(40);
      expect(onPreviewValue).toHaveBeenCalledTimes(1);
    } else {
      expect(onPreviewValue.mock.calls).toEqual([[65], [40]]);
    }
    expect(onCommitValue).not.toHaveBeenCalled();
  }
);

it('ignores a second pointer during an active dial drag and cancels back to the original value', () => {
  const onCommitValue = vi.fn();
  const onCancelValue = vi.fn();

  function ControlledDialRow() {
    const [value, setValue] = useState<number | null>(40);
    return (
      <NumericRow
        appearance="plain"
        label="Opacity"
        value={value}
        min={0}
        max={100}
        step={1}
        scrub={{ min: 0, max: 100, step: 1 }}
        rangePresentation="field"
        onPreviewValue={setValue}
        onCancelValue={(origin) => {
          onCancelValue(origin);
          setValue(origin);
        }}
        onCommitValue={(next) => {
          onCommitValue(next);
          setValue(next);
        }}
      />
    );
  }

  const host = mount(<ControlledDialRow />);
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;

  act(() =>
    slider.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
  );
  act(() => setInputValue(slider, '60'));
  expect(slider.value).toBe('60');

  act(() =>
    slider.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 2 }))
  );
  act(() => slider.dispatchEvent(createPointerEvent('pointerup', { bubbles: true, pointerId: 2 })));
  expect(onCommitValue).not.toHaveBeenCalled();
  expect(onCancelValue).not.toHaveBeenCalled();
  expect(slider.value).toBe('60');

  act(() =>
    slider.dispatchEvent(createPointerEvent('pointercancel', { bubbles: true, pointerId: 1 }))
  );
  expect(onCancelValue).toHaveBeenCalledExactlyOnceWith(40);
  expect(onCommitValue).not.toHaveBeenCalled();
  expect(slider.value).toBe('40');
});

it('preserves exact input above the scrub window when max is omitted and marks the row out of scale', () => {
  const onCommitValue = vi.fn();

  function OpenMaxRow() {
    const [value, setValue] = useState(40);
    return (
      <NumericRow
        appearance="plain"
        label="Scale"
        value={value}
        min={0}
        step={1}
        scrub={{ min: 0, max: 100, step: 1 }}
        onPreviewValue={() => undefined}
        onCommitValue={(next) => {
          onCommitValue(next);
          setValue(next);
        }}
      />
    );
  }

  const host = mount(<OpenMaxRow />);
  const row = host.querySelector<HTMLElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-row"]'
  )!;
  const field = host.querySelector<HTMLInputElement>('input[type="text"][aria-label="Scale"]')!;

  act(() => field.focus());
  act(() => setInputValue(field, '150'));
  act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));

  expect(onCommitValue).toHaveBeenCalledExactlyOnceWith(150);
  expect(field.value).toBe('150');
  expect(row.getAttribute('data-out-of-scale')).toBe('true');
});

it('does not emit preview during a mixed dial drag without onCancelValue before commit', () => {
  const onPreviewValue = vi.fn();
  const onCommitValue = vi.fn();
  const host = mount(
    <NumericRow
      appearance="plain"
      label="Opacity"
      value={null}
      min={0}
      max={100}
      step={1}
      scrub={{ min: 0, max: 100, step: 1 }}
      rangePresentation="field"
      onPreviewValue={onPreviewValue}
      onCommitValue={onCommitValue}
    />
  );
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  const field = host.querySelector<HTMLInputElement>('input[type="text"][aria-label="Opacity"]')!;

  act(() =>
    slider.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
  );
  act(() => setInputValue(slider, '60'));
  expect(onPreviewValue).not.toHaveBeenCalled();
  expect(onCommitValue).not.toHaveBeenCalled();

  act(() => slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(onPreviewValue).not.toHaveBeenCalled();
  expect(onCommitValue).not.toHaveBeenCalled();
  expect(field.value).toBe('');

  act(() =>
    slider.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
  );
  act(() => setInputValue(slider, '65'));
  expect(onPreviewValue).not.toHaveBeenCalled();
  expect(onCommitValue).not.toHaveBeenCalled();

  act(() => slider.dispatchEvent(createPointerEvent('pointerup', { bubbles: true, pointerId: 1 })));
  expect(onPreviewValue).not.toHaveBeenCalled();
  expect(onCommitValue).toHaveBeenCalledExactlyOnceWith(65);
});

it('emits a single onChange when releasing a mixed immediate stepper', () => {
  const onChange = vi.fn();
  const host = mount(
    <NumericValueField
      label="Width"
      value={null}
      min={0}
      max={100}
      step={5}
      stepperPlacement="sides"
      onChange={onChange}
    />
  );
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Width"]')!;
  const increase = increaseButton(host, 'Width');

  act(() =>
    increase.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
  );
  expect(field.value).toBe('5');
  expect(onChange).not.toHaveBeenCalled();

  act(() =>
    window.dispatchEvent(createPointerEvent('pointercancel', { bubbles: true, pointerId: 1 }))
  );
  expect(field.value).toBe('');
  expect(onChange).not.toHaveBeenCalled();

  act(() =>
    increase.dispatchEvent(createPointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
  );
  expect(field.value).toBe('5');
  expect(onChange).not.toHaveBeenCalled();

  act(() => window.dispatchEvent(createPointerEvent('pointerup', { bubbles: true, pointerId: 1 })));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(5);
});
