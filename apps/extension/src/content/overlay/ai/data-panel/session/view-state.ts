import type React from 'react';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeNodeState } from '../types';
import { getSummaryToneClass } from '../interactions/panel';

type DataPanelActions = {
  handleDataResizeStart: (event: React.MouseEvent) => void;
  handleToggleSpoiler: () => void;
  toggleColumnExclusion: (tableId: string, column: string) => void;
  toggleExpandAll: () => void;
  toggleExpanded: (nodeId: string) => void;
  toggleSelectAll: (scopeTreeData?: ParsedDOMTree, selected?: boolean) => void;
  toggleSelected: (nodeId: string, selected?: boolean) => void;
};

type DataPanelViewBaseState = {
  dataContainerRef: React.RefObject<HTMLDivElement | null>;
  excludedColumns: Map<string, string[]>;
  isDataResizing: boolean;
  isDataSpoilerOpen: boolean;
  treeState: Map<string, TreeNodeState>;
};

type DataPanelViewDerivedState = {
  isAnyExpanded: boolean;
  isAnySelected: boolean;
  selectedData: string;
  spoilerSummary: string;
};

export function buildAIModalDataPanelViewState(props: {
  actions: DataPanelActions;
  base: DataPanelViewBaseState;
  derived: DataPanelViewDerivedState;
}) {
  return {
    ...createAIModalDataPanelBaseView(props.base),
    ...createAIModalDataPanelDerivedView(props.derived),
    ...createAIModalDataPanelActions(props.actions, props.derived.spoilerSummary),
  };
}

function createAIModalDataPanelBaseView(base: DataPanelViewBaseState) {
  return {
    dataContainerRef: base.dataContainerRef,
    excludedColumns: base.excludedColumns,
    isDataResizing: base.isDataResizing,
    isDataSpoilerOpen: base.isDataSpoilerOpen,
    treeState: base.treeState,
  };
}

function createAIModalDataPanelDerivedView(derived: DataPanelViewDerivedState) {
  return {
    isAnyExpanded: derived.isAnyExpanded,
    isAnySelected: derived.isAnySelected,
    selectedData: derived.selectedData,
    spoilerSummary: derived.spoilerSummary,
  };
}

function createAIModalDataPanelActions(actions: DataPanelActions, spoilerSummary: string) {
  return {
    handleDataResizeStart: actions.handleDataResizeStart,
    handleToggleSpoiler: actions.handleToggleSpoiler,
    toggleColumnExclusion: actions.toggleColumnExclusion,
    toggleExpandAll: actions.toggleExpandAll,
    toggleExpanded: actions.toggleExpanded,
    toggleSelectAll: actions.toggleSelectAll,
    toggleSelected: actions.toggleSelected,
    getSummaryToneClass: () => getSummaryToneClass(spoilerSummary),
  };
}
