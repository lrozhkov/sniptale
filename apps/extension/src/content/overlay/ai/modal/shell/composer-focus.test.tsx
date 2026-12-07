// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useAIComposerKeyboardFocus } from './composer-focus';

const { owner } = vi.hoisted(() => ({ owner: vi.fn() }));
vi.mock('../../../toolbar/state/menu-focus', () => ({
  getActiveContentFocusOwner: owner,
}));

it('shows focus only on keyboard entry and clears it on typing or pointer action', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let state!: ReturnType<typeof useAIComposerKeyboardFocus>;
  function Harness() {
    state = useAIComposerKeyboardFocus();
    return null;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    act(() => root.render(<Harness />));
    act(() => state.onFocus());
    expect(state.keyboardFocus).toBe(false);
    owner.mockReturnValue({ isKeyboardNavigation: () => true });
    act(() => state.onFocus());
    expect(state.keyboardFocus).toBe(true);
    act(() => state.clear());
    expect(state.keyboardFocus).toBe(false);
    owner.mockReturnValue({ isKeyboardNavigation: () => false });
    act(() => state.onFocus());
    expect(state.keyboardFocus).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
