import * as recordingAudio from './recording-action-audio';
import { createVideoProjectFromRecording } from '../../features/video/project/factories/creation';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { isRecordingEventsDescriptor } from '../../features/video/project/recording-events/records';
import { expect, it, vi } from 'vitest';
import { createReviewExportFixture as fixture } from './export-lifecycle.test-support';
import { exportReviewedVideo, buildReviewExportClipPlan } from './export-lifecycle';
import { quickEditAudioSourceKey } from '../../features/video/review/advanced/audio-plan';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import {
  buildReviewActionAudioPlan,
  ReviewActionAudioUnavailable,
} from '../../features/video/review/action-audio';
function nativeActionBuffer(): AudioBuffer {
  const plane = new Float32Array(7995).fill(0.25);
  return {
    sampleRate: 44100,
    length: plane.length,
    duration: plane.length / 44100,
    numberOfChannels: 1,
    getChannelData: () => plane,
    copyFromChannel: (to, _channel, offset = 0) => {
      to.set(plane.subarray(offset, offset + to.length));
    },
    copyToChannel: (from, _channel, offset = 0) => {
      plane.set(from, offset);
    },
  };
}

it('exports the audible B of a silent A project with a single project mute on its second occurrence', async () => {
  const { args, deps, result } = fixture();
  const base = sequenceFixture(2);
  const track = base.tracks[0]!;
  const a = base.sources[0]!;
  const b = { ...track.clips[0]!, sourceId: 'B', start: 2, id: 'b', occurrenceId: 'first-b' };
  const sequence = {
    ...base,
    sources: [
      { ...a, hasAudio: false },
      { ...a, id: 'B', assetId: 'b-file' },
    ],
    tracks: [
      {
        ...track,
        clips: [...track.clips, b, { ...b, start: 4, id: 'b2', occurrenceId: 'next-b' }],
      },
    ],
  };
  const advanced = args.snapshot.workspace.advanced;
  advanced.audio.original.mutes = [{ id: 'quiet', kind: 'range', start: 4, end: 5, volume: 0 }];
  const read = vi.fn(async (_id: string) => ({ file: result }));
  const plan = await buildReviewExportClipPlan(
    {
      advanced,
      signal: args.signal,
      fragmentOffset: 0,
      sequenceAudio: { sequence, media: { read } },
      readProjectAsset: deps.readProjectAsset,
    },
    deps
  );
  expect(read.mock.calls.map(([id]) => id)).toEqual(['B']);
  expect(plan.entries.map((entry) => entry.sequenceGain)).toEqual([
    [
      [0, 1],
      [2, 1],
    ],
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
    ],
  ]);
  plan.dispose?.();
});

it('opens one decoder per sequence input for A → B → A, releases partial reads and retries', async () => {
  const { args, deps, original, result } = fixture();
  const initial = sequenceFixture(4);
  const track = initial.tracks[0]!;
  const clip = track.clips[0]!;
  const sequence = {
    ...initial,
    sources: [...initial.sources, { ...initial.sources[0]!, id: 'B', assetId: 'other' }],
    tracks: [
      {
        ...track,
        clips: [
          { ...clip, sourceEnd: 1 },
          { ...clip, id: 'b', sourceId: 'B', occurrenceId: 'insert', start: 1, sourceEnd: 2 },
          { ...clip, id: 'again', occurrenceId: 'again', start: 3 },
        ],
      },
    ],
  };
  let missing = true;
  const read = vi.fn(async (id: string) => {
    if (missing && id === 'B')
      throw Object.assign(new Error('B missing'), { name: 'ReviewSequenceMediaUnavailable' });
    return { file: id === 'A' ? original : result };
  });
  const input = {
    advanced: args.snapshot.workspace.advanced,
    signal: args.signal,
    sequenceAudio: { sequence, media: { read } },
    fragmentOffset: 0.5,
    readProjectAsset: deps.readProjectAsset,
  };
  await expect(buildReviewExportClipPlan(input, deps)).rejects.toMatchObject({
    reasons: ['asset-missing'],
  });
  expect((await deps.openAudioSource.mock.results[0]!.value).dispose).toHaveBeenCalledOnce();
  missing = false;
  const plan = await buildReviewExportClipPlan(input, deps);
  expect(plan).toMatchObject({ originalMuted: true, originalVolume: 0, sequenceMix: true });
  expect(plan.entries.map((entry) => [entry.source, entry.timelineStart])).toEqual([
    [{ kind: 'sequence', sourceId: 'A' }, -0.5],
    [{ kind: 'sequence', sourceId: 'B' }, 0.5],
    [{ kind: 'sequence', sourceId: 'A' }, 2.5],
  ]);
  expect(deps.readProjectAsset).not.toHaveBeenCalled();
  expect(deps.openAudioSource.mock.calls.map(([file]) => file)).toEqual([
    original,
    original,
    result,
  ]);
  expect(plan.buffers.size).toBe(2);
  plan.dispose?.();
  plan.dispose?.();
  for (const opened of deps.openAudioSource.mock.results)
    expect((await opened.value).dispose).toHaveBeenCalledOnce();
  read.mockClear();
  const onlyB = await buildReviewExportClipPlan(
    { ...input, window: { start: 0.5, end: 2.5 } },
    deps
  );
  expect(read.mock.calls.map(([id]) => id)).toEqual(['B']);
  expect(onlyB.entries).toHaveLength(1);
  onlyB.dispose?.();
});

it('admits compact action audio, clips fragment boundaries once and uses bundled resolution only', async () => {
  const { args, deps } = fixture();
  const read = vi.fn(async () => nativeActionBuffer()),
    dispose = vi.fn();
  const plan = buildReviewActionAudioPlan({
    applied: true,
    settings: [
      {
        ref: { kind: 'action', id: 'click' },
        enabled: true,
        presetId: 'mouse-classic-v1',
        volume: 0.35,
        offset: 0,
      },
    ],
    markers: [{ ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 1, end: 1.2 }],
    segments: buildReviewTimeMap(6, []),
  });
  const result = await buildReviewExportClipPlan(
    {
      advanced: args.snapshot.workspace.advanced,
      signal: args.signal,
      fragmentOffset: 1.05,
      readProjectAsset: deps.readProjectAsset,
      action: { plan, offset: 1.05, bounds: { start: 1.05, end: 2 } },
    },
    { openAudioSource: deps.openAudioSource, createActionSource: () => ({ read, dispose }) }
  );
  expect(result.entries).toEqual([]);
  expect(result.action).toMatchObject({ offset: 1.05, busGain: 1 });
  expect(
    result.buffers.get(quickEditAudioSourceKey({ kind: 'bundled', sampleId: 'mouse-click-v1' }))
  ).toBeDefined();
  expect(read).toHaveBeenCalledExactlyOnceWith('mouse-click-v1');
  expect(deps.readProjectAsset).not.toHaveBeenCalled();
  expect(deps.openAudioSource).not.toHaveBeenCalled();
  result.dispose?.();
  result.dispose?.();
  expect(dispose).toHaveBeenCalledOnce();
});

it('blocks missing action samples before publication and cleans the job', async () => {
  const { args, deps } = fixture();
  const dispose = vi.fn();
  const plan = buildReviewActionAudioPlan({
    applied: true,
    settings: [
      {
        ref: { kind: 'action', id: 'click' },
        enabled: true,
        presetId: 'mouse-classic-v1',
        volume: 0.35,
        offset: 0,
      },
    ],
    markers: [{ ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 1, end: 1.2 }],
    segments: buildReviewTimeMap(6, []),
  });
  await expect(
    buildReviewExportClipPlan(
      {
        advanced: args.snapshot.workspace.advanced,
        signal: args.signal,
        fragmentOffset: 0,
        readProjectAsset: deps.readProjectAsset,
        action: { plan, offset: 0 },
      },
      {
        openAudioSource: deps.openAudioSource,
        createActionSource: () => ({
          read: async () => {
            throw new ReviewActionAudioUnavailable('resource-missing');
          },
          dispose,
        }),
      }
    )
  ).rejects.toMatchObject({ reasons: ['action-audio-resource'] });
  expect(dispose).toHaveBeenCalledOnce();
  expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
});
it('opens only intersecting preview audio, reuses distant references, and disposes partial acquisition', async () => {
  const { buildReviewExportClipPlan } = await import('./export-lifecycle');
  const sources = await import('./audio-clip-source');
  const { args } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [0, 100, 200].map((timelineStart, index) => ({
    id: `m${index}`,
    assetId: index === 2 ? 'other' : 'shared',
    timelineStart,
    sourceOffset: index * 1000,
    duration: 10,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }));
  const readProjectAsset = vi.fn(async () => new Blob(['audio']));
  const dispose = vi.fn();
  const opened = vi.spyOn(sources, 'openReviewAudioClipSource').mockResolvedValue({
    sampleRate: 48000,
    numberOfChannels: 1,
    length: 48000 * 4000,
    read: async (start, end) => ({ start, planes: [new Float32Array(end - start)] }),
    dispose,
  });
  const signal = new AbortController().signal;
  try {
    const silent = await buildReviewExportClipPlan({
      advanced,
      fragmentOffset: 0,
      signal,
      readProjectAsset,
      window: null,
    });
    expect(silent.entries).toEqual([]);
    expect(opened).not.toHaveBeenCalled();
    silent.dispose?.();
    const late = await buildReviewExportClipPlan({
      advanced,
      fragmentOffset: 0,
      signal,
      readProjectAsset,
      window: { start: 102, end: 104 },
    });
    expect(late.entries.map((entry) => entry.clipId)).toEqual(['m1']);
    expect(readProjectAsset).toHaveBeenCalledWith('shared');
    expect(opened).toHaveBeenCalledOnce();
    late.dispose?.();
    late.dispose?.();
    expect(dispose).toHaveBeenCalledOnce();
    dispose.mockClear();
    opened.mockClear();
    readProjectAsset.mockClear();
    opened.mockRejectedValueOnce(new Error('decode failed'));
    await expect(
      buildReviewExportClipPlan({
        advanced,
        fragmentOffset: 0,
        signal,
        readProjectAsset,
        window: { start: 1, end: 205 },
      })
    ).rejects.toThrow();
    expect(opened).toHaveBeenCalledOnce();
    opened
      .mockResolvedValueOnce({
        sampleRate: 48000,
        numberOfChannels: 1,
        length: 48000,
        read: async (start, end) => ({ start, planes: [new Float32Array(end - start)] }),
        dispose,
      })
      .mockRejectedValueOnce(new Error('second failed'));
    await expect(
      buildReviewExportClipPlan({
        advanced,
        fragmentOffset: 0,
        signal,
        readProjectAsset,
        window: { start: 1, end: 205 },
      })
    ).rejects.toThrow();
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    opened.mockRestore();
  }
});

it.each(['success', 'admission', 'render', 'cancel'] as const)(
  'releases external audio readers on %s',
  async (outcome) => {
    const { args, deps } = fixture();
    const advanced = args.snapshot.workspace.advanced;
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks.audio = true;
    advanced.audio.music = [
      {
        id: 'm',
        assetId: 'music',
        timelineStart: 0,
        sourceOffset: 0,
        duration: 2,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
    ];
    const controller = new AbortController();
    args.signal = controller.signal;
    if (outcome === 'admission')
      deps.assertAssetWriteAdmission.mockRejectedValue(new Error('admission'));
    if (outcome === 'render') deps.writeReviewPackets.mockRejectedValue(new Error('render'));
    if (outcome === 'cancel')
      deps.assertAssetWriteAdmission.mockImplementation(async () => {
        controller.abort();
      });
    if (outcome === 'success') await exportReviewedVideo(args, deps);
    else await expect(exportReviewedVideo(args, deps)).rejects.toThrow();
    expect(deps.openAudioSource).toHaveBeenCalledOnce();
    const source = await deps.openAudioSource.mock.results[0]!.value;
    expect(source.dispose).toHaveBeenCalledOnce();
  }
);

it('ignores retained alpha replacement scheduling and offsets ordinary voiceover once', async () => {
  const { buildReviewExportClipPlan } = await import('./export-lifecycle');
  const { args, deps } = fixture();
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.originalSpeech = {
    enabled: true,
    transcript: {
      version: 1,
      phrases: [],
      replacements: [
        {
          id: 'accepted',
          phraseId: 'p',
          start: 2,
          end: 8,
          duration: 4,
          enabled: true,
          originalVolume: 0.25,
          assetId: 'project-asset:accepted',
          revision: 0,
          text: 'accepted',
          textSignature: 'test',
          profile: { modelId: 'tts', voiceId: 'voice', responseFormat: 'wav' },
        },
      ],
    },
  };
  advanced.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'project-asset:voice',
      timelineStart: 3,
      duration: 1,
      sourceOffset: 2,
      playbackRate: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const before = structuredClone(advanced.audio);
  const input = {
    advanced,
    fragmentOffset: 3,
    signal: args.signal,
    readProjectAsset: deps.readProjectAsset,
    window: { start: 0, end: 2 },
  };
  const plan = await buildReviewExportClipPlan(input, deps);
  expect(plan.entries).toMatchObject([
    { lane: 'voiceover', timelineStart: 0, duration: 1, sourceOffset: 2, playbackRate: 2 },
  ]);
  expect(plan).not.toHaveProperty('automaticOriginalRanges');
  expect(deps.readProjectAsset).toHaveBeenCalledWith('project-asset:voice');
  expect(deps.readProjectAsset).not.toHaveBeenCalledWith('project-asset:accepted');
  expect(advanced.audio).toEqual(before);
  expect(deps.openAudioSource).toHaveBeenCalledOnce();
  plan.dispose?.();
  await expect(
    buildReviewExportClipPlan({ ...input, readProjectAsset: async () => null }, deps)
  ).rejects.toMatchObject({ reasons: ['asset-missing'] });
  advanced.ui.mode = 'basic';
  expect((await buildReviewExportClipPlan(input, deps)).entries).toEqual([]);
});

it('exports ordinary voiceover and authored mute with packet video and preserves the original', async () => {
  const { args, deps, original } = fixture();
  const before = await original.arrayBuffer();
  args.index.processedAudioCodec = 'opus';
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.snapshot.workspace.advanced.ui.tracks.audio = true;
  args.snapshot.workspace.advanced.audio.voiceover = [
    {
      id: 'accepted',
      assetId: 'project-asset:accepted',
      timelineStart: 2,
      duration: 1,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  args.snapshot.workspace.advanced.audio.original.ranges = [
    { id: 'mute', start: 4, end: 5, volume: 0 },
  ];
  await exportReviewedVideo(args, deps);
  expect(deps.writeReviewPackets).toHaveBeenCalledOnce();
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({
      exportAudio: expect.objectContaining({
        entries: [
          expect.objectContaining({
            lane: 'voiceover',
            timelineStart: 2,
            duration: 1,
            sourceOffset: 0,
          }),
        ],
        originalRanges: [{ id: 'mute', start: 4, end: 5, volume: 0 }],
      }),
    })
  );
  expect(await original.arrayBuffer()).toEqual(before);
});

it('retains the independent original clock in an exported fragment after the Freeze', async () => {
  const { args, deps } = fixture();
  args.index.audioCodec = 'opus';
  args.index.boundaries = [0, 2, 3, 5, 6];
  const workspace = args.snapshot.workspace;
  workspace.advanced.ui.mode = 'advanced';
  const hold = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 1,
    frameTime: 1.98,
    frameDuration: 0.04,
    shiftAudio: false,
  };
  workspace.history = [
    {
      id: 'apply-hold',
      at: 2,
      target: 'edit',
      before: null,
      after: hold,
    },
  ];
  await exportReviewedVideo(
    { ...args, destination: 'download', selection: { kind: 'range', start: 3, end: 5 } },
    deps
  );
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({
      exportAudio: expect.objectContaining({
        entries: [],
        originalTimeline: {
          offset: 4,
          segments: [
            expect.objectContaining({ sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2 }),
            expect.objectContaining({ sourceStart: 2, sourceEnd: 6, resultStart: 2, resultEnd: 6 }),
          ],
          edits: [hold],
        },
      }),
    })
  );
});

it('exports linked source attenuation even when no manual source ranges exist', async () => {
  const { args, deps } = fixture();
  args.index.processedAudioCodec = 'opus';
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.voiceoverSegments = buildReviewTimeMap(
    args.snapshot.workspace.source.duration,
    []
  );
  advanced.audio.voiceover = [
    {
      id: 'take',
      assetId: 'project-asset:take',
      timelineStart: 2,
      duration: 1,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  advanced.audio.original.mutes = [{ id: 'binding', kind: 'take', clipId: 'take' }];
  await exportReviewedVideo(args, deps);
  expect(deps.writeReviewPackets).toHaveBeenCalledWith(
    expect.objectContaining({
      exportAudio: expect.objectContaining({
        originalRanges: [{ id: 'source-envelope:0', start: 2, end: 3, volume: 0 }],
      }),
    })
  );
});

it.each(['success', 'failure'] as const)(
  'owns global archive audio through export %s without building lifetime cues',
  async (outcome) => {
    if (!isRecordingEventsDescriptor(eventsFixture.descriptor)) throw new Error('Invalid fixture.');
    const { args, deps } = fixture();
    const original = await deps.loadVideoReviewSource();
    args.snapshot.workspace.advanced.ui.mode = 'advanced';
    args.snapshot.workspace.advanced.interactionTimeline = {
      presses: [
        {
          id: 'authored',
          family: 'mouse',
          start: 1.5,
          end: 1.7,
          label: 'Click',
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    args.snapshot.workspace.advanced.ui.tracks.keyboard = false;
    args.snapshot.workspace.advanced.actionAudio = [
      {
        ref: { kind: 'action', id: 'click' },
        enabled: true,
        presetId: 'mouse-classic-v1',
        volume: 0.35,
        offset: 0,
      },
    ];
    const historyProject = createVideoProjectFromRecording({
      ...original.source,
      recordingId: eventsFixture.recordingId,
      filename: 'source.webm',
      recordingEvents: eventsFixture.descriptor,
    });
    deps.loadVideoReviewSource.mockResolvedValue({ ...original, historyProject });
    const source = {
      duration: 4,
      admit: vi.fn(async () => ({
        maxVoices: 1,
        busGain: 0.25,
        sampleIds: ['mouse-click-v1' as const],
        firstCueTime: 1,
      })),
      readWindow: vi.fn(async () => ({ duration: 4, descriptors: [] })),
      dispose: vi.fn(),
    };
    const create = vi
      .spyOn(recordingAudio, 'createReviewRecordingActionAudioSource')
      .mockReturnValue(source);
    const samples = { read: vi.fn(async () => nativeActionBuffer()), dispose: vi.fn() };
    const write = vi.fn(
      async (_input: Parameters<typeof import('./packet-export').writeReviewPackets>[0]) =>
        deps.writeReviewPackets()
    );
    if (outcome === 'failure')
      deps.writeReviewPackets.mockRejectedValueOnce(new Error('packet-failure'));
    try {
      const result = exportReviewedVideo(args, {
        ...deps,
        writeReviewPackets: write,
        createActionSource: () => samples,
      });
      if (outcome === 'success') await result;
      else await expect(result).rejects.toThrow('packet-failure');
      expect(source.admit).toHaveBeenCalledOnce();
      expect(source.readWindow).not.toHaveBeenCalled();
      const output = write.mock.calls[0]![0].exportAudio!;
      expect(output.action).toBeUndefined();
      expect(output.recordingAction).toMatchObject({ source, busGain: 0.25, offset: 0 });
      expect(output.entries).toEqual([]);
      expect(source.dispose).toHaveBeenCalledOnce();
      expect(samples.dispose).toHaveBeenCalledOnce();
      expect(create.mock.calls[0]![0]).toMatchObject({
        interactionTimeline: args.snapshot.workspace.advanced.interactionTimeline,
        interactionEnabled: { keyboard: false },
      });
      expect(create.mock.calls[0]![0].edits).toEqual([
        expect.objectContaining({ kind: 'cut', start: 2, end: 4 }),
      ]);
    } finally {
      create.mockRestore();
    }
  }
);

it('retains the full source map and an owned original processing snapshot in fragment export preparation', async () => {
  const { args, deps } = fixture();
  const { createAudioEffectInstance } = await import('../../features/video/audio/effects/catalog');
  const advanced = args.snapshot.workspace.advanced;
  advanced.audio.original.audioProcessing = {
    version: 1,
    bypassed: false,
    effects: [createAudioEffectInstance('eq', 'b1b80118-71a9-4e59-89d2-a95ba0139aa1')],
  };
  const sourceMap = buildReviewTimeMap(6, [
    { id: 'cut', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ]);
  const input = {
    advanced,
    sourceMap,
    signal: args.signal,
    fragmentOffset: 1,
    readProjectAsset: deps.readProjectAsset,
  };
  const result = await buildReviewExportClipPlan(input, { openAudioSource: deps.openAudioSource });
  try {
    expect(result.originalProcessing).toEqual({
      configuration: advanced.audio.original.audioProcessing,
      segments: sourceMap,
    });
    expect(result.originalProcessing?.configuration).not.toBe(
      advanced.audio.original.audioProcessing
    );
    expect(result.originalProcessing?.segments).not.toBe(sourceMap);
    const { sourceMap: _omittedSourceMap, ...withoutSourceMap } = input;
    await expect(
      buildReviewExportClipPlan(withoutSourceMap, { openAudioSource: deps.openAudioSource })
    ).rejects.toThrow('full source map');
  } finally {
    result.dispose?.();
  }
});
