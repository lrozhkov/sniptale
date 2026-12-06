import { PageControlVisibility } from '../../toolbar/controls/control-visibility';
import { PageToolbarControlsContext } from '../../toolbar/state/page-controls';
import { getActiveContentFocusOwner } from '../../toolbar/state/menu-focus';
import { useContext, useId, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { CONTENT_TEXT_MAX_CHARS } from '../../../../contracts/ai/content-text';
import { translate } from '../../../../platform/i18n';
import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';
import { resolveContentOverlayRoot, useContentUiScale } from '../../../platform/dom-host';
import {
  readDesignReviewPopoverTargetRect,
  resolveDesignReviewPopoverPosition,
  useDesignReviewPopoverMetrics,
} from '../../design-review/popover/position';
import { useDesignReviewPopoverDrag } from '../../design-review/popover/drag';
import { useTextRewriteSession } from './session';
import { isTextRewriteCompositionKey, TextRewriteForm } from './prompt-form';
type Session = ReturnType<typeof useTextRewriteSession>;
function useTextRewritePosition(
  session: Session,
  ref: RefObject<HTMLElement | null>,
  trigger: HTMLButtonElement | null
) {
  const uiScale = useContentUiScale();
  const target = session.target;
  const metrics = useDesignReviewPopoverMetrics({
    active: true,
    elementRef: ref,
    uiScale,
    measurementKey: [
      target !== null,
      session.request.proposal !== null,
      session.request.busy,
      session.request.error,
      session.request.providerFailureReason,
      session.models.failed,
      session.models.pending,
      session.models.unavailable,
      session.models.selectionFailed,
    ].join(':'),
  });
  const basePosition = resolveDesignReviewPopoverPosition(
    target ? { x: target.anchor.x / uiScale, y: target.anchor.y / uiScale } : { x: 12, y: 12 },
    readDesignReviewPopoverTargetRect(target?.element ?? trigger, uiScale),
    false,
    metrics,
    480
  );
  const drag = useDesignReviewPopoverDrag({
    active: true,
    basePosition,
    geometryKey: metrics?.height ?? 0,
    popoverRef: ref,
    resetKey: target?.element ?? null,
    uiScale,
  });
  return { basePosition, drag, uiScale };
}

function TextRewritePopover({
  session,
  trigger,
  onReselect,
}: {
  session: Session;
  trigger: HTMLButtonElement | null;
  onReselect(): void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const containedRef = useFloatingSurfaceWheelContainment(ref);
  const sourceId = useId();
  const position = useTextRewritePosition(session, ref, trigger);
  const target = session.target;

  const source = target?.text ?? '';
  const accessibleSource = source.length > 120 ? `${source.slice(0, 119)}…` : source;
  const isTooLarge = source.length > CONTENT_TEXT_MAX_CHARS;
  const charCountLabel = translate('content.toolbar.aiTextCharCount')
    .replace('{count}', String(source.length))
    .replace('{max}', String(CONTENT_TEXT_MAX_CHARS));

  if (!target) return null;

  return (
    <aside
      ref={containedRef}
      role="dialog"
      aria-label={translate('content.toolbar.aiTextTitle')}
      aria-describedby={session.request.proposal ? undefined : sourceId}
      data-ui="content.ai-text.popover"
      data-floating-ui-capture-transient="true"
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace pointer-events-auto fixed z-[2147483646]',
        'flex cursor-default flex-col overflow-visible rounded-[8px] border',
        'border-[color:var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
        'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
      style={{
        backgroundColor: 'rgb(from var(--sniptale-color-surface-panel) r g b / 1)',
        left: position.drag.position.left * position.uiScale,
        top: position.drag.position.top * position.uiScale,
        width: position.basePosition.width,
        maxHeight: position.basePosition.maxHeight,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.key !== 'Escape') return;
        if (isTextRewriteCompositionKey(event.nativeEvent)) {
          event.stopPropagation();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (session.request.proposal) session.request.discard();
        else onReselect();
      }}
    >
      <div
        className={[
          'flex min-h-9 shrink-0 items-center gap-1.5 rounded-t-[8px] border-b border-transparent',
          'pl-3 pr-2',
        ].join(' ')}
      >
        <div
          className={[
            'flex min-w-0 flex-1 cursor-grab touch-none items-center gap-1.5',
            'self-stretch active:cursor-grabbing',
          ].join(' ')}
          data-ui="content.ai-text.drag"
          title={translate('content.designReview.movePopover')}
          onPointerDown={position.drag.onPointerDown}
          onPointerMove={position.drag.onPointerMove}
          onPointerUp={position.drag.onPointerUp}
          onPointerCancel={position.drag.onPointerUp}
          onLostPointerCapture={position.drag.cancelPointerDrag}
        >
          <h2
            className="m-0 min-w-0 truncate text-[13px] font-medium leading-[18px]"
            data-ui="content.ai-text.title"
          >
            {translate('content.toolbar.aiTextTitle')}
          </h2>
        </div>
        <ContentToolbarButton
          tone="close"
          type="button"
          dataUi="content.ai-text.close"
          className={[
            'sniptale-dismiss-button',
            'inline-flex !h-6 !min-h-6 !w-6 !min-w-6 shrink-0 !p-0',
            'cursor-pointer items-center justify-center !rounded-[5px] [&_svg]:!size-3.5',
            'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
          ].join(' ')}
          aria-label={translate('content.toolbar.aiTextClose')}
          title={translate('content.toolbar.aiTextClose')}
          onClick={onReselect}
        >
          <X size={14} />
        </ContentToolbarButton>
      </div>
      {!session.request.proposal ? (
        <span id={sourceId} className="sr-only" data-ui="content.ai-text.source">
          {accessibleSource}
        </span>
      ) : null}
      {isTooLarge ? (
        <p
          role="alert"
          data-ui="content.ai-text.too-large-hint"
          className={[
            'shrink-0 px-3 py-1.5 text-xs leading-4 text-[var(--sniptale-color-danger)]',
          ].join(' ')}
        >
          {translate('content.toolbar.aiTextTooLarge')} ({charCountLabel})
        </p>
      ) : null}
      {target ? (
        <InspectorLayout>
          <TextRewriteForm session={session} />
        </InspectorLayout>
      ) : null}
    </aside>
  );
}

/** Keeps the text picker inside Content Editing and renders its form in the canonical overlay root. */
export function TextRewriteControl(props: {
  visible: boolean;
  active: boolean;
  disabled?: boolean;
  onActiveChange(active: boolean): void;
}) {
  const preferences = useContext(PageToolbarControlsContext);
  const active =
    props.visible &&
    props.active &&
    !preferences?.editing &&
    preferences?.isVisible('editing-ai-text') !== false;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreTriggerFocus = () => {
    const trigger = triggerRef.current;
    const focusOwner = getActiveContentFocusOwner();
    if (focusOwner) focusOwner.restoreFocus(trigger);
    else trigger?.focus({ preventScroll: true });
  };
  const session = useTextRewriteSession({
    active,
    onClose: () => {
      props.onActiveChange(false);
      restoreTriggerFocus();
    },
    onApplied: restoreTriggerFocus,
  });
  const portal = resolveContentOverlayRoot();
  if (!props.visible) return null;
  return (
    <PageControlVisibility
      control="editing-ai-text"
      label={translate('content.toolbar.aiTextSelect')}
    >
      <ContentToolbarButton
        ref={triggerRef}
        type="button"
        disabled={props.disabled}
        active={active}
        aria-pressed={active}
        aria-haspopup="dialog"
        aria-expanded={active && Boolean(session.target)}
        aria-label={translate('content.toolbar.aiTextSelect')}
        title={translate('content.toolbar.aiTextSelectHint')}
        dataUi="content.toolbar.ai-text"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (active ? session.close() : props.onActiveChange(true))}
      >
        <Sparkles size={18} aria-hidden="true" />
      </ContentToolbarButton>
      {active && portal
        ? createPortal(
            <CommandPressScope value={true}>
              {session.target ? (
                <TextRewritePopover
                  session={session}
                  trigger={triggerRef.current}
                  onReselect={() => {
                    session.replaceTarget();
                    restoreTriggerFocus();
                  }}
                />
              ) : (
                <span role="status" className="sr-only" data-ui="content.ai-text.pick-guidance">
                  {translate(
                    session.unavailableTarget
                      ? 'content.toolbar.aiTextUnsupportedTarget'
                      : 'content.toolbar.aiTextPickGuidance'
                  )}
                </span>
              )}
            </CommandPressScope>,
            portal
          )
        : null}
    </PageControlVisibility>
  );
}
