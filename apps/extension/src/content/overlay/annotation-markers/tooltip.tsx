import type { MouseEvent, RefObject } from 'react';
import { translate } from '../../../platform/i18n';
import type { BrowserDomAnnotationRecord } from '../../parser/page-preparation/annotations';
import {
  getDesignReviewActionOption,
  getDesignReviewActionTone,
} from '../design-review/action-catalog';
import { getDesignReviewRecordAction } from '../design-review/records';
import type { AnnotationMarkerPosition } from './position';

function handleTooltipScroll(
  event: Pick<KeyboardEvent, 'key' | 'preventDefault'>,
  tooltip: HTMLElement | null
): void {
  if (!tooltip) return;
  const page = Math.max(24, tooltip.clientHeight - 16);
  const commands: Partial<Record<string, number>> = {
    ArrowDown: 24,
    ArrowUp: -24,
    PageDown: page,
    PageUp: -page,
  };
  let nextScrollTop: number | undefined;
  if (event.key === 'Home') nextScrollTop = 0;
  else if (event.key === 'End') nextScrollTop = tooltip.scrollHeight;
  else if (commands[event.key] !== undefined)
    nextScrollTop = tooltip.scrollTop + commands[event.key]!;
  if (nextScrollTop === undefined) return;
  event.preventDefault();
  tooltip.scrollTop = Math.max(
    0,
    Math.min(nextScrollTop, Math.max(0, tooltip.scrollHeight - tooltip.clientHeight))
  );
}

export function AnnotationMarkerTooltip(props: {
  containerRef?: RefObject<HTMLSpanElement | null>;
  id: string;
  onMouseEnter?: () => void;
  onMouseLeave?: (event: MouseEvent<HTMLSpanElement>) => void;
  position: AnnotationMarkerPosition;
  record: BrowserDomAnnotationRecord;
  scrollRef: RefObject<HTMLSpanElement | null>;
  transformOrigin: 'top left' | 'top right';
}) {
  const action = getDesignReviewRecordAction(props.record);
  const option = getDesignReviewActionOption(action);
  const Icon = option.icon;
  const summary =
    props.record.comment ||
    (props.record.propertyChanges.length > 0
      ? `${translate('content.designReview.panelPropertiesChanged')}: ${props.record.propertyChanges.length}`
      : translate('content.designReview.panelNoComment'));

  return (
    <span
      className={[
        'sniptale-annotation-marker-tooltip pointer-events-auto fixed',
        'z-[2147483647]',
        ...(props.position.tooltipCorridor === 'none'
          ? []
          : [
              'before:pointer-events-auto before:absolute before:left-0 before:right-0',
              "before:h-2 before:content-['']",
              props.position.tooltipCorridor === 'below' ? 'before:-top-2' : 'before:-bottom-2',
            ]),
      ].join(' ')}
      id={props.id}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      ref={props.containerRef}
      role="tooltip"
      style={{
        bottom: props.position.tooltipBottom ?? undefined,
        left: props.position.tooltipLeft ?? undefined,
        right: props.position.tooltipRight ?? undefined,
        top: props.position.tooltipTop ?? undefined,
        transformOrigin: props.transformOrigin,
      }}
    >
      <span
        className={[
          'block box-border max-w-[300px] overscroll-contain overflow-y-auto',
          'whitespace-pre-wrap break-words rounded-[8px] border',
          'border-[color:var(--sniptale-color-border-soft)]',
          'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)] text-xs',
          'text-[var(--sniptale-color-text-primary)]',
          'shadow-[0_14px_34px_-10px_rgba(0,0,0,0.36),0_3px_8px_-2px_rgba(0,0,0,0.18)]',
          props.position.compactTooltip ? 'p-1.5' : 'px-3 py-2.5',
        ].join(' ')}
        data-ui="content.annotation-marker-tooltip-scroll"
        ref={props.scrollRef}
        style={{
          maxHeight: props.position.tooltipMaxHeight,
          maxWidth: props.position.tooltipMaxWidth,
        }}
      >
        <span
          className={`flex items-center gap-1.5 text-[12px] font-medium ${getDesignReviewActionTone(action)}`}
        >
          <Icon size={14} />
          {translate(option.labelKey)}
        </span>
        <span className="mt-1 block truncate font-mono text-[10px] text-[var(--sniptale-color-text-dim)]">
          {props.record.evidence.targetPath}
        </span>
        <span className="my-2 block border-t border-[color:var(--sniptale-color-border-soft)]" />
        <span className="sniptale-design-review-authored-text block leading-5">{summary}</span>
        <span className="mt-2 block text-right text-[10px] text-[var(--sniptale-color-text-dim)]">
          {translate('content.designReview.panelClickHint')}
        </span>
      </span>
    </span>
  );
}

export { handleTooltipScroll };
