import { Grip } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { translate } from '../../../platform/i18n';
import { registerContentOwnedPassiveChrome, useContentUiScale } from '../../platform/dom-host';
import { browserAnnotationSession } from '../../parser/page-preparation/annotations';
import {
  getDesignReviewActionOption,
  getDesignReviewActionTone,
} from '../design-review/action-catalog';
import {
  getDesignReviewRecordAction,
  isDesignReviewFeedbackRecord,
} from '../design-review/records';
import { useAnnotationMarkerDrag } from './drag';
import {
  useMarkerPositions,
  type AnnotationMarkerOffset,
  type AnnotationMarkerPosition,
  type AnnotationMarkerProjection,
} from './position';
import { AnnotationMarkerTooltip, handleTooltipScroll } from './tooltip';

const ZERO_OFFSET: AnnotationMarkerOffset = { x: 0, y: 0 };

function getTooltipId(annotationId: number): string {
  return `sniptale-design-review-feedback-${annotationId}`;
}

function isNodeWithin(target: EventTarget | null, container: Element | null): boolean {
  return Boolean(container && target instanceof Node && container.contains(target));
}

function usePassiveContentChromeRef<T extends Element>(elementRef?: RefObject<T | null>) {
  const cleanupRef = useRef<() => void>(() => undefined);
  const ref = useCallback(
    (element: T | null) => {
      if (elementRef) elementRef.current = element;
      cleanupRef.current();
      cleanupRef.current = registerContentOwnedPassiveChrome(element);
    },
    [elementRef]
  );
  useLayoutEffect(() => () => cleanupRef.current(), []);
  return ref;
}

function AnnotationMarker(
  props: AnnotationMarkerProjection & {
    active: boolean;
    describedByTooltipId: string | undefined;
    interactive: boolean;
    onCloseRecord?: () => void;
    onDismissTooltip: () => void;
    onFocusChange: (annotationId: number, focused: boolean) => void;
    onHoverChange: (annotationId: number, hovered: boolean) => void;
    showChrome: boolean;
    offset: AnnotationMarkerOffset;
    onOffsetChange: (offset: AnnotationMarkerOffset) => void;
    onOpenRecord?: (annotationId: number) => boolean;
    position: AnnotationMarkerPosition;
    tooltipRef: RefObject<HTMLSpanElement | null>;
    tooltipScrollRef: RefObject<HTMLSpanElement | null>;
    uiScale: number;
  }
) {
  const markerGroupRef = usePassiveContentChromeRef<HTMLDivElement>();
  const markerButtonRef = usePassiveContentChromeRef<HTMLButtonElement>();
  const drag = useAnnotationMarkerDrag({
    offset: props.offset,
    onChange: props.onOffsetChange,
    target: props.target,
    uiScale: props.uiScale,
  });
  if (props.record.markerNumber === undefined) return null;

  const action = getDesignReviewRecordAction(props.record);
  const option = getDesignReviewActionOption(action);
  const Icon = option.icon;
  const markerLabel = [
    translate('content.designReview.markerNumberLabel'),
    `${props.record.markerNumber}:`,
    translate(option.labelKey),
  ].join(' ');

  const handleMouseEnter = () => {
    if (!props.showChrome) return;
    props.onHoverChange(props.record.annotationId, true);
  };

  const handleMouseLeave = (event: MouseEvent<HTMLDivElement>) => {
    if (isNodeWithin(event.relatedTarget, props.tooltipRef.current)) return;
    props.onHoverChange(props.record.annotationId, false);
  };

  const handleFocus = () => {
    if (!props.showChrome) return;
    props.onFocusChange(props.record.annotationId, true);
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (
      isNodeWithin(event.relatedTarget, event.currentTarget) ||
      isNodeWithin(event.relatedTarget, props.tooltipRef.current)
    ) {
      return;
    }
    props.onFocusChange(props.record.annotationId, false);
  };

  return (
    <div
      className="group pointer-events-none fixed"
      data-annotation-id={props.record.annotationId}
      data-ui="content.annotation-marker"
      onBlur={handleBlur}
      onFocus={handleFocus}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      ref={markerGroupRef}
      style={{
        left: props.position.markerLeft ?? undefined,
        right: props.position.markerRight ?? undefined,
        top: props.position.markerTop,
      }}
    >
      <div
        className="sniptale-annotation-marker-chrome relative inline-flex"
        style={{ transformOrigin: props.position.markerRight === null ? 'top left' : 'top right' }}
      >
        <button
          type="button"
          aria-describedby={props.describedByTooltipId}
          aria-label={markerLabel}
          className={[
            'inline-flex min-w-6 items-center justify-center gap-1',
            'box-border h-6 overflow-hidden rounded-full border-solid transition-colors',
            props.active
              ? 'border-[color:var(--sniptale-color-accent)]'
              : [
                  'border-[color:var(--sniptale-color-border-strong)]',
                  'hover:border-[color:var(--sniptale-color-text-primary)]',
                ].join(' '),
            'bg-[var(--sniptale-color-surface-canvas)] px-1.5 text-[11px] font-semibold',
            'leading-none tabular-nums text-[var(--sniptale-color-text-primary)]',
            'shadow-[0_2px_8px_rgba(0,0,0,0.28)] outline-none',
            'focus-visible:border-[color:var(--sniptale-color-focus-ring)]',
            props.showChrome ? 'pointer-events-auto' : 'pointer-events-none',
            props.interactive ? 'cursor-pointer' : 'cursor-help',
          ].join(' ')}
          data-active={props.active ? 'true' : undefined}
          data-ui="content.annotation-marker-button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!props.interactive) return;
            if (props.active) {
              props.onCloseRecord?.();
            } else {
              props.onOpenRecord?.(props.record.annotationId);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              props.onDismissTooltip();
              return;
            }
            if (props.describedByTooltipId) {
              handleTooltipScroll(event, props.tooltipScrollRef.current);
            }
          }}
          ref={markerButtonRef}
          style={{
            borderWidth: 2,
            maxWidth: 'calc(var(--sniptale-content-ui-viewport-width) - 8px)',
          }}
          tabIndex={props.showChrome ? 0 : -1}
        >
          <Icon
            aria-hidden="true"
            className={`pointer-events-none ${getDesignReviewActionTone(action)}`}
            size={12}
            strokeWidth={2.25}
          />
          <span className="pointer-events-none truncate">{props.record.markerNumber}</span>
        </button>
        {props.showChrome && props.interactive ? (
          <button
            type="button"
            aria-label={translate('content.designReview.moveMarker')}
            className={[
              'sniptale-annotation-marker-drag-handle pointer-events-auto absolute',
              '-right-1 -top-3 hidden h-5 w-5 touch-none',
              'items-center justify-center rounded-full border shadow-md outline-none',
              'border-[color:var(--sniptale-color-border-soft)]',
              'bg-[var(--sniptale-color-surface-panel)] group-hover:inline-flex',
              'group-focus-within:inline-flex focus-visible:border-[color:var(--sniptale-color-focus-ring)]',
              'cursor-grab active:cursor-grabbing',
            ].join(' ')}
            data-sniptale-activation-bridge="off"
            data-ui="content.annotation-marker-drag-handle"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerCancel={drag.onPointerUp}
            onPointerDown={(event) => {
              props.onDismissTooltip();
              drag.onPointerDown(event);
            }}
            onPointerMove={drag.onPointerMove}
            onPointerUp={drag.onPointerUp}
          >
            <Grip size={11} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function createMarkerProjections(_revision: number): AnnotationMarkerProjection[] {
  return browserAnnotationSession.getState().domRecords.flatMap((record) => {
    if (!isDesignReviewFeedbackRecord(record) || record.markerNumber === undefined) return [];
    const target = browserAnnotationSession.getLiveTarget(record.annotationId);
    return target ? [{ record, target }] : [];
  });
}

export function BrowserAnnotationMarkers(props: {
  activeTarget?: Element | null;
  interactive?: boolean;
  onCloseRecord?: () => void;
  onOpenRecord?: (annotationId: number) => boolean;
  showChrome?: boolean;
}) {
  const showChrome = props.showChrome ?? true;
  const uiScale = useContentUiScale();
  const markerLayerElementRef = useRef<HTMLDivElement | null>(null);
  const markerLayerRef = usePassiveContentChromeRef<HTMLDivElement>(markerLayerElementRef);
  const tooltipRef = useRef<HTMLSpanElement | null>(null);
  const tooltipScrollRef = useRef<HTMLSpanElement | null>(null);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<number | null>(null);
  const [focusedAnnotationId, setFocusedAnnotationId] = useState<number | null>(null);
  const [offsets, setOffsets] = useState<ReadonlyMap<number, AnnotationMarkerOffset>>(
    () => new Map()
  );
  const revision = useSyncExternalStore(
    browserAnnotationSession.subscribe,
    () => browserAnnotationSession.getState().revision,
    () => 0
  );
  const projections = useMemo(() => createMarkerProjections(revision), [revision]);
  const positions = useMarkerPositions(projections, offsets, uiScale, markerLayerElementRef);

  useEffect(() => {
    const liveIds = new Set(projections.map(({ record }) => record.annotationId));
    setOffsets((current) => {
      const next = new Map([...current].filter(([annotationId]) => liveIds.has(annotationId)));
      return next.size === current.size ? current : next;
    });
    setHoveredAnnotationId((current) =>
      current !== null && liveIds.has(current) ? current : null
    );
    setFocusedAnnotationId((current) =>
      current !== null && liveIds.has(current) ? current : null
    );
  }, [projections]);

  useEffect(() => {
    setHoveredAnnotationId((current) =>
      current !== null && positions.has(current) ? current : null
    );
    setFocusedAnnotationId((current) =>
      current !== null && positions.has(current) ? current : null
    );
  }, [positions]);

  useEffect(() => {
    if (!showChrome) {
      setHoveredAnnotationId(null);
      setFocusedAnnotationId(null);
    }
  }, [showChrome]);

  const handleHoverChange = useCallback((annotationId: number, hovered: boolean) => {
    setHoveredAnnotationId((current) => {
      if (hovered) return annotationId;
      return current === annotationId ? null : current;
    });
  }, []);

  const handleFocusChange = useCallback((annotationId: number, focused: boolean) => {
    setFocusedAnnotationId((current) => {
      if (focused) return annotationId;
      return current === annotationId ? null : current;
    });
  }, []);

  const handleDismissTooltip = useCallback(() => {
    setHoveredAnnotationId(null);
    setFocusedAnnotationId(null);
  }, []);

  const tooltipAnnotationId = hoveredAnnotationId ?? focusedAnnotationId;
  const activeTooltip = useMemo(() => {
    if (!showChrome || tooltipAnnotationId === null) return null;
    const projection = projections.find(
      ({ record }) => record.annotationId === tooltipAnnotationId
    );
    if (!projection || props.activeTarget === projection.target) return null;
    const position = positions.get(tooltipAnnotationId);
    if (!position || projection.record.markerNumber === undefined) return null;
    return {
      id: getTooltipId(projection.record.annotationId),
      position,
      record: projection.record,
    };
  }, [positions, projections, props.activeTarget, showChrome, tooltipAnnotationId]);

  return (
    <div
      className="sniptale-annotation-marker-layer pointer-events-none fixed inset-0 z-[2147483646]"
      data-ui="content.annotation-markers"
      ref={markerLayerRef}
    >
      {projections.map((projection) => {
        const position = positions.get(projection.record.annotationId);
        if (!position || projection.record.markerNumber === undefined) return null;
        return (
          <AnnotationMarker
            key={projection.record.annotationId}
            {...projection}
            active={props.activeTarget === projection.target}
            describedByTooltipId={
              activeTooltip?.record.annotationId === projection.record.annotationId
                ? activeTooltip.id
                : undefined
            }
            interactive={props.interactive ?? false}
            {...(props.onCloseRecord ? { onCloseRecord: props.onCloseRecord } : {})}
            onDismissTooltip={handleDismissTooltip}
            onFocusChange={handleFocusChange}
            onHoverChange={handleHoverChange}
            showChrome={showChrome}
            offset={offsets.get(projection.record.annotationId) ?? ZERO_OFFSET}
            onOffsetChange={(offset) =>
              setOffsets((current) => new Map(current).set(projection.record.annotationId, offset))
            }
            position={position}
            tooltipRef={tooltipRef}
            tooltipScrollRef={tooltipScrollRef}
            uiScale={uiScale}
            {...(props.onOpenRecord ? { onOpenRecord: props.onOpenRecord } : {})}
          />
        );
      })}
      {activeTooltip ? (
        <AnnotationMarkerTooltip
          containerRef={tooltipRef}
          id={activeTooltip.id}
          onMouseEnter={() => setHoveredAnnotationId(activeTooltip.record.annotationId)}
          onMouseLeave={(event) => {
            const activeMarker =
              markerLayerElementRef.current?.querySelector(
                `[data-annotation-id="${activeTooltip.record.annotationId}"]`
              ) ?? null;
            if (!isNodeWithin(event.relatedTarget, activeMarker)) {
              setHoveredAnnotationId(null);
            }
          }}
          position={activeTooltip.position}
          record={activeTooltip.record}
          scrollRef={tooltipScrollRef}
          transformOrigin={activeTooltip.position.tooltipRight === null ? 'top left' : 'top right'}
        />
      ) : null}
    </div>
  );
}
