import type React from 'react';
import { translate } from '../../../../../platform/i18n';
import { useOverflowTitle } from '../../../../../ui/compact-inspector-controls/overflow-hint';
import { SearchField } from '../../../../../ui/compact-inspector-controls/row-controls';
import { DataSelectionPreviewActions } from './actions';
import { ListFilter } from 'lucide-react';

type DataSpoilerHeaderProps = {
  getSummaryToneClass: () => string;
  filteredCount?: number | undefined;
  isAnyExpanded: boolean;
  isAnySelected: boolean;
  isLoading: boolean;
  spoilerSummary: string;
  filterQuery: string;
  setFilterQuery: React.Dispatch<React.SetStateAction<string>>;
  setShowSelectedOnly: React.Dispatch<React.SetStateAction<boolean>>;
  showSelectedOnly: boolean;
  toggleExpandAll: () => void;
  toggleSelectAll: () => void;
};

export function DataSelectionPreviewHeader({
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
}: DataSpoilerHeaderProps) {
  const summaryHint = useOverflowTitle<HTMLSpanElement>(spoilerSummary);
  return (
    <div className="sniptale-spoiler-header">
      <div className="sniptale-ai-data-heading" data-ui="content.ai-drawer.data-heading">
        <h3 className="sniptale-ai-spoiler-label">{translate('aiModal.dataForProcessingLabel')}</h3>
        <span
          ref={summaryHint.ref}
          title={summaryHint.title}
          className={`sniptale-ai-spoiler-summary ${getSummaryToneClass()}`}
        >
          {spoilerSummary}
        </span>
      </div>
      <div className="sniptale-ai-spoiler-header-tools">
        <SearchField
          className="sniptale-ai-data-search"
          label={translate('aiModal.searchDataLabel')}
          clearLabel={translate('aiModal.clearSearchLabel')}
          disabled={isLoading}
          onChange={setFilterQuery}
          placeholder={translate('aiModal.searchDataPlaceholder')}
          value={filterQuery}
        />
        <button
          aria-label={translate(
            showSelectedOnly ? 'aiModal.showAllDataLabel' : 'aiModal.showSelectedOnlyLabel'
          )}
          aria-pressed={showSelectedOnly}
          className={`sniptale-ai-data-selected-filter${showSelectedOnly ? ' active' : ''}`}
          disabled={isLoading}
          onClick={() => setShowSelectedOnly((value) => !value)}
          title={translate(
            showSelectedOnly ? 'aiModal.showAllDataLabel' : 'aiModal.showSelectedOnlyLabel'
          )}
          type="button"
        >
          <ListFilter aria-hidden="true" size={13} />
        </button>
        <DataSelectionPreviewActions
          filteredCount={filteredCount}
          isAnyExpanded={isAnyExpanded}
          isAnySelected={isAnySelected}
          isLoading={isLoading}
          toggleExpandAll={toggleExpandAll}
          toggleSelectAll={toggleSelectAll}
        />
      </div>
    </div>
  );
}
