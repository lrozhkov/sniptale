// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { StateChoiceField } from './state-choice';

it('moves focus with the choice and ignores disabled and repeated selections', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const onChange = vi.fn();
  const render = (value: boolean, disabled = false) =>
    act(() => {
      root.render(
        <StateChoiceField
          label="Audio"
          labels={['Muted', 'Audible']}
          value={value}
          onChange={onChange}
          disabled={disabled}
        />
      );
    });
  try {
    render(false);
    const [off, on] = host.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    off!.click();
    expect(onChange).not.toHaveBeenCalled();
    off!.focus();
    off!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onChange).toHaveBeenCalledWith(true);
    render(true);
    expect(document.activeElement).toBe(on);
    expect(on!.getAttribute('aria-checked')).toBe('true');
    render(true, true);
    off!.click();
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
