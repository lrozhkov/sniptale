import {
  createGlTransitionSelection,
  type GlTransitionSelection,
} from '../project/transition/gl-catalog';
import { createNeutralPresentationSettings } from './advanced/presentation';
import { createBookendImagePresentation } from '../project/scene/bookend-media';
import { anchorReviewVisual, type ReviewVisualPlacement } from './visual-anchor';
import { buildReviewTimeMap, createReviewDisplayMap } from './timeline';
import { updateQuickEditVoiceoverTempo } from './advanced/audio';
import { projectReviewVoiceover } from './voiceover-edits';
import { buildQuickEditAudioPlan } from './advanced/audio-plan';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { evaluateQuickEditZoomKeyAtPhase } from './advanced/focus-keyframes';
import { planExistingEdit, patchTrackContent } from './track-editing';
import { planReviewBatch } from './editing-commands';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedState, createQuickEditAdvancedContent } from './advanced/defaults';
import { inspectReviewObjects, planObjectEdit } from './agent-objects';
import type { ReviewDocument } from './types';

it('separates recorded action and signal references and protects their identity', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent.actionAudio = [
    {
      ref: { kind: 'signal', id: 'a/b~c' },
      volume: 1,
      offset: 0,
      enabled: true,
      presetId: 'mouse-classic-v1',
    },
  ];
  const id = 'actionAudio/#signal:a~1b~0c';
  const signal = doc.advancedContent.actionAudio[0]!;
  expect(inspectReviewObjects(doc, id)).toMatchObject({ value: signal });
  const value = { ...signal, ref: { kind: 'action', id: 'a/b~c' } };
  doc.advancedContent = planReviewBatch(doc, 10, [
    { type: 'track.patch', changes: [{ path: ['actionAudio'], action: 'insert', value }] },
  ]).after;
  expect(inspectReviewObjects(doc, id)).toMatchObject({ value: signal });
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    actions: ['update', 'delete'],
    value: { ref: { kind: 'signal' } },
  });
  const update = { kind: 'object' as const, id, action: 'update' as const };
  expect(() => planObjectEdit(doc, 10, { ...update, action: 'duplicate' })).toThrow('source-bound');
  expect(() =>
    planObjectEdit(doc, 10, {
      ...update,
      changes: [{ action: 'set', path: ['ref', 'id'], value: 'other' }],
    })
  ).toThrow('protected-field');
  expect(
    planObjectEdit(doc, 10, {
      ...update,
      changes: [{ action: 'set', path: ['volume'], value: 0.5 }],
    }).operation
  ).toMatchObject({ after: { actionAudio: [{ volume: 1 }, { volume: 0.5 }] } });
});

it('resolves edits independently of position and validates copies before admission', () => {
  const doc: ReviewDocument = {
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
    edits: [{ kind: 'cut', id: 'cut', start: 4, end: 5, requestedStart: 4, requestedEnd: 5 }],
  };
  const edit = { kind: 'object' as const, id: 'edits/@cut', action: 'duplicate' as const };
  const copy = planObjectEdit(doc, 10, {
    ...edit,
    changes: ['start', 'end', 'requestedStart', 'requestedEnd'].map((key, i) => ({
      path: [key],
      action: 'set' as const,
      value: 6 + (i % 2),
    })),
  });
  const direct = planExistingEdit(doc, 10, {
    kind: 'duplicate',
    id: edit.id,
    changes: [
      { action: 'set', path: ['start'], value: 6 },
      { action: 'set', path: ['end'], value: 7 },
    ],
  });
  expect(direct.operation).toMatchObject({
    before: null,
    after: { ...copy.operation.after, id: direct.id },
  });
  expect(copy.id).not.toEqual(edit.id);
  expect(copy.operation).toMatchObject({
    target: 'edit',
    before: null,
    after: { start: 6, end: 7 },
  });
  expect(planObjectEdit(doc, 10, { ...edit, action: 'delete' }).operation).toMatchObject({
    before: { id: 'cut' },
    after: null,
  });
  expect(() =>
    planObjectEdit(doc, 10, { ...edit, changes: [{ action: 'set', path: ['end'], value: 11 }] })
  ).toThrow('invalid-item');
  expect(() => planObjectEdit(doc, 10, { ...edit, action: 'update' })).toThrow('invalid-request');
  expect(() => planObjectEdit(doc, 10, { ...edit, id: 'edits/@unknown' })).toThrow('missing-item');
  expect(() => inspectReviewObjects({ ...doc, edits: doc.edits.concat(doc.edits) })).toThrow(
    'ambiguous-object'
  );
  expect(inspectReviewObjects(doc, 'audio/original')).toMatchObject({ actions: ['update'] });
});

it('changes viewport shape kind without changing keys or exposing protected kinds', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const make = { type: 'shape.create', timeDomain: 'result', start: 0, end: 4 } as const;
  const created = planReviewBatch(doc, 5, [
    { ...make, kind: 'ellipse', keys: [{ at: 2, property: 'x', value: 0.3 }] },
  ]);
  doc.advancedContent = created.after;
  const shape = created.after.annotationEffects!.shapeClips![0]!;
  const id = 'annotationEffects/shapeClips/@' + shape.id;
  const select = (kind: string) =>
    planObjectEdit(doc, 5, {
      kind: 'object',
      id,
      action: 'update',
      changes: [{ action: 'set', path: ['kind'], value: kind }],
    });
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['kind'],
        values: ['rectangle', 'ellipse', 'line', 'arrow'],
      }),
    ]),
  });
  const result = select('arrow').operation;
  if (result.target !== 'advancedContent') throw Error();
  expect(result.after.annotationEffects!.shapeClips![0]).toEqual({
    ...shape,
    kind: 'arrow',
    strokeWidth: 4,
  });
  doc.advancedContent = result.after;
  const back = select('ellipse').operation;
  if (back.target !== 'advancedContent') throw Error();
  expect(back.after.annotationEffects!.shapeClips![0]).toEqual(shape);
  expect(() => select('alien')).toThrow('protected-field');
  expect(() =>
    planReviewBatch(doc, 5, [
      { ...make, kind: 'ellipse', source: { x: 0, y: 0, width: 1, height: 1 } },
    ])
  ).toThrow();
});

it('changes privacy mode without replacing the shape, its geometry keys or its inactive settings', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 5, [
    {
      type: 'shape.create',
      timeDomain: 'result',
      start: 1,
      end: 4,
      privacy: { mode: 'blur', blurRadius: 26 },
      values: { fill: '#456789ff' },
      keys: [
        { at: 0, property: 'x', value: 0.2 },
        { at: 2, property: 'x', value: 0.4 },
      ],
    },
  ]).after;
  const shape = doc.advancedContent.annotationEffects!.shapeClips![0]!;
  const id = 'annotationEffects/shapeClips/@' + shape.id;
  const edit = { type: 'object.edit', id, action: 'update' } as const;
  const catalog = inspectReviewObjects(doc, id, 2, 5);
  expect(catalog).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['privacy', 'mode'], values: ['cover', 'blur'] }),
      expect.objectContaining({
        path: ['privacy', 'blurRadius'],
        min: 1,
        max: 40,
        step: 1,
        current: 26,
        initial: 12,
        active: true,
      }),
      expect.objectContaining({ path: ['fill'], active: false, animation: 'none' }),
      expect.objectContaining({ path: ['y'], initial: 0.45 }),
      expect.objectContaining({ path: ['x'], computed: expect.closeTo(0.3, 10) }),
    ]),
  });
  const result = planReviewBatch(doc, 5, [
    {
      ...edit,
      changes: [{ action: 'set', path: ['privacy', 'mode'], value: 'cover' }],
    },
  ]);
  expect(result.after.annotationEffects?.shapeClips).toEqual([
    { ...shape, privacy: { mode: 'cover', blurRadius: 26 } },
  ]);
  doc.advancedContent = result.after;
  const copy = planReviewBatch(doc, 5, [{ ...edit, action: 'duplicate' }]);
  const duplicate = copy.after.annotationEffects!.shapeClips![1]!;
  expect(duplicate.privacy).toEqual({ mode: 'cover', blurRadius: 26 });
  expect(duplicate.keys?.x?.[0]?.id).not.toBe(shape.keys?.x?.[0]?.id);
  for (const action of ['update', 'duplicate'] as const) {
    expect(() =>
      planReviewBatch(doc, 5, [
        { ...edit, action, changes: [{ action: 'remove', path: ['privacy'] }] },
      ])
    ).toThrow('protected-field');
  }
  expect(doc.advancedContent).toEqual(result.after);
});

it('preserves shape and key identities across updates and bakes the last deleted key', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const { after } = planReviewBatch(doc, 10, [
    {
      type: 'shape.create',
      start: 2,
      end: 6,
      timeDomain: 'result',
      keys: [
        { at: 2, property: 'x', value: 1 },
        { at: 0, property: 'x', value: 0 },
      ],
    },
  ]);
  doc.advancedContent = after;
  const clip = after.annotationEffects!.shapeClips![0]!;
  const id = 'annotationEffects/shapeClips/@' + clip.id;
  const first = clip.keys!.x![0]!.id;
  const address = id + '/keys/x/@' + first;
  expect(inspectReviewObjects(doc, id, 3, 10)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['x'], animation: 'keys', computed: 0.5, min: -4, max: 4 }),
    ]),
  });
  expect(inspectReviewObjects(doc, address)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['at'], max: 4, unit: 'seconds' }),
    ]),
  });
  function apply(...ops: Parameters<typeof planReviewBatch>[2]) {
    doc.advancedContent = planReviewBatch(doc, 10, ops).after;
    return doc.advancedContent.annotationEffects?.shapeClips;
  }
  const update = { type: 'object.edit' as const, id, action: 'update' as const };
  expect(
    apply({ ...update, keys: [{ property: 'x', at: 0, value: 0.1 }] })![0]!.keys!.x![0]
  ).toMatchObject({ id: first, value: 0.1 });
  const copy = apply({ ...update, action: 'duplicate' })![1]!;
  expect(copy.keys!.x![0]!.id).not.toBe(first);
  expect(
    apply({ ...update, id: address, changes: [{ path: ['at'], action: 'set', value: 3 }] })![0]!
      .keys!.x![1]!.id
  ).toBe(first);
  const remove = { ...update, action: 'delete' as const };
  expect(
    apply(
      { ...remove, id: address },
      { ...remove, id: id + '/keys/x/@' + clip.keys!.x![1]!.id }
    )![0]
  ).toMatchObject({ x: 1 });
  expect(doc.advancedContent.annotationEffects!.shapeClips![0]!.keys).toBeUndefined();
  expect(
    apply(remove, { ...remove, id: 'annotationEffects/shapeClips/@' + copy.id })
  ).toBeUndefined();
});

it('moves a decimal endpoint and rejects an ambiguous move plus trim', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 10, [
    {
      type: 'shape.create',
      start: 0,
      end: 1.6,
      timeDomain: 'result',
      keys: [{ at: 1.6, property: 'x', value: 1 }],
    },
  ]).after;
  const shape = doc.advancedContent.annotationEffects!.shapeClips![0]!;
  const move = (end: number) =>
    planReviewBatch(doc, 10, [
      {
        type: 'object.edit',
        action: 'update',
        id: 'annotationEffects/shapeClips/@' + shape.id,
        changes: [
          { action: 'set', path: ['start'], value: 3 },
          { action: 'set', path: ['end'], value: end },
        ],
      },
    ]);
  expect(() => move(4.59)).toThrow();
  expect(move(4.6).after.annotationEffects?.shapeClips).toMatchObject([
    { id: shape.id, keys: { x: [{ ...shape.keys!.x![0], at: 4.6 - 3 }] } },
  ]);
  expect(shape.keys!.x![0]!.at).toBe(1.6);
});

it('trims both edges in a batch and exposes the sampled color and protected smooth interval', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const ops = planReviewBatch(doc, 10, [
    {
      type: 'shape.create',
      ref: 'card',
      start: 1,
      end: 5,
      timeDomain: 'result',
      keys: [
        { property: 'fill', at: 0, value: '#000000ff', transition: 'ease-in-out' },
        { property: 'fill', at: 4, value: '#ffffffff' },
      ],
    },
    {
      type: 'object.edit',
      id: '$card',
      action: 'update',
      changes: [
        { path: ['start'], action: 'set', value: 2 },
        { path: ['end'], action: 'set', value: 4 },
      ],
    },
  ]);
  doc.advancedContent = ops.after;
  const clip = ops.after.annotationEffects!.shapeClips![0]!;
  const id = 'annotationEffects/shapeClips/@' + clip.id;
  const key = clip.keys!.fill![0]!;
  expect(key).toMatchObject({ at: 0, value: '#282828ff', easeWeights: [0.75, 0.75, 1] });
  expect(inspectReviewObjects(doc, id, 2.5, 10)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['fill'], computed: '#515151ff' }),
    ]),
  });
  const update = {
    type: 'object.edit' as const,
    id: id + '/keys/fill/@' + key.id,
    action: 'update' as const,
  };
  expect(() =>
    planReviewBatch(doc, 10, [
      { ...update, changes: [{ action: 'set', path: ['easeWeights'], value: [0, 1, 0] }] },
    ])
  ).toThrow();
  const next = planReviewBatch(doc, 10, [
    { ...update, changes: [{ action: 'set', path: ['transition'], value: 'linear' }] },
  ]);
  expect(next.after.annotationEffects!.shapeClips![0]!.keys!.fill![0]).not.toHaveProperty(
    'easeWeights'
  );
});

it('splits by address and changes only the right side through a batch reference', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const create = {
    type: 'shape.create',
    timeDomain: 'result',
    start: 1,
    end: 3,
    ref: 'plate',
  } as const;
  const split = { type: 'object.split', at: 2, id: '$plate', ref: 'right' } as const;
  for (const at of [0, 1, 3, 4])
    expect(() => planReviewBatch(doc, 10, [create, { ...split, at }])).toThrow('invalid-split');
  const batch = planReviewBatch(doc, 10, [
    create,
    split,
    {
      type: 'object.edit',
      action: 'update',
      id: '$right',
      changes: [{ action: 'set', path: ['radius'], value: 18 }],
    },
  ]);
  const clips = batch.after.annotationEffects!.shapeClips!;
  expect(clips).toHaveLength(2);
  expect(clips[0]!.radius).not.toBe(18);
  expect(clips[1]!.radius).toBe(18);
  expect(batch.results[1]).toMatchObject({ id: 'annotationEffects/shapeClips/@' + clips[1]!.id });
  expect(doc.advancedContent.annotationEffects).toBeUndefined();
});

it('reports spatial angles and depth settings with their editable ranges', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const plan = planReviewBatch(doc, 8, [
    {
      type: 'spatial.create',
      start: 1,
      end: 3,
      timeDomain: 'result',
      ref: 'tilt',
      depthOfField: {},
    },
    {
      type: 'object.edit',
      action: 'update',
      id: '$tilt',
      changes: [{ action: 'set', path: ['perspective', 'rotateZ'], value: 5 }],
    },
  ]);
  const id = plan.after.zoom.regions[0]!.id;
  expect(
    inspectReviewObjects({ ...doc, advancedContent: plan.after }, 'zoom/regions/@' + id)
  ).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['perspective', 'rotateZ'],
        current: 5,
        animation: 'focus-key',
        min: -180,
        max: 180,
        unit: 'degrees',
      }),
      expect.objectContaining({
        path: ['depthOfField', 'softness'],
        min: 0.01,
        max: 1,
        step: 0.001,
        initial: 0.3,
      }),
    ]),
  });
});

it('describes the active title controls and retains inactive settings across a preset change', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const { after } = planReviewBatch(doc, 10, [
    { type: 'title.create', text: 'Start', timeDomain: 'result', start: 0, end: 3 },
  ]);
  doc.advancedContent = after;
  const id = 'annotationEffects/textClips/@' + after.annotationEffects!.textClips![0]!.id;
  const issues: NonNullable<Parameters<typeof planReviewBatch>[3]> = [];
  const path = ['annotationEffects', 'textClips', 0, 'entrance', 'distance'];
  const rejected = planReviewBatch(
    doc,
    10,
    [{ type: 'track.patch', changes: [{ action: 'set', path, value: 1.1 }] }],
    issues
  );
  expect(issues).toMatchObject([{ path, code: 'invalid-track', expected: '0..1' }]);
  expect(rejected.after).toEqual(after);
  function change(preset: string) {
    doc.advancedContent = planReviewBatch(doc, 10, [
      {
        type: 'object.edit',
        id,
        action: 'update',
        changes: [
          {
            action: 'merge',
            path: ['entrance'],
            value: { preset, ...(preset === 'fade' ? { direction: 'left', distance: 0.3 } : {}) },
          },
          { action: 'set', path: ['loop', 'preset'], value: 'none' },
          { action: 'set', path: ['exit', 'preset'], value: 'cascade' },
        ],
      },
    ]).after;
    const result = inspectReviewObjects(doc, id);
    if (Array.isArray(result)) throw new Error('Expected title');
    return result.properties;
  }
  expect(change('fade')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: ['entrance', 'direction'],
        initial: 'up',
        current: 'left',
        activeFor: ['slide'],
        reason: 'inactive-preset',
      }),
      expect.objectContaining({
        path: ['entrance', 'duration'],
        initial: 0.35,
        unit: 'seconds',
        step: 0.05,
        min: 0,
        max: 30,
        active: true,
      }),
      expect.objectContaining({
        path: ['loop', 'amount'],
        initial: 0.35,
        step: 0.01,
        unit: 'fraction',
        active: false,
      }),
      expect.objectContaining({ path: ['exit', 'stagger'], active: true, initial: 0.6 }),
    ])
  );
  expect(change('slide')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: ['entrance', 'direction'], current: 'left', active: true }),
      expect.objectContaining({ path: ['entrance', 'distance'], current: 0.3, active: true }),
      expect.objectContaining({ path: ['entrance', 'stagger'], active: false }),
    ])
  );
});

it('separates title phases from background keyframes in the same opening card catalog', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 10, [
    { type: 'title.create', text: 'Start', timeDomain: 'result', start: 0, end: 3 },
    {
      type: 'background.style',
      mode: 'gradient',
      color: '#000000',
      endColor: '#ffffff',
      keys: [{ at: 1, property: 'angle', value: 30 }],
    },
  ]).after;
  const catalog = inspectReviewObjects(doc);
  if (!Array.isArray(catalog)) throw new Error('Missing catalog');
  const title = catalog.find((item) => item.path[1] === 'textClips' && item.path.length === 3)!;
  const key = catalog.find((item) => item.path[3] === 'angle')!;
  expect(inspectReviewObjects(doc, title.id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['exit', 'preset'], animation: 'phase', active: true }),
    ]),
  });
  expect(inspectReviewObjects(doc, 'background', 1, 10)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['motion', 'keys', 'angle'],
        animation: 'keys',
        computed: 30,
        unit: 'degrees',
      }),
    ]),
  });
  expect(inspectReviewObjects(doc, key.id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['at'], current: 1, unit: 'seconds' }),
    ]),
  });
});

it('describes implicit music and independent default role gains before the first mix edit', () => {
  const doc: ReviewDocument = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent.audio.music = [
    {
      id: 'bed',
      assetId: 'audio',
      timelineStart: 0,
      duration: 1,
      sourceOffset: 0,
      volume: 0.6,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  expect(inspectReviewObjects(doc, 'audio')).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['laneVolumes', 'sfx'], current: 1, min: 0, max: 2 }),
      expect.objectContaining({
        path: ['roleModes', 'sfx'],
        current: 'mix',
        values: ['mix', 'mute', 'solo'],
      }),
    ]),
  });
  const id = 'audio/music/@bed';
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['role'],
        current: 'music',
        values: ['music', 'sfx', 'ambience'],
      }),
    ]),
  });
  const { after } = planReviewBatch(doc, 2, [
    {
      type: 'object.edit',
      action: 'update',
      id,
      changes: [{ action: 'set', path: ['role'], value: 'ambience' }],
    },
  ]);
  expect(after.audio.music[0]).toMatchObject({ role: 'ambience', volume: 0.6, id: 'bed' });
});

it('allows catalog assignment but rejects forged identities in the same object edit', () => {
  const doc: ReviewDocument = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent.audio.music = [
    {
      id: 'm',
      assetId: 'asset',
      timelineStart: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      duration: 1,
      sourceOffset: 0,
    },
  ];
  const assign = {
    action: 'set' as const,
    path: ['roleProcessing', 'music'],
    value: { effects: [{ kind: 'eq' }] },
  };
  const role = {
    type: 'object.edit' as const,
    id: 'audio',
    action: 'update' as const,
    changes: [assign],
  };
  const clip = {
    ...role,
    id: 'audio/music/@m',
    changes: [{ ...assign, path: ['audioProcessing'] }],
  };
  const { after } = planReviewBatch(doc, 2, [role, clip]);
  expect(after.audio.music[0]?.audioProcessing?.effects[0]?.kind).toBe('eq');
  expect(after.audio.roleProcessing?.music?.effects[0]?.kind).toBe('eq');
  expect(() =>
    planReviewBatch(doc, 2, [
      { ...clip, changes: [...clip.changes, { action: 'set', path: ['id'], value: 'changed' }] },
    ])
  ).toThrow('protected-field');
  expect(() =>
    planReviewBatch(doc, 2, [
      {
        ...role,
        changes: [
          assign,
          { action: 'set', path: [...assign.path, 'effects', 0, 'id'], value: crypto.randomUUID() },
        ],
      },
    ])
  ).toThrow('protected-field');
  const clear = planReviewBatch({ ...doc, advancedContent: after }, 2, [
    { ...role, changes: [{ action: 'remove', path: assign.path }] },
  ]);
  expect(clear.after.audio.roleProcessing?.music).toBeUndefined();
});

it('generates editable gain points in asset seconds and protects manual changes', () => {
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  ui.tracks.audio = true;
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const clip = {
    id: 'bed',
    assetId: 'music',
    timelineStart: 2,
    sourceOffset: 5,
    duration: 12,
    muted: false,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
  };
  doc.advancedContent.audio.music = [clip];
  doc.advancedContent.audio.voiceover = [3, 3.5, 4.6, 7, 10].map((timelineStart, i) => ({
    ...clip,
    id: 'take' + i,
    assetId: 'speech',
    sourceOffset: 0,
    timelineStart,
    duration: 1,
    muted: i === 4,
  }));
  const id = 'audio/music/@bed';
  type Curve =
    | { at: number; gain: number }[]
    | { underVoice: number; attack: number; release: number; replace?: boolean; other?: boolean };
  const set = (value: Curve) => ({
    type: 'object.edit' as const,
    id,
    action: 'update' as const,
    changes: [{ action: 'set' as const, path: ['gainPoints'], value }],
  });
  const generate = { underVoice: 0.25, attack: 0.25, release: 0.5 };
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['gainPoints'], clock: 'asset', animation: 'keys' }),
    ]),
  });
  const run = (value: Curve) => planReviewBatch(doc, 20, [set(value)], undefined, ui).after;
  const points = run(generate).audio.music[0]?.gainPoints;
  expect(points).toEqual([
    { at: 5.75, gain: 1 },
    { at: 6, gain: 0.25 },
    { at: 8.6, gain: 0.25 },
    { at: 9.1, gain: 1 },
    { at: 9.75, gain: 1 },
    { at: 10, gain: 0.25 },
    { at: 11, gain: 0.25 },
    { at: 11.5, gain: 1 },
  ]);
  for (const value of [
    { ...generate, attack: 0 },
    { ...generate, underVoice: 1 },
    { ...generate, other: true },
  ])
    expect(() => run(value)).toThrow('invalid-ducking');
  ui.tracks.audio = false;
  expect(() => run(generate)).toThrow('no-voice-overlap');
  ui.tracks.audio = true;
  doc.advancedContent = run([{ at: 7, gain: 0.6 }]);
  expect(() => run(generate)).toThrow('gain-points-exist');
  expect(run({ ...generate, replace: true }).audio.music[0]?.gainPoints).toEqual(points);
  expect(doc.advancedContent.audio.music[0]?.gainPoints).toEqual([{ at: 7, gain: 0.6 }]);
});

it('preserves manual points when the voice gain is zero and maps silent plateaus at 2x', () => {
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  ui.tracks.audio = true;
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const clip = {
    id: 'song',
    assetId: 'music',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 6,
    muted: false,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    gainPoints: [{ at: 0, gain: 0.6 }],
  };
  const voice = {
    ...clip,
    id: 'take',
    assetId: 'speech',
    sourceOffset: 2,
    duration: 12,
    tempo: 2,
    gainPoints: [{ at: 0, gain: 0 }],
  };
  doc.advancedContent.audio.music = [clip];
  doc.advancedContent.audio.voiceover = [voice];
  const generate = () =>
    planReviewBatch(
      doc,
      10,
      [
        {
          type: 'object.edit',
          action: 'update',
          id: 'audio/music/@song',
          changes: [
            { action: 'set', path: ['gainPoints'], value: { underVoice: 0.25, replace: true } },
          ],
        },
      ],
      undefined,
      ui
    );
  expect(generate).toThrow('no-voice-overlap');
  voice.gainPoints = [
    { at: 2, gain: 1 },
    { at: 4, gain: 0 },
    { at: 10, gain: 0 },
    { at: 12, gain: 1 },
  ];
  expect(generate().after.audio.music[0]?.gainPoints).toEqual([
    { at: 0, gain: 0.25 },
    { at: 1, gain: 0.25 },
    { at: 1.35, gain: 1 },
    { at: 3.85, gain: 1 },
    { at: 4, gain: 0.25 },
    { at: 6, gain: 0.25 },
    { at: 6.35, gain: 1 },
  ]);
  clip.timelineStart = 1;
  clip.duration = 3;
  expect(generate).toThrow('no-voice-overlap');
  // The second audible part starts exactly at the result end, after this overlap.
  clip.duration = 6;
  clip.timelineStart = 7;
  voice.timelineStart = 6;
  expect(generate).toThrow('no-voice-overlap');
  expect(doc.advancedContent.audio.music[0]?.gainPoints).toEqual([{ at: 0, gain: 0.6 }]);
});

it('discovers and edits ordered beat markers without rewriting gain or accepting duplicate times', () => {
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  ui.tracks.audio = true;
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const clip = {
    id: 'song',
    assetId: 'music',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 6,
    muted: false,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
  };
  doc.advancedContent.audio.music = [clip];
  const id = 'audio/music/@song';
  const update = (value: number[]) =>
    planReviewBatch(
      doc,
      20,
      [
        {
          type: 'object.edit',
          action: 'update',
          id,
          changes: [{ action: 'set', path: ['beatMarkers'], value }],
        },
      ],
      undefined,
      ui
    ).after;
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['beatMarkers'], clock: 'asset', current: [] }),
    ]),
  });
  const beatMarkers = [0, 0.5, 1.25];
  doc.advancedContent = update(beatMarkers);
  expect(doc.advancedContent.audio.music[0]?.beatMarkers).toEqual(beatMarkers);
  expect(() => update([2, 2])).toThrow();
  expect(() => update([-1])).toThrow();
  expect(update([]).audio.music[0]?.beatMarkers).toEqual([]);
  expect(doc.advancedContent.audio.music[0]?.beatMarkers).toEqual(beatMarkers);
});

it('resolves a muted audio guide once and keeps the addressed key editable', () => {
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  ui.tracks.audio = true;
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 10, [
    {
      type: 'shape.create',
      start: 2,
      end: 6,
      timeDomain: 'result',
      keys: [{ at: 1, property: 'x', value: 0.2 }],
    },
  ]).after;
  const shape = doc.advancedContent.annotationEffects!.shapeClips![0]!;
  const key = shape.keys!.x![0]!;
  const id = 'annotationEffects/shapeClips/@' + shape.id + '/keys/x/@' + key.id;
  const move = () =>
    planObjectEdit(
      doc,
      10,
      {
        kind: 'object',
        id,
        action: 'update',
        changes: [{ action: 'set', path: ['at'], value: { snap: 'beat' } }],
      },
      undefined,
      ui
    );
  expect(move).toThrow('no-beat-target');
  doc.advancedContent.audio.music = [
    {
      id: 'm',
      assetId: 'music',
      timelineStart: 1,
      sourceOffset: 5,
      duration: 5,
      muted: true,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      beatMarkers: [7.25],
    },
  ];
  const { operation } = move();
  if (operation.target !== 'advancedContent') throw Error();
  doc.advancedContent = operation.after;
  expect(doc.advancedContent.annotationEffects!.shapeClips![0]!.keys!.x![0]).toEqual({
    ...key,
    at: 1.25,
  });
  expect(move).toThrow('no-beat-target');
});

it('exposes camera limits and edits the target in a single batch', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const plan = planReviewBatch(doc, 8, [
    {
      type: 'spatial.create',
      start: 1,
      end: 3,
      timeDomain: 'result',
      ref: 'shot',
      camera: {},
    },
    {
      type: 'object.edit',
      action: 'update',
      id: '$shot',
      changes: [{ action: 'set', path: ['perspective', 'camera', 'targetX'], value: 0.3 }],
    },
  ]);
  const id = plan.after.zoom.regions[0]!.id;
  expect(
    inspectReviewObjects({ ...doc, advancedContent: plan.after }, 'zoom/regions/@' + id)
  ).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['perspective', 'camera', 'targetX'],
        current: 0.3,
        animation: 'focus-key',
        min: 0,
        max: 1,
        unit: 'fraction',
      }),
    ]),
  });
});

it('reports cubic speeds by stable key address and changes the outgoing curve without moving the key', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const speed = { start: 0, end: 2 };
  const make = {
    type: 'shape.create' as const,
    start: 1,
    end: 4,
    timeDomain: 'result' as const,
    keys: [
      { property: 'x' as const, at: 0, value: 0, speed },
      { property: 'x' as const, at: 2, value: 1 },
    ],
  };
  doc.advancedContent = planReviewBatch(doc, 5, [make]).after;
  const clip = doc.advancedContent.annotationEffects!.shapeClips![0]!;
  const id = 'annotationEffects/shapeClips/@' + clip.id;
  const key = clip.keys!.x![0]!;
  const address = id + '/keys/x/@' + key.id;
  expect(inspectReviewObjects(doc, address)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['speed'], current: speed, maxSum: 2 }),
    ]),
  });
  const check = (computed: number) =>
    expect(inspectReviewObjects(doc, id, 2, 5)).toMatchObject({
      properties: expect.arrayContaining([expect.objectContaining({ path: ['x'], computed })]),
    });
  check(0.25);
  const change = { type: 'object.edit' as const, id, action: 'update' as const };
  doc.advancedContent = planReviewBatch(doc, 5, [
    { ...change, keys: [{ at: 0, value: 0, property: 'x', speed: { start: 2, end: 0 } }] },
  ]).after;
  check(0.75);
  expect(doc.advancedContent.annotationEffects!.shapeClips![0]!.keys!.x![0]!.id).toBe(key.id);
  doc.advancedContent = planReviewBatch(doc, 5, [
    { ...change, keys: [{ at: 0, value: 0, property: 'x', transition: 'ease-in-out' }] },
  ]).after;
  check(0.5);
});

it('links base paint to the matching result curve and classifies individual points as static', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      color: '#123456',
      endColor: '#abcdef',
      keys: [{ at: 1, property: 'angle', value: 42 }],
    },
    { type: 'title.create', timeDomain: 'result', start: 0, end: 3, text: 'Label' },
  ]).after;
  const catalog = inspectReviewObjects(doc);
  if (!Array.isArray(catalog)) throw Error('catalog');
  const root = inspectReviewObjects(doc, 'background', 1, 10);
  expect(root).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['gradient', 'angle'],
        animation: 'keys',
        keyPath: ['motion', 'keys', 'angle'],
        computed: 42,
      }),
      expect.objectContaining({
        path: ['layout', 'padding'],
        animation: 'keys',
        keyPath: ['motion', 'keys', 'padding'],
        unit: 'px',
        initial: 40,
      }),
      expect.objectContaining({ path: ['enabled'], animation: 'none' }),
    ]),
  });
  const stops = catalog.filter((i) => i.path[1] === 'gradient' && i.path[2] === 'stops');
  expect(stops).toHaveLength(2);
  for (const [index, stop] of stops.entries()) {
    expect(inspectReviewObjects(doc, stop.id, 1, 10)).toMatchObject({
      properties: expect.arrayContaining([
        expect.objectContaining({
          path: ['color'],
          animation: 'keys',
          keyOwner: 'background',
          keyPath: ['motion', 'keys', index === 0 ? 'firstColor' : 'lastColor'],
        }),
        expect.objectContaining({ path: ['position'], animation: 'none' }),
      ]),
    });
  }
  for (const item of catalog) {
    const details = inspectReviewObjects(doc, item.id);
    if (Array.isArray(details)) throw Error('object');
    for (const prop of details.properties)
      expect(['none', 'keys', 'focus-key', 'phase']).toContain(Reflect.get(prop, 'animation'));
  }
});

it('samples the authored focus curve and describes the outgoing transition only before the last point', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const region = createQuickEditZoomRegion({ id: 'shot', at: 0, duration: 4 });
  region.keys = [
    { id: 'a', at: 0, family: 'zoom', transform: { scale: 1, centerX: 0.5, centerY: 0.5 } },
    { id: 'b', at: 1, family: 'zoom', transform: { scale: 2, centerX: 0.5, centerY: 0.5 } },
  ];
  doc.advancedContent.zoom.regions = [region];
  const base = 'zoom/regions/@shot';
  expect(inspectReviewObjects(doc, base, 2, 8)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['transform', 'scale'],
        animation: 'focus-key',
        computed: evaluateQuickEditZoomKeyAtPhase(region, 0.5).scale,
      }),
    ]),
  });
  const id = base + '/keys/@a';
  const edit = { type: 'object.edit' as const, id, action: 'update' as const };
  const set = (start: number) => ({
    ...edit,
    changes: [{ action: 'set' as const, path: ['speed'], value: { start, end: 0 } }],
  });
  expect(() => planReviewBatch(doc, 8, [set(3)])).toThrow();
  expect(() => planReviewBatch(doc, 8, [{ ...set(1), id: base + '/keys/@b' }])).toThrow();
  const after = planReviewBatch(doc, 8, [set(2)]).after;
  expect(region.keys[0]!.speed).toBeUndefined();
  expect(inspectReviewObjects({ ...doc, advancedContent: after }, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['speed'], maxSum: 2, current: { start: 2, end: 0 } }),
    ]),
  });
  expect(inspectReviewObjects(doc, base + '/keys/@a')).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['transition'],
        animation: 'none',
        current: 'ease-in-out',
        values: ['linear', 'ease-in-out', 'hold'],
      }),
      expect.objectContaining({ path: ['transform', 'scale'], animation: 'none' }),
    ]),
  });
  expect(inspectReviewObjects(doc, base + '/keys/@b')).not.toMatchObject({
    properties: expect.arrayContaining([expect.objectContaining({ path: ['transition'] })]),
  });
});

it('samples the surviving side of a cut seam and retains the final focus endpoint', () => {
  const region = createQuickEditZoomRegion({
    id: 'cut-shot',
    at: 0,
    duration: 10,
    sourceAnchor: { start: 0, end: 10 },
  });
  region.keys = [
    {
      id: 'a',
      at: 0,
      family: 'zoom',
      transition: 'linear',
      transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    { id: 'b', at: 1, family: 'zoom', transform: { scale: 2, centerX: 0.5, centerY: 0.5 } },
  ];
  const doc: ReviewDocument = {
    edits: [{ kind: 'cut', id: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent.zoom.regions = [region];
  for (const [at, phase] of [
    [1.9, 0.19],
    [2, 0.4],
    [2.1, 0.41],
    [8, 1],
  ] as const) {
    const read = inspectReviewObjects(doc, 'zoom/regions/@cut-shot', at, 10);
    expect(read).toMatchObject({
      properties: expect.arrayContaining([
        expect.objectContaining({
          path: ['transform', 'scale'],
          computed: expect.closeTo(evaluateQuickEditZoomKeyAtPhase(region, phase).scale, 9),
        }),
      ]),
    });
  }
});

it('keeps paint and opacity animatable while full-frame geometry is pinned', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 5, [
    {
      type: 'shape.create',
      timeDomain: 'result',
      start: 0,
      end: 4,
      fullFrame: true,
      keys: [
        { property: 'x', at: 1, value: 0.2 },
        { property: 'opacity', at: 1, value: 0.4 },
      ],
    },
  ]).after;
  const card = doc.advancedContent.annotationEffects!.shapeClips![0]!;
  const read = inspectReviewObjects(doc, 'annotationEffects/shapeClips/@' + card.id, 1, 5);
  if (Array.isArray(read)) throw Error('missing shape');
  for (const name of ['x', 'y', 'width', 'height', 'radius', 'rotation', 'opacity', 'fill']) {
    const property = read.properties.find((p) => Reflect.get(p, 'path').join('.') === name);
    if (name === 'fill' || name === 'opacity') {
      expect(property).toMatchObject({ animation: 'keys', interpolation: expect.any(Array) });
      continue;
    }
    expect(property).toMatchObject({
      animation: 'none',
      reason: 'full-frame',
      computed: name === 'width' || name === 'height' ? 1 : 0,
    });
    expect(property).not.toHaveProperty('interpolation');
    expect(property).not.toHaveProperty('speed');
  }
});

it('inspects implicit title appearance and edits one field without replacing the other defaults', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 10, [
    { type: 'title.create', text: 'Start', timeDomain: 'result', start: 0, end: 3 },
  ]).after;
  const title = doc.advancedContent.annotationEffects!.textClips![0]!;
  delete title.appearance;
  const id = 'annotationEffects/textClips/@' + title.id;
  function read() {
    const item = inspectReviewObjects(doc, id);
    if (Array.isArray(item)) throw Error('Expected title');
    return item.properties;
  }
  expect(read()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: ['appearance', 'weight'],
        current: 600,
        min: 400,
        max: 900,
        step: 1,
      }),
      expect.objectContaining({
        path: ['appearance', 'shadow', 'x'],
        current: 0,
        initial: 0,
        min: -1,
        max: 1,
        unit: 'em',
        active: false,
        reason: 'shadow-disabled',
      }),
      expect.objectContaining({
        path: ['appearance', 'background', 'mode'],
        values: ['none', 'block', 'marker'],
      }),
    ])
  );
  const edit = (field: string, value: string | number | boolean) =>
    planReviewBatch(doc, 10, [
      {
        type: 'object.edit',
        action: 'update',
        id,
        changes: [{ action: 'set', path: field.split('.'), value }],
      },
    ]).after;
  expect(edit('text', 'Hello').annotationEffects!.textClips![0]!.appearance).toBeUndefined();
  const copied = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      action: 'duplicate',
      id,
      changes: [{ action: 'merge', path: ['appearance'], value: { letterSpacing: 0.1 } }],
    },
  ]).after.annotationEffects!.textClips!;
  expect(copied.find((c) => c.id !== title.id)?.appearance).toMatchObject({
    letterSpacing: 0.1,
    weight: 600,
  });
  expect(copied.find((c) => c.id === title.id)?.appearance).toBeUndefined();
  doc.advancedContent = edit('appearance.shadow.enabled', true);
  expect(title.appearance).toBeUndefined();
  expect(doc.advancedContent.annotationEffects!.textClips![0]!.appearance).toMatchObject({
    shadow: { enabled: true, opacity: 0.5 },
    outline: { enabled: true, width: 0.06 },
  });
  doc.advancedContent = edit('appearance.family', 'oswald');
  doc.advancedContent = edit('appearance.background.mode', 'marker');
  expect(read()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: ['appearance', 'weight'], min: 200, max: 700 }),
      expect.objectContaining({
        path: ['appearance', 'background', 'radius'],
        active: false,
        reason: 'requires-block',
      }),
      expect.objectContaining({ path: ['appearance', 'shadow', 'x'], active: true }),
    ])
  );
  expect(() => edit('appearance.weight', 701)).toThrow();
  expect(() => edit('appearance.outline.width', 0.26)).toThrow();
  expect(doc.advancedContent.annotationEffects!.textClips![0]!.appearance?.weight).toBe(600);
});

it('describes sparse zoom blur by phase and outgoing key and writes only the selected controls', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const shot = createQuickEditZoomRegion({ id: 'shot', at: 0, duration: 3 });
  shot.keys = [
    {
      id: 'a',
      at: 0,
      family: 'zoom',
      transition: 'hold',
      transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    { id: 'b', at: 1, family: 'zoom', transform: { scale: 2, centerX: 0.5, centerY: 0.5 } },
  ];
  const second = createQuickEditZoomRegion({ id: 'end', at: 4, duration: 3 });
  doc.advancedContent.zoom.regions = [shot, second];
  const base = 'zoom/regions/@shot';
  function field(id: string, name: string) {
    const item = inspectReviewObjects(doc, id);
    if (Array.isArray(item)) throw Error('missing');
    return item.properties.find((p) => Reflect.get(p, 'path').join('.') === name);
  }
  function edit(id: string, path: string, value: boolean | string | number) {
    doc.advancedContent = planReviewBatch(doc, 10, [
      {
        type: 'object.edit',
        action: 'update',
        id,
        changes: [{ action: 'set', path: path.split('.'), value }],
      },
    ]).after;
  }
  const a = base + '/keys/@a';
  expect(field(base, 'motionBlur.enter.strength')).toMatchObject({
    min: 0,
    max: 1,
    step: 0.01,
    current: 0.5,
    initial: 0.5,
    reason: 'blur-disabled',
  });
  expect(field(base, 'motionBlur.link.enabled')).toMatchObject({
    active: false,
    reason: 'no-link',
  });
  expect(field(a, 'motionBlur.enabled')).toMatchObject({ active: false, reason: 'hold' });
  expect(field(base + '/keys/@b', 'motionBlur.enabled')).toBeUndefined();
  expect(shot.motionBlur).toBeUndefined();
  doc.advancedContent = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      action: 'update',
      id: base,
      changes: [
        { action: 'set', path: ['motionBlur', 'enter', 'enabled'], value: true },
        { action: 'set', path: ['motionBlur', 'exit', 'strength'], value: 0.8 },
      ],
    },
  ]).after;
  expect(doc.advancedContent.zoom.regions[0]!.motionBlur).toEqual({
    enter: { enabled: true, strength: 0.5 },
    exit: { enabled: false, strength: 0.8 },
  });
  edit(a, 'transition', 'linear');
  edit(a, 'motionBlur.enabled', true);
  expect(field(a, 'motionBlur.strength')).toMatchObject({
    current: 0.5,
    active: true,
    animation: 'none',
  });
  expect(() => edit(a, 'motionBlur.strength', 1.01)).toThrow();
  expect(field(a, 'motionBlur.strength')).toMatchObject({ current: 0.5 });
  edit(base, 'linkTo', 'end');
  expect(field(base, 'motionBlur.link.enabled')).toMatchObject({ active: true });
  expect(field(base, 'motionBlur.exit.enabled')).toMatchObject({ active: false, reason: 'linked' });
  expect(field('zoom/regions/@end', 'motionBlur.enter.enabled')).toMatchObject({
    active: false,
    reason: 'linked',
  });
  edit(base, 'motionBlur.link.enabled', true);
  expect(field(base, 'motionBlur.link.strength')).toMatchObject({ current: 0.5, active: true });
});

it('exposes cursor composition for a manual camera without enabling it on read', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const shot = createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 3 });
  shot.effect = '3d';
  delete shot.cursorComposition;
  doc.advancedContent.zoom.regions = [shot];
  const id = 'zoom/regions/@camera';
  const item = inspectReviewObjects(doc, id);
  if (Array.isArray(item)) throw Error('missing');
  expect(item.properties).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: ['cursorComposition', 'mode'],
        values: ['off', 'orbit', 'left', 'right'],
        current: 'off',
      }),
      expect.objectContaining({
        path: ['cursorComposition', 'amount'],
        reason: 'composition-off',
        current: 0.5,
        min: 0,
        max: 1,
        step: 0.01,
      }),
    ])
  );
  expect(item.properties.some((p) => Reflect.get(p, 'path')[0] === 'motionBlur')).toBe(false);
  const changed = planReviewBatch(doc, 10, [
    {
      type: 'object.edit',
      id,
      action: 'update',
      changes: [{ action: 'set', path: ['cursorComposition', 'mode'], value: 'left' }],
    },
  ]).after;
  expect(shot.cursorComposition).toBeUndefined();
  expect(changed.zoom.regions[0]!.cursorComposition).toEqual({
    mode: 'left',
    amount: 0.5,
    smoothness: 0.6,
  });
});

function heldVoiceDocument(): ReviewDocument {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 6,
    end: 6,
    requestedStart: 6,
    requestedEnd: 6,
    duration: 2,
    frameTime: 6,
    frameDuration: 0.1,
  };
  const segments = buildReviewTimeMap(14, [freeze]);
  const content = createQuickEditAdvancedContent();
  content.audio.voiceoverSegments = segments;
  content.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'sound',
      timeDomain: 'result',
      timelineStart: 4,
      sourceOffset: 0.25,
      duration: 6,
      volume: 1,
      muted: false,
      fadeIn: 0.2,
      fadeOut: 0.3,
      freezePlacement: anchorReviewVisual<ReviewVisualPlacement>({ start: 4, end: 10 }, segments)
        .visualAnchor!,
    },
  ];
  return { edits: [freeze], annotations: [], canvasComments: [], advancedContent: content };
}

it('reports audio clocks, tempo and fade limits before the first tempo edit', () => {
  const doc = heldVoiceDocument();
  const audio = doc.advancedContent.audio;
  const voice = audio.voiceover[0]!;
  audio.music = [{ ...voice, id: 'bed' }];
  const read = (id: string) => {
    const item = inspectReviewObjects(doc, id);
    if (Array.isArray(item)) throw Error('missing');
    return item.properties;
  };
  expect(read('audio/voiceover/@voice')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: ['tempo'],
        current: 1,
        initial: 1,
        min: 0.25,
        max: 4,
        step: 0.05,
      }),
      expect.objectContaining({ path: ['sourceOffset'], clock: 'asset', min: 0, unit: 'seconds' }),
      expect.objectContaining({ path: ['duration'], clock: 'asset', min: 0.001, unit: 'seconds' }),
      expect.objectContaining({
        path: ['fadeOut'],
        clock: 'asset',
        max: 60,
        editorMax: 6,
        step: 0.1,
      }),
      expect.objectContaining({ path: ['timelineStart'], clock: 'result' }),
    ])
  );
  expect(read('audio/music/@bed')).not.toContainEqual(expect.objectContaining({ path: ['tempo'] }));
  expect(read('audio')).toContainEqual(
    expect.objectContaining({ path: ['original', 'volume'], min: 0, max: 2, step: 0.01 })
  );
  expect(voice.tempo).toBeUndefined();
});

it.each([0.75, 2])(
  'matches inspector playback across a freeze when voice tempo changes to %sx',
  (tempo) => {
    const doc = heldVoiceDocument();
    const audio = doc.advancedContent.audio;
    const segments = audio.voiceoverSegments!;
    const expected = updateQuickEditVoiceoverTempo({
      audio,
      id: 'voice',
      segments,
      display: createReviewDisplayMap(14, doc.edits),
      patch: { tempo },
    });
    const plan = (a: typeof audio) =>
      buildQuickEditAudioPlan({
        music: [],
        voiceover: projectReviewVoiceover(a.voiceover, segments),
      });
    expect(plan(expected).reduce((sum, s) => sum + s.duration, 0)).toBeCloseTo(6 / tempo, 6);
    const update = { action: 'set' as const, path: ['tempo'], value: tempo };
    const id = 'audio/voiceover/@voice';
    for (const operation of [
      { type: 'object.edit' as const, action: 'update' as const, id, changes: [update] },
      {
        type: 'track.patch' as const,
        changes: [{ ...update, path: ['audio', 'voiceover', '@voice', 'tempo'] }],
      },
    ]) {
      const result = planReviewBatch(doc, 14, [operation]).after.audio;
      expect(plan(result)).toEqual(plan(expected));
      expect(result.voiceover).toEqual(expected.voiceover);
    }
    expect(audio.voiceover[0]!.tempo).toBeUndefined();
  }
);

it('retimes the duplicate only and rejects an invalid speed without partial fades', () => {
  const doc = heldVoiceDocument();
  const id = 'audio/voiceover/@voice';
  const copy = planReviewBatch(doc, 14, [
    {
      type: 'object.edit',
      action: 'duplicate',
      id,
      changes: [
        { action: 'set', path: ['tempo'], value: 2 },
        { action: 'set', path: ['fadeIn'], value: 0.7 },
      ],
    },
  ]).after.audio;
  const first = doc.advancedContent.audio.voiceover[0]!;
  expect(copy.voiceover.find((c) => c.id === 'voice')).toEqual(first);
  const duplicate = copy.voiceover.find((c) => c.id !== 'voice')!;
  expect(projectReviewVoiceover([duplicate], copy.voiceoverSegments)).toMatchObject([
    { duration: 3, playbackRate: 2, fadeIn: 0.7 },
  ]);
  const issues: NonNullable<Parameters<typeof planReviewBatch>[3]> = [];
  const failed = planReviewBatch(
    doc,
    14,
    [
      {
        type: 'track.patch',
        changes: [
          { action: 'set', path: ['audio', 'voiceover', '@voice', 'fadeIn'], value: 0.7 },
          { action: 'set', path: ['audio', 'voiceover', '@voice', 'tempo'], value: 4.1 },
        ],
      },
    ],
    issues
  );
  expect(issues).toContainEqual(expect.objectContaining({ expected: '0.25..4' }));
  expect(failed.after).toEqual(doc.advancedContent);
  expect(first.fadeIn).toBe(0.2);
});

it.each([false, true])(
  'keeps stable stop addresses and endpoint animation when crossing stops (local=%s)',
  (local) => {
    const doc: ReviewDocument = {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    };
    doc.advancedContent = planReviewBatch(doc, 10, [
      {
        type: 'background.style',
        mode: 'gradient',
        color: '#112233',
        endColor: '#334455',
        keys: [{ at: 1, property: 'firstColor', value: '#ff0000ff' }],
      },
    ]).after;
    if (local)
      doc.advancedContent.sourceStyles = [
        {
          id: 'scene',
          start: 0,
          end: 5,
          visualAnchor: [{ start: 0, end: 5, offset: 0, rate: 1 }],
          background: structuredClone(doc.advancedContent.background),
        },
      ];
    const root = local ? 'sourceStyles/@scene' : 'background';
    const prefix = local ? ['background'] : [];
    const stopRoot = root + (local ? '/background' : '') + '/gradient/stops/';
    function stops() {
      const items = inspectReviewObjects(doc);
      if (!Array.isArray(items)) throw Error('catalog');
      return items.filter((i) => i.id.startsWith(stopRoot)).map((i) => i.id);
    }
    function read(id: string) {
      const item = inspectReviewObjects(doc, id, 1, 10);
      if (Array.isArray(item)) throw Error('missing');
      return item.properties;
    }
    const [a, b] = stops();
    const edit = (
      id: string,
      action: 'update' | 'duplicate',
      path: string[],
      value: number | string
    ) => {
      doc.advancedContent = planReviewBatch(doc, 10, [
        { type: 'object.edit', action, id, changes: [{ action: 'set', path, value }] },
      ]).after;
    };
    expect(inspectReviewObjects(doc, a!)).toMatchObject({ actions: ['update', 'duplicate'] });
    edit(a!, 'duplicate', ['position'], 0.5);
    const middle = stops()[1]!;
    expect(inspectReviewObjects(doc, middle)).toMatchObject({
      actions: ['update', 'duplicate', 'delete'],
    });
    expect(stops()).toEqual([a, middle, b]);
    edit(a!, 'update', ['position'], 0.75);
    expect(stops()).toEqual([middle, a, b]);
    expect(read(middle)).toContainEqual(
      expect.objectContaining({
        path: ['color'],
        animation: 'keys',
        computed: '#ff0000ff',
        keyOwner: root,
      })
    );
    expect(read(a!)).toContainEqual(
      expect.objectContaining({ path: ['position'], min: 0, max: 1, current: 0.75 })
    );
    expect(read(b!)).toContainEqual(
      expect.objectContaining({
        path: ['midpoint'],
        min: 0.01,
        max: 0.99,
        active: false,
        reason: 'last-stop',
      })
    );
    expect(read(root)).toContainEqual(
      expect.objectContaining({
        path: [...prefix, 'gradient', 'repeat', 'span'],
        reason: 'repeat-disabled',
        min: 0.01,
        max: 1,
      })
    );
    edit(a!, 'update', ['position'], 0.5);
    expect(stops()).toEqual([middle, a, b]);
    expect(() => edit(a!, 'update', ['id'], 'other')).toThrow('protected-field');
    expect(() => edit(a!, 'update', ['midpoint'], 1.1)).toThrow('invalid-track');
    expect(() => edit(a!, 'update', ['extra'], 1)).toThrow('invalid-track');
    doc.advancedContent = planReviewBatch(doc, 10, [
      { type: 'object.edit', action: 'delete', id: middle },
    ]).after;
    expect(stops()).toEqual([a, b]);
    expect(() =>
      planReviewBatch(doc, 10, [{ type: 'object.edit', action: 'delete', id: a! }])
    ).toThrow('invalid-track');
    expect(read(a!)).toContainEqual(
      expect.objectContaining({ path: ['color'], animation: 'keys', computed: '#ff0000ff' })
    );
    edit(root, 'update', [...prefix, 'gradient', 'type'], 'radial');
    edit(root, 'update', [...prefix, 'gradient', 'radius', 'x'], 0.61);
    expect(read(root)).toContainEqual(
      expect.objectContaining({
        path: [...prefix, 'gradient', 'radius', 'x'],
        current: 0.61,
        min: 0.01,
        max: 1,
      })
    );
    edit(root, 'update', [...prefix, 'gradient', 'type'], 'conic');
    expect(read(root)).toContainEqual(
      expect.objectContaining({ path: [...prefix, 'gradient', 'startAngle'], animation: 'keys' })
    );
    expect(stops()).toEqual([a, b]);
    expect(read(a!)).toContainEqual(
      expect.objectContaining({ path: ['color'], animation: 'keys', computed: '#ff0000ff' })
    );
  }
);

it('projects omitted presentation controls, edits a single edge and respects inspector precedence', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const read = () => inspectReviewObjects(doc, 'presentation', 0, 2);
  const update = (fields: Record<string, number | boolean | string | GlTransitionSelection>) =>
    planReviewBatch(doc, 2, [
      {
        type: 'object.edit',
        action: 'update',
        id: 'presentation',
        changes: Object.entries(fields).map(([field, value]) => ({
          action: 'set',
          path: field.split('.'),
          value,
        })),
      },
    ]).after;
  expect(read()).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['introControl', 'mode'],
        current: 'none',
        values: ['none', 'fade', 'media'],
      }),
      expect.objectContaining({
        path: ['introControl', 'plain', 'duration'],
        current: 0.4,
        active: false,
        min: 0,
        max: 60,
        step: 0.1,
      }),
      expect.objectContaining({
        path: ['introTransition', 'type'],
        current: 'none',
        active: false,
      }),
    ]),
  });
  expect(doc.advancedContent.presentation).toBeUndefined();
  doc.advancedContent = update({
    'introControl.mode': 'fade',
    'introControl.plain.duration': 4,
    'introControl.plain.color': '#114477ff',
    'introControl.plain.audioFade': true,
  });
  expect(doc.advancedContent.presentation?.outroControl).toBeUndefined();
  expect(read()).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['introControl', 'plain', 'duration'],
        current: 4,
        computed: 2,
        active: true,
      }),
    ]),
  });
  expect(() => update({ 'fadeIn.duration': 0.5 })).toThrow(/introControl/);
  expect(() => update({ 'introControl.plain.duration': 61 })).toThrow();
  doc.advancedContent = update({ 'introControl.mode': 'none', 'outroControl.mode': 'fade' });
  expect(doc.advancedContent.presentation?.introControl?.plain).toMatchObject({
    duration: 4,
    color: '#114477ff',
    audioFade: true,
  });
  doc.advancedContent = update({ 'introControl.mode': 'fade', 'introControl.plain.duration': 0.7 });
  expect(doc.advancedContent.presentation?.introControl?.plain).toMatchObject({
    duration: 0.7,
    color: '#114477ff',
    audioFade: true,
  });
});

it('exposes and edits a retained image join with bounded timing', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const settings = createNeutralPresentationSettings();
  settings.intro = {
    mode: 'image',
    image: {
      ...createBookendImagePresentation(),
      duration: 1,
      width: 800,
      height: 450,
      assetId: 'project-asset:card',
    },
  };
  doc.advancedContent.presentation = settings;
  const update = (fields: Record<string, number | boolean | string | GlTransitionSelection>) =>
    planReviewBatch(doc, 2, [
      {
        type: 'object.edit',
        id: 'presentation',
        action: 'update',
        changes: Object.entries(fields).map(([field, value]) => ({
          action: 'set',
          path: field.split('.'),
          value,
        })),
      },
    ]).after;
  doc.advancedContent = update({
    'introTransition.type': 'fade-black',
    'introTransition.before': 3,
    'introTransition.after': 0.5,
    'introControl.media.enabled': true,
  });
  expect(inspectReviewObjects(doc, 'presentation', 0, 2)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['introTransition', 'before'],
        current: 3,
        computed: 1,
        step: 0.05,
        editorMax: 59.5,
      }),
      expect.objectContaining({
        path: ['intro', 'image', 'duration'],
        current: 1,
        min: 0.1,
        max: 60,
      }),
      expect.objectContaining({
        path: ['introControl', 'media', 'enabled'],
        current: true,
        active: true,
      }),
    ]),
  });
  expect(() => update({ 'introTransition.after': 58 })).toThrow();
  expect(() => update({ 'intro.image.assetId': 'project-asset:other' })).toThrow();
  const selection = createGlTransitionSelection('Accordion')!;
  doc.advancedContent = update({
    'introTransition.type': 'gl',
    'introTransition.selection': selection,
  });
  expect(inspectReviewObjects(doc, 'presentation', undefined, 10)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['introTransition', 'selection', 'values', 'pleats'],
        current: 4,
        min: 1,
        max: 12,
      }),
    ]),
  });
  expect(doc.advancedContent.presentation?.introTransition).toMatchObject({
    type: 'gl',
    selection,
    easing: 'LINEAR',
    before: 3,
    after: 0.5,
  });
  doc.advancedContent = update({ 'introTransition.type': 'dissolve' });
  expect(doc.advancedContent.presentation?.introTransition).toEqual({
    type: 'dissolve',
    before: 3,
    after: 0.5,
  });
  doc.advancedContent = update({ 'introTransition.type': 'none' });
  expect(doc.advancedContent.presentation?.introTransition).toBeUndefined();
  expect(() => update({ 'introTransition.color': '#ff0000ff' })).toThrow(/select-transition-type/);
  expect(() => update({ 'introTransition.before': 0.5 })).toThrow(/select-transition-type/);
  expect(doc.advancedContent.presentation?.introTransition).toBeUndefined();
  expect(doc.advancedContent.presentation?.intro.image?.assetId).toBe('project-asset:card');
});

it('reports effective fades on a short recording before a first edge gesture', () => {
  const settings = createNeutralPresentationSettings();
  settings.fadeIn = { enabled: true, duration: 3 };
  settings.fadeOut = { enabled: true, duration: 1 };
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: { ...createQuickEditAdvancedContent(), presentation: settings },
  };
  expect(inspectReviewObjects(doc, 'presentation', 0, 2)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['introControl', 'plain', 'duration'],
        current: 3,
        computed: 1.5,
      }),
      expect.objectContaining({
        path: ['outroControl', 'plain', 'duration'],
        current: 1,
        computed: 0.5,
      }),
    ]),
  });
});

it('moves graphics across occupied orders without changing addresses or losing keys', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const time = { timeDomain: 'result' as const, start: 0, end: 4 };
  doc.advancedContent = planReviewBatch(doc, 5, [
    { type: 'shape.create', ...time, keys: [{ property: 'x', at: 1, value: 0.2 }] },
    { type: 'title.create', ...time, text: 'Heading' },
    { type: 'shape.create', ...time },
  ]).after;
  const lane = doc.advancedContent.annotationEffects!;
  const first = lane.shapeClips![0]!;
  const last = lane.shapeClips![1]!;
  const id = 'annotationEffects/shapeClips/@' + first.id;
  const move = (value: number) =>
    planReviewBatch(doc, 5, [
      {
        type: 'object.edit',
        id,
        action: 'update',
        changes: [{ action: 'set', path: ['order'], value }],
      },
    ]).after;
  for (const invalid of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => move(invalid)).toThrow();
  const after = move(2);
  expect(after.annotationEffects).toMatchObject({
    shapeClips: [
      { ...last, order: 1 },
      { ...first, order: 2 },
    ],
    textClips: [{ ...lane.textClips![0], order: 0 }],
  });
  expect(first.order).toBe(0);
  doc.advancedContent = after;
  expect(inspectReviewObjects(doc, id)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({
        path: ['order'],
        current: 2,
        min: 0,
        step: 1,
        back: 0,
        front: 2,
        animation: 'none',
      }),
    ]),
  });
  expect(move(0)).toEqual({ ...after, annotationEffects: lane });
  const copy = planReviewBatch(doc, 5, [
    {
      type: 'object.edit',
      id,
      action: 'duplicate',
      changes: [{ action: 'set', path: ['order'], value: 0 }],
    },
  ]).after.annotationEffects!;
  expect(copy.shapeClips?.map((c) => c.order)).toEqual([0, 2, 3]);
  expect(copy.shapeClips![0]!.id).not.toBe(first.id);
  expect(copy.shapeClips![2]).toMatchObject({ ...first, order: 3 });
  doc.advancedContent = move(12);
  expect(move(1).annotationEffects).toMatchObject({
    shapeClips: [
      { ...first, order: 1 },
      { ...last, order: 12 },
    ],
    textClips: [{ order: 0 }],
  });
});

function spokenDocument() {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const cue = {
    id: 'cue',
    timeDomain: 'result' as const,
    start: 1,
    end: 3,
    text: 'One',
    revision: 2,
    timingRevision: 1,
  };
  const text = {
    version: 1,
    fragments: [
      {
        ...cue,
        showInVideo: true,
        originalText: 'One',
        alignment: 'word',
        words: [{ text: 'One', start: 1, end: 3 }],
      },
    ],
  } satisfies ReviewDocument['advancedContent']['text'];
  const voiceover = [
    {
      id: 'take',
      assetId: 'speech',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 2,
      muted: false,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      textSnapshot: {
        kind: 'microphone',
        textId: cue.id,
        text: cue.text,
        timeDomain: cue.timeDomain,
        start: 1,
        end: 3,
        revision: 2,
        timingRevision: 1,
      },
    },
  ] satisfies ReviewDocument['advancedContent']['audio']['voiceover'];
  return {
    ...doc,
    advancedContent: {
      ...doc.advancedContent,
      text,
      audio: { ...doc.advancedContent.audio, voiceover },
    },
  };
}

it('keeps narration revisions and word alignment consistent across edit paths', () => {
  const doc = spokenDocument();
  const id = 'text/fragments/@cue';
  const edit = { type: 'object.edit' as const, id, action: 'update' as const };
  const set = (name: string, value: string | number | boolean) => ({
    action: 'set' as const,
    path: [name],
    value,
  });
  const changes = [set('text', 'Two'), set('start', 2)];
  const expected = planReviewBatch(doc, 5, [
    {
      type: 'text.update',
      id: 'cue',
      text: 'Two',
      range: { timeDomain: 'result', start: 2, end: 3 },
    },
  ]).after;
  const after = planReviewBatch(doc, 5, [{ ...edit, changes }]).after;
  expect(after).toEqual(expected);
  expect(after.text?.fragments[0]?.words).toBeUndefined();
  expect(
    planReviewBatch(doc, 5, [
      {
        type: 'track.patch',
        changes: changes.map((c) => ({ ...c, path: ['text', 'fragments', 0, ...c.path] })),
      },
    ]).after
  ).toEqual(expected);
  const visibility = planReviewBatch(doc, 5, [
    { ...edit, changes: [set('showInVideo', false)] },
  ]).after;
  expect(visibility.text?.fragments[0]).toEqual({
    ...doc.advancedContent.text!.fragments[0],
    showInVideo: false,
  });
  const copy = planReviewBatch(doc, 5, [{ ...edit, action: 'duplicate', changes }]).after;
  expect(copy.text?.fragments[1]).toEqual({
    ...expected.text!.fragments[0],
    id: expect.any(String),
  });
  expect(copy.text?.fragments[0]).toEqual(doc.advancedContent.text!.fragments[0]);
});

it('protects narration provenance and accepted takes through leaf and parent edits', () => {
  const doc = spokenDocument();
  const id = 'audio/voiceover/@take';
  const clip = doc.advancedContent.audio.voiceover[0]!;
  const forged = { ...clip.textSnapshot, text: 'Other' };
  const changedId = { ...doc.advancedContent.text!.fragments[0], id: 'other' };
  expect(() =>
    planReviewBatch(doc, 5, [
      {
        type: 'track.patch',
        changes: [{ action: 'set', path: ['text', 'fragments'], value: [changedId] }],
      },
    ])
  ).toThrow('protected-field');
  const edit = { type: 'object.edit' as const, id, action: 'update' as const };
  for (const [target, path, value] of [
    [id, ['textSnapshot', 'text'], 'Other'],
    ['text/fragments/@cue', ['revision'], 4],
    ['text/fragments/@cue', ['originalText'], 'Other'],
  ] as const) {
    expect(() =>
      planReviewBatch(doc, 5, [
        { ...edit, id: target, changes: [{ action: 'set', path: [...path], value }] },
      ])
    ).toThrow('protected-field');
  }
  expect(() =>
    planReviewBatch(doc, 5, [
      {
        type: 'track.patch',
        changes: [
          {
            action: 'set',
            path: ['audio', 'voiceover'],
            value: [{ ...clip, textSnapshot: forged }],
          },
        ],
      },
    ])
  ).toThrow('protected-field');
  for (const [target, path] of [
    [id, ['textSnapshot', 'start']],
    ['text/fragments/@cue', ['revision']],
    ['text', ['version']],
  ] as const) {
    expect(inspectReviewObjects(doc, target)).toMatchObject({
      properties: expect.arrayContaining([
        expect.objectContaining({ path, write: 'protected', animation: 'none' }),
      ]),
    });
  }
  expect(
    planReviewBatch(doc, 5, [{ ...edit, action: 'duplicate' }]).after.audio.voiceover[1]
      ?.textSnapshot
  ).toEqual(clip.textSnapshot);
});

it('protects accepted snapshots in the music list and preserves them on duplication', () => {
  const doc = spokenDocument();
  const take = doc.advancedContent.audio.voiceover[0]!;
  const music = { ...take, id: 'song' };
  const forged = { ...music, textSnapshot: { ...music.textSnapshot, text: 'Other' } };
  expect(() =>
    planReviewBatch(doc, 5, [
      {
        type: 'track.patch',
        changes: [{ action: 'insert', path: ['audio', 'music'], value: forged }],
      },
    ])
  ).toThrow('protected-field');
  const source: ReviewDocument = doc;
  source.advancedContent.audio.music = [music];
  const id = 'audio/music/@song';
  const edit = { type: 'object.edit' as const, id };
  const path = ['textSnapshot', 'text'];
  expect(inspectReviewObjects(source, id)).toMatchObject({
    properties: expect.arrayContaining([expect.objectContaining({ path, write: 'protected' })]),
  });
  expect(() =>
    planReviewBatch(source, 5, [
      { ...edit, action: 'update', changes: [{ action: 'set', path, value: 'Other' }] },
    ])
  ).toThrow('protected-field');
  expect(
    planReviewBatch(source, 5, [{ ...edit, action: 'duplicate' }]).after.audio.music[1]
      ?.textSnapshot
  ).toEqual(take.textSnapshot);
});

it('reanchors an addressed camera move to the visible result without changing its keys', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 100, [
    { type: 'spatial.create', start: 34.73, end: 35.54, timeDomain: 'result', preset: 'return' },
  ]).after;
  const camera = doc.advancedContent.zoom.regions[0]!;
  camera.visualAnchor = [{ start: 86.48, end: 87.29, rate: 1, offset: 0 }];
  doc.edits = [
    { kind: 'cut', id: 'cut', start: 0, end: 51.75, requestedStart: 0, requestedEnd: 51.75 },
  ];
  const id = 'zoom/regions/@' + camera.id;
  const move = { type: 'object.edit' as const, id, action: 'update' as const };
  const change = { action: 'set' as const, path: ['start'], value: 33.52 };
  const moved = planReviewBatch(doc, 100, [{ ...move, changes: [change] }]).after;
  const next = moved.zoom.regions[0]!;
  expect(next.visualAnchor?.[0]?.start).toBeCloseTo(85.27, 8);
  expect(next.visualAnchor?.[0]?.end).toBeCloseTo(87.29, 8);
  expect(next.keys).toEqual(camera.keys);
  expect(camera.visualAnchor[0]!.start).toBe(86.48);
  const bind = (value: string) => ({
    ...move,
    changes: [{ action: 'set' as const, path: ['binding'], value }],
  });
  expect(inspectReviewObjects(doc, id, 34, 100)).toMatchObject({
    properties: expect.arrayContaining([
      expect.objectContaining({ path: ['binding'], current: 'recording' }),
    ]),
  });
  const fixed = planReviewBatch(doc, 100, [bind('timeline')]).after;
  const region = fixed.zoom.regions[0]!;
  expect(region).toMatchObject({
    binding: 'timeline',
    start: expect.closeTo(34.73, 7),
    end: expect.closeTo(35.54, 7),
  });
  expect(region.visualAnchor).toBeUndefined();
  expect(region.keys).toEqual(camera.keys);
  const restored = planReviewBatch({ ...doc, advancedContent: fixed }, 100, [
    bind('recording'),
  ]).after;
  expect(restored.zoom.regions[0]?.visualAnchor?.[0]?.start).toBeCloseTo(86.48, 7);
  expect(inspectReviewObjects({ ...doc, advancedContent: moved }, id, 34, 100)).toMatchObject({
    resultSlices: [{ start: expect.closeTo(33.52, 8), end: expect.closeTo(35.54, 8) }],
  });
  const track = planReviewBatch(doc, 100, [
    { type: 'track.patch', changes: [{ ...change, path: ['zoom', 'regions', 0, 'start'] }] },
  ]).after;
  expect(track.zoom).toEqual(moved.zoom);
  expect(() =>
    planReviewBatch(doc, 100, [{ ...move, changes: [{ ...change, path: ['end'], value: 49 }] }])
  ).toThrow('invalid-range');
  const changed = planReviewBatch(doc, 100, [
    { ...move, changes: [{ ...change, path: ['perspective', 'rotateZ'], value: 2 }] },
  ]).after;
  expect(changed.zoom.regions[0]!.visualAnchor).toEqual(camera.visualAnchor);
});

it('respects explicit track edges equal to stored camera times after a cut', () => {
  const doc: ReviewDocument = {
    edits: [{ kind: 'cut', id: 'cut', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 }],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent = planReviewBatch(doc, 12, [
    { type: 'spatial.create', start: 6, end: 8, timeDomain: 'result', preset: 'return' },
  ]).after;
  const camera = doc.advancedContent.zoom.regions[0]!;
  camera.visualAnchor = [{ start: 6, end: 8, rate: 1, offset: 0 }];
  const path = ['zoom', 'regions', 0];
  const id = 'zoom/regions/@' + camera.id;
  const replace = (start: number) =>
    patchTrackContent(
      doc.advancedContent,
      [{ action: 'set', path, value: { ...camera, start, followCursor: true } }],
      undefined,
      { duration: 12, edits: doc.edits }
    );
  expect(replace(6).zoom.regions[0]?.visualAnchor).toEqual(camera.visualAnchor);
  expect(inspectReviewObjects({ ...doc, advancedContent: replace(5) }, id, 6, 12)).toMatchObject({
    resultSlices: [{ start: 5, end: 8 }],
  });
  for (const [target, value] of [
    [path, { ...camera, start: 5 }],
    [['zoom', 'regions'], [{ ...camera, start: 5 }]],
    [['zoom'], { ...doc.advancedContent.zoom, regions: [{ ...camera, start: 5 }] }],
  ] as const) {
    const changed = patchTrackContent(
      doc.advancedContent,
      [
        { action: 'set', path: [...target], value },
        { action: 'set', path: [...path, 'start'], value: 5.5 },
      ],
      undefined,
      { duration: 12, edits: doc.edits }
    );
    expect(inspectReviewObjects({ ...doc, advancedContent: changed }, id, 6, 12)).toMatchObject({
      resultSlices: [{ start: 5.5, end: 8 }],
    });
  }
  for (const start of [5, 6]) {
    const operations = [
      [{ action: 'merge' as const, path, value: { start, end: 8 } }],
      [
        { action: 'set' as const, path: [...path, 'start'], value: start },
        { action: 'set' as const, path: ['zoom', 'regions', '@' + camera.id, 'end'], value: 8 },
      ],
    ];
    for (const changes of operations) {
      const result = planReviewBatch(doc, 12, [{ type: 'track.patch', changes }]).after;
      expect(inspectReviewObjects({ ...doc, advancedContent: result }, id, 6, 12)).toMatchObject({
        resultSlices: [{ start, end: 8 }],
      });
    }
  }
});

it('switches held speech between timeline and recording via object and track changes', () => {
  const doc = heldVoiceDocument();
  const id = 'audio/voiceover/@voice';
  const after = planReviewBatch(doc, 14, [
    {
      type: 'object.edit',
      action: 'update',
      id,
      changes: [{ action: 'set', path: ['binding'], value: 'timeline' }],
    },
  ]).after;
  const clip = after.audio.voiceover[0]!;
  expect(clip).toMatchObject({
    binding: 'timeline',
    timelineStart: 4,
    duration: 6,
    sourceOffset: 0.25,
  });
  expect(clip.freezePlacement).toBeUndefined();
  const result = planReviewBatch({ ...doc, advancedContent: after }, 14, [
    {
      type: 'track.patch',
      changes: [
        { action: 'set', path: ['audio', 'voiceover', '@voice', 'binding'], value: 'recording' },
      ],
    },
  ]).after.audio.voiceover[0]!;
  expect(result.freezePlacement).toEqual(doc.advancedContent.audio.voiceover[0]!.freezePlacement);
  expect(result.binding).toBe('recording');
});

it('distinguishes implicit start, explicit equal start and a recording binding retry after a cut', () => {
  const doc = heldVoiceDocument();
  doc.edits = [{ kind: 'cut', id: 'splice', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 }];
  const audio = doc.advancedContent.audio;
  audio.voiceoverSegments = buildReviewTimeMap(14, doc.edits);
  const clip = audio.voiceover[0]!;
  delete clip.timeDomain;
  delete clip.freezePlacement;
  clip.timelineStart = 5;
  clip.duration = 2;
  clip.sourceAnchor = [{ start: 5, end: 7, offset: 0, duration: 2 }];
  const id = 'audio/voiceover/@voice';
  const update = (binding: string, explicit: boolean, track: boolean) => {
    const changes = [
      { action: 'set' as const, path: ['binding'], value: binding },
      ...(explicit ? [{ action: 'set' as const, path: ['timelineStart'], value: 5 }] : []),
    ];
    return planReviewBatch(doc, 14, [
      track
        ? {
            type: 'track.patch',
            changes: changes.map((c) => ({ ...c, path: [...id.split('/'), ...c.path] })),
          }
        : { type: 'object.edit', action: 'update', id, changes },
    ]).after.audio.voiceover[0]!;
  };
  for (const track of [false, true]) {
    expect(update('timeline', false, track).timelineStart).toBe(3);
    expect(update('timeline', true, track).timelineStart).toBe(5);
    expect(update('recording', false, track).sourceAnchor).toEqual(clip.sourceAnchor);
  }
});

it.each(['shapeClips', 'textClips'] as const)(
  'switches %s between visible timeline and source after a cut',
  (lane) => {
    const doc: ReviewDocument = {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    };
    const time = { timeDomain: 'result' as const, start: 5, end: 8 };
    doc.advancedContent = planReviewBatch(doc, 12, [
      { type: 'shape.create', ...time, keys: [{ property: 'x', at: 1, value: 0.2 }] },
      { type: 'title.create', ...time, text: 'Heading' },
    ]).after;
    const clip = doc.advancedContent.annotationEffects![lane]![0]!;
    clip.visualAnchor = [{ start: 5, end: 8, rate: 1, offset: 0 }];
    doc.edits = [{ kind: 'cut', id: 'cut', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 }];
    const id = 'annotationEffects/' + lane + '/@' + clip.id;
    expect(inspectReviewObjects(doc, id, 4, 12)).toMatchObject({
      resultSlices: [{ start: 3, end: 6 }],
      properties: expect.arrayContaining([
        expect.objectContaining({ path: ['binding'], current: 'recording' }),
      ]),
    });
    const bind = { action: 'set' as const, path: ['binding'], value: 'timeline' };
    const edit = { type: 'object.edit' as const, id, action: 'update' as const };
    const fixed = planReviewBatch(doc, 12, [{ ...edit, changes: [bind] }]).after;
    const anchored = fixed.annotationEffects![lane]![0]!;
    expect(anchored).toMatchObject({ binding: 'timeline', start: 3, end: 6 });
    expect(anchored.visualAnchor).toBeUndefined();
    if ('keys' in clip) expect(fixed.annotationEffects?.shapeClips?.[0]?.keys).toEqual(clip.keys);
    const restored = planReviewBatch({ ...doc, advancedContent: fixed }, 12, [
      { ...edit, changes: [{ ...bind, value: 'recording' }] },
    ]).after;
    expect(restored.annotationEffects![lane]![0]!.visualAnchor).toEqual(clip.visualAnchor);
    const track = {
      type: 'track.patch' as const,
      changes: [{ ...bind, path: ['annotationEffects', lane, 0, 'binding'] }],
    };
    expect(planReviewBatch(doc, 12, [track]).after.annotationEffects![lane]).toEqual(
      fixed.annotationEffects![lane]
    );
    expect(() =>
      planReviewBatch(doc, 12, [
        { ...edit, changes: [bind, { action: 'set', path: ['end'], value: 11 }] },
      ])
    ).toThrow();
  }
);
