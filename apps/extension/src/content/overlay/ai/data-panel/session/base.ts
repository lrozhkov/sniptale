import { useRef, useState } from 'react';
import type { TreeNodeState } from '../types';

export function useDataPanelBaseState() {
  const [treeState, setTreeState] = useState<Map<string, TreeNodeState>>(new Map());
  const [excludedColumns, setExcludedColumns] = useState<Map<string, string[]>>(new Map());
  const [isDataSpoilerOpen, setIsDataSpoilerOpen] = useState(true);
  const [isDataResizing, setIsDataResizing] = useState(false);
  const dataContainerRef = useRef<HTMLDivElement>(null);

  return {
    dataContainerRef,
    excludedColumns,
    isDataResizing,
    isDataSpoilerOpen,
    setExcludedColumns,
    setIsDataResizing,
    setIsDataSpoilerOpen,
    setTreeState,
    treeState,
  };
}
