import { DesignReviewChecksView } from '../checks/view';
import type { DesignReviewChecks } from '../session/checks';
import type { ReviewCheckFinding } from '../../../selection/design-review/checks/scan';
import { useRef, useState } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, GripVertical, MessageSquare, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { InspectorShellPanel } from '@sniptale/ui/inspector-shell';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { InspectorDisclosureView } from '../../../../ui/compact-inspector-controls/disclosure';
import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import { useContentUiScale } from '../../../platform/dom-host';
import type { DesignReviewTool } from '../../../selection/design-review';
import { useDesignReviewInputModality } from '../input-modality';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { DesignReviewMeasureSection, type MeasureModel } from './measure';
import { ReviewToolsSection } from '../settings/sections/tools';
import { useDesignReviewPopoverMetrics } from '../popover/position';
import { useDesignReviewPopoverDrag } from '../popover/drag';

const LABELS: Record<Exclude<DesignReviewTool, 'comment' | 'navigate'>, TranslationKey> = {
  inspect: 'content.designReview.toolInspect',
  compare: 'content.designReview.toolCompare',
  move: 'content.designReview.toolMove',
};

function WorkspaceTree(props: {
  actions: DesignReviewActions;
  state: DesignReviewViewState;
  compact?: boolean;
}) {
  if (!props.state.selection) return null;
  const children = props.state.treeNavigation.children ?? [];
  return (
    <div
      className={
        props.compact
          ? 'grid gap-1.5'
          : 'grid shrink-0 gap-1.5 border-b border-[var(--sniptale-color-border-soft)] px-3 py-2'
      }
      data-ui="content.design-review.workspace-tree"
    >
      <div
        className="truncate text-[12px] leading-[17px] font-medium text-[var(--sniptale-color-text-primary)]"
        title={props.state.selection.domPath}
      >
        {props.state.selection.selectorLabel}
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <ContentToolbarButton
          tone="utility"
          className="!size-7 !min-h-7 !min-w-7 !p-0"
          disabled={!props.state.treeNavigation.parent}
          aria-label={translate('content.designReview.workspaceParent')}
          title={translate('content.designReview.workspaceParent')}
          onClick={() => {
            if (props.state.treeNavigation.parent)
              props.actions.navigateElement(props.state.treeNavigation.parent);
          }}
        >
          <ArrowUp size={14} />
        </ContentToolbarButton>
        <div className="min-w-0 flex-1">
          <ProductSelect
            controlSize="sm"
            value=""
            disabled={!children.length}
            aria-label={translate('content.designReview.workspaceChildren')}
            placeholder={translate(
              children.length
                ? 'content.designReview.workspaceChildren'
                : 'content.designReview.workspaceNoChildren'
            )}
            options={children.map((child, index) => ({
              value: String(index),
              label: childNavigationLabel(child),
            }))}
            onChange={(value) => {
              const child = children[Number(value)];
              if (child) props.actions.navigateElement(child);
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** The workspace position belongs to the review session, not to the selected element. */
interface ToolPanelProps {
  tool: Exclude<DesignReviewTool, 'comment' | 'navigate'>;
  checkOpen?: boolean;
  checks?: DesignReviewChecks;
  onFinding?: (finding: ReviewCheckFinding, action: 'show' | 'inspect' | 'comment') => void;
  actions: DesignReviewActions;
  state: DesignReviewViewState;
  open: boolean;
  measureModel: MeasureModel;
  workspace: { collapsed: boolean; toggleCollapsed(): void; close(): void; comment(): void };
}

export function DesignReviewToolPanel(props: ToolPanelProps) {
  const elementRef = useRef<HTMLElement | null>(null);
  const containedRef = useFloatingSurfaceWheelContainment(elementRef);
  const uiScale = useContentUiScale();
  const modality = useDesignReviewInputModality();
  const metrics = useDesignReviewPopoverMetrics({
    active: props.open,
    elementRef,
    measurementKey: `${props.tool}:${props.checkOpen ? 'check' : 'tool'}:${props.workspace.collapsed}`,
    uiScale,
  });
  const viewportWidth = metrics?.viewportWidth ?? window.innerWidth / uiScale;
  const width = Math.min(360, Math.max(0, viewportWidth - 24));
  const basePosition = { left: Math.max(12, viewportWidth - width - 12), top: 72 / uiScale };
  const drag = useDesignReviewPopoverDrag({
    active: true,
    basePosition,
    geometryKey: metrics?.height ?? 0,
    popoverRef: elementRef,
    resetKey: null,
    uiScale,
  });
  const top = Math.max(12, drag.position.top * uiScale);
  const title = translate(props.checkOpen ? 'content.designReview.checkTitle' : LABELS[props.tool]);

  return (
    <aside
      ref={containedRef}
      role="dialog"
      aria-label={title}
      hidden={!props.open}
      data-ui="content.design-review.tool-panel"
      data-focus-modality={modality}
      data-floating-ui-capture-transient="true"
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace pointer-events-auto fixed z-[2147483646]',
        'flex min-h-0 flex-col overflow-hidden rounded-[8px] border border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)] shadow-xl',
      ].join(' ')}
      style={{
        display: props.open ? undefined : 'none',
        left: drag.position.left * uiScale,
        top,
        backgroundColor: 'rgb(from var(--sniptale-color-surface-panel) r g b / 1)',
        width: width * uiScale,
        maxHeight: `calc(var(--sniptale-content-ui-viewport-height) - ${top + 12}px)`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <InspectorShellPanel
        dataUi="content.design-review.tool-panel-shell"
        className="min-h-0 flex-1 bg-transparent shadow-none"
      >
        <ToolPanelHeader title={title} drag={drag} workspace={props.workspace} />
        {props.open ? (
          <div
            hidden={props.workspace.collapsed}
            style={props.workspace.collapsed ? { display: 'none' } : undefined}
            className="flex min-h-0 flex-1 flex-col"
          >
            <ToolPanelHierarchy {...props} />
            <ToolPanelContents {...props} />
            {!props.checkOpen && props.state.selection ? (
              <footer
                className={[
                  'flex shrink-0 items-center border-t',
                  'border-[var(--sniptale-color-border-soft)] px-3 py-2',
                ].join(' ')}
              >
                <ProductActionButton tone="secondary" compact onClick={props.workspace.comment}>
                  <MessageSquare size={14} />
                  {translate('content.designReview.workspaceComment')}
                </ProductActionButton>
              </footer>
            ) : null}
          </div>
        ) : null}
      </InspectorShellPanel>
    </aside>
  );
}

function ToolPanelHeader({
  title,
  drag,
  workspace,
}: {
  title: string;
  drag: ReturnType<typeof useDesignReviewPopoverDrag>;
  workspace: ToolPanelProps['workspace'];
}) {
  return (
    <header
      className={[
        'flex min-h-9 shrink-0 items-center gap-1 border-b',
        'border-[var(--sniptale-color-border-soft)] px-2',
      ].join(' ')}
    >
      <div
        className={[
          'flex min-w-0 flex-1 cursor-grab touch-none items-center gap-1.5 self-stretch',
          'text-[13px] leading-[18px] font-medium',
        ].join(' ')}
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerUp}
      >
        <GripVertical size={14} className="shrink-0 text-[var(--sniptale-color-text-secondary)]" />
        <span className="truncate">{title}</span>
      </div>
      <ContentToolbarButton
        tone="utility"
        className="!size-6 !min-h-6 !min-w-6 !p-0"
        aria-label={translate(
          workspace.collapsed
            ? 'content.designReview.workspaceExpand'
            : 'content.designReview.workspaceCollapse'
        )}
        aria-expanded={!workspace.collapsed}
        onClick={workspace.toggleCollapsed}
      >
        {workspace.collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
      </ContentToolbarButton>
      <ContentToolbarButton
        tone="close"
        className="!size-6 !min-h-6 !min-w-6 !p-0"
        aria-label={translate('content.designReview.close')}
        onClick={workspace.close}
      >
        <X size={14} />
      </ContentToolbarButton>
    </header>
  );
}

function ToolPanelContents(props: ToolPanelProps) {
  const isInspect = !props.checkOpen && props.tool === 'inspect';
  return (
    <div
      className={[
        'min-h-0 flex-1 overflow-y-auto overscroll-contain text-[12px] leading-[18px] font-normal',
        isInspect ? '' : 'px-3 pb-3',
      ].join(' ')}
    >
      {!props.checkOpen && props.state.valueError ? (
        <p
          role="alert"
          className={[
            'text-[12px] leading-[17px] text-[var(--sniptale-color-danger)]',
            isInspect ? 'px-3 pt-2' : 'pt-2',
          ].join(' ')}
        >
          {translate('content.designReview.workspaceValueError')}
        </p>
      ) : null}
      {props.checkOpen && props.checks && props.onFinding ? (
        <DesignReviewChecksView checks={props.checks} onFinding={props.onFinding} />
      ) : isInspect ? (
        <InspectorLayout>
          <ReviewToolsSection
            actions={props.actions}
            state={props.state}
            disabled={false}
            tool="inspect"
          />
          {!props.state.selection && !props.actions.tools?.cssDrafts.items.length ? (
            <p className="px-3 py-3 text-[var(--sniptale-color-text-secondary)]" role="status">
              {translate('content.designReview.toolChooseElement')}
            </p>
          ) : null}
        </InspectorLayout>
      ) : (
        <ActiveToolContents {...props} />
      )}
    </div>
  );
}

function ToolPanelHierarchy(props: ToolPanelProps) {
  const [treeOpen, setTreeOpen] = useState(false);
  return (
    <>
      {!props.checkOpen && props.state.selection ? (
        props.tool === 'compare' ? (
          <div className="shrink-0 border-b border-[var(--sniptale-color-border-soft)] px-2 py-1">
            <InspectorDisclosureView
              dataUi="content.design-review.measure-hierarchy"
              variant="structural"
              label={translate('content.designReview.measureTreeNavigation')}
              open={treeOpen}
              onOpenChange={setTreeOpen}
              bodyClassName="px-1 pb-1.5 pt-1"
            >
              <WorkspaceTree actions={props.actions} state={props.state} compact />
            </InspectorDisclosureView>
          </div>
        ) : (
          <WorkspaceTree actions={props.actions} state={props.state} />
        )
      ) : null}
    </>
  );
}

function ActiveToolContents(props: ToolPanelProps) {
  if (props.checkOpen || props.tool === 'inspect') return null;
  if (props.tool === 'compare' && props.state.measure)
    return (
      <DesignReviewMeasureSection
        state={props.state.measure}
        model={props.measureModel}
        current={props.state.selection?.element ?? null}
      />
    );
  if (!props.state.selection)
    return (
      <p className="py-3 text-[var(--sniptale-color-text-secondary)]" role="status">
        {translate('content.designReview.toolChooseElement')}
      </p>
    );
  return (
    <InspectorLayout>
      <ReviewToolsSection
        actions={props.actions}
        state={props.state}
        disabled={false}
        tool={props.tool}
      />
    </InspectorLayout>
  );
}

function childNavigationLabel(child: Element): string {
  const identity = `${child.tagName.toLowerCase()}${child.id ? `#${child.id}` : ''}`;
  const text = child.textContent?.trim().slice(0, 36);
  return text ? `${identity} · ${text}` : identity;
}
