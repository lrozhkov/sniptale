import type React from 'react';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeRenderProps } from '../tree-view';

export type DataSelectionPreviewProps = {
  dataContainerRef: React.RefObject<HTMLDivElement | null>;
  getSummaryToneClass: () => string;
  handleDataResizeStart?: (event: React.MouseEvent) => void;
  handleToggleSpoiler: () => void;
  filteredCount?: number | undefined;
  isAnyExpanded: boolean;
  isAnySelected: boolean;
  isDataResizing?: boolean;
  isDataSpoilerOpen: boolean;
  isLoading: boolean;
  spoilerSummary: string;
  filterQuery: string;
  setFilterQuery: React.Dispatch<React.SetStateAction<string>>;
  setShowSelectedOnly: React.Dispatch<React.SetStateAction<boolean>>;
  showSelectedOnly: boolean;
  toggleExpandAll: () => void;
  toggleSelectAll: () => void;
  treeData: ParsedDOMTree;
  treeRenderProps: TreeRenderProps;
};
