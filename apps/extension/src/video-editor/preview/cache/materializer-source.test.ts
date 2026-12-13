// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as framePlan from '../../../workflows/video/native-composition/frame-plan';
import type { PreviewSceneRenderInput } from '../stage/scene/types';
import type { PreviewSourceProvider } from '../../../workflows/video/preview-source';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { resolveVideoCompositionFrame } from '../../../features/video/composition/timeline/frame';
import { createVideoPreviewFrameMaterializer } from './materializer';

const io = vi.hoisted(() => ({
  create: vi.fn(),
  render: vi.fn(),
}));
vi.mock('../../../workflows/video/preview-source', async (original) => ({
  ...(await original<typeof import('../../../workflows/video/preview-source')>()),
  createPreviewSourceProvider: io.create,
}));
vi.mock('../../../workflows/video/native-composition/render-scene', () => ({
  renderNativeCompositionScene: io.render,
}));
vi.mock('../../../workflows/video-review/recording-events', () => ({
  createRecordingEventsRenderer: () => ({
    prepare: async (project: PreviewSceneRenderInput['project']) => ({
      ...project,
      name: 'Hydrated source',
    }),
    clear() {},
  }),
}));

class SourceFrame {
  timestamp = 1_250_000;
  duration = 33333;
  displayWidth = 640;
  displayHeight = 360;
  close = vi.fn();
  clone() {
    return new SourceFrame();
  }
}
function fixture(renderer: 'gpu' | 'legacy' = 'gpu', sourceDiscontinuity?: boolean) {
  vi.stubGlobal('VideoFrame', SourceFrame);
  vi.stubGlobal('VideoDecoder', class {});
  const clip = createVideoClip({
    id: 'source',
    assetId: 'asset',
    startTime: 0,
    duration: 5,
    sourceDuration: 5,
  });
  const project = createProject([clip]);
  const frames: SourceFrame[] = [];
  const release = vi.fn();
  const provider: PreviewSourceProvider = {
    acquire: vi.fn<PreviewSourceProvider['acquire']>(async (demands) => ({
      bindings: new Map(
        demands.map((demand) => [
          demand.id,
          {
            source: {
              sourceWidth: 640,
              sourceHeight: 360,
              orientation: { rotation: 90 as const, flip: true },
              draw: vi.fn(),
              toVideoFrame: () => {
                const frame = new SourceFrame();
                frames.push(frame);
                return frame as unknown as VideoFrame;
              },
            },
            timestamp: 1.25,
            nextTimestamp: 1.283333,
            target: demand.time,
            url: demand.url,
          },
        ])
      ),
      release,
    })),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  io.create.mockReturnValue(provider);
  const owner = createVideoPreviewFrameMaterializer({
    assetUrls: { asset: 'blob:bound-source' },
    ownerDocument: document,
    project,
    rasterSize: { width: 320, height: 180 },
    previewRenderer: renderer,
    ...(sourceDiscontinuity === undefined ? {} : { sourceDiscontinuity }),
  });
  return { owner, project, provider, release, frames };
}
beforeEach(() => {
  vi.clearAllMocks();
  io.render.mockImplementation(async (input: PreviewSceneRenderInput) => ({
    time: input.currentTime,
    camera:
      input.cameraOverride ?? resolveVideoCompositionFrame(input.project, input.currentTime).camera,
    renderer: { backend: 'gpu' },
  }));
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const node = create(tag, options);
    if (tag === 'video')
      Object.defineProperties(node, {
        readyState: { value: 4 },
        seeking: { value: false },
        pause: { value: vi.fn() },
        load: { value: vi.fn() },
      });
    return node;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('renders canonical PTS and orientation with the requested camera instead of HTML capture', async () => {
  const f = fixture();
  const camera = { ...resolveVideoCompositionFrame(f.project, 1.26).camera, scale: 1.75 };
  io.render.mockImplementationOnce(async (input: PreviewSceneRenderInput) => {
    expect(input.project.name).toBe('Hydrated source');
    expect(input.preparedFrame?.sourcePresentation.get('source')).toEqual({
      timestampUs: 1_250_000,
      durationUs: 33333,
    });
    expect(input.preparedFrame?.passes.overlayFrame.camera).toBe(camera);
    expect(input.decodedVideoFrames?.get('source')?.orientation).toEqual({
      rotation: 90,
      flip: true,
    });
    expect(input.cameraOverride).toBe(camera);
    expect(input.videoRefs.current).toEqual({});
    return { time: input.currentTime, camera, renderer: { backend: 'gpu' } };
  });
  try {
    const result = await f.owner.renderFrameWithPresentation(
      1.26,
      new AbortController().signal,
      camera
    );
    expect(result.presentation.camera).toBe(camera);
    expect(f.provider.retainSources).toHaveBeenCalledWith(new Set(['blob:bound-source']));
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.frames[0]!.close).toHaveBeenCalledOnce();
    expect(document.querySelector('video')).toBeNull();
  } finally {
    f.owner.dispose();
  }
  expect(f.provider.dispose).toHaveBeenCalledOnce();
});

it.each([
  ['gpu', 'complete'],
  ['gpu', 'abort'],
  ['gpu', 'dispose'],
  ['legacy', 'complete'],
  ['legacy', 'abort'],
  ['legacy', 'dispose'],
] as const)(
  'retains %s source preparation through pending completion on %s',
  async (renderer, operation) => {
    const f = fixture(renderer);
    const controller = new AbortController();
    const fence = Promise.withResolvers<void>();
    io.render.mockImplementationOnce(async (input: PreviewSceneRenderInput) => {
      expect(input.preparedFrame).toBeDefined();
      await fence.promise;
      return {
        time: input.currentTime,
        camera: resolveVideoCompositionFrame(input.project, input.currentTime).camera,
      };
    });
    const pending = f.owner.renderFrameWithPresentation(1.26, controller.signal);
    await vi.waitFor(() => expect(io.render).toHaveBeenCalledOnce());
    if (operation === 'abort') controller.abort();
    if (operation === 'dispose') f.owner.dispose();
    expect(f.release).not.toHaveBeenCalled();
    expect(f.frames[0]!.close).not.toHaveBeenCalled();
    fence.resolve();
    if (operation === 'complete') await pending;
    else await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.frames[0]!.close).toHaveBeenCalledOnce();
    f.owner.dispose();
    expect(f.provider.dispose).toHaveBeenCalledOnce();
  }
);

it.each(['gpu', 'legacy'] as const)(
  'allows %s HTML only after provider unsupported',
  async (renderer) => {
    const f = fixture(renderer);
    vi.mocked(f.provider.acquire).mockResolvedValueOnce(null);
    try {
      await f.owner.renderFrameWithPresentation(0, new AbortController().signal);
      expect(f.provider.acquire).toHaveBeenCalledOnce();
      expect(f.provider.acquire).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(AbortSignal),
        expect.objectContaining({ outputTime: 0 })
      );
      expect(io.render.mock.calls[0]![0].preparedFrame).toBeUndefined();
      expect(io.render.mock.calls[0]![0].videoRefs.current.source).toBeInstanceOf(HTMLVideoElement);
      expect(f.release).not.toHaveBeenCalled();
    } finally {
      f.owner.dispose();
    }
  }
);

it.each(['gpu', 'legacy'] as const)(
  'propagates %s decode failure without HTML capture',
  async (renderer) => {
    const f = fixture(renderer);
    vi.mocked(f.provider.acquire).mockRejectedValueOnce(new Error('decoded source unavailable'));
    try {
      await expect(
        f.owner.renderFrameWithPresentation(0, new AbortController().signal)
      ).rejects.toThrow('decoded source unavailable');
      expect(io.render).not.toHaveBeenCalled();
      expect(document.querySelector('video')).toBeNull();
    } finally {
      f.owner.dispose();
    }
  }
);

it('rejects undefined preparation without an actual unsupported source result', async () => {
  const f = fixture();
  vi.spyOn(framePlan, 'prepareNativePreviewSceneFrame').mockResolvedValueOnce(undefined);
  try {
    await expect(
      f.owner.renderFrameWithPresentation(0, new AbortController().signal)
    ).rejects.toThrow('Preview source preparation is unavailable');
    expect(io.render).not.toHaveBeenCalled();
    expect(document.querySelector('video')).toBeNull();
  } finally {
    f.owner.dispose();
  }
});

it('prepares Standard canonical sources without HTML capture or GPU isolation', async () => {
  const f = fixture('legacy');
  try {
    await f.owner.renderFrameWithPresentation(1.26, new AbortController().signal);
    expect(io.create).toHaveBeenCalledOnce();
    const input = io.render.mock.calls[0]![0];
    expect(input.previewRenderer).toBe('legacy');
    expect(input.gpuPreview).toBeUndefined();
    expect(input.videoRefs.current).toEqual({});
    expect(input.preparedFrame?.sourcePresentation.get('source')?.timestampUs).toBe(1_250_000);
    expect(input.preparedFrame?.gpuIsolated).toBe(false);
    expect(f.release).toHaveBeenCalledOnce();
  } finally {
    f.owner.dispose();
  }
});

it('releases a source lease arriving after materializer disposal before rendering', async () => {
  const f = fixture();
  const acquired = Promise.withResolvers<Awaited<ReturnType<PreviewSourceProvider['acquire']>>>();
  const lateRelease = vi.fn();
  vi.mocked(f.provider.acquire).mockReturnValueOnce(acquired.promise);
  const pending = f.owner.renderFrameWithPresentation(1.26, new AbortController().signal);
  await vi.waitFor(() => expect(f.provider.acquire).toHaveBeenCalledOnce());
  f.owner.dispose();
  expect(f.provider.dispose).toHaveBeenCalledOnce();
  acquired.resolve({ bindings: new Map(), release: lateRelease });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(lateRelease).toHaveBeenCalledOnce();
  expect(io.render).not.toHaveBeenCalled();
  expect(f.frames).toHaveLength(0);
});

it('releases prepared sources after a render failure without replacing them with HTML video', async () => {
  const f = fixture();
  io.render.mockRejectedValueOnce(new Error('GPU render failed'));
  try {
    await expect(
      f.owner.renderFrameWithPresentation(1.26, new AbortController().signal)
    ).rejects.toThrow('GPU render failed');
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.frames[0]!.close).toHaveBeenCalledOnce();
    expect(document.querySelector('video')).toBeNull();
  } finally {
    f.owner.dispose();
  }
});

it('retains one provider and actual asset bindings across supported composition updates', async () => {
  const f = fixture();
  try {
    await f.owner.renderFrameWithPresentation(1.26, new AbortController().signal);
    expect(f.owner.updateProject({ ...f.project, name: 'Changed authored composition' })).toBe(
      true
    );
    await f.owner.renderFrameWithPresentation(1.27, new AbortController().signal);
    expect(io.create).toHaveBeenCalledOnce();
    expect(f.provider.retainSources).toHaveBeenNthCalledWith(2, new Set(['blob:bound-source']));
    expect(f.provider.dispose).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledTimes(2);
    expect(f.frames.every((frame) => frame.close.mock.calls.length === 1)).toBe(true);
  } finally {
    f.owner.dispose();
  }
  expect(f.provider.dispose).toHaveBeenCalledOnce();
});

it.each(['gpu', 'legacy'] as const)(
  'uses shared ordinary source preparation for a %s playback window',
  async (renderer) => {
    const f = fixture(renderer);
    const clip = f.project.clips[0]!;
    if (clip.type !== 'VIDEO') throw new Error('Expected video');
    clip.playbackWindow = { offset: 0 };
    try {
      await f.owner.renderFrameWithPresentation(1.26, new AbortController().signal);
      expect(f.provider.acquire).toHaveBeenCalledOnce();
      expect(io.render.mock.lastCall![0].preparedFrame?.sourceFrames).toBeDefined();
      expect(f.release).toHaveBeenCalledOnce();
    } finally {
      f.owner.dispose();
    }
  }
);

it('does not replace a real ordinary playback-window source failure with a retained endpoint', async () => {
  const f = fixture();
  const clip = f.project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.playbackWindow = { offset: 0 };
  const failure = new Error('ordinary leading gap is too large');
  vi.mocked(f.provider.acquire).mockRejectedValueOnce(failure);
  try {
    await expect(f.owner.renderFrameWithPresentation(0, new AbortController().signal)).rejects.toBe(
      failure
    );
    expect(io.render).not.toHaveBeenCalled();
  } finally {
    f.owner.dispose();
  }
});

it('retains sequential export source acquisition while random preview keeps explicit discontinuity', async () => {
  for (const discontinuity of [false, true]) {
    const f = fixture('gpu', discontinuity);
    try {
      await f.owner.renderFrame(1.26, new AbortController().signal);
      await f.owner.renderFrame(1.27, new AbortController().signal);
      const modes = vi
        .mocked(f.provider.acquire)
        .mock.calls.map(([, , options]) => options?.discontinuity);
      expect(modes).toEqual([discontinuity, discontinuity]);
      expect(f.release).toHaveBeenCalledTimes(2);
    } finally {
      f.owner.dispose();
    }
  }
});

function mountedCutFixture(withOverlap = false) {
  const f = fixture('legacy');
  f.owner.dispose();
  const project = {
    ...f.project,
    clips: [
      createVideoClip({ id: 'left', assetId: 'asset', duration: 1, sourceDuration: 5 }),
      createVideoClip({
        id: 'right',
        assetId: 'asset',
        startTime: 1,
        sourceStart: 2,
        duration: 2,
        sourceDuration: 5,
      }),
    ],
    duration: 3,
    compositionJoins: [
      {
        id: 'cut',
        clipId: 'left',
        edge: 'end' as const,
        sampling: 'cut' as const,
        transition: { type: 'dissolve' as const, before: 0.25, after: 0.25 },
      },
    ],
  };
  if (withOverlap) {
    const track = project.tracks.find(({ id }) => id === 'track-video')!;
    project.tracks = [...project.tracks, { ...track, id: 'overlap-track', order: 3 }];
    project.clips.push(
      createVideoClip({
        id: 'overlay',
        trackId: 'overlap-track',
        assetId: 'asset',
        startTime: 0,
        sourceStart: 10,
        duration: 3,
        sourceDuration: 3,
      })
    );
  }
  const assetUrls = { asset: 'blob:bound-source' };
  const owner = createVideoPreviewFrameMaterializer({
    project,
    assetUrls,
    ownerDocument: document,
    rasterSize: { width: 320, height: 180 },
    previewRenderer: 'legacy',
  });
  const controller = new AbortController();
  const input: PreviewSceneRenderInput = {
    project,
    assetUrls,
    previewRenderer: 'legacy',
    isPlaybackFrame: true,
    currentTime: 0.9,
    signal: controller.signal,
    canvas: owner.canvas,
    stage: owner.canvas.parentElement as HTMLDivElement,
    imageBank: {},
    videoRefs: { current: {} },
    sourceRuntime: { selected: true, acquire: f.provider.acquire },
  };
  return { ...f, owner, project, input, controller };
}

it('captures both sides of the output under one first-use deadline before drawing either side', async () => {
  const f = mountedCutFixture();
  const next = Promise.withResolvers<Awaited<ReturnType<PreviewSourceProvider['acquire']>>>();
  try {
    const captured = await f.owner.prepareFrame(f.input);
    expect(captured).toBeDefined();
    expect(io.render).not.toHaveBeenCalled();
    const [demands, , options] = vi.mocked(f.provider.acquire).mock.calls[0]!;
    expect(options).toMatchObject({ outputTime: 0.9, discontinuity: false });
    expect(
      demands.map(({ cursor, time, rangeFallback }) => ({ cursor, time, rangeFallback }))
    ).toEqual([
      { cursor: 'clip:left', time: 0.9, rangeFallback: 'last' },
      { cursor: 'clip:right', time: 2, rangeFallback: 'first' },
    ]);
    vi.mocked(f.provider.acquire).mockReturnValueOnce(next.promise);
    const later = { ...f.input, currentTime: 1.1 };
    const pending = f.owner.prepareFrame(later);
    await vi.waitFor(() => expect(f.provider.acquire).toHaveBeenCalledTimes(2));
    const drawn = await captured!.draw(f.input, f.controller.signal);
    expect(drawn.presentation.time).toBe(0.9);
    expect(io.render.mock.calls.map(([scene]) => [scene.currentTime, scene.project.name])).toEqual([
      [0.9, 'Hydrated source'],
      [1, 'Hydrated source'],
    ]);
    expect(io.render.mock.calls.every(([scene]) => scene.preparedFrame.sourceFrames)).toBe(true);
    expect(f.provider.acquire).toHaveBeenCalledTimes(2);
    expect(f.release).not.toHaveBeenCalled();
    captured!.release();
    captured!.release();
    expect(f.release).toHaveBeenCalledOnce();
    next.resolve(null);
    expect(await pending).toBeUndefined();
    expect(io.create).not.toHaveBeenCalled();
  } finally {
    next.resolve(null);
    f.owner.dispose();
  }
});

it('retires captured pixels once and refuses a cut after a project revision or source cancellation', async () => {
  const f = mountedCutFixture();
  try {
    const captured = await f.owner.prepareFrame(f.input);
    expect(f.owner.updateProject({ ...f.project, name: 'edited composition' })).toBe(true);
    await expect(captured!.draw(f.input, f.controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(io.render).not.toHaveBeenCalled();
    captured!.release();
    expect(f.release).toHaveBeenCalledOnce();
    const delayed = Promise.withResolvers<Awaited<ReturnType<PreviewSourceProvider['acquire']>>>();
    const lateRelease = vi.fn();
    vi.mocked(f.provider.acquire).mockReturnValueOnce(delayed.promise);
    const input = { ...f.input, project: f.project };
    expect(f.owner.updateProject(input.project)).toBe(true);
    const pending = f.owner.prepareFrame(input);
    await vi.waitFor(() => expect(f.provider.acquire).toHaveBeenCalledTimes(2));
    f.controller.abort();
    delayed.resolve({ bindings: new Map(), release: lateRelease });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(lateRelease).toHaveBeenCalledOnce();
    expect(io.render).not.toHaveBeenCalled();
  } finally {
    f.owner.dispose();
  }
});

it('advances a clip under a cut without moving its independently held read position', async () => {
  const f = mountedCutFixture(true);
  try {
    for (const currentTime of [0.88, 0.9, 0.92]) {
      const prepared = await f.owner.prepareFrame({ ...f.input, currentTime });
      expect(prepared).toBeDefined();
      prepared!.release();
    }
    const selected = vi.mocked(f.provider.acquire).mock.calls.map(([demands]) => {
      const views = demands.filter(({ time }) => time >= 10);
      expect(views).toHaveLength(2);
      const moving = views.find(({ time }) => time < 11)!;
      const fixed = views.find(({ time }) => time === 11)!;
      expect(moving.cursor).not.toBe(fixed.cursor);
      return [moving.cursor, fixed.cursor];
    });
    expect(selected[1]).toEqual(selected[0]);
    expect(selected[2]).toEqual(selected[0]);
  } finally {
    f.owner.dispose();
  }
});

it('draws one current scene for a video-only cut, leaving the overlay on its own sample', async () => {
  const f = mountedCutFixture(true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    setTransform: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  try {
    const project = {
      ...f.project,
      clips: f.project.clips.map((clip) => ({ ...clip, sourceInstanceId: 'original' })),
      compositionJoins: [{ ...f.project.compositionJoins[0]!, scope: 'video' as const }],
    };
    expect(f.owner.updateProject(project)).toBe(true);
    for (const currentTime of [0.9, 1.1]) {
      const input = { ...f.input, project, currentTime };
      const prepared = await f.owner.prepareFrame(input);
      try {
        await prepared!.draw(input, f.controller.signal);
        const scene: PreviewSceneRenderInput = io.render.mock.calls.at(-1)![0];
        expect(scene.currentTime).toBe(currentTime);
        const active = scene.preparedFrame!.sourceFrames!.nominal.get(
          currentTime < 1 ? 'left' : 'right'
        );
        expect(active).toBeDefined();
        expect(active!.orientation).toBeUndefined();
        expect(
          [...scene.preparedFrame!.sourceFrames!.bindings.values()].some(
            (binding) => binding.source === active
          )
        ).toBe(true);
        expect(scene.decodedVideoFrames!.get('overlay')?.orientation).toEqual({
          rotation: 90,
          flip: true,
        });
      } finally {
        prepared?.release();
      }
    }
    expect(io.render).toHaveBeenCalledTimes(2);
    expect(f.release).toHaveBeenCalledTimes(2);
  } finally {
    f.owner.dispose();
  }
});

it('renders two style endpoints with one lease and one current clock', async () => {
  const f = mountedCutFixture();
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    return {
      canvas: this,
      save: vi.fn(),
      restore: vi.fn(),
      drawImage,
      clearRect: vi.fn(),
      setTransform: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
  try {
    const project = {
      ...f.project,
      compositionJoins: [],
      clips: f.project.clips.map((clip) => ({
        ...clip,
        sourceStyles: [
          {
            id: 'style',
            start: 0,
            end: 1,
            enter: { type: 'dissolve' as const, duration: 1 },
            background: {
              fill: { kind: 'solid' as const, color: '#ffee99' },
              layout: { padding: 8, windowCornerRadius: 4 },
            },
          },
        ],
      })),
    };
    expect(f.owner.updateProject(project)).toBe(true);
    const input = { ...f.input, project, currentTime: 0.5 };
    const captured = await f.owner.prepareFrame(input);
    try {
      await captured!.draw(input, f.controller.signal);
      expect(io.render).toHaveBeenCalledTimes(2);
      const scenes = io.render.mock.calls.map(([scene]) => scene as PreviewSceneRenderInput);
      expect(scenes.map((scene) => scene.currentTime)).toEqual([0.5, 0.5]);
      expect(scenes[0]!.project.sceneBackground).not.toEqual({ kind: 'solid', color: '#ffee99' });
      expect(scenes[1]!.project.sceneBackground).toEqual({ kind: 'solid', color: '#ffee99' });
      expect(drawImage).toHaveBeenCalledTimes(2);
      expect(f.provider.acquire).toHaveBeenCalledOnce();
      expect(vi.mocked(f.provider.acquire).mock.calls[0]![0]).toHaveLength(1);
      expect(f.release).not.toHaveBeenCalled();
    } finally {
      captured?.release();
    }
    expect(f.release).toHaveBeenCalledOnce();
  } finally {
    f.owner.dispose();
  }
});
