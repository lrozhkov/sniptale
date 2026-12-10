import type { Logger } from '@sniptale/platform/observability/logger/types';
import type { AIEditChange, FieldNode, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { applyEditToElement } from '../element';
import { findFieldElementById } from '../../target-resolution/field-search';

export function applyFieldChange(
  tree: ParsedDOMTree,
  change: Extract<AIEditChange, { type: 'field' }>,
  logger: Pick<Logger, 'warn'>
) {
  const result = findFieldElementById(change.fieldId, tree);
  if (!result) {
    logger.warn('AI field target not found', change.fieldId);
    return false;
  }

  return applyResolvedFieldChange(result, change);
}

export function applyResolvedFieldChange(
  result: { element: HTMLElement; node: FieldNode },
  change: Extract<AIEditChange, { type: 'field' }>
): boolean {
  applyEditToElement(result.element, change.newValue, result.node);
  return true;
}
