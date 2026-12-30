import { beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { ScenarioStoredTabState } from '../../storage/scenario/session/contracts';
import {
  handleScenarioSessionQuery,
  handleScenarioUpdateSurfaceState,
} from '../session-actions/queries';

const {
  clearPendingScenarioCaptureAssetMock,
  readStoredScenarioSessionsMock,
  resolvePendingScenarioCaptureMock,
  stagePendingScenarioCaptureMock,
  writeStoredScenarioSessionsMock,
} = vi.hoisted(() => ({
  clearPendingScenarioCaptureAssetMock: vi.fn(),
  readStoredScenarioSessionsMock: vi.fn(),
  resolvePendingScenarioCaptureMock: vi.fn(),
  stagePendingScenarioCaptureMock: vi.fn(),
  writeStoredScenarioSessionsMock: vi.fn(),
}));

vi.mock('../../../composition/persistence/scenario/store/public', () => ({
  listScenarioProjectSummaries: async () => [],
}));

vi.mock('../../../composition/persistence/scenario/projects/assets', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../composition/persistence/scenario/projects/assets')
  >()),
  listPendingScenarioAssets: async () => [],
}));

vi.mock('../../storage/scenario/session', () => ({
  readStoredScenarioSessions: readStoredScenarioSessionsMock,
  writeStoredScenarioSessions: writeStoredScenarioSessionsMock,
}));

vi.mock('./pending-assets', () => ({
  clearPendingScenarioCaptureAsset: clearPendingScenarioCaptureAssetMock,
  resolvePendingScenarioCapture: resolvePendingScenarioCaptureMock,
  stagePendingScenarioCapture: stagePendingScenarioCaptureMock,
}));

import { ScenarioSessionService } from './service/index';
import {
  createPendingScenarioCaptureInput,
  createStoredPendingScenarioCapture,
} from './test-support';

beforeEach(() => {
  vi.clearAllMocks();
  readStoredScenarioSessionsMock.mockResolvedValue(new Map());
  writeStoredScenarioSessionsMock.mockResolvedValue(undefined);
  clearPendingScenarioCaptureAssetMock.mockResolvedValue(undefined);
  resolvePendingScenarioCaptureMock.mockImplementation(async (capture) =>
    capture
      ? {
          ...capture,
          dataUrl: 'data:image/png;base64,resolved',
        }
      : null
  );
  stagePendingScenarioCaptureMock.mockImplementation(async (_tabId, capture) => ({
    id: capture.id,
    pendingAssetId: 'pending-asset-1',
    filename: capture.filename,
    galleryAssetId: capture.galleryAssetId,
    captureSurface: capture.captureSurface,
    sourceKind: capture.sourceKind,
    page: capture.page,
    target: capture.target,
    interactionPoint: capture.interactionPoint,
    cursorPoint: capture.cursorPoint,
    captureMetadata: capture.captureMetadata,
    title: capture.title,
    body: capture.body,
  }));
});

it('hydrates stored sessions and returns cloned state snapshots', async () => {
  readStoredScenarioSessionsMock.mockResolvedValue(
    new Map([
      [
        7,
        {
          session: {
            enabled: true,
            captureMode: 'by-click',
            projectId: 'project-7',
            projectName: 'Project 7',
            rememberProjectSelection: true,
            pendingProjectSelection: false,
            sidebarVisible: true,
          },
          surface: {
            screenshotMode: true,
            toolbarVisible: true,
            captureAction: 'scenario',
          },
        },
      ],
    ])
  );

  const service = new ScenarioSessionService();
  const session = await service.getSession(7);
  session.projectName = 'Mutated outside';

  expect(await service.getSession(7)).toEqual({
    enabled: true,
    captureMode: 'by-click',
    projectId: 'project-7',
    projectName: 'Project 7',
    rememberProjectSelection: true,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(readStoredScenarioSessionsMock).toHaveBeenCalledTimes(1);
});

it('updates enabled state, capture mode, and remember-project behavior per tab', async () => {
  const service = new ScenarioSessionService();

  expect(await service.setEnabled(3, true)).toEqual({
    enabled: true,
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    rememberProjectSelection: false,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(await service.setCaptureMode(3, 'by-click')).toEqual({
    enabled: true,
    captureMode: 'by-click',
    projectId: null,
    projectName: null,
    rememberProjectSelection: false,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });

  await service.setActiveProject(
    3,
    { id: 'project-3', name: 'Project 3' },
    { rememberProjectSelection: true }
  );
  expect(await service.setActiveProject(3, { id: 'project-3', name: 'Project 3' })).toEqual({
    enabled: true,
    captureMode: 'by-click',
    projectId: 'project-3',
    projectName: 'Project 3',
    rememberProjectSelection: true,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(await service.setActiveProject(3, { id: null, name: null })).toEqual({
    enabled: true,
    captureMode: 'by-click',
    projectId: null,
    projectName: null,
    rememberProjectSelection: true,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
});

function recordSessionWrites() {
  const writes: Map<number, ScenarioStoredTabState>[] = [];
  readStoredScenarioSessionsMock.mockImplementation(async () =>
    structuredClone(writes.at(-1) ?? new Map())
  );
  const persist = async (sessions: Map<number, ScenarioStoredTabState>) => {
    writes.push(structuredClone(sessions));
  };
  writeStoredScenarioSessionsMock.mockImplementation(persist);
  return { persist, writes };
}

it('persists the first surface command across restart with and without a preceding query', async () => {
  const surface = {
    screenshotMode: true,
    toolbarVisible: true,
    captureAction: 'scenario' as const,
  };
  for (const readFirst of [false, true]) {
    const { writes } = recordSessionWrites();
    const context = { resolvedTabId: 7, scenarioSessionService: new ScenarioSessionService() };
    if (readFirst) {
      await handleScenarioSessionQuery({
        ...context,
        message: { type: MessageType.SCENARIO_GET_SESSION },
      });
    }
    await expect(
      handleScenarioUpdateSurfaceState({
        ...context,
        message: { type: MessageType.SCENARIO_UPDATE_SURFACE_STATE, surface },
      })
    ).resolves.toMatchObject({ success: true, surface });

    const response = await handleScenarioSessionQuery({
      resolvedTabId: 7,
      scenarioSessionService: new ScenarioSessionService(),
      message: { type: MessageType.SCENARIO_GET_RESTORE_SNAPSHOT },
    });
    expect(response).toMatchObject({
      success: true,
      snapshot: { surface, session: { enabled: false } },
    });
    expect(writes).toHaveLength(1);
  }
});

it('rolls back refused surface writes and orders retries, concurrent updates and tab removal', async () => {
  const { persist, writes } = recordSessionWrites();
  const service = new ScenarioSessionService();
  const patch = { captureAction: 'scenario' as const, screenshotMode: true };
  writeStoredScenarioSessionsMock.mockRejectedValueOnce(new Error('storage refused'));
  await expect(service.updateSurfaceState(7, patch)).rejects.toThrow('storage refused');
  await service.setEnabled(8, true);
  expect(writes[0]?.has(7)).toBe(false);
  expect(await service.getSurface(7)).toEqual({
    screenshotMode: false,
    toolbarVisible: false,
    captureAction: 'download_default',
  });

  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  writeStoredScenarioSessionsMock.mockImplementationOnce(
    async (sessions: Map<number, ScenarioStoredTabState>) => {
      started.resolve();
      await resume.promise;
      await persist(sessions);
    }
  );
  const retry = service.updateSurfaceState(7, patch);
  await started.promise;
  const concurrent = service.updateSurfaceState(7, { toolbarVisible: true });
  const close = service.clearTab(7);
  resume.resolve();
  await Promise.all([retry, concurrent, close]);
  expect(writes[1]?.get(7)?.surface).toEqual({ ...patch, toolbarVisible: false });
  expect(writes[2]?.get(7)?.surface).toEqual({ ...patch, toolbarVisible: true });
  expect(writes[3]?.has(7)).toBe(false);
  expect(writes[3]?.get(8)?.session.enabled).toBe(true);

  const reopened = new ScenarioSessionService();
  await reopened.setEnabled(7, true);
  await reopened.updateSurfaceState(7, { toolbarVisible: true });
  expect(writes.at(-1)?.get(7)).toMatchObject({
    session: { enabled: true },
    surface: { screenshotMode: false, toolbarVisible: true, captureAction: 'download_default' },
  });
});

it('reads snapshots without creating persisted sessions or initiating cleanup', async () => {
  const { writes } = recordSessionWrites();
  const service = new ScenarioSessionService();
  const originalSurface = {
    screenshotMode: true,
    toolbarVisible: true,
    captureAction: 'scenario' as const,
  };
  await service.updateSurfaceState(7, originalSurface);
  const restarted = new ScenarioSessionService();
  const session = await restarted.getSession(7);
  const surface = await restarted.getSurface(7);
  session.enabled = true;
  surface.toolbarVisible = false;
  expect(await restarted.getRestoreSnapshot(7, 3)).toMatchObject({
    session: { enabled: false },
    surface: originalSurface,
    projectRevision: 3,
  });

  const unknown = await restarted.getRestoreSnapshot(10, 0);
  unknown.session.enabled = true;
  unknown.surface.toolbarVisible = true;
  expect((await restarted.getSession(10)).enabled).toBe(false);
  expect((await restarted.getSurface(10)).toolbarVisible).toBe(false);
  await restarted.getSession(11);
  await restarted.getSurface(12);
  expect(writes).toHaveLength(1);
  await restarted.setEnabled(8, true);
  expect([...writes[1]!.keys()]).toEqual([7, 8]);
  expect(writes[1]?.get(7)?.surface).toEqual(originalSurface);
});

it('tracks recorder surface state separately from scenario session state', async () => {
  const service = new ScenarioSessionService();

  expect(
    await service.updateSurfaceState(3, {
      screenshotMode: true,
      toolbarVisible: true,
      captureAction: 'scenario',
    })
  ).toEqual({
    screenshotMode: true,
    toolbarVisible: true,
    captureAction: 'scenario',
  });

  expect(await service.setRememberProjectSelection(3, true)).toEqual({
    enabled: false,
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    rememberProjectSelection: true,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
});

it('delegates restore snapshots, sidebar visibility, and resolved pending captures', async () => {
  const service = new ScenarioSessionService();
  const pendingCapture = createPendingScenarioCaptureInput();
  const surface = await service.updateSurfaceState(11, {
    screenshotMode: true,
    toolbarVisible: false,
    captureAction: 'scenario',
  });

  expect(surface).toEqual({
    screenshotMode: true,
    toolbarVisible: false,
    captureAction: 'scenario',
  });
  expect(await service.setSidebarVisible(11, false)).toEqual({
    enabled: false,
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    rememberProjectSelection: false,
    pendingProjectSelection: false,
    sidebarVisible: false,
  });

  await service.bufferPendingCapture(11, pendingCapture);

  expect(service.hasPendingCapture(11)).toBe(true);
  expect(await service.resolvePendingCapture(11)).toEqual({
    ...createStoredPendingScenarioCapture(),
    dataUrl: 'data:image/png;base64,resolved',
  });
  expect(await service.getSurface(11)).toEqual(surface);
  expect(await service.getRestoreSnapshot(11, 4)).toEqual({
    projectRevision: 4,
    session: {
      enabled: false,
      captureMode: 'manual',
      projectId: null,
      projectName: null,
      rememberProjectSelection: false,
      pendingProjectSelection: true,
      sidebarVisible: false,
    },
    surface,
  });
});

it('tracks pending first capture and clears tab-scoped state', async () => {
  const service = new ScenarioSessionService();
  const pendingCapture = createPendingScenarioCaptureInput();
  const storedPendingCapture = createStoredPendingScenarioCapture();

  const bufferedSession = await service.bufferPendingCapture(9, pendingCapture);
  const selectedSession = await service.setActiveProject(
    9,
    { id: 'project-9', name: 'Project 9' },
    { rememberProjectSelection: true }
  );

  expect(bufferedSession.pendingProjectSelection).toBe(true);
  expect(selectedSession).toEqual({
    enabled: false,
    captureMode: 'manual',
    projectId: 'project-9',
    projectName: 'Project 9',
    rememberProjectSelection: true,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(service.getPendingCapture(9)).toEqual(storedPendingCapture);
  expect(await service.consumePendingCapture(9)).toEqual({
    ...storedPendingCapture,
    dataUrl: 'data:image/png;base64,resolved',
  });
  expect(service.getPendingCapture(9)).toBeNull();

  await service.clearTab(9);
  expect(await service.getSession(9)).toEqual({
    enabled: false,
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    rememberProjectSelection: false,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(writeStoredScenarioSessionsMock).toHaveBeenCalled();
});

it('clears only the pending-capture flag when the pending buffer is removed', async () => {
  const service = new ScenarioSessionService();

  await service.bufferPendingCapture(5, createPendingScenarioCaptureInput());
  expect(await service.clearPendingCapture(5)).toEqual({
    enabled: false,
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    rememberProjectSelection: false,
    pendingProjectSelection: false,
    sidebarVisible: true,
  });
  expect(service.getPendingCapture(5)).toBeNull();
  expect(await service.consumePendingCapture(5)).toBeNull();
});

it('owns monotonic project revisions independently from project timestamps', async () => {
  const service = new ScenarioSessionService();

  expect(service.syncProjectRevision(12)).toBe(0);
  expect(service.syncProjectRevision(13, { hasActiveProject: true })).toBe(1);
  expect(await service.bumpProjectRevision(13)).toBe(2);
  expect(await service.bumpProjectRevision(13)).toBe(3);
  expect(service.syncProjectRevision(13, { hasActiveProject: true })).toBe(3);

  await service.clearTab(13);
  expect(service.syncProjectRevision(13)).toBe(0);
});
