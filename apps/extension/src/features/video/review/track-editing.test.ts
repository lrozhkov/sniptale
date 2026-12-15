import { createGradientPaint } from '@sniptale/foundation/paint';
import { REVIEW_CLICK_DEFAULT } from '../project/action-feedback/validation';
import { REVIEW_KEY_DEFAULT } from '../project/action-feedback/key-animation';
import { it, expect } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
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
