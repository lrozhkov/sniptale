import React from 'react';
import {
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Layers3,
  Minus,
  SquareMousePointer,
} from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate, useAppLocale } from '../../../platform/i18n';
import type { EditorLayerChild, EditorLayerItem } from '../../../features/editor/document/types';
import { getLayerIcon } from '../../chrome/tool-icons';
import { EditorIconButton, cx } from '../../chrome/ui';
import { LayerMaskControls } from './layer-mask-controls';
import { LayerRow } from './row';
import { useLayerPointerReorder } from './pointer-reorder';
import { useEditorController } from '../../application/controller-context';
import { LayerInsertImageControl } from './file-input';
import {
  EMPTY_STATE_CLASS_NAME,
  PANEL_ICON_CLASS_NAME,
  PANEL_ICON_SURFACE_CLASS_NAME,
} from './shared';
import type { EditorLayerEffectsOpenHandler } from './types';

const HEADER_FRAME_CLASS_NAME = 'flex h-14 w-full items-center justify-between px-3 transition';
const HEADER_COUNT_CLASS_NAME =
  'shrink-0 text-[12px] font-normal leading-4 tabular-nums ' +
  'text-[color:var(--sniptale-color-text-secondary)]';
const HEADER_ADD_IMAGE_CLASS_NAME =
  'h-[var(--sniptale-control-height)] min-h-[var(--sniptale-control-height)] ' +
  'shrink-0 gap-1.5 rounded-[var(--sniptale-control-radius)] px-2 text-[13px]';
const LIST_VIEWPORT_BASE_CLASS_NAME =
  'min-h-0 flex-1 space-y-1 overflow-x-hidden py-3 [scrollbar-width:thin]';
const GROUP_CHILD_BUTTON_CLASS_NAME =
  'flex min-h-8 w-full items-center gap-1 rounded-[4px] px-1 text-left text-[13px] leading-[18px]';
const GROUP_CHILD_FOCUS_CLASS_NAME =
  'focus-visible:outline-none focus-visible:ring-2 ' +
  'focus-visible:ring-[color:var(--sniptale-color-focus-ring)]';
const GROUP_CHILD_SELECTED_CLASS_NAME =
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-canvas-selection)_12%,transparent)] ' +
  'text-[color:var(--sniptale-color-canvas-selection)]';
const GROUP_CHILD_IDLE_CLASS_NAME =
  'text-[color:var(--sniptale-color-text-secondary)] ' +
  'hover:bg-[color:var(--sniptale-color-surface-hover)]';

type EditorInspectorLayersListProps = {
  layers: EditorLayerItem[];
  setDraggedLayerId: React.Dispatch<React.SetStateAction<string | null>>;
  setDragOverLayerId: React.Dispatch<React.SetStateAction<string | null>>;
  autoNavigateSelectedLayer?: boolean;
  onOpenLayerEffects: EditorLayerEffectsOpenHandler;
  listRef?: React.Ref<HTMLDivElement>;
  reserveScrollbarGutter?: boolean;
  scrollable?: boolean;
};

function getListViewportClassName(args: { reserveScrollbarGutter: boolean; scrollable: boolean }) {
  return cx(
    LIST_VIEWPORT_BASE_CLASS_NAME,
    args.scrollable ? 'overflow-y-auto' : 'overflow-y-hidden',
    args.reserveScrollbarGutter ? 'px-3 [scrollbar-gutter:stable]' : 'px-3'
  );
}

function EditorInspectorLayersHeaderTitle(props: { layerCount: number; streamlined: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
      {props.streamlined ? null : (
        <span className={cx(PANEL_ICON_CLASS_NAME, PANEL_ICON_SURFACE_CLASS_NAME)}>
          <Layers3 size={17} strokeWidth={2} />
        </span>
      )}
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate text-[14px] font-semibold leading-5 text-[color:var(--sniptale-color-text-primary)]">
          {translate('editor.toolbar.layersTitle')}
        </span>
        <span data-ui="editor.layers.count" className={HEADER_COUNT_CLASS_NAME}>
          {props.layerCount}
        </span>
      </span>
    </div>
  );
}

function EditorInspectorLayersHeaderActions(props: {
  autoNavigateSelectedLayer: boolean;
  expanded: boolean;
  streamlined: boolean;
  onCollapsePanel?: () => void;
  onToggle: () => void;
  onToggleAutoNavigateSelectedLayer: () => void;
  onOpenImages?: React.MouseEventHandler<HTMLButtonElement> | undefined;
}) {
  const handleClick = props.onCollapsePanel ?? props.onToggle;

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-ui="editor.layers.action-rail"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {props.onOpenImages ? (
        <ProductActionButton
          compact
          tone="secondary"
          title={translate('editor.imageLayerLibrary.addImage')}
          className={HEADER_ADD_IMAGE_CLASS_NAME}
          data-ui="editor.layers.add-image"
          aria-haspopup="dialog"
          onClick={props.onOpenImages}
        >
          <ImagePlus size={15} aria-hidden="true" />
          {translate('editor.imageLayerLibrary.addImage')}
        </ProductActionButton>
      ) : (
        <LayerInsertImageControl withLabel />
      )}
      <EditorIconButton
        variant="property"
        title={translate('editor.toolbar.layerAutoNavigate')}
        aria-pressed={props.autoNavigateSelectedLayer}
        active={props.autoNavigateSelectedLayer}
        data-ui="editor.layers.auto-navigate"
        onClick={props.onToggleAutoNavigateSelectedLayer}
      >
        <SquareMousePointer size={16} className="text-current" />
      </EditorIconButton>
      {props.streamlined ? null : (
        <EditorIconButton
          variant="utility"
          title={translate('editor.toolbar.layersTitle')}
          onClick={handleClick}
        >
          {props.onCollapsePanel ? (
            <Minus size={16} />
          ) : props.expanded ? (
            <ChevronDown size={16} />
          ) : (
            <ChevronUp size={16} />
          )}
        </EditorIconButton>
      )}
    </div>
  );
}

export function EditorInspectorLayersHeader({
  autoNavigateSelectedLayer = false,
  expanded,
  layerCount,
  onCollapsePanel,
  onOpenImages,
  onToggle,
  onToggleAutoNavigateSelectedLayer = () => undefined,
  streamlined = false,
}: {
  autoNavigateSelectedLayer?: boolean;
  expanded: boolean;
  layerCount: number;
  onCollapsePanel?: () => void;
  onOpenImages?: React.MouseEventHandler<HTMLButtonElement> | undefined;
  onToggle: () => void;
  onToggleAutoNavigateSelectedLayer?: () => void;
  streamlined?: boolean;
}) {
  return (
    <div className={HEADER_FRAME_CLASS_NAME}>
      <EditorInspectorLayersHeaderTitle layerCount={layerCount} streamlined={streamlined} />
      <EditorInspectorLayersHeaderActions
        autoNavigateSelectedLayer={autoNavigateSelectedLayer}
        expanded={expanded}
        streamlined={streamlined}
        {...(onCollapsePanel === undefined ? {} : { onCollapsePanel })}
        onToggle={onToggle}
        onOpenImages={onOpenImages}
        onToggleAutoNavigateSelectedLayer={onToggleAutoNavigateSelectedLayer}
      />
    </div>
  );
}

function GroupChildRows(props: { layers: EditorLayerChild[]; autoNavigateSelectedLayer: boolean }) {
  const controller = useEditorController();
  return (
    <div
      data-ui="editor.layers.group-children"
      className="ml-4 border-l border-[color:var(--sniptale-color-border-soft)] pl-2"
    >
      {props.layers.map((child) => (
        <div key={child.id}>
          <div className="flex items-center gap-1">
            {child.layerMask ? <LayerMaskControls layer={child} /> : null}
            <button
              type="button"
              title={child.name}
              aria-pressed={child.selected === true}
              data-ui="editor.layers.group-child"
              disabled={child.compoundPart && (child.locked || child.visible === false)}
              data-layer-id={child.id}
              data-editor-layer-id={child.id}
              data-parent-context={child.containsSelection || undefined}
              className={cx(
                GROUP_CHILD_BUTTON_CLASS_NAME,
                'min-w-0',
                GROUP_CHILD_FOCUS_CLASS_NAME,
                child.selected ? GROUP_CHILD_SELECTED_CLASS_NAME : GROUP_CHILD_IDLE_CLASS_NAME
              )}
              onClick={(event) =>
                controller.selectLayer(child.id, {
                  additive: !child.compoundPart && (event.ctrlKey || event.metaKey),
                  toggle: !child.compoundPart && (event.ctrlKey || event.metaKey),
                  range: !child.compoundPart && event.shiftKey,
                  focusViewport: props.autoNavigateSelectedLayer,
                })
              }
            >
              <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
                {getLayerIcon(child.type)}
              </span>
              <span className="truncate">{child.name}</span>
            </button>
          </div>
          {(child.selected || child.containsSelection) && child.groupChildren?.length ? (
            <GroupChildRows
              layers={child.groupChildren}
              autoNavigateSelectedLayer={props.autoNavigateSelectedLayer}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

export const EditorInspectorLayersList = React.memo(function EditorInspectorLayersList({
  layers,
  setDraggedLayerId,
  setDragOverLayerId,
  autoNavigateSelectedLayer = false,
  onOpenLayerEffects,
  listRef,
  reserveScrollbarGutter = false,
  scrollable = false,
}: EditorInspectorLayersListProps) {
  const locale = useAppLocale();
  const controller = useEditorController();
  const onMove = React.useCallback(
    (ids: readonly string[], beforeId: string | null) =>
      controller.reorderLayerBlock(ids, beforeId),
    [controller]
  );
  const reorder = useLayerPointerReorder({ layers, onMove, setDraggedLayerId, setDragOverLayerId });
  const dragBlocked = layers.some(
    (layer) => layer.selected && !layer.reorderable && (layer.immutable || layer.locked)
  );
  return (
    <div
      ref={listRef}
      data-ui="editor.layers.list-viewport"
      className={getListViewportClassName({ reserveScrollbarGutter, scrollable })}
    >
      {layers.length > 0 ? (
        reorder.layers.map((layer) => (
          <div key={layer.id} data-layer-reorder-row={layer.id}>
            <LayerRow
              layer={layer}
              locale={locale}
              draggedLayerId={
                reorder.draggingIds.includes(layer.id) ? layer.id : reorder.draggingId
              }
              dragBlocked={dragBlocked}
              onPointerStart={reorder.start}
              autoNavigateSelectedLayer={autoNavigateSelectedLayer}
              onOpenLayerEffects={onOpenLayerEffects}
            />
            {(layer.selected || layer.containsSelection) && layer.groupChildren?.length ? (
              <GroupChildRows
                layers={layer.groupChildren}
                autoNavigateSelectedLayer={autoNavigateSelectedLayer}
              />
            ) : null}
          </div>
        ))
      ) : (
        <div className={EMPTY_STATE_CLASS_NAME}>{translate('editor.toolbar.noLayers')}</div>
      )}
    </div>
  );
});
