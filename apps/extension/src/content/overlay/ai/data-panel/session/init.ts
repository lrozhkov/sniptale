import { useEffect } from 'react';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeNodeState } from '../types';
import { buildInitialTreeState } from './tree';

export function useTreeDataInitialization(props: {
  onSelectedDataChange: (selectedData: string) => void;
  setExcludedColumns: React.Dispatch<React.SetStateAction<Map<string, string[]>>>;
  setTreeState: React.Dispatch<React.SetStateAction<Map<string, TreeNodeState>>>;
  treeData: ParsedDOMTree | null;
}) {
  const { onSelectedDataChange, setExcludedColumns, setTreeState, treeData } = props;

  useEffect(() => {
    if (!treeData) {
      setTreeState(new Map());
      setExcludedColumns(new Map());
      onSelectedDataChange('');
      return;
    }

    setTreeState(buildInitialTreeState(treeData));
    setExcludedColumns(
      new Map(
        treeData.structure.flatMap((section) =>
          section.children.flatMap((child) =>
            child.type === 'table' && child.excludedColumns?.length
              ? [[child.id, child.excludedColumns] as [string, string[]]]
              : []
          )
        )
      )
    );
  }, [onSelectedDataChange, setExcludedColumns, setTreeState, treeData]);
}
