import { translate } from '../../../../../platform/i18n';
import { CheckboxIcon, CheckIcon, ExpandChevronIcon } from '../preview/icons';

type DataSelectionPreviewActionsProps = {
  filteredCount?: number | undefined;
  isAnyExpanded: boolean;
  isAnySelected: boolean;
  isLoading: boolean;
  toggleExpandAll: () => void;
  toggleSelectAll: () => void;
};

export function DataSelectionPreviewActions({
  filteredCount,
  isAnyExpanded,
  isAnySelected,
  isLoading,
  toggleExpandAll,
  toggleSelectAll,
}: DataSelectionPreviewActionsProps) {
  const stopHeaderToggle = (event: React.SyntheticEvent) => event.stopPropagation();
  return (
    <div
      className="sniptale-ai-spoiler-actions"
      onClick={stopHeaderToggle}
      onMouseDown={stopHeaderToggle}
      onPointerDown={stopHeaderToggle}
    >
      <button
        type="button"
        className="sniptale-ctrl-btn"
        onClick={(event) => {
          event.stopPropagation();
          toggleExpandAll();
        }}
        disabled={isLoading}
        title={
          isAnyExpanded
            ? translate('aiModal.collapseAllGroupsTitle')
            : translate('aiModal.expandAllGroupsTitle')
        }
      >
        <ExpandChevronIcon expanded={isAnyExpanded} size={10} />
        {isAnyExpanded
          ? translate('aiModal.collapseAllButton')
          : translate('aiModal.expandAllButton')}
      </button>
      <button
        type="button"
        className={`sniptale-ctrl-btn${isAnySelected ? ' active' : ''}`}
        data-ui="content.ai-drawer.select-visible"
        onClick={(event) => {
          event.stopPropagation();
          toggleSelectAll();
        }}
        disabled={isLoading || filteredCount === 0}
      >
        {isAnySelected ? <CheckIcon /> : <CheckboxIcon />}
        {filteredCount === undefined
          ? translate(isAnySelected ? 'aiModal.clearSelectionButton' : 'aiModal.selectAllButton')
          : translate(
              isAnySelected ? 'aiModal.clearVisibleCount' : 'aiModal.selectVisibleCount'
            ).replace('{count}', String(filteredCount))}
      </button>
    </div>
  );
}
