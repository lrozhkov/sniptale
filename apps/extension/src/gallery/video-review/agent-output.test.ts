import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { createBookendImagePresentation } from '../../features/video/project/scene/bookend-media';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { DEFAULT_CAMERA_APPEARANCE } from '../../features/video/project/camera/appearance';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import {
  createReviewRectangle,
  createReviewPrivacy,
} from '../../features/video/review/annotation-effects/shape';
import {
  joinedPrivacySequence,
  sequenceFixture,
} from '../../features/video/review/montage/test-support';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { editingTools, type EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { afterEach, expect, it, vi } from 'vitest';
import * as local from './agent-render';
import { createAgentOutput, type OutputContext } from './agent-output';

const io = vi.hoisted(() => ({
  decode: vi.fn(),
  probe: vi.fn(),
  render: vi.fn(),
  encode: vi.fn(),
  backup: vi.fn(),
  profile: vi.fn(),
  probeInput: vi.fn(),
}));
vi.mock('../../workflows/video-review/freeze-frame', () => ({
  readReviewFreezeFrame: io.decode,
  probeReviewVideo: io.probe,
}));
vi.mock('../../workflows/video-review/render-settings', () => ({
  resolveReviewOutputProfile: io.profile,
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: io.encode,
}));
vi.mock('../../workflows/video-review/render-export', () => ({ writeReviewFrames: io.render }));
vi.mock('../../workflows/media-hub-backup', () => ({
  exportMediaHubBackup: io.backup,
  createMediaHubBackupExportOptions: (value: unknown) => value,
}));
vi.mock('../../composition/video-review/use-size-estimate', () => ({
  withReviewProbe: (
    _resource: unknown,
    _index: unknown,
    _settings: unknown,
    _signal: unknown,
    render: (input: object) => unknown
  ) => render({ advanced: {}, edits: [], renderSettings: _settings, ...io.probeInput() }),
}));

function setup() {
  const snapshot = { workspace: { aggregateId: 'review' } };
  const context = {
    resource: { session: { getSnapshot: () => ({ snapshot }) } },
    exporter: { index: {} },
  } as unknown as OutputContext;
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    requests.push(path);
    return new Response('ready.webm');
  });
  return { requests, output: createAgentOutput(() => context), context };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('captures only the requested ticks, preserving order and closing every borrowed frame', async () => {
  const { output } = setup();
  const close = vi.fn();
  const frame = { displayWidth: 640, displayHeight: 360, close };
  const canvas = {
    getContext: () => ({ drawImage: vi.fn() }),
    toDataURL: () => 'data:image/png;base64,abc',
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  io.profile.mockReturnValue({ width: 640, height: 360, fps: 30 });
  io.render.mockImplementation(async ({ frameProbe }) => {
    expect(frameProbe.windows).toHaveLength(2);
    expect(frameProbe.windows[0].start).toBeLessThan(0.733333);
    expect(frameProbe.windows[0].end).toBeGreaterThan(0.733333);
    for (const timestamp of [0.733333, 2])
      await frameProbe.add({ timestamp, toVideoFrame: () => frame });
  });
  const result = await output.frames([2, 0.75, 2]);
  expect(result.frames.map((item) => item.time)).toEqual([2, 0.733333, 2]);
  expect(close).toHaveBeenCalledTimes(2);
  io.render.mockResolvedValue(undefined);
  await expect(output.frames([12])).rejects.toThrow('invalid-range');
  io.profile.mockReturnValue({ width: 4096, height: 2160, fps: 30 });
  await expect(output.frames([1, 2])).rejects.toThrow('frame-budget');
  expect(output.busy()).toBe(false);
});

it('refuses a result frame or sheet with a disabled privacy area on the main clock', async () => {
  const { output } = setup();
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const area = createReviewPrivacy(1, 3, 0, 'blur');
  area.enabled = false;
  advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [area] };
  io.probeInput.mockReturnValue({ advanced, captionTimeMap: [{ resultEnd: 6 }] });
  io.profile.mockReturnValue({
    width: 640,
    height: 360,
    fps: 30,
    rate: { numerator: 30, denominator: 1 },
  });
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
      toDataURL: () => 'data:image/png;base64,abc',
    }),
  });
  await expect(output.frames([1])).rejects.toThrow('privacy-disabled');
  await expect(output.frames([0, 2], true)).rejects.toThrow('privacy-disabled');
  const joined = createReviewPrivacy(2, 3, 0, 'cover');
  joined.enabled = false;
  io.probeInput.mockReturnValueOnce({
    advanced: {
      ...advanced,
      annotationEffects: { enabled: true, instances: [], shapeClips: [joined] },
    },
    montage: { sequence: joinedPrivacySequence(joined) },
  });
  await expect(output.frames([1.75], true)).rejects.toThrow('privacy-disabled');
  advanced.presentation = {
    ...createNeutralPresentationSettings(),
    intro: {
      mode: 'image',
      image: {
        ...createBookendImagePresentation(),
        width: 640,
        height: 360,
        duration: 2,
        assetId: 'project-asset:image',
      },
    },
  };
  await expect(output.frames([3.5])).rejects.toThrow('privacy-disabled');
  advanced.presentation.introTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
  area.start = 0;
  await expect(output.frames([1.9])).rejects.toThrow('privacy-disabled');
  expect(io.render).not.toHaveBeenCalled();
  io.render.mockImplementation(async ({ frameProbe }) => {
    for (const timestamp of [1, 5]) {
      await frameProbe.add({
        timestamp,
        toVideoFrame: () => ({ displayWidth: 640, displayHeight: 360, close() {} }),
      });
    }
  });
  const result = await output.frames([1, 5]);
  expect(result.frames.map((frame) => frame.time)).toEqual([1, 5]);
  expect(output.busy()).toBe(false);
});

it('samples the exact export tick at a cut without changing the saved frame rate', async () => {
  const { output, context } = setup();
  const original = { frameRate: 0, format: 'mp4' } as const;
  context.exporter.renderSettings = original;
  const settings = {
    frameRate: 30,
    frameRateMode: 'constant',
    detailEnhancement: 'bicubic-sharpen',
  } as const;
  io.profile.mockImplementation((_index, _advanced, profile) => ({
    width: 1920,
    height: 1080,
    fps: profile.frameRate || 21.205,
  }));
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({ drawImage: vi.fn() }),
      toDataURL: () => 'data:image/png;base64,abc',
    }),
  });
  io.render.mockImplementation(async ({ frameProbe, renderSettings }) => {
    expect(renderSettings).toEqual({ ...original, ...settings });
    expect(frameProbe.windows[0].start).toBeCloseTo(13 - 0.25 / 30, 7);
    await frameProbe.add({
      timestamp: 13,
      toVideoFrame: () => ({
        displayWidth: 1920,
        displayHeight: 1080,
        close: vi.fn(),
      }),
    });
  });
  const result = await output.frames([13], false, 'result', settings);
  expect(result).toMatchObject({ fps: 30, frames: [{ time: 13 }] });
  expect(context.exporter.renderSettings).toEqual({ frameRate: 0, format: 'mp4' });
});

it('confirms video only after all chunks and releases the staged file on cancellation', async () => {
  const { output, requests } = setup();
  const release = vi.fn();
  const file = {
    file: new Blob([new Uint8Array(2 ** 20 + 1)]),
    receipt: { filename: 'file.webm' },
    release,
  };
  io.encode.mockImplementation(async ({ onProgress }) => {
    onProgress(0.4);
    return file;
  });
  expect(() => output.status('wrong', false)).toThrow('unknown-job');
  io.probe.mockRejectedValueOnce(new Error('unsupported'));
  output.start({
    type: 'export.start',
    version: 'version',
    requestId: 'one',
    format: 'video',
    verify: true,
  });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(requests).toEqual(['/output/one/write', '/output/one/write', '/output/one/webm']);
  expect(output.status('one', false)).toMatchObject({
    state: 'ready',
    file: 'ready.webm',
    verification: 'unavailable',
  });
  const gate = Promise.withResolvers<typeof file>();
  io.encode.mockReturnValueOnce(gate.promise);
  output.start({ type: 'export.start', version: 'version', requestId: 'two', format: 'video' });
  expect(output.status('one', true)).toMatchObject({ state: 'ready', file: 'ready.webm' });
  expect(io.encode.mock.calls[1]![0].signal.aborted).toBe(false);
  output.status('two', true);
  gate.resolve(file);
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(requests.at(-1)).toBe('/output/two/abort');
  expect(release).toHaveBeenCalledTimes(2);
  expect(output.status('two', false).state).toBe('cancelled');
});

it('streams only the selected backup and never announces a failed publication', async () => {
  const { output, requests } = setup();
  io.backup.mockImplementation(async (options, runtime) => {
    expect(options.selected.mediaAssetIds).toEqual(['review']);
    const sink = await runtime.createSink();
    const writer = sink.writable.getWriter();
    await writer.write(new Uint8Array([1]));
    writer.releaseLock();
    await sink.close();
  });
  output.start({ type: 'export.start', version: 'version', requestId: 'one', format: 'archive' });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(requests).toEqual(['/output/one/write', '/output/one/zip']);
  io.encode.mockRejectedValue(new Error('private file details'));
  output.start({ type: 'export.start', version: 'version', requestId: 'two', format: 'video' });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status('two', false)).toMatchObject({ state: 'failed', error: 'export-failed' });
});

it('identifies the presentation AAC requirement without dropping fades or starting a second job', async () => {
  const { session } = createTextTakeBatchFixture();
  const state = session.getSnapshot();
  state.snapshot.workspace.advanced.ui.mode = 'advanced';
  state.document.advancedContent.presentation = {
    ...createNeutralPresentationSettings(),
    fadeIn: { enabled: true, duration: 0.4 },
  };
  const { output, context, requests } = setup();
  context.resource.session = session;
  io.encode.mockRejectedValue(new QuickEditExportUnavailable(['audio-encoder']));
  try {
    output.start({
      type: 'export.start',
      version: 'version',
      requestId: 'one',
      format: 'video',
      verify: true,
      container: 'mp4',
    });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.status('one', false)).toMatchObject({
      state: 'failed',
      error: 'audio-encoder',
      audioRequirement: 'presentation-aac',
    });
    expect(io.encode).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(['/output/one/abort']);
    expect(state.document.advancedContent.presentation.fadeIn.enabled).toBe(true);
    output.start({
      type: 'export.start',
      version: 'version',
      requestId: 'two',
      format: 'video',
      verify: true,
      container: 'webm',
    });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.status('two', false)).not.toHaveProperty('audioRequirement');
  } finally {
    await session.dispose();
  }
});

it('preserves the prior result and permits recovery after unavailable material context', async () => {
  const { session } = createTextTakeBatchFixture();
  const ui = session.getSnapshot().snapshot.workspace.advanced.ui;
  ui.mode = 'advanced';
  ui.modeSelectionPending = false;
  const context = {
    resource: { session, filename: 'test.webm', telemetry: null },
    exporter: {},
  } as unknown as OutputContext;
  let missing = false;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => {
      if (missing) throw Error('unavailable');
      return context;
    }
  );
  const writes: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    writes.push(path);
    return new Response('ready.md');
  });
  const status = (jobId: string) => agent.execute({ type: 'export.status', jobId });
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const start = (requestId: string) =>
      agent.execute({
        type: 'export.start',
        version,
        requestId,
        format: 'material',
        material: { kind: 'report' },
      });
    const first = crypto.randomUUID();
    await start(first);
    await vi.waitFor(() => expect(agent.canEdit()).toBe(true));
    await expect(status(first)).resolves.toMatchObject({ state: 'ready', file: 'ready.md' });
    missing = true;
    const rejected = crypto.randomUUID();
    await expect(start(rejected)).rejects.toThrow('unavailable');
    expect(agent.canEdit()).toBe(true);
    expect(() => agent.depart(version)).not.toThrow();
    await expect(status(rejected)).rejects.toThrow('unknown-job');
    await expect(status(first)).resolves.toMatchObject({ state: 'ready', file: 'ready.md' });
    missing = false;
    const retry = crypto.randomUUID();
    await start(retry);
    await expect(status(first)).resolves.toMatchObject({ state: 'ready', file: 'ready.md' });
    await vi.waitFor(() => expect(agent.canEdit()).toBe(true));
    await expect(status(retry)).resolves.toMatchObject({ state: 'ready', file: 'ready.md' });
    expect(writes).toEqual(
      [first, retry].flatMap((id) => ['/output/' + id + '/write', '/output/' + id + '/md'])
    );
  } finally {
    vi.unstubAllGlobals();
    agent.close();
    await session.dispose();
  }
});

it('reports only confirmed full video exports and distinguishes later revisions', async () => {
  const { session } = createTextTakeBatchFixture();
  const { context, output } = setup();
  Object.assign(context.resource, { session, filename: 'test.webm', telemetry: null });
  const { workspace } = session.getSnapshot().snapshot;
  const receipt = {
    revision: workspace.revision,
    mediaId: 'recording:saved',
    filename: 'full.webm',
    createdAt: 1000,
    videoPackets: 24,
    audioPackets: 0,
    resultDuration: 1,
    audioRanges: [],
  };
  let report = '';
  vi.stubGlobal('fetch', async (path: string, init: { body: Blob }) => {
    if (path.endsWith('/write')) report = await init.body.text();
    return new Response('ready');
  });
  const run = async (args: Partial<Extract<EditingRequest, { type: 'export.start' }>>) => {
    const requestId = crypto.randomUUID();
    output.start({ type: 'export.start', requestId, version: 'v', format: 'video', ...args });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    return output.status(requestId, false).state;
  };
  const read = async () => {
    report = '';
    expect(await run({ format: 'material', material: { kind: 'report' } })).toBe('ready');
    return report;
  };
  try {
    io.encode.mockResolvedValue({ file: new Blob(['video']), receipt });
    expect(await run({ selection: { start: 0, end: 1 } })).toBe('ready');
    expect(await read()).not.toContain('"export":');
    expect(await run({ destination: 'gallery' })).toBe('ready');
    io.encode.mockRejectedValueOnce(Error('audio-encoder'));
    expect(await run({})).toBe('failed');
    const current = await read();
    expect(current).toContain('"exported": true');
    expect(current).toContain('"mediaId": "recording:saved"');
    workspace.revision++;
    const later = await read();
    expect(later).toContain('"exported": false');
    expect(later).toContain('"matchesCurrentRevision": false');
    expect(later).toContain('"mediaId": "recording:saved"');
  } finally {
    await session.dispose();
  }
});

it('keeps the first encoder refusal when cancelled during cleanup of a presentation fragment', async () => {
  const { session } = createTextTakeBatchFixture();
  const state = session.getSnapshot();
  state.snapshot.workspace.advanced.ui.mode = 'advanced';
  state.document.advancedContent.presentation = {
    ...createNeutralPresentationSettings(),
    fadeIn: { enabled: true, duration: 0.4 },
  };
  const { output, context } = setup();
  context.resource.session = session;
  const cleanup = Promise.withResolvers<string>();
  const gate = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', (path: string) => {
    cleanup.resolve(path);
    return gate.promise.then(() => new Response('ok'));
  });
  const start = (requestId: string, route: 'presentation' | 'copy') => {
    io.encode.mockImplementationOnce(async ({ diagnostics }) => {
      diagnostics.setRoute(route);
      throw new QuickEditExportUnavailable(['audio-encoder']);
    });
    output.start({
      type: 'export.start',
      version: 'v',
      format: 'video',
      requestId,
      container: 'mp4',
      selection: { start: 1, end: 3 },
      settings: { frameRate: 30 },
    });
  };
  try {
    start('one', 'presentation');
    expect(await cleanup.promise).toBe('/output/one/abort');
    expect(io.encode).toHaveBeenCalledTimes(1);
    output.status('one', true);
    gate.resolve();
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.status('one', false)).toMatchObject({
      state: 'failed',
      error: 'audio-encoder',
      audioRequirement: 'presentation-aac',
    });
    start('two', 'copy');
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(io.encode).toHaveBeenCalledTimes(2);
    expect(output.status('two', false)).toMatchObject({ state: 'failed', error: 'audio-encoder' });
    expect(output.status('two', false)).not.toHaveProperty('audioRequirement');
  } finally {
    await session.dispose();
  }
});

it('projects basic video selection through saved cuts before keyframe alignment', async () => {
  const { session } = createTextTakeBatchFixture();
  const state = session.getSnapshot();
  state.snapshot.workspace.advanced.ui.mode = 'basic';
  state.snapshot.workspace.advanced.ui.modeSelectionPending = false;
  state.document.edits = [
    { kind: 'cut', id: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 },
  ];
  const { context } = setup();
  context.resource.session = session;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const selection = { start: 2, end: 4 };
  io.encode.mockRejectedValueOnce(new Error('unsupported-codec'));
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    await agent.execute({
      type: 'export.start',
      requestId: crypto.randomUUID(),
      version,
      format: 'video',
      selection,
    });
    expect(io.encode.mock.calls[0]?.[0].selection).toEqual({
      kind: 'range',
      start: 4,
      end: 6,
      result: selection,
    });
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('keeps the admitted snapshot and Gallery receipt after late cancellation', async () => {
  const { output, requests, context } = setup();
  const gate = Promise.withResolvers<{
    file: Blob;
    receipt: { filename: string; mediaId: string };
  }>();
  io.encode.mockReturnValueOnce(gate.promise);
  const version = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const request = {
    type: 'export.start',
    version,
    requestId,
    format: 'video',
    destination: 'gallery',
  } as const;
  const before = context.resource.session.getSnapshot().snapshot;
  output.start(request);
  const input = io.encode.mock.calls[0]![0];
  expect(input.snapshot).toBe(before);
  expect(input.selection).toBeUndefined();
  expect(input.destination).toBe('gallery');
  context.resource.session.getSnapshot = vi.fn();
  output.status(requestId, true);
  gate.resolve({
    file: new Blob(['video']),
    receipt: { mediaId: 'recording:saved', filename: 'video.mp4' },
  });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status(requestId, false)).toEqual({
    jobId: requestId,
    version,
    progress: 1,
    state: 'ready',
    mediaId: 'recording:saved',
  });
  expect(context.resource.session.getSnapshot).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
});

it('reports missing audio encoding and allows a different container for just one job', async () => {
  const { output, context } = setup();
  const settings = { format: 'mp4', codec: 'avc', frameRate: 30 } as const;
  context.exporter.renderSettings = settings;
  io.encode.mockRejectedValue(new QuickEditExportUnavailable(['audio-encoder']));
  output.start({ type: 'export.start', version: 'version', requestId: 'one', format: 'video' });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status('one', false)).toMatchObject({ state: 'failed', error: 'audio-encoder' });
  output.start({
    type: 'export.start',
    version: 'version',
    requestId: 'two',
    format: 'video',
    verify: true,
    container: 'webm',
    settings: {
      frameRate: 60,
      detailEnhancement: 'bicubic-sharpen',
    },
  });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(io.encode.mock.calls[1]?.[0].renderSettings).toEqual({
    format: 'webm',
    frameRate: 60,
    detailEnhancement: 'bicubic-sharpen',
  });
  expect(context.exporter.renderSettings).toEqual({ format: 'mp4', codec: 'avc', frameRate: 30 });
});

vi.mock('../../workflows/ai-settings/query', () => {
  const id = crypto.randomUUID();
  const providerId = crypto.randomUUID();
  const audio = { speech: { voiceId: 'test', responseFormat: 'wav' } };
  return {
    requestAIScenarioModelSelection: async () => ({
      models: [{ id, providerId, modelCode: 'test', audio }],
      providers: [{ id: providerId, destinationBinding: 'sha256:' + 'a'.repeat(64) }],
      resolution: { modelId: id },
    }),
  };
});
vi.mock('../../workflows/video-review/text-voice', () => ({
  prepareReviewSpeechTake: async () => ({ clipId: 'direct', staged: { mimeType: 'audio/wav' } }),
  generateReviewTextVoice: async () => ({ clipId: 'take', staged: { mimeType: 'audio/wav' } }),
  cleanupReviewTextVoicePreview: async () => undefined,
}));
vi.mock('../../workflows/video-review/text-voice-local', () => ({
  prepareReviewLocalTextVoice: async () => ({ clipId: 'voice', url: 'blob:voice' }),
}));
vi.mock('../../workflows/video-review/text-take-batch', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/text-take-batch')>()),
  applyReviewTextTakeBatch: async () => undefined,
}));

vi.mock('../../workflows/background-images/intake', async (original) => ({
  ...(await original<typeof import('../../workflows/background-images/intake')>()),
  probeStoredBackgroundRaster: async () => ({ width: 64, height: 64 }),
}));
vi.mock('../../workflows/video-review/audio-import', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/audio-import')>()),
  importReviewAudio: async ({ attach }: { attach(id: string, length: number): Promise<void> }) =>
    attach('project-asset:' + crypto.randomUUID(), 2),
}));
vi.mock('../../workflows/video-review/background-image', () => ({
  importReviewBackgroundImage: async ({ attach }: { attach(id: string): Promise<void> }) =>
    attach('project-asset:' + crypto.randomUUID()),
}));

it('checks each review command response against its published schema', async () => {
  const { session, stored, replaceStored } = createTextTakeBatchFixture();
  const initial = stored();
  initial.workspace.advanced.ui.mode = 'advanced';
  replaceStored(initial);
  session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
  const context = {
    resource: { session },
    exporter: {
      index: {
        duration: 40,
        boundaries: [0, 40],
        container: 'webm',
        videoCodec: 'vp9',
        audioCodec: 'opus',
        rotation: 0,
      },
    },
  } as unknown as OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const checked = new Set<string>();
  const call = async (type: EditingRequest['type'], args: object = {}) => {
    const tool = editingTools.find((tool) => tool.name === type)!;
    const { version } = await agent.execute({ type: 'project.inspect' });
    const fields = tool.input.shape;
    const result = await agent.execute({
      type,
      ...('version' in fields ? { version } : {}),
      ...('requestId' in fields ? { requestId: crypto.randomUUID() } : {}),
      ...args,
    });
    tool.output.parse(result);
    checked.add(type);
    return result;
  };
  vi.stubGlobal('fetch', async () => new Response('audio'));
  const canvas = {
    getContext: () => ({ drawImage: vi.fn() }),
    toDataURL: () => 'data:image/png;base64,abc',
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  io.profile.mockReturnValue({ width: 640, height: 360, fps: 30 });
  io.render.mockImplementation(async ({ frameProbe }) =>
    frameProbe.add({
      timestamp: 0,
      toVideoFrame: () => ({ displayWidth: 640, displayHeight: 360, close: vi.fn() }),
    })
  );
  const gate = Promise.withResolvers<void>();
  io.backup.mockReturnValue(gate.promise);
  const interval = { timeDomain: 'result', start: 6, end: 7 };
  try {
    const speech = await call('voice.profile');
    const selection =
      'profile' in speech && typeof speech.profile === 'object' && speech.profile?.selection;
    await call('tracks.read', { path: ['audio', 'original'] });

    await expect(
      call('voice.generate', { draft: { text: 'Direct', at: 4 }, selection })
    ).resolves.toMatchObject({ ids: ['direct'] });
    await call('voice.generate', { textId: 'text-0', selection });
    await call('voice.attach', { takes: [{ textId: 'text-0', file: 'a.wav' }] });
    await call('audio.import', { target: 'sfx', file: 'a.wav', at: 1, volume: 0.25 });
    expect(session.getSnapshot().document.advancedContent.audio.music).toMatchObject([
      { timelineStart: 1, volume: 0.25, role: 'sfx' },
    ]);
    await call('media.import', { target: 'background', file: 'example.png' });
    await call('tracks.switch', { enabled: { music: false, zoom: true } });
    await call('text.create', { ...interval, text: 'Script' });
    await call('focus.create', { ...interval, centerX: 0.5, centerY: 0.5, scale: 2 });
    await call('edit.batch', {
      operations: [{ type: 'title.create', ...interval, text: 'Title' }],
    });
    await call('history.undo');
    await call('history.redo');
    await call('timeline.edit', { edit: { kind: 'cut', start: 1, end: 2 } });
    await call('project.inspect');
    await call('project.save');
    io.profile.mockReturnValue({ dimensionsSupported: false });
    expect(await call('export.capabilities')).toMatchObject({
      providers: expect.arrayContaining([
        { provider: 'browser', status: 'unavailable', reason: 'unsupported' },
      ]),
    });
    io.profile.mockReturnValue({ width: 640, height: 360, fps: 30 });
    await call('frames.render', { times: [0] });
    session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'basic';
    await expect(call('export.start', { format: 'video', container: 'webm' })).rejects.toThrow(
      'advanced-required'
    );
    expect(io.encode).not.toHaveBeenCalled();
    session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
    io.encode.mockRejectedValueOnce(new Error('unsupported-codec'));
    const range = await call('preview.range', { mode: 'video', start: 0, end: 1 });
    await vi.waitFor(async () =>
      expect(await call('export.status', { jobId: 'jobId' in range && range.jobId })).toMatchObject(
        { state: 'failed', error: 'unsupported-codec' }
      )
    );
    const job = await call('export.start', { format: 'archive' });
    const jobId = 'jobId' in job && job.jobId;
    await call('export.status', { jobId });
    await call('export.cancel', { jobId });
    // The mounted library exercises the navigation contracts in standalone.test.tsx.
    const navigation = [
      'project.list',
      'project.open',
      'project.close',
      'project.copy',
      'project.fromLibrary',
    ];
    // agent-session.test.ts validates the task queue responses against the same schemas.
    const queue = [
      'review.attach',
      'review.detach',
      'review.list',
      'review.next',
      'review.read',
      'review.resolve',
    ];
    // The agent session, scene, preview and template fixtures check these tool responses.
    const montage = [
      'montage.edit',
      'montage.source',
      'graphics.transform',
      'templates.read',
      'templates.apply',
      'frames.step',
      'audio.measure',
      'audio.peaks',
      'project.manage',
    ];
    expect([...checked, ...navigation, ...queue, ...montage].sort()).toEqual(
      editingTools.map(({ name }) => name).sort()
    );
  } finally {
    gate.resolve();
    agent.close();
    await session.dispose();
  }
});

it('renders only the chosen original by public source ID and keeps its protective filters active', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const { snapshot, document } = session.getSnapshot();
  const sources = document.sequence!.sources;
  const active = sources.find((s) => s.id === 'A')!;
  const source = sources.find((s) => s.id === 'B')!;
  const file = new File([new Uint8Array(source.size)], 'private.webm');
  const index: NonNullable<OutputContext['exporter']['index']> = {
    duration: source.duration,
    boundaries: [0, 4],
    rotation: 0,
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: null,
    frameRate: 24,
  };
  const read = vi.fn(async () => ({
    file,
    source,
    index: async () => index,
    history: vi.fn(),
    url: 'blob:private',
  }));
  const release = vi.fn();
  const context: OutputContext = {
    resource: {
      session,
      snapshot,
      source: active,
      sequenceSource: active,
      file: new File([new Uint8Array(active.size)], 'A.webm'),
      filename: 'A',
      telemetry: null,
      url: 'blob:A',
      sequenceMedia: {
        bind: () => ({ generation: 1, read, release }),
        prepareInsert: vi.fn(),
        dispose: vi.fn(),
      },
    },
    exporter: {
      checkingCodecs: false,
      renderSettings: { frameRate: 0 },
      index: { ...index, duration: active.duration, boundaries: [0, 2], frameRate: 30 },
    },
  };
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const frames = async (sourceId?: string, timeDomain = 'source') =>
    agent.execute({
      type: 'frames.render',
      version: (await agent.execute({ type: 'project.inspect' })).version,
      timeDomain,
      times: [1, 3],
      ...(sourceId && { sourceId }),
    });
  const encode = vi.fn(() => 'data:image/png;base64,abc');
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({ fillRect: vi.fn() }), toDataURL: encode }),
  });
  io.decode.mockImplementation((_file, time: number) => ({ frameTime: time, frameDuration: 0.25 }));
  try {
    await expect(frames()).rejects.toThrow('choose-source');
    await expect(frames(source.assetId)).rejects.toThrow('missing-source');
    await expect(frames(source.id, 'result')).rejects.toThrow('invalid-request');
    expect(read).not.toHaveBeenCalled();
    const result = await frames(source.id);
    expect(result).toMatchObject({
      sourceId: 'B',
      fps: 24,
      frames: [
        { mapping: [{ resultSlices: [{ start: 1, end: 1.25 }] }] },
        { mapping: [{ resultSlices: [{ start: 3, end: 3.25 }] }] },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/local-second|private|project-asset/);
    expect(read).toHaveBeenCalledWith('B', expect.any(AbortSignal));
    expect(io.decode).toHaveBeenLastCalledWith(
      file,
      3,
      4,
      expect.any(AbortSignal),
      expect.any(Function)
    );
    expect(release).toHaveBeenCalledOnce();
    await session.commitSequence({
      kind: 'appearance',
      trackId: 'other',
      value: {
        background: { enabled: false },
        sourceFilters: { version: 1, filters: [createSourceImageFilter('pixelate', 'filter')] },
      },
    });
    encode.mockClear();
    await expect(frames(source.id)).rejects.toThrow('protected-source:filter:ms:1000');
    expect(encode).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    agent.close();
    await session.dispose();
  }
});

function sourceProbe() {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  const source = sequence.sources[0]!;
  const content = createQuickEditAdvancedContent();
  const state = {
    snapshot: { workspace: { source } },
    document: { sequence, advancedContent: content, edits: [] },
  };
  const context = {
    resource: { session: { getSnapshot: () => state }, sequenceSource: source },
    exporter: { index: { frameRate: 24 } },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const encode = vi.fn(() => 'data:image/png;base64,abc');
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({ fillRect: vi.fn(), fillText: vi.fn() }),
      toDataURL: encode,
    }),
  });
  io.decode.mockImplementation((_file, time: number) => ({ frameTime: time, frameDuration: 0.25 }));
  const read = (times: number[], sheet = false) =>
    output.frames(times, sheet, 'source', undefined, source.id);
  return { sequence, track, clip, source, content, encode, read };
}

it('checks the physical frame across offsets, a hold and another ID for the same file', async () => {
  const { sequence, track, clip, source, content, encode, read } = sourceProbe();
  const hold = {
    id: 'held',
    at: 2,
    frameTime: 2,
    frameDuration: 0.25,
    duration: 2,
    shiftCamera: false,
    shiftAudio: false,
  };
  const alias = { ...source, id: 'copy' };
  sequence.sources = [source, alias];
  const first = { ...clip, sourceStart: 1, sourceEnd: 5, rate: 2, syncOffset: 0.25, holds: [hold] };
  const second = {
    ...clip,
    id: 'other',
    occurrenceId: 'again',
    sourceId: alias.id,
    sourceStart: 1,
    sourceEnd: 5,
    start: 4,
    syncOffset: -0.5,
  };
  track.clips = [first, second];
  const cover = createReviewRectangle(1.5, 2, 0);
  content.annotationEffects = { enabled: true, instances: [], shapeClips: [cover] };
  await expect(read([1.75])).rejects.toThrow('protected-source:overlay:ms:1750');
  await expect(read([1.5, 1.75], true)).rejects.toThrow('protected-source:overlay:ms:1750');
  content.annotationEffects.shapeClips = [createReviewRectangle(4.375, 4.5, 0)];
  await expect(read([1.75])).rejects.toThrow('protected-source:overlay:ms:1750');
  expect(encode).not.toHaveBeenCalled();
  await expect(read([1.5])).resolves.toMatchObject({
    frames: [
      {
        mapping: [
          {
            resultSlices: [
              { start: 0.375, end: 0.5 },
              { start: 4, end: 4.25 },
            ],
          },
        ],
      },
    ],
  });
  content.annotationEffects.shapeClips = [];
  const resultSlices = [
    { start: 0.5, end: 2.5 },
    { start: 2.5, end: 2.625 },
    { start: 4.25, end: 4.5 },
  ];
  await expect(read([1.75])).resolves.toMatchObject({
    sourceId: source.id,
    frames: [{ mapping: [{ resultSlices }] }],
  });
});

it('keeps the first physical sample of a hold after a negative sync correction', async () => {
  const { track, clip, content, encode, read } = sourceProbe();
  const hold = {
    id: 'early',
    at: 0.1,
    frameTime: 0.1,
    frameDuration: 0.25,
    duration: 2,
    shiftCamera: false,
    shiftAudio: false,
  };
  track.clips = [{ ...clip, syncOffset: -2, holds: [hold] }];
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(1, 2, 0)],
  };
  await expect(read([2.1])).rejects.toThrow('protected-source:overlay:ms:2100');
  expect(encode).not.toHaveBeenCalled();
});

it('checks moved material masks and slipped graphics on the projected result clock', async () => {
  const { track, clip, content, encode, read } = sourceProbe();
  const mask = {
    ...createQuickEditZoomRegion({ id: 'mask', at: 1, duration: 1 }),
    spotlight: createQuickEditSpotlight(),
  };
  const shape = createReviewRectangle(3, 4, 0);
  content.zoom = { enabled: true, regions: [mask] };
  content.annotationEffects = { enabled: true, instances: [], shapeClips: [shape] };
  track.clips = [
    {
      ...clip,
      start: 4,
      bindings: [
        { id: 'one', kind: 'focus', itemId: mask.id, time: 'material', position: 'layer' },
        {
          id: 'two',
          kind: 'shape',
          itemId: shape.id,
          time: 'material',
          position: 'layer',
          timingOffset: 1,
        },
      ],
    },
  ];
  await expect(read([1])).rejects.toThrow('protected-source:mask:ms:1000');
  await expect(read([0, 4], true)).rejects.toThrow('protected-source:overlay:ms:4000');
  expect(encode).not.toHaveBeenCalled();
  await expect(read([3])).resolves.toMatchObject({ frames: [{ png: 'abc' }] });
});

it('withholds a file under decoration, webcam framing or a layer mask on its other track', async () => {
  const { sequence, track, clip, source, encode, read } = sourceProbe();
  const alias = { ...source, id: 'copy' };
  sequence.sources = [source, alias];
  const camera = {
    ...track,
    id: 'camera',
    clips: [{ ...clip, id: 'camera-clip', occurrenceId: 'other', sourceId: alias.id }],
  };
  const crop = { zoom: 2, panX: 0, panY: 0 };
  const decoration = { mirrored: false, appearance: { ...DEFAULT_CAMERA_APPEARANCE, ...crop } };
  const webcam = {
    enabled: true,
    position: track.position,
    positions: [],
    decoration: { mirrored: false, appearance: DEFAULT_CAMERA_APPEARANCE },
  };
  const position = { ...track.position, crop };
  const key = {
    ...position,
    id: 'at',
    time: 2,
    transition: { type: 'none' as const, duration: 0 },
  };
  for (const framing of [
    {
      clips: camera.clips.map((entry) => ({
        ...entry,
        framing: { crop: { x: 0, y: 0, width: 1, height: 0.1 } },
      })),
    },
    { decoration },
    { webcam: { ...webcam, position } },
    { webcam: { ...webcam, positions: [key] } },
    { webcam: { ...webcam, decoration } },
  ]) {
    sequence.tracks = [track, { ...camera, ...framing }];
    await expect(read([2])).rejects.toThrow('protected-source:crop:ms:2000');
  }
  const mask = { sourceId: 'matte', inverted: false, feather: 0 };
  sequence.tracks = [track, { ...camera, layerStyle: { mask } }];
  await expect(read([2])).rejects.toThrow('protected-source:mask:ms:2000');
  expect(encode).not.toHaveBeenCalled();
  sequence.tracks = [track, { ...camera, webcam }];
  await expect(read([2])).resolves.toMatchObject({ frames: [{ png: 'abc' }] });
});

it('checks the receiving layer and its clock for direct and captured composition fragments', async () => {
  const { sequence, track, clip, source, content, encode, read } = sourceProbe();
  const other = { ...source, id: 'B', assetId: 'bytes-B', mediaId: 'media-B' };
  sequence.sources = [source, other];
  const b = { ...clip, id: 'b', sourceId: other.id, occurrenceId: 'second' };
  const receiver = { ...track, id: 'receiver', clips: [b] };
  sequence.tracks = [track, receiver];
  const direct = { sourceId: source.id, start: 8, end: 9, mode: 'repeat' as const };
  const montage = {
    clips: [
      { ...b, sourceEnd: 1 },
      { ...clip, sourceStart: 8, sourceEnd: 9, start: 1, syncOffset: 0.25 },
    ],
    joins: [],
  };
  const captured = { sourceId: other.id, start: 0, end: 2, mode: 'hold' as const, montage };
  const sourceFilters = { version: 1 as const, filters: [createSourceImageFilter('blur', 'hide')] };
  const crop = { zoom: 2, panX: 0, panY: 0 };
  for (const fragment of [direct, captured]) {
    const item = { id: receiver.id, fragment };
    const point = { id: 'change', time: 2, transition: { type: 'none' as const, duration: 0 } };
    sequence.composition = { initial: { items: [] }, points: [{ ...point, items: [item] }] };
    receiver.clips = [{ ...b, appearance: { sourceFilters } }];
    await expect(read([8])).rejects.toThrow('protected-source:filter:ms:8000');
    receiver.clips = [b];
    content.annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips: [createReviewRectangle(3, 3.75, 0)],
    };
    await expect(read([8], true)).rejects.toThrow('protected-source:overlay:ms:8000');
    delete content.annotationEffects;
    const position = { ...track.position, crop };
    sequence.composition = { initial: { items: [{ ...item, position }] }, points: [] };
    await expect(read([8])).rejects.toThrow('protected-source:crop:ms:8000');
  }
  expect(encode).not.toHaveBeenCalled();
  sequence.composition = {
    initial: { items: [{ id: receiver.id, fragment: captured }] },
    points: [],
  };
  await expect(read([8])).resolves.toMatchObject({ frames: [{ png: 'abc' }] });
});

it('protects the fixed endpoint on the opposite side of a join', async () => {
  const { track, clip, content, encode, read } = sourceProbe();
  const right = { ...clip, id: 'right', start: 2, sourceStart: 6 };
  track.clips = [{ ...clip, sourceEnd: 2 }, right];
  track.joins = [
    { leftId: clip.id, rightId: right.id, settings: { type: 'dissolve', before: 0.5, after: 0.5 } },
  ];
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(2.25, 2.5, 0)],
  };
  await expect(read([1.75])).rejects.toThrow('protected-source:overlay:ms:1750');
  content.annotationEffects.shapeClips = [createReviewRectangle(1.5, 1.75, 0)];
  await expect(read([6])).rejects.toThrow('protected-source:overlay:ms:6000');
  expect(encode).not.toHaveBeenCalled();
  await expect(read([1, 7])).resolves.toMatchObject({ frames: [{ png: 'abc' }, { png: 'abc' }] });
});

it('maps source samples through cuts and speed boundaries, including the last variable duration frame', async () => {
  const source = { duration: 10, width: 640, height: 360 };
  const state = {
    snapshot: { workspace: { source, sourceAssetId: 'original' } },
    document: {
      advancedContent: { zoom: { enabled: true, regions: [] } },
      edits: [
        { kind: 'cut', id: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
        {
          kind: 'speed',
          id: 'fast',
          start: 4,
          end: 8,
          requestedStart: 4,
          requestedEnd: 8,
          rate: 2,
          audio: 'speed',
        },
      ],
    },
  };
  const index = { frameRate: 30 };
  const context = {
    resource: { session: { getSnapshot: () => state } },
    exporter: { index },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const ctx = { fillText: vi.fn(), fillRect: vi.fn() };
  const draw = vi.fn();
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ctx, toDataURL: () => 'data:image/png;base64,abc' }),
  });
  io.decode.mockImplementation(
    (_file, time: number, _duration, _signal, paint: (frame: { draw: typeof draw }) => void) => {
      paint({ draw });
      return time === 10
        ? { frameTime: 9.75, frameDuration: 0.25 }
        : { frameTime: time, frameDuration: 0.5 };
    }
  );
  expect(await output.frames([10, 4, 3, 3], true, 'source')).toMatchObject({
    sourceId: 'original',
    timeDomain: 'source',
    frames: [
      {
        times: [3, 4, 9.75],
        mapping: [
          { resultSlices: [] },
          { resultSlices: [{ start: 2, end: 2.25 }] },
          { resultSlices: [{ start: 5.75, end: 6 }] },
        ],
      },
    ],
  });
  expect(draw).toHaveBeenCalledTimes(3);
  expect((await output.frames([10, 4], false, 'source')).frames.map((frame) => frame.time)).toEqual(
    [9.75, 4]
  );
  await expect(output.frames([11], false, 'source')).rejects.toThrow('invalid-range');
  Object.assign(state.document, {
    edits: [
      {
        kind: 'freeze',
        id: 'next',
        start: 0.3,
        end: 0.3,
        requestedStart: 0.3,
        requestedEnd: 0.3,
        duration: 1,
        frameTime: 0.3,
        frameDuration: 0.2,
      },
    ],
  });
  io.decode.mockImplementation((_file, time: number) => ({ frameTime: time, frameDuration: 0.2 }));
  expect(await output.frames([0.1, 0.3], true, 'source')).toMatchObject({
    frames: [
      {
        mapping: [
          { resultSlices: [{ start: 0.1, end: 0.3 }] },
          {
            resultSlices: [
              { start: 0.3, end: 1.3 },
              { start: 1.3, end: 1.5 },
            ],
          },
        ],
      },
    ],
  });
  source.width = 4096;
  source.height = 2160;
  await expect(output.frames([1, 2], false, 'source')).rejects.toThrow('frame-budget');
  expect(output.busy()).toBe(false);
});

it('samples the sheet on the same main timeline as a fragment without bookend fades', async () => {
  const { session } = createTextTakeBatchFixture();
  const context = {
    resource: { session },
    exporter: { index: { duration: 40 } },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const canvas = {
    getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn() }),
    toDataURL: () => 'data:image/png;base64,YQ==',
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  io.profile.mockReturnValue({ width: 640, height: 360, fps: 30 });
  io.render.mockImplementation(async ({ frameProbe }) => {
    for (const timestamp of [0, 1.5, 89 / 30])
      await frameProbe.add({ timestamp, toVideoFrame: () => ({ close: vi.fn() }) });
  });
  try {
    const job = output.preview.start({
      type: 'preview.range',
      mode: 'sheet',
      start: 1.05,
      end: 4.05,
      version: 'v',
      requestId: crypto.randomUUID(),
    });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.preview.status(job.jobId, false)?.preview).toMatchObject({
      mimeType: 'image/png',
      times: [1.05, 2.55, 1.05 + 89 / 30],
    });
    expect(io.render.mock.calls[0]?.[0]).toMatchObject({
      includeBookends: false,
      fragmentOffset: 1.05,
      edits: expect.arrayContaining([expect.objectContaining({ kind: 'cut', end: 1.05 })]),
    });
    expect(io.encode).not.toHaveBeenCalled();
  } finally {
    output.close();
    await session.dispose();
  }
});

it('withholds raw samples under crop, local filters, linked masks and graphic covers', async () => {
  const source = { duration: 10, width: 640, height: 360 };
  const advancedContent: Record<string, unknown> = { zoom: { enabled: true, regions: [] } };
  const state = {
    snapshot: { workspace: { source, sourceAssetId: 'original' } },
    document: { edits: [] as object[], advancedContent },
  };
  const output = createAgentOutput(
    () =>
      ({
        resource: { session: { getSnapshot: () => state } },
        exporter: { index: { frameRate: 30 } },
      }) as unknown as OutputContext
  );
  const encode = vi.fn(() => 'data:image/png;base64,abc');
  const ctx = { fillText: vi.fn(), fillRect: vi.fn() };
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ctx, toDataURL: encode }),
  });
  io.decode.mockImplementation((_file, time: number) => ({ frameTime: time, frameDuration: 0.5 }));
  const read = (times = [2], sheet = false) => output.frames(times, sheet, 'source');
  advancedContent['canvas'] = { crop: { x: 0.5, y: 0, width: 0.5, height: 1 } };
  await expect(read()).rejects.toThrow('protected-source:crop:ms:2000');
  delete advancedContent['canvas'];
  const filters = { version: 1, filters: [createSourceImageFilter('pixelate', 'filter')] };
  advancedContent['sourceFilters'] = filters;
  await expect(read()).rejects.toThrow('protected-source:filter:ms:2000');
  delete advancedContent['sourceFilters'];
  const span = { start: 2.4, end: 3 };
  const style = (start: number, end: number) => ({
    id: 'local',
    start,
    end,
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
    background: {
      enabled: true,
      type: 'solid',
      color: '#111111ff',
      layout: { padding: 32, cornerRadius: 16 },
    },
    sourceFilters: filters,
  });
  advancedContent['sourceStyles'] = [style(span.start, span.end)];
  await expect(read()).rejects.toThrow('protected-source:filter:ms:2000');
  advancedContent['sourceStyles'] = [style(3, 5)];
  state.document.edits.push(
    {
      kind: 'freeze',
      id: 'held',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 4,
      frameDuration: 0.5,
    },
    { kind: 'cut', id: 'removed', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 }
  );
  await expect(read([4])).rejects.toThrow('protected-source:filter:ms:4000');
  state.document.edits.length = 0;
  delete advancedContent['sourceStyles'];
  const mask = (id: string, at: number) => ({
    ...createQuickEditZoomRegion({ id, at, duration: 1 }),
    spotlight: createQuickEditSpotlight(),
  });
  advancedContent['zoom'] = {
    enabled: true,
    regions: [{ ...mask('a', 0), linkTo: 'b' }, mask('b', 3)],
  };
  await expect(read()).rejects.toThrow('protected-source:mask:ms:2000');
  // A legacy project can still display this mask through View with Graphics disabled.
  advancedContent['annotationEffects'] = { enabled: false, instances: [] };
  await expect(read()).rejects.toThrow('protected-source:mask:ms:2000');
  delete advancedContent['annotationEffects'];
  state.document.edits.push({
    kind: 'cut',
    id: 'cut',
    start: 0,
    end: 2,
    requestedStart: 0,
    requestedEnd: 2,
  });
  advancedContent['zoom'] = {
    enabled: true,
    regions: [{ ...mask('c', 4), visualAnchor: [{ start: 4, end: 5, rate: 1, offset: 0 }] }],
  };
  await expect(read([4.5])).rejects.toThrow('protected-source:mask:ms:4500');
  state.document.edits.pop();
  advancedContent['zoom'] = { enabled: true, regions: [] };
  for (const key of ['instances', 'textClips', 'shapeClips']) {
    const canvasGraphics = { enabled: true, visible: true, locked: false };
    advancedContent['annotationEffects'] = {
      enabled: false,
      canvasGraphics,
      instances: [],
      [key]: [{ ...span, enabled: true, graphicTrack: null }],
    };
    encode.mockClear();
    await expect(read()).rejects.toThrow('protected-source:overlay:ms:2000');
    await expect(read([1, 2], true)).rejects.toThrow('protected-source:overlay:ms:2000');
    expect(encode).not.toHaveBeenCalled();
    canvasGraphics.visible = false;
    expect((await read()).frames).toHaveLength(1);
  }
  encode.mockClear();
  const cover = { enabled: true, ...span };
  advancedContent['annotationEffects'] = { enabled: true, instances: [], shapeClips: [cover] };
  await expect(read([1, 2], true)).rejects.toThrow('protected-source:overlay:ms:2000');
  expect(encode).not.toHaveBeenCalled();
  expect(output.busy()).toBe(false);
  expect((await read([1, 3], true)).frames).toHaveLength(1);
  cover.enabled = false;
  expect((await read()).frames).toHaveLength(1);
  for (const mode of ['cover', 'blur']) {
    advancedContent['annotationEffects'] = {
      enabled: false,
      instances: [],
      shapeClips: [{ ...cover, privacy: { mode, blurRadius: 12 } }],
    };
    encode.mockClear();
    await expect(read()).rejects.toThrow('protected-source:overlay:ms:2000');
    expect(encode).not.toHaveBeenCalled();
    expect((await read([1, 3], true)).frames).toHaveLength(1);
  }
  const live = { ...span, kind: 'rectangle', enabled: true, sourceX: 0.25 };
  const lane = { enabled: false, instances: [], shapeClips: [live] };
  advancedContent['annotationEffects'] = lane;
  encode.mockClear();
  await expect(read()).rejects.toThrow('protected-source:overlay:ms:2000');
  await expect(read([1, 2], true)).rejects.toThrow('protected-source:overlay:ms:2000');
  expect(encode).not.toHaveBeenCalled();
  lane.enabled = true;
  advancedContent['zoom'] = { enabled: false, regions: [] };
  await expect(read()).rejects.toThrow('protected-source:overlay:ms:2000');
  lane.enabled = false;
  expect((await read()).frames).toHaveLength(1);
  advancedContent['annotationEffects'] = { enabled: true, instances: [], shapeClips: [cover] };
  cover.enabled = true;
  cover.start = 4.5;
  cover.end = 5;
  state.document.edits.push({
    kind: 'freeze',
    id: 'hold',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  });
  await expect(read([3.9])).rejects.toThrow('protected-source:overlay:ms:3900');
});

it('reports full frame time separately from the main edit clock', async () => {
  const { session } = createTextTakeBatchFixture();
  const state = session.getSnapshot();
  const ui = state.snapshot.workspace.advanced.ui;
  ui.mode = 'advanced';
  const media = {
    ...createBookendImagePresentation(),
    width: 300,
    height: 180,
    duration: 2,
    assetId: 'project-asset:image',
  };
  state.document.advancedContent.presentation = {
    ...createNeutralPresentationSettings(),
    intro: { mode: 'image', image: media },
    outro: { mode: 'image', image: { ...media, duration: 3 } },
  };
  const { context } = setup();
  io.profile.mockReturnValue({ rate: { numerator: 30, denominator: 1 } });
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const inspect = () => agent.execute({ type: 'project.inspect' });
  try {
    const result = await inspect();
    const duration = state.snapshot.workspace.source.duration;
    expect(result).toMatchObject({
      resultDuration: duration,
      frameTimeline: {
        duration: duration + 5,
        segments: [
          { name: 'intro', start: 0, end: 2 },
          { name: 'main', start: 2, end: duration + 2 },
          { name: 'outro', start: duration + 2, end: duration + 5 },
        ],
      },
    });
    editingTools.find((t) => t.name === 'project.inspect')!.output.parse(result);
    ui.mode = 'basic';
    expect(await inspect()).not.toHaveProperty('frameTimeline');
    ui.mode = 'advanced';
    io.profile.mockReturnValue({ rate: { numerator: 0, denominator: 1 } });
    expect(await inspect()).toMatchObject({ frameTimeline: { error: 'invalid-presentation' } });
    io.profile.mockImplementation(() => {
      throw Error('unavailable');
    });
    expect(await inspect()).toMatchObject({ frameTimeline: { error: 'invalid-output-profile' } });
    context.exporter.index = null;
    expect(await inspect()).toMatchObject({ frameTimeline: { error: 'indexing' } });
    state.document.advancedContent.presentation = createNeutralPresentationSettings();
    expect(await inspect()).not.toHaveProperty('frameTimeline');
  } finally {
    agent.close();
  }
});

it('joins a video retry and rejects a conflicting request before another write', async () => {
  const { context, output, requests } = setup();
  context.exporter.checkingCodecs = true;
  context.exporter.renderSettings = { format: 'mp4', codec: 'avc', frameRate: 60 };
  const gate = Promise.withResolvers<void>();
  const release = vi.fn();
  io.encode.mockImplementationOnce(async ({ onProgress }) => {
    onProgress(0.25);
    await gate.promise;
    return { file: new Blob(['video']), receipt: { filename: 'job.webm' }, release };
  });
  const render = { codec: 'av1', preset: 'compact' } as const;
  const request = {
    type: 'export.start',
    requestId: '01902bd1-cde4-7154-8895-7dfd27a669a4',
    version: crypto.randomUUID(),
    format: 'video',
    container: 'webm',
    settings: { frameRate: 30 },
    render,
  } as const;
  const first = output.start(request);
  expect(first).toMatchObject({ state: 'running', jobId: request.requestId, progress: 0.25 });
  expect(output.start({ ...request, waitMs: 200 })).toEqual(first);
  expect(() => output.start({ ...request, render: { codec: 'vp9' } })).toThrow('request-conflict');
  expect(() => output.start({ ...request, destination: 'gallery' })).toThrow('request-conflict');
  expect(io.encode).toHaveBeenCalledWith(
    expect.objectContaining({
      render,
      command: expect.objectContaining({
        key: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        ),
        requestId: request.requestId,
        version: request.version,
        container: 'webm',
        settings: request.settings,
      }),
    })
  );
  gate.resolve();
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.start(request)).toMatchObject({ state: 'ready', file: 'ready.webm' });
  expect(io.encode).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledOnce();
  expect(requests.filter((path) => path.endsWith('/write'))).toHaveLength(1);
  expect(context.exporter.renderSettings).toMatchObject({
    format: 'mp4',
    codec: 'avc',
    frameRate: 60,
  });
});

it('returns the failed video job on retry without starting another transfer', async () => {
  const { output, requests } = setup();
  const request = {
    type: 'export.start',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'desktop' },
  } as const;
  io.encode.mockRejectedValue(new Error('unsupported'));
  output.start(request);
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.start(request)).toMatchObject({ state: 'failed', error: 'unsupported' });
  expect(requests).toEqual(['/output/' + request.requestId + '/abort']);
  expect(io.encode).toHaveBeenCalledOnce();
  output.start({ ...request, requestId: crypto.randomUUID() });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(io.encode).toHaveBeenCalledTimes(2);
});

it('does not use browser encoding or a file route for a server command without a private grant', async () => {
  const { output, requests } = setup();
  const request = {
    type: 'export.start',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'server' },
  } as const;
  expect(output.start(request)).toMatchObject({ state: 'failed', error: 'unsupported' });
  expect(output.busy()).toBe(false);
  expect(output.start(request)).toMatchObject({ state: 'failed', error: 'unsupported' });
  expect(
    output.start({
      ...request,
      requestId: crypto.randomUUID(),
      container: 'mp4',
      render: { provider: 'server', codec: 'avc', preset: 'size', targetBytes: 8874171 },
    })
  ).toMatchObject({ state: 'failed', error: 'unsupported' });
  expect(requests).toEqual([]);
  expect(io.encode).not.toHaveBeenCalled();
});

it('retains the saved path before acknowledgement and returns it once on replay', async () => {
  const { output, requests } = setup();
  const request = {
    type: 'export.start',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'server' },
    verify: true,
  } as const;
  const ticket = crypto.randomUUID();
  const committed = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const writer = vi
    .spyOn(local, 'renderAgentVideo')
    .mockImplementation(
      async (_context, _state, _command, _key, right, _signal, _progress, accept) => {
        expect(right).toBe(ticket);
        accept({
          state: 'ready',
          file: 'result.webm',
          verification: { audio: true, duration: 12, samples: [0, 6, 11.86] },
        });
        committed.resolve();
        await gate.promise;
      }
    );
  try {
    output.start(request, ticket);
    await committed.promise;
    expect(output.status(request.requestId, true)).toMatchObject({
      state: 'ready',
      file: 'result.webm',
      verification: { audio: true },
    });
    expect(output.start({ ...request, waitMs: 5 })).toMatchObject({
      state: 'ready',
      file: 'result.webm',
    });
    expect(() => output.start({ ...request, container: 'mp4' })).toThrow('request-conflict');
    expect(writer).toHaveBeenCalledOnce();
    expect(requests).toEqual([]);
    expect(io.encode).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
    writer.mockRestore();
  }
});

it('withholds the full shifted source frame when only its ramp tail overlaps a cover', async () => {
  const { clip, content, encode, read } = sourceProbe();
  clip.sourceStart = 1;
  clip.sourceEnd = 4;
  clip.syncOffset = 1;
  clip.rate = 2;
  clip.ramp = SpeedRamp.create(
    { sourceStart: 1, sourceEnd: 4, curve: 'smooth', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  ).store();
  // This packet begins at result time 0.5. At a constant 2x it would end before 0.43.
  const cover = createReviewRectangle(0.55, 0.75, 0);
  content.annotationEffects = { enabled: true, instances: [], shapeClips: [cover] };
  await expect(read([0.59375])).rejects.toThrow('protected-source:overlay:ms:594');
  await expect(read([0, 0.59375], true)).rejects.toThrow('protected-source:overlay:ms:594');
  expect(encode).not.toHaveBeenCalled();
  content.annotationEffects.shapeClips = [];
  const result = await read([0.59375]);
  expect(result).toMatchObject({
    frames: [{ mapping: [{ resultSlices: [{ start: 0.5 }] }] }],
  });
});
