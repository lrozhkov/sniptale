import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../../../platform/i18n';

/** The list and detail share one scroll container. Returning restores the overview position. */
export function useCheckScreenScroll(screen: string | null, active = true) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<string | null>(null);
  const wasActive = useRef(false);
  const positions = useRef(new Map<string | null, number>());
  useLayoutEffect(() => {
    const panel = ref.current?.closest<HTMLElement>(
      '[data-ui="content.design-review.tool-panel-body"]'
    );
    if (!panel || !active) {
      wasActive.current = false;
      return;
    }
    if (!wasActive.current || previous.current !== screen) {
      panel.scrollTop = positions.current.get(screen) ?? 0;
      previous.current = screen;
    }
    wasActive.current = true;
    const remember = () => {
      const saved = positions.current;
      saved.set(screen, panel.scrollTop);
      if (saved.size > 202) {
        const oldest = [...saved.keys()].find((key) => key !== null && key !== screen);
        if (oldest !== undefined) saved.delete(oldest);
      }
    };
    remember();
    panel.addEventListener('scroll', remember, { passive: true });
    return () => panel.removeEventListener('scroll', remember);
  }, [screen, active]);
  return ref;
}

/** Native summary keyboard behavior, presented as one screen rather than nested accordions. */
export function CheckRuleScreen(props: {
  dataUi: string;
  label: string;
  detailLabel?: string;
  count: string;
  impact?: string;
  tone?: 'critical' | 'serious' | 'moderate' | 'minor' | 'unknown';
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  const hint = useOverflowTitle<HTMLSpanElement>(props.label);
  const backLabel = `${translate('content.designReview.checkBackRules')}: ${props.label}`;
  return (
    <details
      data-ui={props.dataUi}
      className="sniptale-check-rule-screen"
      data-tone={props.tone}
      open={props.open}
      onToggle={(event) => {
        if (event.currentTarget.open !== props.open) props.onOpenChange(event.currentTarget.open);
      }}
    >
      <summary
        aria-label={props.open ? backLabel : undefined}
        title={props.open ? backLabel : undefined}
        className="sniptale-check-rule-row"
      >
        {props.open ? (
          <ArrowLeft size={15} aria-hidden="true" />
        ) : props.tone ? (
          <span className="sniptale-check-severity-dot" aria-hidden="true" />
        ) : null}
        <span className="min-w-0 flex-1 truncate" ref={hint.ref} title={hint.title}>
          {props.label}
        </span>
        {props.impact ? <span className="sniptale-check-impact">{props.impact}</span> : null}
        <span className="sniptale-check-count tabular-nums">{props.count}</span>
        {!props.open ? <ChevronRight size={14} aria-hidden="true" /> : null}
      </summary>
      {props.open ? (
        <div className="grid min-w-0 gap-2 pt-2">
          {props.detailLabel && (props.detailLabel !== props.label || hint.title) ? (
            <h3 className="text-[12px] leading-[17px] text-[var(--sniptale-color-text-primary)]">
              {props.detailLabel}
            </h3>
          ) : null}
          {props.children}
        </div>
      ) : null}
    </details>
  );
}
