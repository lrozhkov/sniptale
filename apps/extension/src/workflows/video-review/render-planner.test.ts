import { expect, it, vi } from 'vitest';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { videoBitrateBudget } from '../../features/video/project/export/size-estimate';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createNewWorkspacePresentationSettings,
  createNeutralPresentationSettings,
} from '../../features/video/review/advanced/presentation';
import type { supportedReviewVideoCodecs } from './media-index';
import {
  planReviewRender,
  planLocalRender,
  localSizeBitrate,
  localSizePlan,
  planLocalSize,
  serverProfilePlan,
  projectReviewRender,
  reviewBrowserProfiles,
  reviewTrialSettings,
} from './render-planner';

type Request = Parameters<typeof planReviewRender>[0];
function request(render: Request['render'] = {}): Request {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  return {
    signal: new AbortController().signal,
    fragmentOffset: 0,
    advanced,
    render,
    index: {
      width: 160,
      height: 90,
      duration: 12,
      frameRate: 10,
      rotation: 0,
      videoCodec: 'avc',
      audioCodec: 'aac',
      container: 'mp4',
      boundaries: [0, 2, 4, 12],
      outputAudioCodecs: { mp4: 'aac', webm: 'opus' },
      outputCodecs: { mp4: [], webm: [] },
    },
    document: { edits: [], canvasComments: [] },
  };
}
function capable() {
  return vi.fn<typeof supportedReviewVideoCodecs>(async (_format, options) =>
    options.onlyCodec ? [options.onlyCodec] : []
  );
}

it('refuses external providers before invoking the browser', async () => {
  const probe = capable();
  for (const provider of ['desktop', 'server'] as const) {
    await expect(planReviewRender(request({ provider }), probe)).rejects.toThrow('unsupported');
  }
  expect(probe).not.toHaveBeenCalled();
});

it('keeps unchanged tracks without requiring a local encoder and honors visual edits', async () => {
  const probe = capable();
  for (const preset of ['balanced', 'fast', 'compatible'] as const) {
    const input = request({ preset, codec: 'avc' });
    expect((await planReviewRender(input, probe)).plan).toMatchObject({
      video: 'copy',
      audio: 'copy',
    });
  }
  expect(probe).not.toHaveBeenCalled();
  const input = request({ preset: 'fast' });
  input.advanced.windowHeader = {
    ...DEFAULT_WINDOW_HEADER,
    kind: 'browser',
    title: 'Keep this header',
  };
  const result = await planReviewRender(input, probe);
  expect(result.plan).toMatchObject({ video: 'render' });
  expect(result.renderSettings).toMatchObject({ format: 'mp4', frameRate: 0 });
  expect(probe).toHaveBeenCalledWith('mp4', expect.objectContaining({ fps: 10, onlyCodec: 'avc' }));
  probe.mockResolvedValue([]);
  await expect(planReviewRender(input, probe)).rejects.toThrow('unsupported');
});

it('does not silently replace explicit codec, format, quality or source timing', async () => {
  const probe = capable();
  const av1 = request({ codec: 'av1' });
  const plan = await planReviewRender(av1, probe);
  expect(plan.renderSettings).toMatchObject({ format: 'webm', codec: 'av1', frameRate: 0 });
  expect(plan.index.outputCodecs?.webm).toEqual(['av1']);
  expect(av1.index.outputCodecs?.webm).toEqual([]);
  expect(plan.plan).toMatchObject({ video: 'render', audio: 'process' });
  expect(probe).toHaveBeenCalledWith(
    'webm',
    expect.objectContaining({
      width: 160,
      height: 90,
      fps: 10,
      onlyCodec: 'av1',
      av1Quality: 'HIGH',
    })
  );
  av1.renderSettings = { format: 'mp4', frameRate: 0 };
  await expect(planReviewRender(av1, probe)).rejects.toThrow('unsupported');
  await expect(
    planReviewRender(request({ preset: 'compatible', codec: 'vp9' }), probe)
  ).rejects.toThrow('unsupported');
  expect(probe).toHaveBeenCalledOnce();
  const compact = request({ preset: 'compact' });
  compact.renderSettings = { quality: 'ULTRA', frameRate: 60 };
  expect((await planReviewRender(compact, probe)).renderSettings).toMatchObject({
    quality: 'ULTRA',
    frameRate: 60,
    codec: 'av1',
  });
  expect(
    (await planReviewRender(request({ preset: 'quality' }), probe)).renderSettings.quality
  ).toBe('ULTRA');
  probe.mockResolvedValueOnce([]);
  expect(
    (await planReviewRender(request({ preset: 'compact' }), probe)).renderSettings
  ).toMatchObject({ codec: 'vp9', quality: 'MEDIUM' });
  probe.mockResolvedValue([]);
  await expect(planReviewRender(request({ codec: 'av1' }), probe)).rejects.toThrow('unsupported');
});

it('preserves visual fades and sound when only WebM can process presentation audio', async () => {
  const input = request({ preset: 'balanced' });
  const presentation = createNewWorkspacePresentationSettings();
  presentation.audioFade = false;
  presentation.fadeIn.audioFade = false;
  presentation.fadeOut.audioFade = false;
  input.advanced.presentation = presentation;
  input.index.outputAudioCodecs = { mp4: 'opus', webm: 'opus' };
  const probe = capable();
  const selected = await planReviewRender(input, probe);
  expect(selected.renderSettings.format).toBe('webm');
  expect(selected.plan).toMatchObject({ audio: 'process', video: 'render' });
  expect(input.advanced.presentation.fadeIn.enabled).toBe(true);
  input.renderSettings = { format: 'mp4', frameRate: 30 };
  await expect(planReviewRender(input, probe)).rejects.toMatchObject({
    reasons: ['audio-encoder'],
  });
  input.index.audioCodec = null;
  expect((await planReviewRender(input, probe)).renderSettings.format).toBe('mp4');
  input.index.audioCodec = 'aac';
  input.index.outputAudioCodecs.webm = null;
  input.renderSettings = { frameRate: 30 };
  await expect(planReviewRender(input, probe)).rejects.toMatchObject({
    reasons: ['audio-encoder'],
  });
});

it('uses the edited clock for the sound and mux budget and refuses an impossible target before encoding', async () => {
  const input = request({ preset: 'size', targetBytes: 190000 });
  input.document.edits = [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ];
  input.advanced.presentation = createNeutralPresentationSettings();
  input.advanced.presentation.intro = {
    mode: 'image',
    image: {
      assetId: 'title',
      width: 160,
      height: 90,
      duration: 1,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  const probe = capable();
  const selected = await planReviewRender(input, probe);
  expect(selected.renderSettings.videoBitrate).toEqual(videoBitrateBudget(190000, 11, 128000));
  expect(selected.plan.video).toBe('render');
  expect(probe).toHaveBeenCalledWith(
    'mp4',
    expect.objectContaining({ bitrate: selected.renderSettings.videoBitrate, variableOnly: true })
  );
  input.includeBookends = false;
  expect((await planReviewRender(input, probe)).renderSettings.videoBitrate).toEqual(
    videoBitrateBudget(190000, 10, 128000)
  );
  probe.mockClear();
  input.render.targetBytes = 130000;
  await expect(planReviewRender(input, probe)).rejects.toThrow('unsupported');
  input.renderSettings = { frameRate: 0, quality: 'LOW' };
  input.render.targetBytes = 500000;
  await expect(planReviewRender(input, probe)).rejects.toThrow('unsupported');
  expect(probe).not.toHaveBeenCalled();
});

it('refuses an aborted capability result instead of opening the next route', async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers<never[]>();
  const probe = capable().mockReturnValueOnce(gate.promise);
  const pending = planReviewRender(
    { ...request({ preset: 'compact' }), signal: controller.signal },
    probe
  );
  controller.abort(new Error('cancelled'));
  gate.resolve([]);
  await expect(pending).rejects.toThrow('cancelled');
  expect(probe).toHaveBeenCalledOnce();
});

it('matches checked profiles to fresh trials without pinning a prior probe', async () => {
  for (const preset of ['fast', 'compact', 'quality', 'compatible', 'balanced', 'size'] as const) {
    const input = request({ preset, ...(preset === 'size' ? { targetBytes: 340000 } : {}) });
    input.renderSettings = { frameRate: 30 };
    input.index.outputCodecs = { mp4: ['avc'], webm: ['av1', 'vp9', 'vp8'] };
    const projected = projectReviewRender(input);
    const actual = await planReviewRender(input, capable());
    expect(projected.plan).toEqual(actual.plan);
    expect(projected.renderSettings).toEqual(actual.renderSettings);
    expect(projected.budgetTooSmall).toBe(false);
    expect(input.renderSettings).toEqual({ frameRate: 30 });
    await expect(planReviewRender(input, async () => [])).rejects.toThrow('unsupported');
  }
});

it('encodes explicit trials while keeping ordinary preview eligible for copy', async () => {
  const settings = { frameRate: 0 } as const;
  const probe = capable();
  for (const [preset, quality] of [
    ['balanced', 'HIGH'],
    ['fast', 'HIGH'],
    ['compatible', 'HIGH'],
    ['quality', 'ULTRA'],
    ['compact', 'MEDIUM'],
    ['size', undefined],
  ] as const) {
    const input = request(preset === 'size' ? { preset, targetBytes: 300000 } : { preset });
    const trial = await planReviewRender(
      { ...input, renderSettings: reviewTrialSettings(preset, settings) },
      probe
    );
    expect(trial.plan.video).toBe('render');
    expect(trial.renderSettings.quality).toBe(quality);
    expect(!!trial.renderSettings.videoBitrate).toBe(preset === 'size');
    expect(probe).toHaveBeenCalled();
    probe.mockClear();
  }
  expect(reviewTrialSettings('compact', { ...settings, quality: 'LOW' })).toEqual({
    frameRate: 0,
    quality: 'LOW',
  });
  expect(settings).toEqual({ frameRate: 0 });
  expect(
    (
      await planReviewRender(
        { ...request({ preset: 'balanced' }), renderSettings: settings },
        probe
      )
    ).plan.video
  ).toBe('copy');
  expect(probe).not.toHaveBeenCalled();
});

it('offers the same full-video codec pairs as explicit browser requests, including source copy', async () => {
  const input = request();
  const probe = capable().mockResolvedValue([]);
  expect(await reviewBrowserProfiles(input, probe)).toEqual([
    { container: 'mp4', codec: 'avc', audio: 'aac' },
  ]);
  expect(probe).not.toHaveBeenCalledWith('mp4', expect.objectContaining({ onlyCodec: 'avc' }));
  const profiles = await reviewBrowserProfiles(input, capable());
  expect(profiles).toEqual([
    { container: 'mp4', codec: 'avc', audio: 'aac' },
    { container: 'mp4', codec: 'hevc', audio: 'aac' },
    { container: 'mp4', codec: 'vp9', audio: 'aac' },
    { container: 'webm', codec: 'vp9', audio: 'opus' },
    { container: 'webm', codec: 'vp8', audio: 'opus' },
    { container: 'webm', codec: 'av1', audio: 'opus' },
  ]);
  for (const { container, codec } of profiles) {
    const selection = await planReviewRender(
      {
        ...input,
        renderSettings: { format: container, frameRate: 0 },
        render: { provider: 'browser', codec },
      },
      capable()
    );
    expect(selection.renderSettings).toMatchObject({ format: container, codec });
  }
  input.advanced.windowHeader = { ...DEFAULT_WINDOW_HEADER, kind: 'browser', title: 'Edited' };
  expect(await reviewBrowserProfiles(input, probe)).toEqual([]);
  expect(input.index.outputCodecs).toEqual({ mp4: [], webm: [] });
});

it('does not drop sound to advertise an unavailable presentation or guess about bookend audio', async () => {
  const input = request();
  const presentation = createNewWorkspacePresentationSettings();
  presentation.audioFade = false;
  presentation.fadeIn.audioFade = false;
  presentation.fadeOut.audioFade = false;
  input.advanced.presentation = presentation;
  input.index.outputAudioCodecs = { mp4: 'opus', webm: 'opus' };
  expect(await reviewBrowserProfiles(input, capable())).toEqual(
    ['vp9', 'vp8', 'av1'].map((codec) => ({ container: 'webm', codec, audio: 'opus' }))
  );
  input.index.outputAudioCodecs.webm = null;
  expect(await reviewBrowserProfiles(input, capable())).toEqual([]);
  input.index.audioCodec = null;
  const silent = await reviewBrowserProfiles(input, capable());
  expect(silent).toHaveLength(6);
  expect(silent.every((row) => row.audio === 'none')).toBe(true);
  presentation.intro = {
    mode: 'video',
    video: {
      assetId: 'project-asset:clip',
      source: { width: 20, height: 10, duration: 2, size: 5, mimeType: 'video/webm' },
      trim: { start: 0, end: 2 },
      audio: { muted: false, gain: 1 },
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  expect(await reviewBrowserProfiles(input, capable())).toEqual([]);
});

it('stops capability probes after cancellation and propagates probe failures', async () => {
  const input = request();
  const controller = new AbortController();
  const probe = capable().mockImplementationOnce(async () => {
    controller.abort(new Error('closed'));
    return [];
  });
  await expect(
    reviewBrowserProfiles({ ...input, signal: controller.signal }, probe)
  ).rejects.toThrow('closed');
  expect(probe).toHaveBeenCalledTimes(1);
  probe.mockRejectedValue(new Error('probe failure'));
  await expect(reviewBrowserProfiles(input, probe)).rejects.toThrow('probe failure');
});

it('probes the actual local output rate and refuses unprojected edits or missing Opus', async () => {
  const facts = request();
  const probe = vi.fn<typeof supportedReviewVideoCodecs>().mockResolvedValue(['vp9']);
  expect(await planLocalRender(facts, false, 10, probe)).toBeNull();
  expect(await planLocalRender(facts, true, 60, probe)).toBeNull();
  expect(probe).not.toHaveBeenCalled();
  for (const fps of [10, 30]) {
    expect(await planLocalRender(facts, true, fps, probe)).toMatchObject({
      fps: { numerator: fps },
      videoMode: 'render',
      audioMode: 'process',
    });
    expect(probe).toHaveBeenLastCalledWith(
      'webm',
      expect.objectContaining({ fps, onlyCodec: 'vp9' })
    );
  }
  probe.mockResolvedValue([]);
  expect(await planLocalRender(facts, true, 10, probe)).toBeNull();
  probe.mockResolvedValue(['vp9']);
  facts.index.outputAudioCodecs = { mp4: 'aac', webm: null };
  expect(await planLocalRender(facts, true, 10, probe)).toBeNull();
});

it('uses only established server timing without requiring an encoder in the extension', () => {
  for (const numerator of [10, 30]) {
    expect(serverProfilePlan(numerator)).toMatchObject({
      fps: { numerator, denominator: 1 },
      profileId: 'webcodecs-vp9-opus',
      audioMode: 'process',
    });
  }
  expect(() => serverProfilePlan(24)).toThrow('unsupported');
});

it('selects only the confirmed source-rate AVC with copied AAC and a rendered background', async () => {
  const facts = request();
  facts.advanced.background = {
    enabled: true,
    type: 'solid',
    color: '#203040',
    layout: { cornerRadius: 0, padding: 0 },
  };
  const system = vi.fn().mockResolvedValue(true);
  const probe = capable();
  expect(await planLocalRender(facts, true, 30, probe, system)).toBeNull();
  expect(system).not.toHaveBeenCalled();
  expect(await planLocalRender(facts, true, 10, probe, system)).toMatchObject({
    profileId: 'ffmpeg-avc-aac',
    fps: { numerator: 10, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
  });
  expect(system).toHaveBeenCalledOnce();
  system.mockResolvedValue(false);
  expect(await planLocalRender(facts, true, 10, probe, system)).toBeNull();
  expect(probe).not.toHaveBeenCalled();
});

it('uses the same fixed MP4 copy plan in a paired server and rejects a different rate', () => {
  expect(serverProfilePlan(10, 'mp4')).toEqual({
    ...serverProfilePlan(10),
    profileId: 'ffmpeg-avc-aac',
    audioMode: 'copy',
  });
  expect(() => serverProfilePlan(30, 'mp4')).toThrow('unsupported');
  expect(serverProfilePlan(30, 'webm')).toEqual(serverProfilePlan(30));
});

it('checks the applied size budget against actual AAC bytes and the isolated AVC encoder only', async () => {
  const facts = request();
  const index = {
    ...facts.index,
    width: 1920,
    height: 1080,
    duration: 30,
    frameRate: 30,
    boundaries: [0, 30],
  };
  facts.index = index;
  facts.advanced.background = {
    enabled: true,
    type: 'solid',
    color: '#112233',
    layout: { cornerRadius: 12, padding: 40 },
  };
  const plan = localSizePlan(index, 8874171)!;
  expect(plan).toMatchObject({
    durationUs: 30000000,
    profileId: 'webcodecs-avc-aac',
    targetBytes: 8874171,
  });
  const probe = vi.fn().mockResolvedValue(true);
  expect(await planLocalSize(facts, plan, 54001, probe)).toEqual(plan);
  expect(probe).toHaveBeenCalledExactlyOnceWith({
    op: 'probe-size',
    plan,
    bitrate: videoBitrateBudget(plan.targetBytes, 30, 128000),
  });
  expect(localSizeBitrate(plan, 900000)).toBe(videoBitrateBudget(plan.targetBytes, 30, 240000));
  const tooSmall = localSizePlan(index, 850000)!;
  await expect(planLocalSize(facts, tooSmall, 900000, probe)).rejects.toThrow('unsupported');
  expect(probe).toHaveBeenCalledOnce();
  probe.mockResolvedValue(false);
  await expect(planLocalSize(facts, plan, 54001, probe)).rejects.toThrow('unsupported');
  expect(probe).toHaveBeenCalledTimes(2);
  for (const change of [
    { duration: 30.001 },
    { duration: 30 + 1 / 30 },
    { frameRate: 29.97 },
    { height: 720 },
    { rotation: 90 as const },
    { audioCodec: 'opus' as const },
  ]) {
    expect(localSizePlan({ ...index, ...change }, 8874171)).toBeNull();
  }
  expect(localSizePlan({ ...index, duration: 11 / 30 }, 16777216)?.durationUs).toBe(366667);
  expect(localSizePlan(index, 16777217)).toBeNull();
  expect(() => localSizeBitrate(plan, 0)).toThrow('unsupported');
});

it('requires local frame rendering for visible ramp edges even on packet boundaries', async () => {
  const input = request({ preset: 'fast' });
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 4, inSeconds: 0.4, outSeconds: 0.5, curve: 'linear' },
    { mode: 'speed', rate: 0.5 }
  ).store();
  input.document.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 0.5,
      audio: 'speed',
      ramp,
    },
  ];
  const probe = capable();
  expect((await planReviewRender(input, probe)).plan).toMatchObject({
    video: 'render',
    audio: 'process',
    reasons: expect.arrayContaining(['precise-edits']),
  });
  probe.mockResolvedValue([]);
  await expect(planReviewRender(input, probe)).rejects.toThrow('unsupported');
  input.document.edits.push({
    id: 'hidden',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  });
  expect((await planReviewRender(input, probe)).plan).toMatchObject({ video: 'copy' });
});
