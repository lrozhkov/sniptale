import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { createBookendImagePresentation } from '../../features/video/project/scene/bookend-media';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { editingTools, type EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { afterEach, expect, it, vi } from 'vitest';
import { createAgentOutput, type OutputContext } from './agent-output';

const io = vi.hoisted(() => ({
  decode: vi.fn(),
  probe: vi.fn(),
  render: vi.fn(),
  encode: vi.fn(),
  backup: vi.fn(),
  profile: vi.fn(),
}));
vi.mock('../../workflows/video-review/freeze-frame', () => ({
  readReviewFreezeFrame: io.decode,
  probeReviewVideo: io.probe,
}));
vi.mock('../../workflows/video-review/render-settings', () => ({
  resolveReviewOutputProfile: io.profile,
}));
vi.mock('../../workflows/video-review/export-lifecycle', () => ({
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
  ) => render({ edits: [], renderSettings: _settings }),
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
  output.start('version', 'one', 'video', true);
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(requests).toEqual(['/output/one/write', '/output/one/write', '/output/one/webm']);
  expect(output.status('one', false)).toMatchObject({
    state: 'ready',
    file: 'ready.webm',
    verification: 'unavailable',
  });
  const gate = Promise.withResolvers<typeof file>();
  io.encode.mockReturnValueOnce(gate.promise);
  output.start('version', 'two', 'video');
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
  output.start('version', 'one', 'archive');
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(requests).toEqual(['/output/one/write', '/output/one/zip']);
  io.encode.mockRejectedValue(new Error('private file details'));
  output.start('version', 'two', 'video');
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status('two', false)).toMatchObject({ state: 'failed', error: 'export-failed' });
});

it('reports missing audio encoding and allows a different container for just one job', async () => {
  const { output, context } = setup();
  const settings = { format: 'mp4', codec: 'avc', frameRate: 30 } as const;
  context.exporter.renderSettings = settings;
  io.encode.mockRejectedValue(new QuickEditExportUnavailable(['audio-encoder']));
  output.start('version', 'one', 'video');
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status('one', false)).toMatchObject({ state: 'failed', error: 'audio-encoder' });
  output.start('version', 'two', 'video', true, 'webm', {
    frameRate: 60,
    detailEnhancement: 'bicubic-sharpen',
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
    exporter: { index: { boundaries: [0, 40] } },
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
    const selection = 'profile' in speech && speech.profile?.selection;
    await call('tracks.read', { path: ['audio', 'original'] });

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
    // The mounted library exercises these three navigation contracts in standalone.test.tsx.
    const navigation = ['project.list', 'project.open', 'project.close'];
    // agent-session.test.ts validates the task queue responses against the same schemas.
    const queue = [
      'review.attach',
      'review.detach',
      'review.list',
      'review.next',
      'review.read',
      'review.resolve',
    ];
    expect([...checked, ...navigation, ...queue].sort()).toEqual(
      editingTools.map(({ name }) => name).sort()
    );
  } finally {
    gate.resolve();
    agent.close();
    await session.dispose();
  }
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
