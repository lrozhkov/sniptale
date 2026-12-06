// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import * as domHost from '../../platform/dom-host';
import { useDesignReviewInputModality } from './input-modality';

function Harness() {
  const modality = useDesignReviewInputModality();
  return <input aria-label="Editable" data-focus-modality={modality} />;
}

it('tracks local shadow-root keyboard and pointer events without requiring document propagation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const resolveRoot = vi.spyOn(domHost, 'resolveContentShadowRoot').mockReturnValue(shadow);
  const root = createRoot(shadow);
  try {
    act(() => root.render(<Harness />));
    const input = shadow.querySelector('input')!;
    expect(input.dataset['focusModality']).toBe('pointer');
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          bubbles: true,
          composed: false,
        })
      )
    );
    expect(input.dataset['focusModality']).toBe('keyboard');
    act(() =>
      input.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          composed: false,
        })
      )
    );
    expect(input.dataset['focusModality']).toBe('pointer');
  } finally {
    act(() => root.unmount());
    resolveRoot.mockRestore();
    host.remove();
    vi.unstubAllGlobals();
  }
});
