// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompactInlineSpoiler } from './compact-spoiler';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('CompactInlineSpoiler', () => {
  it('renders a single-row inline-summary disclosure and toggles cleanly', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const onOpenChange = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <CompactInlineSpoiler label="Shadow" onOpenChange={onOpenChange} separated summary="12 px">
          <div data-testid="spoiler-content">Controls</div>
        </CompactInlineSpoiler>
      )
    );

    const details = host.querySelector<HTMLDetailsElement>('details')!;
    expect(details.getAttribute('data-summary-layout')).toBe('inline');
    expect(details.open).toBe(false);
    expect(details.querySelector('.sniptale-disclosure-label')?.textContent).toBe('Shadow');
    expect(details.querySelector('.sniptale-disclosure-value')?.textContent).toBe('12 px');

    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(onOpenChange).toHaveBeenCalledWith(true);

    act(() => root.unmount());
  });
});
