import { createQuickEditBorder } from '../../project/scene/focus-appearance';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import {
  createReviewPrivacy,
  createReviewRectangle,
  switchReviewShape,
} from '../annotation-effects/shape';

import { reviewSpeechTextSignature } from '../speech-transcript';
import { loadQuickEditAdvancedState, loadQuickEditAdvancedContentState } from './validation';
import { reviewAdvancedContentBaseline } from '../document';
import { createQuickEditWebcam } from './webcam';
import { createQuickEditWatermark } from '../../project/scene/watermark';
import { expect, it } from 'vitest';
import { buildReviewTimeMap } from '../timeline';
import { anchorReviewVisualSource } from '../visual-anchor';
import { migrateQuickEditAdvancedV1 } from './migration';
import { createQuickEditAdvancedState } from './defaults';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  type QuickEditAdvancedState,
  type QuickEditCursorAppearance,
  type QuickEditCursorMotion,
} from './types';

it('opens schema 67 unchanged and requires 68 to store a privacy region', () => {
  const state = createQuickEditAdvancedState();
  const shape = createReviewRectangle(0, 3, 0);
  state.annotationEffects = { enabled: true, instances: [], shapeClips: [shape] };
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 67 })).toEqual(state);
  state.annotationEffects.shapeClips!.push(createReviewPrivacy(0, 3, 1, 'blur'));
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 67 })).toBeNull();
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 68 })).toEqual(state);
  expect(loadQuickEditAdvancedState(state)).toEqual(state);
});

it('opens schema 65 without rewriting audio and requires 66 for groups and retained shape poses', () => {
  const state = createQuickEditAdvancedState();
  state.audio.normalization = 'tutorial-v1';
  const shape = createReviewRectangle(0, 3, 0);
  const arrow = switchReviewShape(createReviewRectangle(1, 2, 1), 'arrow');
  const lane = { enabled: true, instances: [], shapeClips: [shape, arrow] };
  state.annotationEffects = lane;
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 65 })).toEqual(state);
  const group = {
    id: 'pair',
    name: 'Pair',
    members: [shape.id, arrow.id],
    x: 0.5,
    y: 0.5,
    width: 0.5,
    height: 0.25,
    rotation: 0,
    scale: 1,
  };
  const outer = { x: 0.1, y: -0.1, rotation: 20, scale: 1, aspect: 16 / 9 };
  const title = createReviewAnnotationTextClip('title', 'Caption', 1, 2, 2);
  expect(
    loadQuickEditAdvancedState({
      ...state,
      annotationEffects: { ...lane, textClips: [{ ...title, motionRotation: Math.PI * 3 }] },
    })
  ).toBeNull();
  for (const annotationEffects of [
    { ...lane, graphicGroups: [group] },
    { ...lane, textClips: [{ ...title, motionRotation: Math.PI / 2 }] },
    { ...lane, shapeClips: [{ ...shape, outer }, arrow] },
    { ...lane, shapeClips: [shape, { ...arrow, headSize: 6 }] },
  ]) {
    const current = { ...state, annotationEffects };
    const content = reviewAdvancedContentBaseline(current);
    expect(loadQuickEditAdvancedState(current)).toEqual(current);
    expect(loadQuickEditAdvancedContentState(content)).toEqual(content);
    expect(loadQuickEditAdvancedState({ ...current, schemaVersion: 65 })).toBeNull();
    expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 65 })).toBeNull();
  }
});

/** cut [0,2) + speed [2,6)x2 + keep [6,12): source 8 sits at result time 4. */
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

it('opens v13 text, captions and linked mutes without dropping current or historical fields', () => {
  const state = createQuickEditAdvancedState();
  state.text = {
    version: 1,
    fragments: [
      {
        id: 'text',
        text: 'Saved',
        originalText: 'Saved',
        start: 0,
        end: 1,
        timeDomain: 'source',
        revision: 0,
        timingRevision: 0,
        alignment: 'manual',
        showInVideo: true,
        origin: { kind: 'original', start: 0, end: 1 },
      },
    ],
  };
  state.audio.voiceoverSegments = buildReviewTimeMap(12, []);
  state.audio.voiceover = [
    {
      id: 'take',
      assetId: 'project-asset:voice',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  state.audio.original.mutes = [{ id: 'bound', kind: 'take', clipId: 'take' }];
  const current = loadQuickEditAdvancedState({ ...state, schemaVersion: 13 });
  expect(current).toEqual(state);
  const content = reviewAdvancedContentBaseline(state);
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 13 })).toEqual(content);
  expect(
    loadQuickEditAdvancedState({ ...state, schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1 })
  ).toBeNull();
  const invalid = {
    ...state,
    text: {
      ...state.text,
      fragments: [
        {
          ...state.text.fragments[0],
          origins: [{ kind: 'original', start: 0, end: 1 }],
        },
      ],
    },
  };
  expect(loadQuickEditAdvancedState(invalid)).toBeNull();
});

const v1State = (): QuickEditAdvancedState => {
  const state = createQuickEditAdvancedState();
  return {
    ...state,
    schemaVersion: 1 as unknown as QuickEditAdvancedState['schemaVersion'],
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
        {
          id: 'zoom-2',
          start: 0.5,
          end: 1.5,
          transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
          enter: { type: 'none', duration: 0 },
          exit: { type: 'none', duration: 0 },
        },
      ],
    },
    audio: {
      original: state.audio.original,
      voiceover: [
        {
          id: 'voice-1',
          assetId: 'project-asset:1',
          timelineStart: 8,
          sourceOffset: 0,
          duration: 2,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      ],
      music: [],
    },
  };
};

it('converts v1 placements from source time to result time', () => {
  const migrated = migrateQuickEditAdvancedV1(v1State(), segments);
  expect(migrated.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(migrated.zoom.regions[0]).toMatchObject({ start: 4, end: 6, dormant: false });
  expect(migrated.audio.voiceover[0]).toMatchObject({ timelineStart: 4, dormant: false });
});

it('keeps placements whose source points were removed dormant and unapplied', () => {
  const migrated = migrateQuickEditAdvancedV1(v1State(), segments);
  expect(migrated.zoom.regions[1]).toMatchObject({ start: 0.5, end: 1.5, dormant: true });
});

it('retains the pre-conversion v1 payload for recovery', () => {
  const legacy = v1State();
  const migrated = migrateQuickEditAdvancedV1(legacy, segments);
  expect(JSON.parse(migrated.recoveryV1!)).toMatchObject({
    schemaVersion: 1,
    zoom: legacy.zoom,
  });
});

it('admits released v4 without dropping webcam, focus or speech content', () => {
  const state = createQuickEditAdvancedState();
  state.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 640, height: 480 },
    { width: 1920, height: 1080 }
  );
  state.zoom = v1State().zoom;
  state.zoom.regions[0]!.border = createQuickEditBorder();
  const profile = { modelId: 'model', voiceId: 'voice', responseFormat: 'wav' as const };
  state.audio.voiceover = [
    {
      ...v1State().audio.voiceover[0]!,
      transcript: {
        version: 1,
        phrases: [],
        replacements: [
          {
            id: 'replacement',
            start: 0,
            end: 1,
            assetId: 'project-asset:speech',
            duration: 1,
            phraseId: 'phrase',
            revision: 0,
            text: 'Saved',
            profile,
            textSignature: reviewSpeechTextSignature('Saved', profile),
          },
        ],
      },
    },
  ];
  const legacy = { ...state, schemaVersion: 4 };
  const loaded = loadQuickEditAdvancedState(legacy);
  expect(loaded).toEqual(state);
  expect(loaded?.watermark).toBeUndefined();
  const content = reviewAdvancedContentBaseline(state);
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 4 })).toEqual(content);
  expect(loadQuickEditAdvancedState(loaded)).toEqual(loaded);
});

it('does not admit watermark payloads under legacy or future version declarations', () => {
  const state = createQuickEditAdvancedState();
  const watermark = createQuickEditWatermark('Made with Sniptale');
  for (const schemaVersion of [1, 2, 3, 4, QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1]) {
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion, watermark }, segments)).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...reviewAdvancedContentBaseline(state),
        schemaVersion,
        watermark,
      })
    ).toBeNull();
  }
  for (const schemaVersion of [2, 3, 4]) {
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion })?.schemaVersion).toBe(
      QUICK_EDIT_ADVANCED_SCHEMA_VERSION
    );
  }
});

it.each([6, 7])(
  'admits released v%i presentation without injecting joins into current or history content',
  (version) => {
    const presentation = {
      fadeIn: { enabled: true, duration: 0.4 },
      fadeOut: { enabled: true, duration: 0.4 },
      color: '#000000ff',
      audioFade: false,
      intro: { mode: 'none' },
      outro: { mode: 'none' },
    };
    const state = { ...createQuickEditAdvancedState(), schemaVersion: version, presentation };
    expect(loadQuickEditAdvancedState(state)).toMatchObject({ presentation });
    const { ui: _ui, ...content } = state;
    expect(loadQuickEditAdvancedContentState(content)).toMatchObject({ presentation });
    expect(loadQuickEditAdvancedContentState(content)?.presentation).toEqual(presentation);
    expect(loadQuickEditAdvancedState(state)?.presentation).toEqual(presentation);
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 5 })).toBeNull();
    const legacy = {
      ...createQuickEditAdvancedState(),
      schemaVersion: 5,
      watermark: createQuickEditWatermark('Saved'),
    };
    expect(loadQuickEditAdvancedState(legacy)).toMatchObject({
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
      watermark: legacy.watermark,
    });
    const { ui: _legacyUi, ...legacyContent } = legacy;
    expect(loadQuickEditAdvancedContentState(legacyContent)).toMatchObject({
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
      watermark: legacy.watermark,
    });
    expect(loadQuickEditAdvancedState(undefined)).not.toHaveProperty('presentation');
  }
);

it('admits v41 without injecting cursorAppearance and gates v42 appearance and motion inherit', () => {
  const baseMotion: QuickEditCursorMotion = {
    id: 'cursor-1',
    start: 1,
    end: 4,
    timeDomain: 'result',
    enabled: true,
    shape: 'pointer',
    size: 56,
    color: '#102030',
    outline: '#f0f0f0',
    shadow: true,
    easing: 'smooth',
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.3, easing: 'linear' },
      { id: 'p1', at: 1, x: 0.8, y: 0.7 },
    ],
    visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }),
  };
  const legacyV41 = {
    ...createQuickEditAdvancedState(),
    schemaVersion: 41,
    cursorMotionEnabled: true,
    cursorMotions: [baseMotion],
  };
  const loadedLegacy = loadQuickEditAdvancedState(legacyV41);
  expect(loadedLegacy).not.toBeNull();
  expect(loadedLegacy?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(loadedLegacy).not.toHaveProperty('cursorAppearance');
  expect(loadedLegacy?.cursorMotions).toEqual([baseMotion]);
  expect(loadedLegacy?.cursorMotions?.[0]).not.toHaveProperty('inherit');

  const { ui: _legacyUi, ...legacyV41Content } = legacyV41;
  const loadedLegacyContent = loadQuickEditAdvancedContentState(legacyV41Content);
  expect(loadedLegacyContent).not.toBeNull();
  expect(loadedLegacyContent).not.toHaveProperty('cursorAppearance');
  expect(loadedLegacyContent?.cursorMotions).toEqual([baseMotion]);

  const appearance: QuickEditCursorAppearance = {
    mode: 'dynamic',
    set: 'apple',
    shape: 'grab',
    size: 64,
    color: '#112233',
    outline: '#ffffff',
    shadow: false,
  };
  const inheritedMotion: QuickEditCursorMotion = {
    ...baseMotion,
    inherit: { appearance: true, path: true },
  };
  const rawV42 = {
    ...createQuickEditAdvancedState(),
    schemaVersion: 42,
    cursorAppearance: appearance,
    cursorMotionEnabled: true,
    cursorMotions: [inheritedMotion],
  };
  const currentV42: QuickEditAdvancedState = {
    ...rawV42,
    schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  };
  const loadedV42 = loadQuickEditAdvancedState(rawV42);
  expect(loadedV42).toEqual(currentV42);
  const contentV42 = reviewAdvancedContentBaseline(currentV42);
  expect(loadQuickEditAdvancedContentState({ ...contentV42, schemaVersion: 42 })).toEqual(
    contentV42
  );

  // Reject v42-only fields under v41 or future schema versions.
  for (const schemaVersion of [41, QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1]) {
    expect(
      loadQuickEditAdvancedState({
        ...createQuickEditAdvancedState(),
        schemaVersion,
        cursorAppearance: appearance,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
        schemaVersion,
        cursorAppearance: appearance,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedState({
        ...createQuickEditAdvancedState(),
        schemaVersion,
        cursorMotions: [inheritedMotion],
      })
    ).toBeNull();
  }

  // Dormant local points and style remain required even when inheriting both appearance and path.
  const { points: _droppedPoints, ...missingPointsMotion } = inheritedMotion;
  expect(
    loadQuickEditAdvancedState({
      ...currentV42,
      cursorMotions: [missingPointsMotion],
    })
  ).toBeNull();

  // Unknown fields on cursorAppearance or inherit are rejected.
  expect(
    loadQuickEditAdvancedState({
      ...currentV42,
      cursorAppearance: { ...appearance, unknown: 1 },
    })
  ).toBeNull();
  expect(
    loadQuickEditAdvancedState({
      ...currentV42,
      cursorMotions: [{ ...baseMotion, inherit: { appearance: true, unknown: true } }],
    })
  ).toBeNull();
});

it('admits v41 mixed anchored and overlapping unanchored motions while rejecting unanchored overlaps', () => {
  const mkMotion = (id: string, start: number, end: number): QuickEditCursorMotion => ({
    id,
    start,
    end,
    timeDomain: 'result',
    enabled: true,
    shape: 'arrow',
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth',
    points: [
      { id: `${id}-p0`, at: 0, x: 0.2, y: 0.3 },
      { id: `${id}-p1`, at: 1, x: 0.8, y: 0.7 },
    ],
  });
  const a = mkMotion('cursor-a', 1, 3);
  const b = mkMotion('cursor-b', 2, 4);
  const c: QuickEditCursorMotion = {
    ...mkMotion('cursor-c', 5, 6),
    visualAnchor: [{ start: 5, end: 6, offset: 0, rate: 1 }],
  };

  const legacyMixed = {
    ...createQuickEditAdvancedState(),
    schemaVersion: 41,
    cursorMotionEnabled: true,
    cursorMotions: [a, b, c],
  };
  const loaded = loadQuickEditAdvancedState(legacyMixed);
  expect(loaded?.cursorMotions).toEqual([a, b, c]);
  const { ui: _ui, ...legacyMixedContent } = legacyMixed;
  expect(loadQuickEditAdvancedContentState(legacyMixedContent)?.cursorMotions).toEqual([a, b, c]);

  // Without any visualAnchor, overlapping enabled motions remain rejected, including inherit-only arrays.
  expect(
    loadQuickEditAdvancedState({ ...createQuickEditAdvancedState(), cursorMotions: [a, b] })
  ).toBeNull();
  expect(
    loadQuickEditAdvancedState({
      ...createQuickEditAdvancedState(),
      cursorMotions: [{ ...a, inherit: { appearance: true } }, b],
    })
  ).toBeNull();

  // Strict v41 gating of inherit still applies to mixed anchored arrays.
  expect(
    loadQuickEditAdvancedState({
      ...legacyMixed,
      cursorMotions: [a, b, { ...c, inherit: { appearance: true } }],
    })
  ).toBeNull();
  expect(
    loadQuickEditAdvancedState({
      ...createQuickEditAdvancedState(),
      cursorMotions: [a, b, { ...c, inherit: { appearance: true } }],
    })?.cursorMotions
  ).toEqual([a, b, { ...c, inherit: { appearance: true } }]);
});

it('admits v42 unanchored annotation textClips and gates visualAnchor on schema v43', () => {
  const unanchored = createReviewAnnotationTextClip('t1', 'Title', 4, 7, 0);
  const anchored = {
    ...unanchored,
    visualAnchor: anchorReviewVisualSource({ start: 4, end: 7 }),
  };
  const legacyV42 = {
    ...createQuickEditAdvancedState(),
    schemaVersion: 42,
    annotationEffects: { enabled: true, instances: [], textClips: [unanchored] },
  };
  const loadedLegacy = loadQuickEditAdvancedState(legacyV42);
  expect(loadedLegacy).not.toBeNull();
  expect(loadedLegacy?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(loadedLegacy?.annotationEffects?.textClips).toEqual([unanchored]);
  expect(loadedLegacy?.annotationEffects?.textClips?.[0]).not.toHaveProperty('visualAnchor');

  const { ui: _legacyUi, ...legacyV42Content } = legacyV42;
  const loadedLegacyContent = loadQuickEditAdvancedContentState(legacyV42Content);
  expect(loadedLegacyContent).not.toBeNull();
  expect(loadedLegacyContent?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(loadedLegacyContent?.annotationEffects?.textClips).toEqual([unanchored]);

  const currentV43: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
    annotationEffects: { enabled: true, instances: [], textClips: [anchored] },
  };
  expect(loadQuickEditAdvancedState(currentV43)).toEqual(currentV43);
  const contentV43 = reviewAdvancedContentBaseline(currentV43);
  expect(loadQuickEditAdvancedContentState(contentV43)).toEqual(contentV43);

  for (const schemaVersion of [42, QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1]) {
    expect(
      loadQuickEditAdvancedState({
        ...currentV43,
        schemaVersion,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...contentV43,
        schemaVersion,
      })
    ).toBeNull();
  }
});

it('admits released v43 without injecting anchors and rejects future v45 schema versions', () => {
  const legacyV43 = {
    ...createQuickEditAdvancedState(),
    schemaVersion: 43,
    audio: {
      original: { muted: false, volume: 1 },
      voiceover: [
        {
          id: 'vo-legacy',
          assetId: 'project-asset:vo',
          timelineStart: 2.5,
          sourceOffset: 0,
          duration: 1.2,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          timeDomain: 'result' as const,
        },
      ],
      music: [
        {
          id: 'music-legacy',
          assetId: 'project-asset:music',
          timelineStart: 4.2,
          sourceOffset: 0,
          duration: 2,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          timeDomain: 'result' as const,
        },
      ],
    },
  };
  const loaded = loadQuickEditAdvancedState(legacyV43);
  expect(loaded).not.toBeNull();
  expect(loaded?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(loaded?.audio.music[0]).not.toHaveProperty('sourceAnchor');
  expect(loaded?.audio.voiceover[0]).not.toHaveProperty('sourceAnchor');
  const { ui: _ui, ...legacyContent } = legacyV43;
  expect(loadQuickEditAdvancedContentState(legacyContent)?.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(
    loadQuickEditAdvancedState({
      ...legacyV43,
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1,
    })
  ).toBeNull();
});

it('gates sourceAnchor rate on raw schema v44 across advanced state and advanced content', () => {
  const segments = buildReviewTimeMap(10, [
    {
      id: 'spd-2x',
      kind: 'speed',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut-1', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ]);
  const anchoredWithRate = (id: string) => ({
    id,
    assetId: `project-asset:${id}`,
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [
      { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
      { start: 3, end: 6, offset: 0.5, duration: 1.5 },
    ],
  });
  for (const lane of ['music', 'voiceover'] as const) {
    const v44State = {
      ...createQuickEditAdvancedState(),
      schemaVersion: 44 as const,
      audio: {
        original: { muted: false, volume: 1 },
        voiceover: lane === 'voiceover' ? [anchoredWithRate('v1')] : [],
        music: lane === 'music' ? [anchoredWithRate('m1')] : [],
        voiceoverSegments: segments,
      },
    };
    const loadedState = loadQuickEditAdvancedState(v44State);
    expect(loadedState?.audio[lane][0]?.sourceAnchor?.[0]?.rate).toBe(2);
    const v44Content = {
      ...reviewAdvancedContentBaseline(loadedState!),
      schemaVersion: 44 as const,
    };
    expect(
      loadQuickEditAdvancedContentState(v44Content)?.audio[lane][0]?.sourceAnchor?.[0]?.rate
    ).toBe(2);

    // Raw v43 envelope carrying sourceAnchor[].rate is rejected before canonical normalization.
    expect(loadQuickEditAdvancedState({ ...v44State, schemaVersion: 43 })).toBeNull();
    expect(loadQuickEditAdvancedContentState({ ...v44Content, schemaVersion: 43 })).toBeNull();
  }
});

it('admits v45 interactionTimeline visualAnchor and rejects it on raw v44 payloads', () => {
  const pressWithAnchor = {
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 4, end: 5, offset: 0, rate: 1 }],
    id: 'k1',
    family: 'keyboard' as const,
    start: 4,
    end: 5,
    label: 'Cmd+K',
    keys: ['Meta', 'K'],
    button: 0,
    x: 0.5,
    y: 0.5,
  };
  const overrideWithAnchor = {
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 3, end: 3.5, offset: 0, rate: 1 }],
    ref: { kind: 'action' as const, id: 'click-1' },
    start: 3,
    end: 3.5,
    enabled: true,
    sourceRange: { start: 1, end: 1.5 },
  };
  for (const interactionTimeline of [
    { presses: [pressWithAnchor], overrides: [] },
    { presses: [], overrides: [overrideWithAnchor] },
  ]) {
    const v45State = {
      ...createQuickEditAdvancedState(),
      schemaVersion: 45 as const,
      interactionTimeline,
    };
    const loadedState = loadQuickEditAdvancedState(v45State);
    expect(loadedState?.interactionTimeline).toEqual(interactionTimeline);
    const v45Content = {
      ...reviewAdvancedContentBaseline({ ...createQuickEditAdvancedState(), interactionTimeline }),
      schemaVersion: 45 as const,
    };
    expect(loadQuickEditAdvancedContentState(v45Content)?.interactionTimeline).toEqual(
      interactionTimeline
    );
    expect(loadQuickEditAdvancedState({ ...v45State, schemaVersion: 44 })).toBeNull();
    expect(loadQuickEditAdvancedContentState({ ...v45Content, schemaVersion: 44 })).toBeNull();
  }
});
