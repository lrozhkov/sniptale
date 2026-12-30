import { setUIHidden } from '../../selection/locker';
import { createContentSimplifyDependencies } from '../../drawing/simplify';
import { getContentRuntimeServices } from '../../application/runtime-services/services';
import { getDrawingViewportProjection } from '../../drawing/interaction';
import { resolvePageScrollRoot } from '../../platform/page-scroll';
import { pagePreparationHistory } from '../../../content/parser/page-preparation/history';
import { useEffect, useMemo, useRef } from 'react';
import { useAiPickController } from '../../../content/overlay/ai/pick/controller';
import { preloadAIModal } from '../../../content/overlay/ai/modal/shell/lazy';
import { disableAiPickModeIfLoaded } from '../../../content/overlay/ai/pick/runtime/lazy';
import { useAutoBlurController } from '../../../content/overlay/auto-blur/controller';
import { ContentAppLayout } from '../../../content/overlay/app-layout';
import { useContentAppBindings } from '../../../content/overlay/app/bindings';
import { useContentModeFlags } from '../../../content/overlay/app/content-mode/state/flags';
import { useContentSurfaceState } from '../../../content/overlay/app/content-mode/state/surface';
import type { ContentAppModeState } from '../../../content/overlay/app/mode';
import {
  buildContentModeControls,
  buildContentModeFlags,
} from '../../../content/overlay/app/view-state/helpers';
import { useScenarioController } from '../../../content/overlay/scenario/controller';
import { useContentScreenshotAutoStart } from '../../../content/overlay/screenshot/auto-start';
import { useScreenshotController } from '../../../content/overlay/screenshot/controller';
import { restoreScreenshotEditingMode } from '../../../content/overlay/screenshot/mode';
import type { ScreenshotEditingMode } from '../../../content/overlay/screenshot/types';
import { useToolbarModeController } from '../../../content/overlay/toolbar/mode-controller';
import {
  useContentDrawingController,
  type ContentDrawingController,
} from '../../../content/drawing/controller';
import { useDrawingModeIntegration } from '../../../content/drawing/mode';
import { registerContentMode, setContentModeEnabled } from '../../application/mode-session';
import { useVideoRecordingSurfaceController } from '../../../content/overlay/video-recording/session/controller';
import {
  disableHighlighterMode,
  registerFrameCallbacks,
} from '../../../content/selection/highlighter';
import type { useFrameManager } from '../../../content/selection/frame-runtime/react/useFrameManager';
import { InteractiveFrame } from '../../../content/selection/interactive-frame';
import { disableQuickEditMode } from '../../../content/selection/quick-edit';
import { disableDesignReviewMode } from '../../../content/selection/design-review';
import {
  createPreparationLayoutProjection,
  type PreparationSurfaceControllers,
} from './layout-props';
import { usePreparationSurfacePortSync } from './port-sync';
import type {
  PreparationFrameSource,
  PreparationHostPorts,
  PreparationSurfaceProps,
} from './types';

export type {
  PreparationAiPickSourceAdapter,
  PreparationFrameSource,
  PreparationHostPorts,
  PreparationPageSnapshotSource,
  PreparationPopupSendResponse,
  PreparationSurfaceProps,
  ScreenshotCaptureAdapter,
} from './types';
export {
  createPreparationPopupExportController,
  handlePreparationPopupExportRequest,
} from './popup-export';
export { createPreparationScenarioAutoClickCaptureTransport } from './scenario-capture';
export { createPreparationSurfaceStyles } from './styles';

type FrameManager = ReturnType<typeof useFrameManager>;

function usePreparationFrameCallbacks(
  acceptsElement: (element: HTMLElement) => boolean,
  frameManager: FrameManager
): void {
  const acceptsElementRef = useRef(acceptsElement);
  const frameManagerRef = useRef(frameManager);
  acceptsElementRef.current = acceptsElement;
  frameManagerRef.current = frameManager;

  useEffect(() => {
    registerFrameCallbacks(
      (element) => {
        if (acceptsElementRef.current(element)) {
          frameManagerRef.current.addFrame(element);
        }
      },
      (input, sourceElement) => {
        if (acceptsElementRef.current(sourceElement)) {
          if (input.annotationKind === undefined) frameManagerRef.current.addFreeFrame(input);
          else frameManagerRef.current.addFreeFrame(input, sourceElement);
        }
      },
      (...args) => frameManagerRef.current.removeFrame(...args),
      () => frameManagerRef.current.clearFrames(),
      (element) => {
        if (!acceptsElementRef.current(element)) {
          return true;
        }

        return frameManagerRef.current.hasFrameForElement(element);
      }
    );
  }, []);
}

function usePreparationFrameManager(modeState: ContentAppModeState): FrameManager {
  return useContentAppBindings({
    InteractiveFrameComponent: InteractiveFrame,
    modeControls: buildContentModeControls(modeState),
    modeFlags: buildContentModeFlags(modeState),
  });
}

function usePreparationScreenshotController(
  captureAdapter: ReturnType<PreparationHostPorts['createCaptureAdapter']>,
  modeState: ContentAppModeState,
  aiController: PreparationSurfaceControllers['aiController'],
  scenarioController: PreparationSurfaceControllers['scenarioController'],
  drawingController: ContentDrawingController,
  restoreEditingMode: (mode: ScreenshotEditingMode) => void
): PreparationSurfaceControllers['screenshotController'] {
  return useScreenshotController({
    captureAdapter,
    captureActionRef: modeState.captureActionRef,
    editingModes: {
      aiPickMode: modeState.aiPickMode,
      designReviewMode: modeState.designReviewMode,
      ...(modeState.drawingMode === undefined ? {} : { drawingMode: modeState.drawingMode }),
      disableDrawingMode: () => {
        drawingController.finalizeInteraction();
        modeState.setDrawingMode?.(false);
      },
      disableAiPickMode: aiController.handleDisableAiPickMode,
      disableDesignReviewMode,
      disableHighlighterMode: () => {
        disableHighlighterMode();
        modeState.setHighlighterMode(false);
      },
      disableQuickEditMode: () => {
        disableQuickEditMode();
        modeState.setQuickEditDocumentMode(false);
      },
      highlighterMode: modeState.highlighterMode,
      quickEditMode: modeState.quickEditMode,
      quickEditDocumentMode: modeState.quickEditDocumentMode,
      restoreEditingMode,
      setAiPickMode: modeState.setAiPickMode,
      setDesignReviewMode: modeState.setDesignReviewMode,
      ...(modeState.setDrawingMode === undefined
        ? {}
        : { setDrawingMode: modeState.setDrawingMode }),
      setHighlighterMode: modeState.setHighlighterMode,
      setQuickEditMode: modeState.setQuickEditMode,
    },
    navigationLockEnabled: modeState.navigationLockEnabled,
    quickActionOverlayRef: modeState.quickActionOverlayRef,
    timerDelay: modeState.timerDelay,
    capturePersistence: {
      sessionActivePresetId: modeState.sessionActivePresetId,
      setSaveDialogState: modeState.setSaveDialogState,
    },
    scenario: {
      buildCapturePayload: scenarioController.buildManualCapturePayload,
      ensureCaptureReady: scenarioController.ensureCaptureReady,
      refreshSession: scenarioController.refreshSession,
      saveSelectionCapture: scenarioController.saveSelectionCapture,
    },
    setCaptureAction: modeState.setCaptureAction,
    setIsCompletelyHidden: modeState.setIsCompletelyHidden,
    setIsToolbarVisible: modeState.setIsToolbarVisible,
    setNavigationLockEnabled: modeState.setNavigationLockEnabled,
    setQuickActionOverlay: modeState.setQuickActionOverlay,
    setScreenshotMode: modeState.setScreenshotMode,
    setTimerDelay: modeState.setTimerDelay,
  });
}

function usePreparationCaptureAdapter(
  ports: PreparationHostPorts,
  frameManager: FrameManager
): ReturnType<PreparationHostPorts['createCaptureAdapter']> {
  const frameSource = useMemo<PreparationFrameSource>(
    () => ({
      getFrames: () => frameManager.frames,
    }),
    [frameManager]
  );
  return useMemo(() => ports.createCaptureAdapter(frameSource), [frameSource, ports]);
}

function usePreparationAiController(
  modeState: ContentAppModeState,
  ports: PreparationHostPorts,
  baseModeController: ReturnType<typeof useToolbarModeController>
): PreparationSurfaceControllers['aiController'] {
  return useAiPickController({
    aiPickSource: ports.resolveAiPickSource,
    aiPickMode: modeState.aiPickMode,
    preloadAIModal,
    quickEditMode: modeState.quickEditMode,
    quickEditDocumentMode: modeState.quickEditDocumentMode,
    restoreQuickEditSubmode: (submode) => {
      baseModeController.handleToggleQuickEditMode(true);
      if (submode === 'direct-text') baseModeController.handleToggleQuickEditDocumentMode(true);
    },
    setAiPickMode: modeState.setAiPickMode,
    setHighlighterMode: modeState.setHighlighterMode,
    setQuickEditDocumentMode: modeState.setQuickEditDocumentMode,
    setQuickEditMode: modeState.setQuickEditMode,
  });
}

function usePreparationScenarioController(args: {
  captureAdapter: ReturnType<PreparationHostPorts['createCaptureAdapter']>;
  modeState: ContentAppModeState;
  ports: PreparationHostPorts;
}): PreparationSurfaceControllers['scenarioController'] {
  const { captureAdapter, modeState, ports } = args;
  return useScenarioController({
    autoClickBlocked:
      modeState.aiPickMode ||
      modeState.designReviewMode ||
      modeState.drawingMode ||
      modeState.highlighterMode ||
      modeState.quickEditMode,
    captureActionRef: modeState.captureActionRef,
    navigationLockEnabled: modeState.navigationLockEnabled,
    screenshotMode: modeState.screenshotMode,
    setCaptureAction: modeState.setCaptureAction,
    setIsCompletelyHidden: modeState.setIsCompletelyHidden,
    setIsToolbarVisible: modeState.setIsToolbarVisible,
    setNavigationLockEnabled: modeState.setNavigationLockEnabled,
    setScreenshotMode: modeState.setScreenshotMode,
    sourceAdapter: ports.createScenarioCaptureSourceAdapter(),
    autoClickCaptureTransport: ports.createScenarioAutoClickCaptureTransport(captureAdapter),
    registerAutoClickListeners: ports.createScenarioAutoClickListenerRegistry(),
  });
}

function usePreparationControllers(
  modeState: ContentAppModeState,
  frameManager: FrameManager,
  ports: PreparationHostPorts,
  drawingController: ContentDrawingController,
  captureAdapter: ReturnType<PreparationHostPorts['createCaptureAdapter']>
): PreparationSurfaceControllers {
  const scenarioController = usePreparationScenarioController({
    captureAdapter,
    modeState,
    ports,
  });
  const autoBlurController = useAutoBlurController({
    autoApplyAllowed: false,
    frameManager,
    highlighterMode: modeState.highlighterMode,
  });
  const baseModeController = useToolbarModeController({
    ...buildContentModeControls(modeState),
    aiPickMode: modeState.aiPickMode,
    designReviewMode: modeState.designReviewMode,
    disableAiPickMode: disableAiPickModeIfLoaded,
    highlighterMode: modeState.highlighterMode,
    quickEditMode: modeState.quickEditMode,
  });
  const aiController = usePreparationAiController(modeState, ports, baseModeController);
  const { disableDrawing, modeController } = useDrawingModeIntegration({
    baseModeController,
    controller: drawingController,
    modeState,
    registerMode: registerContentMode,
    setModeEnabled: setContentModeEnabled,
  });
  const drawingAwareAiController = {
    ...aiController,
    handleAiPickContentStart: (
      ...args: Parameters<typeof aiController.handleAiPickContentStart>
    ) => {
      disableDrawing();
      return aiController.handleAiPickContentStart(...args);
    },
  };
  const screenshotController = usePreparationScreenshotController(
    captureAdapter,
    modeState,
    aiController,
    scenarioController,
    drawingController,
    (mode) =>
      restoreScreenshotEditingMode(mode, {
        'ai-pick': drawingAwareAiController.handleEnableAiPickMode,
        'design-review': () => modeController.handleToggleDesignReviewMode(true),
        drawing: () => {
          if (!drawingController.prepareActivation()) return;
          modeState.setDrawingMode?.(true);
          modeState.setNavigationLockEnabled(false);
        },
        highlighter: () => modeController.handleToggleHighlighterMode(true),
        'quick-edit': () => modeController.handleToggleQuickEditMode(true),
        'quick-edit-document': () => {
          modeController.handleToggleQuickEditMode(true);
          modeController.handleToggleQuickEditDocumentMode(true);
        },
      })
  );
  const videoRecordingController = useVideoRecordingSurfaceController({
    onModeRequested: (enabled) => modeState.setVideoRecordingMode?.(enabled),
    onToolbarRequested: () => modeState.setIsToolbarVisible(true),
  });

  return {
    aiController: drawingAwareAiController,
    autoBlurController,
    drawingController,
    modeController,
    scenarioController,
    screenshotController,
    videoRecordingController,
  };
}

function usePreparationCaptureSync(
  modeState: ContentAppModeState,
  modeController: PreparationSurfaceControllers['modeController'],
  screenshotController: PreparationSurfaceControllers['screenshotController'],
  ports: PreparationHostPorts
): void {
  useContentScreenshotAutoStart({
    clearPendingAutoStartCapture: modeState.clearPendingAutoStartCapture,
    handleTakeScreenshot: screenshotController.handleTakeScreenshot,
    pendingAutoStartCapture: modeState.pendingAutoStartCapture,
    screenshotMode: modeState.screenshotMode,
  });
  usePreparationSurfacePortSync(
    modeState,
    modeController,
    screenshotController.handleTakeScreenshot,
    screenshotController.invalidateScreenshotRuns,
    ports.connectPort,
    ports.onPopupExportRequest
  );
}

function usePreparationModeState(): ContentAppModeState {
  const { controls, flags } = useContentModeFlags();
  return {
    ...flags,
    ...controls,
    ...useContentSurfaceState('viewer'),
  };
}

export function PreparationSurface(props: PreparationSurfaceProps) {
  const modeState = usePreparationModeState();
  const frameManager = usePreparationFrameManager(modeState);
  const captureAdapter = usePreparationCaptureAdapter(props.ports, frameManager);
  const captureAdapterRef = useRef(captureAdapter);
  captureAdapterRef.current = captureAdapter;
  const simplifyDependencies = useMemo(
    () =>
      createContentSimplifyDependencies({
        setUIHidden,
        services: getContentRuntimeServices(),
        getBounds: () => {
          const rect = captureAdapterRef.current.getViewportBounds?.();
          if (!rect || rect.width <= 0 || rect.height <= 0)
            throw new Error('Local viewport bounds are unavailable.');
          const projection = getDrawingViewportProjection(resolvePageScrollRoot());
          return {
            x: rect.x + projection.x,
            y: rect.y + projection.y,
            width: rect.width,
            height: rect.height,
          };
        },
        captureViewport: () => captureAdapterRef.current.captureViewport('visible'),
      }),
    []
  );
  const drawingController = useContentDrawingController(
    pagePreparationHistory,
    simplifyDependencies
  );
  const controllers = usePreparationControllers(
    modeState,
    frameManager,
    props.ports,
    drawingController,
    captureAdapter
  );
  const layout = createPreparationLayoutProjection({
    controllers,
    frameManager,
    modeState,
    ports: props.ports,
  });

  usePreparationCaptureSync(
    modeState,
    controllers.modeController,
    controllers.screenshotController,
    props.ports
  );
  usePreparationFrameCallbacks(props.ports.acceptsElement, frameManager);
  usePreparationViewportSync(modeState.currentViewport, props.onViewportChange);

  return (
    <ContentAppLayout
      dialogs={layout.dialogs}
      scenario={layout.scenario}
      toolbar={layout.toolbar}
    />
  );
}

function usePreparationViewportSync(
  viewport: { width: number; height: number } | null,
  onViewportChange: ((viewport: { width: number; height: number } | null) => void) | undefined
): void {
  useEffect(() => {
    onViewportChange?.(viewport);
  }, [onViewportChange, viewport]);
}
