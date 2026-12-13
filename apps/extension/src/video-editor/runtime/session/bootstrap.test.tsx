// @vitest-environment jsdom

import {
  videoeditorFixtureMessages,
  prepareVideoEditorTranslations,
} from '../../testing/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: vi.fn(async (locale: Parameters<typeof videoeditorFixtureMessages>[0]) =>
    videoeditorFixtureMessages(locale)
  ),
}));

beforeAll(async () => {
  await prepareVideoEditorTranslations('en');
});

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import type { ApplyLoadedProject } from './types';

const { loadInitialProjectFromLocationMock } = vi.hoisted(() => ({
  loadInitialProjectFromLocationMock: vi.fn(),
}));

vi.mock('../../project/operations/ops', async (original) => ({
  ...(await original<typeof import('../../project/operations/ops')>()),
  loadInitialProjectFromLocation: loadInitialProjectFromLocationMock,
}));

import { useVideoEditorBootstrap } from './bootstrap';
import { ReviewProjectTransferError } from '../../project/operations/ops';
import { createTranslator } from '../../../platform/i18n';

function createDeferred<T>() {
  let rejectPromise: (error: unknown) => void;
  let resolvePromise: (value: T) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return {
    promise,
    reject: rejectPromise!,
    resolve: resolvePromise!,
  };
}

function BootstrapHarness(props: {
  applyLoadedProject: ApplyLoadedProject;
  refreshProjectExports: (projectId: string | null) => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshRecordings: () => Promise<void>;
  setError: (message: string | null) => void;
  setReady: (ready: boolean) => void;
}) {
  useVideoEditorBootstrap(
    props.applyLoadedProject,
    props.setError,
    props.setReady,
    props.refreshRecordings,
    props.refreshProjects,
    props.refreshProjectExports
  );

  return null;
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  loadInitialProjectFromLocationMock.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderBootstrapHarness(props: Parameters<typeof BootstrapHarness>[0]) {
  await act(async () => {
    root?.render(<BootstrapHarness {...props} />);
  });
}

async function verifyReadyBeforeLibraryRefreshes() {
  const project = createEmptyVideoProject('Bootstrap');
  const refreshRecordings = createDeferred<void>();
  const refreshProjects = createDeferred<void>();
  const refreshProjectExports = createDeferred<void>();
  const applyLoadedProject = vi.fn<ApplyLoadedProject>();
  const setError = vi.fn();
  const setReady = vi.fn();

  loadInitialProjectFromLocationMock.mockResolvedValue({
    project,
    recordingId: 'recording-1',
  });

  await renderBootstrapHarness({
    applyLoadedProject,
    refreshProjectExports: () => refreshProjectExports.promise,
    refreshProjects: () => refreshProjects.promise,
    refreshRecordings: () => refreshRecordings.promise,
    setError,
    setReady,
  });
  await flushEffects();

  expect(applyLoadedProject).toHaveBeenCalledWith(project, 'recording-1', undefined);
  expect(setReady).toHaveBeenCalledWith(true);

  refreshRecordings.resolve();
  refreshProjects.resolve();
  refreshProjectExports.resolve();
  await flushEffects();

  expect(setError).not.toHaveBeenCalled();
  expect(setReady).toHaveBeenCalledWith(true);
}

async function verifyRefreshFailuresKeepProjectReady() {
  const project = createEmptyVideoProject('Bootstrap failure');
  const applyLoadedProject = vi.fn<ApplyLoadedProject>();
  const setError = vi.fn();
  const setReady = vi.fn();

  loadInitialProjectFromLocationMock.mockResolvedValue({
    project,
    recordingId: 'recording-2',
  });

  await renderBootstrapHarness({
    applyLoadedProject,
    refreshProjectExports: () => Promise.reject(new Error('exports failed')),
    refreshProjects: () => Promise.resolve(),
    refreshRecordings: () => Promise.resolve(),
    setError,
    setReady,
  });
  await flushEffects();

  expect(applyLoadedProject).toHaveBeenCalledWith(project, 'recording-2', undefined);
  expect(setError).not.toHaveBeenCalled();
  expect(setReady).toHaveBeenCalledWith(true);
}

describe('useVideoEditorBootstrap', () => {
  it('keeps source admission failure blocking and does not start advisory reads', async () => {
    const applyLoadedProject = vi.fn<ApplyLoadedProject>();
    const setError = vi.fn();
    const setReady = vi.fn();
    const refresh = vi.fn(async () => undefined);
    loadInitialProjectFromLocationMock.mockRejectedValue(new Error('Source unavailable'));
    await renderBootstrapHarness({
      applyLoadedProject,
      setError,
      setReady,
      refreshRecordings: refresh,
      refreshProjects: refresh,
      refreshProjectExports: refresh,
    });
    await flushEffects();
    expect(applyLoadedProject).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledOnce();
    expect(setError.mock.calls[0]?.[0]).not.toContain('Source unavailable');
    expect(setError.mock.calls[0]?.[0]).toMatch(/Sniptale/);
    expect(setReady).toHaveBeenCalledWith(true);
  });
  it.each([
    'changed',
    'invalid',
    'video',
    'audio',
    'image',
    'camera',
    'motion',
    'annotations',
    'interactions',
    'timing',
    'joins',
    'overlays',
    'resources',
    'settings',
  ] as const)(
    'reports a %s transfer refusal without a false storage diagnosis or technical text',
    async (reason) => {
      const applyLoadedProject = vi.fn<ApplyLoadedProject>();
      const setError = vi.fn();
      const setReady = vi.fn();
      const refresh = vi.fn(async () => undefined);
      loadInitialProjectFromLocationMock.mockRejectedValue(new ReviewProjectTransferError(reason));
      await renderBootstrapHarness({
        applyLoadedProject,
        setError,
        setReady,
        refreshRecordings: refresh,
        refreshProjects: refresh,
        refreshProjectExports: refresh,
      });
      await flushEffects();
      expect(applyLoadedProject).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      expect(setReady).toHaveBeenCalledWith(true);
      const message = setError.mock.calls[0]?.[0];
      expect(typeof message).toBe('string');
      expect(message).not.toContain('Review project settings cannot be transferred.');
      for (const locale of ['en', 'ru'] as const) {
        const t = createTranslator(locale);
        expect(message).not.toContain(t('common.errors.storageDetail'));
      }
      const key = {
        changed: 'videoEditor.app.transferSourceChanged',
        invalid: 'videoEditor.app.transferInvalid',
        video: 'videoEditor.app.transferVideoMissing',
        audio: 'videoEditor.app.transferAudioMissing',
        image: 'videoEditor.app.transferImageMissing',
        camera: 'videoEditor.app.transferCameraMissing',
        motion: 'videoEditor.app.transferMotionUnsupported',
        annotations: 'videoEditor.app.transferAnnotationsUnsupported',
        interactions: 'videoEditor.app.transferInteractionsUnsupported',
        timing: 'videoEditor.app.transferTimingUnsupported',
        joins: 'videoEditor.app.transferJoinsUnsupported',
        overlays: 'videoEditor.app.transferOverlaysUnsupported',
        resources: 'videoEditor.app.transferResourcesUnavailable',
        settings: 'videoEditor.app.transferSettingsUnsupported',
      } as const;
      expect(
        ['en', 'ru'].map((locale) => createTranslator(locale === 'en' ? 'en' : 'ru')(key[reason]))
      ).toContain(message);
    }
  );
  it('opens an idle start page without a project write or export refresh', async () => {
    const applyLoadedProject = vi.fn<ApplyLoadedProject>();
    const setError = vi.fn();
    const setReady = vi.fn();
    const refreshProjectExports = vi.fn(async () => undefined);
    loadInitialProjectFromLocationMock.mockResolvedValue({ project: null, recordingId: null });
    await renderBootstrapHarness({
      applyLoadedProject,
      refreshProjectExports,
      refreshProjects: async () => {
        throw new Error('list unavailable');
      },
      refreshRecordings: async () => undefined,
      setError,
      setReady,
    });
    await flushEffects();
    expect(applyLoadedProject).not.toHaveBeenCalled();
    expect(refreshProjectExports).not.toHaveBeenCalled();
    expect(setError).not.toHaveBeenCalled();
    expect(setReady).toHaveBeenCalledWith(true);
  });
  it(
    'opens the admitted project before slow library refreshes finish',
    verifyReadyBeforeLibraryRefreshes
  );
  it(
    'keeps an admitted project editable when an advisory library refresh fails',
    verifyRefreshFailuresKeepProjectReady
  );
});

function galleryBootstrapProps() {
  return {
    applyLoadedProject: vi.fn<ApplyLoadedProject>(),
    refreshProjectExports: vi.fn(async () => {}),
    refreshRecordings: vi.fn(async () => {}),
    refreshProjects: vi.fn(async () => {}),
    setError: vi.fn(),
    setReady: vi.fn(),
  };
}
it('shares a pending Gallery copy across remounts and records its ID before applying', async () => {
  const original = location.href;
  try {
    history.replaceState({}, '', '/video-editor.html?review=copy');
    const project = createEmptyVideoProject('Transferred');
    const load = createDeferred<{ project: typeof project; recordingId: null }>();
    loadInitialProjectFromLocationMock.mockReturnValue(load.promise);
    const first = galleryBootstrapProps();
    await renderBootstrapHarness(first);
    act(() => root!.unmount());
    root = createRoot(container!);
    const next = galleryBootstrapProps();
    let appliedAt = '';
    next.applyLoadedProject.mockImplementation(() => {
      appliedAt = location.search;
      throw Error('session failed');
    });
    await renderBootstrapHarness(next);
    load.resolve({ project, recordingId: null });
    await flushEffects();
    expect(first.applyLoadedProject).not.toHaveBeenCalled();
    expect(next.applyLoadedProject).toHaveBeenCalledOnce();
    expect(next.setError).toHaveBeenCalledOnce();
    expect(appliedAt).toBe('?project=' + project.id);
    expect(loadInitialProjectFromLocationMock).toHaveBeenCalledOnce();
    act(() => root!.unmount());
    root = createRoot(container!);
    const retry = galleryBootstrapProps();
    loadInitialProjectFromLocationMock.mockImplementationOnce(async () => {
      expect(location.search).toBe('?project=' + project.id);
      return { project, recordingId: null };
    });
    await renderBootstrapHarness(retry);
    await flushEffects();
    expect(retry.applyLoadedProject).toHaveBeenCalledWith(project, null, undefined);
    expect(retry.setError).not.toHaveBeenCalled();
    expect(loadInitialProjectFromLocationMock).toHaveBeenCalledTimes(2);
  } finally {
    history.replaceState({}, '', original);
  }
});

it('retries a refused Gallery copy and leaves a different location alone', async () => {
  const original = location.href;
  try {
    history.replaceState({}, '', '/video-editor.html?review=copy');
    const project = createEmptyVideoProject('Transferred');
    const load = createDeferred<{ project: typeof project; recordingId: null }>();
    loadInitialProjectFromLocationMock
      .mockRejectedValueOnce(new ReviewProjectTransferError('changed'))
      .mockReturnValueOnce(load.promise);
    const first = galleryBootstrapProps();
    await renderBootstrapHarness(first);
    expect(first.setError).toHaveBeenCalledOnce();
    const next = galleryBootstrapProps();
    await renderBootstrapHarness(next);
    history.replaceState({}, '', '/video-editor.html?project=other');
    load.resolve({ project, recordingId: null });
    await flushEffects();
    expect(loadInitialProjectFromLocationMock).toHaveBeenCalledTimes(2);
    expect(location.search).toBe('?project=other');
    expect(next.applyLoadedProject).not.toHaveBeenCalled();
  } finally {
    history.replaceState({}, '', original);
  }
});
