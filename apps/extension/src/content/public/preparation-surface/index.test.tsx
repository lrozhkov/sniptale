// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { Image as CanvasImage } from 'canvas';
import type { ContentDrawingController } from '../../drawing/controller';
import {
  createContentRuntimeServices,
  setContentRuntimeServicesForTests,
  resetContentRuntimeServicesForTests,
} from '../../application/runtime-services/services';
import { createRuntimeMessagingTransport } from '../../../platform/runtime-messaging';
import * as trustedEvents from '../../platform/trusted-events';
import { PREPARATION_SURFACE_RESIZE } from '../../../workflows/page-preparation';
import type { ContentAppModeState } from '../../../content/overlay/app/mode';
import { createModeState } from './mode-state.test-support';
import { PreparationSurface, type PreparationHostPorts } from '.';
import { pagePreparationHistory } from '../../parser/page-preparation/history';
import * as modeSession from '../../application/mode-session';

type PortListener = (command: {
  type: string;
  viewport?: {
    presetId: string;
    target: 'window' | 'window';
    width: number;
    height: number;
  };
}) => void;
type RuntimeLayoutProps = {
  dialogs: {
    aiController: unknown;
    handleCancelCountdown: unknown;
  };
  toolbar: {
    drawingController: ContentDrawingController;
    aiController: unknown;
    futureFrameCalloutActions?: unknown;
    futureFrameStepBadgeActions?: unknown;
    futureFrameStyle: unknown;
    handleTakeScreenshot: unknown;
    setFutureFrameEffectMode: unknown;
  };
};
type ScreenshotControllerMockArgs = {
  editingModes: {
    disableHighlighterMode: () => void;
  };
};

const runtimeMocks = vi.hoisted(() => {
  const futureFrameStyle = {
    blurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    borderSettings: { id: 'session-border' },
    effectMode: 'border',
    focusSettings: { opacity: 0.5, showBorder: false },
  };
  const frameManager = {
    addFrame: vi.fn(),
    addFreeFrame: vi.fn(),
    clearFrames: vi.fn(),
    frames: [],
    futureFrameCallout: { enable: vi.fn(), set: vi.fn() },
    futureFrameStepBadge: { enable: vi.fn(), set: vi.fn() },
    getFutureFrameStyle: vi.fn(() => futureFrameStyle),
    hasFrameForElement: vi.fn(() => false),
    removeFrame: vi.fn(),
    setFutureFrameEffectMode: vi.fn(),
  };
  const createScenarioController = () => ({
    buildManualCapturePayload: vi.fn(),
    ensureCaptureReady: vi.fn(),
    refreshSession: vi.fn(),
    saveSelectionCapture: vi.fn(),
  });
  const captureAdapter = {
    captureSelection: vi.fn(),
    captureViewport: vi.fn(),
    getViewportBounds: vi.fn(() => ({ x: 40, y: 60, width: 100, height: 50 })),
  };
  return {
    ContentAppLayout: vi.fn((_props: RuntimeLayoutProps) => null),
    captureAdapter,
    connectPort: vi.fn(),
    createScenarioAutoClickCaptureTransport: vi.fn(() => vi.fn()),
    createScenarioAutoClickListenerRegistry: vi.fn(() => vi.fn()),
    createScenarioCaptureSourceAdapter: vi.fn(() => ({
      buildPageDescriptor: vi.fn(),
      buildTargetDescriptor: vi.fn(),
    })),
    frameManager,
    futureFrameStyle,
    disableHighlighterMode: vi.fn(),
    handleTakeScreenshot: vi.fn().mockResolvedValue(undefined),
    modeState: null as ContentAppModeState | null,
    registerFrameCallbacks: vi.fn(),
    resolveAiPickSource: vi.fn(),
    useAiPickController: vi.fn(() => ({
      handleDisableAiPickMode: vi.fn(),
      handleEnableAiPickMode: vi.fn(),
    })),
    useAutoBlurController: vi.fn(() => ({})),
    useContentScreenshotAutoStart: vi.fn(),
    useScenarioController: vi.fn(createScenarioController),
    useScreenshotController: vi.fn((_args: ScreenshotControllerMockArgs) => ({
      countdown: null,
      handleCancelCountdown: vi.fn(),
      handleTakeScreenshot: runtimeMocks.handleTakeScreenshot,
      invalidateScreenshotRuns: vi.fn(),
    })),
    useContentAppBindings: vi.fn(() => frameManager),
    useContentModeFlags: vi.fn(() => runtimeMocks.modeState),
    useContentSurfaceState: vi.fn(() => runtimeMocks.modeState),
    useToolbarModeController: vi.fn(() => ({})),
  };
});

vi.mock('../../../content/overlay/app-layout', () => ({
  ContentAppLayout: runtimeMocks.ContentAppLayout,
}));
vi.mock('../../../content/overlay/ai/pick/controller', () => ({
  useAiPickController: runtimeMocks.useAiPickController,
}));
vi.mock('../../../content/overlay/app/content-mode/state/flags', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../content/overlay/app/content-mode/state/flags')
  >()),
  useContentModeFlags: runtimeMocks.useContentModeFlags,
}));
vi.mock('../../../content/overlay/app/content-mode/state/surface', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../content/overlay/app/content-mode/state/surface')
  >()),
  useContentSurfaceState: runtimeMocks.useContentSurfaceState,
}));
vi.mock('../../../content/overlay/auto-blur/controller', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../content/overlay/auto-blur/controller')>()),
  useAutoBlurController: runtimeMocks.useAutoBlurController,
}));
vi.mock('../../../content/overlay/app/bindings', () => ({
  useContentAppBindings: runtimeMocks.useContentAppBindings,
}));
vi.mock('../../../content/overlay/screenshot/auto-start', () => ({
  useContentScreenshotAutoStart: runtimeMocks.useContentScreenshotAutoStart,
}));
vi.mock('../../../content/overlay/scenario/controller', () => ({
  useScenarioController: runtimeMocks.useScenarioController,
}));
vi.mock('../../../content/overlay/screenshot/controller', () => ({
  useScreenshotController: runtimeMocks.useScreenshotController,
}));
vi.mock('../../../content/overlay/toolbar/mode-controller', () => ({
  useToolbarModeController: runtimeMocks.useToolbarModeController,
}));
vi.mock('../../../content/selection/highlighter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../content/selection/highlighter')>()),
  disableHighlighterMode: runtimeMocks.disableHighlighterMode,
  registerFrameCallbacks: runtimeMocks.registerFrameCallbacks,
}));
vi.mock('../../../content/selection/quick-edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../content/selection/quick-edit')>()),
  disableQuickEditMode: vi.fn(),
}));
vi.mock('../../../content/overlay/ai/pick/runtime/lazy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../content/overlay/ai/pick/runtime/lazy')>()),
  disableAiPickModeIfLoaded: vi.fn(),
}));

let container: HTMLDivElement | null = null;
let iframe: HTMLIFrameElement | null = null;
let root: Root | null = null;
let portListener: PortListener | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  container = document.createElement('div');
  iframe = document.createElement('iframe');
  document.body.append(container, iframe);
  root = createRoot(container);
  runtimeMocks.modeState = createModeState();
  runtimeMocks.connectPort.mockImplementation((listener: PortListener) => {
    portListener = listener;
    return vi.fn();
  });
});

afterEach(() => {
  act(() => root?.unmount());
  iframe?.remove();
  container?.remove();
  root = null;
  iframe = null;
  container = null;
  portListener = null;
  vi.unstubAllGlobals();
});

it('routes preparation enable commands through screenshot-mode state without enabling highlighter', () => {
  renderSurface();

  act(() => {
    portListener?.({
      type: MessageType.ENABLE_SCREENSHOT_MODE,
      viewport: {
        presetId: 'test:viewport',
        target: 'window',
        width: 1280,
        height: 720,
      },
    });
  });

  expect(runtimeMocks.modeState?.setScreenshotMode).toHaveBeenCalledWith(true);
  expect(runtimeMocks.modeState?.setNavigationLockEnabled).toHaveBeenCalledWith(true);
  expect(runtimeMocks.modeState?.setIsToolbarVisible).toHaveBeenCalledWith(true);
  expect(runtimeMocks.modeState?.setCurrentViewport).toHaveBeenCalledWith({
    presetId: 'test:viewport',
    target: 'window',
    width: 1280,
    height: 720,
  });
  expect(runtimeMocks.ContentAppLayout).toHaveBeenCalled();
});

it('wires screenshot, AI, dialogs, and quick-action auto-start controllers through host ports', () => {
  renderSurface();
  const latestLayoutProps = runtimeMocks.ContentAppLayout.mock.calls.at(-1)?.[0];
  if (!latestLayoutProps) {
    throw new Error('Expected content app layout props.');
  }
  const { toolbar: toolbarProps, dialogs: dialogProps } = latestLayoutProps;

  expect(runtimeMocks.useAiPickController).toHaveBeenCalledWith(
    expect.objectContaining({
      aiPickSource: runtimeMocks.resolveAiPickSource,
      setAiPickMode: runtimeMocks.modeState?.setAiPickMode,
      quickEditMode: runtimeMocks.modeState?.quickEditMode,
      quickEditDocumentMode: runtimeMocks.modeState?.quickEditDocumentMode,
      restoreQuickEditSubmode: expect.any(Function),
    })
  );
  expect(runtimeMocks.useScreenshotController).toHaveBeenCalledWith(
    expect.objectContaining({
      captureAdapter: runtimeMocks.captureAdapter,
      editingModes: expect.objectContaining({
        highlighterMode: runtimeMocks.modeState?.highlighterMode,
        quickEditMode: runtimeMocks.modeState?.quickEditMode,
        setHighlighterMode: runtimeMocks.modeState?.setHighlighterMode,
      }),
      scenario: expect.objectContaining({
        buildCapturePayload: expect.any(Function),
        refreshSession: expect.any(Function),
        saveSelectionCapture: expect.any(Function),
      }),
      setQuickActionOverlay: runtimeMocks.modeState?.setQuickActionOverlay,
    })
  );
  expect(runtimeMocks.useScenarioController).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceAdapter: expect.objectContaining({
        buildPageDescriptor: expect.any(Function),
        buildTargetDescriptor: expect.any(Function),
      }),
    })
  );
  expect(toolbarProps.futureFrameStyle).toBe(runtimeMocks.futureFrameStyle);
  expect(toolbarProps.futureFrameCalloutActions).toBe(runtimeMocks.frameManager.futureFrameCallout);
  expect(toolbarProps.futureFrameStepBadgeActions).toBe(
    runtimeMocks.frameManager.futureFrameStepBadge
  );
  expect(toolbarProps.setFutureFrameEffectMode).toBe(
    runtimeMocks.frameManager.setFutureFrameEffectMode
  );
  expect(runtimeMocks.useContentScreenshotAutoStart).toHaveBeenCalledWith(
    expect.objectContaining({
      handleTakeScreenshot: runtimeMocks.handleTakeScreenshot,
    })
  );
  expect(toolbarProps.handleTakeScreenshot).toBe(runtimeMocks.handleTakeScreenshot);
  expect(toolbarProps.aiController).toBe(dialogProps.aiController);
  expect(dialogProps.handleCancelCountdown).toBeDefined();
});

it('tears down highlighter runtime when preparation screenshot capture disables editing modes', () => {
  renderSurface();
  const screenshotArgs = runtimeMocks.useScreenshotController.mock.calls.at(-1)?.[0];

  screenshotArgs?.editingModes.disableHighlighterMode();

  expect(runtimeMocks.disableHighlighterMode).toHaveBeenCalledOnce();
  expect(runtimeMocks.modeState?.setHighlighterMode).toHaveBeenCalledWith(false);
});

it('applies preparation viewport commands to mode state without taking screenshots', () => {
  renderSurface();

  act(() => {
    portListener?.({
      type: PREPARATION_SURFACE_RESIZE,
      viewport: {
        presetId: 'test:viewport',
        target: 'window',
        width: 390,
        height: 844,
      },
    });
  });

  expect(runtimeMocks.modeState?.setCurrentViewport).toHaveBeenCalledWith({
    presetId: 'test:viewport',
    target: 'window',
    width: 390,
    height: 844,
  });
  expect(runtimeMocks.modeState?.setScreenshotMode).not.toHaveBeenCalledWith(true);
  expect(runtimeMocks.handleTakeScreenshot).not.toHaveBeenCalled();
});

it('keeps linked and free-frame creation plus hover eligibility inside accepted host elements', () => {
  renderSurface();
  const [addFrame, addFreeFrame, _removeFrame, _clearFrames, hasFrameForElement] =
    runtimeMocks.registerFrameCallbacks.mock.calls.at(-1)!;
  const acceptedTarget = iframe!.contentDocument!.createElement('button');
  const outsideTarget = document.createElement('button');
  const freeFrame = {
    x: 20,
    y: 30,
    width: 80,
    height: 40,
    pagePlacement: { iframePath: [], pageX: 20, pageY: 30 },
  };

  addFrame(acceptedTarget);
  addFrame(outsideTarget);
  addFreeFrame(freeFrame, acceptedTarget);
  addFreeFrame(freeFrame, outsideTarget);

  expect(runtimeMocks.frameManager.addFrame).toHaveBeenCalledTimes(1);
  expect(runtimeMocks.frameManager.addFrame).toHaveBeenCalledWith(acceptedTarget);
  expect(runtimeMocks.frameManager.addFreeFrame).toHaveBeenCalledTimes(1);
  expect(runtimeMocks.frameManager.addFreeFrame).toHaveBeenCalledWith(freeFrame);
  expect(hasFrameForElement(acceptedTarget)).toBe(false);
  expect(hasFrameForElement(outsideTarget)).toBe(true);
});

it('registers stable highlighter callbacks once across surface rerenders', () => {
  renderSurface();
  expect(runtimeMocks.useContentSurfaceState).toHaveBeenCalledWith('viewer');
  expect(runtimeMocks.registerFrameCallbacks).toHaveBeenCalledTimes(1);

  renderSurface();

  expect(runtimeMocks.registerFrameCallbacks).toHaveBeenCalledTimes(1);
});

function createPorts(): PreparationHostPorts {
  return {
    acceptsElement: (element) => element.ownerDocument === iframe?.contentDocument,
    connectPort: runtimeMocks.connectPort,
    createCaptureAdapter: () => runtimeMocks.captureAdapter,
    createScenarioAutoClickCaptureTransport: runtimeMocks.createScenarioAutoClickCaptureTransport,
    createScenarioAutoClickListenerRegistry: runtimeMocks.createScenarioAutoClickListenerRegistry,
    createScenarioCaptureSourceAdapter: runtimeMocks.createScenarioCaptureSourceAdapter,
    onPopupExportRequest: vi.fn(),
    resolveAiPickSource: runtimeMocks.resolveAiPickSource,
  };
}

function renderSurface() {
  act(() => {
    root?.render(<PreparationSurface ports={createPorts()} />);
  });
}

it('binds drawing to preparation history and releases the subscription on teardown', () => {
  const subscribe = pagePreparationHistory.subscribeToClear.bind(pagePreparationHistory);
  const unsubscribe = vi.fn();
  const subscription = vi.spyOn(pagePreparationHistory, 'subscribeToClear');
  subscription.mockImplementation((listener) => {
    const stop = subscribe(listener);
    return () => {
      unsubscribe();
      stop();
    };
  });
  try {
    renderSurface();
    expect(subscription).toHaveBeenCalledOnce();
    act(() => root?.unmount());
    root = null;
    expect(unsubscribe).toHaveBeenCalledOnce();
  } finally {
    subscription.mockRestore();
  }
});

it('registers drawing with the existing mode authority through stable composition callbacks', () => {
  const register = vi.spyOn(modeSession, 'registerContentMode');
  const enable = vi.spyOn(modeSession, 'setContentModeEnabled');
  const setDrawingMode = vi.fn();
  runtimeMocks.modeState!.setDrawingMode = setDrawingMode;
  try {
    renderSurface();
    expect(register).toHaveBeenCalledWith('drawing', expect.any(Function));
    expect(enable).toHaveBeenCalledWith('drawing', false);
    const disable = register.mock.calls.find(([mode]) => mode === 'drawing')![1];
    act(() => disable());
    expect(setDrawingMode).toHaveBeenCalledWith(false);
    expect(runtimeMocks.modeState?.setNavigationLockEnabled).toHaveBeenCalledWith(false);
  } finally {
    register.mockRestore();
    enable.mockRestore();
  }
});

it('passes only an accepted standalone source element to its DOM binding owner', () => {
  renderSurface();
  const [, addFreeFrame] = runtimeMocks.registerFrameCallbacks.mock.calls.at(-1)!;
  const accepted = iframe!.contentDocument!.createElement('button');
  const outside = document.createElement('button');
  const point = {
    annotationKind: 'step-badge' as const,
    x: 20,
    y: 30,
    width: 1,
    height: 1,
    pagePlacement: { iframePath: [], pageX: 20, pageY: 30 },
  };
  addFreeFrame(point, outside);
  expect(runtimeMocks.frameManager.addFreeFrame).not.toHaveBeenCalled();
  addFreeFrame(point, accepted);
  expect(runtimeMocks.frameManager.addFreeFrame).toHaveBeenCalledOnce();
  expect(runtimeMocks.frameManager.addFreeFrame).toHaveBeenCalledWith(point, accepted);
});

it('uses the real injected local adapter bounds and raster for shared Simplify drawings', async () => {
  const png = (width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.toDataURL('image/png');
  };
  const source = png(200, 100);
  runtimeMocks.captureAdapter.captureViewport.mockResolvedValue(source);
  const send = vi.fn(async (message: unknown) => {
    if (!isPlainRecord(message) || message['type'] !== MessageType.SIMPLIFY_COMMAND)
      throw new Error('Unexpected native capture fallback');
    if (message['operation'] === 'prepare')
      return {
        success: true,
        sessionId: 'local-proof',
        width: 200,
        height: 100,
        version: 'simplify-v1',
      };
    if (message['operation'] === 'render') {
      const region = message['region'];
      if (
        !isPlainRecord(region) ||
        typeof region['width'] !== 'number' ||
        typeof region['height'] !== 'number'
      )
        throw new Error('Invalid compute region');
      return {
        success: true,
        sessionId: 'local-proof',
        width: region['width'],
        height: region['height'],
        dataUrl: png(region['width'], region['height']),
        version: 'simplify-v1',
      };
    }
    return { success: true, result: 'disposed' };
  });
  setContentRuntimeServicesForTests(
    createContentRuntimeServices({
      messaging: createRuntimeMessagingTransport({
        runtimeSendMessage: send,
        tabSendMessage: async () => undefined,
      }),
    })
  );
  const trusted = vi.spyOn(trustedEvents, 'isTrustedPointerEvent').mockReturnValue(true);
  const admission = vi.spyOn(pagePreparationHistory, 'commitEntry').mockReturnValue(true);
  vi.stubGlobal('Image', CanvasImage);
  try {
    renderSurface();
    const controller = runtimeMocks.ContentAppLayout.mock.lastCall?.[0].toolbar.drawingController;
    if (!controller?.simplify) throw new Error('Missing Simplify runtime');
    await act(async () => {
      await controller.simplify!.submit(
        {
          id: 'local-simplify-proof',
          kind: 'simplify',
          bounds: { x: 50, y: 70, width: 30, height: 20 },
          settings: controller.session.getSnapshot().defaults.simplify,
        },
        new Event('pointerup')
      );
    });
    expect(runtimeMocks.captureAdapter.captureViewport).toHaveBeenCalledExactlyOnceWith('visible');
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'render',
        region: { x: 20, y: 20, width: 60, height: 40 },
      })
    );
    expect(controller.session.getSnapshot().document.objects).toContainEqual(
      expect.objectContaining({
        id: 'local-simplify-proof',
        engineVersion: 'simplify-v1',
        source: expect.objectContaining({ bounds: { x: 40, y: 60, width: 100, height: 50 } }),
      })
    );
    renderSurface();
    expect(runtimeMocks.ContentAppLayout.mock.lastCall?.[0].toolbar.drawingController).toBe(
      controller
    );
  } finally {
    act(() => pagePreparationHistory.clear());
    trusted.mockRestore();
    admission.mockRestore();
    resetContentRuntimeServicesForTests();
  }
});
