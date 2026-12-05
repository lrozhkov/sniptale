// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CompactSelectMenu } from './select-menu';

it('contains wheel input inside the compact select menu', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const portalTarget = document.createElement('div');
  const container = document.createElement('div');
  document.body.append(container, portalTarget);
  const root = createRoot(container);
  act(() => {
    root.render(
      <CompactSelectMenu
        menuId="menu-id"
        menuRef={{ current: null }}
        onOptionKeyDown={() => undefined}
        onSelect={() => undefined}
        optionRefs={{ current: [] }}
        options={[{ label: 'One', value: 'one' }]}
        ownerId="owner-id"
        portalTarget={portalTarget}
        style={{}}
        theme={null}
        value="one"
      />
    );
  });
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });

  portalTarget.querySelector('[role="listbox"]')?.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
  const option = portalTarget.querySelector<HTMLButtonElement>('[role="option"]')!;
  expect(option.className).toContain('font-normal');
  expect(option.className).not.toContain('font-semibold');
  expect(option.className).toContain('min-h-7');
  expect(option.className).toContain('py-1');
  expect(option.getAttribute('aria-selected')).toBe('true');
  expect(option.querySelector('.lucide-check')).not.toBeNull();
  act(() => root.unmount());
  container.remove();
  portalTarget.remove();
  vi.unstubAllGlobals();
});
