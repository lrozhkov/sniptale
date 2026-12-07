// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from 'vitest';

import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import {
  createProject as createPlacedProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { createVideoPreviewExactFrameCache } from './exact-frame-cache';

const mocks = vi.hoisted(() => ({
  begin: vi.fn(),
  canEncode: vi.fn(),
  commit: vi.fn(),
  createMaterializer: vi.fn(),
  encode: vi.fn(),
  load: vi.fn(),
  segmentPlan: vi.fn(),
}));

vi.mock('../../../composition/persistence/video-preview-cache', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../composition/persistence/video-preview-cache')
  >()),
  beginVideoPreviewCacheJob: mocks.begin,
  cleanupVideoPreviewCache: vi.fn(() => Promise.resolve({ removedCount: 0 })),
  commitVideoPreviewCacheRecord: mocks.commit,
  loadVideoPreviewCacheRecord: mocks.load,
  touchVideoPreviewCacheRecord: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('./encode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./encode')>()),
  canEncodePersistentVideoPreview: mocks.canEncode,
  encodePersistentVideoPreview: mocks.encode,
}));

vi.mock('./materializer', async (importOriginal) => {
  const original = await importOriginal<typeof import('./materializer')>();
  const { resolveVideoCompositionFrame } =
    await import('../../../features/video/composition/timeline/frame');
  return {
    ...original,
    createVideoPreviewFrameMaterializer: (
      params: Parameters<typeof original.createVideoPreviewFrameMaterializer>[0]
    ) => {
      const materializer = mocks.createMaterializer(params);
      return {
        ...materializer,
        renderFrameWithPresentation: async (
          time: number,
          signal: AbortSignal,
          camera?: import('../../../features/video/composition/types').VideoCompositionCameraState
        ) => ({
          canvas: await materializer.renderFrame(time, signal),
          presentation: {
            camera: camera ?? resolveVideoCompositionFrame(params.project, time).camera,
            time,
          },
        }),
      };
    },
  };
});

vi.mock('./revision', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./revision')>()),
  createVideoPreviewRenderRevision: vi.fn(() => Promise.resolve(`sha256:${'a'.repeat(64)}`)),
}));

vi.mock('./segments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./segments')>()),
  createVideoPreviewCacheSegmentPlan: mocks.segmentPlan,
}));

import { buildVideoPreviewCache } from './runtime';

function createProject() {
  return { ...createEmptyVideoProject('Resumable', 2560, 1440), duration: 4, fps: 10 };
}

function configureTwoSegments(): void {
  mocks.segmentPlan.mockResolvedValue([
    { endFrame: 20, fingerprint: `sha256:${'b'.repeat(64)}`, index: 0, startFrame: 0 },
    { endFrame: 41, fingerprint: `sha256:${'c'.repeat(64)}`, index: 1, startFrame: 20 },
  ]);
}

function build(project: ReturnType<typeof createProject>) {
  return buildVideoPreviewCache({
    assetUrls: {},
    cache: createVideoPreviewExactFrameCache(1024),
    onProgress: vi.fn(),
    ownerDocument: document,
    playbackRange: null,
    project,
    rasterSize: { height: 1440, width: 2560 },
    signal: new AbortController().signal,
  });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.begin.mockResolvedValue({
    databaseInstanceId: crypto.randomUUID(),
    jobId: crypto.randomUUID(),
  });
  mocks.canEncode.mockResolvedValue(true);
  mocks.commit.mockResolvedValue(undefined);
  mocks.createMaterializer.mockReturnValue({
    canvas: document.createElement('canvas'),
    dispose: vi.fn(),
    renderFrame: vi.fn(),
  });
  vi.stubGlobal('MediaSource', { isTypeSupported: vi.fn(() => true) });
  configureTwoSegments();
});

it('commits each completed persistent segment before a later segment is paused', async () => {
  const firstBlob = new Blob(['first'], { type: 'video/mp4' });
  mocks.load.mockResolvedValue(null);
  mocks.encode
    .mockResolvedValueOnce({ blob: firstBlob, codec: 'avc1.640033' })
    .mockRejectedValueOnce(new DOMException('paused', 'AbortError'));

  await expect(build(createProject())).rejects.toThrow('paused');

  expect(mocks.commit).toHaveBeenCalledOnce();
  expect(mocks.commit.mock.calls[0]?.[1]).toMatchObject({
    codec: 'avc1.640033',
    segments: [{ blob: firstBlob, index: 0 }],
  });
});

it('rebuilds restored segments when the current encoder reports another codec identity', async () => {
  const project = createProject();
  const rebuiltFirst = new Blob(['rebuilt-first'], { type: 'video/mp4' });
  const rebuiltSecond = new Blob(['rebuilt-second'], { type: 'video/mp4' });
  mocks.load.mockResolvedValue({
    codec: 'avc1.42E01E',
    fps: 10,
    height: 1440,
    projectId: project.id,
    range: { endFrame: 41, startFrame: 0 },
    segments: [
      {
        blob: new Blob(['old'], { type: 'video/mp4' }),
        endFrame: 20,
        fingerprint: `sha256:${'b'.repeat(64)}`,
        index: 0,
        startFrame: 0,
      },
    ],
    width: 2560,
  });
  mocks.encode
    .mockResolvedValueOnce({ blob: new Blob(['mismatch']), codec: 'avc1.640033' })
    .mockResolvedValueOnce({ blob: rebuiltFirst, codec: 'avc1.640033' })
    .mockResolvedValueOnce({ blob: rebuiltSecond, codec: 'avc1.640033' });

  const result = await build(project);

  expect(mocks.encode).toHaveBeenCalledTimes(3);
  expect(result.cachedVideo).toMatchObject({
    codec: 'avc1.640033',
    segments: [rebuiltFirst, rebuiltSecond],
  });
});

it('replaces a complete segment from the former trim sampler and reuses the rebuilt picture', async () => {
  const duration = 1.7 - 0.58;
  const project = createPlacedProject([
    createVideoClip({
      sourceStart: 0.58,
      sourceDuration: duration,
      duration: 34 / 30,
      playbackWindow: { offset: 0, holdAt: duration },
    }),
  ]);
  project.duration = 34 / 30;
  const segments = await vi.importActual<typeof import('./segments')>('./segments');
  mocks.segmentPlan.mockImplementation(segments.createVideoPreviewCacheSegmentPlan);
  const revision = await vi.importActual<typeof import('./revision')>('./revision');
  const excludedPicture = new Blob(['excluded blue PTS 1.700'], { type: 'video/mp4' });
  const retainedPicture = new Blob(['last green PTS 1.600'], { type: 'video/mp4' });
  const range = { startFrame: 0, endFrame: 35 };
  // Recorded on the previous sampler for this same project, frame range and cadence.
  const legacyFingerprint =
    'sha256:48121f46771d8db3ee7b5beaacead5417011e6b770784f97780838408be59fa8';
  const codec = 'avc1.42E01E';
  mocks.load.mockResolvedValue({
    codec,
    fps: project.fps,
    height: 1440,
    width: 2560,
    projectId: project.id,
    mimeType: 'video/mp4',
    range,
    segments: [{ ...range, index: 0, fingerprint: legacyFingerprint, blob: excludedPicture }],
  });
  mocks.encode.mockResolvedValue({ blob: retainedPicture, codec });

  expect((await build(project)).cachedVideo?.segments[0]).toBe(retainedPicture);
  expect(mocks.commit).toHaveBeenCalled();
  await expect(revision.createVideoPreviewRenderRevision(project)).resolves.not.toBe(
    'sha256:f14249ce67d922612c5ea15cd092334a8153e1e8cc4203555bf081f16fa0def9'
  );
  mocks.load.mockResolvedValue(mocks.commit.mock.lastCall![1]);
  expect((await build(project)).cachedVideo?.segments[0]).toBe(retainedPicture);
  expect(mocks.encode).toHaveBeenCalledOnce();
  expect(mocks.begin).toHaveBeenCalledOnce();
});
