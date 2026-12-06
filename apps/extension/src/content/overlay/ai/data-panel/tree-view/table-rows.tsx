import { useId } from 'react';
import { useOverflowTitle } from '../../../../../ui/compact-inspector-controls/overflow-hint';
import type { TableNode, TableRow } from '@sniptale/runtime-contracts/dom-tree';
import { getDefaultTreeNodeState } from '../tree/helpers';
import type { TreeRenderProps } from '../tree/types';
import type { SelectionCoverage } from '../session/summary';
import type { TreeNodeState } from '../types';

type TableSectionRowsProps = {
  headers: string[];
  rows: TableNode['rows'];
  tableExcludedColumns: string[];
  toggleSelected: TreeRenderProps['toggleSelected'];
  treeRenderProps: TreeRenderProps;
};

type TableRowItemProps = {
  excluded: string[];
  headers: string[];
  row: TableRow;
  state: TreeNodeState;
  toggleSelected: TreeRenderProps['toggleSelected'];
  coverage?: SelectionCoverage | undefined;
  disabled?: boolean | undefined;
};

function TableRowItem({
  excluded,
  headers,
  row,
  state,
  coverage,
  disabled,
  toggleSelected,
}: TableRowItemProps) {
  const contentId = useId();
  const visibleHeaders = headers.filter((header) => !excluded.includes(header));
  const rowSummary = visibleHeaders
    .map((header) => `${header}: ${row.data[header] || '—'}`)
    .join(' · ');
  const rowHint = useOverflowTitle<HTMLDivElement>(rowSummary, {
    matchDescendantsSelector: '.sniptale-ai-table-row-value',
  });
  const selected = coverage ? coverage.selected > 0 : state.selected;
  const mixed = Boolean(coverage && coverage.selected > 0 && coverage.selected < coverage.total);

  return (
    <div
      className={[
        'sniptale-tree-row sniptale-tree-row-table',
        selected && 'sniptale-tree-row-field-selected',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <input
        type="checkbox"
        className="sniptale-checkbox sniptale-checkbox-sm"
        checked={selected && !mixed}
        aria-checked={mixed ? 'mixed' : selected}
        ref={(input) => {
          if (input) input.indeterminate = mixed;
        }}
        disabled={disabled || visibleHeaders.length === 0 || coverage?.available === 0}
        aria-labelledby={contentId}
        onChange={() => toggleSelected(row.id, !selected)}
      />
      <div
        id={contentId}
        ref={rowHint.ref}
        title={rowHint.title}
        className="sniptale-ai-table-row-content"
      >
        {visibleHeaders.length > 0 ? (
          visibleHeaders.map((header, index) => (
            <span key={header} className="sniptale-ai-table-cell">
              <span className="sniptale-ai-table-row-label">{header}: </span>
              <span className="sniptale-ai-table-row-value">{row.data[header] || '—'}</span>
              {index < visibleHeaders.length - 1 ? (
                <span className="sniptale-ai-table-row-separator" aria-hidden="true">
                  ·
                </span>
              ) : null}
            </span>
          ))
        ) : (
          <span className="sniptale-ai-table-row-value">—</span>
        )}
      </div>
    </div>
  );
}

export function TableSectionRows({
  headers,
  rows,
  tableExcludedColumns,
  toggleSelected,
  treeRenderProps,
}: TableSectionRowsProps) {
  return rows.map((row) => (
    <TableRowItem
      key={row.id}
      coverage={treeRenderProps.coverage?.get(row.id)}
      disabled={treeRenderProps.disabled}
      excluded={tableExcludedColumns}
      headers={headers}
      row={row}
      state={getDefaultTreeNodeState(row.id, false, treeRenderProps)}
      toggleSelected={toggleSelected}
    />
  ));
}
