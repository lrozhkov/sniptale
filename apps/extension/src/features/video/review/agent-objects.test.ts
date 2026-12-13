import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { inspectReviewObjects, planObjectEdit } from './agent-objects';
import type { ReviewDocument } from './types';

it('separates recorded action and signal references and protects their identity', () => {
  const doc: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  doc.advancedContent.actionAudio = (['action', 'signal'] as const).map((kind) => ({
    ref: { kind, id: 'a/b~c' },
    volume: 1,
    offset: 0,
    enabled: true,
    presetId: 'mouse-classic-v1',
  }));
  const id = 'actionAudio/#signal:a~1b~0c';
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
