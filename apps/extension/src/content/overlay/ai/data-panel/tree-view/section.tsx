import { translate } from '../../../../../platform/i18n';
import type { SectionNode } from '@sniptale/runtime-contracts/dom-tree';
import { getDefaultTreeNodeState } from '../tree/helpers';
import type { TreeRenderProps } from '../tree/types';
import { TreeSectionChildren } from './section-children';
import { ExpandIcon } from './tree-icons';

export function TreeSection({
  section,
  treeRenderProps,
}: {
  section: SectionNode;
  treeRenderProps: TreeRenderProps;
}) {
  const state = getDefaultTreeNodeState(section.id, true, treeRenderProps);
  const coverage = treeRenderProps.coverage?.get(section.id);
  const selected = coverage
    ? coverage.total > 0 && coverage.selected === coverage.total
    : state.selected;
  const mixed = Boolean(coverage && coverage.selected > 0 && coverage.selected < coverage.total);
  const rowClasses = ['sniptale-tree-row', (selected || mixed) && 'sniptale-tree-row-selected']
    .filter(Boolean)
    .join(' ');

  return (
    <div style={{ marginBottom: '8px' }}>
      <div className={rowClasses}>
        <input
          type="checkbox"
          className="sniptale-checkbox"
          checked={selected}
          aria-checked={mixed ? 'mixed' : selected}
          ref={(input) => {
            if (input) input.indeterminate = mixed;
          }}
          disabled={treeRenderProps.disabled || coverage?.available === 0}
          aria-label={section.title}
          onChange={() =>
            treeRenderProps.toggleSelected(
              section.id,
              !(coverage ? coverage.selected === coverage.available : selected)
            )
          }
          onClick={(event) => event.stopPropagation()}
        />
        <button
          type="button"
          className="sniptale-expand-btn"
          aria-expanded={state.expanded}
          onClick={() => treeRenderProps.toggleExpanded(section.id)}
          title={
            state.expanded ? translate('aiModal.collapseTitle') : translate('aiModal.expandTitle')
          }
        >
          <ExpandIcon expanded={state.expanded} size={12} />
        </button>
        <span
          className="sniptale-ai-section-title"
          onClick={() => treeRenderProps.toggleExpanded(section.id)}
        >
          {section.title}
        </span>
      </div>
      {state.expanded ? (
        <TreeSectionChildren section={section} treeRenderProps={treeRenderProps} />
      ) : null}
    </div>
  );
}
