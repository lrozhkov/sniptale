import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import type { TranslationKey } from '../../../../platform/i18n';
import { translate } from '../../../../platform/i18n';
import type { TransferDisplayTreeNode } from './tree-groups';

export function getTransferNodeDisplayName(node: SettingsTransferTreeNode): string {
  return node.kind === 'item' ? node.labelKey : translate(node.labelKey as TranslationKey);
}

export function getDisplayNodeName(node: TransferDisplayTreeNode): string {
  return node.kind === 'group' ? translate(node.labelKey) : getTransferNodeDisplayName(node.node);
}

export function collectTransferRoots(
  nodes: readonly TransferDisplayTreeNode[]
): SettingsTransferTreeNode[] {
  return nodes.flatMap((node) =>
    node.kind === 'transfer' ? [node.node] : collectTransferRoots(node.children)
  );
}

export function collectTransferDescendants(
  nodes: readonly TransferDisplayTreeNode[]
): SettingsTransferTreeNode[] {
  return nodes.flatMap((node) =>
    node.kind === 'transfer'
      ? [node.node, ...flattenTransferTreeNodes(node.node.children)]
      : collectTransferDescendants(node.children)
  );
}

export function filterDisplayTransferTree(
  nodes: readonly TransferDisplayTreeNode[],
  query: string
): {
  nodes: TransferDisplayTreeNode[];
  matchedIds: Set<string>;
  bulkNodes: SettingsTransferTreeNode[];
} {
  if (!query) {
    return {
      nodes: [...nodes],
      matchedIds: new Set(collectTransferDescendants(nodes).map((node) => node.id)),
      bulkNodes: collectTransferRoots(nodes),
    };
  }
  const matchedIds = new Set<string>();
  const bulkNodes: SettingsTransferTreeNode[] = [];
  const visit = (node: TransferDisplayTreeNode): TransferDisplayTreeNode | null => {
    if (displayNodeMatches(node, query)) {
      if (node.kind === 'transfer') {
        matchedIds.add(node.id);
        bulkNodes.push(node.node);
      } else {
        for (const root of collectTransferRoots(node.children)) bulkNodes.push(root);
        for (const item of collectTransferDescendants(node.children)) matchedIds.add(item.id);
      }
      return node;
    }
    const children = node.children.flatMap((child) => {
      const filtered = visit(child);
      return filtered ? [filtered] : [];
    });
    return children.length > 0 ? { ...node, children } : null;
  };
  return {
    nodes: nodes.flatMap((node) => {
      const filtered = visit(node);
      return filtered ? [filtered] : [];
    }),
    matchedIds,
    bulkNodes,
  };
}

export function flattenDisplayTreeNodes(
  nodes: readonly TransferDisplayTreeNode[]
): TransferDisplayTreeNode[] {
  return nodes.flatMap((node) => [node, ...flattenDisplayTreeNodes(node.children)]);
}

export function flattenVisibleDisplayTreeNodes(
  nodes: readonly TransferDisplayTreeNode[],
  expandedIds: ReadonlySet<string>
): TransferDisplayTreeNode[] {
  return nodes.flatMap((node) => [
    node,
    ...(expandedIds.has(node.id) ? flattenVisibleDisplayTreeNodes(node.children, expandedIds) : []),
  ]);
}

export function flattenTransferTreeNodes(
  nodes: readonly SettingsTransferTreeNode[]
): SettingsTransferTreeNode[] {
  return nodes.flatMap((node) => [node, ...flattenTransferTreeNodes(node.children)]);
}

function displayNodeMatches(node: TransferDisplayTreeNode, query: string): boolean {
  const displayName = getDisplayNodeName(node).toLocaleLowerCase();
  if (displayName.includes(query)) return true;
  return node.kind === 'transfer' && node.id.toLocaleLowerCase().includes(query);
}
