// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FrameQuickActionButtons } from './trigger-actions';

it('keeps the frame quick action named and clickable with the hand turned off', () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.setProperty('--sniptale-action-cursor', 'default');
  const root = createRoot(host);
  const onClick = vi.fn();
  try {
    act(() => {
      root.render(
        <FrameQuickActionButtons
          frameId="selected"
          onFocus={vi.fn()}
          onBlur={vi.fn()}
          actions={[{ id: 'edit', label: 'Edit', icon: <svg aria-hidden="true" />, onClick }]}
        />
      );
    });
    const button = host.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Edit');
    expect(button.style.cursor).toBe('var(--sniptale-action-cursor, pointer)');
    expect(button.style.pointerEvents).toBe('auto');
    button.click();
    expect(onClick).toHaveBeenCalledWith(button);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
