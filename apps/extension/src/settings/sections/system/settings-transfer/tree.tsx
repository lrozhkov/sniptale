import { useEffect, useMemo, useState } from 'react';
import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import { translate } from '../../../../platform/i18n';
import { settingsEmptyStateClassName } from '../../../section-surface';
import { buildTransferDisplayTree } from './tree-groups';
import {
  filterDisplayTransferTree,
  flattenDisplayTreeNodes,
  flattenTransferTreeNodes,
  flattenVisibleDisplayTreeNodes,
} from './tree-model';
import { SettingsTransferTreeNodeItem } from './tree-node';
import { useSettingsTransferTreeNavigation } from './tree-navigation';
import { SettingsTransferTreeToolbar } from './tree-toolbar';

const defaultTreeListMaxHeightClassName = 'max-h-[clamp(10rem,calc(100dvh-23rem),26rem)]';

export function SettingsTransferTree(props: {
  nodes: readonly SettingsTransferTreeNode[];
  selected: ReadonlySet<string>;
  disabled?: boolean;
  listMaxHeightClassName?: string;
  onToggle: (node: SettingsTransferTreeNode, checked: boolean) => void;
  onBulkToggle: (nodes: readonly SettingsTransferTreeNode[], checked: boolean) => void;
}) {
  const allTransferNodes = useMemo(() => flattenTransferTreeNodes(props.nodes), [props.nodes]);
  const displayTree = useMemo(() => buildTransferDisplayTree(props.nodes), [props.nodes]);
  const allDisplayNodes = useMemo(() => flattenDisplayTreeNodes(displayTree), [displayTree]);
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = useMemo(
    () => filterDisplayTransferTree(displayTree, normalizedQuery),
    [displayTree, normalizedQuery]
  );
  const expandableIds = useMemo(
    () =>
      new Set(allDisplayNodes.filter((node) => node.children.length > 0).map((node) => node.id)),
    [allDisplayNodes]
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(expandableIds));
  useEffect(() => {
    setExpandedIds(new Set(expandableIds));
  }, [expandableIds]);
  useEffect(() => {
    if (!normalizedQuery) return;
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const node of flattenDisplayTreeNodes(filtered.nodes)) {
        if (node.children.length > 0) next.add(node.id);
      }
      return next;
    });
  }, [filtered.nodes, normalizedQuery]);

  const visibleNodes = useMemo(
    () => flattenVisibleDisplayTreeNodes(filtered.nodes, expandedIds),
    [expandedIds, filtered.nodes]
  );
  const bulkNodes = normalizedQuery ? filtered.bulkNodes : props.nodes;
  const scopeNodes = normalizedQuery
    ? allTransferNodes.filter((node) => filtered.matchedIds.has(node.id))
    : allTransferNodes;
  const isScopeSelected =
    scopeNodes.length > 0 && scopeNodes.every((node) => props.selected.has(node.id));
  const visibleExpandableIds = flattenDisplayTreeNodes(filtered.nodes)
    .filter((node) => node.children.length > 0)
    .map((node) => node.id);
  const isVisibleTreeExpanded =
    visibleExpandableIds.length > 0 && visibleExpandableIds.every((id) => expandedIds.has(id));
  const toggleExpanded = (id: string, expanded?: boolean) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      const nextExpanded = expanded ?? !next.has(id);
      if (nextExpanded) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const navigation = useSettingsTransferTreeNavigation({
    visibleNodes,
    expandedIds,
    onToggleExpanded: toggleExpanded,
  });
  const toggleVisibleExpansion = () => {
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const id of visibleExpandableIds) {
        if (isVisibleTreeExpanded) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  return (
    <div className="min-w-0">
      <SettingsTransferTreeToolbar
        query={query}
        matchCount={filtered.matchedIds.size}
        expandableCount={visibleExpandableIds.length}
        scopeCount={scopeNodes.length}
        scopeSelected={isScopeSelected}
        expanded={isVisibleTreeExpanded}
        disabled={props.disabled ?? false}
        onQueryChange={setQuery}
        onToggleExpansion={toggleVisibleExpansion}
        onToggleScope={() => props.onBulkToggle(bulkNodes, !isScopeSelected)}
      />
      <div
        className={[
          props.listMaxHeightClassName ?? defaultTreeListMaxHeightClassName,
          'overflow-y-auto overscroll-contain border-t border-[var(--sniptale-color-border-soft)] py-1.5 pr-1',
        ].join(' ')}
      >
        {filtered.nodes.length > 0 ? (
          <ul
            role="tree"
            aria-label={translate('settings.settingsTransfer.treeLabel')}
            className="space-y-0.5"
            onKeyDown={navigation.handleKeyDown}
          >
            {filtered.nodes.map((node) => (
              <SettingsTransferTreeNodeItem
                key={node.id}
                selected={props.selected}
                disabled={props.disabled ?? false}
                onToggle={props.onToggle}
                onBulkToggle={props.onBulkToggle}
                node={node}
                level={1}
                activeId={navigation.activeId}
                expandedIds={expandedIds}
                onActivate={navigation.onActivate}
                onToggleExpanded={toggleExpanded}
                registerTreeItem={navigation.registerTreeItem}
                registerCheckbox={navigation.registerCheckbox}
              />
            ))}
          </ul>
        ) : (
          <p className={settingsEmptyStateClassName}>
            {translate('settings.settingsTransfer.noSearchResults')}
          </p>
        )}
      </div>
    </div>
  );
}
