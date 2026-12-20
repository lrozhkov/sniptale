// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'ru'));
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { createVideoProjectCursorTrack } from '../../features/video/project/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { exportReviewReport } from './report-actions';
import type { LoadedReview } from './use-session';

const mocks = vi.hoisted(() => ({ download: vi.fn(), locale: 'en' as 'en' | 'ru' }));
vi.mock('../../platform/media-utils/blob-download', () => ({
  downloadGalleryBlob: mocks.download,
}));
vi.mock('../../workflows/file-naming/index', () => ({
  createOutputFilename: vi.fn(async () => 'clip.sniptale-video-review.md'),
}));
vi.mock('../../platform/i18n', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../platform/i18n')>();
  return {
    ...original,
    translate: (key: Parameters<typeof original.translate>[0]) =>
      original.translate(key, mocks.locale),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function resource(): LoadedReview {
  const source = { duration: 4, width: 320, height: 180, size: 5, mimeType: 'video/webm' };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'private',
      formatVersion: 1 as const,
      source,
      revision: 1,
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      history: [],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  return {
    source,
    snapshot,
    file: new File(['video'], 'clip.webm'),
    filename: 'clip.webm',
    url: 'blob:original',
    session: createVideoReviewSession(snapshot),
    telemetry: {
      recordingId: 'r',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      actionEvents: [],
      signals: [],
      cursorTrack: {
        ...createVideoProjectCursorTrack('embedded-fallback'),
        samples: [{ id: 'sample', time: 1, x: 73, y: 19, visible: true }],
      },
    },
  };
}
for (const locale of ['ru', 'en'] as const)
  it(`copies and downloads one summary of the same committed revision in ${locale}`, async () => {
    mocks.locale = locale;
    vi.stubGlobal('Blob', NodeBlob);
    const clipboard = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboard },
    });
    const loaded = resource();
    const before = JSON.stringify(loaded.telemetry);
    await exportReviewReport(loaded, 'copy');
    await exportReviewReport(loaded, 'download');
    const report = clipboard.mock.calls[0]![0];
    expect(await mocks.download.mock.calls[0]![0].text()).toBe(report);
    expect(report).toContain(
      locale === 'ru'
        ? 'Траектория в отчёт не включена.'
        : 'The trajectory is omitted from this report.'
    );
    expect(report).toContain('"schemaVersion": "sniptale.video-review.v2"');
    expect(report).not.toContain('"samples"');
    expect(JSON.stringify(loaded.telemetry)).toBe(before);
  });
it('waits for the pending autosave revision and refuses a partial report on publication failure', async () => {
  const loaded = resource();
  const gate = Promise.withResolvers<void>();
  const clipboard = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboard },
  });
  const state = loaded.session.getSnapshot();
  const snapshot = structuredClone(state.snapshot);
  const read = vi.spyOn(loaded.session, 'getSnapshot').mockReturnValue({ ...state, snapshot });
  const flush = vi.spyOn(loaded.session, 'flush').mockImplementation(async () => {
    await gate.promise;
    snapshot.workspace.revision = 7;
  });
  flush.mockRejectedValueOnce(new Error('save-failed'));
  await expect(exportReviewReport(loaded, 'copy')).rejects.toThrow('save-failed');
  expect(clipboard).not.toHaveBeenCalled();
  const copy = exportReviewReport(loaded, 'copy');
  expect(read).not.toHaveBeenCalled();
  gate.resolve();
  await copy;
  expect(clipboard.mock.calls[0]![0]).toContain('"revision": 7');
  await loaded.session.dispose();
});

it('propagates clipboard refusal without a full-data or download fallback', async () => {
  mocks.locale = 'en';
  const refusal = new Error('clipboard refused');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn(async () => {
        throw refusal;
      }),
    },
  });
  await expect(exportReviewReport(resource(), 'copy')).rejects.toBe(refusal);
  expect(mocks.download).not.toHaveBeenCalled();
});

it('copies and saves original identities together and refuses partial reports', async () => {
  vi.stubGlobal('Blob', NodeBlob);
  const clipboard = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboard },
  });
  const loaded = resource();
  const initial = sequenceFixture();
  const a = initial.sources[0]!;
  const b = { ...a, id: 'B', duration: 4, mediaId: 'media-B', assetId: 'private-b' };
  const sequence = editSequence(
    initial,
    { kind: 'insert', newTrack: false, trackId: 'screen', source: b, time: 6, ripple: true },
    () => crypto.randomUUID()
  );
  const advanced = createQuickEditAdvancedState();
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:quick-project:demo',
      sourceAssetId: a.assetId,
      source: a,
      formatVersion: 5,
      revision: 1,
      cursor: 0,
      history: [],
      project: {
        name: 'Timeline',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      baseline: {
        sequence,
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const release = vi.fn();
  let unavailable = false;
  const read = vi.fn(async (key: string) => {
    if (unavailable && key === 'B') throw new Error('material-unavailable');
    return {
      source: key === 'A' ? a : b,
      url: 'blob:' + key,
      file: new File([], key + '.webm'),
      index: async () => {
        throw new Error('unexpected index read');
      },
      history: async () => ({
        historyProject: null,
        telemetry: key === 'A' ? loaded.telemetry : null,
      }),
    };
  });
  const sequenceMedia = {
    bind: () => ({ generation: 1, release, read }),
    prepareInsert: async () => a,
    dispose: async () => {},
  };
  const owner = { ...loaded, session, sequenceMedia };
  await exportReviewReport(owner, 'copy');
  await exportReviewReport(owner, 'download');
  const report = clipboard.mock.calls[0]![0];
  expect(await mocks.download.mock.calls[0]![0].text()).toBe(report);
  expect(report).toContain('"filename": "B.webm"');
  expect(report).not.toContain('media-B');
  expect(report).not.toContain('private-b');
  expect(read.mock.calls.map(([id]) => id)).toEqual(['A', 'B', 'A', 'B']);
  unavailable = true;
  await expect(exportReviewReport(owner, 'download')).rejects.toThrow('material-unavailable');
  expect(mocks.download).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(3);
  await session.dispose();
});
