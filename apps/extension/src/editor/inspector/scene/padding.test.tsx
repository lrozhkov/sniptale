// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_EDITOR_FRAME_SETTINGS } from '../../../features/editor/document/constants';
import type { EditorFrameSettings } from '../../../features/editor/document/types';
import { FramePaddingSection } from './padding';

let container: HTMLDivElement;
let root: Root;
let current = DEFAULT_EDITOR_FRAME_SETTINGS;
let setExternalFrame: (next: EditorFrameSettings) => void = () => undefined;

function Harness() {
  const [frame, setFrame] = useState(DEFAULT_EDITOR_FRAME_SETTINGS);
  current = frame;
  setExternalFrame = setFrame;
  return <FramePaddingSection frameDraft={frame} setFrameDraft={setFrame} />;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function enterValue(value: string, inputIndex = 0) {
  const field = container.querySelectorAll<HTMLInputElement>('input[type="text"]')[inputIndex]!;
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
}

it('uses a shared compact 0–4096 px stepper without any slider in normal or hover state', async () => {
  expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);
  expect(container.querySelector('[data-ui="editor.frame.padding-slider"]')).toBeNull();

  const field = container.querySelector<HTMLElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
  )!;
  expect(field.dataset['density']).toBe('compact');
  expect(field.dataset['stepperPlacement']).toBe('sides');
  expect(field.dataset['focusAppearance']).toBe('accent-box');
  expect(
    field.querySelectorAll('[data-ui="shared.ui.compact-inspector.numeric-stepper"] button')
  ).toHaveLength(2);

  const row = container.querySelector<HTMLElement>('[data-padding-hover="all"]')!;
  const input = field.querySelector<HTMLInputElement>('input[type="text"]')!;
  await act(async () => {
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    input.focus();
  });
  expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);

  await enterValue('1024');
  expect(current).toMatchObject({
    paddingTop: 1024,
    paddingRight: 1024,
    paddingBottom: 1024,
    paddingLeft: 1024,
  });
  await enterValue('-10');
  expect(current.paddingTop).toBe(0);
  await enterValue('9000');
  expect(current.paddingTop).toBe(4096);
  await enterValue('invalid');
  expect(current.paddingTop).toBe(4096);
});

it('supports axis linking and four independent compact steppers with centered split link buttons', async () => {
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click()
  );
  expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);
  expect(
    container.querySelectorAll(
      '[data-ui="shared.ui.compact-inspector.numeric-value-field"][data-density="compact"]'
    )
  ).toHaveLength(2);

  await enterValue('48', 0);
  expect(current).toMatchObject({
    paddingTop: 48,
    paddingBottom: 48,
    paddingLeft: 32,
    paddingRight: 32,
  });

  for (const axis of ['vertical', 'horizontal'] as const) {
    await act(async () =>
      container.querySelector<HTMLButtonElement>(`[data-padding-link="${axis}"]`)?.click()
    );
    const axisGroup = container.querySelector(`[data-padding-axis="${axis}"]`)!;
    const axisLink = axisGroup.querySelector(`[data-padding-axis-link="${axis}"]`);
    expect(axisLink?.querySelector(`[data-padding-link="${axis}"]`)).not.toBeNull();
    expect(axisLink?.className).toContain('items-center');
  }

  const steppers = container.querySelectorAll<HTMLElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
  );
  expect(steppers).toHaveLength(4);
  for (const stepper of steppers) {
    expect(stepper.dataset['density']).toBe('compact');
    expect(stepper.dataset['stepperPlacement']).toBe('sides');
  }
  expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);

  const topHover = container.querySelector<HTMLElement>('[data-padding-hover="top"]');
  expect(topHover).not.toBeNull();
  await act(async () => {
    topHover?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  });
  expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);

  await enterValue('75', 0);
  expect(current).toMatchObject({
    paddingTop: 75,
    paddingBottom: 48,
    paddingLeft: 32,
    paddingRight: 32,
  });
});

it('supports keyboard stepping and Escape cancellation on compact padding steppers', async () => {
  const input = container.querySelector<HTMLInputElement>('input[type="text"]')!;
  await act(async () => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  });
  expect(current).toMatchObject({
    paddingTop: 33,
    paddingRight: 33,
    paddingBottom: 33,
    paddingLeft: 33,
  });

  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '120');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(current.paddingTop).toBe(33);
  expect(input.value).toBe('33');
});

for (const split of [false, true]) {
  it(`previews, commits once, and cancels ${split ? 'independent' : 'linked'} padding via stepper hold`, async () => {
    const commit = vi.fn();
    const preview = vi.fn();
    function LiveHarness() {
      const [frame, setFrame] = useState(DEFAULT_EDITOR_FRAME_SETTINGS);
      current = frame;
      return (
        <FramePaddingSection
          frameDraft={frame}
          previewFrameDraft={(update) => {
            preview();
            setFrame(update);
          }}
          setFrameDraft={(update) => {
            commit();
            setFrame(update);
          }}
        />
      );
    }
    await act(async () => root.render(<LiveHarness />));
    if (split) {
      for (const name of ['all', 'vertical', 'horizontal']) {
        await act(async () =>
          container.querySelector<HTMLButtonElement>(`[data-padding-link="${name}"]`)?.click()
        );
      }
    }

    const increase = container.querySelectorAll<HTMLButtonElement>(
      '[data-ui="shared.ui.compact-inspector.numeric-stepper"] button'
    )[1]!;

    await act(async () => {
      increase.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    expect(current).toMatchObject(
      split
        ? { paddingTop: 33, paddingBottom: 32, paddingLeft: 32, paddingRight: 32 }
        : { paddingTop: 33, paddingBottom: 33, paddingLeft: 33, paddingRight: 33 }
    );

    await act(async () => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(commit).toHaveBeenCalledTimes(1);

    await act(async () => {
      increase.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    expect(current.paddingTop).toBe(34);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(current).toMatchObject(
      split
        ? { paddingTop: 33, paddingBottom: 32, paddingLeft: 32, paddingRight: 32 }
        : { paddingTop: 33, paddingBottom: 33, paddingLeft: 33, paddingRight: 33 }
    );
  });
}

it('reconciles link state when history restores external padding values', async () => {
  await act(async () =>
    setExternalFrame({
      ...DEFAULT_EDITOR_FRAME_SETTINGS,
      paddingTop: 10,
      paddingBottom: 20,
      paddingLeft: 30,
      paddingRight: 40,
    })
  );
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  expect(container.querySelectorAll('input[type="text"]')).toHaveLength(4);

  await act(async () => setExternalFrame(DEFAULT_EDITOR_FRAME_SETTINGS));
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(container.querySelectorAll('input[type="text"]')).toHaveLength(1);
});
