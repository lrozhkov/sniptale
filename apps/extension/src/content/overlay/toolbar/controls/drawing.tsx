import { SimplifyIcon } from '../../../../ui/drawing-tools/simplify-icon';
import { PageToolbarGroup, PageToolbarDivider, PageToolbarSlot } from './page-layout';
import {
  Droplet,
  Highlighter,
  MousePointer2,
  PenLine,
  Shapes,
  Type,
  ArrowUpRight,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import type { ContentDrawingController } from '../../../drawing/controller';
import { useDrawingSessionSnapshot } from '../../../drawing/controller';
import type { DrawingSessionSnapshot, DrawingTool } from '../../../../features/drawing/public';
import { translate } from '../../../../platform/i18n';
import { resolveDrawingQuickOptionsTool, ToolbarDrawingOptions } from './drawing-options';
import { useDrawingOptionsLayout, type DrawingMenuLayoutResolver } from './drawing-options-layout';
import { useToolbarMenuDirection } from '../menu/direction';
import {
  useDrawingSelectionDisclosure,
  type DrawingSelectionDisclosure,
} from '../../../../ui/drawing-tools/selection-actions';
import { PageControlVisibility, PageProtectedControls } from './control-visibility';

type DrawingToolDescriptor = {
  tool: DrawingTool;
  icon: typeof PenLine;
  label: Parameters<typeof translate>[0];
  modifierHint?: Parameters<typeof translate>[0];
};

const tools: readonly DrawingToolDescriptor[] = [
  {
    tool: 'select',
    icon: MousePointer2,
    label: 'content.toolbar.drawingSelect',
    modifierHint: 'content.toolbar.drawingSelectModifierHint',
  },
  {
    tool: 'pencil',
    icon: PenLine,
    label: 'content.toolbar.drawingPencil',
    modifierHint: 'content.toolbar.drawingStrokeModifierHint',
  },
  {
    tool: 'marker',
    icon: Highlighter,
    label: 'content.toolbar.drawingMarker',
    modifierHint: 'content.toolbar.drawingStrokeModifierHint',
  },
  {
    tool: 'text',
    icon: Type,
    label: 'content.toolbar.drawingText',
    modifierHint: 'content.toolbar.drawingTextModifierHint',
  },
  {
    tool: 'shape',
    icon: Shapes,
    label: 'content.toolbar.drawingShape',
    modifierHint: 'content.toolbar.drawingShapeModifierHint',
  },
  {
    tool: 'arrow',
    icon: ArrowUpRight,
    label: 'content.toolbar.drawingArrow',
    modifierHint: 'content.toolbar.drawingArrowModifierHint',
  },
  { tool: 'blur', icon: Droplet, label: 'content.toolbar.drawingBlur' },
  { tool: 'simplify', icon: SimplifyIcon, label: 'content.toolbar.drawingSimplify' },
];

/** Narrow presentation seam used by toolbar modes that share drawing tools but own interaction. */
export interface ToolbarDrawingControlsOwner {
  readonly resolveMenuLayout?: DrawingMenuLayoutResolver;
  readonly preferredMenuPlacement?: 'up' | 'down';
  readonly activeTool: DrawingTool | null;
  readonly showActions?: boolean;
  readonly persistOptionsDisclosure?: boolean;
  readonly tools?: readonly DrawingTool[];
  onToolActivated(tool: DrawingTool): void;
  renderToolControl?(params: {
    tool: DrawingTool;
    control: ReactNode;
    icon: typeof PenLine;
    label: string;
  }): ReactNode;
  renderLeadingControls?(snapshot: DrawingSessionSnapshot): ReactNode;
  renderTrailingControls?(snapshot: DrawingSessionSnapshot): ReactNode;
  renderActions?(snapshot: DrawingSessionSnapshot): ReactNode;
}

const NOOP_CONTINUITY_SUBSCRIBE = () => () => undefined;

function DrawingToolControl(props: {
  resolveMenuLayout?: DrawingMenuLayoutResolver;
  preferredMenuPlacement?: 'up' | 'down';
  controller: ContentDrawingController;
  displayMode: 'horizontal' | 'vertical';
  icon: typeof PenLine;
  label: DrawingToolDescriptor['label'];
  modifierHint: DrawingToolDescriptor['modifierHint'];
  pageAlignment?: boolean;
  retainSelectionActions: boolean;
  showSelectionActions: boolean;
  selectionDisclosure: DrawingSelectionDisclosure;
  optionsTool: ReturnType<typeof resolveDrawingQuickOptionsTool>;
  onActivateTool: () => void;
  onToggleOptions: () => void;
  showOptions: boolean;
  snapshot: ReturnType<typeof useDrawingSessionSnapshot>;
  tool: DrawingTool;
  active: boolean;
  onActivated?: (tool: DrawingTool) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const layout = useDrawingOptionsLayout({
    displayMode: props.displayMode,
    hasSelection: props.showSelectionActions,
    panelRef,
    tool: props.optionsTool ?? 'pencil',
    triggerRef,
    open: props.showOptions,
    ...(props.resolveMenuLayout ? { resolveMenuLayout: props.resolveMenuLayout } : {}),
    ...(props.preferredMenuPlacement ? { preferredPlacement: props.preferredMenuPlacement } : {}),
  });
  const menuSide = useToolbarMenuDirection(layout.resolveLayout);
  const modifierHintId = useId();
  const Icon = props.icon;
  const label = translate(props.label);
  const modifierHint =
    [
      props.modifierHint ? translate(props.modifierHint) : null,
      props.pageAlignment && ['select', 'shape', 'text'].includes(props.tool)
        ? translate('content.toolbar.drawingAlignmentModifierHint')
        : null,
    ]
      .filter(Boolean)
      .join('\n') || null;
  const title = modifierHint ? `${label}\n${modifierHint}` : label;
  const disclosureAvailable = props.tool !== 'select' && props.optionsTool === props.tool;
  return (
    <div className="relative flex">
      <ContentToolbarButton
        ref={triggerRef}
        type="button"
        active={props.active}
        data-content-tool="true"
        aria-pressed={props.active}
        aria-expanded={disclosureAvailable ? props.showOptions : undefined}
        aria-label={label}
        aria-describedby={modifierHint ? modifierHintId : undefined}
        title={title}
        menuIndicator={disclosureAvailable}
        data-menu-side={menuSide}
        data-menu-open={disclosureAvailable ? String(props.showOptions) : undefined}
        dataUi={`content.toolbar.drawing.${props.tool}`}
        onClick={() => {
          if (props.active && props.tool !== 'select') {
            props.onToggleOptions();
            return;
          }
          if (!props.active) {
            props.controller.finalizeInteraction();
            props.onActivateTool();
          }
          props.controller.session.setActiveTool(props.tool);
          props.onActivated?.(props.tool);
        }}
      >
        <Icon size={18} />
      </ContentToolbarButton>
      {modifierHint ? (
        <span id={modifierHintId} className="sr-only">
          {modifierHint}
        </span>
      ) : null}
      {props.optionsTool && props.showOptions ? (
        <ToolbarDrawingOptions
          selectionDisclosure={props.selectionDisclosure}
          controller={props.controller}
          displayMode={props.displayMode}
          retainSelectionActions={props.retainSelectionActions}
          snapshot={props.snapshot}
          tool={props.optionsTool}
          triggerRef={triggerRef}
          panelRef={panelRef}
          layout={layout}
        />
      ) : null}
    </div>
  );
}

export function ToolbarDrawingControls(props: {
  controller: ContentDrawingController;
  displayMode: 'horizontal' | 'vertical';
  owner?: ToolbarDrawingControlsOwner;
  pageAlignment?: boolean;
}) {
  const { controller } = props;
  const snapshot = useDrawingSessionSnapshot(controller.session);
  const subscribeContinuity = useCallback(
    (listener: () => void) =>
      controller.subscribeSelectionActionsContinuity?.(listener) ?? NOOP_CONTINUITY_SUBSCRIBE(),
    [controller]
  );
  const getRetainedTool = useCallback(
    () => controller.getRetainedSelectionActionsTool?.() ?? null,
    [controller]
  );
  const retainedSelectionActionsTool = useSyncExternalStore(
    subscribeContinuity,
    getRetainedTool,
    getRetainedTool
  );
  const [collapsedOptionsTool, setCollapsedOptionsTool] = useState<DrawingTool | null>(null);
  const [optionsSuppressed, setOptionsSuppressed] = useState(false);
  const optionsTool = resolveDrawingQuickOptionsTool(snapshot);
  const activeTool = props.owner ? props.owner.activeTool : snapshot.activeTool;
  const hasRealSelection = snapshot.selectedObjectIds.length > 0;
  const retainSelectionActions =
    !hasRealSelection &&
    retainedSelectionActionsTool !== null &&
    retainedSelectionActionsTool === snapshot.activeTool &&
    activeTool === snapshot.activeTool;
  const showSelectionActions = hasRealSelection || retainSelectionActions;
  const selectionDisclosure = useDrawingSelectionDisclosure(showSelectionActions);
  const optionsAnchorTool =
    activeTool === 'select' && snapshot.selectedObjectIds.length > 0
      ? 'select'
      : activeTool === snapshot.activeTool
        ? optionsTool
        : null;
  const visibleTools = props.owner?.tools
    ? tools.filter(({ tool }) => props.owner?.tools?.includes(tool))
    : tools;
  return (
    <>
      <PageToolbarGroup
        aria-label={translate('content.toolbar.drawingTools')}
        dataUi="content.toolbar.drawing-tools-group"
      >
        {props.owner?.renderLeadingControls?.(snapshot)}
        {visibleTools.map(({ tool, icon, label, modifierHint }) => {
          const control = (
            <DrawingToolControl
              selectionDisclosure={selectionDisclosure}
              retainSelectionActions={retainSelectionActions}
              showSelectionActions={showSelectionActions}
              {...(props.owner?.resolveMenuLayout
                ? { resolveMenuLayout: props.owner.resolveMenuLayout }
                : {})}
              {...(props.owner?.preferredMenuPlacement
                ? { preferredMenuPlacement: props.owner.preferredMenuPlacement }
                : {})}
              controller={controller}
              displayMode={props.displayMode}
              icon={icon}
              label={label}
              modifierHint={modifierHint}
              pageAlignment={props.pageAlignment ?? false}
              optionsTool={optionsTool}
              showOptions={
                optionsAnchorTool === tool &&
                collapsedOptionsTool !== tool &&
                !(props.owner?.persistOptionsDisclosure && optionsSuppressed)
              }
              snapshot={snapshot}
              tool={tool}
              active={activeTool === tool}
              {...(props.owner?.onToolActivated
                ? { onActivated: props.owner.onToolActivated }
                : {})}
              onActivateTool={() => {
                if (!props.owner?.persistOptionsDisclosure) setCollapsedOptionsTool(null);
              }}
              onToggleOptions={() => {
                if (props.owner?.persistOptionsDisclosure) {
                  setOptionsSuppressed((current) => !current);
                } else {
                  setCollapsedOptionsTool((current) => (current === tool ? null : tool));
                }
              }}
            />
          );
          return (
            <Fragment key={tool}>
              {props.owner?.renderToolControl ? (
                props.owner.renderToolControl({ tool, control, icon, label: translate(label) })
              ) : tool === 'select' || tool === 'pencil' ? (
                <PageToolbarSlot
                  id={tool === 'select' ? 'drawing-select' : 'drawing-pencil'}
                  label={translate(label)}
                >
                  <PageProtectedControls>{control}</PageProtectedControls>
                </PageToolbarSlot>
              ) : (
                <PageControlVisibility control={`drawing-${tool}`} label={translate(label)}>
                  {control}
                </PageControlVisibility>
              )}
            </Fragment>
          );
        })}
        {props.owner?.renderTrailingControls?.(snapshot)}
      </PageToolbarGroup>
      {props.owner?.showActions === false || !props.owner?.renderActions ? null : (
        <>
          <PageToolbarDivider dataUi="content.toolbar.drawing-actions-divider" />
          <PageToolbarGroup
            aria-label={translate('content.toolbar.drawingActions')}
            dataUi="content.toolbar.drawing-actions-group"
          >
            <PageProtectedControls>{props.owner.renderActions(snapshot)}</PageProtectedControls>
          </PageToolbarGroup>
        </>
      )}
    </>
  );
}
