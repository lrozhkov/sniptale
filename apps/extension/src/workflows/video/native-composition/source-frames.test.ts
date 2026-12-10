// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { createVideoProjectMotionRegion } from '../../../features/video/project/motion';
import { bindMotionRegionToClip } from '../../../features/video/project/motion/source-binding';
import { getVideoClipSourceTime } from '../../../features/video/project/timeline';
import { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import type { PreviewSourceDemand } from '../preview-source';
import { createNativePreviewSourceDemand, preparePreviewSourceFrames } from './source-frames';
import type { PreviewSceneRenderInput } from './types';
it.each([false, true])(
  'binds held source poses with explicit paused seek intent (playing=%s)',
  async (isPlaying) => {
    const clip = createVideoClip({
      id: 'source',
      duration: 5 / 3,
      sourceDuration: 0.15,
      playbackRate: 0.1,
      playbackWindow: { offset: 0, extent: 5 / 3, holdAt: 1.3 },
    });
    const project = createProject([clip]);
    project.motionRegions = [
      bindMotionRegionToClip(
        {
          ...createVideoProjectMotionRegion(project, 0),
          duration: 1.5,
          scale: 2,
          zoomInDuration: 1.5,
          motionBlurAmount: 1,
        },
        clip
      ),
    ];
    const passes = resolveVideoCompositionRenderPasses(project, 1.3);
    expect(passes.visualPasses.length).toBeGreaterThan(1);
    const acquired: PreviewSourceDemand[] = [];
    const identities = new WeakMap<object, number>();
    const release = vi.fn();
    const runtime = {
      selected: true,
      acquire: vi.fn(async (demands: readonly PreviewSourceDemand[]) => {
        acquired.push(...demands);
        return {
          bindings: new Map(
            demands.map((demand) => {
              const source = { sourceWidth: 1280, sourceHeight: 720, draw: vi.fn() };
              identities.set(source, demand.time);
              return [
                demand.id,
                {
                  source,
                  timestamp: demand.time,
                  nextTimestamp: demand.time + 0.01,
                  target: demand.time,
                  url: demand.url,
                },
              ];
            })
          ),
          release,
        };
      }),
    };
    const input: PreviewSceneRenderInput = {
      project,
      currentTime: 1.3,
      isPlaybackFrame: isPlaying,
      canvas: document.createElement('canvas'),
      stage: null,
      imageBank: {},
      videoRefs: { current: {} },
      sourceRuntime: runtime,
      assetUrls: { [clip.assetId]: 'blob:source' },
    };
    const resources = await preparePreviewSourceFrames(input, passes);
    if (!resources) throw new Error('Expected source leases');
    const targets = new Set<number>();
    let exposureMappingChanged = false;
    for (const pass of passes.visualPasses) {
      const layer = pass.frame.visualLayers.find((layer) => layer.kind === 'video');
      if (layer?.kind !== 'video') throw new Error('Expected source layer');
      const target = getVideoClipSourceTime(layer.clip, pass.time);
      targets.add(target);
      exposureMappingChanged ||= Math.abs(target - getVideoClipSourceTime(clip, pass.time)) > 1e-9;
      expect(identities.get(resources.media(pass.frame, pass.time).get(clip.id)!)).toBe(target);
      expect(resources.media(pass.frame, pass.time, [{ ...layer, actions: [] }]).get(clip.id)).toBe(
        resources.media(pass.frame, pass.time).get(clip.id)
      );
    }
    expect(targets.size).toBeGreaterThan(1);
    expect(exposureMappingChanged).toBe(true);
    expect(runtime.acquire).toHaveBeenCalledOnce();
    expect(runtime.acquire).toHaveBeenCalledWith(acquired, expect.any(AbortSignal), {
      discontinuity: !isPlaying,
      outputTime: input.currentTime,
    });
    expect(acquired.every((demand) => demand.url === 'blob:source')).toBe(true);
    resources.release();
    expect(release).toHaveBeenCalledOnce();
  }
);
it('releases a decoded lease when its job is aborted before the acquisition settles', async () => {
  const clip = createVideoClip();
  const project = createProject([clip]);
  const passes = resolveVideoCompositionRenderPasses(project, 1);
  const controller = new AbortController();
  const release = vi.fn();
  const gate = Promise.withResolvers<{ bindings: Map<string, never>; release: () => void }>();
  const input: PreviewSceneRenderInput = {
    project,
    currentTime: 1,
    canvas: document.createElement('canvas'),
    stage: null,
    imageBank: {},
    videoRefs: { current: {} },
    assetUrls: { [clip.assetId]: 'blob:source' },
    signal: controller.signal,
    sourceRuntime: {
      selected: true,
      acquire: vi.fn(() => gate.promise),
    },
  };
  const pending = preparePreviewSourceFrames(input, passes);
  controller.abort();
  gate.resolve({ bindings: new Map<string, never>(), release });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(release).toHaveBeenCalledOnce();
});

it('declares the same actual source contexts with retained range membership for composition samples', async () => {
  const left = createVideoClip({
    id: 'left',
    sourceStart: 0.15,
    sourceDuration: 0.8,
    duration: 0.8,
  });
  const right = createVideoClip({
    id: 'right',
    sourceStart: 2,
    sourceDuration: 1,
    duration: 1,
    startTime: 0,
  });
  const project = createProject([left, right]);
  const passes = resolveVideoCompositionRenderPasses(project, 0.2);
  const release = vi.fn();
  const acquire = vi.fn(async (demands: readonly PreviewSourceDemand[]) => ({
    bindings: new Map(
      demands.map((demand) => [
        demand.id,
        {
          source: { sourceWidth: 1280, sourceHeight: 720, draw: vi.fn() },
          timestamp: demand.time,
          nextTimestamp: demand.time + 0.01,
          target: demand.time,
          url: demand.url,
        },
      ])
    ),
    release,
  }));
  const input: PreviewSceneRenderInput = {
    project,
    currentTime: 0.2,
    isPlaybackFrame: true,
    canvas: document.createElement('canvas'),
    stage: null,
    imageBank: {},
    videoRefs: { current: {} },
    assetUrls: { [left.assetId]: 'blob:source', [right.assetId]: 'blob:source' },
    sourceRuntime: { selected: true, acquire },
  };
  const resources = await preparePreviewSourceFrames(input, passes, 'first');
  expect(resources).toBeDefined();
  const requested = acquire.mock.calls[0]![0];
  expect(requested.length).toBeGreaterThan(0);
  expect(
    requested.every((demand) => demand.rangeFallback === 'first' && demand.holdEnd === undefined)
  ).toBe(true);
  expect(acquire).toHaveBeenCalledOnce();
  resources?.release();
  expect(release).toHaveBeenCalledOnce();
});

it('switches the incoming side to the last picture at the canonical retimed hold boundary', () => {
  const clip = createVideoClip({
    startTime: 0,
    sourceStart: 0,
    duration: 3,
    sourceDuration: 1.5,
    playbackRate: 1.25,
    playbackWindow: { offset: 0, holdAt: 1.5 * (1 / 1.25) },
  });
  const request = (time: number) =>
    createNativePreviewSourceDemand(clip, time, 'side', 'blob:source', 'first');
  expect(request(1.2 - Number.EPSILON).rangeFallback).toBe('first');
  expect(request(1.2)).toMatchObject({ time: 1.5, rangeFallback: 'last' });
  expect(request(1.2 + Number.EPSILON)).toMatchObject({ time: 1.5, rangeFallback: 'last' });
  clip.startTime = 1.1;
  // 2.3 - 1.1 rounds below 1.2 on the exact, placed first hold frame.
  expect(request(2.3 - 2 * Number.EPSILON).rangeFallback).toBe('first');
  expect(request(2.3)).toMatchObject({ time: 1.5, rangeFallback: 'last' });
  clip.playbackWindow!.offset = 0.25;
  expect(request(2.05 - 2 * Number.EPSILON).rangeFallback).toBe('first');
  expect(request(2.05)).toMatchObject({ time: 1.5, rangeFallback: 'last' });
  clip.startTime = 2.2;
  clip.playbackWindow!.offset = 0;
  const independentlyPlacedCut = 68 / 20;
  expect(request(independentlyPlacedCut - 2 * Number.EPSILON).rangeFallback).toBe('first');
  expect(request(independentlyPlacedCut)).toMatchObject({ time: 1.5, rangeFallback: 'last' });
  clip.startTime = 0;
  clip.playbackWindow!.offset = 0;
  clip.playbackWindow!.holdAt = 1.2 - 0.000001;
  expect(request(2)).toMatchObject({ time: (1.2 - 0.000001) * 1.25, rangeFallback: 'last' });
});

it('keeps the advancing predecessor distinct from a fractional project-frame hold', () => {
  const clip = createVideoClip({
    startTime: 1 / 30,
    duration: 2,
    sourceDuration: 31 / 30,
    playbackWindow: { offset: 0, holdAt: 31 / 30 },
  });
  const request = (time: number) =>
    createNativePreviewSourceDemand(clip, time, 'side', 'blob:source', 'first', 30);
  const frame = 32 / 30;
  expect(request(frame - Number.EPSILON).rangeFallback).toBe('first');
  expect(request(frame)).toMatchObject({ time: 31 / 30, rangeFallback: 'last' });
  clip.sourceDuration = 1.5;
  clip.playbackWindow!.holdAt = 31 / 30 + 0.00000012;
  expect(request(frame).rangeFallback).toBe('first');
});
