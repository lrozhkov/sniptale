import { PageToolbarDivider, PageToolbarGroup } from './page-layout';
import { useContext, useMemo, useSyncExternalStore } from 'react';
import {
  Ruler,
  MousePointer2,
  ScanLine,
  MessageSquare,
  ScanSearch,
  BetweenHorizontalStart,
  Move,
  Accessibility,
} from 'lucide-react';
import { PageControlVisibility } from './control-visibility';
import { PageToolbarControlsContext } from '../state/page-controls';
import {
  getDesignReviewModeState,
  subscribeToDesignReviewMode,
  toggleDesignReviewMeasurementDetails,
  toggleDesignReviewMeasurements,
  setDesignReviewTool,
  openDesignReviewChecks,
  closeDesignReviewChecks,
  type DesignReviewTool,
} from '../../../selection/design-review';
import { useReviewSessionRuntime } from '../../../application/design-review-session/use-session';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import { isDesignReviewFeedbackRecord } from '../../design-review/records';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { FeedbackCollectionIcon } from '../../design-review/icons';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import { AnnotationExportMenu } from '../design-review/export-menu';
import type { ToolbarMenuState } from '../state/menu';

const subscribeWithoutRuntime = () => () => undefined;
const getNoSession = () => null;

const REVIEW_TOOLS: Array<{
  tool: DesignReviewTool;
  icon: typeof Ruler;
  label: TranslationKey;
  title?: TranslationKey;
}> = [
  {
    tool: 'navigate',
    icon: MousePointer2,
    label: 'content.designReview.toolNavigate',
    title: 'content.designReview.toolNavigateHint',
  },
  { tool: 'comment', icon: MessageSquare, label: 'content.designReview.toolComment' },
  { tool: 'inspect', icon: ScanSearch, label: 'content.designReview.toolInspect' },
  { tool: 'compare', icon: Ruler, label: 'content.designReview.toolCompare' },
  { tool: 'move', icon: Move, label: 'content.designReview.toolMove' },
];

const TOOL_CONTROLS = [
  'review-navigate',
  'review-comment',
  'review-inspect',
  'review-compare',
  'review-move',
] as const;
const OVERLAY_CONTROLS = ['review-measurements', 'review-layout-guides'] as const;
const PANEL_CONTROLS = ['review-panel', 'review-check'] as const;
const EXPORT_CONTROLS = ['review-export'] as const;

function readFeedbackCount(_revision: number): number {
  return browserAnnotationSession.getState().domRecords.filter(isDesignReviewFeedbackRecord).length;
}

function useDesignReviewToolbarSessionState(): { feedbackCount: number; clearPending: boolean } {
  const runtime = useReviewSessionRuntime();
  const session = useSyncExternalStore(
    runtime?.subscribe ?? subscribeWithoutRuntime,
    runtime?.getSnapshot ?? getNoSession,
    getNoSession
  );
  const annotationRevision = useSyncExternalStore(
    browserAnnotationSession.subscribe,
    () => browserAnnotationSession.getState().revision,
    () => 0
  );
  const feedbackCount = useMemo(
    () => (session?.active ? session.records.length : readFeedbackCount(annotationRevision)),
    [session, annotationRevision]
  );
  const clearPending = Boolean(
    session?.destructiveMutationPending ||
    runtime?.isDestructiveMutationPending?.() ||
    browserAnnotationSession.isDesignReviewMutationFenced?.() ||
    pagePreparationHistory.isTransactionFenced?.('design-review')
  );
  return { feedbackCount, clearPending };
}

export function ToolbarDesignReviewControls(props: {
  compactMenus: boolean;
  displayMode: 'horizontal' | 'vertical';
  panelOpen: boolean;
  toolbarMenuState: ToolbarMenuState;
  onTogglePanel: () => void;
}) {
  const visibility = useContext(PageToolbarControlsContext);
  const mode = useSyncExternalStore(
    subscribeToDesignReviewMode,
    getDesignReviewModeState,
    getDesignReviewModeState
  );
  const { feedbackCount, clearPending } = useDesignReviewToolbarSessionState();
  const isControlVisible = visibility ? visibility.isVisible : () => true;
  const hasTools = TOOL_CONTROLS.some(isControlVisible);
  const hasOverlays = OVERLAY_CONTROLS.some(isControlVisible);
  const hasPanels = PANEL_CONTROLS.some(isControlVisible);
  const hasExport = EXPORT_CONTROLS.some(isControlVisible);

  if (!hasTools && !hasOverlays && !hasPanels && !hasExport) {
    return null;
  }

  const panelBaseTitle = translate(
    props.panelOpen
      ? 'content.designReview.hideFeedbackPanel'
      : 'content.designReview.showFeedbackPanel'
  );
  const panelTitle = feedbackCount > 0 ? `${panelBaseTitle} (${feedbackCount})` : panelBaseTitle;

  return (
    <PageToolbarGroup
      dataUi="content.toolbar.design-review-controls"
      aria-busy={clearPending || undefined}
      data-clear-pending={clearPending ? 'true' : undefined}
      utilities
    >
      {hasTools ? (
        <PageToolbarGroup
          role="group"
          aria-label={translate('content.designReview.toolbarGroupTools')}
          dataUi="content.toolbar.design-review-tools-group"
        >
          {REVIEW_TOOLS.map(({ tool, icon: Icon, label, title }) => {
            const active = mode.enabled && mode.tool === tool;
            return (
              <PageControlVisibility key={tool} control={`review-${tool}`} label={translate(label)}>
                <ContentToolbarButton
                  data-content-tool="true"
                  data-passthrough={tool === 'navigate' && active ? 'true' : undefined}
                  active={active}
                  aria-pressed={active}
                  disabled={!mode.enabled || clearPending}
                  dataUi={`content.toolbar.review-tool.${tool}`}
                  title={translate(title ?? label)}
                  aria-label={translate(label)}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (clearPending) return;
                    setDesignReviewTool(tool);
                  }}
                >
                  <Icon size={20} strokeWidth={2} />
                </ContentToolbarButton>
              </PageControlVisibility>
            );
          })}
        </PageToolbarGroup>
      ) : null}
      {hasTools && hasOverlays ? (
        <PageToolbarDivider dataUi="content.toolbar.design-review-overlays-divider" />
      ) : null}
      {hasOverlays ? (
        <PageToolbarGroup
          role="group"
          aria-label={translate('content.designReview.toolbarGroupOverlays')}
          dataUi="content.toolbar.design-review-overlays-group"
          utilities
        >
          <PageControlVisibility
            control="review-measurements"
            label={translate('content.designReview.showDistances')}
          >
            <ContentToolbarButton
              tone="property"
              active={mode.enabled && mode.measurementsEnabled}
              aria-pressed={mode.enabled && mode.measurementsEnabled}
              disabled={!mode.enabled || clearPending}
              dataUi="content.toolbar.design-review-measurements-button"
              onClick={(event) => {
                event.stopPropagation();
                if (clearPending) return;
                toggleDesignReviewMeasurements();
              }}
              title={translate(
                mode.measurementsEnabled
                  ? 'content.designReview.hideDistances'
                  : 'content.designReview.showDistances'
              )}
            >
              <BetweenHorizontalStart size={20} strokeWidth={2} />
            </ContentToolbarButton>
          </PageControlVisibility>
          <PageControlVisibility
            control="review-layout-guides"
            label={translate('content.designReview.showLayoutGuides')}
          >
            <ContentToolbarButton
              tone="property"
              active={mode.enabled && mode.measurementsExpanded}
              aria-pressed={mode.enabled && mode.measurementsExpanded}
              disabled={!mode.enabled || clearPending}
              dataUi="content.toolbar.design-review-measurement-details-button"
              onClick={(event) => {
                event.stopPropagation();
                if (clearPending) return;
                toggleDesignReviewMeasurementDetails();
              }}
              title={translate(
                mode.measurementsExpanded
                  ? 'content.designReview.hideLayoutGuides'
                  : 'content.designReview.showLayoutGuides'
              )}
            >
              <ScanLine size={20} strokeWidth={2} />
            </ContentToolbarButton>
          </PageControlVisibility>
        </PageToolbarGroup>
      ) : null}
      {(hasTools || hasOverlays) && hasPanels ? (
        <PageToolbarDivider dataUi="content.toolbar.design-review-panels-divider" />
      ) : null}
      {hasPanels ? (
        <PageToolbarGroup
          role="group"
          aria-label={translate('content.designReview.toolbarGroupPanels')}
          dataUi="content.toolbar.design-review-panels-group"
          utilities
        >
          <PageControlVisibility
            control="review-panel"
            label={translate('content.designReview.showFeedbackPanel')}
          >
            <ContentToolbarButton
              tone="property"
              active={props.panelOpen}
              aria-pressed={props.panelOpen}
              aria-expanded={props.panelOpen}
              dataUi="content.toolbar.design-review-panel-button"
              onClick={(event) => {
                event.stopPropagation();
                props.onTogglePanel();
              }}
              title={panelTitle}
              aria-label={panelTitle}
            >
              <span className="relative inline-flex items-center justify-center">
                <FeedbackCollectionIcon size={20} strokeWidth={2} />
                {feedbackCount > 0 ? (
                  <span
                    aria-hidden="true"
                    data-ui="content.toolbar.design-review-panel-count"
                    className={[
                      'pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4',
                      'items-center justify-center rounded-full border',
                      'border-[color:var(--sniptale-color-border-strong)]',
                      'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)] px-1 text-[10px] font-semibold',
                      'tabular-nums leading-none text-[var(--sniptale-color-text-primary)] shadow-sm',
                    ].join(' ')}
                  >
                    {feedbackCount > 99 ? '99+' : feedbackCount}
                  </span>
                ) : null}
              </span>
            </ContentToolbarButton>
          </PageControlVisibility>
          <PageControlVisibility
            control="review-check"
            label={translate('content.designReview.checkTitle')}
          >
            <ContentToolbarButton
              tone="property"
              active={mode.enabled && mode.checkOpen}
              aria-pressed={mode.enabled && mode.checkOpen}
              aria-expanded={mode.enabled && mode.checkOpen}
              disabled={!mode.enabled || clearPending}
              dataUi="content.toolbar.review-check"
              title={translate('content.designReview.checkTitle')}
              aria-label={translate('content.designReview.checkTitle')}
              onClick={(event) => {
                event.stopPropagation();
                if (clearPending) return;
                if (mode.checkOpen) closeDesignReviewChecks();
                else openDesignReviewChecks();
              }}
            >
              <Accessibility size={20} strokeWidth={2} />
            </ContentToolbarButton>
          </PageControlVisibility>
        </PageToolbarGroup>
      ) : null}
      {(hasTools || hasOverlays || hasPanels) && hasExport ? (
        <PageToolbarDivider dataUi="content.toolbar.design-review-export-divider" />
      ) : null}
      {hasExport ? (
        <PageToolbarGroup
          role="group"
          aria-label={translate('content.designReview.toolbarGroupExport')}
          dataUi="content.toolbar.design-review-export-group"
          utilities
        >
          <PageControlVisibility
            control="review-export"
            label={translate('content.toolbar.annotationExportMenuTitle')}
          >
            <AnnotationExportMenu
              compactMenus={props.compactMenus}
              disabled={clearPending}
              displayMode={props.displayMode}
              toolbarMenuState={props.toolbarMenuState}
            />
          </PageControlVisibility>
        </PageToolbarGroup>
      ) : null}
    </PageToolbarGroup>
  );
}
