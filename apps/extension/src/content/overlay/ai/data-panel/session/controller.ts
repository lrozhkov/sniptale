import { useLayoutEffect, useMemo, useState } from 'react';
import { createLogger } from '@sniptale/platform/observability/logger';
import { useDataPanelBaseState } from './base';
import { useTreeDataInitialization } from './init';
import { getAllPayloadLeafCounts, getSelectionCoverage } from './summary';
import { useSelectedDataState } from './selected';
import { createAIModalDataPanelActions } from './actions';
import type { AIModalDataPanelProps } from '../types';
import { syncAncestorSelection } from '../tree/mutation';
import { buildAIModalDataPanelViewState } from './view-state';
import {
  filterAIModalTreeData,
  filterAIModalTreeDataBySelection,
  getAIModalTreeNodeIds,
} from '../tree/filter';

const logger = createLogger({ namespace: 'ContentAiDataPanelState' });

function countSelectedNodes(treeState: Map<string, { selected: boolean }>) {
  return [...treeState.values()].filter((state) => state.selected).length;
}

function useSelectedDataChangeEffect(args: {
  base: ReturnType<typeof useDataPanelBaseState>;
  derived: ReturnType<typeof useSelectedDataState>;
  onSelectedDataChange: (selectedData: string) => void;
  treeData: AIModalDataPanelProps['treeData'];
}): void {
  const { base, derived, onSelectedDataChange, treeData } = args;

  useLayoutEffect(() => {
    logger.debug('AI pick selectedData changed', {
      derivedLength: derived.selectedData.length,
      hasTreeData: Boolean(treeData),
      selectedIdsCount: countSelectedNodes(base.treeState),
    });
    onSelectedDataChange(derived.selectedData);
  }, [base.treeState, derived.selectedData, onSelectedDataChange, treeData]);
}

function logDataPanelRenderState(args: { selectedData: string; selectedDataProp: string }): void {
  logger.debug('AI pick data-panel render state', {
    derivedLength: args.selectedData.length,
    effectiveLength: args.selectedData.length,
    selectedDataPropLength: args.selectedDataProp.length,
    selectedDataPropMatchesDerived: args.selectedDataProp === args.selectedData,
  });
}

export function useAIModalDataPanelState({
  treeData,
  onSelectedDataChange,
  selectedData,
}: Pick<AIModalDataPanelProps, 'onSelectedDataChange' | 'selectedData' | 'treeData'>) {
  const base = useDataPanelBaseState();
  const [filterQuery, setFilterQuery] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);

  useTreeDataInitialization({
    onSelectedDataChange,
    setExcludedColumns: base.setExcludedColumns,
    setIsDataSpoilerOpen: base.setIsDataSpoilerOpen,
    setTreeState: base.setTreeState,
    treeData,
  });

  const derived = useSelectedDataState({
    excludedColumns: base.excludedColumns,
    treeData,
    treeState: base.treeState,
  });
  const { selectedCounts } = derived;
  const eligibleCounts = useMemo(
    () =>
      treeData
        ? getAllPayloadLeafCounts(treeData, base.excludedColumns)
        : new Map<string, number>(),
    [treeData, base.excludedColumns]
  );
  const filteredTreeData = useMemo(() => {
    if (!treeData) return null;
    const queryFilteredTree = filterAIModalTreeData(treeData, filterQuery);
    return showSelectedOnly
      ? filterAIModalTreeDataBySelection(
          queryFilteredTree,
          new Map([...selectedCounts.keys()].map((id) => [id, { selected: true }])),
          true
        )
      : queryFilteredTree;
  }, [selectedCounts, filterQuery, showSelectedOnly, treeData]);
  const filteredIds = useMemo(() => {
    return filteredTreeData
      ? getAIModalTreeNodeIds(filteredTreeData).filter((id) => eligibleCounts.has(id))
      : [];
  }, [eligibleCounts, filteredTreeData]);
  const isFilteredSelectionComplete =
    filteredIds.length > 0 && filteredIds.every((id) => selectedCounts.has(id));
  const coverage = useMemo(
    () =>
      filteredTreeData
        ? getSelectionCoverage(filteredTreeData, derived.allCounts, selectedCounts, eligibleCounts)
        : new Map(),
    [filteredTreeData, derived.allCounts, selectedCounts, eligibleCounts]
  );

  useSelectedDataChangeEffect({ base, derived, onSelectedDataChange, treeData });
  const actions = createAIModalDataPanelActions({ base, derived, treeData });

  logDataPanelRenderState({
    selectedData: derived.selectedData,
    selectedDataProp: selectedData,
  });

  const viewState = buildAIModalDataPanelViewState({
    actions,
    base,
    derived: {
      ...derived,
      selectedData: derived.selectedData,
    },
  });
  return {
    ...viewState,
    coverage,
    filteredCount: filteredIds.length,
    filterQuery,
    setFilterQuery,
    setShowSelectedOnly,
    showSelectedOnly,
    filteredTreeData,
    isFilteredSelectionComplete,
    toggleVisibleNode: (id: string, selected?: boolean) => {
      if (!filteredTreeData || !treeData) return;
      base.setTreeState((prev) => {
        const next = new Map(prev);
        const section = filteredTreeData.structure.find((entry) => entry.id === id);
        const table = filteredTreeData.structure
          .flatMap((entry) => entry.children)
          .find((entry) => entry.id === id && entry.type === 'table');
        const ids = section
          ? getAIModalTreeNodeIds({ ...filteredTreeData, structure: [section] })
          : table?.type === 'table'
            ? table.rows.map((row) => row.id)
            : [id];
        for (const leafId of ids) {
          const node = next.get(leafId);
          if (node && eligibleCounts.has(leafId))
            next.set(leafId, { ...node, selected: selected ?? !node.selected });
        }
        syncAncestorSelection(next, treeData);
        return next;
      });
    },
    toggleSelectFiltered: () => {
      if (!treeData || !filteredIds.length) return;
      base.setTreeState((prev) => {
        const next = new Map(prev);
        for (const id of filteredIds) {
          const node = next.get(id);
          if (node) next.set(id, { ...node, selected: !isFilteredSelectionComplete });
        }
        syncAncestorSelection(next, treeData);
        return next;
      });
    },
  };
}
