import { translate } from '../../../../../platform/i18n';
import type { TableNode } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeRenderProps } from '../tree/types';
import type { SelectionCoverage } from '../session/summary';
import { ExpandIcon } from './tree-icons';

type TableSectionControlsProps = {
  expanded: boolean;
  coverage?: SelectionCoverage | undefined;
  disabled?: boolean | undefined;
  toggleSelected?: TreeRenderProps['toggleSelected'];
  table: TableNode;
  tableExcludedColumns: string[];
  toggleColumnExclusion: TreeRenderProps['toggleColumnExclusion'];
  toggleExpanded: TreeRenderProps['toggleExpanded'];
};

export function TableSectionControls({
  expanded,
  coverage,
  disabled,
  toggleSelected,
  table,
  tableExcludedColumns,
  toggleColumnExclusion,
  toggleExpanded,
}: TableSectionControlsProps) {
  const selected = Boolean(coverage && coverage.total > 0 && coverage.selected === coverage.total);
  const mixed = Boolean(coverage && coverage.selected > 0 && coverage.selected < coverage.total);
  return (
    <div className="sniptale-column-exclusion" data-ui="ai-modal.table-columns">
      {coverage && toggleSelected ? (
        <input
          type="checkbox"
          className="sniptale-checkbox"
          checked={selected}
          aria-checked={mixed ? 'mixed' : selected}
          aria-label={translate('aiModal.selectTableRows')}
          disabled={disabled || coverage.available === 0}
          ref={(input) => {
            if (input) input.indeterminate = mixed;
          }}
          onChange={() =>
            toggleSelected(
              table.id,
              !(coverage ? coverage.selected === coverage.available : selected)
            )
          }
        />
      ) : null}
      <button
        type="button"
        className="sniptale-ai-column-toggle"
        aria-expanded={expanded}
        onClick={() => toggleExpanded(table.id)}
        title={
          expanded ? translate('aiModal.collapseRowsTitle') : translate('aiModal.expandRowsTitle')
        }
      >
        <ExpandIcon expanded={expanded} size={11} />
      </button>
      <span className="sniptale-column-exclusion-label">
        {translate('aiModal.excludeColumnsLabel')}
      </span>
      <div className="sniptale-column-exclusion-list">
        {table.headers.map((header) => {
          const isExcluded = tableExcludedColumns.includes(header);
          return (
            <label
              key={header}
              className={`sniptale-column-exclusion-item${isExcluded ? ' excluded' : ''}`}
            >
              <input
                type="checkbox"
                className="sniptale-checkbox sniptale-checkbox-sm"
                checked={!isExcluded}
                disabled={disabled}
                onChange={() => toggleColumnExclusion(table.id, header)}
              />
              <span className="sniptale-column-exclusion-text">{header}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
