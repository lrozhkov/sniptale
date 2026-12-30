import { normalizeVideoProjectCursorSkin } from '../../features/video/project/cursor';
import { isCursorTrajectoryDescriptor } from '../../features/video/project/cursor-trajectory/records';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createReviewFragment } from '../../features/video/review/fragment';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceBoundaries, sequenceOutput } from '../../features/video/review/montage/output';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { expect, it } from 'vitest';
import {
  DEFAULT_QUICK_EDIT_CURSOR_STYLE,
  hasUsableRecordedCursorTrack,
  type ReviewCursorRecordedFacts,
} from '../../features/video/review/advanced/cursor-appearance';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewMediaIndex } from './media-index';
import { configuredReviewExportPlan } from './export-configuration';

it.each(['mp4', 'webm'] as const)(
  'keeps the UI source profile lossless for %s action audio without a video encoder',
  (container) => {
    const args = fixture();
    args.index.container = container;
    args.index.videoCodec = container === 'mp4' ? 'hevc' : 'vp8';
    args.index.audioCodec = null;
    args.index.outputCodecs = { mp4: [], webm: [] };
    expect(
      configuredReviewExportPlan({
        ...args,
        renderSettings: { frameRate: 0 },
        actionAudioPresent: true,
      })
    ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'process' });
    expect(
      configuredReviewExportPlan({
        ...args,
        renderSettings: { frameRate: 0, quality: 'HIGH' },
        actionAudioPresent: true,
      })
    ).toEqual({ kind: 'unavailable', reasons: ['video-encoder'] });
  }
);

it.each([24, 30, 60] as const)(
  'renders an explicit %sfps request even when the measured source rate matches',
  (frameRate) => {
    const args = fixture();
    args.index.frameRate = frameRate;
    expect(configuredReviewExportPlan({ ...args, renderSettings: { frameRate } })).toMatchObject({
      kind: 'ready',
      video: 'render',
    });
  }
);

it.each(['mp4', 'webm'] as const)(
  'requires %s audio encoding for action-only sound without changing video copy',
  (container) => {
    const args = fixture();
    args.index.container = container;
    args.index.audioCodec = null;
    expect(
      configuredReviewExportPlan({ ...args, renderSettings: undefined, actionAudioPresent: true })
    ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'process', reasons: ['action-audio'] });
    args.index.outputAudioCodecs![container] = null;
    expect(
      configuredReviewExportPlan({ ...args, renderSettings: undefined, actionAudioPresent: true })
    ).toEqual({ kind: 'unavailable', reasons: ['audio-encoder'] });
    expect(
      configuredReviewExportPlan({
        ...args,
        renderSettings: undefined,
        actionAudioPresent: true,
        presentationAudioPresent: false,
      })
    ).toEqual({ kind: 'unavailable', reasons: ['audio-encoder'] });
    expect(
      configuredReviewExportPlan({ ...args, renderSettings: undefined, actionAudioPresent: false })
    ).toMatchObject({ kind: 'ready', audio: 'copy' });
    args.advanced.ui.mode = 'basic';
    expect(configuredReviewExportPlan({ ...args, actionAudioPresent: true })).toMatchObject({
      audio: 'copy',
    });
  }
);

function fixture() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const index: ReviewMediaIndex = {
    duration: 12,
    boundaries: [0, 12],
    videoCodec: 'avc',
    audioCodec: 'aac',
    container: 'mp4',
    rotation: 0,
    width: 1904,
    height: 984,
    frameRate: 40,
    outputCodecs: { mp4: ['avc', 'hevc', 'vp9'], webm: ['vp9', 'vp8'] },
    outputAudioCodecs: { mp4: 'aac', webm: 'opus' },
  };
  return {
    advanced,
    index,
    document: { edits: [], canvasComments: [] },
    renderSettings: {
      format: 'webm' as const,
      codec: 'vp9' as const,
      frameRate: 30 as const,
      quality: 'HIGH' as const,
    },
  };
}
it('honors advanced output settings without visual effects, transcoding AAC for WebM', () => {
  expect(configuredReviewExportPlan(fixture())).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
  });
});
it('keeps basic editing lossless and ignores inactive advanced output choices', () => {
  const args = fixture();
  args.advanced.ui.mode = 'basic';
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
});
it('blocks incompatible and unavailable codecs without substituting a different format', () => {
  const args = fixture();
  expect(
    configuredReviewExportPlan({
      ...args,
      renderSettings: { ...args.renderSettings, codec: 'avc' },
    })
  ).toMatchObject({ kind: 'unavailable', reasons: ['video-encoder'] });
  args.index.outputAudioCodecs!.webm = null;
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
});
it('does not require an audio encoder for silent output and preserves compatible Opus', () => {
  const args = fixture();
  args.index.audioCodec = null;
  args.index.outputAudioCodecs!.webm = null;
  expect(configuredReviewExportPlan(args)).toMatchObject({ kind: 'ready', audio: 'copy' });
  args.index.audioCodec = 'opus';
  expect(configuredReviewExportPlan(args)).toMatchObject({ kind: 'ready', audio: 'copy' });
});

it('explains an oversized decorated output and accepts a smaller export preset', () => {
  const args = fixture();
  args.advanced.windowHeader = {
    ...DEFAULT_WINDOW_HEADER,
    kind: 'browser' as const,
    title: 'Browser',
  };
  args.advanced.canvas = { width: 7680, height: 4320 };
  expect(configuredReviewExportPlan(args)).toEqual({
    kind: 'unavailable',
    reasons: ['canvas-size'],
  });
  expect(
    configuredReviewExportPlan({
      ...args,
      renderSettings: { ...args.renderSettings, resolution: '1080P' },
    })
  ).toMatchObject({ kind: 'ready', video: 'render' });
});

it.each(['text', 'image'] as const)(
  'requires rendering for an isolated %s watermark and restores copy when suppressed',
  (mode) => {
    const fixtureArgs = fixture();
    const args = {
      advanced: fixtureArgs.advanced,
      index: fixtureArgs.index,
      document: fixtureArgs.document,
    };
    // No output override, cut, zoom, background, camera or other effect can force this transition.
    expect(configuredReviewExportPlan(args)).toMatchObject({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
    });
    args.advanced.watermark = {
      ...createQuickEditWatermark('Saved'),
      mode,
      ...(mode === 'image'
        ? {
            image: { assetId: 'project-asset:logo', width: 100, height: 50, size: 0.2, opacity: 1 },
          }
        : {}),
    };
    expect(configuredReviewExportPlan(args)).toMatchObject({
      kind: 'ready',
      video: 'render',
      audio: 'copy',
      reasons: ['watermark'],
    });
    args.advanced.watermark.mode = 'none';
    expect(configuredReviewExportPlan(args)).toMatchObject({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
    });
    args.advanced.watermark.mode = mode;
    args.advanced.ui.mode = 'basic';
    expect(configuredReviewExportPlan(args)).toMatchObject({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
    });
  }
);

it('uses sequence processing for bookends and defers unknown silent-main video audio', async () => {
  const { createNeutralPresentationSettings } =
    await import('../../features/video/review/advanced/presentation');
  const base = fixture();
  const args = { advanced: base.advanced, document: base.document, index: base.index };
  args.advanced.presentation = createNeutralPresentationSettings();
  args.advanced.presentation.intro = {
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
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
    reasons: ['presentation'],
  });
  args.index.outputAudioCodecs!.mp4 = null;
  expect(configuredReviewExportPlan(args)).toEqual({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
  args.index.audioCodec = null;
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
  });
  expect(configuredReviewExportPlan({ ...args, presentationAudioPresent: true })).toEqual({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
  expect(configuredReviewExportPlan({ ...args, presentationAudioPresent: false })).toMatchObject({
    kind: 'ready',
  });
  args.advanced.presentation.intro.video.audio.muted = true;
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
  });
  args.advanced.presentation.intro = {
    mode: 'none',
    video: args.advanced.presentation.intro.video,
  };
  expect(configuredReviewExportPlan(args)).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('exports silent image sequences without an audio encoder and suppresses presentation in Basic', async () => {
  const { createNewWorkspacePresentationSettings } =
    await import('../../features/video/review/advanced/presentation');
  const base = fixture();
  const args = { advanced: base.advanced, document: base.document, index: base.index };
  args.index.audioCodec = null;
  args.index.outputAudioCodecs!.mp4 = null;
  args.advanced.presentation = createNewWorkspacePresentationSettings();
  args.advanced.presentation.audioFade = true;
  args.advanced.presentation.outro = {
    mode: 'image',
    image: {
      assetId: 'project-asset:still',
      width: 20,
      height: 10,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
  });
  args.advanced.ui.mode = 'basic';
  expect(configuredReviewExportPlan(args)).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('omits all fragment presentation capabilities without mutating retained settings', async () => {
  const { createNewWorkspacePresentationSettings } =
    await import('../../features/video/review/advanced/presentation');
  const args = fixture();
  args.advanced.presentation = createNewWorkspacePresentationSettings();
  args.advanced.presentation.intro = {
    mode: 'image',
    image: {
      assetId: 'project-asset:intro',
      width: 20,
      height: 10,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  const before = structuredClone(args.advanced);
  const result = configuredReviewExportPlan({ ...args, includeBookends: false });
  expect(result).toMatchObject({
    kind: 'ready',
    video: 'render',
    reasons: [],
  });
  expect(args.advanced).toEqual(before);
  args.advanced.presentation.fadeIn.enabled = false;
  args.advanced.presentation.fadeOut.enabled = false;
  expect(
    configuredReviewExportPlan({ ...args, renderSettings: undefined, includeBookends: false })
  ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });
});

it('ignores alpha replacements and requires an encoder only for ordinary audio on a silent main', () => {
  const args = fixture();
  args.index.audioCodec = null;
  args.index.outputAudioCodecs!.webm = null;
  args.advanced.audio.originalSpeech = {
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
          originalVolume: 0,
          assetId: 'project-asset:accepted',
          revision: 0,
          text: 'accepted',
          textSignature: 'test',
          profile: { modelId: 'tts', voiceId: 'voice', responseFormat: 'wav' },
        },
      ],
    },
  };
  expect(configuredReviewExportPlan({ ...args, renderSettings: undefined })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
  args.advanced.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'project-asset:voice',
      timelineStart: 2,
      duration: 4,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  args.advanced.ui.tracks.audio = true;
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
  args.index.outputAudioCodecs!.webm = 'opus';
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    audio: 'process',
    reasons: ['voiceover'],
  });
  const { renderSettings: _settings, ...copyVideo } = args;
  expect(configuredReviewExportPlan(copyVideo)).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'process',
    reasons: ['voiceover'],
  });
  args.advanced.ui.mode = 'basic';
  expect(configuredReviewExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
});

it.each(['bicubic-sharpen', 'clark-x2'] as const)(
  'preserves proven no-growth copy but renders historical or missing geometry for %s',
  (detailEnhancement) => {
    const args = fixture();
    const renderSettings = { frameRate: 0 as const, detailEnhancement };
    expect(
      configuredReviewExportPlan({ ...args, renderSettings, recordingHistory: false })
    ).toMatchObject({ kind: 'ready', video: 'copy' });
    expect(
      configuredReviewExportPlan({ ...args, renderSettings, recordingHistory: true })
    ).toMatchObject({ kind: 'ready', video: 'render' });
    expect(configuredReviewExportPlan({ ...args, renderSettings })).toMatchObject({
      kind: 'ready',
      video: 'render',
    });
    const { width: _width, ...unknownGeometry } = args.index;
    expect(
      configuredReviewExportPlan({
        ...args,
        index: unknownGeometry,
        renderSettings,
        recordingHistory: false,
      })
    ).toMatchObject({ kind: 'ready', video: 'render' });
    args.index.outputCodecs = { mp4: [], webm: [] };
    expect(
      configuredReviewExportPlan({ ...args, renderSettings, recordingHistory: false })
    ).toMatchObject({ kind: 'ready', video: 'copy' });
    expect(configuredReviewExportPlan({ ...args, renderSettings, recordingHistory: true })).toEqual(
      { kind: 'unavailable', reasons: ['video-encoder'] }
    );
    expect(
      configuredReviewExportPlan({
        ...args,
        renderSettings: { frameRate: 0, detailEnhancement: 'off' },
        recordingHistory: true,
      })
    ).toMatchObject({ kind: 'ready', video: 'copy' });
  }
);

it('routes cursorAppearance overrides to video render only with separable recorded cursor and enabled track', () => {
  const base = fixture();
  const args = {
    advanced: base.advanced,
    index: base.index,
    document: base.document,
  };
  args.advanced.cursorAppearance = {
    mode: 'dynamic',
    set: 'apple',
    shape: 'arrow',
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
  };

  // Without separable recorded cursor (imported video or embedded-fallback), stays lossless copy.
  expect(configuredReviewExportPlan({ ...args, recordedCursorAvailable: false })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });

  // With separable recorded cursor in advanced mode + enabled track, routes to render.
  expect(configuredReviewExportPlan({ ...args, recordedCursorAvailable: true })).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['cursor-motion'],
  });

  // Inherit mode stays lossless copy.
  args.advanced.cursorAppearance = { ...args.advanced.cursorAppearance, mode: 'inherit' };
  expect(configuredReviewExportPlan({ ...args, recordedCursorAvailable: true })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });

  // Disabled cursor track or basic mode stays lossless copy.
  args.advanced.cursorAppearance = { ...args.advanced.cursorAppearance, mode: 'fixed' };
  args.advanced.ui.tracks.cursorMotion = false;
  expect(configuredReviewExportPlan({ ...args, recordedCursorAvailable: true })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
  args.advanced.ui.tracks.cursorMotion = true;
  args.advanced.ui.mode = 'basic';
  expect(configuredReviewExportPlan({ ...args, recordedCursorAvailable: true })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
});

it('keeps lossless copy for gap-only archive and renders positive or inline cursor history', () => {
  const { renderSettings: _settings, ...args } = fixture();
  const { advanced } = args;
  advanced.cursorAppearance = { mode: 'dynamic', set: 'apple', ...DEFAULT_QUICK_EDIT_CURSOR_STYLE };
  const skin = normalizeVideoProjectCursorSkin(undefined);
  const gap: NonNullable<ReviewCursorRecordedFacts['cursorTrajectory']> = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: 'c'.repeat(32),
    state: 'incomplete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 2,
    totalSamples: 0,
    totalBytes: 64,
    streamSha256: 'c'.repeat(64),
  };
  expect(isCursorTrajectoryDescriptor(gap)).toBe(true);
  const plan = (
    samples: NonNullable<ReviewCursorRecordedFacts['cursorTrack']>['samples'],
    cursorTrajectory?: ReviewCursorRecordedFacts['cursorTrajectory']
  ) =>
    configuredReviewExportPlan({
      ...args,
      recordedCursorAvailable: hasUsableRecordedCursorTrack({
        cursorTrack: { captureMode: 'separate', skin, samples },
        actionEvents: [],
        signals: [],
        ...(cursorTrajectory ? { cursorTrajectory } : {}),
      }),
    });
  const rendered = { kind: 'ready', video: 'render', audio: 'copy', reasons: ['cursor-motion'] };
  expect(plan([], gap)).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy' });
  expect(plan([], { ...gap, totalRecords: 3, totalSamples: 1 })).toMatchObject(rendered);
  expect(
    plan([
      {
        id: 's1',
        time: 0.5,
        x: 400,
        y: 300,
        visible: true,
        recordingPoint: { x: 0.4, y: 0.6 },
        observation: 'observed',
      },
    ])
  ).toMatchObject(rendered);
});

it('admits only temporary sequence cuts on verified physical boundaries', () => {
  const { advanced, index } = fixture();
  const sequence = sequenceFixture();
  index.boundaries = [0, 2, 6, 12];
  const plan = (start: number, boundaries = index.boundaries, fragment = true) => {
    const selection = createReviewFragment({
      selection: { kind: 'range', start, end: 6 },
      duration: index.duration,
      boundaries: index.boundaries,
      snapToKeyframes: false,
      edits: [],
    })!;
    return configuredReviewExportPlan({
      index,
      advanced,
      document: { sequence, edits: selection.edits, canvasComments: [] },
      sequenceFragment: fragment,
      videoCopyBoundaries: boundaries,
    });
  };
  expect(plan(2)).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    packetEdits: [
      { start: 0, end: 2 },
      { start: 6, end: 12 },
    ],
  });
  expect(plan(0)).toMatchObject({ video: 'copy', packetEdits: [{ start: 6, end: 12 }] });
  // An exact request in Advanced mode must not round to the nearest sample.
  expect(plan(2.0000001)).toMatchObject({ video: 'render' });
  expect(plan(2, [0, 6, 12])).toMatchObject({ video: 'render' });
  expect(plan(2, [0, 2, 6, 12, 14])).toMatchObject({ video: 'render' });
  expect(plan(2, index.boundaries, false)).toMatchObject({ video: 'render' });
  sequence.tracks[0]!.visible = false;
  expect(plan(2)).toMatchObject({ video: 'render' });
  index.outputCodecs = { mp4: [], webm: [] };
  expect(plan(2)).toMatchObject({
    kind: 'unavailable',
    reasons: ['video-encoder', 'original-audio'],
  });
});

it('uses physical keys and duration after fractional splits without a video encoder', () => {
  const { index, advanced } = fixture();
  index.outputCodecs = { mp4: [], webm: [] };
  advanced.ui.mode = 'basic';
  for (const [duration, times] of [
    [12, [0.3, 0.9]],
    [12.001, [2.2]],
    [10.6, [2.3]],
  ] as const) {
    index.duration = duration;
    index.boundaries = [0, 2, 4, 6, 8, 10, duration];
    let sequence = sequenceFixture(duration);
    for (const time of times) {
      const clipId = sequence.tracks[0]!.clips.at(-1)!.id;
      sequence = editSequence(sequence, { kind: 'split', trackId: 'screen', clipId, time }, () =>
        crypto.randomUUID()
      );
    }
    const projected = sequenceDuration(sequence, advanced.audio);
    const output = sequenceOutput(sequence, index.boundaries, advanced.audio);
    const boundaries = sequenceBoundaries(sequence, 'A', index.boundaries);
    for (const end of [4, projected - 0.1, projected]) {
      const selection = { kind: 'range' as const, start: 2, end };
      // The toolbar uses the timeline projection. End selects its exact last instant.
      const display = createReviewFragment({
        selection,
        duration: projected,
        boundaries,
        edits: [],
      });
      const fragment = createReviewFragment({
        selection,
        duration: output.duration,
        boundaries,
        edits: [],
      });
      expect.soft(display, 'toolbar ' + duration).not.toBeNull();
      expect.soft(fragment, 'export ' + duration).toEqual(display);
      if (!fragment) continue;
      const plan = configuredReviewExportPlan({
        index,
        advanced,
        document: { sequence, edits: fragment.edits, canvasComments: [] },
        sequenceFragment: true,
        videoCopyBoundaries: index.boundaries,
      });
      expect(plan).toMatchObject({
        kind: 'ready',
        video: 'copy',
        packetEdits:
          end === 4
            ? [
                { start: 0, end: 2 },
                { start: 4, end: duration, requestedEnd: duration },
              ]
            : [{ start: 0, end: 2 }],
      });
    }
  }
});

it('processes an occurrence mute on a copied fragment or refuses without an audio encoder', () => {
  const { index, advanced } = fixture();
  index.outputCodecs = { mp4: [], webm: [] };
  index.boundaries = [0, 2, 6, 12];
  advanced.ui.mode = 'basic';
  advanced.audio.original.mutes = [
    { id: 'manual', kind: 'range', occurrenceId: 'first', start: 2, end: 6, volume: 0 },
  ];
  const fragment = createReviewFragment({
    selection: { kind: 'range', start: 2, end: 6 },
    duration: index.duration,
    boundaries: index.boundaries,
    edits: [],
  })!;
  const plan = () =>
    configuredReviewExportPlan({
      index,
      advanced,
      document: { sequence: sequenceFixture(), edits: fragment.edits, canvasComments: [] },
      sequenceFragment: true,
      videoCopyBoundaries: index.boundaries,
    });
  expect
    .soft(plan())
    .toMatchObject({ kind: 'ready', video: 'copy', audio: 'process', reasons: ['original-audio'] });
  index.outputAudioCodecs!.mp4 = null;
  expect(plan()).toEqual({ kind: 'unavailable', reasons: ['audio-encoder'] });
});

it('admits AV1 with Opus and refuses a missing encoder without switching container or removing sound', () => {
  const args = fixture();
  const settings = { ...args.renderSettings, codec: 'av1' as const };
  const plan = () => configuredReviewExportPlan({ ...args, renderSettings: settings });
  expect(plan()).toMatchObject({ kind: 'unavailable', reasons: ['video-encoder'] });
  args.index.outputCodecs!.webm.push('av1');
  expect(plan()).toMatchObject({ kind: 'ready', video: 'render', audio: 'process' });
  expect(
    configuredReviewExportPlan({ ...args, renderSettings: { ...settings, format: 'mp4' } })
  ).toMatchObject({ kind: 'unavailable', reasons: ['video-encoder'] });
  args.index.outputAudioCodecs!.webm = null;
  args.index.processedAudioCodec = 'aac';
  expect(plan()).toMatchObject({ kind: 'unavailable', reasons: ['audio-encoder'] });
  args.index.audioCodec = 'opus';
  expect(plan()).toMatchObject({ kind: 'ready', video: 'render', audio: 'copy' });
});
it('copies a WebM AV1 source even without encoders and requires a real encoder on a changed profile', () => {
  const args = fixture();
  args.index = {
    ...args.index,
    container: 'webm',
    videoCodec: 'av1',
    audioCodec: 'opus',
    outputCodecs: { mp4: [], webm: [] },
    outputAudioCodecs: { mp4: null, webm: null },
  };
  const settings = { format: 'webm' as const, codec: 'av1' as const, frameRate: 0 as const };
  expect(configuredReviewExportPlan({ ...args, renderSettings: settings })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
  expect(
    configuredReviewExportPlan({ ...args, renderSettings: { ...settings, frameRate: 24 } })
  ).toMatchObject({ kind: 'unavailable', reasons: ['video-encoder'] });
});

it('can keep AVC packets and require AAC for compatible audio without an available video encoder', () => {
  const args = fixture();
  args.index.audioCodec = 'opus';
  args.index.outputCodecs = { mp4: [], webm: [] };
  const plan = () =>
    configuredReviewExportPlan({
      ...args,
      renderSettings: { frameRate: 0, format: 'mp4', codec: 'avc' },
      requireAac: true,
    });
  expect(plan()).toMatchObject({ kind: 'ready', video: 'copy', audio: 'process' });
  args.index.outputAudioCodecs!.mp4 = 'opus';
  expect(plan()).toEqual({ kind: 'unavailable', reasons: ['audio-encoder'] });
  args.index.audioCodec = 'aac';
  expect(plan()).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy' });
});
