// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolvePalette } from '../../../contracts/settings/palette-colors';
import { DesignSystemAppShell } from './app-shell';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('./filter-sections', () => ({
  DesignSystemFiltersSection: () => <div data-testid="filters-section" />,
}));

vi.mock('./overview-section', () => ({
  DesignSystemOverviewSection: () => <div data-testid="overview-section" />,
}));

vi.mock('./catalog-sections', () => ({
  DesignSystemTokenGroupsSection: () => <div data-testid="token-groups" />,
}));

vi.mock('./catalog-explorer', () => ({
  DesignSystemCatalogExplorerSection: (props: { children: React.ReactNode }) => (
    <div data-testid="explorer">{props.children}</div>
  ),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('DesignSystemAppShell', () => {
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('renders the compact workspace shell', verifyCompactWorkspaceShell);
});

async function verifyCompactWorkspaceShell() {
  const state = {
    expandedEntryId: 'entry-a',
    filteredEntriesCount: 2,
    filteredUsageContexts: 4,
    filteredVariants: 3,
    productEntries: [{ componentId: 'entry-b' }],
    setExpandedEntryId: vi.fn(),
    sharedEntries: [{ componentId: 'entry-a' }],
    totalUsageContexts: 6,
    totalVariants: 5,
  } as never;

  await act(async () => {
    root?.render(
      <DesignSystemAppShell
        locale="en"
        previewMap={new Map()}
        palette={{
          profile: { selected: 'neutral', overrides: {} },
          colors: resolvePalette('dark', 'neutral'),
          select: vi.fn(),
          setAccent: vi.fn(),
        }}
        previewTheme="dark"
        setPreviewTheme={vi.fn()}
        state={state}
      />
    );
  });

  expect(container?.querySelector('[data-testid="filters-section"]')).not.toBeNull();
  expect(container?.querySelector('[data-testid="explorer"]')).not.toBeNull();
  expect(container?.querySelector('[data-testid="overview-section"]')).toBeNull();
  expect(container?.querySelector('a[href$="#overview"]')).not.toBeNull();
  await act(async () => {
    window.location.hash = 'overview';
    window.dispatchEvent(new Event('hashchange'));
  });
  expect(container?.querySelector('[data-testid="overview-section"]')).not.toBeNull();
  expect(container?.querySelector('[data-testid="token-groups"]')).not.toBeNull();
  expect(container?.querySelector('[data-testid="explorer"]')).toBeNull();
  expect(container?.querySelector('a[href$="#components"]')).not.toBeNull();
  await act(async () => {
    window.location.hash = '';
    window.dispatchEvent(new Event('hashchange'));
  });
  expect(container?.querySelector('[data-testid="explorer"]')).not.toBeNull();
}
