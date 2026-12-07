// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';
import {
  createScaledFrameAnnotationCoordinateSpace,
  type FrameAnnotationCoordinateSpace,
} from '../coordinate-space';
import { createDefaultCalloutSettings } from './model';
import { getCalloutSectionAnchorGuides, useCalloutInteractionLayout } from './interaction-layout';

type Rect = { x: number; y: number; width: number; height: number };

type HarnessProps = {
  coordinateSpace?: FrameAnnotationCoordinateSpace;
  dimensions?: { width: number; height: number };
  frameBorderWidth?: number;
  frameRect?: Rect;
  isEditing?: boolean;
  isHandlePinned?: boolean;
  isSettingsOpen?: boolean;
  onMoveEnd?: () => void;
  projectMoveRect?: (rect: Rect) => Rect;
  settings: CalloutSettings;
  showTitleShell?: boolean;
  visualScale?: number;
};

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;

  constructor(type: string, init: MouseEventInit & { pointerId: number }) {
    super(type, init);
    this.pointerId = init.pointerId;
  }
}

const DEFAULT_FRAME_RECT: Rect = { x: 100, y: 200, width: 120, height: 80 };
const DEFAULT_DIMENSIONS = { width: 160, height: 60 };
const DEFAULT_MANUAL_PLACEMENT = { centerOffsetX: 0, centerOffsetY: -120 };

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let latest: ReturnType<typeof useCalloutInteractionLayout> | null = null;

const callbacks = {
  onCurveChange: vi.fn(),
  onPositionChange: vi.fn(),
  onTailBaseRangeChange: vi.fn(),
  onTailFramePositionChange: vi.fn(),
  onWaypointChange: vi.fn(),
  onWidthChange: vi.fn(),
};

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  latest = null;
  vi.restoreAllMocks();
  for (const fn of Object.values(callbacks)) {
    fn.mockReset();
  }
});

function createSettings(mutate?: (settings: CalloutSettings) => void): CalloutSettings {
  const settings = createDefaultCalloutSettings();
  settings.placement.manualPlacement = { ...DEFAULT_MANUAL_PLACEMENT };
  settings.style.typography.maxWidth = 200;
  mutate?.(settings);
  return settings;
}

function createPolylineSettings(): CalloutSettings {
  return createSettings((settings) => {
    settings.style.connector.kind = 'line';
    settings.style.connector.routing = 'polyline';
    settings.placement.connectorBasePosition = 180 / 440;
    settings.placement.connectorFramePosition = 80 / 400;
    settings.placement.connectorAttachments = {
      block: { mode: 'free', perimeterPosition: 180 / 440 },
      frame: { mode: 'free', perimeterPosition: 80 / 400 },
    };
  });
}

function createPointerDownEvent(options: {
  clientX?: number;
  clientY?: number;
  ctrlKey?: boolean;
  pointerId: number;
  shiftKey?: boolean;
}) {
  return {
    button: 0,
    clientX: options.clientX ?? 0,
    clientY: options.clientY ?? 0,
    ctrlKey: options.ctrlKey ?? false,
    currentTarget: { setPointerCapture: vi.fn() },
    nativeEvent: { stopImmediatePropagation: vi.fn() },
    pointerId: options.pointerId,
    preventDefault: vi.fn(),
    shiftKey: options.shiftKey ?? false,
    stopPropagation: vi.fn(),
  };
}

function dispatchPointer(
  type: 'pointermove' | 'pointerup',
  options: {
    clientX: number;
    clientY: number;
    ctrlKey?: boolean;
    pointerId: number;
    shiftKey?: boolean;
  }
) {
  act(() => {
    document.dispatchEvent(
      new TestPointerEvent(type, {
        button: 0,
        clientX: options.clientX,
        clientY: options.clientY,
        ctrlKey: options.ctrlKey ?? false,
        pointerId: options.pointerId,
        shiftKey: options.shiftKey ?? false,
      })
    );
  });
}

function renderHarness(initialProps: HarnessProps) {
  function Harness(props: HarnessProps) {
    const wrapperRef = React.useRef<HTMLDivElement | null>(null);
    latest = useCalloutInteractionLayout({
      ...(props.coordinateSpace ? { coordinateSpace: props.coordinateSpace } : {}),
      dimensions: props.dimensions ?? DEFAULT_DIMENSIONS,
      frameBorderWidth: props.frameBorderWidth ?? 0,
      frameRect: props.frameRect ?? DEFAULT_FRAME_RECT,
      isEditing: props.isEditing ?? false,
      ...(props.isHandlePinned === undefined ? {} : { isHandlePinned: props.isHandlePinned }),
      ...(props.isSettingsOpen === undefined ? {} : { isSettingsOpen: props.isSettingsOpen }),
      onCurveChange: callbacks.onCurveChange,
      ...(props.onMoveEnd ? { onMoveEnd: props.onMoveEnd } : {}),
      onPositionChange: callbacks.onPositionChange,
      onTailBaseRangeChange: callbacks.onTailBaseRangeChange,
      onTailFramePositionChange: callbacks.onTailFramePositionChange,
      onWaypointChange: callbacks.onWaypointChange,
      onWidthChange: callbacks.onWidthChange,
      ...(props.projectMoveRect ? { projectMoveRect: props.projectMoveRect } : {}),
      settings: props.settings,
      visualScale: props.visualScale ?? 1,
      wrapperRef,
      zIndex: 20,
    });
    return (
      <div ref={wrapperRef} data-ui="callout-wrapper">
        {props.showTitleShell ? <div data-sniptale-callout-title-shell="true" /> : null}
      </div>
    );
  }

  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<Harness {...initialProps} />));

  const wrapper = container.querySelector<HTMLElement>('[data-ui="callout-wrapper"]');
  const titleShell = container.querySelector<HTMLElement>(
    '[data-sniptale-callout-title-shell="true"]'
  );
  vi.spyOn(wrapper!, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 90, 160, 60));

  return {
    titleShell,
    rerender: (nextProps: HarnessProps) => {
      act(() => root?.render(<Harness {...nextProps} />));
    },
  };
}

describe('useCalloutInteractionLayout', () => {
  it('pins the move handle for selection, settings open, and active width resize, and hides it while editing', () => {
    const settings = createSettings();
    const harness = renderHarness({ settings });

    expect(latest?.handles.drag.isHandleVisible).toBe(false);

    harness.rerender({ isHandlePinned: true, settings });
    expect(latest?.handles.drag.isHandleVisible).toBe(true);

    harness.rerender({ isHandlePinned: false, settings });
    expect(latest?.handles.drag.isHandleVisible).toBe(false);

    harness.rerender({ isHandlePinned: false, isSettingsOpen: true, settings });
    expect(latest?.handles.drag.isHandleVisible).toBe(true);

    harness.rerender({ isHandlePinned: false, isSettingsOpen: false, settings });
    expect(latest?.handles.drag.isHandleVisible).toBe(false);

    act(() =>
      latest?.handles.widthResize.handlePointerDown(
        'right',
        createPointerDownEvent({ clientX: 240, pointerId: 11 })
      )
    );
    expect(latest?.handles.widthResize.isResizing).toBe(true);
    expect(latest?.handles.drag.isHandleVisible).toBe(true);

    dispatchPointer('pointermove', { clientX: 280, clientY: 120, pointerId: 11 });
    expect(latest?.effectiveSettings.style.typography.maxWidth).toBe(240);
    expect(latest?.effectiveSettings.placement.manualPlacement).toEqual({
      centerOffsetX: 0,
      centerOffsetY: -120,
    });

    dispatchPointer('pointerup', { clientX: 280, clientY: 120, pointerId: 11 });
    expect(callbacks.onWidthChange).toHaveBeenCalledOnce();
    expect(callbacks.onWidthChange).toHaveBeenCalledWith(240, {
      centerOffsetX: 0,
      centerOffsetY: -120,
    });
    expect(latest?.handles.widthResize.isResizing).toBe(false);
    expect(latest?.handles.drag.isHandleVisible).toBe(false);

    harness.rerender({ isEditing: true, isHandlePinned: true, isSettingsOpen: true, settings });
    expect(latest?.handles.drag.isHandleVisible).toBe(false);
  });

  it('projects normal and Ctrl drags, preserves stationary polyline corners, and notifies onMoveEnd', () => {
    const onMoveEnd = vi.fn();
    const projectMoveRect = vi.fn((rect: Rect) => ({ ...rect, x: rect.x + 10 }));
    const settings = createPolylineSettings();

    renderHarness({ onMoveEnd, projectMoveRect, settings });

    act(() =>
      latest?.handles.drag.handlePointerDown(
        createPointerDownEvent({ clientX: 100, clientY: 110, ctrlKey: false, pointerId: 12 })
      )
    );
    dispatchPointer('pointermove', { clientX: 130, clientY: 125, ctrlKey: false, pointerId: 12 });

    expect(projectMoveRect).toHaveBeenCalled();
    expect(latest?.effectiveSettings.placement.manualPlacement).toEqual({
      centerOffsetX: 40,
      centerOffsetY: -105,
    });
    expect(latest?.effectiveSettings.placement.connectorWaypoint).toEqual(
      expect.objectContaining({
        centerOffsetX: expect.any(Number),
        centerOffsetY: expect.any(Number),
      })
    );

    dispatchPointer('pointerup', { clientX: 130, clientY: 125, ctrlKey: false, pointerId: 12 });
    expect(callbacks.onPositionChange).toHaveBeenCalledWith(
      { centerOffsetX: 40, centerOffsetY: -105 },
      expect.objectContaining({
        connectorWaypoint: expect.objectContaining({
          centerOffsetX: expect.any(Number),
          centerOffsetY: expect.any(Number),
        }),
        translateConnectorGeometry: false,
      })
    );
    expect(onMoveEnd).toHaveBeenCalledOnce();

    callbacks.onPositionChange.mockClear();
    act(() =>
      latest?.handles.drag.handlePointerDown(
        createPointerDownEvent({ clientX: 100, clientY: 110, ctrlKey: true, pointerId: 13 })
      )
    );
    dispatchPointer('pointermove', { clientX: 120, clientY: 110, ctrlKey: true, pointerId: 13 });

    expect(latest?.handles.drag.draft?.translateConnectorGeometry).toBe(true);
    expect(latest?.effectiveSettings.placement.connectorFramePosition).not.toBe(80 / 400);

    dispatchPointer('pointerup', { clientX: 120, clientY: 110, ctrlKey: true, pointerId: 13 });
    expect(callbacks.onPositionChange).toHaveBeenCalledWith(
      { centerOffsetX: 30, centerOffsetY: -120 },
      expect.objectContaining({
        connectorFramePosition: expect.any(Number),
        translateConnectorGeometry: true,
      })
    );
  });

  it('handles optional inputs omitted and connectors disabled during normal and Ctrl drags', () => {
    const settings = createSettings((next) => {
      next.style.connector.kind = 'none';
    });

    renderHarness({ settings });
    expect(latest?.layout.dynamicTail).toBeNull();
    expect(latest?.handles.drag.isHandleVisible).toBe(false);

    act(() =>
      latest?.handles.drag.handlePointerDown(
        createPointerDownEvent({ clientX: 100, clientY: 110, ctrlKey: false, pointerId: 14 })
      )
    );
    dispatchPointer('pointermove', { clientX: 120, clientY: 110, ctrlKey: false, pointerId: 14 });
    dispatchPointer('pointerup', { clientX: 120, clientY: 110, ctrlKey: false, pointerId: 14 });

    expect(callbacks.onPositionChange).toHaveBeenCalledWith(
      { centerOffsetX: 20, centerOffsetY: -120 },
      expect.objectContaining({
        connectorWaypoint: undefined,
        translateConnectorGeometry: false,
      })
    );

    callbacks.onPositionChange.mockClear();
    act(() =>
      latest?.handles.drag.handlePointerDown(
        createPointerDownEvent({ clientX: 100, clientY: 110, ctrlKey: true, pointerId: 15 })
      )
    );
    dispatchPointer('pointermove', { clientX: 125, clientY: 110, ctrlKey: true, pointerId: 15 });
    dispatchPointer('pointerup', { clientX: 125, clientY: 110, ctrlKey: true, pointerId: 15 });

    expect(callbacks.onPositionChange).toHaveBeenCalledWith(
      { centerOffsetX: 25, centerOffsetY: -120 },
      expect.objectContaining({
        translateConnectorGeometry: true,
      })
    );
  });

  it('previews and commits wedge tail base and frame drafts with auto attachment fallbacks', () => {
    const settings = createSettings((next) => {
      delete next.placement.connectorAttachments;
    });
    const harness = renderHarness({ settings });
    expect(latest?.layout.dynamicTail?.kind).toBe('wedge');

    harness.rerender({ settings });

    act(() =>
      latest?.handles.tailBaseStartDrag.handlePointerDown(createPointerDownEvent({ pointerId: 16 }))
    );
    dispatchPointer('pointermove', { clientX: 110, clientY: 150, pointerId: 16 });

    expect(latest?.effectiveSettings.placement.connectorBasePosition).toEqual(expect.any(Number));
    expect(latest?.effectiveSettings.placement.connectorBaseWidth).toEqual(expect.any(Number));
    expect(latest?.effectiveSettings.placement.connectorAttachments).toEqual({
      block: {
        mode: 'free',
        perimeterPosition: latest?.effectiveSettings.placement.connectorBasePosition,
      },
      frame: { mode: 'auto' },
    });

    dispatchPointer('pointerup', { clientX: 110, clientY: 150, pointerId: 16 });
    expect(callbacks.onTailBaseRangeChange).toHaveBeenCalledOnce();
    expect(callbacks.onTailBaseRangeChange).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number)
    );

    act(() =>
      latest?.handles.tailFrameDrag.handlePointerDown(createPointerDownEvent({ pointerId: 17 }))
    );
    dispatchPointer('pointermove', { clientX: 190, clientY: 200, pointerId: 17 });

    expect(latest?.effectiveSettings.placement.connectorFramePosition).toBe(0.75);
    expect(latest?.effectiveSettings.placement.connectorAttachments).toEqual({
      block: { mode: 'auto' },
      frame: { mode: 'free', perimeterPosition: 0.75 },
    });

    dispatchPointer('pointerup', { clientX: 190, clientY: 200, pointerId: 17 });
    expect(callbacks.onTailFramePositionChange).toHaveBeenCalledOnce();
    expect(callbacks.onTailFramePositionChange).toHaveBeenCalledWith(0.75);
  });

  it('projects title section anchors through coordinateSpace and commits line base, frame, and waypoint drags', () => {
    const coordinateSpace = createScaledFrameAnnotationCoordinateSpace({
      origin: { x: 40, y: 20 },
      scale: 2,
      viewport: { width: 1000, height: 800 },
    });
    const settings = createPolylineSettings();
    const harness = renderHarness({ coordinateSpace, settings, showTitleShell: true });

    vi.spyOn(harness.titleShell!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(200, 200, 320, 40)
    );
    harness.rerender({ coordinateSpace, settings, showTitleShell: true });

    act(() =>
      latest?.handles.tailBaseStartDrag.handlePointerDown(createPointerDownEvent({ pointerId: 18 }))
    );
    dispatchPointer('pointermove', { clientX: 516, clientY: 240, pointerId: 18 });

    expect(latest?.effectiveSettings.placement.connectorAttachments?.block).toEqual({
      anchorId: 'section-1-right',
      mode: 'anchor',
      perimeterPosition: expect.any(Number),
    });
    expect(latest?.effectiveSettings.placement.connectorAttachments?.frame).toEqual({
      mode: 'free',
      perimeterPosition: 80 / 400,
    });

    dispatchPointer('pointerup', { clientX: 516, clientY: 240, pointerId: 18 });
    expect(callbacks.onTailBaseRangeChange).toHaveBeenCalledOnce();
    expect(callbacks.onTailBaseRangeChange).toHaveBeenCalledWith(
      expect.any(Number),
      0,
      expect.objectContaining({ anchorId: 'section-1-right', mode: 'anchor' })
    );

    act(() =>
      latest?.handles.tailFrameDrag.handlePointerDown(createPointerDownEvent({ pointerId: 19 }))
    );
    dispatchPointer('pointermove', { clientX: 360, clientY: 420, pointerId: 19 });

    expect(latest?.effectiveSettings.placement.connectorAttachments?.frame).toEqual({
      anchorId: 'top-center',
      mode: 'anchor',
      perimeterPosition: expect.any(Number),
    });

    dispatchPointer('pointerup', { clientX: 360, clientY: 420, pointerId: 19 });
    expect(callbacks.onTailFramePositionChange).toHaveBeenCalledOnce();
    expect(callbacks.onTailFramePositionChange).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ anchorId: 'top-center', mode: 'anchor' })
    );

    act(() =>
      latest?.handles.waypointDrag.handlePointerDown(
        createPointerDownEvent({ clientX: 520, clientY: 420, pointerId: 20 })
      )
    );
    dispatchPointer('pointermove', { clientX: 560, clientY: 440, pointerId: 20 });

    expect(latest?.effectiveSettings.placement.connectorWaypoint).toEqual(
      expect.objectContaining({
        centerOffsetX: expect.any(Number),
        centerOffsetY: expect.any(Number),
      })
    );

    dispatchPointer('pointerup', { clientX: 560, clientY: 440, pointerId: 20 });
    expect(callbacks.onWaypointChange).toHaveBeenCalledOnce();
    expect(callbacks.onWaypointChange).toHaveBeenCalledWith(
      expect.objectContaining({
        centerOffsetX: expect.any(Number),
        centerOffsetY: expect.any(Number),
      })
    );
  });

  it('previews and commits start curve handle drags and supports unscaled title anchor guides', () => {
    const settings = createSettings((next) => {
      next.style.connector.kind = 'line';
      next.style.connector.routing = 'curve';
    });
    const harness = renderHarness({ settings, showTitleShell: true });

    vi.spyOn(harness.titleShell!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(80, 90, 160, 20)
    );
    harness.rerender({ settings, showTitleShell: true });

    act(() =>
      latest?.handles.curveStartDrag.handlePointerDown(createPointerDownEvent({ pointerId: 21 }))
    );
    dispatchPointer('pointermove', { clientX: 190, clientY: 165, pointerId: 21 });

    expect(latest?.effectiveSettings.style.connector.curve.mode).toBe('manual');
    expect(latest?.effectiveSettings.style.connector.curve.startHandle).toEqual(
      expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) })
    );
    expect(latest?.effectiveSettings.style.connector.curve.endHandle).toBeUndefined();

    dispatchPointer('pointerup', { clientX: 190, clientY: 165, pointerId: 21 });
    expect(callbacks.onCurveChange).toHaveBeenCalledOnce();
    expect(callbacks.onCurveChange).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'manual',
        startHandle: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
      })
    );
  });

  it('previews and commits end curve handle drags independently', () => {
    const settings = createSettings((next) => {
      next.style.connector.kind = 'line';
      next.style.connector.routing = 'curve';
    });
    renderHarness({ settings });

    act(() =>
      latest?.handles.curveEndDrag.handlePointerDown(createPointerDownEvent({ pointerId: 22 }))
    );
    dispatchPointer('pointermove', { clientX: 140, clientY: 185, pointerId: 22 });

    expect(latest?.effectiveSettings.style.connector.curve.mode).toBe('manual');
    expect(latest?.effectiveSettings.style.connector.curve.endHandle).toEqual(
      expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) })
    );
    expect(latest?.effectiveSettings.style.connector.curve.startHandle).toBeUndefined();

    dispatchPointer('pointerup', { clientX: 140, clientY: 185, pointerId: 22 });
    expect(callbacks.onCurveChange).toHaveBeenCalledOnce();
    expect(callbacks.onCurveChange).toHaveBeenCalledWith(
      expect.objectContaining({
        endHandle: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
        mode: 'manual',
      })
    );
  });

  it('returns empty section anchor guides for missing, collapsed, or below-bubble title rects', () => {
    const bubbleRect = { x: 100, y: 50, width: 200, height: 120 };
    expect(getCalloutSectionAnchorGuides(bubbleRect, null)).toEqual([]);
    expect(
      getCalloutSectionAnchorGuides(bubbleRect, { x: 100, y: 50, width: 200, height: 0 })
    ).toEqual([]);
    expect(
      getCalloutSectionAnchorGuides(bubbleRect, { x: 100, y: 180, width: 200, height: 20 })
    ).toEqual([]);
  });
});
