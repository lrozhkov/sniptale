import { expect, it, vi } from 'vitest';
import {
  projectPreparationScenario,
  projectPreparationToolbar,
  type PreparationSurfaceControllers,
} from './layout-props';
import { createModeState } from './mode-state.test-support';
import type { PreparationHostPorts } from './types';
import type { useFrameManager } from '../../../content/selection/frame-runtime/react/useFrameManager';

type FrameManager = ReturnType<typeof useFrameManager>;

function createScenarioController(): PreparationSurfaceControllers['scenarioController'] {
  return {
    setRecorderPanelVisible: vi.fn(),
    buildManualCapturePayload: vi.fn(),
    captureAction: 'copy',
    createProject: vi.fn(),
    deleteRecentStep: vi.fn(),
    ensureCaptureReady: vi.fn(),
    finishRecording: vi.fn(),
    handleScreenshotModeDisabled: vi.fn(),
    moveRecentStep: vi.fn(),
    openEditor: vi.fn(),
    pendingProjectSelection: false,
    projects: [
      {
        availability: 'available' as const,
        id: 'project-1',
        name: 'Project 1',
        createdAt: 1,
        updatedAt: 2,
      },
    ],
    recentStepHighlightToken: 3,
    recentSteps: [],
    rememberProjectSelection: true,
    refreshSession: vi.fn(),
    saveSelectionCapture: vi.fn(),
    scenarioCaptureMode: 'manual',
    scenarioEnabled: true,
    scenarioProjectId: 'project-1',
    scenarioProjectName: 'Project 1',
    selectProject: vi.fn(),
    setCaptureMode: vi.fn(),
    setEnabled: vi.fn(),
    setRememberProjectSelection: vi.fn(),
    setSidebarVisible: vi.fn(),
    sidebarVisible: true,
  };
}

it('projects real scenario layout props for the viewer sidebar gate', () => {
  const controller = createScenarioController();
  const scenario = projectPreparationScenario(controller);

  expect(scenario.state).toEqual(
    expect.objectContaining({
      captureAction: 'copy',
      scenarioEnabled: true,
      scenarioProjectId: 'project-1',
      sidebarVisible: true,
    })
  );
  expect(scenario.actions.finishRecording).toBe(controller.finishRecording);
  expect(scenario.actions.setRecorderPanelVisible).toBe(controller.setRecorderPanelVisible);
  expect(scenario.actions.setSidebarVisible).toBe(controller.setSidebarVisible);
});

function createToolbarProjectionArgs(options?: {
  futureFrameCallout?: FrameManager['futureFrameCallout'];
  futureFrameStepBadge?: FrameManager['futureFrameStepBadge'];
}) {
  const frameManager = {
    frames: [],
    getFutureFrameStyle: vi.fn(() => ({
      blurSettings: { intensity: 8, shape: 'rectangle' as const },
      borderSettings: { color: '#ff5722', radius: 6, style: 'solid' as const, width: 2 },
      effectMode: 'border' as const,
      focusSettings: { dimOpacity: 0.5, shape: 'rectangle' as const },
      futureCallout: null,
      futureStepBadge: null,
    })),
    setFutureFrameEffectMode: vi.fn(),
    ...(options?.futureFrameCallout === undefined
      ? {}
      : { futureFrameCallout: options.futureFrameCallout }),
    ...(options?.futureFrameStepBadge === undefined
      ? {}
      : { futureFrameStepBadge: options.futureFrameStepBadge }),
  } as unknown as FrameManager;

  const controllers = {
    aiController: {} as PreparationSurfaceControllers['aiController'],
    autoBlurController: {} as PreparationSurfaceControllers['autoBlurController'],
    drawingController: {} as PreparationSurfaceControllers['drawingController'],
    modeController: {} as PreparationSurfaceControllers['modeController'],
    scenarioController: createScenarioController(),
    screenshotController: {
      handleTakeScreenshot: vi.fn(),
    } as unknown as PreparationSurfaceControllers['screenshotController'],
    videoRecordingController: {} as PreparationSurfaceControllers['videoRecordingController'],
  };

  return {
    controllers,
    frameManager,
    modeState: { ...createModeState(), highlighterMode: true, isToolbarVisible: true },
    ports: {} as PreparationHostPorts,
  };
}

it('projects futureFrameCalloutActions and futureFrameStepBadgeActions for toolbar parity', () => {
  const futureFrameCallout = { enable: vi.fn(), set: vi.fn() };
  const futureFrameStepBadge = { enable: vi.fn(), set: vi.fn() };

  const withActions = projectPreparationToolbar(
    createToolbarProjectionArgs({ futureFrameCallout, futureFrameStepBadge })
  );
  expect(withActions.futureFrameCalloutActions).toBe(futureFrameCallout);
  expect(withActions.futureFrameStepBadgeActions).toBe(futureFrameStepBadge);

  const withoutActions = projectPreparationToolbar(createToolbarProjectionArgs());
  expect('futureFrameCalloutActions' in withoutActions).toBe(false);
  expect('futureFrameStepBadgeActions' in withoutActions).toBe(false);
});
