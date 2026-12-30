import {
  ArrowDown,
  ArrowUp,
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  Group,
  Layers3,
  Trash2,
  Ungroup,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { EditorLayerItem } from '../../../features/editor/document/types';
import { primaryAriaShortcut } from '../../../features/keyboard-shortcuts/hotkey-format';
import { translate } from '../../../platform/i18n';
import { useEditorController } from '../../application/controller-context';
import { EditorIconButton } from '../../chrome/ui';
import {
  canDeleteLayerSelection,
  canDuplicateLayerSelection,
  canMergeLayerSelection,
  canGroupLayerSelection,
  canUngroupLayerSelection,
  canReorderLayerSelection,
  getLayerActionDescription,
} from './helpers';

interface LayerSelectionAction {
  danger?: true;
  description?: string;
  shortcut?: string;
  enabled: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}

const actionGroupClassName = 'flex items-center gap-1';
const massActionGroupClassName =
  'flex items-center gap-1 border-l border-[color:var(--sniptale-color-border-soft)] pl-2';

function buildReorderActions(
  controller: ReturnType<typeof useEditorController>,
  layers: EditorLayerItem[]
): LayerSelectionAction[] {
  const canReorder = canReorderLayerSelection(layers);

  return [
    {
      enabled: canReorder,
      icon: ArrowUpToLine,
      label: translate('editor.toolbar.frontLayer'),
      onClick: () => controller.bringSelectionToFront(),
    },
    {
      enabled: canReorder,
      icon: ArrowUp,
      label: translate('editor.toolbar.raiseSelection'),
      onClick: () => controller.bringForwardSelection(),
    },
    {
      enabled: canReorder,
      icon: ArrowDown,
      label: translate('editor.toolbar.lowerSelection'),
      onClick: () => controller.sendBackwardSelection(),
    },
    {
      enabled: canReorder,
      icon: ArrowDownToLine,
      label: translate('editor.toolbar.backLayer'),
      onClick: () => controller.sendSelectionToBack(),
    },
  ];
}

function buildMassActions(
  controller: ReturnType<typeof useEditorController>,
  layers: EditorLayerItem[]
): LayerSelectionAction[] {
  const ungroup = canUngroupLayerSelection(layers);
  return [
    {
      enabled: canMergeLayerSelection(layers),
      icon: Layers3,
      label: translate('editor.toolbar.mergeLayers'),
      onClick: () => void controller.mergeSelectedLayers(),
    },
    {
      enabled: ungroup || canGroupLayerSelection(layers),
      icon: ungroup ? Ungroup : Group,
      label: translate(ungroup ? 'editor.toolbar.ungroupLayers' : 'editor.toolbar.groupLayers'),
      onClick: () => {
        if (ungroup) controller.ungroupSelectedLayers();
        else controller.groupSelectedLayers();
      },
    },
    {
      enabled: canDuplicateLayerSelection(layers),
      icon: Copy,
      label: translate('editor.toolbar.duplicateLayer'),
      description: translate('editor.toolbar.duplicateLayerHint'),
      shortcut: primaryAriaShortcut('D'),
      onClick: () => void controller.duplicateSelection(),
    },
    {
      danger: true,
      enabled: canDeleteLayerSelection(layers),
      icon: Trash2,
      label: translate('editor.toolbar.deleteLayer'),
      shortcut: 'Delete',
      onClick: () => controller.deleteSelection(),
    },
  ];
}

function LayerSelectionActionGroup(props: {
  actions: LayerSelectionAction[];
  className: string;
  dataUi: string;
  selectedObjectCount: number;
  children?: React.ReactNode;
}) {
  return (
    <div data-ui={props.dataUi} className={props.className}>
      {props.children}
      {props.actions.map((action) => (
        <EditorIconButton
          key={action.label}
          variant="utility"
          title={action.label}
          data-hint-description={getLayerActionDescription(action, props.selectedObjectCount)}
          aria-keyshortcuts={action.enabled ? action.shortcut : undefined}
          onClick={action.onClick}
          disabled={!action.enabled}
          {...(action.danger === undefined ? {} : { danger: action.danger })}
        >
          <action.icon size={14} strokeWidth={2} />
        </EditorIconButton>
      ))}
    </div>
  );
}

export function LayerSelectionActions(props: {
  layers: EditorLayerItem[];
  selectedObjectCount: number;
}) {
  const controller = useEditorController();
  const reorderActions = buildReorderActions(controller, props.layers);
  const massActions = buildMassActions(controller, props.layers);

  return (
    <div className="border-b border-[color:var(--sniptale-color-border-soft)] px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <LayerSelectionActionGroup
          actions={reorderActions}
          selectedObjectCount={props.selectedObjectCount}
          className={actionGroupClassName}
          dataUi="editor.layers.selection-actions.reorder-group"
        />
        <LayerSelectionActionGroup
          actions={massActions}
          selectedObjectCount={props.selectedObjectCount}
          className={massActionGroupClassName}
          dataUi="editor.layers.selection-actions.mass-group"
        />
      </div>
    </div>
  );
}
