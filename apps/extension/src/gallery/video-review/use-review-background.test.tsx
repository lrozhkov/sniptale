// @vitest-environment jsdom
import { act } from 'react';
import { committedEditorFixtureProjection } from './editor-fixture.test-support';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReviewBackgroundImage, useReviewBackgroundImport } from './use-review-background';
import { ReviewStageBinding } from './stage-binding';
import { useReviewAdvanced } from './use-advanced';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import type { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  import: vi.fn(),
  commit: vi.fn(),
  stage: vi.fn(),
}));
vi.mock('./stage', () => ({
  ReviewStage: (props: { backgroundImageUrl?: string }) => {
    mocks.stage(props);
    return null;
  },
}));
vi.mock('../../workflows/video-review/asset-bytes', () => ({
  resolveReviewAssetBytes: mocks.read,
}));
vi.mock('../../workflows/video-review/background-image', () => ({
  importReviewBackgroundImage: mocks.import,
}));
vi.mock('../../composition/persistence/review-workspaces/store', async (load) => ({
  ...(await load<typeof import('../../composition/persistence/review-workspaces/store')>()),
  commitVideoWorkspace: mocks.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<
      typeof import('../../composition/persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
  ) => committedEditorFixtureProjection(await mocks.commit(args)),
}));
let root: Root;
let host: HTMLDivElement;
const revoke = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:background'),
    revokeObjectURL: revoke,
  });
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const background: QuickEditBackgroundSettings = {
  enabled: true,
  type: 'image',
  assetId: 'project-asset:image',
  imageFit: 'cover',
  layout: { padding: 8, cornerRadius: 4 },
};

it('waits for publication, retries missing bytes, and releases preview URLs', async () => {
  let image!: ReturnType<typeof useReviewBackgroundImage>;
  function Harness({ pending }: { pending: boolean }) {
    image = useReviewBackgroundImage(background, pending);
    return null;
  }
  await act(async () => root.render(<Harness pending />));
  expect(mocks.read).not.toHaveBeenCalled();
  mocks.read.mockResolvedValueOnce(null);
  await act(async () => root.render(<Harness pending={false} />));
  expect(image.failed).toBe(true);
  mocks.read.mockResolvedValueOnce(new Blob(['image']));
  await act(async () => image.retry());
  expect(image.url).toBe('blob:background');
  expect(image.failed).toBe(false);
  await act(async () => root.render(<Harness pending />));
  expect(revoke).toHaveBeenCalledWith('blob:background');
});
it('ignores an obsolete image read after switching backgrounds', async () => {
  let resolve!: (blob: Blob) => void;
  mocks.read.mockImplementationOnce(
    () =>
      new Promise<Blob>((done) => {
        resolve = done;
      })
  );
  let image!: ReturnType<typeof useReviewBackgroundImage>;
  function Harness({ value }: { value: QuickEditBackgroundSettings }) {
    image = useReviewBackgroundImage(value);
    return null;
  }
  await act(async () => root.render(<Harness value={background} />));
  await act(async () => root.render(<Harness value={{ enabled: false }} />));
  await act(async () => resolve(new Blob(['old'])));
  expect(image.url).toBeUndefined();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

function validPngBlob(width = 320, height = 180, type = '') {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return type ? new Blob([bytes], { type }) : new Blob([bytes]);
}

it('refuses unverified style URL and recovers on retry', async () => {
  let image!: ReturnType<typeof useReviewBackgroundImage>;
  function Harness({ verifyRaster }: { verifyRaster: boolean }) {
    image = useReviewBackgroundImage(background, false, { verifyRaster });
    return null;
  }
  mocks.read.mockResolvedValueOnce(
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'], {
      type: 'image/png',
    })
  );
  await act(async () => root.render(<Harness verifyRaster />));
  expect(image.failed).toBe(true);
  expect(image.url).toBeUndefined();
  expect(URL.createObjectURL).not.toHaveBeenCalled();

  mocks.read.mockResolvedValueOnce(validPngBlob(640, 360));
  await act(async () => image.retry());
  expect(image.failed).toBe(false);
  expect(image.url).toBe('blob:background');
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
});

it('re-verifies same assetId for active style and ignores stale probe', async () => {
  let image!: ReturnType<typeof useReviewBackgroundImage>;
  function Harness({
    value,
    verifyRaster,
  }: {
    value: QuickEditBackgroundSettings;
    verifyRaster: boolean;
  }) {
    image = useReviewBackgroundImage(value, false, { verifyRaster });
    return null;
  }
  mocks.read.mockResolvedValueOnce(new Blob(['base-only']));
  await act(async () => root.render(<Harness value={background} verifyRaster={false} />));
  expect(image.url).toBe('blob:background');
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

  mocks.read.mockResolvedValueOnce(new Blob(['base-only']));
  await act(async () => root.render(<Harness value={background} verifyRaster />));
  expect(revoke).toHaveBeenCalledWith('blob:background');
  expect(image.failed).toBe(true);
  expect(image.url).toBeUndefined();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

  let releaseProbe!: (buf: ArrayBuffer) => void;
  const deferredBlob = validPngBlob(320, 180);
  vi.spyOn(deferredBlob, 'slice').mockImplementation(
    () =>
      ({
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((resolve) => {
            releaseProbe = resolve;
          }),
      }) as unknown as Blob
  );
  mocks.read.mockResolvedValueOnce(deferredBlob);
  await act(async () => image.retry());
  await act(async () => root.render(<Harness value={{ enabled: false }} verifyRaster />));
  await act(async () => {
    releaseProbe(await validPngBlob(320, 180).arrayBuffer());
  });
  expect(image.url).toBeUndefined();
  expect(image.failed).toBe(false);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});

it('checks a shared Style raster outside its interval in the native preview', async () => {
  const segments = buildReviewTimeMap(10, []);
  const sharedStyle = requireSourceStyle({
    id: 'style-shared-stage',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: background.assetId,
        imageFit: 'contain',
        layout: { padding: 24, cornerRadius: 8 },
      },
    },
  });
  const projectedStyles = projectQuickEditSourceStyles([sharedStyle], segments);
  const stageProps = {
    url: 'blob:video',
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/webm', size: 1024 },
    video: { current: null },
    drawing: false,
    region: undefined,
    zoomRegions: [],
    background,
    outputTime: 1,
    zoomOverlay: undefined,
    comments: [],
    annotations: [],
    canvasComments: {
      setGeometry: vi.fn(),
      selectedId: null,
      onSelect: vi.fn(),
      onPatch: vi.fn(),
    },
    overlaysVisible: false,
    time: 1,
    busy: false,
    onRegion: vi.fn(),
    onReady: vi.fn(),
    onTime: vi.fn(),
    onPlaying: vi.fn(),
    onError: vi.fn(),
  };

  // 1. Cold styled stage outside active interval refuses malformed shared blob before URL creation.
  mocks.read.mockResolvedValueOnce(
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'], {
      type: 'image/png',
    })
  );
  await act(async () =>
    root.render(<ReviewStageBinding {...stageProps} sourceStyles={projectedStyles} />)
  );
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(mocks.stage.mock.calls.at(-1)![0].backgroundImageUrl).toBeUndefined();

  // 2. Retrying with a valid typed PNG loads cleanly outside the active interval.
  mocks.read.mockResolvedValueOnce(validPngBlob(640, 360, 'image/png'));
  const retryButton = host.querySelector('[role="alert"] button') as HTMLButtonElement | null;
  expect(retryButton).not.toBeNull();
  await act(async () => retryButton!.click());
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(mocks.stage.mock.calls.at(-1)![0].backgroundImageUrl).toBe('blob:background');

  // 3. Ordinary base-only stage (no authored Style referencing the id) preserves unprobed loading.
  mocks.read.mockResolvedValueOnce(new Blob(['base-only']));
  await act(async () => root.render(<ReviewStageBinding {...stageProps} />));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(mocks.stage.mock.calls.at(-1)![0].backgroundImageUrl).toBe('blob:background');
});

function sessionFixture() {
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: { width: 160, height: 90, duration: 12, mimeType: 'video/webm', size: 5 },
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  mocks.commit.mockImplementation(async () => snapshot);
  return createVideoReviewSession(snapshot);
}
it('rejects duplicate import, attaches through history, and preserves the old background on failure', async () => {
  const session = sessionFixture();
  let importer!: ReturnType<typeof useReviewBackgroundImport>;
  let release!: () => void;
  const ready = new Promise<void>((done) => {
    release = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await ready;
      await args.attach('project-asset:imported');
    }
  );
  function Harness() {
    importer = useReviewBackgroundImport({
      advanced: useReviewAdvanced(session),
      session,
      allowed: () => true,
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  const file = new File(['image'], 'image.png', { type: 'image/png' });
  let first!: Promise<void>;
  await act(async () => {
    first = importer.importImage(file);
  });
  expect(importer.pending).toBe(true);
  await act(async () => importer.importImage(file));
  expect(mocks.import).toHaveBeenCalledOnce();
  await act(async () => {
    release();
    await first;
  });
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  const accepted = session.getSnapshot().document.advancedContent.background;
  expect(accepted).toMatchObject({
    enabled: true,
    type: 'image',
    assetId: 'project-asset:imported',
  });
  expect(importer.pending).toBe(false);
  mocks.import.mockRejectedValueOnce(new Error('decode'));
  await act(async () => importer.importImage(file));
  expect(importer.failed).toBe(true);
  expect(session.getSnapshot().document.advancedContent.background).toEqual(accepted);
  await session.dispose();
});

function requireSourceStyle(args: Parameters<typeof createQuickEditSourceStyle>[0]) {
  const style = createQuickEditSourceStyle(args);
  if (!style) throw new Error(`Invalid source style fixture: ${args.id}`);
  return style;
}

it('targets only the selected source style and refuses deferred attach when retargeted or deleted', async () => {
  const styleA = requireSourceStyle({
    id: 'style-a',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233ff',
        layout: { padding: 8, cornerRadius: 4 },
      },
    },
  });
  const styleB = requireSourceStyle({
    id: 'style-b',
    placement: { start: 4, end: 6, visualAnchor: anchorReviewVisualSource({ start: 4, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#445566ff',
        layout: { padding: 8, cornerRadius: 4 },
      },
    },
  });
  const initialAdvanced = createQuickEditAdvancedState();
  initialAdvanced.sourceStyles = [styleA, styleB];
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: { width: 160, height: 90, duration: 12, mimeType: 'video/webm', size: 5 },
      history: [],
      cursor: 0,
      advanced: initialAdvanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  mocks.commit.mockImplementation(async () => snapshot);
  const session = createVideoReviewSession(snapshot);
  const rolledBack = vi.fn();
  let activeStyleId: string | null = 'style-a';
  let importer!: ReturnType<typeof useReviewBackgroundImport>;
  function Harness() {
    importer = useReviewBackgroundImport({
      advanced: useReviewAdvanced(session),
      session,
      allowed: () => true,
      isTargetActive: (target) =>
        target.kind === 'base' || (target.kind === 'source-style' && target.id === activeStyleId),
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  const file = new File(['image'], 'style.png', { type: 'image/png' });

  // 1. Retarget before deferred attach settles: must reject for same-owner rollback and commit nowhere.
  let releaseRetarget!: () => void;
  const waitRetarget = new Promise<void>((done) => {
    releaseRetarget = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await waitRetarget;
      try {
        await args.attach('project-asset:retargeted');
      } catch (error) {
        rolledBack('project-asset:retargeted');
        throw error;
      }
    }
  );
  let retargetRun!: Promise<void>;
  await act(async () => {
    retargetRun = importer.importImage(file, undefined, { kind: 'source-style', id: 'style-a' });
  });
  expect(importer.pending).toBe(true);
  activeStyleId = 'style-b';
  await act(async () => {
    releaseRetarget();
    await retargetRun;
  });
  expect(rolledBack).toHaveBeenCalledWith('project-asset:retargeted');
  expect(importer.failed).toBe(true);
  expect(importer.pending).toBe(false);
  expect(session.getSnapshot().document.advancedContent.background).toEqual(
    initialAdvanced.background
  );
  expect(session.getSnapshot().document.advancedContent.sourceStyles).toEqual([styleA, styleB]);

  // 2. Delete target style before deferred attach settles: must reject and rollback without mutating peers.
  activeStyleId = 'style-a';
  let releaseDeleted!: () => void;
  const waitDeleted = new Promise<void>((done) => {
    releaseDeleted = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await waitDeleted;
      try {
        await args.attach('project-asset:deleted-target');
      } catch (error) {
        rolledBack('project-asset:deleted-target');
        throw error;
      }
    }
  );
  let deletedRun!: Promise<void>;
  await act(async () => {
    deletedRun = importer.importImage(file, undefined, { kind: 'source-style', id: 'style-a' });
  });
  expect(importer.pending).toBe(true);
  const beforeDelete = session.getSnapshot().document.advancedContent;
  await act(async () => {
    await session.commit({
      id: 'delete-style-a',
      at: 2,
      target: 'advancedContent',
      before: beforeDelete,
      after: { ...beforeDelete, sourceStyles: [styleB] },
    });
  });
  await act(async () => {
    releaseDeleted();
    await deletedRun;
  });
  expect(rolledBack).toHaveBeenCalledWith('project-asset:deleted-target');
  expect(importer.failed).toBe(true);
  expect(importer.pending).toBe(false);
  expect(session.getSnapshot().document.advancedContent.sourceStyles).toEqual([styleB]);
  expect(session.getSnapshot().document.advancedContent.background).toEqual(
    initialAdvanced.background
  );

  // 3. Active matching target commits only to style-b, leaving base background untouched.
  activeStyleId = 'style-b';
  let releaseValid!: () => void;
  const waitValid = new Promise<void>((done) => {
    releaseValid = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await waitValid;
      await args.attach('project-asset:style-b-img');
    }
  );
  let validRun!: Promise<void>;
  await act(async () => {
    validRun = importer.importImage(file, undefined, { kind: 'source-style', id: 'style-b' });
  });
  await act(async () => {
    releaseValid();
    await validRun;
  });
  expect(importer.failed).toBe(false);
  expect(importer.pending).toBe(false);
  expect(session.getSnapshot().document.advancedContent.background).toEqual(
    initialAdvanced.background
  );
  expect(
    session.getSnapshot().document.advancedContent.sourceStyles?.[0]?.background
  ).toMatchObject({
    enabled: true,
    type: 'image',
    assetId: 'project-asset:style-b-img',
  });

  // 4. Stale inactive target is refused before import starts.
  const importsBeforeStale = mocks.import.mock.calls.length;
  await act(async () =>
    importer.importImage(file, undefined, { kind: 'source-style', id: 'style-a' })
  );
  expect(mocks.import).toHaveBeenCalledTimes(importsBeforeStale);
  expect(importer.pending).toBe(false);
  expect(importer.failed).toBe(false);
  await session.dispose();
});

it('refuses background imports for a source style that inherits its background', async () => {
  const inheritingStyle = requireSourceStyle({
    id: 'style-inherit',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  });
  const customStyle = requireSourceStyle({
    id: 'style-custom',
    placement: { start: 4, end: 6, visualAnchor: anchorReviewVisualSource({ start: 4, end: 6 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 8, cornerRadius: 4 },
      },
    },
  });
  const initialAdvanced = createQuickEditAdvancedState();
  initialAdvanced.sourceStyles = [inheritingStyle, customStyle];
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: { width: 160, height: 90, duration: 12, mimeType: 'video/webm', size: 5 },
      history: [],
      cursor: 0,
      advanced: initialAdvanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  mocks.commit.mockImplementation(async () => snapshot);
  const session = createVideoReviewSession(snapshot);
  const rolledBack = vi.fn();
  let activeStyleId: string | null = 'style-inherit';
  let importer!: ReturnType<typeof useReviewBackgroundImport>;
  let advancedApi!: ReturnType<typeof useReviewAdvanced>;
  function Harness() {
    advancedApi = useReviewAdvanced(session);
    importer = useReviewBackgroundImport({
      advanced: advancedApi,
      session,
      allowed: () => true,
      isTargetActive: (target) =>
        target.kind === 'base' || (target.kind === 'source-style' && target.id === activeStyleId),
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  const file = new File(['image'], 'style.png', { type: 'image/png' });

  // 1. Direct import targeting an inheriting style is blocked before importReviewBackgroundImage starts.
  await act(async () =>
    importer.importImage(file, undefined, { kind: 'source-style', id: 'style-inherit' })
  );
  expect(mocks.import).not.toHaveBeenCalled();
  expect(importer.pending).toBe(false);
  expect(importer.failed).toBe(false);

  // 2. A committed switch to inheritance before attachment preserves the prior revision.
  activeStyleId = 'style-custom';
  let releaseCommittedInherit!: () => void;
  const waitCommittedInherit = new Promise<void>((done) => {
    releaseCommittedInherit = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await waitCommittedInherit;
      try {
        await args.attach('project-asset:stale-committed-inherit');
      } catch (error) {
        rolledBack('project-asset:stale-committed-inherit');
        throw error;
      }
    }
  );
  let committedRun!: Promise<void>;
  await act(async () => {
    committedRun = importer.importImage(file, undefined, {
      kind: 'source-style',
      id: 'style-custom',
    });
  });
  expect(importer.pending).toBe(true);
  const beforeInherit = session.getSnapshot().document.advancedContent;
  const convertedToInherit = requireSourceStyle({
    id: 'style-custom',
    placement: { start: 4, end: 6, visualAnchor: anchorReviewVisualSource({ start: 4, end: 6 }) },
    inherit: { background: true },
  });
  await act(async () => {
    await session.commit({
      id: 'switch-to-inherit',
      at: 2,
      target: 'advancedContent',
      before: beforeInherit,
      after: { ...beforeInherit, sourceStyles: [inheritingStyle, convertedToInherit] },
    });
  });
  const historyBeforeSettle = session.getSnapshot().snapshot.workspace.history.length;
  const revisionBeforeSettle = session.getSnapshot().snapshot.workspace.revision;
  await act(async () => {
    releaseCommittedInherit();
    await committedRun;
  });
  expect(rolledBack).toHaveBeenCalledWith('project-asset:stale-committed-inherit');
  expect(importer.failed).toBe(true);
  expect(importer.pending).toBe(false);
  expect(activeStyleId).toBe('style-custom');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(historyBeforeSettle);
  expect(session.getSnapshot().snapshot.workspace.revision).toBe(revisionBeforeSettle);
  expect(session.getSnapshot().document.advancedContent.sourceStyles).toEqual([
    inheritingStyle,
    convertedToInherit,
  ]);
  expect(session.getSnapshot().document.advancedContent.background).toEqual(
    initialAdvanced.background
  );

  // 3. An unflushed switch to inheritance also refuses the attachment.
  const beforeRestore = session.getSnapshot().document.advancedContent;
  await act(async () => {
    await session.commit({
      id: 'restore-custom',
      at: 3,
      target: 'advancedContent',
      before: beforeRestore,
      after: { ...beforeRestore, sourceStyles: [inheritingStyle, customStyle] },
    });
  });
  let releaseDraftInherit!: () => void;
  const waitDraftInherit = new Promise<void>((done) => {
    releaseDraftInherit = done;
  });
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await waitDraftInherit;
      try {
        await args.attach('project-asset:stale-draft-inherit');
      } catch (error) {
        rolledBack('project-asset:stale-draft-inherit');
        throw error;
      }
    }
  );
  let draftRun!: Promise<void>;
  await act(async () => {
    draftRun = importer.importImage(file, undefined, {
      kind: 'source-style',
      id: 'style-custom',
    });
  });
  expect(importer.pending).toBe(true);
  await act(async () => {
    advancedApi.setSourceStyles(
      (styles) => styles.map((item) => (item.id === 'style-custom' ? convertedToInherit : item)),
      true
    );
  });
  const historyBeforeDraftSettle = session.getSnapshot().snapshot.workspace.history.length;
  await act(async () => {
    releaseDraftInherit();
    await draftRun;
  });
  expect(rolledBack).toHaveBeenCalledWith('project-asset:stale-draft-inherit');
  expect(importer.failed).toBe(true);
  expect(importer.pending).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(historyBeforeDraftSettle);
  expect(session.getSnapshot().document.advancedContent.sourceStyles).toEqual([
    inheritingStyle,
    customStyle,
  ]);
  await session.dispose();
});
