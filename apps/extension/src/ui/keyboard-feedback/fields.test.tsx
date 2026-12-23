// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { KeyboardFeedbackFields } from './fields';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { translate } from '../../platform/i18n';
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it('emits one partial display patch and preserves disabled controlled values', () => {
  const change = vi.fn();
  const render = (disabled: boolean) =>
    act(() =>
      root.render(
        <KeyboardFeedbackFields
          values={[REVIEW_KEY_DEFAULT]}
          part="display"
          disabled={disabled}
          onChange={change}
        />
      )
    );
  render(false);
  const off = host.querySelector<HTMLButtonElement>('button[role="radio"][data-effect="off"]')!;
  const fade = host.querySelector<HTMLButtonElement>('button[role="radio"][data-effect="fade"]')!;
  expect(off.getAttribute('aria-checked')).toBe('true');
  expect(fade.getAttribute('aria-checked')).toBe('false');
  expect(fade.querySelector('.sniptale-example-choice-label')?.textContent).toBe(
    'gallery.videoReview.key_fade'
  );
  act(() => fade.click());
  expect(change).toHaveBeenLastCalledWith({ enabled: true, style: { entrance: 'fade' } });
  expect(REVIEW_KEY_DEFAULT.enabled).toBe(false);
  render(true);
  change.mockClear();
  act(() => fade.click());
  expect(change).not.toHaveBeenCalled();
});
it('retains all three font families and changes only the selected style property', () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <KeyboardFeedbackFields
        values={[{ ...REVIEW_KEY_DEFAULT, enabled: true }]}
        part="appearance"
        onChange={change}
      />
    )
  );
  const mono = [...host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(
    (button) => button.textContent === 'videoEditor.sidebar.keyMono'
  )!;
  act(() => mono.click());
  expect(change).toHaveBeenLastCalledWith({ style: { fontFamily: 'monospace' } });
  expect(
    host.querySelector('input[aria-label="videoEditor.sidebar.actionOpacity"]')
  ).not.toBeNull();
  for (const key of ['fontSize', 'cornerRadius'] as const) {
    const label = `gallery.videoReview.key_${key}`;
    const field = host.querySelector(`input[aria-label="${label}"]`)!;
    const row = field.closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')!;
    expect(row.querySelector('input[type="range"]')).toBeNull();
    const increaseLabel = translate('shared.ui.numericIncrease').replace('{field}', label);
    const decreaseLabel = translate('shared.ui.numericDecrease').replace('{field}', label);
    expect(row.querySelector(`button[aria-label="${increaseLabel}"]`)).not.toBeNull();
    expect(row.querySelector(`button[aria-label="${decreaseLabel}"]`)).not.toBeNull();
  }
});

it('renders one mixed display status for a batch with different enabled values', () => {
  act(() =>
    root.render(
      <KeyboardFeedbackFields
        values={[REVIEW_KEY_DEFAULT, { ...REVIEW_KEY_DEFAULT, enabled: true }]}
        part="display"
        onChange={() => {}}
      />
    )
  );
  expect(
    [...host.querySelectorAll('p')].filter(
      (node) => node.textContent === 'gallery.videoReview.clickMixed'
    )
  ).toHaveLength(1);
});
