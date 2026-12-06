// @vitest-environment jsdom

import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';

const { dataAreaMock } = vi.hoisted(() => ({
  dataAreaMock: vi.fn((_props: unknown) => <div data-testid="data-area" />),
}));

vi.mock('./data-selection-area', () => ({
  DataSelectionArea: (props: unknown) => {
    dataAreaMock(props);
    return <div data-testid="data-area" />;
  },
}));

import { AIModalDataPanelContent } from './content';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const treeData = {
  context: 'Issue details',
  structure: [],
  title: 'AI picker',
} as unknown as ParsedDOMTree;

function createProps() {
  return {
    dataContainerRef: { current: null },
    filterQuery: '',
    filteredTreeData: treeData,
    getSummaryToneClass: () => 'tone-ok',
    handleDataResizeStart: vi.fn(),
    handleToggleSpoiler: vi.fn(),
    isAnyExpanded: false,
    isAnySelected: false,
    isDataResizing: false,
    isDataSpoilerOpen: true,
    isLoading: false,
    isFilteredSelectionComplete: false,
    setFilterQuery: vi.fn(),
    setShowSelectedOnly: vi.fn(),
    showSelectedOnly: false,
    spoilerSummary: 'summary',
    toggleExpandAll: vi.fn(),
    toggleSelectAll: vi.fn(),
    toggleSelectFiltered: vi.fn(),
    treeData,
    treeRenderProps: {
      excludedColumns: new Map(),
      toggleColumnExclusion: vi.fn(),
      toggleExpanded: vi.fn(),
      toggleSelected: vi.fn(),
      treeState: new Map(),
    },
  };
}

async function renderNode(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(node);
  });
}

beforeAll(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  dataAreaMock.mockClear();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe('AIModalDataPanelContent', () => {
  it('passes the full selection contract without a raw preview', async () => {
    const props = createProps();

    await renderNode(<AIModalDataPanelContent {...props} />);

    expect(dataAreaMock).toHaveBeenCalledWith(props);
    expect(container?.querySelector('[data-testid="data-area"]')).not.toBeNull();
  });
});
