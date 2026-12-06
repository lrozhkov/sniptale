import type { FieldNode, SectionNode, TableNode } from '@sniptale/runtime-contracts/dom-tree';
import { getDefaultTreeNodeState } from '../tree/helpers';
import type { TreeRenderProps } from '../tree/types';
import { FieldRow } from './field-row';
import { TableSection } from './table';

type TreeSectionChildrenProps = {
  section: SectionNode;
  treeRenderProps: TreeRenderProps;
};

export function TreeSectionChildren({ section, treeRenderProps }: TreeSectionChildrenProps) {
  return (
    <div
      className="sniptale-ai-tree-children"
      style={{
        marginLeft: '14px',
        paddingLeft: '8px',
        marginTop: '4px',
        borderLeft: '1px solid var(--sniptale-color-border-subtle)',
      }}
    >
      {section.children.map((child) => {
        if (child.type === 'field') {
          const state = getDefaultTreeNodeState(child.id, true, treeRenderProps);
          return (
            <FieldRow
              key={child.id}
              field={child as FieldNode}
              state={{
                ...state,
                selected: treeRenderProps.coverage
                  ? Boolean(treeRenderProps.coverage.get(child.id)?.selected)
                  : state.selected,
              }}
              disabled={
                treeRenderProps.disabled || treeRenderProps.coverage?.get(child.id)?.total === 0
              }
              toggleSelected={treeRenderProps.toggleSelected}
            />
          );
        }

        if (child.type === 'table') {
          return (
            <TableSection
              key={child.id}
              table={child as TableNode}
              treeRenderProps={treeRenderProps}
            />
          );
        }

        return null;
      })}
    </div>
  );
}
