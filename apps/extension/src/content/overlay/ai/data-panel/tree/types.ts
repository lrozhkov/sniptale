import type { SelectionCoverage } from '../session/summary';
import type { TreeNodeState } from '../types';

export interface TreeRenderProps {
  coverage?: ReadonlyMap<string, SelectionCoverage>;
  disabled?: boolean;
  excludedColumns: Map<string, string[]>;
  toggleColumnExclusion: (tableId: string, column: string) => void;
  toggleExpanded: (nodeId: string) => void;
  toggleSelected: (nodeId: string, selected?: boolean) => void;
  treeState: Map<string, TreeNodeState>;
}
