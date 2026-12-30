import { useToolPropertiesSelection } from './tool-properties-selection';
import { CreateMaskButton, LayerMaskProperties } from './layer-mask-actions';
import { CompoundButton } from './compound-actions';
import type { CompoundActions } from '../../controller/layer-actions/compound';
import type { FabricObject } from 'fabric';
import type { DrawingFontFamily } from '../../../features/drawing/public';
import { isTextbox } from '../../controller/core/helpers';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { resolveToolbarSurfacePlacement } from '@sniptale/ui/floating-interactions/placement';
import { FLOATING_INTERACTION_ROOT_ATTRIBUTE } from '@sniptale/ui/floating-interactions/target';
import { useFloatingFocusOwner } from '../../../composition/frame-annotation-controls/popover/hooks';
import type { EditorTool } from '../../../features/editor/document/types';
import { FloatingChromeToolbar } from '@sniptale/ui/floating-chrome';
import { type CompactCommand } from '../../inspector/compact';
import type { EditorToolbarSelectionState } from '../toolbar/types';
import { useEditorController } from '../../application/controller-context';
import { EditorDrawingOptions } from '../../drawing/options';
import { readEditorDrawingObject } from '../../drawing/object/metadata';
import {
  DrawingSelectionActions,
  useDrawingSelectionDisclosure,
} from '../../../ui/drawing-tools/selection-actions';
import {
  canDeleteLayerSelection,
  canDuplicateLayerSelection,
  canGroupLayerSelection,
  canMergeLayerSelection,
  canReorderLayerSelection,
  canUngroupLayerSelection,
} from '../../inspector/layers/helpers';
import { createToolPropertiesGroups } from './tool-properties-groups';
import type { EditorFloatingDocumentController } from './document-bar';
import type { FloatingToolbarGroup } from './canvas-toolbar-model';
import { EditorRasterProperties, EditorRasterSelectionActions } from './raster-tools';
import { EditorVectorProperties } from './vector-tools';
import { ToolPropertiesButton } from './tool-properties-button';
import { useEditorTopChromeLayout } from './top-chrome-layout';

const TOOL_PROPERTIES_PAIR_CLASS_NAME = [
  'absolute z-40 flex w-max max-w-[calc(100vw-16px)] items-start gap-2 overflow-auto',
].join(' ');

function useToolRailPlacement(enabled: boolean, activeTool: string, centered: boolean) {
  const topChrome = useEditorTopChromeLayout();
  const placementKey = topChrome
    ? `${topChrome.toolRailPlacement}:${topChrome.toolRailLeftPx ?? ''}:${topChrome.toolRailTopPx ?? ''}`
    : '';
  const panelRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>();

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const toolbar = panel?.ownerDocument.querySelector('[data-ui="editor.floating.tool-rail"]');
    if (!enabled || !panel || !toolbar) return;
    const update = () => {
      const parent = panel.offsetParent?.getBoundingClientRect();
      const anchor = centered
        ? toolbar
        : (toolbar.querySelector(`[data-ui="editor.floating.tool-rail.${activeTool}"]`) ?? toolbar);
      const position = resolveToolbarSurfacePlacement({
        anchor: anchor.getBoundingClientRect(),
        toolbar: toolbar.getBoundingClientRect(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        width: panel.offsetWidth,
        height: panel.offsetHeight,
        placement: 'down',
        align: centered ? 'center' : 'start',
      });
      setStyle({
        ...position,
        left:
          Math.round(position.left * window.devicePixelRatio) / window.devicePixelRatio -
          (parent?.left ?? 0),
        top:
          Math.round(position.top * window.devicePixelRatio) / window.devicePixelRatio -
          (parent?.top ?? 0),
      });
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(toolbar);
    observer?.observe(panel);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [enabled, activeTool, centered, placementKey]);

  return { panelRef, style };
}

const TOOL_PROPERTIES_EXCLUDED_ACTIONS = new Set(['meta-technical-data']);

function flattenCommands(commandGroups: CompactCommand[][]): CompactCommand[] {
  return commandGroups
    .flat()
    .filter((command) => !TOOL_PROPERTIES_EXCLUDED_ACTIONS.has(command.id));
}

function useDismissToolProperties(
  surfaceRef: React.RefObject<HTMLDivElement | null>,
  activeGroupId: string | null,
  close: () => void
) {
  const focusOwner = useFloatingFocusOwner();
  const anchorEl = activeGroupId
    ? (surfaceRef.current?.querySelector<HTMLButtonElement>(
        `[data-ui="editor.floating.tool-properties.group.${activeGroupId}"]`
      ) ?? null)
    : null;

  useFloatingLayerDismissal({
    anchorEl,
    closeOnEscape: true,
    closeOnOutside: true,
    focusOwner,
    isOpen: activeGroupId !== null,
    onClose: close,
    shouldIgnoreOutsideEvent: (event) => {
      const target = event.target;
      const node = target instanceof Node ? target : null;
      const element = target instanceof Element ? target : (node?.parentElement ?? null);
      return Boolean(element?.closest(`[${FLOATING_INTERACTION_ROOT_ATTRIBUTE}="true"]`));
    },
    surfaceRef,
  });
}

function useToolPropertyGroups(commandGroups: CompactCommand[][]) {
  const commands = useMemo(() => flattenCommands(commandGroups), [commandGroups]);

  return useMemo(() => createToolPropertiesGroups(commands), [commands]);
}

function ToolPropertiesButtons(props: {
  activeGroupId: string | null;
  groups: FloatingToolbarGroup[];
  onToggle: (groupId: string) => void;
}) {
  return (
    <>
      {props.groups.map((group) => (
        <ToolPropertiesButton
          key={group.id}
          active={props.activeGroupId === group.id}
          group={group}
          onToggle={props.onToggle}
        />
      ))}
    </>
  );
}

interface EditorFloatingToolPropertiesRailProps {
  activeTool: EditorTool;
  collapsedDrawingOptionsTool: EditorTool | null;
  documentController: EditorFloatingDocumentController;
  hasImage: boolean;
  leftDrawerOpen: boolean;
  selection: EditorToolbarSelectionState;
}

function ToolSelectionActions({
  layers,
  disclosure,
  hasSelection,
  compound,
}: {
  layers: ReturnType<typeof useToolPropertiesSelection>['layers'];
  disclosure: ReturnType<typeof useDrawingSelectionDisclosure>;
  hasSelection: boolean;
  compound: CompoundActions | null;
}) {
  const controller = useEditorController();
  const selectedLayerCount = hasSelection ? layers.filter((layer) => layer.selected).length : 0;
  const canUngroup = hasSelection && canUngroupLayerSelection(layers);
  return (
    <FloatingChromeToolbar
      dataUi="editor.floating.selection-actions"
      className="shrink-0"
      keyboardNavigation
    >
      <DrawingSelectionActions
        disclosure={disclosure}
        shapeActions={compound ? <CompoundButton actions={compound} /> : null}
        canReorder={hasSelection && canReorderLayerSelection(layers)}
        canDuplicate={hasSelection && canDuplicateLayerSelection(layers)}
        canDelete={hasSelection && canDeleteLayerSelection(layers)}
        canDeselect={hasSelection}
        {...(selectedLayerCount > 1 || canUngroup
          ? {
              layerCombination: {
                canGroup: canGroupLayerSelection(layers),
                canMerge: canMergeLayerSelection(layers),
                canUngroup,
                showMerge: selectedLayerCount > 1,
                onGroup: () => controller.groupSelectedLayers(),
                onMerge: () => void controller.mergeSelectedLayers(),
                onUngroup: () => controller.ungroupSelectedLayers(),
              },
            }
          : {})}
        onMove={(direction) => {
          if (direction === 'front') controller.bringSelectionToFront();
          else if (direction === 'forward') controller.bringForwardSelection();
          else if (direction === 'backward') controller.sendBackwardSelection();
          else controller.sendSelectionToBack();
        }}
        onDuplicate={() => void controller.duplicateSelection()}
        onDelete={() => controller.deleteSelection()}
        onDeselect={() => controller.clearSelection()}
      />
    </FloatingChromeToolbar>
  );
}

function sharedTextFont(objects?: FabricObject[]): DrawingFontFamily | null | undefined {
  let family: DrawingFontFamily | undefined;
  for (const object of objects ?? []) {
    const drawing = readEditorDrawingObject(object);
    if (drawing?.kind !== 'text') continue;
    const current = drawing.fontFamily ?? 'handwritten';
    if (family && family !== current) return null;
    family = current;
  }
  return family;
}

export function EditorFloatingToolPropertiesRail({
  activeTool,
  collapsedDrawingOptionsTool,
  documentController,
  hasImage,
  selection,
}: EditorFloatingToolPropertiesRailProps) {
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const groups = useToolPropertyGroups(documentController.compactCommandGroups);
  const {
    controller,
    layers,
    mask,
    createMask,
    standardPropertiesEnabled,
    drawingPropertiesEnabled,
    drawingOptionsTool,
    selectedDrawingTool,
    rasterRuntime,
    rasterEnabled,
    rasterActionsEnabled,
    vectorEnabled,
    enabled,
    retainSelectionActions,
    showSelectionActions,
  } = useToolPropertiesSelection({
    activeTool,
    collapsedDrawingOptionsTool,
    hasImage,
    selection,
    inspector: documentController.inspector,
    groups,
  });
  const selectionDisclosure = useDrawingSelectionDisclosure(
    selection.hasSelection || retainSelectionActions
  );
  const compound =
    showSelectionActions && selection.hasSelection
      ? (controller.getCompoundActions?.() ?? null)
      : null;
  const placement = useToolRailPlacement(
    enabled,
    activeTool,
    rasterEnabled || rasterActionsEnabled || vectorEnabled || !!mask || !!createMask
  );
  useDismissToolProperties(placement.panelRef, activeGroupId, () => setActiveGroupId(null));

  useEffect(() => {
    if (!enabled) {
      setActiveGroupId(null);
    }
  }, [enabled]);

  if (!enabled) {
    return null;
  }

  const selectedTexts =
    selectedDrawingTool === 'text' && selection.selectedObjectCount > 1
      ? controller.canvas?.getActiveObjects()
      : undefined;

  return (
    <div className="contents">
      <div
        ref={placement.panelRef}
        className={[
          TOOL_PROPERTIES_PAIR_CLASS_NAME,
          vectorEnabled || compound ? '!overflow-visible' : '',
        ].join(' ')}
        style={placement.style}
      >
        {(createMask && !rasterActionsEnabled) || mask ? (
          <FloatingChromeToolbar
            dataUi="editor.floating.mask-tools"
            className="min-w-0 max-w-full"
            keyboardNavigation
          >
            {createMask ? (
              <CreateMaskButton create={createMask} />
            ) : mask ? (
              <LayerMaskProperties actions={mask} />
            ) : null}
          </FloatingChromeToolbar>
        ) : null}
        {vectorEnabled ? (
          <FloatingChromeToolbar
            dataUi="editor.floating.vector-tools"
            className="min-w-0 max-w-full"
            keyboardNavigation
          >
            <EditorVectorProperties />
          </FloatingChromeToolbar>
        ) : null}
        {rasterEnabled && rasterRuntime ? (
          <FloatingChromeToolbar
            dataUi="editor.floating.raster-tools"
            className="min-w-0 max-w-full"
            keyboardNavigation
          >
            <EditorRasterProperties runtime={rasterRuntime} />
          </FloatingChromeToolbar>
        ) : null}
        {rasterActionsEnabled && rasterRuntime ? (
          <FloatingChromeToolbar
            dataUi="editor.floating.raster-selection-actions"
            className="shrink-0"
            keyboardNavigation
          >
            <EditorRasterSelectionActions runtime={rasterRuntime} createMask={createMask} />
          </FloatingChromeToolbar>
        ) : null}
        {(standardPropertiesEnabled || drawingPropertiesEnabled) &&
        drawingOptionsTool !== 'selection' ? (
          <FloatingChromeToolbar
            dataUi="editor.floating.tool-properties"
            className={`min-w-0 max-w-full overflow-x-auto ${drawingOptionsTool ? 'overflow-y-hidden' : ''}`}
            keyboardNavigation
          >
            {drawingOptionsTool ? (
              <EditorDrawingOptions
                key={
                  selectedTexts
                    ? JSON.stringify(selectedTexts.map((object) => object.sniptaleId))
                    : drawingOptionsTool === 'text'
                      ? selection.selectedObjectId
                      : undefined
                }
                selectedFontFamily={sharedTextFont(selectedTexts)}
                getText={() => {
                  const object = controller.canvas?.getActiveObjects()[0];
                  if (!object || !isTextbox(object)) return '';
                  return (object.isEditing && object.getSelectedText()) || object.text;
                }}
                {...(selectedDrawingTool === 'simplify'
                  ? { onRebuild: () => controller.applyActiveSettingsToSelection() }
                  : {})}
                onDirectionChange={() => controller.applyToolMode()}
                onApplyToSelection={(textPatch) =>
                  controller.applyActiveSettingsToSelection(textPatch)
                }
                onPreviewSelection={(textPatch) =>
                  controller.previewActiveSettingsOnSelection(textPatch)
                }
                onClearSelection={() => controller.clearSelection()}
                onDeleteSelection={() => controller.deleteSelection()}
                selectedType={selection.selectedObjectType}
                tool={drawingOptionsTool}
              />
            ) : (
              <ToolPropertiesButtons
                activeGroupId={activeGroupId}
                groups={groups}
                onToggle={(groupId) =>
                  setActiveGroupId((current) => (current === groupId ? null : groupId))
                }
              />
            )}
          </FloatingChromeToolbar>
        ) : null}
        {showSelectionActions ? (
          <ToolSelectionActions
            compound={compound}
            layers={layers}
            disclosure={selectionDisclosure}
            hasSelection={selection.hasSelection}
          />
        ) : null}
      </div>
    </div>
  );
}
