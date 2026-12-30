import { afterEach, expect, it, vi } from 'vitest';
import { gallerySizeChoice } from './size-export';

const calls = vi.hoisted(() => ({
  source: vi.fn(),
  audio: vi.fn(),
  project: vi.fn(),
  facts: vi.fn(),
}));
vi.mock('./export-projection', () => ({ reviewExportFacts: calls.facts }));
vi.mock('../../workflows/video-review/background-recipe', () => ({
  projectBackground: calls.project,
}));
vi.mock('../../workflows/video-review/desktop-source', () => ({ inspectSizeSource: calls.source }));
vi.mock('../../workflows/video-review/server-mp4', () => ({ inspectManagedAudio: calls.audio }));
vi.mock('../../workflows/video-review/render-planner', async (load) => ({
  ...(await load<typeof import('../../workflows/video-review/render-planner')>()),
  planLocalSize: async (
    _facts: unknown,
    plan: unknown,
    bytes: number,
    probe: (x: unknown) => Promise<boolean>
  ) => {
    if (bytes !== 201) return null;
    return (await probe({ op: 'probe-size', plan, bitrate: 2190973 })) ? plan : null;
  },
}));
afterEach(() => vi.resetAllMocks());

it('projects only an admitted original, waits for local audio and excludes media from the size probe', async () => {
  const plan = {
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  };
  const file = new Blob(['original']);
  const context = {
    resource: { file },
    exporter: {
      index: {
        physical: {
          width: 1920,
          height: 1080,
          duration: 30,
          videoCodec: 'avc',
          audioCodec: 'aac',
          frameRate: 30,
          container: 'mp4',
          rotation: 0,
        },
      },
    },
  } as unknown as Parameters<typeof gallerySizeChoice>[0];
  const state = {
    document: {},
    snapshot: { workspace: { source: { duration: 30 }, advanced: { ui: {} } } },
  } as unknown as Parameters<typeof gallerySizeChoice>[1];
  const make = () => gallerySizeChoice(context, state, plan.targetBytes);
  expect(make()).toBeUndefined();
  const target = { revision: 1, generation: 'g', aggregateId: 'r' };
  const copySequence = { tracks: [] };
  calls.project.mockReturnValue({ original: { size: file.size }, target, copySequence });
  calls.audio.mockResolvedValue(201);
  const selected = make();
  expect(selected?.target).toEqual(target);
  expect(calls.source).not.toHaveBeenCalled();
  const { signal } = new AbortController();
  expect(await selected?.inspect(signal)).toEqual({ op: 'probe-size', plan, bitrate: 2190973 });
  expect(calls.facts).toHaveBeenCalledWith(
    { sequence: copySequence },
    {},
    undefined,
    30,
    context.exporter.index
  );
  expect(calls.audio).toHaveBeenCalledWith(file, signal, plan);
  calls.audio.mockResolvedValue(202);
  expect(await selected?.inspect(signal)).toBeUndefined();
  calls.project.mockReturnValue(null);
  expect(await selected?.inspect(signal)).toBeUndefined();
  expect(calls.source).toHaveBeenCalledTimes(2);
  await expect(selected?.inspect(AbortSignal.abort())).rejects.toThrow();
});
