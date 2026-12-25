// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchableSelect } from './searchable-select';

describe('SearchableSelect', () => {
  let host: HTMLDivElement;
  let root: Root;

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

  it('opens the menu on the shared surface class, filters options, and selects a match', async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(
        <SearchableSelect
          value="alpha"
          options={[
            { value: 'alpha', label: 'Alpha' },
            { value: 'beta', label: 'Beta', keywords: 'second' },
          ]}
          labels={{ label: 'Mode', searchLabel: 'Search modes', emptyLabel: 'No modes' }}
          onChange={onChange}
        />
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Mode"]');
    expect(trigger).not.toBeNull();

    await act(async () => {
      trigger?.click();
    });

    const popup = document.body.querySelector<HTMLElement>('[data-searchable]');
    expect(popup?.className).toContain('sniptale-select-menu-surface');

    const searchInput = popup?.querySelector<HTMLInputElement>('input[aria-label="Search modes"]');
    expect(searchInput).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(searchInput, 'second');
      searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const option = popup?.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option?.textContent).toContain('Beta');
    await act(async () => {
      option?.click();
    });
    expect(onChange).toHaveBeenCalledWith('beta');
  });
});
