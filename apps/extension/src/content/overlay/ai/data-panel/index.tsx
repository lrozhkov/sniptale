import React from 'react';
import { useAIModalDataPanelState } from './session/controller';
import { AIModalDataPanelContent } from './content';
import type { AIModalDataPanelProps } from './types';

export const AIModalDataPanel: React.FC<AIModalDataPanelProps> = ({
  treeData,
  isLoading,
  onSelectedDataChange,
  selectedData,
}) => {
  const state = useAIModalDataPanelState({ onSelectedDataChange, selectedData, treeData });

  if (!treeData || treeData.structure.length === 0) {
    return null;
  }

  return (
    <AIModalDataPanelContent
      dataContainerRef={state.dataContainerRef}
      filterQuery={state.filterQuery}
      filteredCount={state.filteredCount}
      filteredTreeData={state.filteredTreeData ?? treeData}
      getSummaryToneClass={state.getSummaryToneClass}
      handleDataResizeStart={state.handleDataResizeStart}
      handleToggleSpoiler={state.handleToggleSpoiler}
      isAnyExpanded={state.isAnyExpanded}
      isAnySelected={state.isAnySelected}
      isDataResizing={state.isDataResizing}
      isDataSpoilerOpen={state.isDataSpoilerOpen}
      isLoading={isLoading}
      isFilteredSelectionComplete={state.isFilteredSelectionComplete}
      setFilterQuery={state.setFilterQuery}
      setShowSelectedOnly={state.setShowSelectedOnly}
      showSelectedOnly={state.showSelectedOnly}
      spoilerSummary={state.spoilerSummary}
      toggleExpandAll={state.toggleExpandAll}
      toggleSelectAll={state.toggleSelectAll}
      toggleSelectFiltered={state.toggleSelectFiltered}
      treeData={treeData}
      treeRenderProps={{
        coverage: state.coverage,
        disabled: isLoading,
        excludedColumns: state.excludedColumns,
        toggleColumnExclusion: state.toggleColumnExclusion,
        toggleExpanded: state.toggleExpanded,
        toggleSelected: state.toggleVisibleNode,
        treeState: state.treeState,
      }}
    />
  );
};
