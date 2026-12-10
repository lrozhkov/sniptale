import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  bindFloatingInteractionPositionListeners,
  resolveToolbarSurfacePlacement,
  TOOLBAR_SURFACE_GAP_PX,
} from '@sniptale/ui/floating-interactions/placement';
import {
  projectClientRectToContentUi,
  resolveContentUiViewport,
} from '@sniptale/ui/floating-interactions/scale';
import {
  ProductDropdownDivider,
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Funnel } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import type { BrowserDesignReviewAction } from '../../../parser/page-preparation/annotations';
import { useContentUiScale } from '../../../platform/dom-host';
import { DESIGN_REVIEW_ACTIONS } from '../action-catalog';

export type FeedbackActionFilter = BrowserDesignReviewAction | 'all';
export type FeedbackStatusFilter = 'all' | 'current-page' | 'unavailable';

const FILTER_MENU_WIDTH = 192;
const FILTER_MENU_FALLBACK_HEIGHT = 240;
const FILTER_VIEWPORT_MARGIN = 8;

const STATUS_FILTER_OPTIONS: readonly {
  status: FeedbackStatusFilter;
  labelKey: TranslationKey;
}[] = [
  { status: 'all', labelKey: 'content.designReview.feedbackStatusAll' },
  { status: 'current-page', labelKey: 'content.designReview.feedbackStatusCurrentPage' },
  { status: 'unavailable', labelKey: 'content.designReview.feedbackStatusUnavailable' },
];

export function FeedbackFilter(props: {
  filter: FeedbackActionFilter;
  statusFilter?: FeedbackStatusFilter;
  showStatusFilter?: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onChange: (filter: FeedbackActionFilter) => void;
  onStatusChange?: (status: FeedbackStatusFilter) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const statusFilter = props.statusFilter ?? 'all';
  const hasActiveFilter = props.filter !== 'all' || statusFilter !== 'all';
  const uiScale = useContentUiScale();
  const [menuLayout, setMenuLayout] = useState<{
    placement: 'up' | 'down';
    style: CSSProperties;
  }>({
    placement: 'down',
    style: {},
  });

  useLayoutEffect(() => {
    if (!props.open) return;
    const trigger = props.triggerRef.current;
    const menu =
      props.menuRef.current ??
      props.rootRef.current?.querySelector<HTMLDivElement>(
        '[data-ui="content.design-review.feedback-filter-menu"]'
      );
    if (!trigger || !menu) return;

    const updatePlacement = () => {
      const triggerClientRect = trigger.getBoundingClientRect();
      const triggerBox = projectClientRectToContentUi(
        {
          x: triggerClientRect.left,
          y: triggerClientRect.top,
          width: triggerClientRect.width,
          height: triggerClientRect.height,
        },
        uiScale
      );
      const visualViewport = window.visualViewport;
      const viewport = resolveContentUiViewport({
        clientWidth: visualViewport?.width ?? window.innerWidth,
        clientHeight: visualViewport?.height ?? window.innerHeight,
        scale: uiScale,
      });
      const menuRect = menu.getBoundingClientRect();
      const preferredWidth =
        menuRect.width > 0 ? menuRect.width / uiScale : menu.offsetWidth || FILTER_MENU_WIDTH;
      const preferredHeight =
        menu.scrollHeight > 0
          ? menu.scrollHeight
          : menuRect.height > 0
            ? menuRect.height / uiScale
            : FILTER_MENU_FALLBACK_HEIGHT;
      const spaceBelow = Math.max(
        0,
        viewport.height -
          (triggerBox.y + triggerBox.height) -
          TOOLBAR_SURFACE_GAP_PX -
          FILTER_VIEWPORT_MARGIN
      );
      const spaceAbove = Math.max(
        0,
        triggerBox.y - TOOLBAR_SURFACE_GAP_PX - FILTER_VIEWPORT_MARGIN
      );
      const placement: 'up' | 'down' =
        spaceBelow < preferredHeight && spaceAbove > spaceBelow ? 'up' : 'down';
      const resolved = resolveToolbarSurfacePlacement({
        anchor: {
          x: triggerBox.x + triggerBox.width - preferredWidth,
          y: triggerBox.y,
          width: preferredWidth,
          height: triggerBox.height,
        },
        toolbar: triggerBox,
        viewport,
        width: preferredWidth,
        height: preferredHeight,
        placement,
      });
      const deltaLeft = resolved.left - triggerBox.x;
      const deltaTop = resolved.top - triggerBox.y;
      const nextStyle: CSSProperties = {
        left: `${Math.round(deltaLeft)}px`,
        top: `${Math.round(deltaTop)}px`,
        right: 'auto',
        maxWidth: `${Math.max(0, Math.floor(resolved.maxWidth))}px`,
        maxHeight: `${Math.max(0, Math.floor(resolved.maxHeight))}px`,
      };
      setMenuLayout((current) =>
        current.placement === placement &&
        current.style.left === nextStyle.left &&
        current.style.top === nextStyle.top &&
        current.style.maxWidth === nextStyle.maxWidth &&
        current.style.maxHeight === nextStyle.maxHeight
          ? current
          : { placement, style: nextStyle }
      );
    };

    updatePlacement();
    const unbind = bindFloatingInteractionPositionListeners(trigger, updatePlacement);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePlacement);
    observer?.observe(trigger);
    observer?.observe(menu);
    const panel = trigger.closest<HTMLElement>('[data-ui="content.design-review.feedback-panel"]');
    const panelObserver =
      panel && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(updatePlacement)
        : null;
    if (panel && panelObserver) {
      panelObserver.observe(panel, { attributes: true, attributeFilter: ['style'] });
    }
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener('resize', updatePlacement);
    visualViewport?.addEventListener('scroll', updatePlacement);
    return () => {
      unbind?.();
      observer?.disconnect();
      panelObserver?.disconnect();
      visualViewport?.removeEventListener('resize', updatePlacement);
      visualViewport?.removeEventListener('scroll', updatePlacement);
    };
  }, [props.menuRef, props.open, props.rootRef, props.showStatusFilter, props.triggerRef, uiScale]);

  useEffect(() => {
    if (!props.open) return;
    const menu =
      props.menuRef.current ??
      props.rootRef.current?.querySelector<HTMLElement>(
        '[data-ui="content.design-review.feedback-filter-menu"]'
      );
    const selected = menu?.querySelector<HTMLElement>('[aria-checked="true"]');
    selected?.focus();
  }, [props.menuRef, props.open, props.rootRef]);

  const selectAction = (filter: FeedbackActionFilter) => {
    props.onChange(filter);
    props.onOpenChange(false);
    queueMicrotask(() => props.triggerRef.current?.focus());
  };

  const selectStatus = (status: FeedbackStatusFilter) => {
    props.onStatusChange?.(status);
    props.onOpenChange(false);
    queueMicrotask(() => props.triggerRef.current?.focus());
  };

  return (
    <div className="relative shrink-0" ref={props.rootRef}>
      <ContentToolbarButton
        active={hasActiveFilter}
        ref={props.triggerRef}
        type="button"
        aria-expanded={props.open}
        aria-haspopup="menu"
        aria-label={translate('content.designReview.panelFilter')}
        title={translate('content.designReview.panelFilter')}
        className="sniptale-feedback-icon-button inline-flex h-8 w-8 items-center justify-center rounded-[6px]"
        onClick={() => props.onOpenChange(!props.open)}
      >
        <Funnel size={16} />
      </ContentToolbarButton>
      {props.open ? (
        <ProductDropdownMenu
          className={[
            'sniptale-design-review-filter-menu sniptale-feedback-filter-menu',
            'absolute z-10 grid w-48 gap-0.5 overflow-y-auto overscroll-contain',
            'rounded-[6px] border p-1.5 shadow-xl',
            'border-[color:var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-panel)]',
          ].join(' ')}
          role="menu"
          data-placement={menuLayout.placement}
          data-ui="content.design-review.feedback-filter-menu"
          style={menuLayout.style}
        >
          <ProductActionButton
            compact
            tone="toggle"
            active={props.filter === 'all'}
            type="button"
            aria-checked={props.filter === 'all'}
            className={[
              'w-full rounded-[4px] px-2 py-1.5 text-left',
              'text-[12px] leading-4 font-normal text-[var(--sniptale-color-text-primary)]',
              'hover:bg-[var(--sniptale-color-surface-input)]',
            ].join(' ')}
            onClick={() => selectAction('all')}
            role="menuitemradio"
          >
            {translate('content.designReview.panelFilterAll')}
          </ProductActionButton>
          {DESIGN_REVIEW_ACTIONS.map((option) => (
            <ProductActionButton
              compact
              tone="toggle"
              active={props.filter === option.action}
              key={option.action}
              type="button"
              aria-checked={props.filter === option.action}
              className={[
                'w-full rounded-[4px] px-2 py-1.5 text-left',
                'text-[12px] leading-4 font-normal text-[var(--sniptale-color-text-primary)]',
                'hover:bg-[var(--sniptale-color-surface-input)]',
              ].join(' ')}
              onClick={() => selectAction(option.action)}
              role="menuitemradio"
            >
              {translate(option.labelKey)}
            </ProductActionButton>
          ))}
          {props.showStatusFilter && props.onStatusChange ? (
            <>
              <ProductDropdownDivider />
              <ProductDropdownSectionLabel
                className={[
                  'px-2 py-1 text-[11px] font-medium',
                  'text-[var(--sniptale-color-text-dim)]',
                ].join(' ')}
              >
                {translate('content.designReview.feedbackFilterStatus')}
              </ProductDropdownSectionLabel>
              {STATUS_FILTER_OPTIONS.map((option) => (
                <ProductActionButton
                  compact
                  tone="toggle"
                  active={statusFilter === option.status}
                  key={option.status}
                  type="button"
                  aria-checked={statusFilter === option.status}
                  className={[
                    'w-full rounded-[4px] px-2 py-1.5 text-left',
                    'text-[12px] leading-4 font-normal text-[var(--sniptale-color-text-primary)]',
                    'hover:bg-[var(--sniptale-color-surface-input)]',
                  ].join(' ')}
                  onClick={() => selectStatus(option.status)}
                  role="menuitemradio"
                >
                  {translate(option.labelKey)}
                </ProductActionButton>
              ))}
            </>
          ) : null}
        </ProductDropdownMenu>
      ) : null}
    </div>
  );
}
