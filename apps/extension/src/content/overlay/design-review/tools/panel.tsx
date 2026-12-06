import { DesignReviewChecksView } from '../checks/view';
import type { DesignReviewChecks } from '../session/checks';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  GripVertical,
  MessageSquare,
  X,
  Eye,
  EyeOff,
  RotateCcw,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { InspectorShellPanel } from '@sniptale/ui/inspector-shell';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { InspectorDisclosureView } from '../../../../ui/compact-inspector-controls/disclosure';
import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';
import {
  TextWithOverflowHint,
  useOverflowTitle,
} from '../../../../ui/compact-inspector-controls/overflow-hint';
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

const WORKSPACE_CHILDREN_MENU_CLASS = [
  'sniptale-design-review-chrome',
  'sniptale-compact-workspace',
  'sniptale-design-review-children-menu',
  '!p-1',
  '!text-[12px]',
  '!leading-[17px]',
  '!font-normal',
  '[&_.sniptale-select-option]:!min-h-7',
  '[&_.sniptale-select-option]:!px-2',
  '[&_.sniptale-select-option]:!py-1',
  '[&_.sniptale-select-option]:!text-[12px]',
  '[&_.sniptale-select-option]:!leading-[17px]',
  '[&_.sniptale-select-option]:!font-normal',
  '[&_.sniptale-select-value-label]:!font-normal',
].join(' ');

const INSPECT_PANEL_BODY_CLASS = [
  'flex flex-col overflow-y-auto',
  'has-[[data-scroll-layout="content"]]:overflow-hidden',
  'has-[[data-scroll-layout="content"]]:[&>[data-ui="content.design-review.inspector-controls"]]:flex',
  'has-[[data-scroll-layout="content"]]:[&>[data-ui="content.design-review.inspector-controls"]]:min-h-0',
  'has-[[data-scroll-layout="content"]]:[&>[data-ui="content.design-review.inspector-controls"]]:flex-1',
  'has-[[data-scroll-layout="content"]]:[&>[data-ui="content.design-review.inspector-controls"]]:flex-col',
  'has-[[data-scroll-layout="content"]]:[&_[data-ui="content.design-review.settings"]]:flex',
  'has-[[data-scroll-layout="content"]]:[&_[data-ui="content.design-review.settings"]]:min-h-0',
  'has-[[data-scroll-layout="content"]]:[&_[data-ui="content.design-review.settings"]]:flex-1',
  'has-[[data-scroll-layout="content"]]:[&_[data-ui="content.design-review.settings"]]:flex-col',
].join(' ');

function WorkspaceTree(props: {
  actions: DesignReviewActions;
  state: DesignReviewViewState;
  compact?: boolean;
}) {
  const selection = props.state.selection;
  const targetBinding = useRef({ element: selection?.element, generation: 0 });
  if (targetBinding.current.element !== selection?.element) {
    targetBinding.current = {
      element: selection?.element,
      generation: targetBinding.current.generation + 1,
    };
  }
  const targetTitle = useOverflowTitle<HTMLButtonElement>(selection?.domPath, {
    matchDescendantsSelector: '.sniptale-select-placeholder',
  });
  if (!selection) return null;
  const children = props.state.treeNavigation.children ?? [];
  const labels = childNavigationLabels(selection.element, children);
  return (
    <div
      className={
        props.compact
          ? 'flex min-w-0 items-center gap-1.5'
          : [
              'flex min-w-0 shrink-0 items-center gap-1.5 border-b',
              'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]/35',
              'px-3 py-1.5',
            ].join(' ')
      }
      data-ui="content.design-review.workspace-tree"
    >
      <ContentToolbarButton
        tone="utility"
        className="!size-7 !min-h-7 !min-w-7 shrink-0 !p-0"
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
          key={targetBinding.current.generation}
          ref={targetTitle.ref}
          controlSize="sm"
          containerClassName="!max-w-none"
          className={[
            '!h-7 !min-h-7 !py-0 disabled:!cursor-default disabled:!opacity-100',
            '[&>.sniptale-select-placeholder]:min-w-0 [&>.sniptale-select-placeholder]:flex-1',
            '[&>.sniptale-select-placeholder]:truncate',
            '[&>.sniptale-select-placeholder]:!text-[var(--sniptale-color-text-primary)]',
          ].join(' ')}
          dataUi="content.design-review.workspace-children"
          menuClassName={WORKSPACE_CHILDREN_MENU_CLASS}
          searchable
          searchPlaceholder={translate('content.designReview.workspaceChildrenSearch')}
          searchEmptyLabel={translate('content.designReview.workspaceChildrenNoMatches')}
          value=""
          disabled={!children.length}
          aria-label={translate('content.designReview.workspaceChildren')}
          aria-description={selection.domPath}
          {...(targetTitle.title ? { title: targetTitle.title } : {})}
          placeholder={selection.selectorLabel}
          options={children.map((child, index) => ({
            value: String(index),
            label: labels[index] ?? child.localName,
            renderMenuLabel: (label, className) => (
              <TextWithOverflowHint text={label} className={className} includeVertical />
            ),
          }))}
          onChange={(value) => {
            const child = children[Number(value)];
            if (child) props.actions.navigateElement(child);
          }}
        />
      </div>
    </div>
  );
}

/** The workspace position belongs to the review session, not to the selected element. */
interface ToolPanelProps {
  tool: Exclude<DesignReviewTool, 'comment' | 'navigate'>;
  checkOpen?: boolean;
  checks?: DesignReviewChecks;
  onFinding?: (finding: ReviewCheckActionFinding, action: 'show' | 'inspect' | 'comment') => void;
  actions: DesignReviewActions;
  state: DesignReviewViewState;
  open: boolean;
  measureModel: MeasureModel;
  workspace: {
    collapsed: boolean;
    toggleCollapsed(): void;
    close(): void;
    comment(): void;
    returnToChecks?: (() => void) | undefined;
  };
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
      data-dragging={drag.dragging ? 'true' : undefined}
      data-focus-modality={modality}
      data-floating-ui-capture-transient="true"
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace pointer-events-auto fixed z-[2147483646]',
        'flex min-h-0 flex-col overflow-hidden rounded-[8px] border border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)] shadow-xl',
      ].join(' ')}
      style={{
        display: props.open ? undefined : 'none',
        cursor: drag.dragging ? 'grabbing' : undefined,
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
        {props.open || props.workspace.returnToChecks ? (
          <div
            hidden={!props.open || props.workspace.collapsed}
            style={!props.open || props.workspace.collapsed ? { display: 'none' } : undefined}
            className="flex min-h-0 flex-1 flex-col"
          >
            <ToolPanelHierarchy {...props} />
            <ToolPanelContents {...props} />
            {!props.checkOpen && props.state.selection ? (
              <footer
                className={[
                  'flex shrink-0 items-center gap-2 border-t',
                  'border-[var(--sniptale-color-border-soft)]',
                  'bg-[var(--sniptale-color-surface-input)]/25 px-3 py-2',
                ].join(' ')}
              >
                <ProductActionButton tone="secondary" compact onClick={props.workspace.comment}>
                  <MessageSquare size={14} />
                  {translate('content.designReview.workspaceComment')}
                </ProductActionButton>
                {!props.checkOpen && props.tool === 'inspect' ? (
                  <InspectorFooterActions inspector={props} />
                ) : null}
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
        'border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-input)]/25 px-2',
      ].join(' ')}
    >
      {workspace.returnToChecks ? (
        <ContentToolbarButton
          tone="utility"
          dataUi="content.design-review.return-to-checks"
          className="!size-6 !min-h-6 !min-w-6 !rounded-[5px] !p-0"
          aria-label={translate('content.designReview.returnToChecks')}
          title={translate('content.designReview.returnToChecks')}
          onClick={workspace.returnToChecks}
        >
          <ArrowLeft size={15} />
        </ContentToolbarButton>
      ) : null}
      <div
        data-ui="content.design-review.tool-panel-drag-handle"
        className={[
          'flex min-w-0 flex-1 touch-none items-center gap-1.5 self-stretch',
          drag.dragging ? 'cursor-grabbing' : 'cursor-grab',
          'text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
        style={{ cursor: drag.dragging ? 'grabbing' : 'grab' }}
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerUp}
        onLostPointerCapture={drag.cancelPointerDrag}
      >
        <GripVertical
          size={13}
          className={[
            'shrink-0 text-[var(--sniptale-color-text-dim)]',
            workspace.returnToChecks ? 'order-1' : '',
          ].join(' ')}
        />
        <span className="truncate">{title}</span>
      </div>
      <ContentToolbarButton
        tone="utility"
        className="!size-6 !min-h-6 !min-w-6 !rounded-[5px] !p-0"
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
        className="!size-5 !min-h-5 !min-w-5 !rounded-[5px] !p-0"
        aria-label={translate('content.designReview.close')}
        onClick={workspace.close}
      >
        <X size={12} />
      </ContentToolbarButton>
    </header>
  );
}

const INSPECTOR_FOOTER_ACTION_CLASS = '!size-7 !min-h-7 !min-w-7 !rounded-[5px] !p-0';

function InspectorFooterActions({ inspector }: { inspector: ToolPanelProps }) {
  return (
    <div
      role="group"
      aria-label={translate('content.designReview.toolInspect')}
      data-ui="content.design-review.inspector-footer-actions"
      className="ml-auto flex shrink-0 items-center gap-1.5"
    >
      <ContentToolbarButton
        tone="utility"
        dataUi="content.design-review.toggle-selection-frame"
        className={INSPECTOR_FOOTER_ACTION_CLASS}
        aria-label={translate('content.designReview.toggleSelectionFrame')}
        title={translate(
          inspector.state.selectionFrameHidden
            ? 'content.designReview.showSelectionFrame'
            : 'content.designReview.toggleSelectionFrame'
        )}
        aria-pressed={inspector.state.selectionFrameHidden === true}
        disabled={!inspector.state.selection || !inspector.actions.toggleSelectionFrame}
        onClick={inspector.actions.toggleSelectionFrame}
      >
        {inspector.state.selectionFrameHidden ? <EyeOff size={15} /> : <Eye size={15} />}
      </ContentToolbarButton>
      <ContentToolbarButton
        tone="utility"
        dataUi="content.design-review.reset-all-values"
        className={INSPECTOR_FOOTER_ACTION_CLASS}
        aria-label={translate('content.designReview.resetInspectorValues')}
        title={translate('content.designReview.resetInspectorValues')}
        disabled={!inspector.state.canResetAllValues || !inspector.actions.resetAllValues}
        onClick={inspector.actions.resetAllValues}
      >
        <RotateCcw size={15} />
      </ContentToolbarButton>
    </div>
  );
}

/** The original Properties command may disappear or become disabled while inspecting. */
function restoreChecksFocus(body: HTMLElement, previous: HTMLElement | null): void {
  const root = body.getRootNode();
  const candidates = [
    previous,
    previous
      ?.closest('.sniptale-check-rule-screen')
      ?.querySelector<HTMLElement>(':scope > summary'),
    body.querySelector<HTMLElement>('.sniptale-check-rule-screen[open] > summary'),
    body.querySelector<HTMLElement>('[data-check-primary="true"]:enabled'),
    body.querySelector<HTMLElement>('[data-ui="content.design-review.check-cancel"]:enabled'),
    body.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'),
  ];
  for (const candidate of candidates) {
    if (
      !candidate ||
      !body.contains(candidate) ||
      candidate.matches(':disabled, [aria-disabled="true"]') ||
      candidate.closest('[hidden]')
    )
      continue;
    candidate.focus({ preventScroll: true });
    if ((root instanceof ShadowRoot ? root.activeElement : document.activeElement) === candidate)
      return;
  }
}

function ToolPanelContents(props: ToolPanelProps) {
  const [computedFilter, setComputedFilter] = useState('');
  const isInspect = !props.checkOpen && props.tool === 'inspect';
  const checksBodyRef = useRef<HTMLDivElement>(null);
  const previousChecks = useRef<{ focused: HTMLElement | null; scrollTop: number } | null>(null);
  const returning = Boolean(props.workspace.returnToChecks);
  useLayoutEffect(() => {
    const previous = previousChecks.current;
    if (!previous) return;
    if (props.checkOpen) {
      previousChecks.current = null;
      if (checksBodyRef.current) {
        checksBodyRef.current.scrollTop = previous.scrollTop;
        restoreChecksFocus(checksBodyRef.current, previous.focused);
      }
    } else if (returning) {
      checksBodyRef.current
        ?.closest('[data-ui="content.design-review.tool-panel"]')
        ?.querySelector<HTMLElement>('[data-ui="content.design-review.return-to-checks"]')
        ?.focus({ preventScroll: true });
    } else {
      previousChecks.current = null;
    }
  }, [props.checkOpen, returning]);
  return (
    <>
      {(props.checkOpen || props.workspace.returnToChecks) && props.checks && props.onFinding ? (
        <div
          ref={checksBodyRef}
          hidden={!props.checkOpen}
          style={{ display: props.checkOpen ? undefined : 'none' }}
          data-ui={
            props.checkOpen
              ? 'content.design-review.tool-panel-body'
              : 'content.design-review.suspended-check-panel-body'
          }
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 text-[12px] leading-[18px]"
        >
          <DesignReviewChecksView
            active={Boolean(props.checkOpen && props.open && !props.workspace.collapsed)}
            checks={props.checks}
            onFinding={(finding, action) => {
              if (action === 'inspect' && checksBodyRef.current) {
                const root = checksBodyRef.current.getRootNode();
                const focused =
                  root instanceof ShadowRoot ? root.activeElement : document.activeElement;
                previousChecks.current = {
                  focused:
                    focused instanceof HTMLElement && checksBodyRef.current.contains(focused)
                      ? focused
                      : null,
                  scrollTop: checksBodyRef.current.scrollTop,
                };
              }
              props.onFinding?.(finding, action);
            }}
          />
        </div>
      ) : null}
      {!props.checkOpen ? (
        <div
          data-ui="content.design-review.tool-panel-body"
          className={[
            'min-h-0 flex-1 overscroll-contain text-[12px] leading-[18px] font-normal',
            isInspect ? INSPECT_PANEL_BODY_CLASS : 'overflow-y-auto px-3 pb-3',
          ].join(' ')}
        >
          {!props.checkOpen && props.state.valueError ? (
            <p
              role="alert"
              className={[
                'shrink-0 text-[12px] leading-[17px] text-[var(--sniptale-color-danger)]',
                isInspect ? 'px-3 pt-2' : 'pt-2',
              ].join(' ')}
            >
              {translate('content.designReview.workspaceValueError')}
            </p>
          ) : null}
          {isInspect ? (
            <InspectorLayout>
              <ReviewToolsSection
                actions={props.actions}
                state={props.state}
                disabled={false}
                tool="inspect"
                computedFilter={computedFilter}
                onComputedFilterChange={setComputedFilter}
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
      ) : null}
    </>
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

function childNavigationLabels(parent: Element, children: readonly Element[]): string[] {
  const nameKey = (child: Element) => `${child.namespaceURI}:${child.localName}`;
  const counts = new Map<string, number>();
  const positions = new Map<Element, number>();
  for (const child of parent.children) {
    const key = nameKey(child);
    const position = (counts.get(key) ?? 0) + 1;
    counts.set(key, position);
    positions.set(child, position);
  }
  return children.map((child) => {
    const position = positions.get(child);
    const qualifier = child.id
      ? `#${child.id}`
      : position && (counts.get(nameKey(child)) ?? 0) > 1
        ? `:nth-of-type(${position})`
        : '';
    const identity = `${child.tagName.toLowerCase()}${qualifier}`;
    const content = child.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
    const text = content.length > 120 ? `${content.slice(0, 119).trimEnd()}…` : content;
    return text ? `${identity} · ${text}` : identity;
  });
}
