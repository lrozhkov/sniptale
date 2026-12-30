import {
  createReviewPrivacy,
  createReviewRectangle,
} from '../../features/video/review/annotation-effects/shape';
import { translate } from '../../platform/i18n';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { removeReviewTrackItems, reviewTrackItems } from './track-items';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { sequenceFixture } from '../../features/video/review/montage/test-support';

it('names each privacy mode in its recording stack and keeps normal rectangles in the viewport', () => {
  const advancedContent = createQuickEditAdvancedContent();
  const blur = createReviewPrivacy(1, 4, 0, 'blur');
  const cover = createReviewPrivacy(2, 5, 1, 'cover');
  const shape = createReviewRectangle(3, 5, 2);
  advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [blur, cover, shape],
  };
  const rows = reviewTrackItems({
    track: 'annotationEffects',
    source: { duration: 6, width: 640, height: 360, mimeType: 'video/webm', size: 1 },
    filename: 'capture.webm',
    assets: new Map(),
    snapshots: [],
    locale: 'ru',
    document: { advancedContent, annotations: [], canvasComments: [], edits: [] },
  });
  expect(rows).toMatchObject([
    {
      id: blur.id,
      label: translate('gallery.videoReview.privacyBlur'),
      layerPlane: 'content',
      privacyMode: 'blur',
    },
    {
      id: cover.id,
      label: translate('gallery.videoReview.privacyCover'),
      layerPlane: 'content',
      privacyMode: 'cover',
    },
    { id: shape.id, label: translate('gallery.videoReview.shapeName'), layerPlane: 'viewport' },
  ]);
});

it('lists held Music on its authored source range after Cut', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.music = [
    {
      ...createQuickEditAudioClip({
        id: 'held',
        assetId: 'asset',
        timelineStart: 3,
        duration: 4,
        endMax: 10,
      }),
      timeDomain: 'result',
      freezePlacement: [{ start: 3, end: 7, offset: 0, rate: 1 }],
    },
  ];
  expect(
    reviewTrackItems({
      track: 'music',
      source: { duration: 10, width: 160, height: 90, mimeType: 'video/webm', size: 1 },
      filename: 'capture.webm',
      assets: new Map(),
      snapshots: [],
      locale: 'ru',
      document: {
        advancedContent,
        annotations: [],
        canvasComments: [],
        edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
      },
    })
  ).toMatchObject([{ id: 'held', start: 3, end: 7 }]);
});

it('lists anchored camera times on the lane even when playback skips them', () => {
  const source = { duration: 10, width: 160, height: 90, mimeType: 'video/webm', size: 1 };
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.webcam = {
    ...camera,
    timeDomain: 'result',
    positions: [
      {
        id: 'point',
        time: 2,
        pointAnchor: { sourceTime: 3 },
        placement: camera.placement,
        transition: { type: 'none', duration: 0 },
      },
    ],
    hiddenRanges: [
      {
        id: 'hidden',
        start: 2,
        end: 3,
        visualAnchor: [{ start: 3.5, end: 4.5, offset: 0, rate: 1 }],
      },
    ],
  };
  const rows = reviewTrackItems({
    track: 'webcam',
    source,
    filename: 'camera.webm',
    assets: new Map(),
    snapshots: [],
    locale: 'ru',
    document: {
      advancedContent,
      annotations: [],
      canvasComments: [],
      edits: [{ id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 }],
    },
  });
  expect(rows.slice(1).map(({ id, start, end }) => [id, start, end])).toEqual([
    ['point', 3, 3],
    ['hidden', 3.5, 4.5],
  ]);
});

it('keeps retained source focus intervals visible under cuts and separates the read-only source from edits', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.zoom.regions = [
    {
      ...createQuickEditZoomRegion({ id: 'focus', at: 2, duration: 1 }),
      sourceAnchor: { start: 5, end: 8 },
    },
  ];
  const document = { advancedContent, annotations: [], canvasComments: [], edits: [] };
  const args = {
    track: 'zoom' as const,
    document,
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'capture.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'ru' as const,
  };
  const focus = advancedContent.zoom.regions[0]!;
  focus.transform = { ...focus.transform, scale: 1.5 };
  expect(reviewTrackItems(args)[0]).toMatchObject({
    id: 'focus',
    detail: '1,5×',
    start: 5,
    end: 8,
    removable: true,
  });
  focus.keys = [
    { id: 'start', at: 0, family: 'zoom', transform: focus.transform },
    { id: 'end', at: 1, family: 'zoom', transform: { ...focus.transform, scale: 2 } },
  ];
  expect(reviewTrackItems(args)[0]?.detail).toBe('');
  expect(reviewTrackItems({ ...args, track: 'source' })[0]).toMatchObject({
    id: 'source',
    removable: false,
    start: 0,
    end: 10,
  });
});

it('removes selected voiceover clips and their mute bindings while preserving other audio and accepted state', () => {
  const content = createQuickEditAdvancedContent();
  const clip = {
    id: 'take',
    assetId: 'audio-asset',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  content.audio.voiceover = [clip, { ...clip, id: 'keep', timelineStart: 3 }];
  content.audio.original.mutes = [{ id: 'binding', kind: 'take', clipId: 'take' }];
  const before = structuredClone(content);
  const after = removeReviewTrackItems(content, 'voiceover', new Set(['take']), 10);
  expect(after.audio.voiceover.map((item) => item.id)).toEqual(['keep']);
  expect(after.audio.original.mutes).toEqual([]);
  expect(content).toEqual(before);
  expect(loadQuickEditAdvancedContentState(after)).not.toBeNull();
});

it('removes several focus items as one content change while retaining unrelated camera data', () => {
  const content = createQuickEditAdvancedContent();
  content.zoom.regions = ['a', 'b', 'keep'].map((id, i) =>
    createQuickEditZoomRegion({ id, at: i * 3, duration: 2 })
  );
  content.zoom.regions[2]!.linkTo = 'b';
  content.zoom.regions[2]!.linkEasing = 'linear';
  const after = removeReviewTrackItems(content, 'zoom', new Set(['a', 'b']), 10);
  expect(after.zoom.regions.map((item) => item.id)).toEqual(['keep']);
  expect(after.zoom.regions[0]).not.toHaveProperty('linkTo');
  expect(after.zoom.regions[0]).not.toHaveProperty('linkEasing');
  expect(content.zoom.regions).toHaveLength(3);
});

it('lists and removes each supported authored lane while keeping immutable source and media identities', async () => {
  const { createQuickEditAudioClip } = await import('../../features/video/review/advanced/audio');
  const { createQuickEditWebcam } = await import('../../features/video/review/advanced/webcam');
  const content = createQuickEditAdvancedContent();
  content.cursorMotions = [
    {
      id: 'cursor',
      start: 1,
      end: 2,
      enabled: true,
      shape: 'pointer',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: false,
      easing: 'linear',
      points: [
        { id: 'a', at: 0, x: 0.2, y: 0.2 },
        { id: 'b', at: 1, x: 0.8, y: 0.8 },
      ],
    },
  ];
  content.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'annotation',
        snapshotId: 'missing',
        enabled: false,
        start: 1,
        end: 2,
        attachment: 'content',
        transform: { x: 0, y: 0, width: 0.2, height: 0.2, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  for (const track of ['music', 'voiceover'] as const)
    content.audio[track] = [
      createQuickEditAudioClip({
        id: track,
        assetId: `asset:${track}`,
        timelineStart: 1,
        duration: 1,
        endMax: 10,
      }),
      {
        ...createQuickEditAudioClip({
          id: `${track}Muted`,
          assetId: `asset:${track}`,
          timelineStart: 3,
          duration: 1,
          endMax: 10,
        }),
        muted: true,
      },
    ];
  content.audio.voiceover[0]!.sourceAnchor = [{ start: 5, end: 6, offset: 0, duration: 1 }];
  content.audio.original.ranges = [{ id: 'range', start: 1, end: 2, volume: 0.5 }];
  content.webcam = createQuickEditWebcam(
    'asset:camera',
    { width: 640, height: 480 },
    { width: 1280, height: 720 }
  );
  content.webcam.positions = [
    {
      id: 'position',
      time: 1,
      placement: content.webcam.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  content.webcam.hiddenRanges = [{ id: 'hidden', start: 1, end: 2 }];
  const document = {
    advancedContent: content,
    annotations: [],
    canvasComments: [],
    edits: [
      {
        id: 'speed',
        kind: 'speed' as const,
        audio: 'speed' as const,
        requestedStart: 1,
        requestedEnd: 2,
        start: 1,
        end: 2,
        rate: 2 as const,
      },
      { id: 'cut', kind: 'cut' as const, requestedStart: 4, requestedEnd: 5, start: 4, end: 5 },
    ],
  };
  const args = {
    document,
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'source.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'en' as const,
  };
  const before = structuredClone(content);
  for (const track of [
    'source',
    'cursorMotion',
    'annotationEffects',
    'music',
    'voiceover',
    'originalAudio',
    'webcam',
  ] as const) {
    const rows = reviewTrackItems({ ...args, track });
    expect(rows.length).toBeGreaterThan(0);
    const removable = rows.filter((row) => row.removable);
    expect(removable.every((row) => !!row.timelineKey)).toBe(true);
    if (track === 'source') {
      expect(rows[0]!.removable).toBe(false);
      expect(rows.find((row) => row.id === 'speed')!.detail).toContain('2');
      continue;
    }
    const after = removeReviewTrackItems(
      content,
      track,
      new Set(removable.map((row) => row.id)),
      10
    );
    expect(
      reviewTrackItems({
        ...args,
        document: { ...document, advancedContent: after },
        track,
      }).filter((row) => row.removable)
    ).toEqual([]);
    expect(after.audio.voiceover === content.audio.voiceover || track === 'voiceover').toBe(true);
  }
  expect(reviewTrackItems({ ...args, track: 'text' })).toEqual([]);
  expect(removeReviewTrackItems(content, 'text', new Set(), 10)).toBe(content);
  expect(content).toEqual(before);
});

it('reports source ranges for anchored textClips and instances under Cut without marking tail inactive', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const content = createQuickEditAdvancedContent();
  content.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'graphic-after',
        snapshotId: 'missing',
        enabled: true,
        start: 4,
        end: 6,
        timeDomain: 'result',
        visualAnchor: [{ start: 6, end: 8, offset: 0, rate: 1 }],
        attachment: 'content',
        transform: { x: 0, y: 0, width: 0.2, height: 0.2, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
    textClips: [
      {
        ...createReviewAnnotationTextClip('text-after', 'After Cut', 6, 8, 1),
        visualAnchor: [{ start: 6, end: 8, offset: 0, rate: 1 }],
      },
      {
        ...createReviewAnnotationTextClip('text-tail', 'Tail', 8, 10, 2),
        visualAnchor: [{ start: 8, end: 10, offset: 0, rate: 1 }],
      },
    ],
  };
  const rows = reviewTrackItems({
    track: 'annotationEffects',
    document: {
      advancedContent: content,
      annotations: [],
      canvasComments: [],
      edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
    },
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'source.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'en',
  });
  expect(rows).toEqual([
    expect.objectContaining({ id: 'graphic-after', start: 6, end: 8, inactive: false }),
    expect.objectContaining({ id: 'text-after', start: 6, end: 8, inactive: false }),
    expect.objectContaining({ id: 'text-tail', start: 8, end: 10, inactive: false }),
  ]);
});

it('reports source-axis intervals for anchored music clips under a Cut', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.music = [
    {
      id: 'music-inside',
      assetId: 'asset-in',
      timelineStart: 2.5,
      sourceOffset: 0,
      duration: 1.2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      sourceAnchor: [{ start: 2.5, end: 3.7, offset: 0, duration: 1.2 }],
    },
    {
      id: 'music-across',
      assetId: 'asset-across',
      timelineStart: 4.2,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      sourceAnchor: [{ start: 4.2, end: 6.2, offset: 0, duration: 2 }],
    },
  ];
  const rows = reviewTrackItems({
    track: 'music',
    document: {
      advancedContent,
      annotations: [],
      canvasComments: [],
      edits: [{ id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 }],
    },
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'source.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'en',
  });
  expect(rows).toEqual([
    expect.objectContaining({ id: 'music-inside', start: 2.5, end: 3.7 }),
    expect.objectContaining({ id: 'music-across', start: 4.2, end: 6.2 }),
  ]);
});

it('lists and removes anchored keyboard and mouse presses on the source axis under Cut', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
        id: 'k-inside',
        family: 'keyboard',
        start: 2.4,
        end: 2.6,
        label: 'K',
        keys: ['K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8.2, end: 9.0, offset: 0, rate: 1 }],
        id: 'm-after',
        family: 'mouse',
        start: 8.2,
        end: 9.0,
        label: 'Click',
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const doc = {
    advancedContent,
    annotations: [],
    canvasComments: [],
    edits: [
      { id: 'cut', kind: 'cut' as const, start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    ],
  };
  const keyboardRows = reviewTrackItems({
    track: 'keyboard',
    document: doc,
    source: { duration: 12, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'source.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'en',
  });
  expect(keyboardRows).toEqual([
    expect.objectContaining({ id: 'k-inside', start: 2.4, end: 2.6, removable: true }),
  ]);
  const removed = removeReviewTrackItems(advancedContent, 'keyboard', new Set(['k-inside']), 12);
  expect(
    reviewTrackItems({
      track: 'keyboard',
      document: { ...doc, advancedContent: removed },
      source: { duration: 12, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'source.mp4',
      assets: new Map(),
      snapshots: [],
      locale: 'en',
    })
  ).toEqual([]);
});

it('distinguishes a live source area from a rectangle in the track list', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 1, 0), createReviewRectangle(1, 2, 1, true)],
  };
  const rows = (track: 'annotationEffects' | 'zoom') =>
    reviewTrackItems({
      track,
      document: { advancedContent, annotations: [], canvasComments: [], edits: [] },
      source: { duration: 3, width: 640, height: 360, mimeType: 'video/mp4', size: 1 },
      filename: 'demo.mp4',
      assets: new Map(),
      snapshots: [],
      locale: 'en',
    });
  expect(rows('annotationEffects').map((row) => row.label)).toEqual([
    translate('gallery.videoReview.shapeName'),
    translate('gallery.videoReview.liftRegion'),
  ]);
  expect(rows('zoom')).toEqual([]);
});

it('lists independent sequence sounds on their matching lane alongside regular audio clips', () => {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.voiceover = [
    createQuickEditAudioClip({
      id: 'shared-id',
      assetId: 'asset-vo',
      timelineStart: 0,
      duration: 1,
      endMax: 10,
    }),
  ];
  const baseSequence = sequenceFixture();
  const micSound = {
    id: 'shared-id',
    lane: 'voiceover' as const,
    sourceId: 'mic-source',
    start: 1.5,
    sourceStart: 0,
    sourceEnd: 3,
    rate: 1,
    holds: [],
    offset: 0,
    audio: { volume: 0.8, muted: false },
    gains: [],
  };
  const musicSound = {
    id: 'music-sound',
    lane: 'music' as const,
    sourceId: 'A',
    start: 2,
    sourceStart: 0,
    sourceEnd: 2.5,
    rate: 1,
    holds: [],
    offset: 0,
    audio: { volume: 1, muted: true },
    gains: [],
  };
  const sequence = {
    ...baseSequence,
    sources: [
      ...baseSequence.sources,
      {
        ...baseSequence.sources[0]!,
        id: 'mic-source',
        assetId: 'bytes-mic',
        recording: { id: 'rec-1', groupId: 'grp-1', role: 'microphone' as const },
      },
    ],
    sounds: [micSound, musicSound],
  };
  const document = { advancedContent, annotations: [], canvasComments: [], edits: [], sequence };
  const common = {
    document,
    source: { duration: 10, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
    filename: 'capture.mp4',
    assets: new Map([['asset-vo', { filename: 'take.webm' }]]),
    snapshots: [],
    locale: 'en' as const,
  };

  expect(reviewTrackItems({ ...common, track: 'voiceover' })).toEqual([
    expect.objectContaining({
      id: 'shared-id',
      label: 'take.webm',
      timelineKey: 'audio:shared-id',
      removable: true,
      selection: { kind: 'audio', lane: 'voiceover', id: 'shared-id' },
    }),
    expect.objectContaining({
      id: 'shared-id',
      start: 1.5,
      end: 4.5,
      label: translate('gallery.videoReview.sequenceSoundMic'),
      detail: '80%',
      timelineKey: 'sound:shared-id',
      removable: false,
      inactive: false,
      selection: { kind: 'none' },
      sequenceSound: micSound,
    }),
  ]);
  expect(reviewTrackItems({ ...common, track: 'music' })).toEqual([
    expect.objectContaining({
      id: 'music-sound',
      start: 2,
      end: 4.5,
      detail: translate('gallery.videoReview.trackItemMuted'),
      timelineKey: 'sound:music-sound',
      removable: false,
      inactive: true,
      selection: { kind: 'none' },
      sequenceSound: musicSound,
    }),
  ]);
});

it('retains individual layer identities and names both rows of a saved group', () => {
  const advancedContent = createQuickEditAdvancedContent();
  const shapeClips = [createReviewRectangle(0, 1, 0), createReviewRectangle(1, 2, 1)];
  const members = shapeClips.map((clip) => clip.id);
  const group = {
    id: 'group',
    name: 'Lower third',
    members,
    scale: 1,
    rotation: 0,
    x: 0.5,
    y: 0.5,
    width: 0.3,
    height: 0.2,
  };
  advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips,
    graphicGroups: [group],
  };
  const rows = reviewTrackItems({
    track: 'annotationEffects',
    document: { advancedContent, annotations: [], canvasComments: [], edits: [] },
    source: { duration: 3, width: 640, height: 360, mimeType: 'video/mp4', size: 1 },
    filename: 'demo.mp4',
    assets: new Map(),
    snapshots: [],
    locale: 'en',
  });
  expect(rows.map((row) => row.id)).toEqual(members);
  expect(rows.map((row) => row.layerGroup?.name)).toEqual(['Lower third', 'Lower third']);
  const remaining = removeReviewTrackItems(
    advancedContent,
    'annotationEffects',
    new Set([members[0]!]),
    3
  );
  expect(remaining.annotationEffects?.graphicGroups).toBeUndefined();
  expect(remaining.annotationEffects?.shapeClips).toEqual([shapeClips[1]]);
});
