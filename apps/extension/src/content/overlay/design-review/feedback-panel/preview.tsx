import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { bindFloatingInteractionPositionListeners } from '@sniptale/ui/floating-interactions/placement';
import { useResolvedPortalTheme } from '@sniptale/ui/theme/safe-portal';
import { ensureContentUiMountTarget, useContentUiScale } from '../../../platform/dom-host';
import { translate } from '../../../../platform/i18n';
import type { BrowserDomAnnotationRecord } from '../../../parser/page-preparation/annotations';
import { getDesignReviewActionOption, getDesignReviewActionTone } from '../action-catalog';
import { getDesignReviewRecordAction, isDesignReviewRecordFromCurrentOrigin } from '../records';

function positionPreview(anchor: HTMLElement, layer: HTMLElement, scale: number): void {
  const rect = anchor.getBoundingClientRect();
  const clip = anchor.parentElement?.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + 12;
  const top = (viewport?.offsetTop ?? 0) + 12;
  const right = left + (viewport?.width ?? window.innerWidth) - 24;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 24;
  const clipped = clip && clip.height > 0 && (rect.bottom <= clip.top || rect.top >= clip.bottom);
  layer.style.visibility =
    !anchor.isConnected || clipped || rect.bottom <= top || rect.top >= bottom
      ? 'hidden'
      : 'visible';
  layer.style.width = `${Math.max(0, Math.min(300, (right - left) / scale))}px`;
  layer.style.maxHeight = `${Math.max(0, (bottom - top) / scale)}px`;
  const size = layer.getBoundingClientRect();
  const gap = 12 * scale;
  const fitsRight = rect.right + gap + size.width <= right;
  const fitsLeft = rect.left - gap - size.width >= left;
  let x = fitsRight ? rect.right + gap : rect.left - gap - size.width;
  let y = rect.top;
  if (!fitsRight && !fitsLeft) {
    if (rect.top - gap - size.height >= top) {
      x = rect.left;
      y = rect.top - gap - size.height;
    } else if (rect.bottom + gap + size.height <= bottom) {
      x = rect.left;
      y = rect.bottom + gap;
    }
  }
  layer.style.left = `${Math.max(left, Math.min(x, right - size.width))}px`;
  layer.style.top = `${Math.max(top, Math.min(y, bottom - size.height))}px`;
}

/** Keeps saved evidence from other origins outside the current page's readable DOM. */
export function FeedbackEvidenceText(props: { record: BrowserDomAnnotationRecord; text: string }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const privateRootRef = useRef<ShadowRoot | null>(null);
  const foreign = !isDesignReviewRecordFromCurrentOrigin(props.record);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!foreign || !host) return;
    const previous = privateRootRef.current;
    const root =
      previous?.host === host
        ? previous
        : host.attachShadow({
            mode: 'closed',
            clonable: false,
            serializable: false,
          });
    privateRootRef.current = root;
    root.replaceChildren(document.createTextNode(props.text));
    return () => root.replaceChildren();
  }, [foreign, props.text]);
  return foreign ? <span ref={hostRef} /> : <>{props.text}</>;
}

function CapturedFeedbackPreview(props: {
  preview: { dataUrl: string; width: number; height: number };
  label: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const privateRootRef = useRef<ShadowRoot | null>(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Captured pixels must remain outside the host page's readable and cloneable DOM.
    const root =
      privateRootRef.current ??
      host.attachShadow({
        mode: 'closed',
        clonable: false,
        serializable: false,
      });
    privateRootRef.current = root;
    const image = document.createElement('img');
    image.src = props.preview.dataUrl;
    image.width = props.preview.width;
    image.height = props.preview.height;
    image.alt = props.label;
    image.style.cssText =
      'display:block;height:auto;max-height:160px;width:100%;object-fit:contain;border-radius:4px';
    root.replaceChildren(image);
    return () => root.replaceChildren();
  }, [props.preview, props.label]);
  return <div ref={hostRef} className="mt-3" data-ui="content.design-review.feedback-snapshot" />;
}

export function FeedbackPreview(props: {
  record: BrowserDomAnnotationRecord;
  preview?: { dataUrl: string; width: number; height: number };
  unavailable?: boolean;
  anchor: HTMLElement;
  summary: string;
  label: string;
}) {
  const action = getDesignReviewRecordAction(props.record);
  const option = getDesignReviewActionOption(action);
  const Icon = option.icon;
  const ref = useRef<HTMLElement>(null);
  const scale = useContentUiScale();
  const theme = useResolvedPortalTheme(props.anchor);
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    const update = () => positionPreview(props.anchor, layer, scale);
    update();
    const unbind = bindFloatingInteractionPositionListeners(props.anchor, update);
    const observer = new ResizeObserver(update);
    observer.observe(props.anchor);
    observer.observe(layer);
    const panel = props.anchor.closest<HTMLElement>(
      '[data-ui="content.design-review.feedback-panel"]'
    );
    const panelObserver =
      panel && typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
    if (panel && panelObserver) {
      panelObserver.observe(panel, { attributes: true, attributeFilter: ['style'] });
    }
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      unbind?.();
      observer.disconnect();
      panelObserver?.disconnect();
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, [props.anchor, scale]);
  return createPortal(
    <aside
      ref={ref}
      data-theme={theme ?? undefined}
      data-floating-ui-capture-transient="true"
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace',
        'pointer-events-none fixed z-[2147483647] rounded-[6px] border p-3 shadow-xl',
        'border-[color:var(--sniptale-color-border-soft)]',
        'bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)] text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
      data-ui="content.design-review.feedback-preview"
      style={{ scale, transformOrigin: 'top left', overflow: 'hidden' }}
    >
      <div
        className={[
          'flex items-center gap-1.5 text-[13px] leading-5 font-medium',
          'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        <Icon className={getDesignReviewActionTone(action)} size={15} />
        {props.record.markerNumber !== undefined ? (
          <span className="tabular-nums text-[var(--sniptale-color-text-dim)]">
            #{props.record.markerNumber}
          </span>
        ) : null}
        <span>{translate(option.labelKey)}</span>
      </div>
      <div className="mt-2 text-xs text-[var(--sniptale-color-text-secondary)]">
        <FeedbackEvidenceText record={props.record} text={props.label} />
      </div>
      <div className="mt-1 truncate font-mono text-xs leading-4 text-[var(--sniptale-color-text-dim)]">
        <FeedbackEvidenceText record={props.record} text={props.record.evidence.targetPath} />
      </div>
      <div className="mt-2 break-all text-xs leading-4 text-[var(--sniptale-color-text-dim)]">
        {translate('content.designReview.panelPage')}{' '}
        <FeedbackEvidenceText record={props.record} text={props.record.evidence.pageUrl} />
      </div>
      {props.preview ? (
        <CapturedFeedbackPreview preview={props.preview} label={props.label} />
      ) : null}
      {props.unavailable ? (
        <p className="mt-2 text-xs leading-4 text-[var(--sniptale-color-text-dim)]">
          {translate('content.designReview.targetUnavailable')}
        </p>
      ) : null}
      <div className="my-3 border-t border-solid border-[color:var(--sniptale-color-border-soft)]" />
      <p className="sniptale-design-review-authored-text whitespace-pre-wrap break-words text-xs leading-5">
        <FeedbackEvidenceText record={props.record} text={props.summary} />
      </p>
      <div className="mt-3 text-right text-xs leading-4 text-[var(--sniptale-color-text-dim)]">
        {translate('content.designReview.panelClickHint')}
      </div>
    </aside>,
    ensureContentUiMountTarget()
  );
}
