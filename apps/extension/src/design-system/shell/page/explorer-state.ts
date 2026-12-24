import { startTransition, useEffect, useMemo, useState } from 'react';
import type { DesignSystemRegistryEntry } from '../../catalog/registry/types';

import { buildCatalogPages, type CatalogPage } from './catalog-pages';

interface DesignSystemPageExplorerState {
  pages: CatalogPage[];
  expandedEntryId: string | null;
  setExpandedEntryId: (componentId: string) => void;
  isFilterPanelOpen: boolean;
  setIsFilterPanelOpen: (open: boolean) => void;
  toggleFilterPanel: () => void;
}

export function useDesignSystemPageExplorerState(
  filteredEntries: DesignSystemRegistryEntry[]
): DesignSystemPageExplorerState {
  const pages = useMemo(() => buildCatalogPages(filteredEntries), [filteredEntries]);
  const [expandedEntryId, setExpandedEntryIdState] = useState<string | null>(pages[0]?.id ?? null);
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);

  useEffect(() => {
    if (pages.length === 0) {
      startTransition(() => {
        setExpandedEntryIdState(null);
      });
      return;
    }

    if (pages.some((entry) => entry.id === expandedEntryId)) {
      return;
    }

    startTransition(() => {
      setExpandedEntryIdState(pages[0]!.id);
    });
  }, [expandedEntryId, pages]);

  return {
    pages,
    expandedEntryId,
    setExpandedEntryId: (componentId) => setExpandedEntryIdState(componentId),
    isFilterPanelOpen,
    setIsFilterPanelOpen: (open) => setIsFilterPanelOpen(open),
    toggleFilterPanel: () => setIsFilterPanelOpen((current) => !current),
  };
}
