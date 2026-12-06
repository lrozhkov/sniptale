import type { TableRow } from '@sniptale/runtime-contracts/dom-tree';
import { createLogger } from '@sniptale/platform/observability/logger';
import { applyCommentEdit, resolveCommentHistoryTarget } from './comment';
import { resolveTargetCell, shouldSkipComplexTableCell } from './table-target';

const logger = createLogger({ namespace: 'ContentAiDomApplyTable' });

function isCommentRowElement(rowElement: HTMLElement) {
  return (
    rowElement.id?.startsWith('comment$') ||
    rowElement.classList.contains('GAQEVERBV') ||
    rowElement.hasAttribute('data-comment-row')
  );
}

/** Capturing a row's innerHTML cannot preserve native table-cell markup on Undo. */
export function resolveTableEditHistoryTargets(
  rowElement: HTMLElement,
  tableRow: TableRow,
  columns: readonly string[]
): HTMLElement[] {
  return columns.flatMap((column) => {
    if (isCommentRowElement(rowElement)) {
      const target = resolveCommentHistoryTarget(rowElement, column);
      return target ? [target] : [];
    }
    const target = resolveTargetCell(rowElement, tableRow, column);
    return target && !shouldSkipComplexTableCell(tableRow, target, column) ? [target] : [];
  });
}

function logTableEditStart(
  rowElement: HTMLElement,
  columnName: string,
  newValue: string,
  tableRow: TableRow
) {
  logger.debug('Starting table edit', {
    columnName,
    newValue,
    rowElementTag: rowElement.tagName,
    rowElementId: rowElement.id,
    id: tableRow.id,
    data: tableRow.data,
    cellTypes: tableRow.cellTypes,
  });
}

function applyValueToTableCell(
  targetCell: HTMLElement,
  newValue: string,
  updateTextPreservingStructure: (element: HTMLElement, newValue: string) => void
) {
  const link = targetCell.querySelector('a');
  if (link) {
    updateTextPreservingStructure(link as HTMLElement, newValue);
    logger.debug('Updated link text in table cell', newValue);
    return;
  }

  const target = targetCell.querySelector('.stringView, .cellInsider') || targetCell;
  updateTextPreservingStructure(target as HTMLElement, newValue);
  logger.debug('Updated table cell', newValue);
}

export function applyTableEdit(
  rowElement: HTMLElement,
  columnName: string,
  newValue: string,
  tableRow: TableRow,
  updateTextPreservingStructure: (element: HTMLElement, newValue: string) => void
): boolean {
  logTableEditStart(rowElement, columnName, newValue, tableRow);

  if (isCommentRowElement(rowElement)) {
    logger.debug('Detected comment row, using comment-specific logic');
    return applyCommentEdit(rowElement, columnName, newValue, updateTextPreservingStructure);
  }

  const targetCell = resolveTargetCell(rowElement, tableRow, columnName);
  if (!targetCell) {
    logger.warn('Cell not found for column, skipping', {
      columnName,
      rowId: tableRow.id,
      targetId: tableRow.targetRef?.sniptaleId,
      rowTag: rowElement.tagName,
      rowAnchorMatches: rowElement.getAttribute('data-sniptale-id') === tableRow.id,
      bodyCellCount: rowElement.querySelectorAll('td').length,
      hasHeader: Boolean(rowElement.closest('table')?.querySelector('thead th')),
    });
    return false;
  }

  if (shouldSkipComplexTableCell(tableRow, targetCell, columnName)) {
    return false;
  }

  applyValueToTableCell(targetCell, newValue, updateTextPreservingStructure);
  return true;
}
