import type { DataSelectionPreviewProps } from '../preview/types';
import { DataSelectionPreviewBody } from './body';
import { DataSelectionPreviewHeader } from './header';

export function DataSelectionPreview({
  dataContainerRef,
  getSummaryToneClass,
  isAnyExpanded,
  isAnySelected,
  isLoading,
  spoilerSummary,
  filterQuery,
  filteredCount,
  setFilterQuery,
  setShowSelectedOnly,
  showSelectedOnly,
  toggleExpandAll,
  toggleSelectAll,
  treeData,
  treeRenderProps,
}: DataSelectionPreviewProps) {
  const hasActiveFilters = filterQuery.trim().length > 0 || showSelectedOnly;
  const resetFilters = () => {
    setFilterQuery('');
    setShowSelectedOnly(false);
  };

  return (
    <div className="sniptale-ai-data-section">
      <DataSelectionPreviewHeader
        getSummaryToneClass={getSummaryToneClass}
        isAnyExpanded={isAnyExpanded}
        isAnySelected={isAnySelected}
        isLoading={isLoading}
        spoilerSummary={spoilerSummary}
        filterQuery={filterQuery}
        filteredCount={filteredCount}
        setFilterQuery={setFilterQuery}
        setShowSelectedOnly={setShowSelectedOnly}
        showSelectedOnly={showSelectedOnly}
        toggleExpandAll={toggleExpandAll}
        toggleSelectAll={toggleSelectAll}
      />
      <DataSelectionPreviewBody
        dataContainerRef={dataContainerRef}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={resetFilters}
        treeData={treeData}
        treeRenderProps={treeRenderProps}
      />
    </div>
  );
}
