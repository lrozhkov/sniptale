import { PageControlVisibility } from '../../toolbar/controls/control-visibility';
import { PageToolbarControlsContext } from '../../toolbar/state/page-controls';
import { getActiveContentFocusOwner } from '../../toolbar/state/menu-focus';
import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react';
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
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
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
  const [sourceExpanded, setSourceExpanded] = useState(false);
  const position = useTextRewritePosition(session, ref, trigger);
  const target = session.target;

  useEffect(() => {
    setSourceExpanded(false);
  }, [target]);

  const source = target?.text ?? '';
  const overflow = useOverflowTitle<HTMLSpanElement>(source);
  const isLongSource = !!overflow.title || source.includes('\n');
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
          'bg-[var(--sniptale-color-surface-input)]/25 pl-3 pr-2',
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
          <Sparkles
            size={14}
            aria-hidden="true"
            className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
          />
          <span
            className="min-w-0 truncate text-[13px] font-medium leading-[18px]"
            data-ui="content.ai-text.title"
          >
            {translate('content.toolbar.aiTextTitle')}
          </span>
        </div>
        <ContentToolbarButton
          tone="close"
          type="button"
          dataUi="content.ai-text.close"
          className="sniptale-dismiss-button shrink-0 !size-6 !min-h-6 !min-w-6 !rounded-[5px] !p-0"
          aria-label={translate('content.toolbar.aiTextClose')}
          title={translate('content.toolbar.aiTextClose')}
          onClick={onReselect}
        >
          <X size={14} />
        </ContentToolbarButton>
      </div>
      {target && !session.request.proposal ? (
        <div
          className={[
            'flex min-w-0 shrink-0 items-center gap-1.5 border-b',
            'border-[color:var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/35 px-3 py-1.5',
          ].join(' ')}
        >
          <span
            ref={overflow.ref}
            data-ui="content.ai-text.source"
            className="min-w-0 flex-1 truncate text-xs select-text"
            title={overflow.title}
          >
            {source}
          </span>
          {isLongSource ? (
            <button
              type="button"
              data-ui="content.ai-text.source-toggle"
              aria-expanded={sourceExpanded}
              aria-label={translate(
                sourceExpanded
                  ? 'content.toolbar.aiTextCollapseSource'
                  : 'content.toolbar.aiTextExpandSource'
              )}
              title={translate(
                sourceExpanded
                  ? 'content.toolbar.aiTextCollapseSource'
                  : 'content.toolbar.aiTextExpandSource'
              )}
              className={[
                'inline-flex size-6 shrink-0 items-center justify-center rounded-[4px] border-0 bg-transparent',
                'text-[var(--sniptale-color-text-secondary)] hover:bg-[var(--sniptale-color-surface-hover)]',
                'hover:text-[var(--sniptale-color-text-primary)]',
                'focus-visible:outline focus-visible:outline-2',
                'focus-visible:outline-[var(--sniptale-color-border-strong)]',
              ].join(' ')}
              onClick={() => setSourceExpanded((prev) => !prev)}
            >
              {target && sourceExpanded ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      ) : null}
      {target && sourceExpanded && !session.request.proposal ? (
        <div
          data-ui="content.ai-text.source-full"
          className={[
            'shrink-0 border-b border-[color:var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)] px-3 py-2',
          ].join(' ')}
        >
          <div
            className={[
              'max-h-28 overflow-y-auto whitespace-pre-wrap break-words',
              'text-[12px] font-normal leading-[18px]',
              'text-[var(--sniptale-color-text-primary)] select-text',
            ].join(' ')}
          >
            {source}
          </div>
          <div
            data-ui="content.ai-text.char-count"
            className={[
              'mt-1.5 text-right text-[12px] font-normal leading-4 tabular-nums',
              isTooLarge
                ? 'text-[var(--sniptale-color-danger)]'
                : 'text-[var(--sniptale-color-text-secondary)]',
            ].join(' ')}
          >
            {charCountLabel}
          </div>
        </div>
      ) : null}
      {isTooLarge && !sourceExpanded ? (
        <p
          role="alert"
          data-ui="content.ai-text.too-large-hint"
          className={[
            'shrink-0 border-b border-[color:var(--sniptale-color-border-soft)]',
            'px-3 py-1.5 text-xs leading-4 text-[var(--sniptale-color-danger)]',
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
