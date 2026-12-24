// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDesignSystemPageExplorerState } from './explorer-state';

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let latestState: ReturnType<typeof useDesignSystemPageExplorerState> | null = null;
let currentEntries = [
  { componentId: 'product.ui.dropdown-menu' },
  { componentId: 'product.ui.toast' },
] as never;

function ExplorerHarness() {
  latestState = useDesignSystemPageExplorerState(currentEntries);
  return null;
}

async function renderHarness() {
  await act(async () => {
    root?.render(<ExplorerHarness />);
  });
}

describe('useDesignSystemPageExplorerState', () => {
  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    currentEntries = [
      { componentId: 'product.ui.dropdown-menu' },
      { componentId: 'product.ui.toast' },
    ] as never;
    await renderHarness();
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    latestState = null;
    root = null;
    container?.remove();
    container = null;
  });

  it('keeps a single expanded entry and falls back to the first visible result after filtering', async () => {
    expect(latestState?.expandedEntryId).toBe('menus');

    act(() => {
      latestState?.setExpandedEntryId('feedback');
    });

    expect(latestState?.expandedEntryId).toBe('feedback');

    currentEntries = [
      { componentId: 'shared.ui.content-toolbar' },
      { componentId: 'shared.ui.popup-footer' },
    ] as never;
    await renderHarness();

    expect(latestState?.expandedEntryId).toBe('popup');
  });

  it('resets the expanded entry when no filtered results remain', async () => {
    currentEntries = [] as never;
    await renderHarness();

    expect(latestState?.expandedEntryId).toBeNull();
  });
});
