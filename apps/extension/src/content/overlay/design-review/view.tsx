import { DesignReviewMeasureProjection } from './tools/measure-projection';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { Loader2, MousePointer2 } from 'lucide-react';
import { translate, useAppLocale } from '../../../platform/i18n';
import { BrowserAnnotationMarkers } from '../annotation-markers/view';
import { DesignReviewFeedbackPanel } from './feedback-panel/view';
import { useDesignReviewMeasureModel } from './tools/measure';
import { DesignReviewMoveSurface } from './tools/move';
import { DesignReviewToolPanel } from './tools/panel';
import { DesignReviewPopover } from './popover/view';
import { useDesignReviewController } from './session/controller';

function DesignReviewNavigateIndicator(props: { onReturnToComment: () => void }) {
  return (
    <div className="pointer-events-none fixed bottom-3 left-1/2 z-[2147483645] -translate-x-1/2">
      <div
        role="status"
        data-ui="content.design-review.navigate-indicator"
        className={[
          'sniptale-design-review-chrome sniptale-compact-workspace',
          'inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5',
          'shadow-[0_10px_28px_-8px_rgba(0,0,0,0.36)]',
          'border-[color:var(--sniptale-color-border-soft)]',
          'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_0.98)]',
          'text-xs font-normal leading-4 text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        <MousePointer2
          aria-hidden="true"
          size={13}
          className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
        />
        <span className="whitespace-nowrap">
          {translate('content.designReview.navigateActiveNotice')}
        </span>
        <button
          type="button"
          data-ui="content.design-review.navigate-return-comment"
          className={[
            'pointer-events-auto inline-flex h-5 cursor-pointer items-center rounded-[4px] border px-1.5',
            'border-[color:var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]',
            'text-[11px] font-medium leading-none text-[var(--sniptale-color-text-primary)]',
            'hover:bg-[var(--sniptale-color-surface-hover)]',
            'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
          ].join(' ')}
          onClick={(event) => {
            event.stopPropagation();
            props.onReturnToComment();
          }}
        >
          {translate('content.designReview.navigateReturnToComment')}
        </button>
      </div>
    </div>
  );
}

function DesignReviewClearPendingIndicator() {
  return (
    <div className="pointer-events-none fixed bottom-3 left-1/2 z-[2147483647] -translate-x-1/2">
      <div
        role="status"
        aria-live="polite"
        data-ui="content.design-review.clear-pending-indicator"
        className={[
          'sniptale-design-review-chrome sniptale-compact-workspace',
          'inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5',
          'shadow-[0_10px_28px_-8px_rgba(0,0,0,0.36)]',
          'border-[color:var(--sniptale-color-border-soft)]',
          'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_0.98)]',
          'text-xs font-normal leading-4 text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        <Loader2
          aria-hidden="true"
          size={13}
          className="shrink-0 animate-spin text-[var(--sniptale-color-text-secondary)]"
        />
        <span className="whitespace-nowrap">
          {translate('content.designReview.sessionClearPending')}
        </span>
      </div>
    </div>
  );
}

export function DesignReviewSurface(props: {
  controller: ReturnType<typeof useDesignReviewController>;
  showChrome: boolean;
}) {
  useAppLocale();
  const { controller, showChrome } = props;
  const measureActive =
    showChrome && controller.enabled && !controller.checkOpen && controller.tool === 'compare';
  const measureModel = useDesignReviewMeasureModel(controller.viewState.measure, measureActive);

  return (
    <>
      <BrowserAnnotationMarkers
        activeTarget={
          controller.inspectorOpen || controller.toolPanelOpen
            ? (controller.viewState.selection?.element ?? null)
            : null
        }
        interactive={showChrome && controller.enabled && !controller.clearPending}
        onCloseRecord={controller.actions.close}
        onOpenRecord={controller.panel.openRecord}
        showChrome={showChrome}
      />
      {showChrome ? (
        <CommandPressScope value={true}>
          <DesignReviewFeedbackPanel
            onClose={controller.panel.close}
            onOpenRecord={controller.panel.openRecord}
            open={controller.panel.open}
          />
          <div
            data-ui="content.design-review.clear-pending-scope"
            data-clear-pending={controller.clearPending ? 'true' : undefined}
            aria-busy={controller.clearPending || undefined}
            className={
              controller.clearPending
                ? [
                    'contents [&_.sniptale-design-review-chrome]:pointer-events-none',
                    '[&_.sniptale-design-review-chrome]:opacity-60',
                    '[&_.sniptale-design-review-chrome]:select-none',
                  ].join(' ')
                : 'contents'
            }
          >
            {controller.enabled ? (
              <DesignReviewToolPanel
                tool={
                  controller.tool === 'comment' || controller.tool === 'navigate'
                    ? 'inspect'
                    : controller.tool
                }
                open={controller.toolPanelOpen}
                checkOpen={controller.checkOpen}
                checks={controller.checks}
                onFinding={controller.onFinding}
                workspace={controller.workspace}
                measureModel={measureModel}
                actions={controller.actions}
                state={controller.viewState}
              />
            ) : null}
            <DesignReviewMeasureProjection
              model={measureModel}
              active={
                measureActive &&
                Boolean(controller.viewState.measure?.a || controller.viewState.measure?.b)
              }
            />
            <DesignReviewMoveSurface
              enabled={controller.enabled && !controller.checkOpen && controller.tool === 'move'}
              actions={controller.actions}
              onOpenInspect={controller.workspace.inspect}
              state={controller.viewState}
            />
            <DesignReviewPopover
              actions={controller.actions}
              deleteError={controller.deleteError}
              onOpenInspect={controller.workspace.inspect}
              open={controller.inspectorOpen}
              state={controller.viewState}
            />
          </div>
          {controller.enabled && controller.clearPending ? (
            <DesignReviewClearPendingIndicator />
          ) : controller.enabled && controller.tool === 'navigate' && !controller.checkOpen ? (
            <DesignReviewNavigateIndicator onReturnToComment={controller.workspace.comment} />
          ) : null}
        </CommandPressScope>
      ) : null}
    </>
  );
}

export { useDesignReviewController };
