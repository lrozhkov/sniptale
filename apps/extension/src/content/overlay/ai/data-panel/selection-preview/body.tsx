import type React from 'react';
import { translate } from '../../../../../platform/i18n';
import type { DataSelectionPreviewProps } from '../preview/types';
import { TreeSection } from '../tree-view';

type DataSelectionPreviewBodyProps = Pick<
  DataSelectionPreviewProps,
  'dataContainerRef' | 'treeData' | 'treeRenderProps'
> & {
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
};

export function DataSelectionPreviewBody({
  dataContainerRef,
  hasActiveFilters = false,
  onResetFilters,
  treeData,
  treeRenderProps,
}: DataSelectionPreviewBodyProps) {
  return (
    <div className="sniptale-spoiler-content open">
      <div
        ref={dataContainerRef as React.Ref<HTMLDivElement>}
        className="sniptale-data-container sniptale-modal-scroll"
      >
        {treeData.structure.length > 0 ? (
          treeData.structure.map((section) => (
            <TreeSection key={section.id} section={section} treeRenderProps={treeRenderProps} />
          ))
        ) : (
          <div className="sniptale-ai-data-empty-filter" data-ui="ai-modal.data-empty-filter">
            <span>{translate('aiModal.noMatchingData')}</span>
            {hasActiveFilters && onResetFilters ? (
              <button
                type="button"
                className="sniptale-ctrl-btn"
                onClick={onResetFilters}
                data-ui="ai-modal.reset-data-filters"
              >
                {translate('aiModal.resetDataFilters')}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
