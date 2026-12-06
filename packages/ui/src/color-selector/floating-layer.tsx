import { CommandPressScope } from '../control-language/press';
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  bindFloatingInteractionPositionListeners,
  mergeFloatingInteractionLayerStyle,
} from '../floating-interactions/placement';
import {
  FLOATING_INTERACTION_CAPTURE_TRANSIENT_ATTRIBUTE,
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
} from '../floating-interactions/ownership';
import { useFloatingSurfaceWheelContainment } from '../floating-interactions/wheel';
import {
  projectClientRectToContentUi,
  projectContentUiPointToClient,
  readContentUiScaleCompensation,
  resolveContentUiViewport,
} from '../floating-interactions/scale';

const COLOR_SELECTOR_LAYER_WIDTH = 224;
const COLOR_SELECTOR_PICKER_LAYER_WIDTH = 304;
const COLOR_SELECTOR_LAYER_GAP = 8;
const COLOR_SELECTOR_VIEWPORT_PADDING = 8;

type ColorSelectorFloatingPlacement = 'auto' | 'side' | 'anchor';

function projectElementRect(anchor: HTMLElement, uiScale: number) {
  const clientRect = anchor.getBoundingClientRect();
  return {
    clientRect,
    rect: projectClientRectToContentUi(
      {
        x: clientRect.left,
        y: clientRect.top,
        width: clientRect.width,
        height: clientRect.height,
      },
      uiScale
    ),
  };
}

function resolveSideLayerStyle(args: {
  anchorRect: { x: number; y: number; width: number; height: number };
  boundaryRect: { x: number; y: number; width: number; height: number };
  uiScale: number;
  viewportHeight: number;
  viewportWidth: number;
  layerHeight: number;
  layerWidth: number;
}): CSSProperties | null {
  const boundaryRight = args.boundaryRect.x + args.boundaryRect.width;
  const rightRoom = args.viewportWidth - boundaryRight - COLOR_SELECTOR_VIEWPORT_PADDING;
  const leftRoom = args.boundaryRect.x - COLOR_SELECTOR_VIEWPORT_PADDING;
  const requiredRoom = args.layerWidth + COLOR_SELECTOR_LAYER_GAP;
  if (Math.max(leftRoom, rightRoom) < requiredRoom) return null;

  const placeRight =
    rightRoom >= requiredRoom && (leftRoom < requiredRoom || rightRoom >= leftRoom);
  const maxHeight = Math.max(180, args.viewportHeight - COLOR_SELECTOR_VIEWPORT_PADDING * 2);
  const top = Math.min(
    Math.max(args.anchorRect.y, COLOR_SELECTOR_VIEWPORT_PADDING),
    Math.max(
      COLOR_SELECTOR_VIEWPORT_PADDING,
      args.viewportHeight - COLOR_SELECTOR_VIEWPORT_PADDING - args.layerHeight
    )
  );
  const clientPosition = projectContentUiPointToClient(
    {
      x: placeRight
        ? boundaryRight + COLOR_SELECTOR_LAYER_GAP
        : args.boundaryRect.x - COLOR_SELECTOR_LAYER_GAP,
      y: top,
    },
    args.uiScale
  );
  return {
    left: clientPosition.x,
    maxHeight,
    top: clientPosition.y,
    transform: placeRight ? undefined : 'translateX(-100%)',
    width: args.layerWidth,
  };
}

function resolveVerticalLayerSpace(args: {
  boundaryBottom: number;
  boundaryTop: number;
  layerHeight: number;
  viewportHeight: number;
  stayNear?: boolean;
}) {
  const belowRoom = args.viewportHeight - args.boundaryBottom - COLOR_SELECTOR_VIEWPORT_PADDING;
  const aboveRoom = args.boundaryTop - COLOR_SELECTOR_VIEWPORT_PADDING;
  if (!args.stayNear && Math.max(belowRoom, aboveRoom) < Math.min(args.layerHeight, 420)) {
    return {
      maxHeight: Math.max(
        0,
        Math.min(620, args.viewportHeight - COLOR_SELECTOR_VIEWPORT_PADDING * 2)
      ),
      placeAbove: false,
      y: COLOR_SELECTOR_VIEWPORT_PADDING,
    };
  }
  const placeAbove = belowRoom < args.layerHeight && aboveRoom > belowRoom;
  return {
    maxHeight: Math.max(
      args.stayNear ? 0 : 180,
      Math.min(620, (placeAbove ? aboveRoom : belowRoom) - COLOR_SELECTOR_LAYER_GAP)
    ),
    placeAbove,
    y: placeAbove
      ? args.boundaryTop - COLOR_SELECTOR_LAYER_GAP
      : args.boundaryBottom + COLOR_SELECTOR_LAYER_GAP,
  };
}

function resolveColorSelectorLayerStyle(
  anchor: HTMLElement | null,
  placement: ColorSelectorFloatingPlacement,
  boundary: HTMLElement | null,
  layer: HTMLElement | null = null,
  layerKind: 'palette' | 'picker' = 'palette',
  preferredHeight = 260,
  preferredLayerWidth?: number
): CSSProperties {
  const preferredWidth =
    preferredLayerWidth ??
    (layerKind === 'picker' ? COLOR_SELECTOR_PICKER_LAYER_WIDTH : COLOR_SELECTOR_LAYER_WIDTH);
  if (!anchor || typeof window === 'undefined') {
    return { width: preferredWidth };
  }

  const uiScale = readContentUiScaleCompensation(anchor);
  const { clientRect, rect } = projectElementRect(anchor, uiScale);
  const ownerBoundary = anchor.closest<HTMLElement>('[data-picker-boundary]');
  const resolvedBoundary =
    placement === 'side' ? (boundary ?? ownerBoundary) : (ownerBoundary ?? boundary);
  const boundaryRect = resolvedBoundary ? projectElementRect(resolvedBoundary, uiScale).rect : rect;
  const right = rect.x + rect.width;
  const viewport = resolveContentUiViewport({
    clientHeight: window.innerHeight || clientRect.bottom + COLOR_SELECTOR_VIEWPORT_PADDING,
    clientWidth: window.innerWidth || clientRect.right + COLOR_SELECTOR_VIEWPORT_PADDING,
    scale: uiScale,
  });
  const viewportWidth = viewport.width;
  const viewportHeight = viewport.height;
  const layerWidth = Math.min(preferredWidth, Math.max(0, viewportWidth - 16));
  if (placement === 'side' || (placement === 'auto' && ownerBoundary)) {
    const sideStyle = resolveSideLayerStyle({
      anchorRect: rect,
      boundaryRect,
      uiScale,
      viewportHeight,
      viewportWidth,
      layerHeight: layer ? projectElementRect(layer, uiScale).rect.height : 420,
      layerWidth,
    });
    if (sideStyle) return sideStyle;
  }
  const measuredHeight = layer
    ? Math.max(preferredHeight, projectElementRect(layer, uiScale).rect.height)
    : preferredHeight;
  const vertical = resolveVerticalLayerSpace({
    boundaryBottom: rect.y + rect.height,
    boundaryTop: rect.y,
    layerHeight: measuredHeight,
    viewportHeight,
    stayNear: placement === 'anchor',
  });
  const prefersStart =
    placement === 'anchor' &&
    rect.x + layerWidth <= viewportWidth - COLOR_SELECTOR_VIEWPORT_PADDING;
  const left = Math.min(
    Math.max(prefersStart ? rect.x : right - layerWidth, COLOR_SELECTOR_VIEWPORT_PADDING),
    Math.max(
      COLOR_SELECTOR_VIEWPORT_PADDING,
      viewportWidth - COLOR_SELECTOR_VIEWPORT_PADDING - layerWidth
    )
  );

  const clientPosition = projectContentUiPointToClient(
    {
      x: left,
      y: vertical.y,
    },
    uiScale
  );
  return {
    left: clientPosition.x,
    maxHeight: vertical.maxHeight,
    top: clientPosition.y,
    transform: vertical.placeAbove ? 'translateY(-100%)' : undefined,
    width: layerWidth,
  };
}

/** Panel owners opt in to adjacent placement with data-picker-boundary; wide editors supply their actual width. */
export function useColorSelectorLayerStyle(
  anchor: HTMLElement | null,
  open: boolean,
  placement: ColorSelectorFloatingPlacement = 'auto',
  boundary: HTMLElement | null = null,
  layerRef?: RefObject<HTMLElement | null>,
  layerKind: 'palette' | 'picker' = 'palette',
  preferredHeight = 260,
  preferredLayerWidth?: number
) {
  const [style, setStyle] = useState<CSSProperties>(() =>
    resolveColorSelectorLayerStyle(
      anchor,
      placement,
      boundary,
      layerRef?.current,
      layerKind,
      preferredHeight,
      preferredLayerWidth
    )
  );
  const updateStyle = useCallback(() => {
    setStyle(
      resolveColorSelectorLayerStyle(
        anchor,
        placement,
        boundary,
        layerRef?.current,
        layerKind,
        preferredHeight,
        preferredLayerWidth
      )
    );
  }, [anchor, boundary, layerKind, layerRef, placement, preferredHeight, preferredLayerWidth]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const unbind = bindFloatingInteractionPositionListeners(anchor, updateStyle);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateStyle);
    if (anchor) observer?.observe(anchor);
    if (boundary) observer?.observe(boundary);
    if (layerRef?.current) observer?.observe(layerRef.current);
    return () => {
      unbind?.();
      observer?.disconnect();
    };
  }, [anchor, boundary, layerKind, layerRef, open, updateStyle]);

  return style;
}

export function ColorSelectorFloatingLayer(props: {
  children: ReactNode;
  className?: string | undefined;
  layerRef: RefObject<HTMLDivElement | null>;
  ownerId: string;
  portalTheme: string | null;
  style: CSSProperties;
  ui: string;
}) {
  const scoped = useContext(CommandPressScope);
  const layerRef = useFloatingSurfaceWheelContainment(props.layerRef);
  const floatingPanelClassName =
    'fixed z-[2147483647] overflow-x-visible overflow-y-auto overscroll-contain';
  const stopLayerEventPropagation = (
    event: PointerEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>
  ) => {
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
  };

  return (
    <div
      ref={layerRef}
      className={[scoped && 'sniptale-compact-workspace', floatingPanelClassName, props.className]
        .filter(Boolean)
        .join(' ')}
      data-theme={props.portalTheme ?? undefined}
      data-floating-ui-root="true"
      {...{ [FLOATING_INTERACTION_CAPTURE_TRANSIENT_ATTRIBUTE]: 'true' }}
      {...{ [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: props.ownerId }}
      data-ui={props.ui}
      onPointerDown={stopLayerEventPropagation}
      onMouseDown={stopLayerEventPropagation}
      onClick={stopLayerEventPropagation}
      style={mergeFloatingInteractionLayerStyle(props.style)}
    >
      {props.children}
    </div>
  );
}
