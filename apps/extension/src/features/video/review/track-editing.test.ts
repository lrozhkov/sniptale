import { createQuickEditWebcam } from './advanced/webcam';
import { SpeedRamp } from './speed-ramp';
import { buildReviewTimeMap } from './timeline';
import { createGradientPaint } from '@sniptale/foundation/paint';
import { REVIEW_CLICK_DEFAULT } from '../project/action-feedback/validation';
import { REVIEW_KEY_DEFAULT } from '../project/action-feedback/key-animation';
import { it, expect } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { createReviewRectangle } from './annotation-effects/shape';
import { planReviewBatch } from './editing-commands';
import { patchTrackContent, readTrackValue, planExistingEdit } from './track-editing';
import type { ReviewDocument } from './types';

const doc: ReviewDocument = {
  annotations: [],
  canvasComments: [],
  advancedContent: createQuickEditAdvancedContent(),
  edits: [{ kind: 'cut', id: 'cut', start: 4, end: 5, requestedStart: 4, requestedEnd: 5 }],
};
const range = { timeDomain: 'result' as const, start: 1, end: 3 };
const area = { x: 0.1, y: 0.2, width: 0.35, height: 0.4 };

function graphicGroup(members: string[]) {
  return {
    id: 'group',
    name: 'Group',
    members,
    x: 0.3,
    y: 0.6,
    width: 0.3,
    height: 0.5,
    rotation: 30,
    scale: 1.5,
  };
}

it('removes membership only for deleted rows and rejects an invalid group patch atomically', () => {
  const content = createQuickEditAdvancedContent();
  const shapeClips = [0, 1, 2].map((order) => createReviewRectangle(0, 4, order));
  const members = shapeClips.map((item) => item.id);
  const group = graphicGroup(members);
  content.annotationEffects = { enabled: true, instances: [], shapeClips, graphicGroups: [group] };
  const remove = (id: string) => ({
    action: 'remove' as const,
    path: ['annotationEffects', 'shapeClips', '@' + id],
  });
  const reduced = patchTrackContent(content, [remove(members[0]!)]);
  expect(reduced.annotationEffects?.graphicGroups).toEqual([
    { ...group, members: members.slice(1) },
  ]);
  const last = patchTrackContent(reduced, [remove(members[1]!)]);
  expect(last.annotationEffects).not.toHaveProperty('graphicGroups');
  expect(last.annotationEffects?.shapeClips).toEqual([shapeClips[2]]);
  expect(() =>
    patchTrackContent(content, [
      remove(members[1]!),
      {
        action: 'set',
        path: ['annotationEffects', 'graphicGroups', 0, 'members'],
        value: ['x', 'y'],
      },
    ])
  ).toThrow('invalid-track');
  expect(content.annotationEffects.graphicGroups).toEqual([group]);
  expect(content.annotationEffects.shapeClips).toHaveLength(3);
});

it('rejects a lane replacement that drops privacy but allows explicit shape deletion', () => {
  const { after } = planReviewBatch(doc, 10, [
    { type: 'shape.create', ...range, privacy: { mode: 'cover' } },
  ]);
  const original = structuredClone(after);
  const target = after.annotationEffects!.shapeClips![0]!;
  const { privacy: _privacy, ...ordinary } = target;
  const path = ['annotationEffects', 'shapeClips'];
  expect(() => patchTrackContent(after, [{ action: 'set', path, value: [ordinary] }])).toThrow(
    'protected-field'
  );
  for (const value of [
    { privacy: { mode: 'blur', blurRadius: 41 } },
    { layerStyle: { blend: 'overlay' } },
    { graphicTrack: null },
  ]) {
    expect(() =>
      patchTrackContent(after, [{ action: 'merge', path: [...path, '@' + target.id], value }])
    ).toThrow('invalid-track');
  }
  expect(after).toEqual(original);
  const removed = patchTrackContent(after, [
    { action: 'remove', path: [...path, '@' + target.id] },
  ]);
  expect(removed.annotationEffects?.shapeClips).toBeUndefined();
});

it('retimes a grouped shape without moving its pivot and requires unlink before deleting it', () => {
  const { after } = planReviewBatch(doc, 10, [
    {
      type: 'shape.create',
      ref: 'body',
      ...range,
      keys: [
        { property: 'x', at: 0, value: 0.1 },
        { property: 'x', at: 2, value: 0.6 },
      ],
    },
    { type: 'title.create', ...range, text: 'Title', parent: { id: '$body', at: 1 } },
  ]);
  const lane = after.annotationEffects!;
  const shape = lane.shapeClips![0]!;
  const title = lane.textClips![0]!;
  shape.layerStyle = { blend: 'screen' };
  title.motionRotation = Math.PI / 6;
  const group = graphicGroup([shape.id, title.id]);
  lane.graphicGroups = [group];
  const original = structuredClone(after);
  const path = ['annotationEffects', 'shapeClips', '@' + shape.id];
  const retime = (end: number) =>
    planReviewBatch({ ...doc, advancedContent: after }, 10, [
      {
        type: 'track.patch',
        changes: [
          { action: 'remove', path: [...path, 'layerStyle'] },
          { action: 'merge', path, value: { start: 2, end } },
        ],
      },
    ]).after;
  expect(() => retime(11)).toThrow('invalid-range');
  const moved = retime(4);
  const body = moved.annotationEffects!.shapeClips![0]!;
  expect(body).toMatchObject({ start: 2, end: 4, keys: shape.keys });
  expect(body).not.toHaveProperty('layerStyle');
  expect(moved.annotationEffects?.graphicGroups).toEqual([group]);
  expect(moved.annotationEffects?.textClips).toEqual([title]);

  const deletion = { type: 'object.edit' as const, action: 'delete' as const, id: path.join('/') };
  const source = { ...doc, advancedContent: moved };
  expect(() => planReviewBatch(source, 10, [deletion])).toThrow('shape-has-titles');
  const result = planReviewBatch(source, 10, [{ ...deletion, onDependents: 'unlink' }]);
  const { parent: _parent, ...detached } = title;
  expect(result.after.annotationEffects).toEqual({
    enabled: true,
    instances: [],
    textClips: [{ ...detached, clipToBox: true }],
  });
  expect(moved.annotationEffects?.graphicGroups).toEqual([group]);
  expect(after).toEqual(original);
});

it('keeps a replaced effect in its group by identity and rejects an unowned snapshot', () => {
  const content = createQuickEditAdvancedContent();
  const shape = createReviewRectangle(0, 4, 0);
  const effect = {
    id: 'callout',
    snapshotId: 'original',
    enabled: true,
    start: 1,
    end: 3,
    attachment: 'viewport' as const,
    transform: { ...area, rotation: 0 },
    controls: {},
    order: 1,
  };
  const group = graphicGroup([shape.id, effect.id]);
  content.annotationEffects = {
    enabled: true,
    instances: [effect],
    shapeClips: [shape],
    graphicGroups: [group],
  };
  const path = ['annotationEffects', 'instances'];
  const replace = (snapshotId: string) =>
    patchTrackContent(content, [
      { action: 'remove', path: [...path, '@callout'] },
      { action: 'insert', path: [...path, 0], value: { ...effect, snapshotId, enabled: false } },
    ]);
  expect(() => replace('foreign')).toThrow('asset-required');
  const updated = replace(effect.snapshotId);
  expect(updated.annotationEffects?.graphicGroups).toEqual([group]);
  expect(updated.annotationEffects?.instances).toEqual([{ ...effect, enabled: false }]);
  expect(content.annotationEffects.instances[0]?.enabled).toBe(true);
});

it('combines a permanent crop, two highlights, animation and master gain without a zoom', () => {
  const { after } = planReviewBatch(doc, 10, [
    { type: 'highlight.create', kind: 'border', area, ...range },
    { type: 'highlight.create', kind: 'dim', area, ...range },
    { type: 'title.create', text: 'Title', ...range },
    {
      type: 'track.patch',
      changes: [
        { path: ['canvas'], action: 'set', value: { width: 1280, height: 720, crop: area } },
        {
          path: ['annotationEffects', 'textClips', 0, 'entrance'],
          action: 'merge',
          value: { preset: 'slide', duration: 0.3 },
        },
        {
          path: ['annotationEffects', 'textClips', 0, 'loop', 'preset'],
          action: 'set',
          value: 'shine',
        },
        { path: ['audio', 'original'], action: 'merge', value: { volume: 0.4 } },
      ],
    },
  ]);
  expect(after.canvas?.crop).toEqual(area);
  expect(after.audio.original.volume).toBe(0.4);
  expect(after.zoom.regions[0]?.border?.area).toEqual(area);
  expect(after.zoom.regions[1]?.spotlight?.effect).toBe('dim');
  const title = after.annotationEffects!.textClips![0]!;
  expect(title.entrance.preset).toBe('slide');
  expect(title.loop.preset).toBe('shine');
  const path = ['annotationEffects', 'textClips', '@' + title.id];
  expect(readTrackValue(after, path)).toEqual(title);
  const next = patchTrackContent(after, [{ action: 'remove', path }]);
  expect(next.annotationEffects?.textClips?.length ?? 0).toBe(0);
  expect(after.annotationEffects?.textClips).toHaveLength(1);
});

it('rejects invalid properties, foreign assets and inherited paths without partial updates', () => {
  for (const path of [
    ['__proto__', 'bad'],
    ['audio', 'constructor'],
    ['audio', 'bogus'],
    ['audio', 'music', 0],
  ]) {
    expect(() =>
      patchTrackContent(doc.advancedContent, [
        { path: ['audio', 'original', 'muted'], action: 'set', value: true },
        { path, action: 'set', value: true },
      ])
    ).toThrow();
  }
  expect(doc.advancedContent.audio.original.muted).toBe(false);
  expect(() =>
    patchTrackContent(doc.advancedContent, [
      {
        path: ['audio', 'music'],
        action: 'insert',
        value: {
          id: 'new',
          assetId: 'project-asset:other',
          timelineStart: 0,
          sourceOffset: 0,
          duration: 1,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      },
    ])
  ).toThrow('asset-required');
});

it('updates and removes a cut transition by identity', () => {
  const transition = { type: 'dissolve', before: 0.25, after: 0.25 };
  const { operation } = planExistingEdit(doc, 10, {
    kind: 'update',
    id: 'cut',
    changes: [{ action: 'set', path: ['transition'], value: transition }],
  });
  expect(operation).toMatchObject({ target: 'edit', after: { id: 'cut', transition } });
  expect(planExistingEdit(doc, 10, { kind: 'delete', id: 'cut' }).operation).toMatchObject({
    after: null,
  });
  expect(() => planExistingEdit(doc, 10, { kind: 'delete', id: 'unknown' })).toThrow(
    'missing-item'
  );
});

it('assigns a role chain from compact catalog settings and rejects malformed stages', () => {
  const path = ['audio', 'roleProcessing', 'music'];
  const set = (value: unknown) =>
    patchTrackContent(doc.advancedContent, [{ action: 'set', path, value }]);
  const after = set({
    denoise: true,
    pitch: -2,
    effects: [{ kind: 'highpass', parameters: { frequency: 80 } }, { kind: 'limiter' }],
  });
  expect(after.audio.roleProcessing?.music).toMatchObject({
    pitch: { semitones: -2 },
    denoise: { enabled: true },
    effects: [{ kind: 'highpass', parameters: { frequency: 80 } }, { kind: 'limiter' }],
  });
  expect(doc.advancedContent.audio.roleProcessing).toBeUndefined();
  for (const bad of [
    { kind: 'script' },
    { kind: 'eq', processor: {} },
    { kind: 'eq', parameters: { gain: 88 } },
    { kind: 'eq', parameters: { unknown: 4 } },
  ])
    expect(() => set({ effects: [bad] })).toThrow();
  expect(() => set({ effects: Array(9).fill({ kind: 'eq' }) })).toThrow();
  expect(() => set({ afterClip: {} })).toThrow();
});

it('creates optional role gains from a single field without resetting other channels', () => {
  const { after } = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      action: 'update',
      id: 'audio',
      changes: [{ action: 'set', path: ['laneVolumes', 'sfx'], value: 0.5 }],
    },
    {
      type: 'track.patch',
      changes: [{ action: 'set', path: ['audio', 'laneVolumes', 'ambience'], value: 0.3 }],
    },
  ]);
  expect(after.audio.laneVolumes).toEqual({ music: 1, voiceover: 1, sfx: 0.5, ambience: 0.3 });
  const modes = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      action: 'update',
      id: 'audio',
      changes: [{ action: 'set', path: ['roleModes', 'music'], value: 'solo' }],
    },
    {
      type: 'track.patch',
      changes: [{ action: 'set', path: ['audio', 'roleModes', 'sfx'], value: 'mute' }],
    },
  ]);
  expect(modes.after.audio.roleModes).toEqual({ music: 'solo', sfx: 'mute' });
  const first = patchTrackContent(doc.advancedContent, [
    { action: 'set', path: ['audio', 'laneVolumes', 'sfx'], value: 0.7 },
  ]);
  expect(first.audio.laneVolumes).toEqual({ music: 1, voiceover: 1, sfx: 0.7 });
  expect(doc.advancedContent.audio.laneVolumes).toBeUndefined();
  expect(() =>
    patchTrackContent(doc.advancedContent, [
      { action: 'set', path: ['audio', 'laneVolumes', 'other'], value: 0.7 },
    ])
  ).toThrow('invalid-track');
});

it('keeps escaped edit identities and decoded frame facts immutable', () => {
  const freeze = {
    kind: 'freeze' as const,
    id: 'a/b~c',
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 1,
    frameTime: 1,
    frameDuration: 0.04,
  };
  const source = { ...doc, edits: [freeze] };
  const patch = (key: string, value: string | number) =>
    planExistingEdit(source, 10, {
      kind: 'update',
      id: 'edits/@a~1b~0c',
      changes: [{ action: 'set', path: [key], value }],
    });
  expect(patch('duration', 2).operation).toMatchObject({ after: { ...freeze, duration: 2 } });
  expect(() => patch('frameTime', 2)).toThrow('invalid-frame');
  expect(() => patch('frameDuration', 0.05)).toThrow('invalid-frame');
  expect(() => patch('duration', 0)).toThrow('invalid-item');
  expect(() => patch('id', 'forged')).toThrow();
  expect(freeze.id).toBe('a/b~c');
});

it.each([
  ['clickAnimations', (id: string) => ({ ...REVIEW_CLICK_DEFAULT, id, effect: 'ripple' })],
  ['keyAnimations', (id: string) => ({ ...REVIEW_KEY_DEFAULT, id, enabled: true })],
  [
    'actionAudio',
    (id: string) => ({
      ref: { kind: 'action', id },
      enabled: true,
      presetId: 'mouse-soft-v1',
      volume: 0.5,
      offset: 0,
    }),
  ],
] as const)(
  'inserts %s before an existing ID without weakening field validation',
  (field, setting) => {
    const path = [field];
    const first = setting('a'),
      last = setting('z');
    const before = patchTrackContent(doc.advancedContent, [{ path, action: 'set', value: [last] }]);
    const insert = (value: unknown) =>
      patchTrackContent(before, [{ path, action: 'insert', value }]);
    expect(insert(first)[field]).toEqual([first, last]);
    expect(insert(first)[field]).toEqual(
      patchTrackContent(doc.advancedContent, [{ path, action: 'set', value: [last, first] }])[field]
    );
    expect(() => insert(last)).toThrow('invalid-track');
    expect(() => insert({ ...first, unexpected: true })).toThrow('invalid-track');
    expect(before[field]).toEqual([last]);
  }
);

it('keeps stop order by position when the same patch sorts mouse styles by ID', () => {
  let index = 0;
  const paint = createGradientPaint('#123456ff', () => 'stop-' + index++, 'linear');
  if (paint.kind !== 'gradient') throw new Error('Expected gradient');
  const stops = paint.gradient.stops;
  const result = patchTrackContent(doc.advancedContent, [
    {
      action: 'set',
      path: ['background'],
      value: {
        enabled: true,
        type: 'gradient',
        gradient: { ...paint.gradient, stops: [...stops].reverse() },
        layout: { padding: 20, cornerRadius: 15 },
      },
    },
    {
      action: 'set',
      path: ['clickAnimations'],
      value: ['z', 'a'].map((id) => ({ ...REVIEW_CLICK_DEFAULT, id, effect: 'ripple' })),
    },
  ]);
  expect(readTrackValue(result, ['background', 'gradient', 'stops'])).toEqual(stops);
  expect(result.clickAnimations?.map((row) => row.id)).toEqual(['a', 'z']);
});

it('refuses a speed clock in a caller-supplied parent patch', () => {
  expect(() =>
    patchTrackContent(
      doc.advancedContent,
      [
        {
          action: 'set',
          path: ['audio'],
          value: {
            ...doc.advancedContent.audio,
            voiceoverSegments: [
              {
                resultStart: 0,
                resultEnd: 1,
                sourceStart: 0,
                sourceEnd: 2,
                kind: 'speed',
                rate: 2,
                ramp: {},
              },
            ],
          },
        },
      ],
      undefined,
      { duration: 4, edits: [] }
    )
  ).toThrow('protected-field');
  expect(doc.advancedContent.audio.voiceoverSegments).toBeUndefined();
});

function capturedWindow() {
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
  return { start: 2, end: 3, offset: 0, rate: 4, ramp: motion.store(2, 3) };
}

it('protects the retained camera transition ramp through direct and parent track patches', () => {
  const size = { width: 160, height: 90 };
  const camera = createQuickEditWebcam('project-asset:camera', size, size);
  camera.timeDomain = 'result';
  const position = {
    id: 'key',
    time: 2,
    pointAnchor: { sourceTime: 2 },
    placement: camera.placement,
    transition: { type: 'ease-in-out' as const, duration: 0.4 },
    transitionAnchor: [{ start: 2, end: 2.4, offset: 0, rate: 1 }],
  };
  camera.positions = [position];
  const content = { ...createQuickEditAdvancedContent(), webcam: camera };
  const original = structuredClone(content);
  const transitionAnchor = [capturedWindow()];
  const withMotion = { ...camera, positions: [{ ...position, transitionAnchor }] };
  const clock = { duration: 12, edits: [] };
  const retained = { ...content, webcam: withMotion };
  expect(
    patchTrackContent(
      retained,
      [{ action: 'set', path: ['webcam', 'mirrored'], value: !camera.mirrored }],
      undefined,
      clock
    ).webcam?.positions
  ).toEqual(withMotion.positions);
  expect(() =>
    patchTrackContent(
      content,
      [
        {
          action: 'set',
          path: ['webcam', 'positions', '@key', 'transitionAnchor'],
          value: transitionAnchor,
        },
      ],
      undefined,
      clock
    )
  ).toThrow('protected-field');
  expect(() =>
    patchTrackContent(
      content,
      [{ action: 'set', path: ['webcam'], value: withMotion }],
      undefined,
      clock
    )
  ).toThrow('protected-field');
  expect(() =>
    patchTrackContent(
      retained,
      [{ action: 'set', path: ['webcam', 'positions'], value: [position] }],
      undefined,
      clock
    )
  ).toThrow('protected-field');
  expect(content).toEqual(original);
});

it('protects the retained voiceover ramp while allowing an authored move', () => {
  const content = createQuickEditAdvancedContent();
  const voice = {
    id: 'voice',
    assetId: 'asset',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 0.4,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [{ start: 2, end: 2.4, offset: 0, duration: 0.4 }],
  };
  content.audio.voiceover = [voice];
  content.audio.voiceoverSegments = buildReviewTimeMap(12, []);
  const withMotion = { ...voice, sourceAnchor: [{ ...capturedWindow(), duration: 0.4 }] };
  const retained = { ...content, audio: { ...content.audio, voiceover: [withMotion] } };
  const moved = planReviewBatch({ ...doc, edits: [], advancedContent: retained }, 12, [
    {
      type: 'object.edit',
      action: 'update',
      id: 'audio/voiceover/@voice',
      changes: [{ action: 'set', path: ['timelineStart'], value: 5 }],
    },
  ]).after.audio.voiceover[0]!;
  expect(moved.timelineStart).toBe(5);
  expect(moved.sourceAnchor?.[0]?.start).toBe(5);
  const clock = { duration: 12, edits: [] };
  expect(() =>
    patchTrackContent(
      content,
      [{ action: 'set', path: ['audio'], value: retained.audio }],
      undefined,
      clock
    )
  ).toThrow('protected-field');
  expect(() =>
    patchTrackContent(
      retained,
      [
        {
          action: 'set',
          path: ['audio', 'voiceover', '@voice', 'sourceAnchor'],
          value: voice.sourceAnchor,
        },
      ],
      undefined,
      clock
    )
  ).toThrow('protected-field');
  expect(retained.audio.voiceover[0]?.sourceAnchor[0]?.ramp).toEqual(capturedWindow().ramp);
});
