import { ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import { translate } from '../../../../platform/i18n';
import type { TransferDisplayTreeNode } from './tree-groups';
import {
  collectTransferDescendants,
  collectTransferRoots,
  flattenTransferTreeNodes,
  getDisplayNodeName,
} from './tree-model';

const requiredBadgeClassName =
  'shrink-0 text-[11px] leading-4 text-[var(--sniptale-color-text-muted)]';
const treeRowClassName = [
  'flex min-h-7 items-center gap-1 rounded-[4px] px-1 transition-colors',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'group-focus-visible/treeitem:bg-[var(--sniptale-color-surface-hover)]',
  'group-focus-visible/treeitem:ring-1 group-focus-visible/treeitem:ring-inset',
  'group-focus-visible/treeitem:ring-[var(--sniptale-color-border-strong)]',
].join(' ');
const treeLabelBaseClassName = 'min-w-0 flex-1 truncate text-[13px] leading-[18px]';
const treeItemClassName = 'group/treeitem outline-none';
const treeToggleButtonClassName = [
  'grid size-6 shrink-0 place-items-center rounded-[4px]',
  'text-[var(--sniptale-color-text-muted)] transition-colors',
  'hover:bg-[var(--sniptale-color-surface-hover)] hover:text-[var(--sniptale-color-text-primary)]',
].join(' ');

type SettingsTransferTreeNodeProps = {
  node: TransferDisplayTreeNode;
  required?: boolean;
  disabled?: boolean;
  level: number;
  selected: ReadonlySet<string>;
  onToggle: (node: SettingsTransferTreeNode, checked: boolean) => void;
  onBulkToggle: (nodes: readonly SettingsTransferTreeNode[], checked: boolean) => void;
  activeId: string;
  expandedIds: ReadonlySet<string>;
  onActivate: (id: string) => void;
  onToggleExpanded: (id: string) => void;
  registerTreeItem: (id: string, element: HTMLLIElement | null) => void;
  registerCheckbox: (id: string, element: HTMLInputElement | null) => void;
};

function isTransferNodeRequired(
  node: SettingsTransferTreeNode,
  selected: ReadonlySet<string>,
  inheritedRequired?: boolean
): boolean {
  return Boolean(inheritedRequired) || node.requiredBy.some((id) => selected.has(id));
}

function resolveNodeSelectionState(
  displayNode: TransferDisplayTreeNode,
  selected: ReadonlySet<string>,
  inheritedRequired?: boolean
) {
  if (displayNode.kind === 'group') {
    const transferRoots = collectTransferRoots(displayNode.children);
    const transferDescendants = collectTransferDescendants(displayNode.children);
    const selectedCount = transferDescendants.filter((item) => selected.has(item.id)).length;
    const checked = transferDescendants.length > 0 && selectedCount === transferDescendants.length;
    const indeterminate = selectedCount > 0 && selectedCount < transferDescendants.length;
    const required =
      checked &&
      transferRoots.length > 0 &&
      transferRoots.every((root) => isTransferNodeRequired(root, selected, inheritedRequired));
    const allUnselectable =
      transferDescendants.length === 0 || transferRoots.every((root) => !root.selectable);
    return {
      checked,
      indeterminate,
      required,
      disabled: allUnselectable || required,
      transferRoots,
    };
  }
  const transferNode = displayNode.node;
  const descendants = flattenTransferTreeNodes(transferNode.children);
  const selfSelected = selected.has(transferNode.id);
  const selectedDescendants = descendants.filter((item) => selected.has(item.id)).length;
  const hasPartialDescendants =
    descendants.length > 0 && selectedDescendants > 0 && selectedDescendants < descendants.length;
  const indeterminate = hasPartialDescendants || (!selfSelected && selectedDescendants > 0);
  const checked = selfSelected && !indeterminate;
  const required =
    selfSelected && isTransferNodeRequired(transferNode, selected, inheritedRequired);
  return {
    checked,
    indeterminate,
    required,
    disabled: !transferNode.selectable || required,
    transferRoots: null,
  };
}

export function SettingsTransferTreeNodeItem(props: SettingsTransferTreeNodeProps) {
  const checkboxRef = useRef<HTMLInputElement>(null);
  const state = resolveNodeSelectionState(props.node, props.selected, props.required);
  const disabled = Boolean(props.disabled) || state.disabled;
  const name = getDisplayNodeName(props.node);
  const title = props.node.kind === 'group' ? name : `${name} (${props.node.id})`;
  const expandable = props.node.children.length > 0;
  const expanded = expandable && props.expandedIds.has(props.node.id);
  const labelToneClassName =
    props.node.kind === 'group'
      ? 'font-medium text-[var(--sniptale-color-text-primary)]'
      : expandable
        ? 'font-normal text-[var(--sniptale-color-text-primary)]'
        : 'font-normal text-[var(--sniptale-color-text-secondary)]';

  useEffect(() => {
    if (checkboxRef.current) checkboxRef.current.indeterminate = state.indeterminate;
  }, [state.indeterminate]);

  const handleToggle = (nextChecked: boolean) => {
    if (props.disabled) return;
    if (props.node.kind === 'group') {
      if (state.transferRoots) props.onBulkToggle(state.transferRoots, nextChecked);
      return;
    }
    props.onToggle(props.node.node, nextChecked);
  };

  return (
    <li
      ref={(element) => props.registerTreeItem(props.node.id, element)}
      role="treeitem"
      aria-level={props.level}
      aria-checked={state.indeterminate ? 'mixed' : state.checked}
      aria-expanded={expandable ? expanded : undefined}
      tabIndex={props.activeId === props.node.id ? 0 : -1}
      onFocus={(event) => {
        if (event.currentTarget === event.target) props.onActivate(props.node.id);
      }}
      className={treeItemClassName}
    >
      <div className={treeRowClassName}>
        {expandable ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={translate(
              expanded
                ? 'settings.settingsTransfer.collapseNode'
                : 'settings.settingsTransfer.expandNode'
            )}
            onClick={() => props.onToggleExpanded(props.node.id)}
            className={treeToggleButtonClassName}
          >
            <ChevronRight
              aria-hidden="true"
              size={14}
              className={expanded ? 'rotate-90 transition-transform' : 'transition-transform'}
            />
          </button>
        ) : (
          <span aria-hidden="true" className="size-6 shrink-0" />
        )}
        <label
          className={[
            'flex min-w-0 flex-1 items-center gap-1.5 py-0.5',
            disabled ? 'cursor-default opacity-50' : 'cursor-pointer',
          ].join(' ')}
        >
          <input
            className="sniptale-parameter-check m-0! shrink-0 disabled:opacity-100!"
            disabled={disabled}
            ref={(element) => {
              checkboxRef.current = element;
              props.registerCheckbox(props.node.id, element);
            }}
            type="checkbox"
            checked={state.checked}
            tabIndex={-1}
            onChange={(event) => handleToggle(event.currentTarget.checked)}
          />
          <span className={`${treeLabelBaseClassName} ${labelToneClassName}`} title={title}>
            {name}
          </span>
          {state.required ? (
            <span className={requiredBadgeClassName}>
              {translate('settings.settingsTransfer.required')}
            </span>
          ) : null}
        </label>
      </div>
      {expanded ? (
        <ul
          role="group"
          className="ml-4 space-y-0.5 border-l border-[var(--sniptale-color-border-soft)] pl-2"
        >
          {props.node.children.map((child) => (
            <SettingsTransferTreeNodeItem
              key={child.id}
              {...props}
              node={child}
              required={state.required}
              level={props.level + 1}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
