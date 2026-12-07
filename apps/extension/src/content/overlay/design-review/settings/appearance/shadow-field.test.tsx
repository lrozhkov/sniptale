// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { translate } from '../../../../../platform/i18n';
import { ShadowField } from './shadow-field';

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function renderField(value: string, onChange = vi.fn()) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);

  act(() => {
    root?.render(<ShadowField disabled={false} label="Shadow" value={value} onChange={onChange} />);
  });

  return onChange;
}

function changeInput(label: string, value: string, commit = true) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event('input', { bubbles: true }));
    if (commit) input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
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

it('commits offset edits as a serialized box-shadow value', () => {
  const onChange = renderField('0px 8px 18px 0px rgba(0, 0, 0, 0.2)');

  changeInput(translate('content.designReview.shadowOffsetX'), '4');

  expect(onChange).toHaveBeenCalledWith('4px 8px 18px 0px rgba(0, 0, 0, 0.2)');
});

it('allows switching the structured shadow off', async () => {
  const onChange = renderField('0px 8px 18px 0px rgba(0, 0, 0, 0.2)');

  await act(async () => {
    document.querySelector<HTMLButtonElement>('button[aria-label="Shadow"]')?.click();
  });
  await act(async () => {
    document
      .querySelector<HTMLButtonElement>(
        `button[role="option"][title="${translate('content.designReview.optionNone')}"]`
      )
      ?.click();
  });

  expect(onChange).toHaveBeenCalledWith('none');
});

it('steps focused shadow offsets through serialization without clamping negative lengths', () => {
  const onChange = renderField('0px 8px 18px 0px rgba(0, 0, 0, 0.2)');
  const input = document.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('content.designReview.shadowOffsetX')}"]`
  )!;
  input.focus();
  const wheel = new WheelEvent('wheel', {
    altKey: true,
    deltaY: 20,
    bubbles: true,
    cancelable: true,
  });
  act(() => input.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(true);
  expect(onChange).toHaveBeenCalledWith('-1px 8px 18px 0px rgba(0, 0, 0, 0.2)');
  expect(document.activeElement).toBe(input);
});

it('retains the shadow parser numeric domain when stepping exponential offsets', () => {
  const onChange = renderField('1e3px 8px 18px 0px #000000');
  const input = document.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('content.designReview.shadowOffsetX')}"]`
  )!;
  input.focus();
  act(() =>
    input.dispatchEvent(
      new WheelEvent('wheel', {
        altKey: true,
        deltaY: -20,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  expect(onChange).toHaveBeenCalledWith('1001px 8px 18px 0px #000000');
});

it('renders visible sub-control labels, steps via shared NumericStepper, and propagates disabled state', () => {
  const onChange = renderField('0px 8px 18px 0px rgba(0, 0, 0, 0.2)');
  const subControls = document.querySelector(
    '[data-ui="content.design-review.shadow-sub-controls"]'
  );
  expect(subControls?.textContent).toContain(translate('content.designReview.shadowOffsetX'));
  expect(subControls?.textContent).toContain(translate('content.designReview.shadowOffsetY'));
  expect(subControls?.textContent).toContain(translate('content.designReview.shadowBlur'));
  expect(subControls?.textContent).toContain(translate('content.designReview.shadowSpread'));
  expect(subControls?.textContent).toContain(translate('content.designReview.shadowColor'));
  expect(
    subControls?.querySelectorAll('[data-ui="shared.ui.compact-inspector.numeric-stepper"]')
  ).toHaveLength(4);

  const blurLabel = translate('content.designReview.shadowBlur');
  const increaseLabel = translate('editor.compact.increaseAriaSuffix');
  const incBlur = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${blurLabel} ${increaseLabel}"]`
  )!;
  act(() => incBlur.click());
  expect(onChange).toHaveBeenLastCalledWith('0px 8px 19px 0px rgba(0, 0, 0, 0.2)');

  act(() => {
    root?.render(
      <ShadowField
        disabled
        label="Shadow"
        value="0px 8px 18px 0px rgba(0, 0, 0, 0.2)"
        onChange={onChange}
      />
    );
  });
  const pickerButton = document.querySelector<HTMLButtonElement>(
    '[data-ui="shared.ui.color-selector.picker-trigger"]'
  );
  expect(pickerButton?.disabled).toBe(true);
});

it('keeps custom shadow controls hidden until explicit replacement', async () => {
  const onChange = renderField('inset 1px 2px 3px #000000, 2px 3px 4px #ffffff');
  expect(
    document.querySelector('[data-ui="content.design-review.shadow-sub-controls"]')
  ).toBeNull();
  expect(document.querySelector('button[aria-label="Shadow"]')?.textContent).toContain(
    translate('content.designReview.shadowCustom')
  );
  expect(onChange).not.toHaveBeenCalled();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Shadow"]')?.click()
  );
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        `button[role="option"][title="${translate('content.designReview.shadowEnabled')}"]`
      )
      ?.click()
  );
  expect(onChange).toHaveBeenCalledOnce();
});

it('keeps blur nonnegative while allowing negative offsets and spread', () => {
  const onChange = renderField('0px -2px 0px -1px #000000');
  const blur = document.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('content.designReview.shadowBlur')}"]`
  )!;
  expect(
    blur
      .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
      ?.querySelector('button')?.disabled
  ).toBe(true);
  changeInput(translate('content.designReview.shadowBlur'), '-5');
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps signed fractional drafts until the user commits', () => {
  const onChange = renderField('rgba(0, 0, 0, 0.2) 0px 8px 18px 0px');
  const label = translate('content.designReview.shadowOffsetX');
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  for (const value of ['-', '-2', '-2.', '-2.5']) {
    changeInput(label, value, false);
    expect(input.value).toBe(value);
    expect(onChange).not.toHaveBeenCalled();
  }
  changeInput(label, '-2.5');
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenCalledWith('-2.5px 8px 18px 0px rgba(0, 0, 0, 0.2)');
});
