import { useMemo } from 'react';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeNodeState } from '../types';
import { getSelectionFlags } from './flags';
import { buildSelectedDataProjection, serializeSelectedDataProjection } from './payload';
import { getAllPayloadLeafCounts, getDataSpoilerSummary, getPayloadLeafCounts } from './summary';

export function useSelectedDataState(props: {
  excludedColumns: Map<string, string[]>;
  treeData: ParsedDOMTree | null;
  treeState: Map<string, TreeNodeState>;
}) {
  const { excludedColumns, treeData, treeState } = props;

  const selectedProjection = useMemo(() => {
    if (!treeData) {
      return null;
    }

    return buildSelectedDataProjection(excludedColumns, treeData, treeState);
  }, [excludedColumns, treeData, treeState]);

  const selectedData = useMemo(
    () => serializeSelectedDataProjection(selectedProjection),
    [selectedProjection]
  );
  const selectedCounts = useMemo(
    () => getPayloadLeafCounts(selectedProjection),
    [selectedProjection]
  );

  const allCounts = useMemo(
    () => (treeData ? getAllPayloadLeafCounts(treeData) : new Map<string, number>()),
    [treeData]
  );
  const spoilerSummary = useMemo(
    () => getDataSpoilerSummary(treeData, treeState, excludedColumns, selectedCounts, allCounts),
    [treeData, treeState, excludedColumns, selectedCounts, allCounts]
  );

  const { isAnyExpanded, isAnySelected } = useMemo(() => getSelectionFlags(treeState), [treeState]);

  return {
    allCounts,
    isAnyExpanded,
    isAnySelected,
    selectedCounts,
    selectedData,
    spoilerSummary,
  };
}
