import type React from 'react';
import type { TreeNodeState } from '../types';

export type DataPanelActionBaseState = {
  dataContainerRef: React.RefObject<HTMLDivElement | null>;
  setExcludedColumns: React.Dispatch<React.SetStateAction<Map<string, string[]>>>;
  setIsDataResizing: React.Dispatch<React.SetStateAction<boolean>>;
  setTreeState: React.Dispatch<React.SetStateAction<Map<string, TreeNodeState>>>;
};

export type DataPanelActionDerivedState = {
  isAnyExpanded: boolean;
  isAnySelected: boolean;
};
