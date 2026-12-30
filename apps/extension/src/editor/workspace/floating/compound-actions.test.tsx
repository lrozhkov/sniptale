// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CompoundButton } from './compound-actions';
import type { CompoundOperation } from '../../../features/editor/document/compound-shape';
vi.mock('../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('retains the open preview across rail updates and dismisses it when selection changes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const commands = () => ({
    operation: null,
    isCurrent: vi.fn(() => true),
    preview: vi.fn((operation: CompoundOperation) =>
      operation === 'xor' ? ('empty' as const) : ('ready' as const)
    ),
    cancel: vi.fn(),
    apply: vi.fn(() => true),
    separate: vi.fn(() => true),
  });
  const original = commands();
  const replacement = commands();
  const button = (suffix = '') =>
    el.querySelector<HTMLButtonElement>('[data-ui="editor.contours' + suffix + '"]')!;
  try {
    act(() => root.render(<CompoundButton actions={original} />));
    act(() => button().click());
    act(() => button('.subtract').focus());
    expect(original.preview).toHaveBeenLastCalledWith('subtract');
    act(() => root.render(<CompoundButton actions={commands()} />));
    expect(original.cancel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('.subtract'));
    act(() => button('.xor').focus());
    expect(button('.xor').getAttribute('aria-disabled')).toBe('true');
    original.isCurrent.mockReturnValue(false);
    act(() => root.render(<CompoundButton actions={replacement} />));
    expect(original.cancel).toHaveBeenCalled();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    act(() => button().click());
    expect(el.textContent).not.toContain('editor.toolbar.contourEmpty');
    act(() => button('.union').click());
    expect(replacement.apply).toHaveBeenCalledWith('union');
    expect(original.apply).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

it('shows an empty result without losing parts, then returns focus after separating', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const actions = {
    operation: 'union' as const,
    isCurrent: () => true,
    preview: vi.fn((op: CompoundOperation) =>
      op === 'intersect' ? ('empty' as const) : ('ready' as const)
    ),
    cancel: vi.fn(),
    apply: vi.fn(() => true),
    separate: vi.fn(() => true),
  };
  const button = (suffix = '') =>
    el.querySelector<HTMLButtonElement>('[data-ui="editor.contours' + suffix + '"]')!;
  try {
    act(() => root.render(<CompoundButton actions={actions} />));
    act(() => button().click());
    expect(el.textContent).toContain('editor.toolbar.contourSubtractHint');
    expect(el.textContent).toContain('editor.toolbar.contourSeparateHint');
    act(() => button('.intersect').focus());
    expect(button('.intersect').getAttribute('aria-disabled')).toBe('true');
    expect(button('.intersect').textContent).toContain('editor.toolbar.contourEmpty');
    act(() => button('.intersect').click());
    expect(actions.apply).not.toHaveBeenCalled();
    act(() => button('.separate').focus());
    expect(actions.cancel).toHaveBeenCalled();
    act(() => button('.separate').click());
    expect(actions.separate).toHaveBeenCalledOnce();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button());
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
