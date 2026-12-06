import { useId } from 'react';
import type { TableNode, TableRow } from '@sniptale/runtime-contracts/dom-tree';
import { getDefaultTreeNodeState } from '../tree/helpers';
import type { TreeRenderProps } from '../tree/types';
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
  toggleSelected: (nodeId: string) => void;
};

function TableRowItem({ excluded, headers, row, state, toggleSelected }: TableRowItemProps) {
  const contentId = useId();
  const visibleHeaders = headers.filter((header) => !excluded.includes(header));
  const rowSummary = visibleHeaders
    .map((header) => `${header}: ${row.data[header] || '—'}`)
    .join(' · ');

  return (
    <div
      className={[
        'sniptale-tree-row sniptale-tree-row-table',
        state.selected && 'sniptale-tree-row-field-selected',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <input
        type="checkbox"
        className="sniptale-checkbox sniptale-checkbox-sm"
        checked={state.selected}
        aria-labelledby={contentId}
        onChange={() => toggleSelected(row.id)}
      />
      <div
        id={contentId}
        className="sniptale-ai-table-row-content"
        {...(rowSummary ? { title: rowSummary } : {})}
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
      excluded={tableExcludedColumns}
      headers={headers}
      row={row}
      state={getDefaultTreeNodeState(row.id, false, treeRenderProps)}
      toggleSelected={toggleSelected}
    />
  ));
}
