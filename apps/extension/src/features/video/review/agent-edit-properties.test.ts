import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { inspectReviewObjects, planObjectEdit } from './agent-objects';
import { SpeedRamp } from './speed-ramp';
import { planExistingEdit } from './track-editing';
import { createGlTransitionSelection } from '../project/transition/gl-catalog';
import type { ReviewDocument, ReviewEdit } from './types';

const range = { id: 'join', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
const id = 'edits/@join';
function documentWith(edit: ReviewEdit): ReviewDocument {
  return {
    edits: [edit],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
}
function check(edit: ReviewEdit, ...fields: object[]) {
  expect(inspectReviewObjects(documentWith(edit), id, undefined, 10)).toMatchObject({
    properties: expect.arrayContaining(fields.map((field) => expect.objectContaining(field))),
  });
}
it('offers a whole join on a plain cut and reports the active portion bounds', () => {
  check(
    { ...range, kind: 'cut' },
    {
      path: ['transition'],
      current: null,
      initial: { type: 'dissolve', before: 0.25, after: 0.25 },
    },
    { path: ['requestedStart'], unit: 'seconds', max: 10 }
  );
  check(
    { ...range, kind: 'cut', transition: { type: 'fade-black', before: 0.4, after: 1 } },
    { path: ['transition', 'before'], max: 59, step: 0.05, unit: 'seconds' },
    { path: ['transition', 'scope'], current: 'scene', values: ['scene', 'video'] },
    { path: ['transition', 'color'], current: '#000000ff', format: '#RRGGBBff' }
  );
});
it('restores scene scope with either update command without accepting extra fields', () => {
  for (const edit of [
    {
      ...range,
      kind: 'cut',
      transition: { type: 'dissolve', before: 0.2, after: 0.2, scope: 'video' },
    },
    { ...range, kind: 'transition', split: 3, effect: { type: 'dissolve', scope: 'video' } },
  ] as const) {
    const doc = documentWith(edit);
    const key = edit.kind === 'cut' ? 'transition' : 'effect';
    const changes = [{ action: 'set' as const, path: [key, 'scope'], value: 'scene' }];
    for (const operation of [
      planExistingEdit(doc, 10, { kind: 'update', id: edit.id, changes }).operation,
      planObjectEdit(doc, 10, { kind: 'object', action: 'update', id, changes }).operation,
    ]) {
      expect(operation).toMatchObject({ before: edit, after: { [key]: { type: 'dissolve' } } });
      expect(operation).not.toHaveProperty(['after', key, 'scope']);
    }
    for (const change of [
      { path: [key, 'scope'], value: 'invalid' },
      { path: [key, 'extra'], value: 1 },
    ])
      expect(() =>
        planExistingEdit(doc, 10, {
          kind: 'update',
          id: edit.id,
          changes: [...changes, { action: 'set', ...change }],
        })
      ).toThrow();
  }
});
it('describes the standalone split and the pinned shader controls at their actual paths', () => {
  const selection = createGlTransitionSelection('Accordion')!;
  const edit = {
    ...range,
    kind: 'transition',
    split: 3,
    effect: { type: 'gl', selection, easing: 'LINEAR' },
  } as const;
  check(
    edit,
    { path: ['split'], min: 2.01, max: 3.99, unit: 'seconds' },
    { path: ['effect', 'selection'], catalog: 'transitions' },
    {
      path: ['effect', 'selection', 'values', 'pleats'],
      current: 4,
      min: 1,
      max: 12,
      step: 1,
      initial: 4,
    },
    { path: ['effect', 'selection', 'values', 'direction.x'], current: -1 },
    { path: ['effect', 'easing'], values: ['LINEAR', 'EASE_IN_OUT'] }
  );
  const update = (value: number) =>
    planObjectEdit(documentWith(edit), 10, {
      kind: 'object',
      id,
      action: 'update',
      changes: [{ action: 'set', path: ['effect', 'selection', 'values', 'pleats'], value }],
    });
  expect(update(8).operation).toMatchObject({
    after: { effect: { selection: { values: { pleats: 8 } } } },
  });
  expect(() => update(13)).toThrow();
});
it('shows default ripple switches and speed audio options', () => {
  check(
    {
      ...range,
      kind: 'freeze',
      end: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
    { path: ['shiftAudio'], current: true },
    { path: ['shiftCamera'], current: true },
    { path: ['duration'], min: 0, exclusiveMin: true, max: 600 }
  );
  check(
    { ...range, kind: 'speed', audio: 'mute', rate: 2 },
    { path: ['audio'], values: ['speed', 'mute'] }
  );
});

it('advertises the authored duration and rejects attempts to write the computed rate', () => {
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 4, curve: 'smooth', inSeconds: 0.25, outSeconds: 0.25 },
    { mode: 'duration', duration: 1 }
  );
  const speed = {
    ...range,
    kind: 'speed' as const,
    audio: 'speed' as const,
    rate: motion.profile.rate,
    ramp: motion.store(),
  };
  check(
    speed,
    { path: ['ramp', 'duration'], current: 1, unit: 'seconds' },
    { path: ['rate'], write: 'protected', reason: 'computed' }
  );
  const document = documentWith(speed);
  const patch = (path: string[], value: string | number) =>
    planObjectEdit(document, 10, {
      kind: 'object',
      id,
      action: 'update',
      changes: [{ action: 'set', path, value }],
    });
  expect(() => patch(['rate'], 2)).toThrow('invalid-speed-goal');
  expect(() => patch(['ramp', 'curve'], 'arbitrary')).toThrow('invalid-speed-ramp');
  const { operation } = patch(['ramp', 'mode'], 'speed');
  expect(operation).toMatchObject({
    target: 'edit',
    before: speed,
    after: { ...speed, ramp: { ...speed.ramp, mode: 'speed' } },
  });
  expect(document.edits[0]).toEqual(speed);
});
