import { createGlTransitionSelection, GL_TRANSITIONS } from '../../project/transition/gl-catalog';
import {
  lockedReviewChange,
  reviewTrackEnabled,
  reviewTrackOutputVisible,
  usesPreviousGraphicsSwitch,
  withReviewTrackEnabled,
  withReviewTrackOutputVisible,
} from './track-controls';
import { resolveQuickEditEffectiveFeatures } from './effective';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { replayReviewHistory } from '../document';
import { describe, expect, it } from 'vitest';
import type { Gradient } from '@sniptale/foundation/paint';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from './defaults';

it('admits background motion in saved state and refuses malformed controls', () => {
  const state = createQuickEditAdvancedState();
  state.background = { ...state.background, motion: { mode: 'drift', speed: 70, intensity: 90 } };
  expect(loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)))?.background.motion).toEqual(
    state.background.motion
  );
  for (const motion of [
    { mode: 'aurora', speed: 50, intensity: 50 },
    { mode: 'drift', speed: 50, intensity: 101 },
    { mode: 'waves', speed: '25', intensity: 50 },
  ]) {
    expect(
      loadQuickEditAdvancedState({ ...state, background: { ...state.background, motion } })
    ).toBeNull();
  }
});
import { loadQuickEditAdvancedContentState, loadQuickEditAdvancedState } from './validation';
import { buildReviewTimeMap } from '../timeline';
import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION, type QuickEditAdvancedState } from './types';

it('admits only bounded non-overlapping peak corrections from schema 67', () => {
  const state = createQuickEditAdvancedState();
  const dip = { start: 0, end: 2400, db: 9 };
  const accepted = {
    signal: 'a'.repeat(64),
    count: 1,
    dips: [dip, { ...dip, start: 3360, end: 3361 }],
  };
  const read = (peakReduction: unknown, schemaVersion = 67) =>
    loadQuickEditAdvancedState({
      ...state,
      schemaVersion,
      audio: { ...state.audio, peakReduction },
    });
  expect(read(accepted)?.audio.peakReduction).toEqual(accepted);
  expect(read(accepted, 66)).toBeNull();
  expect(read(undefined, 66)).toEqual(state);
  for (const invalid of [
    null,
    [],
    {},
    { ...accepted, signal: 'invalid' },
    { ...accepted, extra: true },
    ...[0, 3, 1.5, '2'].map((count) => ({ ...accepted, count })),
    ...[
      [],
      Array(513).fill(dip),
      [null],
      [dip, dip],
      [{ ...dip, extra: true }],
      ...[
        { start: -1 },
        { start: 0.5 },
        { end: 0 },
        { end: 2401 },
        { end: 1.5 },
        { db: 0 },
        { db: NaN },
        { db: 10 },
        { start: 86400 * 48000, end: 86400 * 48000 + 1 },
      ].map((fields) => [{ ...dip, ...fields }]),
    ].map((dips) => ({ ...accepted, dips })),
  ])
    expect(read(invalid)).toBeNull();
});

it('retains the master profile only in an admitted audio schema, without writing defaults', () => {
  const state = createQuickEditAdvancedState();
  const audio = { ...state.audio, normalization: 'tutorial-v1' };
  expect(loadQuickEditAdvancedState({ ...state, audio })?.audio).toEqual(audio);
  for (const normalization of [null, true, 0, 'auto', { gain: 1.1 }])
    expect(loadQuickEditAdvancedState({ ...state, audio: { ...audio, normalization } })).toBeNull();
  for (const schemaVersion of [63, 64]) {
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion })?.audio).toEqual(state.audio);
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion, audio })).toBeNull();
  }
});

const gradient: Gradient = {
  type: 'linear',
  angle: 135,
  interpolation: 'srgb',
  repeat: { enabled: false, span: 1 },
  stops: [
    { id: 'a', color: '#101010ff', position: 0, midpoint: 0.5 },
    { id: 'b', color: '#f0f0f0ff', position: 1, midpoint: 0.5 },
  ],
};

it.each([undefined, true, false])(
  'retains the optional initial-mode choice value %s',
  (pending) => {
    const advanced = createQuickEditAdvancedState();
    if (pending !== undefined) advanced.ui.modeSelectionPending = pending;
    const loaded = loadQuickEditAdvancedState(advanced);
    expect(loaded?.ui.modeSelectionPending).toBe(pending);
    expect(loadQuickEditAdvancedState(loaded)).toEqual(loaded);
  }
);

it('rejects malformed initial-mode choice values', () => {
  const advanced = createQuickEditAdvancedState();
  expect(
    loadQuickEditAdvancedState({
      ...advanced,
      ui: { ...advanced.ui, modeSelectionPending: 'true' },
    })
  ).toBeNull();
});

const zoomRegion = (id: string, start: number, end: number) => ({
  id,
  start,
  end,
  transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'none', duration: 0 },
  exit: { type: 'none', duration: 0 },
});

const audioClip = (id: string) => ({
  id,
  assetId: 'asset:voice',
  timelineStart: 2,
  sourceOffset: 0,
  duration: 5,
  volume: 1,
  muted: false,
  fadeIn: 0.1,
  fadeOut: 0.1,
});

const advanced = (): QuickEditAdvancedState => ({
  schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  ui: {
    mode: 'advanced',
    tracks: { actions: false, zoom: true, audio: true },
    overlaysVisible: true,
  },
  zoom: {
    enabled: true,
    regions: [
      {
        id: 'z1',
        start: 1,
        end: 4,
        transform: { scale: 1.5, centerX: 0.25, centerY: 0.75 },
        enter: { type: 'ease-in-out', duration: 0.3 },
        exit: { type: 'none', duration: 0 },
      },
    ],
  },
  background: {
    enabled: true,
    type: 'solid',
    color: '#101010ff',
    layout: { padding: 40, cornerRadius: 24 },
  },
  audio: {
    original: { muted: true, volume: 0.5 },
    voiceover: [audioClip('v1')],
    music: [],
  },
});

it('migrates absent legacy state to defaults at the single load point', () => {
  expect(loadQuickEditAdvancedState(undefined)).toEqual(createQuickEditAdvancedState());
});

describe('migrates v1 source-time placements to result time (R03)', () => {
  const segments = buildReviewTimeMap(12, [
    { id: 'cut-1', start: 0, end: 2, requestedStart: 0, requestedEnd: 2, kind: 'cut' },
    {
      id: 'speed-1',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      kind: 'speed',
      rate: 2,
      audio: 'speed',
    },
  ]);

  it('migrates a v1 payload through the conversion segments', () => {
    const legacy: unknown = {
      ...structuredClone(advanced()),
      schemaVersion: 1,
      zoom: {
        enabled: true,
        regions: [
          {
            id: 'zoom-1',
            start: 8,
            end: 10,
            transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
            enter: { type: 'ease-in-out', duration: 0.3 },
            exit: { type: 'ease-in-out', duration: 0.3 },
          },
        ],
      },
      audio: {
        ...structuredClone(advanced()).audio,
        voiceover: [audioClip('v1')],
      },
    };
    const migrated = loadQuickEditAdvancedState(legacy, segments);
    expect(migrated?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
    expect(migrated?.zoom.regions[0]).toMatchObject({ start: 4, end: 6 });
    // Source 2 maps to the start of the sped segment at result time 0.
    expect(migrated?.audio.voiceover[0]).toMatchObject({ timelineStart: 0 });
    expect(JSON.parse(migrated?.recoveryV1 ?? '')).toMatchObject({ schemaVersion: 1 });
  });

  it('round-trips the migrated payload without re-migrating', () => {
    const legacy: unknown = {
      ...structuredClone(advanced()),
      schemaVersion: 1,
    };
    const migrated = loadQuickEditAdvancedState(legacy, segments);
    expect(loadQuickEditAdvancedState(structuredClone(migrated), segments)).toEqual(migrated);
  });

  it('refuses v1 payloads without conversion segments', () => {
    const legacy: unknown = { ...structuredClone(advanced()), schemaVersion: 1 };
    expect(loadQuickEditAdvancedState(legacy)).toBeNull();
  });

  it('keeps a partially removed region dormant instead of collapsing it', () => {
    const legacy: unknown = {
      ...structuredClone(advanced()),
      schemaVersion: 1,
    };
    const migrated = loadQuickEditAdvancedState(legacy, segments);
    // Region z1 starts inside the removed [0,2) span; the converted pair is
    // degenerate, so the stored interval is retained verbatim.
    expect(migrated?.zoom.regions[0]).toMatchObject({ start: 1, end: 4 });
  });
});

it('parses a canonical round trip unchanged', () => {
  const value = advanced();
  expect(loadQuickEditAdvancedState(structuredClone(value))).toEqual(value);
});

it('round-trips a gradient background through the shared paint normalizer', () => {
  const stored: unknown = {
    ...structuredClone(advanced()),
    background: {
      enabled: true,
      type: 'gradient',
      gradient,
      layout: { padding: 40, cornerRadius: 24 },
    },
  };
  const parsed = loadQuickEditAdvancedState(stored);
  expect(parsed?.background).toEqual({
    enabled: true,
    type: 'gradient',
    gradient,
    layout: { padding: 40, cornerRadius: 24 },
  });
  expect(loadQuickEditAdvancedState(structuredClone({ ...parsed }))).toEqual(parsed);
});

it('normalizes solid colors through the shared paint normalizer', () => {
  const stored: unknown = {
    ...structuredClone(advanced()),
    background: {
      enabled: true,
      type: 'solid',
      color: '#ff0000',
      layout: { padding: 40, cornerRadius: 24 },
    },
  };
  expect(loadQuickEditAdvancedState(stored)?.background).toEqual({
    enabled: true,
    type: 'solid',
    color: '#ff0000ff',
    layout: { padding: 40, cornerRadius: 24 },
  });
});

describe('rejects malformed persisted state', () => {
  it('rejects unknown schema versions and non-records', () => {
    expect(loadQuickEditAdvancedState(null)).toBeNull();
    expect(loadQuickEditAdvancedState('state')).toBeNull();
    expect(
      loadQuickEditAdvancedState({
        ...structuredClone(advanced()),
        schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedState({ ...structuredClone(advanced()), schemaVersion: 0 })
    ).toBeNull();
  });

  it('rejects invalid mode and track visibility', () => {
    expect(
      loadQuickEditAdvancedState({
        ...structuredClone(advanced()),
        ui: {
          mode: 'pro',
          tracks: { actions: true, zoom: true, audio: true },
          overlaysVisible: true,
        },
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedState({
        ...structuredClone(advanced()),
        ui: {
          mode: 'advanced',
          tracks: { actions: 1, zoom: true, audio: true },
          overlaysVisible: true,
        },
      })
    ).toBeNull();
  });

  it('falls legacy workspaces back to visible overlays', () => {
    const legacy = structuredClone(advanced()) as unknown as Record<string, unknown>;
    delete (legacy['ui'] as Record<string, unknown>)['overlaysVisible'];
    const loaded = loadQuickEditAdvancedState(legacy);
    expect(loaded?.ui.overlaysVisible).toBe(true);
    const hidden = loadQuickEditAdvancedState({
      ...structuredClone(advanced()),
      ui: {
        mode: 'advanced',
        tracks: { actions: false, zoom: true, audio: true },
        overlaysVisible: false,
      },
    });
    expect(hidden?.ui.overlaysVisible).toBe(false);
  });

  it('rejects out-of-range camera transforms', () => {
    const high: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [
          {
            ...zoomRegion('z1', 1, 4),
            transform: { scale: 8, centerX: 0.5, centerY: 0.5 },
          },
        ],
      },
    };
    expect(loadQuickEditAdvancedState(high)).toBeNull();
    const offCenter: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [
          {
            ...zoomRegion('z1', 1, 4),
            transform: { scale: 1.5, centerX: 1.2, centerY: 0.5 },
          },
        ],
      },
    };
    expect(loadQuickEditAdvancedState(offCenter)).toBeNull();
  });

  it('rejects duplicated ids but allows adjacent non-overlapping regions', () => {
    const duplicated: unknown = {
      ...structuredClone(advanced()),
      zoom: { enabled: true, regions: [zoomRegion('a', 0, 3), zoomRegion('a', 3, 3.5)] },
    };
    expect(loadQuickEditAdvancedState(duplicated)).toBeNull();
    const adjacent: unknown = {
      ...structuredClone(advanced()),
      zoom: { enabled: true, regions: [zoomRegion('a', 0, 3), zoomRegion('b', 3, 3.5)] },
    };
    expect(loadQuickEditAdvancedState(adjacent)).not.toBeNull();
    const overlapping: unknown = {
      ...structuredClone(advanced()),
      zoom: { enabled: true, regions: [zoomRegion('a', 0, 3), zoomRegion('b', 2, 3.5)] },
    };
    expect(loadQuickEditAdvancedState(overlapping)).toBeNull();
  });

  it('round-trips link easing and rejects unsupported values while legacy links still parse', () => {
    const withEasing: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [
          { ...zoomRegion('a', 0, 2), linkTo: 'b', linkEasing: 'linear' },
          zoomRegion('b', 4, 6),
        ],
      },
    };
    const parsed = loadQuickEditAdvancedState(withEasing);
    expect(parsed?.zoom.regions[0]).toMatchObject({ linkTo: 'b', linkEasing: 'linear' });
    expect(loadQuickEditAdvancedState(structuredClone({ ...parsed }))).toEqual(parsed);
    // Documents written before the setting existed keep the implicit smooth default.
    const legacy: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [{ ...zoomRegion('a', 0, 2), linkTo: 'b' }, zoomRegion('b', 4, 6)],
      },
    };
    const parsedLegacy = loadQuickEditAdvancedState(legacy);
    expect(parsedLegacy?.zoom.regions[0]).toMatchObject({ linkTo: 'b' });
    expect(parsedLegacy?.zoom.regions[0]?.linkEasing).toBeUndefined();
    const hostile: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [
          { ...zoomRegion('a', 0, 2), linkTo: 'b', linkEasing: 'bounce' },
          zoomRegion('b', 4, 6),
        ],
      },
    };
    expect(loadQuickEditAdvancedState(hostile)).toBeNull();
  });

  it('rejects malformed transitions', () => {
    const negative: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [{ ...zoomRegion('z1', 1, 4), enter: { type: 'linear', duration: -1 } }],
      },
    };
    expect(loadQuickEditAdvancedState(negative)).toBeNull();
    const unknownType: unknown = {
      ...structuredClone(advanced()),
      zoom: {
        enabled: true,
        regions: [{ ...zoomRegion('z1', 1, 4), exit: { type: 'bounce', duration: 0.3 } }],
      },
    };
    expect(loadQuickEditAdvancedState(unknownType)).toBeNull();
  });

  it('rejects malformed background variants', () => {
    const hostileColor: unknown = {
      ...structuredClone(advanced()),
      background: {
        enabled: true,
        type: 'solid',
        color: 'javascript:alert(1)',
        layout: { padding: 0, cornerRadius: 0 },
      },
    };
    expect(loadQuickEditAdvancedState(hostileColor)).toBeNull();
    const solidPaintAsGradient: unknown = {
      ...structuredClone(advanced()),
      background: {
        enabled: true,
        type: 'gradient',
        gradient: { ...gradient, stops: [gradient.stops[0]] },
        layout: { padding: 0, cornerRadius: 0 },
      },
    };
    expect(loadQuickEditAdvancedState(solidPaintAsGradient)).toBeNull();
    const imageFit: unknown = {
      ...structuredClone(advanced()),
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:bg',
        imageFit: 'fill',
        layout: { padding: 0, cornerRadius: 0 },
      },
    };
    expect(loadQuickEditAdvancedState(imageFit)).toBeNull();
  });

  it('rejects malformed audio clips and duplicates', () => {
    const negativeStart: unknown = {
      ...structuredClone(advanced()),
      audio: {
        ...structuredClone(advanced().audio),
        voiceover: [{ ...audioClip('v1'), timelineStart: -1 }],
      },
    };
    expect(loadQuickEditAdvancedState(negativeStart)).toBeNull();
    const loud: unknown = {
      ...structuredClone(advanced()),
      audio: {
        ...structuredClone(advanced().audio),
        voiceover: [{ ...audioClip('v1'), volume: 3 }],
      },
    };
    expect(loadQuickEditAdvancedState(loud)).toBeNull();
    const duplicated: unknown = {
      ...structuredClone(advanced()),
      audio: {
        ...structuredClone(advanced().audio),
        voiceover: [audioClip('v1'), audioClip('v1')],
      },
    };
    expect(loadQuickEditAdvancedState(duplicated)).toBeNull();
  });
});

it('loads content snapshots and rejects ui leakage or schema drift', () => {
  const state = advanced();
  const content = { zoom: state.zoom, background: state.background, audio: state.audio };
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 2 })).toEqual({
    ...content,
    schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  });
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 1 })).toBeNull();
  expect(loadQuickEditAdvancedContentState({ ...state, schemaVersion: 2 })).toBeNull();
  expect(loadQuickEditAdvancedContentState(undefined)).toBeNull();
});

it('preserves spotlight settings through advanced content parsing and rejects malformed openings', async () => {
  const { createQuickEditSpotlight } = await import('../../project/scene/focus-appearance');
  const state = advanced();
  state.zoom.regions[0]!.spotlight = createQuickEditSpotlight();
  expect(loadQuickEditAdvancedState(state)).toEqual(state);
  const malformed = structuredClone(state);
  malformed.zoom.regions[0]!.spotlight!.area.width = 2;
  expect(loadQuickEditAdvancedState(malformed)).toBeNull();
});

it.each(['fixed', 'follow-video'] as const)(
  'round trips %s background motion through workspace and history codecs',
  (zoomBehavior) => {
    for (const background of [
      { enabled: false as const },
      advanced().background,
      {
        enabled: true as const,
        type: 'gradient' as const,
        gradient,
        layout: { padding: 40, cornerRadius: 12 },
      },
      {
        enabled: true as const,
        type: 'image' as const,
        assetId: 'image',
        imageFit: 'cover' as const,
        layout: { padding: 40, cornerRadius: 12 },
      },
    ]) {
      const state = { ...advanced(), background: { ...background, zoomBehavior } };
      const parsed = loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)));
      expect(parsed?.background).toEqual(state.background);
      expect(loadQuickEditAdvancedState(parsed)).toEqual(parsed);
      const { ui: _ui, ...content } = state;
      expect(
        loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)))?.background
      ).toEqual(state.background);
    }
  }
);

it('preserves absent legacy motion and rejects malformed modes', () => {
  expect(loadQuickEditAdvancedState(advanced())?.background.zoomBehavior).toBeUndefined();
  for (const zoomBehavior of ['other', null, 1, {}, true]) {
    const state = { ...advanced(), background: { ...advanced().background, zoomBehavior } };
    expect(loadQuickEditAdvancedState(state)).toBeNull();
    const { ui: _ui, ...content } = state;
    expect(loadQuickEditAdvancedContentState(content)).toBeNull();
  }
});

it('restores the chosen background motion through undo, redo and parsed history content', () => {
  const { ui: _ui, ...before } = advanced();
  const after = loadQuickEditAdvancedContentState({
    ...before,
    background: { ...before.background, zoomBehavior: 'follow-video' },
  });
  expect(after).not.toBeNull();
  if (!after) throw new Error('Expected valid advanced content');
  const history = [
    { id: 'background-mode', at: 1, target: 'advancedContent' as const, before, after },
  ];
  const source = { width: 800, height: 450, duration: 4, mimeType: 'video/webm', size: 1 };
  expect(
    replayReviewHistory(history, 1, source, before).advancedContent.background.zoomBehavior
  ).toBe('follow-video');
  expect(replayReviewHistory(history, 0, source, before).advancedContent.background).toEqual(
    before.background
  );
  expect(replayReviewHistory(history, 1, source, before).advancedContent.background).toEqual(
    after.background
  );
});

it('retains explicit audio tempo across storage parsing and rejects malformed tempo', () => {
  const content = createQuickEditAdvancedContent();
  const clip = {
    id: 'voice',
    assetId: 'asset',
    timelineStart: 1,
    sourceOffset: 0,
    duration: 4,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  content.audio.voiceover = [{ ...clip, tempo: 2 }];
  expect(
    loadQuickEditAdvancedContentState(structuredClone(content))?.audio.voiceover[0]?.tempo
  ).toBe(2);
  for (const tempo of [0, 0.24, 4.01, NaN, '2', null]) {
    expect(
      loadQuickEditAdvancedContentState({
        ...content,
        audio: { ...content.audio, voiceover: [{ ...clip, tempo }] },
      })
    ).toBeNull();
  }
  content.audio.voiceover = [clip];
  expect(loadQuickEditAdvancedContentState(content)?.audio.voiceover[0]).not.toHaveProperty(
    'tempo'
  );
  content.audio.music = [{ ...clip, tempo: 2 }];
  expect(loadQuickEditAdvancedContentState(content)).toBeNull();
});

it('round-trips independent blur phases without enabling old workspaces and rejects malformed exposure', () => {
  const motionBlur = {
    enter: { enabled: true, strength: 0.15 },
    exit: { enabled: false, strength: 0.8 },
    link: { enabled: true, strength: 0.4 },
  };
  const payload = {
    ...advanced(),
    zoom: { enabled: true, regions: [{ ...zoomRegion('a', 0, 2), motionBlur }] },
  };
  const parsed = loadQuickEditAdvancedState(payload);
  expect(parsed?.zoom.regions[0]?.motionBlur).toEqual(motionBlur);
  expect(loadQuickEditAdvancedState(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  const legacy = loadQuickEditAdvancedState({
    ...advanced(),
    zoom: { enabled: true, regions: [zoomRegion('a', 0, 2)] },
  });
  expect(legacy?.zoom.regions[0]?.motionBlur).toBeUndefined();
  for (const value of [
    null,
    true,
    { enter: null },
    { exit: { enabled: 1, strength: 0.5 } },
    { link: { enabled: true, strength: -1 } },
    { enter: { enabled: true, strength: 1.01 } },
    { enter: { enabled: true, strength: NaN } },
  ]) {
    expect(
      loadQuickEditAdvancedState({
        ...payload,
        zoom: { enabled: true, regions: [{ ...zoomRegion('a', 0, 2), motionBlur: value }] },
      })
    ).toBeNull();
  }
});

it('round trips inactive image choices in state and history content, rejecting malformed references', () => {
  const rememberedImage = { assetId: 'project-asset:background', imageFit: 'contain' as const };
  for (const background of [
    { enabled: false as const, rememberedImage },
    { ...advanced().background, rememberedImage },
  ]) {
    const state = { ...advanced(), background };
    expect(loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    const content = { ...createQuickEditAdvancedContent(), background };
    expect(loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)))).toEqual(content);
  }
  for (const rememberedImage of [
    null,
    {},
    { assetId: '', imageFit: 'cover' },
    { assetId: 'a', imageFit: 'stretch' },
  ]) {
    expect(
      loadQuickEditAdvancedState({ ...advanced(), background: { enabled: false, rememberedImage } })
    ).toBeNull();
  }
});

it('round-trips optional background blur without rewriting legacy history layouts', () => {
  for (const blur of [undefined, 0, 12, 25]) {
    const state = advanced();
    if (!state.background.enabled) throw new Error('Expected background fixture');
    if (blur !== undefined) state.background.layout.blur = blur;
    expect(loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)))?.background).toEqual(
      state.background
    );
    const content = { ...createQuickEditAdvancedContent(), background: state.background };
    expect(
      loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)))?.background
    ).toEqual(state.background);
  }
  for (const blur of [-1, 26, NaN, Infinity, '12', null]) {
    const state = advanced();
    if (!state.background.enabled) throw new Error('Expected background fixture');
    expect(
      loadQuickEditAdvancedState({
        ...state,
        background: { ...state.background, layout: { ...state.background.layout, blur } },
      })
    ).toBeNull();
  }
});

it('rejects unsupported schema identities and UI-bearing history content while retaining released schemas', () => {
  const content = createQuickEditAdvancedContent();
  for (
    let schemaVersion = 2;
    schemaVersion <= QUICK_EDIT_ADVANCED_SCHEMA_VERSION;
    schemaVersion++
  ) {
    expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion })).not.toBeNull();
  }
  for (const schemaVersion of [0, 1, 2.5, '2', NaN, QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1]) {
    expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion })).toBeNull();
  }
  expect(loadQuickEditAdvancedContentState({ ...content, ui: advanced().ui })).toBeNull();
  expect(loadQuickEditAdvancedState({ ...advanced(), ui: { mode: 'unknown' } })).toBeNull();
  expect(Object.keys(loadQuickEditAdvancedState(advanced())!)).toEqual([
    'schemaVersion',
    'ui',
    'zoom',
    'background',
    'audio',
  ]);
});

it('retains the complete source filter stack in saved content and reversible history', () => {
  const before = createQuickEditAdvancedContent();
  const color = createSourceImageFilter('color', 'color');
  if (color.kind !== 'color') throw new Error('Expected color.');
  color.parameters.exposure = 0.5;
  const after = {
    ...before,
    sourceFilters: {
      version: 1 as const,
      filters: [
        createSourceImageFilter('bloom', 'bloom'),
        { ...createSourceImageFilter('blur', 'blur'), enabled: false },
        color,
      ],
    },
  };
  const parsed = loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(after)));
  expect(parsed).toEqual(after);
  expect(parsed?.sourceFilters).not.toBe(after.sourceFilters);
  expect(
    loadQuickEditAdvancedState({ ...after, ui: createQuickEditAdvancedState().ui })?.sourceFilters
  ).toEqual(after.sourceFilters);
  const history = [{ id: 'filters', at: 1, target: 'advancedContent' as const, before, after }];
  const source = { width: 640, height: 360, duration: 8, mimeType: 'video/webm', size: 100 };
  expect(replayReviewHistory(history, 1, source, before).advancedContent.sourceFilters).toEqual(
    after.sourceFilters
  );
  expect(
    replayReviewHistory(history, 0, source, before).advancedContent.sourceFilters
  ).toBeUndefined();
  expect(replayReviewHistory(history, 1, source, before).advancedContent.sourceFilters).toEqual(
    after.sourceFilters
  );
});
it('refuses unsupported source filters and declared historical versions without mutating the document', () => {
  const sourceFilters = { version: 1, filters: [createSourceImageFilter('blur', 'blur')] };
  const content = { ...createQuickEditAdvancedContent(), sourceFilters };
  for (const stack of [
    null,
    { ...sourceFilters, version: 2 },
    {
      version: 1,
      filters: [{ id: 'future', kind: 'custom', enabled: true, intensity: 1, parameters: {} }],
    },
    { version: 1, filters: [{ ...sourceFilters.filters[0], parameters: { radius: Infinity } }] },
  ]) {
    const raw = { ...content, sourceFilters: stack };
    const before = structuredClone(raw);
    expect(loadQuickEditAdvancedContentState(raw)).toBeNull();
    expect(raw).toEqual(before);
  }
  for (const schemaVersion of [1, 2, 29])
    expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion })).toBeNull();
  const older = { ...createQuickEditAdvancedContent(), schemaVersion: 29 };
  expect(loadQuickEditAdvancedContentState(older)?.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
});

it.each(['keyboard', 'mouse'] as const)(
  'restores legacy disabled actions through the %s lane alone',
  (family) => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks.actions = false;
    state.actionsEnabled = false;
    delete state.ui.tracks.keyboard;
    delete state.ui.tracks.mouse;
    const next = withReviewTrackEnabled(state, family, true);
    expect(next.actionsEnabled).toBe(true);
    expect(next.ui.tracks[family]).toBe(true);
    expect(resolveQuickEditEffectiveFeatures(next).actionsApplied).toBe(true);
    expect(next.ui.tracks[family === 'keyboard' ? 'mouse' : 'keyboard']).toBe(false);
    expect(state.actionsEnabled).toBe(false);
  }
);

it('does not revive the other explicitly enabled family when restoring a legacy master', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks = { ...state.ui.tracks, actions: true, keyboard: true, mouse: true };
  state.actionsEnabled = false;
  const next = withReviewTrackEnabled(state, 'keyboard', true);
  expect(next.ui.tracks.keyboard).toBe(true);
  expect(next.ui.tracks.mouse).toBe(false);
  expect(next.actionsEnabled).toBe(true);
  const muted = withReviewTrackEnabled(next, 'keyboard', false);
  expect(resolveQuickEditEffectiveFeatures(muted).actionsApplied).toBe(false);
});

describe('sourceStyles persistence validation', () => {
  const validStyle = (id: string, start: number, end: number) => ({
    id,
    start,
    end,
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#112233ff',
      layout: { padding: 24, cornerRadius: 12 },
      rememberedImage: { assetId: 'project-asset:bg-remembered', imageFit: 'cover' as const },
    },
    windowHeader: {
      kind: 'application' as const,
      style: 'macos' as const,
      theme: 'dark' as const,
      title: 'Clip',
      url: '',
      faviconEnabled: false,
    },
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] },
  });

  it('round-trips adjacent sourceStyles and keeps legacy documents without fabricated intervals', () => {
    const legacy = { ...createQuickEditAdvancedContent(), schemaVersion: 36 };
    const loadedLegacy = loadQuickEditAdvancedContentState(legacy);
    expect(loadedLegacy?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
    expect(loadedLegacy?.sourceStyles).toBeUndefined();

    const styleA = validStyle('style-a', 1, 4);
    const styleB = {
      id: 'style-b',
      start: 4,
      end: 7,
      visualAnchor: [{ start: 4, end: 7, offset: 0, rate: 1 }],
      background: { enabled: false as const },
    };
    const content = {
      ...createQuickEditAdvancedContent(),
      sourceStyles: [styleA, styleB],
    };
    const parsed = loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)));
    expect(parsed).toEqual(content);
    expect(
      loadQuickEditAdvancedState({ ...content, ui: createQuickEditAdvancedState().ui })
        ?.sourceStyles
    ).toEqual(content.sourceStyles);
  });

  it('rejects historical schema versions, missing anchors, overlapping spans, and malformed payloads', () => {
    const base = createQuickEditAdvancedContent();
    const styleA = validStyle('style-a', 1, 4);

    for (const schemaVersion of [2, 30, 36]) {
      expect(
        loadQuickEditAdvancedContentState({ ...base, schemaVersion, sourceStyles: [styleA] })
      ).toBeNull();
    }

    const { visualAnchor: _missing, ...unanchored } = styleA;
    const freezeSpanA = {
      id: 'f-a',
      start: 4,
      end: 5,
      visualAnchor: [{ start: 0, end: 1, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 }],
      background: { enabled: false },
    };
    const freezeSpanOverlap = {
      id: 'f-b',
      start: 4.5,
      end: 5.5,
      visualAnchor: [{ start: 0.5, end: 1.5, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 }],
      background: { enabled: false },
    };

    for (const badStyles of [
      null,
      'not-an-array',
      [unanchored],
      [{ ...styleA, visualAnchor: [] }],
      [{ ...styleA, id: ' bad ' }],
      [{ ...styleA, start: -1 }],
      [{ ...styleA, start: 4, end: 4 }],
      [{ ...styleA, start: 5, end: 4 }],
      [
        {
          ...styleA,
          start: 1,
          end: 7,
          visualAnchor: [
            { start: 1, end: 4, offset: 0, rate: 1 },
            { start: 3, end: 6, offset: 3, rate: 1 },
          ],
        },
      ],
      [styleA, { ...validStyle('style-a', 5, 6) }],
      [styleA, validStyle('overlap', 3.5, 6)],
      [freezeSpanA, freezeSpanOverlap],
      [{ ...styleA, background: { enabled: true, type: 'invalid' } }],
      [{ ...styleA, sourceFilters: { version: 2, filters: [] } }],
    ]) {
      const raw = { ...base, sourceStyles: badStyles };
      const before = structuredClone(raw);
      expect(loadQuickEditAdvancedContentState(raw)).toBeNull();
      expect(raw).toEqual(before);
    }
  });

  it('validates dense 512-style imports, enforces the 512 cap, and catches late or epsilon-bridged conflicts', () => {
    const base = createQuickEditAdvancedContent();
    const jitter = 5e-8;
    const dense = Array.from({ length: 512 }, (_, i) => {
      let offset = 0;
      const visualAnchor = Array.from({ length: 8 }, (_, k) => {
        const slot = k * 512 + i;
        const start = slot > 0 && k % 2 === 1 ? slot - jitter : slot;
        const end = slot + 1;
        const span =
          k % 4 === 3
            ? { start, end, offset, rate: 1, freezeId: `f-${k}`, sourceTime: 10 }
            : { start, end, offset, rate: 1 };
        offset += end - start;
        return span;
      });
      return {
        id: `dense-${i}`,
        start: 0,
        end: offset,
        visualAnchor,
        background: { enabled: false as const },
      };
    });

    const parsedDense = loadQuickEditAdvancedContentState({ ...base, sourceStyles: dense });
    expect(parsedDense?.sourceStyles).toHaveLength(512);

    // 513th non-overlapping style exceeds the collection cap.
    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        sourceStyles: [...dense, validStyle('dense-512', 50_000, 50_001)],
      })
    ).toBeNull();

    // Late conflict in the final style's last span against the first style.
    const lateConflict = dense.map((style, index) =>
      index === 511
        ? {
            ...style,
            visualAnchor: [
              ...style.visualAnchor.slice(0, -1),
              {
                start: 0.25,
                end: 0.75,
                offset: style.visualAnchor.at(-1)!.offset,
                rate: 1,
              },
            ],
          }
        : style
    );
    expect(loadQuickEditAdvancedContentState({ ...base, sourceStyles: lateConflict })).toBeNull();

    // Tiny <= eps interval cannot hide a longer overlap across styles or inside one style.
    const tiny = 5e-8;
    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        sourceStyles: [
          {
            id: 'wide',
            start: 0,
            end: 10,
            visualAnchor: [{ start: 0, end: 10, offset: 0, rate: 1 }],
            background: { enabled: false },
          },
          {
            id: 'sliver',
            start: 5,
            end: 5 + tiny,
            visualAnchor: [{ start: 5, end: 5 + tiny, offset: 0, rate: 1 }],
            background: { enabled: false },
          },
          {
            id: 'late',
            start: 5 + tiny,
            end: 8,
            visualAnchor: [{ start: 5 + tiny, end: 8, offset: 0, rate: 1 }],
            background: { enabled: false },
          },
        ],
      })
    ).toBeNull();

    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        sourceStyles: [
          {
            id: 'internal-bridged',
            start: 0,
            end: 13,
            visualAnchor: [
              { start: 0, end: 10, offset: 0, rate: 1 },
              { start: 5, end: 5 + tiny, offset: 10, rate: 1 },
              { start: 5 + tiny, end: 8, offset: 10 + tiny, rate: 1 },
            ],
            background: { enabled: false },
          },
        ],
      })
    ).toBeNull();
  });
});

describe('focus keyframes and cursor-motion per-point easing persistence (v38)', () => {
  it('round-trips focus keys and per-point cursor easing in v38 and rejects them in v37', () => {
    const base = createQuickEditAdvancedContent();
    const zoomWithKeys = {
      ...zoomRegion('zk', 1, 5),
      enter: { type: 'ease-in-out' as const, duration: 0.3 },
      exit: { type: 'ease-in-out' as const, duration: 0.3 },
      keys: [
        {
          id: 'k0',
          at: 0,
          family: 'zoom' as const,
          transition: 'linear' as const,
          transform: { scale: 1.5, centerX: 0.25, centerY: 0.25 },
        },
        {
          id: 'k1',
          at: 1,
          family: 'zoom' as const,
          transform: { scale: 2.5, centerX: 0.75, centerY: 0.75 },
        },
      ],
    };
    const cursorMotionWithPointEasing = {
      id: 'cm-1',
      start: 1,
      end: 5,
      enabled: true,
      shape: 'arrow' as const,
      size: 48,
      color: '#111111',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth' as const,
      points: [
        { id: 'p0', at: 0, x: 0.1, y: 0.2, easing: 'hold' as const },
        { id: 'p1', at: 0.5, x: 0.5, y: 0.5, easing: 'linear' as const },
        { id: 'p2', at: 1, x: 0.9, y: 0.8 },
      ],
    };

    const withKeys = {
      ...base,
      zoom: { enabled: true, regions: [zoomWithKeys] },
      cursorMotions: [cursorMotionWithPointEasing],
    };
    expect(loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(withKeys)))).toEqual(
      withKeys
    );
    expect(
      loadQuickEditAdvancedState(
        JSON.parse(JSON.stringify({ ...withKeys, ui: createQuickEditAdvancedState().ui }))
      )?.zoom.regions[0]?.keys
    ).toEqual(zoomWithKeys.keys);

    // v37 documents without v38 features load cleanly and upgrade to current schemaVersion.
    expect(loadQuickEditAdvancedContentState({ ...base, schemaVersion: 37 })?.schemaVersion).toBe(
      QUICK_EDIT_ADVANCED_SCHEMA_VERSION
    );

    // v37 documents carrying v38 focus keys or per-point cursor easing are refused.
    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        schemaVersion: 37,
        zoom: { enabled: true, regions: [zoomWithKeys] },
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        schemaVersion: 37,
        cursorMotions: [cursorMotionWithPointEasing],
      })
    ).toBeNull();

    // Rejects simultaneous keys and enabled legacy 3D spatialMotion.
    expect(
      loadQuickEditAdvancedContentState({
        ...base,
        zoom: {
          enabled: true,
          regions: [
            {
              ...zoomRegion('d3', 1, 5),
              effect: '3d' as const,
              spatialMotion: {
                enabled: true,
                easing: 'linear' as const,
                end: { enabled: true, rotateX: 10, rotateY: 0, rotateZ: 0, strength: 0.5 },
              },
              keys: [
                {
                  id: 'd0',
                  at: 0,
                  family: '3d' as const,
                  perspective: { enabled: true, rotateX: 5, rotateY: 0, rotateZ: 0, strength: 0.5 },
                },
              ],
            },
          ],
        },
      })
    ).toBeNull();
  });
});

describe('sourceStyles inheritance and Enter/Exit transitions persistence (v39)', () => {
  const glSelection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;
  const legacyStyle = {
    id: 'legacy-style',
    start: 1,
    end: 3,
    visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
    background: { enabled: false as const },
  };

  it('round-trips v39 inherit flags and Enter/Exit transitions while preserving v37/v38 legacy styles', () => {
    const base = createQuickEditAdvancedContent();
    const inheritingWithTransitions = {
      id: 'inherit-all',
      start: 0,
      end: 2,
      visualAnchor: [{ start: 0, end: 2, offset: 0, rate: 1 }],
      inherit: {
        background: true as const,
        windowHeader: true as const,
        sourceFilters: true as const,
      },
      enter: { type: 'dissolve' as const, duration: 0.35 },
      exit: { type: 'fade-black' as const, duration: 0.5, color: '#112233ff' },
    };
    const partialCustomGl = {
      id: 'partial-gl',
      start: 2,
      end: 5,
      visualAnchor: [{ start: 2, end: 5, offset: 0, rate: 1 }],
      inherit: { sourceFilters: true as const },
      background: { enabled: false as const },
      enter: {
        type: 'gl' as const,
        duration: 0.75,
        selection: glSelection,
        easing: 'EASE_IN_OUT' as const,
      },
      exit: {
        type: 'gl' as const,
        duration: 60,
        selection: glSelection,
        easing: 'LINEAR' as const,
      },
    };
    const content = {
      ...base,
      sourceStyles: [inheritingWithTransitions, partialCustomGl],
    };
    const parsed = loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)));
    expect(parsed).toEqual(content);
    expect(
      loadQuickEditAdvancedState(
        JSON.parse(JSON.stringify({ ...content, ui: createQuickEditAdvancedState().ui }))
      )?.sourceStyles
    ).toEqual(content.sourceStyles);

    // v37 and v38 full-override styles continue to load cleanly and upgrade to v39.
    for (const schemaVersion of [37, 38]) {
      const loaded = loadQuickEditAdvancedContentState({
        ...base,
        schemaVersion,
        sourceStyles: [legacyStyle],
      });
      expect(loaded?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
      expect(loaded?.sourceStyles).toEqual([legacyStyle]);
    }
  });

  it('rejects v39 sourceStyle fields under pre-v39 schemas and refuses contradictory or invalid payloads', () => {
    const base = createQuickEditAdvancedContent();
    const withInherit = {
      id: 'inh',
      start: 1,
      end: 3,
      visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
      inherit: { background: true as const },
    };
    const withEnter = {
      ...legacyStyle,
      enter: { type: 'dissolve' as const, duration: 0.4 },
    };
    const withExit = {
      ...legacyStyle,
      exit: { type: 'fade-black' as const, duration: 0.4, color: '#000000' },
    };

    for (const schemaVersion of [37, 38]) {
      for (const style of [withInherit, withEnter, withExit]) {
        expect(
          loadQuickEditAdvancedContentState({ ...base, schemaVersion, sourceStyles: [style] })
        ).toBeNull();
      }
    }

    const header = {
      kind: 'application' as const,
      style: 'macos' as const,
      theme: 'dark' as const,
      title: 'T',
      url: '',
      faviconEnabled: false,
    };
    const filters = { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] };

    for (const badStyle of [
      // Missing custom background when background is not inherited.
      { id: 'no-bg', start: 1, end: 3, visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }] },
      {
        id: 'no-bg-with-other-inherit',
        start: 1,
        end: 3,
        visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
        inherit: { windowHeader: true },
      },
      // Contradictory inherit flag + authored family payload.
      { ...legacyStyle, inherit: { background: true } },
      { ...legacyStyle, inherit: { windowHeader: true }, windowHeader: header },
      { ...legacyStyle, inherit: { sourceFilters: true }, sourceFilters: filters },
      // Invalid inherit shapes / non-true values / empty / unknown keys.
      { ...legacyStyle, inherit: {} },
      { ...legacyStyle, inherit: null },
      { ...legacyStyle, inherit: { background: false } },
      { ...legacyStyle, inherit: { windowHeader: 1 } },
      { ...legacyStyle, inherit: { extra: true } },
      // Invalid Enter/Exit transitions.
      { ...legacyStyle, enter: { type: 'dissolve', duration: 0 } },
      { ...legacyStyle, enter: { type: 'dissolve', duration: -0.5 } },
      { ...legacyStyle, exit: { type: 'dissolve', duration: 60.01 } },
      { ...legacyStyle, exit: { type: 'dissolve', duration: Number.NaN } },
      { ...legacyStyle, enter: { type: 'wipe', duration: 0.5 } },
      { ...legacyStyle, enter: { type: 'fade-black', duration: 0.5, color: 'red' } },
      { ...legacyStyle, enter: { type: 'dissolve', duration: 0.5, before: 0.25 } },
      { ...legacyStyle, enter: { type: 'dissolve', duration: 0.5, extra: true } },
      {
        ...legacyStyle,
        enter: { type: 'gl', duration: 0.5, selection: glSelection, easing: 'EASE_IN' },
      },
      {
        ...legacyStyle,
        exit: {
          type: 'gl',
          duration: 0.5,
          selection: { ...glSelection, name: 'does_not_exist' },
          easing: 'LINEAR',
        },
      },
      {
        ...legacyStyle,
        exit: {
          type: 'gl',
          duration: 0.5,
          selection: glSelection,
          easing: 'LINEAR',
          color: '#000000',
        },
      },
    ]) {
      expect(loadQuickEditAdvancedContentState({ ...base, sourceStyles: [badStyle] })).toBeNull();
    }
  });
});

it('protects authored changes only on the owning lane, including independent sound roles', async () => {
  const { createQuickEditWebcam } = await import('./webcam');
  const { reviewLockableTracks } = await import('./types');
  const state = createQuickEditAdvancedState();
  const size = { width: 160, height: 90 };
  const owners = (patch: Partial<ReturnType<typeof createQuickEditAdvancedContent>>) =>
    reviewLockableTracks.filter((track) =>
      lockedReviewChange({ ...state.ui, lockedTracks: { [track]: true } }, state, {
        ...state,
        ...patch,
      })
    );
  expect(owners({ webcam: createQuickEditWebcam('project-asset:camera', size, size) })).toEqual([
    'webcam',
  ]);
  expect(owners({ text: { version: 1, fragments: [] } })).toEqual(['text']);
  expect(
    owners({
      cursorAppearance: {
        mode: 'fixed',
        set: 'apple',
        shape: 'arrow',
        size: 1,
        color: '#ffffffff',
        outline: '#000000ff',
        shadow: true,
      },
    })
  ).toEqual(['cursorMotion']);
  expect(owners({ audio: { ...state.audio, original: { muted: false, volume: 0.5 } } })).toEqual([
    'originalAudio',
  ]);
  // Lane-level output visibility/mute toggles remain permitted while tracks are locked.
  expect(owners({ zoom: { ...state.zoom, enabled: !state.zoom.enabled } })).toEqual([]);
  expect(owners({ annotationEffects: { enabled: false, instances: [] } })).toEqual([]);
  expect(owners({ cursorMotionEnabled: false })).toEqual([]);
  expect(owners({ audio: { ...state.audio, original: { muted: true, volume: 1 } } })).toEqual([]);
  expect(owners({ actionsEnabled: false })).toEqual([]);
  const withCamera = {
    ...state,
    webcam: createQuickEditWebcam('project-asset:camera', size, size),
  };
  expect(
    lockedReviewChange(
      { ...withCamera.ui, lockedTracks: { webcam: true } },
      withCamera,
      withReviewTrackOutputVisible(withCamera, 'webcam', false)
    )
  ).toBeUndefined();
  expect(
    lockedReviewChange(
      { ...state.ui, lockedTracks: { text: true } },
      state,
      withReviewTrackOutputVisible(state, 'text', true)
    )
  ).toBeUndefined();
  expect(owners({ audio: { ...state.audio, roleModes: { sfx: 'mute' } } })).toEqual(['music']);
  const laneVolumes = { voiceover: 0.4, music: 1 };
  expect(owners({ audio: { ...state.audio, laneVolumes } })).toEqual(['voiceover']);
  const press = {
    id: 'key',
    start: 1,
    end: 2,
    family: 'keyboard' as const,
    label: 'A',
    button: 0,
    x: 0,
    y: 0,
  };
  state.interactionTimeline = { presses: [press], overrides: [] };
  const overrides = [
    { ref: { kind: 'cursor' as const, id: 'path' }, start: 1, end: 2, enabled: false },
  ];
  expect(owners({ interactionTimeline: { presses: [press], overrides } })).toEqual([
    'cursorMotion',
  ]);
  expect(owners({ interactionTimeline: { presses: [], overrides: [] } })).toEqual(['keyboard']);
  const sound = { enabled: true, presetId: null, volume: 1, offset: 0 };
  const id = press.id;
  expect(owners({ actionAudio: [{ ...sound, ref: { kind: 'action', id } }] })).toEqual([
    'keyboard',
  ]);
  expect(owners({ actionAudio: [{ ...sound, ref: { kind: 'signal', id } }] })).toEqual(['mouse']);
  expect(owners({ actionAudio: [{ ...sound, ref: { kind: 'action', id: 'recorded' } }] })).toEqual([
    'mouse',
    'keyboard',
  ]);
});

it('retains the old visibility rule for a lone lifted region until Graphics is switched', async () => {
  const { createReviewRectangle } = await import('../annotation-effects/shape');
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.zoom = true;
  state.zoom.enabled = false;
  delete state.ui.independentGraphics;
  state.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 3, 0, true)],
  };
  expect(usesPreviousGraphicsSwitch(state)).toBe(true);
  expect(usesPreviousGraphicsSwitch(withReviewTrackEnabled(state, 'annotationEffects', true))).toBe(
    false
  );

  // Explicit Graphics output off establishes independentGraphics and stops View fallback.
  const disabled = withReviewTrackOutputVisible(state, 'annotationEffects', false);
  expect(disabled.ui.independentGraphics).toBe(true);
  expect(disabled.annotationEffects?.enabled).toBe(false);
  expect(usesPreviousGraphicsSwitch(disabled)).toBe(false);
  const viewOnAfterDisable = withReviewTrackOutputVisible(disabled, 'zoom', true);
  expect(viewOnAfterDisable.zoom.enabled).toBe(true);
  expect(usesPreviousGraphicsSwitch(viewOnAfterDisable)).toBe(false);
  expect(
    lockedReviewChange({ ...state.ui, lockedTracks: { annotationEffects: true } }, state, disabled)
  ).toBeUndefined();

  // Explicit Graphics output on also establishes independentGraphics even while View is off.
  const enabled = withReviewTrackOutputVisible(state, 'annotationEffects', true);
  expect(enabled.ui.independentGraphics).toBe(true);
  expect(enabled.annotationEffects?.enabled).toBe(true);
  expect(usesPreviousGraphicsSwitch(enabled)).toBe(false);
});

it('preserves existing lane output flags when track inclusion is disabled and re-enabled', async () => {
  const { createQuickEditWebcam } = await import('./webcam');
  const size = { width: 160, height: 90 };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks = {
    ...state.ui.tracks,
    zoom: true,
    annotationEffects: true,
    webcam: true,
  };
  state.zoom.enabled = false;
  state.annotationEffects = { enabled: false, instances: [] };
  state.webcam = { ...createQuickEditWebcam('project-asset:camera', size, size), enabled: false };

  const disabledZoom = withReviewTrackEnabled(state, 'zoom', false);
  expect(disabledZoom.zoom.enabled).toBe(false);
  expect(withReviewTrackEnabled(disabledZoom, 'zoom', true).zoom.enabled).toBe(false);

  const enabledZoom = withReviewTrackOutputVisible(state, 'zoom', true);
  const reenabledZoom = withReviewTrackEnabled(
    withReviewTrackEnabled(enabledZoom, 'zoom', false),
    'zoom',
    true
  );
  expect(reenabledZoom.zoom.enabled).toBe(true);

  const reenabledGraphics = withReviewTrackEnabled(
    withReviewTrackEnabled(state, 'annotationEffects', false),
    'annotationEffects',
    true
  );
  expect(reenabledGraphics.annotationEffects?.enabled).toBe(false);

  const reenabledCamera = withReviewTrackEnabled(
    withReviewTrackEnabled(state, 'webcam', false),
    'webcam',
    true
  );
  expect(reenabledCamera.webcam?.enabled).toBe(false);
});

it(
  'keeps output visibility independent of inclusion, preserves per-clip mute,' +
    ' and restores legacy actionsEnabled',
  () => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks = {
      ...state.ui.tracks,
      mouse: true,
      keyboard: true,
      voiceover: true,
      music: true,
    };
    state.audio.voiceover = [
      { ...audioClip('v1'), muted: true },
      { ...audioClip('v2'), muted: false },
    ];
    state.audio.music = [{ ...audioClip('m1'), muted: false }];

    expect(reviewTrackOutputVisible(state, 'mouse')).toBe(true);
    expect(reviewTrackOutputVisible(state, 'keyboard')).toBe(true);
    expect(reviewTrackOutputVisible(state, 'voiceover')).toBe(true);
    expect(reviewTrackOutputVisible(state, 'music')).toBe(true);

    const hiddenMouse = withReviewTrackOutputVisible(state, 'mouse', false);
    expect(reviewTrackEnabled(hiddenMouse.ui, 'mouse')).toBe(true);
    expect(reviewTrackOutputVisible(hiddenMouse, 'mouse')).toBe(false);
    expect(reviewTrackOutputVisible(hiddenMouse, 'keyboard')).toBe(true);
    expect(hiddenMouse.ui.outputVisibility).toEqual({ mouse: false });

    const restoredMouse = withReviewTrackOutputVisible(hiddenMouse, 'mouse', true);
    expect(reviewTrackOutputVisible(restoredMouse, 'mouse')).toBe(true);
    expect(restoredMouse.ui.outputVisibility).toBeUndefined();

    const mutedVoiceover = withReviewTrackOutputVisible(state, 'voiceover', false);
    expect(reviewTrackEnabled(mutedVoiceover.ui, 'voiceover')).toBe(true);
    expect(reviewTrackOutputVisible(mutedVoiceover, 'voiceover')).toBe(false);
    expect(mutedVoiceover.audio.voiceover.map((clip) => clip.muted)).toEqual([true, false]);

    const legacyDisabled: QuickEditAdvancedState = {
      ...state,
      actionsEnabled: false,
    };
    expect(reviewTrackOutputVisible(legacyDisabled, 'mouse')).toBe(false);
    expect(reviewTrackOutputVisible(legacyDisabled, 'keyboard')).toBe(false);
    const restoredSingle = withReviewTrackOutputVisible(legacyDisabled, 'mouse', true);
    expect(restoredSingle.actionsEnabled).toBe(true);
    expect(reviewTrackEnabled(restoredSingle.ui, 'mouse')).toBe(true);
    expect(reviewTrackEnabled(restoredSingle.ui, 'keyboard')).toBe(true);
    expect(reviewTrackOutputVisible(restoredSingle, 'mouse')).toBe(true);
    expect(reviewTrackOutputVisible(restoredSingle, 'keyboard')).toBe(false);
  }
);
