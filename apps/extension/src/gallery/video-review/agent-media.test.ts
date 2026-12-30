import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { FONT_FILE_LIMIT } from '../../features/fonts/types';
import * as fontImport from '../../workflows/fonts/import';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { importGrantedFont } from './agent-media';
import { createGalleryAgentSession } from './agent-session';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import type { OutputContext } from './agent-output';

type PrepareSpeech =
  typeof import('../../workflows/video-review/text-voice').prepareReviewSpeechTake;

const io = vi.hoisted(() => ({
  generate: vi.fn(),
  speech: vi.fn<PrepareSpeech>(),
  cleanup: vi.fn(),
  catalog: vi.fn(),
  prepare: vi.fn(),
  audio: vi.fn(),
  apply: vi.fn(),
  decode: vi.fn(),
}));
vi.mock('../../workflows/ai-settings/query', () => ({
  requestAIScenarioModelSelection: io.catalog,
}));
vi.mock('../../workflows/video-review/text-voice', () => ({
  generateReviewTextVoice: io.generate,
  prepareReviewSpeechTake: io.speech,
  cleanupReviewTextVoicePreview: async (...args: unknown[]) => io.cleanup(...args),
}));
vi.mock('../../workflows/video-review/text-voice-local', () => ({
  prepareReviewLocalTextVoice: io.prepare,
}));
vi.mock('../../workflows/video-review/text-take-batch', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/text-take-batch')>()),
  applyReviewTextTakeBatch: io.apply,
}));
vi.mock('../../workflows/video-review/audio-import', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/audio-import')>()),
  prepareReviewAudio: io.audio,
}));
vi.mock('../../workflows/video-review/freeze-frame', () => ({ readReviewFreezeFrame: io.decode }));

function mount(timelineAudio = false, seconds = 8.69) {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  if (timelineAudio)
    advanced.audio.music = [
      {
        id: 'music',
        assetId: 'song',
        timeDomain: 'result',
        binding: 'timeline',
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        duration: seconds,
        timelineStart: 1,
        sourceOffset: 0,
      },
    ];
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:timeline',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const context = {
    resource: { session },
    exporter: { index: { boundaries: [0, 10], audioCodec: 'opus' } },
  } as unknown as OutputContext;
  const available = vi.fn(() => true);
  const agent = createGalleryAgentSession(session, available, () => context);
  const send = async (type: string, args: object) => {
    const { version } = await agent.execute({ type: 'project.inspect' });
    return agent.execute({ type, version, requestId: crypto.randomUUID(), ...args });
  };
  return {
    session,
    agent,
    available,
    send,
    edit: (edit: object) => send('timeline.edit', { edit }),
    close: async () => {
      agent.close();
      await session.dispose();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('applies cut, speed and decoded hold to the mounted timeline and rejects invalid proposals', async () => {
  const editor = mount();
  try {
    await editor.edit({ kind: 'cut', start: 2, end: 4, dissolve: { before: 0.2, after: 0.2 } });
    const speed = { kind: 'speed', start: 5, end: 7, rate: 2, audio: 'speed' };
    await expect(editor.edit({ ...speed, rate: 3 })).rejects.toThrow('unsupported-rate');
    await editor.edit(speed);
    await expect(editor.edit(speed)).rejects.toThrow('invalid-range');
    await expect(editor.edit({ kind: 'freeze', at: 3, duration: 1 })).rejects.toThrow(
      'removed-range'
    );
    expect(io.decode).not.toHaveBeenCalled();
    io.decode.mockResolvedValue({ frameTime: 8, frameDuration: 0.04 });
    await editor.edit({ kind: 'freeze', at: 8, duration: 1 });
    expect(await editor.agent.execute({ type: 'project.inspect' })).toMatchObject({
      resultDuration: 8,
      undo: 3,
    });
    await expect(
      editor.send('text.create', { text: 'cue', timeDomain: 'source', start: 5, end: 7 })
    ).resolves.toMatchObject({ start: 3, end: 4 });
    await expect(
      editor.send('voice.attach', { takes: [{ textId: 't', file: 'a.wav' }] })
    ).rejects.toThrow('save-required');
    await expect(editor.send('edit.batch', { operations: [speed] })).rejects.toThrow(
      'operation:0:invalid-request'
    );
  } finally {
    await editor.close();
  }
});

it('releases all audition URLs on partial denial and forwards admitted audio with its mix', async () => {
  const editor = mount();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('first'))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValue(new Response('new'));
  vi.stubGlobal('fetch', fetcher);
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  io.prepare.mockImplementation(async ({ fragmentId }) => ({
    clipId: fragmentId,
    url: 'blob:' + fragmentId,
  }));
  const take = { textId: 't', file: 'a.wav' };
  try {
    await expect(
      editor.send('voice.attach', { takes: [take, { ...take, file: 'unavailable.wav' }] })
    ).rejects.toThrow('take:1:unavailable');
    expect(io.apply).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith('blob:t');
    await expect(
      editor.send('voice.attach', { takes: [take], muteSource: true, volume: 0.7 })
    ).resolves.toMatchObject({ ids: ['t'] });
    expect(io.apply.mock.calls[0]?.[0].options).toMatchObject({ muteSource: true, volume: 0.7 });
    expect(revoke).toHaveBeenCalledTimes(2);
  } finally {
    await editor.close();
  }
});

it.each(['retry-publication', 'voice-commit-unknown'])(
  'resumes %s without committing again',
  async (failure) => {
    const { session, previews, commit, stored, replaceStored, read } = createTextTakeBatchFixture();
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
    const batch = await vi.importActual<
      typeof import('../../workflows/video-review/text-take-batch')
    >('../../workflows/video-review/text-take-batch');
    io.apply.mockImplementation(batch.applyReviewTextTakeBatch);
    vi.stubGlobal('fetch', async () => new Response('audio'));
    const publish = [vi.fn(), vi.fn()];
    if (failure === 'retry-publication') publish[1]!.mockRejectedValueOnce(new Error('failure'));
    else {
      const persist = commit.getMockImplementation()!;
      commit.mockImplementationOnce(async (input) => {
        await persist(input);
        throw new Error('lost acknowledgement');
      });
      read.mockRejectedValueOnce(new Error('canonical unavailable'));
    }
    for (const [index, preview] of previews.entries()) {
      io.prepare.mockResolvedValueOnce(preview);
      io.audio.mockResolvedValueOnce({
        assetId: 'project-asset:asset-' + index,
        duration: 1,
        protect: vi.fn(),
        publish: publish[index],
      });
    }
    const request = {
      type: 'voice.attach',
      takes: previews.map((_, i) => ({ file: 'a.wav', textId: 'text-' + i })),
      requestId: crypto.randomUUID(),
      version: (await agent.execute({ type: 'project.inspect' })).version,
    };
    try {
      await expect(agent.execute(request)).rejects.toThrow(failure);
      expect(stored().workspace.history).toHaveLength(1);
      if (failure === 'voice-commit-unknown') expect(publish[0]).not.toHaveBeenCalled();
      const { version } = await agent.execute({ type: 'project.inspect' });
      await expect(
        agent.execute({ ...request, version, requestId: crypto.randomUUID() })
      ).rejects.toThrow('publication-pending');
      await expect(agent.execute(request)).resolves.toMatchObject({ ids: ['take-0', 'take-1'] });
      expect(commit).toHaveBeenCalledOnce();
      expect(publish[0]).toHaveBeenCalledOnce();
      expect(publish[1]).toHaveBeenCalledTimes(failure === 'retry-publication' ? 2 : 1);
      expect(stored().workspace.history).toHaveLength(1);
      expect(io.prepare).toHaveBeenCalledTimes(2);
      await agent.execute({
        type: 'timeline.edit',
        requestId: crypto.randomUUID(),
        version: (await agent.execute({ type: 'project.inspect' })).version,
        edit: { kind: 'cut', start: 0, end: 2 },
      });
      const slices = [{ resultSlices: [] }, { resultSlices: [{ start: 1, end: 2 }] }];
      expect(await agent.execute({ type: 'project.inspect' })).toMatchObject({
        text: slices,
        voiceover: [
          { binding: 'timeline', resultSlices: [{ start: 0, end: 1 }] },
          { binding: 'timeline', resultSlices: [{ start: 3, end: 4 }] },
        ],
      });
    } finally {
      agent.close();
      await session.dispose();
    }
  }
);

it('projects visual intervals through cut, speed and freeze', async () => {
  const editor = mount();
  const bounds = { start: 7, end: 9, timeDomain: 'result' };
  const title = { ...bounds, type: 'title.create', text: 'Visible' };
  const inspect = () => editor.agent.execute({ type: 'project.inspect' });
  try {
    await editor.send('edit.batch', {
      operations: [
        title,
        { ...title, start: 2, end: 3, text: 'Hidden' },
        { ...bounds, type: 'focus.create', centerX: 0.5, centerY: 0.5, scale: 2 },
      ],
    });
    const check = async (start: number) => {
      const expected = { resultSlices: [{ start, end: start + 2 }] };
      expect(await inspect()).toMatchObject({
        focus: [expected],
        titles: expect.arrayContaining([
          expect.objectContaining(expected),
          expect.objectContaining({ text: 'Hidden', resultSlices: [] }),
        ]),
      });
    };
    await editor.edit({ kind: 'cut', start: 1, end: 4 });
    await check(4);
    await editor.edit({ kind: 'speed', start: 4, end: 6, rate: 2, audio: 'speed' });
    await check(3);
    io.decode.mockResolvedValue({ frameTime: 6.5, frameDuration: 0.04 });
    await editor.edit({ kind: 'freeze', at: 6.5, duration: 1 });
    expect(
      await editor.agent.execute({
        type: 'project.inspect',
        scenes: [
          {
            seconds: 40,
            source: [
              { start: 0, end: 5 },
              { start: 3, end: 8.5 },
            ],
          },
          { seconds: 7, source: [] },
        ],
      })
    ).toMatchObject({ rhythm: { budget: { deficitSeconds: 38.5 } } });
    expect(await editor.agent.execute({ type: 'project.inspect', rhythm: true })).toMatchObject({
      rhythm: {
        holdSeconds: 1,
        resultDuration: 7,
        zoomSeconds: 2,
        titleSeconds: 2,
        emphasisSeconds: 2,
      },
    });
    await check(4);
  } finally {
    await editor.close();
  }
});

it('opens a font publication before reading the grant and preserves each successful status', async () => {
  const upload = vi.fn<ReturnType<typeof fontImport.beginFontImport>>();
  const begin = vi.spyOn(fontImport, 'beginFontImport').mockReturnValue(upload);
  const download = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockReturnValueOnce(download.promise);
  vi.stubGlobal('fetch', fetcher);
  const { signal } = new AbortController();
  const load = () => importGrantedFont('My Face.WOFF2', signal, () => {});
  upload.mockResolvedValueOnce('added');
  const pending = load();
  expect(begin).toHaveBeenCalledOnce();
  expect(begin.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]!);
  expect(fetcher).toHaveBeenCalledWith(
    '/media/My%20Face.WOFF2',
    expect.objectContaining({ signal })
  );
  expect(upload).not.toHaveBeenCalled();
  download.resolve(new Response('data'));
  await expect(pending).resolves.toBe('added');
  expect(upload.mock.calls[0]![0]).toMatchObject({ name: 'My Face.WOFF2', size: 4 });
  for (const status of ['duplicate', 'restored'] as const) {
    fetcher.mockResolvedValueOnce(new Response('data'));
    upload.mockResolvedValueOnce(status);
    await expect(load()).resolves.toBe(status);
  }
});

it('refuses missing, mismatched and oversized font grants before publication', async () => {
  const upload = vi.fn<ReturnType<typeof fontImport.beginFontImport>>();
  vi.spyOn(fontImport, 'beginFontImport').mockReturnValue(upload);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { signal } = new AbortController();
  const load = (name = 'face.ttf') => importGrantedFont(name, signal, () => {});
  await expect(load('bad.png')).rejects.toThrow('invalid-font');
  await expect(load('../other.ttf')).rejects.toThrow('invalid-font');
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(load()).rejects.toThrow('font-unavailable');
  const large = new Response('body', {
    headers: { 'content-length': String(FONT_FILE_LIMIT + 1) },
  });
  fetcher.mockResolvedValueOnce(large);
  await expect(load()).rejects.toThrow('font-too-large');
  expect(large.bodyUsed).toBe(false);
  fetcher.mockResolvedValueOnce(new Response(new Uint8Array(FONT_FILE_LIMIT + 1)));
  await expect(load()).rejects.toThrow('font-too-large');
  expect(upload).not.toHaveBeenCalled();
  for (const [status, code] of [
    ['invalid', 'invalid-font'],
    ['cancelled', 'stale'],
    ['failed', 'font-import-failed'],
  ] as const) {
    fetcher.mockResolvedValueOnce(new Response('data'));
    upload.mockResolvedValueOnce(status);
    await expect(load()).rejects.toThrow(code);
  }
});

it('rejects a stale font grant and disallows selecting a font as an image', async () => {
  const editor = mount();
  const upload = vi.fn<ReturnType<typeof fontImport.beginFontImport>>();
  vi.spyOn(fontImport, 'beginFontImport').mockReturnValue(upload);
  const download = Promise.withResolvers<Response>();
  const fetcher = vi.fn(() => download.promise);
  vi.stubGlobal('fetch', fetcher);
  try {
    await expect(
      editor.send('media.import', { file: 'face.ttf', target: 'background' })
    ).rejects.toThrow('invalid-request');
    await expect(editor.send('media.import', { file: 'face.png', target: 'font' })).rejects.toThrow(
      'invalid-request'
    );
    expect(fetcher).not.toHaveBeenCalled();
    const { version } = await editor.agent.execute({ type: 'project.inspect' });
    const pending = editor.agent.execute({
      type: 'media.import',
      target: 'font',
      file: 'face.ttf',
      requestId: crypto.randomUUID(),
      version,
    });
    expect(fetcher).toHaveBeenCalledOnce();
    editor.agent.close();
    download.resolve(new Response('data'));
    await expect(pending).rejects.toThrow('closed');
    expect(upload).not.toHaveBeenCalled();
  } finally {
    await editor.close();
  }
});

it('checks font access before a write or duplicate and keeps accepted writes', async () => {
  const editor = mount();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('data'))
  );
  const upload = vi.fn<ReturnType<typeof fontImport.beginFontImport>>();
  vi.spyOn(fontImport, 'beginFontImport').mockReturnValue(upload);
  const write = vi.fn();
  const load = () => editor.send('media.import', { file: 'Book.otf', target: 'font' });
  try {
    upload.mockImplementationOnce(async (_file, check) => {
      editor.available.mockReturnValue(false);
      check?.();
      write();
      return 'added';
    });
    await expect(load()).rejects.toThrow('stale');
    expect(write).not.toHaveBeenCalled();

    editor.available.mockReturnValue(true);
    upload.mockImplementationOnce(async () => {
      editor.available.mockReturnValue(false);
      return 'duplicate';
    });
    await expect(load()).rejects.toThrow('stale');

    editor.available.mockReturnValue(true);
    upload.mockImplementationOnce(async (_file, check) => {
      check?.();
      write();
      editor.available.mockReturnValue(false);
      return 'added';
    });
    await expect(load()).resolves.toMatchObject({ font: 'added' });
    expect(write).toHaveBeenCalledOnce();
  } finally {
    await editor.close();
  }
});

it('returns only the font status and keeps project history unchanged', async () => {
  const editor = mount();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('data'))
  );
  vi.spyOn(fontImport, 'beginFontImport').mockReturnValue(async () => 'added');
  try {
    const before = await editor.agent.execute({ type: 'project.inspect' });
    await expect(
      editor.send('media.import', { file: 'Book.otf', target: 'font' })
    ).resolves.toEqual({
      version: before.version,
      dirty: false,
      font: 'added',
    });
    expect(await editor.agent.execute({ type: 'project.inspect' })).toEqual(before);
  } finally {
    await editor.close();
  }
});

it('rejects stale image preparation', async () => {
  const editor = mount();
  const download = Promise.withResolvers<Response>();
  const fetcher = vi.fn(() => download.promise);
  vi.stubGlobal('fetch', fetcher);
  const write = vi.spyOn(editor.session, 'commitDurable');
  const { version } = await editor.agent.execute({ type: 'project.inspect' });
  const request = {
    type: 'media.import',
    version,
    requestId: crypto.randomUUID(),
    target: 'background',
    file: 'photo.png',
  };
  const pending = editor.agent.execute(request);
  expect(fetcher).toHaveBeenCalledOnce();
  editor.agent.close();
  download.resolve(new Response('data'));
  await expect(pending).rejects.toThrow('closed');
  expect(write).not.toHaveBeenCalled();
  const reopened = mount();
  await expect(reopened.agent.execute(request)).rejects.toThrow('stale');
  await reopened.close();
  await editor.close();
});

async function directSpeechSession() {
  const { session, stored, replaceStored, commit } = createTextTakeBatchFixture(0);
  const initial = stored();
  initial.workspace.advanced.ui.mode = 'advanced';
  replaceStored(initial);
  session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
  const context = {
    resource: { session },
    exporter: { index: { boundaries: [0, 40], audioCodec: 'opus' } },
  } as unknown as OutputContext;
  let loaded = context;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => loaded
  );
  const batch = await vi.importActual<
    typeof import('../../workflows/video-review/text-take-batch')
  >('../../workflows/video-review/text-take-batch');
  io.apply.mockImplementation(batch.applyReviewTextTakeBatch);
  const selection = {
    modelId: crypto.randomUUID(),
    approvedProviderId: crypto.randomUUID(),
    approvedModelCode: 'test',
    approvedDestination: 'sha256:' + '1'.repeat(64),
  };
  const speech = { voiceId: 'default', responseFormat: 'mp3', speed: 1.2 };
  io.catalog.mockResolvedValue({
    resolution: { modelId: selection.modelId },
    models: [
      {
        id: selection.modelId,
        modelCode: 'test',
        providerId: selection.approvedProviderId,
        audio: { speech },
      },
    ],
    providers: [
      { id: selection.approvedProviderId, destinationBinding: selection.approvedDestination },
    ],
  });
  io.speech.mockImplementation(async (_session, _signal, start, basis) => {
    const clipId = 'take-' + io.speech.mock.calls.length;
    return {
      ...basis,
      scope: start.scope,
      textSnapshot: { ...basis.textSnapshot, end: 1 },
      clipId,
      duration: 1,
      blob: new Blob(['audio'], { type: 'audio/mpeg' }),
      url: 'blob:' + clipId,
      staged: { id: 'staged-' + clipId, mimeType: 'audio/mpeg', size: 5 },
    };
  });
  io.audio.mockImplementation(async (_file, _signal, { clipId }) => ({
    assetId: 'project-asset:' + clipId,
    duration: 1,
    protect: vi.fn(),
    publish: vi.fn(),
    cancel: vi.fn(),
  }));
  const inspect = () => agent.execute({ type: 'project.inspect' });
  const request = {
    type: 'voice.generate',
    requestId: crypto.randomUUID(),
    version: (await inspect()).version,
    selection,
    draft: { text: ' First \r\n\nSecond  ', at: 2 },
  };
  return {
    session,
    agent,
    inspect,
    request,
    replaceSession: (replacement: typeof session) => {
      loaded = { ...context, resource: { ...context.resource, session: replacement } };
    },
    speech,
    commit,
    close: async () => {
      agent.close();
      await session.dispose();
    },
  };
}

it('attaches direct speech with defaults without creating or exposing a cue', async () => {
  const { agent, inspect, request, speech, close } = await directSpeechSession();
  try {
    await expect(agent.execute({ type: 'voice.profile' })).resolves.toMatchObject({
      version: request.version,
      profile: { selection: request.selection, voiceId: speech.voiceId },
    });
    await expect(agent.execute(request)).resolves.toMatchObject({ ids: ['take-1', 'take-2'] });
    expect(io.speech.mock.calls.map(([, , start]) => start.text)).toEqual(['First', 'Second']);
    expect(io.speech.mock.calls[0]![2]).toMatchObject({
      profile: speech,
      approvedSelection: request.selection,
    });
    expect(io.generate).not.toHaveBeenCalled();
    const after = await inspect();
    expect(after).toMatchObject({
      undo: 1,
      voiceover: [
        { id: 'take-1', start: 2, duration: 1, muteSource: false, volume: 1 },
        { id: 'take-2', start: 3, duration: 1, muteSource: false, volume: 1 },
      ],
      text: [],
    });
    expect(JSON.stringify(after)).not.toMatch(/textId|First|Second/);
  } finally {
    await close();
  }
});

it('moves the complete direct speech batch with captions without another paid request', async () => {
  const { agent, inspect, request, commit, close } = await directSpeechSession();
  try {
    const profile = {
      voiceId: 'narrator',
      speed: 0.8,
      responseFormat: 'wav',
      instructions: 'Softly.',
    };
    const draft = { ...request.draft, ...profile, subtitles: true, end: 3 };
    const initial = { ...request, draft, muteSource: true, volume: 0.6 };
    await expect(agent.execute(initial)).rejects.toThrow('retry-attachment');
    expect(commit).not.toHaveBeenCalled();
    expect(await inspect()).toMatchObject({ voiceover: [], text: [], undo: 0 });
    const moved = { ...draft, at: 6, end: 8, reuseRequestId: request.requestId };
    for (const change of [
      { reuseRequestId: crypto.randomUUID() },
      { text: 'Different' },
      { speed: 1.1 },
      { subtitles: false },
    ]) {
      await expect(
        agent.execute({
          ...initial,
          requestId: crypto.randomUUID(),
          draft: { ...moved, ...change },
        })
      ).rejects.toThrow('take-unavailable');
    }
    const result = await agent.execute({
      ...initial,
      requestId: crypto.randomUUID(),
      draft: moved,
    });
    expect(result).toMatchObject({ ids: ['take-1', 'take-2'] });
    expect(commit).toHaveBeenCalledOnce();
    expect(io.speech).toHaveBeenCalledTimes(2);
    const ids = io.speech.mock.calls.map(([, , start, basis]) => {
      expect(start.profile).toEqual(profile);
      return basis.textSnapshot.textId;
    });
    const expected = {
      voiceover: ids.map((textId, i) => ({
        textId,
        start: 6 + i,
        duration: 1,
        volume: 0.6,
        muteSource: true,
        resultSlices: [{ start: 6 + i, end: 7 + i }],
      })),
      text: ids.map((id, i) => ({ id, text: i ? 'Second' : 'First', start: 6 + i, end: 7 + i })),
    };
    expect(await inspect()).toMatchObject(expected);
    const undone = await agent.execute({
      type: 'history.undo',
      version: result.version,
      requestId: crypto.randomUUID(),
    });
    expect(await inspect()).toMatchObject({ text: [], voiceover: [] });
    await agent.execute({
      type: 'history.redo',
      version: undone.version,
      requestId: crypto.randomUUID(),
    });
    expect(await inspect()).toMatchObject(expected);
    expect(io.speech).toHaveBeenCalledTimes(2);
  } finally {
    await close();
  }
});

it('refuses stale, unapproved, unavailable and locked direct requests before synthesis', async () => {
  const { session, agent, request, close } = await directSpeechSession();
  try {
    await expect(agent.execute({ ...request, version: crypto.randomUUID() })).rejects.toThrow(
      'stale'
    );
    await expect(
      agent.execute({
        ...request,
        selection: { ...request.selection, approvedModelCode: 'other' },
      })
    ).rejects.toThrow('model-unavailable');
    // The failed selection consumed its request ID. A new edit needs a fresh identity.
    await expect(agent.execute(request)).rejects.toThrow('take-unavailable');
    for (const [changes, reason] of [
      [{ text: 'x'.repeat(4097) }, 'invalid-request'],
      [{ text: 'line\n'.repeat(129) }, 'invalid-request'],
      [{ at: 41 }, 'duration'],
      [{ reuseRequestId: crypto.randomUUID() }, 'take-unavailable'],
    ] as const)
      await expect(
        agent.execute({
          ...request,
          requestId: crypto.randomUUID(),
          draft: { ...request.draft, ...changes },
        })
      ).rejects.toThrow(reason);
    session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks = { text: true };
    await expect(
      agent.execute({
        ...request,
        requestId: crypto.randomUUID(),
        version: (await agent.execute({ type: 'project.inspect' })).version,
        draft: { ...request.draft, subtitles: true },
      })
    ).rejects.toThrow('track-locked');
    expect(io.speech).not.toHaveBeenCalled();
    expect(io.apply).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it('requires explicit payment for only missing lines and never attaches partial speech', async () => {
  const { agent, inspect, request, close } = await directSpeechSession();
  try {
    io.speech
      .mockImplementationOnce(io.speech.getMockImplementation()!)
      .mockRejectedValueOnce(new Error('speech:refused'));
    const input = { ...request, draft: { ...request.draft, text: 'one\ntwo\nthree' } };
    await expect(agent.execute(input)).rejects.toThrow('speech-incomplete:1:2');
    await expect(agent.execute(input)).rejects.toThrow('take-unavailable');
    const reuse = { ...input.draft, reuseRequestId: input.requestId };
    for (const change of [
      {},
      { generateRemaining: 1 },
      { generateRemaining: 3 },
      { generateRemaining: 2, voiceId: 'other' },
    ])
      await expect(
        agent.execute({ ...input, requestId: crypto.randomUUID(), draft: { ...reuse, ...change } })
      ).rejects.toThrow('take-unavailable');
    expect(io.speech).toHaveBeenCalledTimes(2);
    expect(io.cleanup).not.toHaveBeenCalled();
    expect(io.apply).not.toHaveBeenCalled();
    expect(await inspect()).toMatchObject({ text: [], voiceover: [], undo: 0 });
    const resume = {
      ...input,
      requestId: crypto.randomUUID(),
      draft: { ...reuse, generateRemaining: 2 },
    };
    await expect(agent.execute(resume)).resolves.toMatchObject({
      ids: ['take-1', 'take-3', 'take-4'],
    });
    expect(io.speech.mock.calls.map(([, , start]) => start.text)).toEqual([
      'one',
      'two',
      'two',
      'three',
    ]);
    expect(io.cleanup).toHaveBeenCalledTimes(3);
    expect(io.apply).toHaveBeenCalledOnce();
    expect(await inspect()).toMatchObject({ text: [], undo: 1 });
  } finally {
    await close();
  }
});

it('does not replace expired direct takes with paid generation', async () => {
  const { agent, request, close } = await directSpeechSession();
  try {
    io.audio.mockRejectedValueOnce(new Error('storage'));
    await expect(agent.execute(request)).rejects.toThrow('retry-attachment');
    const expiresAt = io.speech.mock.calls[0]![3].expiresAt;
    vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
    await expect(
      agent.execute({
        ...request,
        requestId: crypto.randomUUID(),
        draft: { ...request.draft, at: 5, reuseRequestId: request.requestId },
      })
    ).rejects.toThrow('take-unavailable');
    await expect(agent.execute(request)).rejects.toThrow('take-unavailable');
    expect(io.speech).toHaveBeenCalledTimes(2);
    expect(io.cleanup).toHaveBeenCalledTimes(2);
    expect(io.apply).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

it('stops direct synthesis when the loaded project changes during a response', async () => {
  const { agent, request, replaceSession, close } = await directSpeechSession();
  const replacement = createTextTakeBatchFixture(0);
  try {
    const speak = io.speech.getMockImplementation()!;
    io.speech.mockImplementationOnce(async (...args) => {
      const result = await speak(...args);
      replaceSession(replacement.session);
      return result;
    });
    await expect(agent.execute(request)).rejects.toThrow('stale');
    await expect(agent.execute({ ...request, requestId: crypto.randomUUID() })).rejects.toThrow(
      'stale'
    );
    expect(io.speech).toHaveBeenCalledOnce();
    expect(io.cleanup).toHaveBeenCalledOnce();
    expect(io.apply).not.toHaveBeenCalled();
  } finally {
    await replacement.session.dispose();
    await close();
  }
});

it.each([
  { audio: true, muteSource: true, lock: 'originalAudio' },
  { audio: false, muteSource: true, lock: 'originalAudio' },
  { audio: true, muteSource: false, lock: 'voiceover' },
  { audio: null, muteSource: true },
  { audio: false, muteSource: true },
  { audio: true, muteSource: true },
  { audio: true, muteSource: false, retry: true },
  { audio: false, muteSource: false },
])(
  'checks source audio before generating narration $audio $muteSource $lock',
  async ({ audio, muteSource, retry, lock }) => {
    const batch = await vi.importActual<
      typeof import('../../workflows/video-review/text-take-batch')
    >('../../workflows/video-review/text-take-batch');
    io.apply.mockImplementation(batch.applyReviewTextTakeBatch);
    const modelId = crypto.randomUUID(),
      providerId = crypto.randomUUID(),
      destinationBinding = 'sha256:' + '1'.repeat(64);
    const { session, previews, commit, stored, replaceStored } = createTextTakeBatchFixture(1);
    const initial = stored();
    initial.workspace.advanced.ui.mode = 'advanced';
    if (lock) {
      initial.workspace.advanced.ui.lockedTracks = { [lock]: true };
      session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks = { [lock]: true };
    }
    replaceStored(initial);
    session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
    const context = {
      resource: { session },
      exporter: {
        index: audio === null ? null : { boundaries: [0, 40], audioCodec: audio ? 'opus' : null },
      },
    } as unknown as OutputContext;
    const agent = createGalleryAgentSession(
      session,
      () => true,
      () => context
    );
    io.catalog.mockResolvedValue({
      models: [
        { id: modelId, modelCode: 'test', providerId, audio: { speech: { voiceId: 'voice' } } },
      ],
      providers: [{ id: providerId, destinationBinding }],
    });
    io.generate.mockResolvedValue(previews[0]);
    io.audio.mockResolvedValue({
      assetId: 'project-asset:asset-0',
      duration: 1,
      protect: vi.fn(),
      publish: vi.fn(),
    });
    try {
      const { version } = await agent.execute({ type: 'project.inspect' });
      const request = {
        type: 'voice.generate',
        textId: 'text-0',
        requestId: crypto.randomUUID(),
        version,
        selection: {
          modelId,
          approvedProviderId: providerId,
          approvedDestination: destinationBinding,
          approvedModelCode: 'test',
        },
        muteSource,
      };
      if (lock && audio) {
        const code =
          lock === 'voiceover' ? 'track-locked:voiceover' : 'track-locked:original-audio';
        await expect(agent.execute(request)).rejects.toThrow(code);
        expect(io.generate).not.toHaveBeenCalled();
        expect(commit).not.toHaveBeenCalled();
        const unlocked = await agent.execute({
          type: 'tracks.switch',
          requestId: crypto.randomUUID(),
          version,
          locked: { [lock]: false },
        });
        const saved = await agent.execute({
          type: 'project.save',
          requestId: crypto.randomUUID(),
          version: unlocked.version,
        });
        request.version = saved.version;
      }
      if (retry) {
        io.audio.mockRejectedValueOnce(new Error('temporary-storage-failure'));
        await expect(agent.execute(request)).rejects.toThrow('retry-attachment');
        expect(commit).not.toHaveBeenCalled();
      }
      const result = agent.execute(request);
      if (audio === null) {
        await expect(result).rejects.toThrow('indexing');
        expect(io.generate).not.toHaveBeenCalled();
        expect(commit).not.toHaveBeenCalled();
        return;
      }
      await expect(result).resolves.toMatchObject({
        ids: ['take-0'],
        ...(!audio && muteSource ? { warning: 'source-silent' } : {}),
      });
      expect(io.generate).toHaveBeenCalledOnce();
      expect(commit).toHaveBeenCalledOnce();
      expect(await agent.execute({ type: 'project.inspect' })).toMatchObject({
        voiceover: [{ muteSource: audio && muteSource }],
      });
      if (audio && muteSource) {
        session.setAutosaveEnabled(false);
        const change = async (edit?: object) =>
          agent.execute({
            type: edit ? 'timeline.edit' : 'history.undo',
            requestId: crypto.randomUUID(),
            version: (await agent.execute({ type: 'project.inspect' })).version,
            ...(edit ? { edit } : {}),
          });
        const target = { kind: 'object', id: 'audio/voiceover/@take-0' };
        await change({
          ...target,
          action: 'duplicate',
          changes: [{ action: 'set', path: ['timelineStart'], value: 3 }],
        });
        const read = () => session.getSnapshot().document.advancedContent.audio;
        const copy = read().voiceover[1]!;
        expect(copy.timelineStart).toBe(3);
        await expect(
          change({
            kind: 'object',
            id: 'audio',
            action: 'update',
            changes: [
              {
                path: ['voiceover', '@take-0'],
                action: 'merge',
                value: { assetId: 'project-asset:other' },
              },
            ],
          })
        ).rejects.toThrow('protected-field');
        expect(read().original.mutes).toEqual([
          expect.objectContaining({ clipId: 'take-0' }),
          expect.objectContaining({ clipId: copy.id }),
        ]);
        await change({ ...target, action: 'delete' });
        expect(read().original.mutes).toEqual([expect.objectContaining({ clipId: copy.id })]);
        await change();
        expect(read().voiceover).toHaveLength(2);
        expect(read().original.mutes).toHaveLength(2);
        await change();
        expect(read().voiceover).toHaveLength(1);
        expect(read().original.mutes).toEqual([expect.objectContaining({ clipId: 'take-0' })]);
      }
    } finally {
      agent.close();
      await session.dispose();
    }
  }
);

it('previews cuts, holds and styling and commits all or none under a single undo', async () => {
  const editor = mount();
  const timeline = [
    { kind: 'cut', start: 1, end: 3, dissolve: { before: 0.2, after: 0.2 } },
    { kind: 'freeze', at: 4, duration: 1 },
  ];
  const range = { start: 2, end: 3, timeDomain: 'result' };
  const operations = [
    { type: 'title.create', text: 'After cut', ...range },
    { type: 'focus.create', centerX: 0.5, centerY: 0.5, scale: 2, ...range },
  ];
  const inspect = () => editor.agent.execute({ type: 'project.inspect' });
  io.decode.mockResolvedValue({ frameTime: 4, frameDuration: 0.04 });
  try {
    await expect(
      editor.send('edit.batch', {
        timeline: [
          timeline[0],
          { kind: 'freeze', at: 2, duration: 1 },
          { kind: 'speed', start: 4, end: 5, rate: 1.123, audio: 'speed' },
        ],
        operations: [{ ...operations[0], end: 100 }],
        dryRun: true,
      })
    ).resolves.toMatchObject({
      applied: false,
      results: [],
      issues: [
        { section: 'timeline', index: 1, code: 'removed-range' },
        { section: 'timeline', index: 2, code: 'unsupported-rate', path: ['rate'] },
        { section: 'operations', index: 0, code: 'invalid-range' },
      ],
    });
    await expect(
      editor.send('edit.batch', { timeline, operations, dryRun: true })
    ).resolves.toMatchObject({ applied: false, rhythm: { resultDuration: 9, holdSeconds: 1 } });
    await expect(
      editor.send('edit.batch', {
        timeline,
        operations: [...operations, { ...operations[0], end: 100 }],
      })
    ).rejects.toThrow('operation:2:invalid-range');
    expect(await inspect()).toMatchObject({ edits: [], undo: 0, titles: [] });
    await editor.send('edit.batch', { timeline, operations });
    expect(await inspect()).toMatchObject({
      resultDuration: 9,
      undo: 1,
      titles: [{ text: 'After cut' }],
    });
    await editor.send('history.undo', {});
    expect(await inspect()).toMatchObject({ edits: [], undo: 0, titles: [], resultDuration: 10 });
    await editor.send('history.redo', {});
    expect(await inspect()).toMatchObject({
      resultDuration: 9,
      undo: 1,
      titles: [{ text: 'After cut' }],
    });
  } finally {
    await editor.close();
  }
});

it('rejects stale presentation video before requesting the next part', async () => {
  const editor = mount();
  const download = Promise.withResolvers<Response>();
  const fetcher = vi.fn(() => download.promise);
  vi.stubGlobal('fetch', fetcher);
  const write = vi.spyOn(editor.session, 'commitDurable');
  const { version } = await editor.agent.execute({ type: 'project.inspect' });
  const pending = editor.agent.execute({
    type: 'media.import',
    version,
    requestId: crypto.randomUUID(),
    target: 'intro',
    file: 'clip.mp4',
  });
  editor.agent.close();
  download.resolve(
    new Response(new Uint8Array(1024 * 1024), { headers: { 'x-sniptale-size': '1048577' } })
  );
  await expect(pending).rejects.toThrow('closed');
  expect(fetcher).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it('round trips the implicit scene scope across direct and addressed timeline edits', async () => {
  const editor = mount();
  try {
    const inserted = await editor.edit({
      kind: 'transition',
      start: 2,
      end: 4,
      split: 3,
      effect: { type: 'dissolve', scope: 'video' },
    });
    if (!('id' in inserted)) throw Error('missing-edit');
    const { id } = inserted;
    const inspect = () => editor.agent.execute({ type: 'project.inspect' });
    const changes = [{ action: 'set', path: ['effect', 'scope'], value: 'scene' }];
    const patch = {
      edit: { kind: 'object', action: 'update', id: 'edits/@' + id, changes },
    };
    const before = await inspect();
    await editor.send('timeline.edit', { ...patch, dryRun: true });
    expect(await inspect()).toEqual(before);
    await editor.send('timeline.edit', patch);
    expect(await inspect()).not.toHaveProperty(['edits', '0', 'effect', 'scope']);
    await editor.send('history.undo', {});
    expect(await inspect()).toMatchObject({ edits: [{ effect: { scope: 'video' } }] });
    await editor.edit({ kind: 'update', id, changes });
    expect(await inspect()).not.toHaveProperty(['edits', '0', 'effect', 'scope']);
  } finally {
    await editor.close();
  }
});

it('keeps the timeline audio overflow reason on batch preview and commit', async () => {
  const editor = mount(true);
  try {
    const input = {
      timeline: [{ kind: 'cut', start: 2, end: 6.85 }],
      operations: [{ type: 'title.create', timeDomain: 'result', start: 0, end: 1, text: 'A' }],
    };
    await expect(editor.send('edit.batch', { ...input, dryRun: true })).resolves.toMatchObject({
      applied: false,
      issues: [{ section: 'timeline', index: 0, code: 'audio-outside-timeline' }],
    });
    await expect(editor.send('edit.batch', input)).rejects.toThrow(
      'timeline:0:audio-outside-timeline'
    );
    expect(editor.session.getSnapshot().document.edits).toHaveLength(0);
  } finally {
    await editor.close();
  }
});

it('recuts existing intervals by address with one undo, including an intermediate overflow', async () => {
  const editor = mount(true, 8);
  const current = () => editor.session.getSnapshot().document;
  const change = (start: number, end: number) => [
    { action: 'set', path: ['start'], value: start },
    { action: 'set', path: ['end'], value: end },
  ];
  try {
    await editor.edit({ kind: 'cut', start: 0, end: 0.5 });
    await editor.edit({ kind: 'cut', start: 2, end: 2.4 });
    const original = current();
    const first = original.edits.find((c) => c.start === 0)!;
    const second = original.edits.find((c) => c.start === 2)!;
    const input = {
      timeline: [
        { kind: 'update', id: 'edits/@' + first.id, changes: change(2, 2.6) },
        { kind: 'duplicate', id: second.id, changes: change(4, 4.4) },
        { kind: 'delete', id: second.id },
      ],
      operations: [],
    };
    const bad = { ...input, timeline: [...input.timeline, { kind: 'delete', id: 'edits/@gone' }] };
    await expect(editor.send('edit.batch', { ...bad, dryRun: true })).resolves.toMatchObject({
      applied: false,
      issues: [{ section: 'timeline', index: 3, code: 'missing-item', path: ['id'] }],
    });
    await expect(editor.send('edit.batch', bad)).rejects.toThrow('timeline:3:missing-item');
    expect(current()).toBe(original);
    await expect(editor.send('edit.batch', { ...input, dryRun: true })).resolves.toMatchObject({
      applied: false,
      timeline: [
        { id: first.id, start: 2, end: 2.6 },
        { start: 4, end: 4.4 },
        { id: second.id, deleted: true },
      ],
      affected: expect.arrayContaining(['edits/@' + first.id, 'edits/@' + second.id]),
      resultDuration: 9,
    });
    expect(current()).toBe(original);
    await editor.send('edit.batch', input);
    expect(
      current()
        .edits.map((e) => e.start)
        .sort()
    ).toEqual([2, 4]);
    expect(current().advancedContent.audio.music).toEqual(original.advancedContent.audio.music);
    await editor.send('history.undo', {});
    expect(current()).toEqual(original);
    await editor.send('history.redo', {});
    expect(
      current()
        .edits.map((e) => e.start)
        .sort()
    ).toEqual([2, 4]);
  } finally {
    await editor.close();
  }
});

it('rejects a stale recut after a manual edit during frame decoding', async () => {
  const editor = mount();
  const started = Promise.withResolvers<void>();
  const frame = Promise.withResolvers<{ frameTime: number; frameDuration: number }>();
  try {
    await editor.edit({ kind: 'cut', start: 0, end: 1 });
    const { id } = editor.session.getSnapshot().document.edits[0]!;
    io.decode.mockImplementationOnce(() => {
      started.resolve();
      return frame.promise;
    });
    const pending = editor.send('edit.batch', {
      timeline: [
        { kind: 'delete', id },
        { kind: 'freeze', at: 4, duration: 1 },
      ],
      operations: [],
    });
    await started.promise;
    await editor.session.commit({
      target: 'annotation',
      before: null,
      id: crypto.randomUUID(),
      at: 1,
      after: { id: 'manual', text: 'User', anchor: { kind: 'point', time: 1 } },
    });
    const manual = editor.session.getSnapshot().document;
    frame.resolve({ frameTime: 4, frameDuration: 0.04 });
    await expect(pending).rejects.toThrow('stale');
    expect(editor.session.getSnapshot().document).toBe(manual);
    expect(manual.edits).toHaveLength(1);
  } finally {
    await editor.close();
  }
});

it('removes 37 cuts in a single undo step', async () => {
  const editor = mount();
  try {
    const timeline = Array.from({ length: 37 }, (_, i) => ({
      kind: 'cut',
      start: i / 5,
      end: i / 5 + 0.1,
    }));
    await editor.send('edit.batch', { timeline, operations: [] });
    const original = editor.session.getSnapshot().document;
    expect(original.edits).toHaveLength(37);
    await editor.send('edit.batch', {
      timeline: original.edits.map(({ id }) => ({ kind: 'delete', id })),
      operations: [],
    });
    expect(editor.session.getSnapshot().document.edits).toEqual([]);
    await editor.send('history.undo', {});
    expect(editor.session.getSnapshot().document).toEqual(original);
  } finally {
    await editor.close();
  }
});

it('re-reads a moved freeze and attributes a collision to the changed edge', async () => {
  const editor = mount();
  try {
    io.decode.mockResolvedValueOnce({ frameTime: 4, frameDuration: 0.04 });
    await editor.edit({ kind: 'freeze', at: 4, duration: 1 });
    const { id } = editor.session.getSnapshot().document.edits[0]!;
    const move = { kind: 'update', id, changes: [{ action: 'set', path: ['start'], value: 5 }] };
    io.decode.mockResolvedValueOnce({ frameTime: 4.99, frameDuration: 0.04 });
    await editor.send('edit.batch', { timeline: [move], operations: [] });
    expect(editor.session.getSnapshot().document.edits[0]).toMatchObject({
      start: 5,
      frameTime: 4.99,
    });
    await editor.edit({ kind: 'cut', start: 0, end: 1 });
    await editor.edit({ kind: 'cut', start: 2, end: 3 });
    const first = editor.session.getSnapshot().document.edits.find((e) => e.start === 0)!;
    const timeline = [
      { kind: 'update', id: first.id, changes: [{ action: 'set', path: ['end'], value: 2.2 }] },
      { kind: 'delete', id },
    ];
    await expect(
      editor.send('edit.batch', { timeline, operations: [], dryRun: true })
    ).resolves.toMatchObject({
      issues: [{ index: 0, path: ['end'], change: 0, code: 'edit-overlap' }],
    });
  } finally {
    await editor.close();
  }
});

it('reports the original batch index for overlapping copies and unchanged revisions', async () => {
  const editor = mount();
  try {
    await editor.edit({ kind: 'cut', start: 0, end: 1 });
    const original = editor.session.getSnapshot().document;
    const { id } = original.edits[0]!;
    const insert = { kind: 'cut', start: 5, end: 6 };
    const copy = {
      kind: 'duplicate',
      id,
      changes: [
        { action: 'set', path: ['start'], value: 0.5 },
        { action: 'set', path: ['end'], value: 1.5 },
      ],
    };
    const unchanged = {
      kind: 'update',
      id,
      changes: [{ action: 'set', path: ['start'], value: 0 }],
    };
    for (const [timeline, index, code] of [
      [[insert, copy], 1, 'edit-overlap'],
      [[unchanged, insert], 0, 'no-change'],
    ] as const) {
      const batch = { timeline, operations: [] };
      await expect(editor.send('edit.batch', { ...batch, dryRun: true })).resolves.toMatchObject({
        issues: [{ section: 'timeline', index, code, path: ['start'], change: 0 }],
      });
      await expect(editor.send('edit.batch', batch)).rejects.toThrow(
        'timeline:' + index + ':' + code
      );
      expect(editor.session.getSnapshot().document).toBe(original);
    }
  } finally {
    await editor.close();
  }
});

it('keeps holds outside the ramp clock and removes smooth motion without moving the endpoint', async () => {
  const editor = mount();
  io.decode.mockResolvedValue({ frameTime: 4, frameDuration: 0.04 });
  const read = () => editor.agent.execute({ type: 'project.inspect' });
  try {
    await editor.edit({ kind: 'freeze', at: 4, duration: 0.5 });
    const ramp = {
      mode: 'duration',
      duration: 2.5,
      curve: 'linear',
      inSeconds: 0.3,
      outSeconds: 0.5,
    };
    const first = await editor.edit({ kind: 'speed', start: 2, end: 6, audio: 'speed', ramp });
    if (!('id' in first)) throw Error('missing-speed');
    const id = first.id;
    expect(first).toMatchObject({
      speed: { profiles: [{ rate: 2.25, movingSeconds: 2, holdSeconds: 0.5, ramp }] },
    });
    const update = (changes: object[]) => editor.edit({ kind: 'update', id, changes });
    const initial = await read();
    await expect(
      update([{ action: 'set', path: ['ramp', 'windowEnd'], value: 1 }])
    ).rejects.toThrow('invalid-speed-ramp');
    expect(await read()).toEqual(initial);
    await update([{ action: 'set', path: ['audio'], value: 'mute' }]);
    const copy = await editor.edit({
      kind: 'duplicate',
      id,
      changes: [
        { action: 'set', path: ['start'], value: 6 },
        { action: 'set', path: ['end'], value: 10 },
      ],
    });
    if (!('id' in copy)) throw Error('missing-copy');
    const edits = async () => editor.agent.execute({ type: 'tracks.read', path: ['edits'] });
    expect(await edits()).toMatchObject({
      value: expect.arrayContaining([
        expect.objectContaining({ id, ramp, audio: 'mute' }),
        expect.objectContaining({ id: copy.id, ramp: { ...ramp, duration: 2 } }),
      ]),
    });
    const before = await read();
    if (!('resultDuration' in before)) throw Error('missing-duration');
    await update([{ action: 'remove', path: ['ramp'] }]);
    expect(await read()).toMatchObject({ resultDuration: before.resultDuration });
    const constant = editor.session.getSnapshot().document.edits.find((edit) => edit.id === id);
    expect(constant).toMatchObject({ rate: 2, audio: 'mute' });
    expect(constant).not.toHaveProperty('ramp');
    await editor.edit({ kind: 'delete', id });
    expect(editor.session.getSnapshot().document.edits.map((edit) => edit.id)).not.toContain(id);
  } finally {
    await editor.close();
  }
});
