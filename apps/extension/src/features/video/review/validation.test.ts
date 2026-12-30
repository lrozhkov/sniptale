import {
  CANONICAL_REVIEW_EDIT_FLAGS,
  equalAdvancedContentValue,
  replayReviewHistory,
} from './document';
import { expect, it, vi } from 'vitest';
import {
  getAdmittedReviewOperation,
  isAdmittedImmutableReviewValue,
  parseReviewAnnotation,
  parseReviewDocumentBaseline,
  parseReviewOperation,
  reviewOperationEncodedBytes,
  parseReviewSource,
  sameReviewVideoContainer,
} from './validation';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { createCanvasComment } from './comments';
import { readSpeedRamps } from './speed-ramp-storage';
import { createReviewPrivacy } from './annotation-effects/shape';

const source = { duration: 10, width: 100, height: 50, mimeType: 'video/webm', size: 1000 };
const annotation = { id: 'a', text: 'Comment', anchor: { kind: 'point', time: 1 } };

it('accepts only finite media and source-time coordinates', () => {
  expect(parseReviewSource(source)).toEqual(source);
  for (const patch of [
    { duration: Infinity },
    { duration: 0 },
    { width: 0.5 },
    { height: -1 },
    { mimeType: 'text/html' },
    { size: NaN },
  ]) {
    expect(parseReviewSource({ ...source, ...patch })).toBeNull();
  }
  for (const time of [-1, Infinity, NaN, 11])
    expect(
      parseReviewAnnotation({ ...annotation, anchor: { kind: 'point', time } }, 10)
    ).toBeNull();
  expect(parseReviewAnnotation({ ...annotation, text: '' }, 10)).toBeNull();
  expect(parseReviewAnnotation({ ...annotation, text: '' }, 10, true)?.text).toBe('');
  expect(parseReviewAnnotation({ ...annotation, text: 'x'.repeat(100_001) }, 10, true)).toBeNull();
});

it('preserves normalized rectangles on moments and intervals, rejects outside coordinates', () => {
  const region = { x: 0.2, y: 0.3, width: 0.4, height: 0.5 };
  expect(parseReviewAnnotation({ ...annotation, region }, 10)?.region).toEqual(region);
  for (const patch of [{ x: -1 }, { width: 0 }, { y: 0.8 }, { height: Infinity }]) {
    expect(
      parseReviewAnnotation({ ...annotation, region: { ...region, ...patch } }, 10)
    ).toBeNull();
  }
  expect(
    parseReviewAnnotation(
      { ...annotation, anchor: { kind: 'range', start: 1, end: 2 }, region },
      10
    )
  ).toMatchObject({ region });
  expect(
    parseReviewAnnotation({ ...annotation, anchor: { kind: 'range', start: 2, end: 2 } }, 10)
  ).toBeNull();
});

it('parses typed telemetry references and operations without retaining unrelated boundary fields', () => {
  const value = {
    ...annotation,
    telemetryRef: { kind: 'action', id: 'click:1' },
    untrusted: 'discard',
  };
  expect(parseReviewAnnotation(value, 10)).toEqual({
    ...annotation,
    telemetryRef: value.telemetryRef,
  });
  expect(
    parseReviewAnnotation({ ...value, telemetryRef: { kind: 'detected-object', id: 'a' } }, 10)
  ).toBeNull();
  expect(
    parseReviewOperation({ id: 'op', at: 1, target: 'annotation', before: null, after: value }, 10)
      ?.target
  ).toBe('annotation');
  for (const raw of [
    null,
    {},
    { id: 'op', at: 1, target: 'annotation', before: null, after: null },
  ]) {
    expect(parseReviewOperation(raw, 10)).toBeNull();
  }
});

it('validates effective and requested edit intervals and admitted speed/audio choices', () => {
  const edit = {
    id: 'e',
    kind: 'speed',
    start: 2,
    end: 4,
    requestedStart: 1.8,
    requestedEnd: 4.2,
    rate: 2,
    audio: 'speed',
  };
  const op = { id: 'op', at: 1, target: 'edit', before: null, after: edit };
  expect(parseReviewOperation(op, 10)?.target).toBe('edit');
  for (const patch of [
    { rate: 0 },
    { audio: 'drop-packets' },
    { end: 1 },
    { requestedEnd: 11 },
    { kind: 'unknown' },
  ]) {
    expect(parseReviewOperation({ ...op, after: { ...edit, ...patch } }, 10)).toBeNull();
  }
});

it('parses canvas comment operations and rejects unbounded or malformed overlay values', () => {
  const comment = createCanvasComment({ id: 'c1', at: 2 });
  const op = { id: 'op9', at: 3, target: 'canvasComment', before: null, after: comment };
  expect(parseReviewOperation(op, 10)).toEqual(op);
  expect(
    parseReviewOperation(
      { id: 'op9', at: 3, target: 'canvasComment', before: comment, after: null },
      10
    )?.target
  ).toBe('canvasComment');
  for (const patch of [
    { position: { x: 1.1, y: 0.5 } },
    { position: { x: 0.5, y: -0.1 } },
    { attachment: 'frame' },
    { visible: 'yes' },
    { start: 4, end: 2 },
    { start: 11 },
    { end: -1 },
  ]) {
    const value = typeof patch === 'object' ? { ...comment, ...patch } : comment;
    expect(
      parseReviewOperation(
        { id: 'op9', at: 3, target: 'canvasComment', before: null, after: value },
        10
      )
    ).toBeNull();
  }
  expect(
    parseReviewOperation(
      {
        id: 'op9',
        at: 3,
        target: 'canvasComment',
        before: null,
        after: { ...comment, style: { ...comment.style, fillPaint: 'red' } },
      },
      10
    )
  ).toBeNull();
  expect(
    parseReviewOperation(
      {
        id: 'op9',
        at: 3,
        target: 'canvasComment',
        before: null,
        after: { ...comment, style: { ...comment.style, radius: 65 } },
      },
      10
    )
  ).toBeNull();
});

it('round-trips linked overlays: annotation link and placement survive parsing', () => {
  const linked = {
    ...createCanvasComment({ id: 'c1', at: 2, annotationId: 'a1', placement: 'below' as const }),
    text: '',
  };
  const op = { id: 'op9', at: 3, target: 'canvasComment', before: null, after: linked };
  expect(parseReviewOperation(op, 10)).toEqual(op);
  const legacy = { ...createCanvasComment({ id: 'c2', at: 2 }) };
  const legacyOp = { id: 'op10', at: 3, target: 'canvasComment', before: null, after: legacy };
  expect(parseReviewOperation(legacyOp, 10)).toEqual(legacyOp);
  const parsedLegacy = parseReviewOperation(legacyOp, 10);
  expect(parsedLegacy?.target).toBe('canvasComment');
  if (parsedLegacy?.target === 'canvasComment') {
    expect('annotationId' in ((parsedLegacy.after ?? {}) as Record<string, unknown>)).toBe(false);
  }
  for (const patch of [{ annotationId: 42 }, { placement: 'side' }]) {
    expect(
      parseReviewOperation(
        { id: 'op9', at: 3, target: 'canvasComment', before: null, after: { ...linked, ...patch } },
        10
      )
    ).toBeNull();
  }
});

it('roundtrips custom comment typography and rejects malformed geometry before persistence', () => {
  const comment = createCanvasComment({ id: 'styled', at: 1 });
  comment.style = { ...comment.style, width: 320, fontSize: 18, padding: 12 };
  const operation = { id: 'style', at: 1, target: 'canvasComment', before: null, after: comment };
  expect(parseReviewOperation(JSON.parse(JSON.stringify(operation)), 10)).toEqual(operation);
  for (const patch of [
    { width: 79 },
    { width: 641 },
    { fontSize: 0 },
    { fontSize: 49 },
    { padding: -1 },
    { padding: 33 },
    { width: '320' },
  ]) {
    expect(
      parseReviewOperation(
        { ...operation, after: { ...comment, style: { ...comment.style, ...patch } } },
        10
      )
    ).toBeNull();
  }
});

it('round-trips the focus anchor policy and rejects malformed policy values', () => {
  const operation = {
    id: 'cut-focus',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    preserveFocusAnchors: true,
  };
  expect(parseReviewOperation(operation, 12)).toEqual(operation);
  expect(parseReviewOperation({ ...operation, preserveUnderCuts: true }, 12)).toEqual({
    ...operation,
    preserveUnderCuts: true,
  });
  expect(parseReviewOperation({ ...operation, preserveUnderCuts: false }, 12)).toBeNull();
  expect(
    parseReviewOperation(
      { ...operation, preserveFocusAnchors: undefined, preserveUnderCuts: true },
      12
    )
  ).toBeNull();
  for (const invalid of [false, 'true', 1, null])
    expect(parseReviewOperation({ ...operation, preserveFocusAnchors: invalid }, 12)).toBeNull();
});

it('preserves the voiceover anchor policy and rejects invalid policy values', () => {
  const operation = {
    id: 'voice-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    preserveVoiceoverAnchors: true,
  };
  expect(parseReviewOperation(operation, 12)).toEqual(operation);
  const normalized = { ...operation, normalizeVoiceoverTempo: true };
  expect(parseReviewOperation(normalized, 12)).toEqual(normalized);
  for (const invalid of [false, 'true', 1, null])
    expect(
      parseReviewOperation({ ...normalized, normalizeVoiceoverTempo: invalid }, 12)
    ).toBeNull();
  expect(
    parseReviewOperation({ ...normalized, preserveVoiceoverAnchors: undefined }, 12)
  ).toBeNull();
  for (const invalid of [false, 'true', null])
    expect(
      parseReviewOperation({ ...operation, preserveVoiceoverAnchors: invalid }, 12)
    ).toBeNull();
});

it('roundtrips per-cut transition intent while keeping legacy cuts unchanged', () => {
  const cut = { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
  const operation = { id: 'op', at: 1, target: 'edit', before: null, after: cut };
  expect(parseReviewOperation(operation, source.duration)).toMatchObject({
    target: 'edit',
    after: cut,
  });
  for (const type of ['dissolve', 'fade-black']) {
    const after = { ...cut, transition: { type, before: 0.3, after: 0.7 } };
    expect(parseReviewOperation({ ...operation, after }, source.duration)).toMatchObject({
      target: 'edit',
      after,
    });
    expect(
      parseReviewOperation({ ...operation, before: after, after: null }, source.duration)
    ).toMatchObject({
      target: 'edit',
      before: after,
    });
  }
});

it('rejects malformed cut transitions without silently dropping authored settings', () => {
  const cut = { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
  const operation = { id: 'op', at: 1, target: 'edit', before: null };
  for (const transition of [
    null,
    'dissolve',
    {},
    { type: 'unknown', before: 0.5, after: 0.5 },
    { type: 'dissolve', before: -1, after: 1 },
    { type: 'dissolve', before: NaN, after: 1 },
    { type: 'dissolve', before: 1, after: Infinity },
    { type: 'dissolve', before: '1', after: 1 },
    { type: 'dissolve', before: 0, after: 0 },
    { type: 'dissolve', before: 30, after: 30.001 },
  ])
    expect(
      parseReviewOperation({ ...operation, after: { ...cut, transition } }, source.duration)
    ).toBeNull();
  for (const before of [0, 60]) {
    const after = { ...cut, transition: { type: 'dissolve', before, after: 60 - before } };
    expect(parseReviewOperation({ ...operation, after }, source.duration)).toMatchObject({
      target: 'edit',
      after,
    });
  }
});

it('preserves custom cut colors in history and rejects nonopaque or malformed colors', () => {
  const cut = { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
  const transition = { type: 'fade-black', before: 0.5, after: 0.5 };
  const operation = { id: 'op', at: 1, target: 'edit', before: { ...cut, transition } };
  for (const color of ['#12abEF', '#123456ff']) {
    const after = { ...cut, transition: { ...transition, color } };
    const parsed = parseReviewOperation({ ...operation, after }, source.duration);
    expect(parsed).toMatchObject({ target: 'edit', before: operation.before, after });
  }
  for (const color of ['red', '#12345600', '#xyzxyz', '', null, 12]) {
    expect(
      parseReviewOperation(
        { ...operation, after: { ...cut, transition: { ...transition, color } } },
        source.duration
      )
    ).toBeNull();
  }
});

it('admits bounded source master gain operations without retaining extension fields', () => {
  const value = {
    id: 'gain',
    at: 1,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: true, volume: 0.5 },
  };
  expect(
    parseReviewOperation(
      { ...value, after: { ...value.after, assetId: 'untrusted', ranges: [] } },
      10
    )
  ).toEqual(value);
  for (const invalid of [
    null,
    [],
    {},
    { volume: 1 },
    { muted: true },
    { muted: 'true', volume: 1 },
    { muted: true, volume: '1' },
    ...[-1, 2.1, NaN, Infinity].map((volume) => ({ muted: true, volume })),
  ]) {
    expect(parseReviewOperation({ ...value, before: invalid }, 10)).toBeNull();
    expect(parseReviewOperation({ ...value, after: invalid }, 10)).toBeNull();
  }
  for (const volume of [0, 2])
    expect(parseReviewOperation({ ...value, after: { muted: true, volume } }, 10)).toMatchObject({
      after: { muted: true, volume },
    });
});

it('retains admitted composition transitions on cut operations and refuses malformed settings', () => {
  const cut = { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
  const operation = { id: 'operation', at: 1, target: 'edit', before: null, after: cut };
  expect(parseReviewOperation(operation, 10)).toMatchObject({ after: cut });
  for (const type of ['dissolve', 'fade-black']) {
    const transition = { type, before: 0.2, after: 0.3, color: '#123456' };
    expect(parseReviewOperation({ ...operation, after: { ...cut, transition } }, 10)).toMatchObject(
      { after: { ...cut, transition } }
    );
  }
  for (const transition of [
    null,
    { type: 'dissolve', before: 0, after: 0 },
    { type: 'fade-black', before: 0.2, after: 0.3, color: '#12345680' },
  ]) {
    expect(parseReviewOperation({ ...operation, after: { ...cut, transition } }, 10)).toBeNull();
  }
});

it('retains baseline cut joins and refuses a malformed join without dropping valid edits', () => {
  const cut = { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 };
  const transition = { type: 'dissolve', before: 0.2, after: 0.3 };
  const baseline = {
    annotations: [annotation],
    edits: [{ ...cut, transition }],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const retained = structuredClone(baseline);
  expect(parseReviewDocumentBaseline(baseline, 10)).toEqual(baseline);
  const malformed = {
    ...cut,
    id: 'broken',
    start: 6,
    end: 7,
    transition: { ...transition, before: -1 },
  };
  expect(
    parseReviewDocumentBaseline({ ...baseline, edits: [...baseline.edits, malformed] }, 10)
  ).toBeNull();
  expect(baseline).toEqual(retained);
});

it('associates decoder codec parameters with the same validated video container', () => {
  expect(sameReviewVideoContainer('video/webm; codecs="vp8, opus"', 'video/webm')).toBe(true);
  expect(sameReviewVideoContainer('video/mp4; codecs="avc1"', 'video/webm')).toBe(false);
  expect(sameReviewVideoContainer('image/png', 'image/png')).toBe(false);
  expect(sameReviewVideoContainer('video/webm\r\nX: injected', 'video/webm')).toBe(false);
});

it('reuses detached immutable operation admission only for the same duration', () => {
  const raw = { id: 'cached', at: 1, target: 'annotation', before: null, after: annotation };
  const parsed = parseReviewOperation(raw, 10);
  expect(parsed).not.toBeNull();
  expect(parseReviewOperation(parsed, 10)).toBe(parsed);
  expect(parseReviewOperation(parsed, 0.5)).toBeNull();
  expect(parseReviewOperation(parsed, 20)).toEqual(parsed);
  expect(parseReviewOperation(parsed, 20)).not.toBe(parsed);
  expect(Object.isFrozen(raw)).toBe(false);
  expect(Object.isFrozen(raw.after)).toBe(false);
  if (parsed?.target !== 'annotation' || !parsed.after) throw new Error('Invalid proof');
  expect(() => {
    parsed.after!.text = 'changed';
  }).toThrow();
  expect(Object.isFrozen(parsed.after.anchor)).toBe(true);
  raw.after = { ...annotation, text: 'external update' };
  expect(parseReviewOperation(raw, 10)).toMatchObject({ after: { text: 'external update' } });
  expect(parsed.after.text).toBe('Comment');
});

it('keeps byte accounting exact for Unicode and never caches mutable caller operations', () => {
  const raw = {
    id: 'bytes',
    at: 1,
    target: 'annotation' as const,
    before: null,
    after: { ...annotation, anchor: { kind: 'point' as const, time: 1 }, text: '界🙂' },
  };
  const parsed = parseReviewOperation(raw, 10);
  if (!parsed) throw new Error('Invalid proof');
  const expected = new TextEncoder().encode(JSON.stringify(parsed)).byteLength;
  expect(reviewOperationEncodedBytes(parsed)).toBe(expected);
  expect(reviewOperationEncodedBytes(parsed)).toBe(expected);
  expect(reviewOperationEncodedBytes(raw)).toBe(expected);
  raw.after.text += 'longer';
  expect(reviewOperationEncodedBytes(raw)).toBeGreaterThan(expected);
  expect(reviewOperationEncodedBytes(parsed)).toBe(expected);
});

it('detaches and freezes nested compound content without freezing the caller document', () => {
  const before = createQuickEditAdvancedContent();
  const after = {
    ...before,
    audio: { ...before.audio, original: { ...before.audio.original, muted: true } },
  };
  const parsed = parseReviewOperation(
    { id: 'compound-freeze', at: 1, target: 'advancedContent', before, after },
    10
  );
  if (parsed?.target !== 'advancedContent') throw new Error('Invalid proof');
  expect(Object.isFrozen(before.audio.original)).toBe(false);
  expect(Object.isFrozen(parsed.before.audio.original)).toBe(true);
  before.audio.original.volume = 0.2;
  expect(parsed.before.audio.original.volume).not.toBe(0.2);
  expect(parseReviewOperation(parsed, 10)).toBe(parsed);
});

it('validates transient operations without retaining immutable copies', () => {
  const raw = {
    id: 'transient',
    at: 1,
    target: 'annotation',
    before: null,
    after: { ...annotation },
  };
  const transient = parseReviewOperation(raw, 10, 'transient');
  expect(transient).toEqual(parseReviewOperation(raw, 10));
  expect(Object.isFrozen(transient)).toBe(false);
  expect(
    parseReviewOperation({ ...raw, after: { ...annotation, text: 42 } }, 10, 'transient')
  ).toBeNull();
  expect(Object.isFrozen(raw.after)).toBe(false);
});

it('round-trips transition geometry and refuses an invalid split or effect', () => {
  const edit = {
    id: 'transition',
    kind: 'transition',
    start: 1,
    split: 2,
    end: 4,
    requestedStart: 1,
    requestedEnd: 4,
    effect: { type: 'fade-black', color: '#123456' },
  };
  const operation = { id: 'op', at: 1, target: 'edit', before: null, after: edit };
  expect(parseReviewOperation(operation, 10)).toEqual(operation);
  for (const patch of [{ split: 1 }, { split: 4 }, { effect: { type: 'unknown' } }])
    expect(parseReviewOperation({ ...operation, after: { ...edit, ...patch } }, 10)).toBeNull();
});

it('replays, undoes and deletes visual transition edits without reconciling other tracks', () => {
  const baseline = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const after = {
    id: 'transition',
    kind: 'transition' as const,
    start: 1,
    split: 2,
    end: 4,
    requestedStart: 1,
    requestedEnd: 4,
    effect: { type: 'dissolve' as const },
  };
  const flags = {
    preserveFocusAnchors: true as const,
    preserveVisualAnchors: true as const,
    preserveVoiceoverAnchors: true as const,
    preserveTextAnchors: true as const,
  };
  const insert = { ...flags, id: 'add', at: 1, target: 'edit' as const, before: null, after };
  const reset = {
    ...flags,
    id: 'delete',
    at: 2,
    target: 'edit' as const,
    before: after,
    after: null,
  };
  const history = [insert, reset];
  expect(replayReviewHistory(history, 0, source, baseline)).toBe(baseline);
  const authored = replayReviewHistory(history, 1, source, baseline);
  expect(authored.edits).toEqual([after]);
  expect(authored.advancedContent).toBe(baseline.advancedContent);
  const deleted = replayReviewHistory(history, 2, source, baseline);
  expect(deleted.edits).toEqual([]);
  expect(deleted.advancedContent).toBe(baseline.advancedContent);
});

it('retains the video override for standalone and cut effects and defaults legacy and scene settings', () => {
  const range = { id: 'scope', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 };
  const standalone = { ...range, kind: 'transition', split: 2, effect: { type: 'dissolve' } };
  const cut = {
    ...range,
    kind: 'cut',
    transition: { type: 'dissolve', before: 0.25, after: 0.25 },
  };
  const op = { id: 'op', at: 1, target: 'edit', before: null };
  for (const [edit, key] of [
    [standalone, 'effect'],
    [cut, 'transition'],
  ] as const) {
    expect(parseReviewOperation({ ...op, after: edit }, 10)).toMatchObject({ after: edit });
    const effect = key === 'effect' ? standalone.effect : cut.transition;
    const withScope = (scope: unknown) => ({ ...edit, [key]: { ...effect, scope } });
    expect(parseReviewOperation({ ...op, after: withScope('video') }, 10)).toMatchObject({
      after: withScope('video'),
    });
    expect(parseReviewOperation({ ...op, after: withScope('scene') }, 10)).toEqual({
      ...op,
      after: edit,
    });
    expect(parseReviewOperation({ ...op, after: withScope('overlay') }, 10)).toBeNull();
  }
});

it('preserves the transition position inside a hold in stored edit operations', () => {
  const after = {
    id: 'join',
    kind: 'transition',
    start: 3,
    end: 5,
    split: 4,
    requestedStart: 3,
    requestedEnd: 5,
    effect: { type: 'dissolve' },
    freezeStart: { freezeId: 'hold', offset: 0.25 },
  };
  const entry = { id: 'move', at: 1, target: 'edit', before: null, after };
  expect(parseReviewOperation(entry, 10)).toEqual(entry);
  for (const freezeStart of [
    null,
    { freezeId: '', offset: 0 },
    { freezeId: 'hold', offset: -1 },
    { freezeId: 'hold', offset: 601 },
    { freezeId: 'hold', offset: Infinity },
  ])
    expect(parseReviewOperation({ ...entry, after: { ...after, freezeStart } }, 10)).toBeNull();
});

it('preserves a source placement separate from the fitting range before a terminal hold', () => {
  const after = {
    id: 'join',
    kind: 'transition',
    start: 8,
    end: 10,
    split: 9.5,
    requestedStart: 8,
    requestedEnd: 10,
    effect: { type: 'dissolve' },
    displaySourceStart: 8.5,
  };
  const entry = { id: 'move', at: 1, target: 'edit', before: null, after };
  expect(parseReviewOperation(entry, 10)).toEqual(entry);
  for (const displaySourceStart of [null, 7.9, 10.1, Infinity])
    expect(
      parseReviewOperation({ ...entry, after: { ...after, displaySourceStart } }, 10)
    ).toBeNull();
  const conflict = { ...after, freezeStart: { freezeId: 'hold', offset: 0.25 } };
  expect(parseReviewOperation({ ...entry, after: conflict }, 10)).toBeNull();
});

it('round-trips preserveAnnotationTextAnchors with preserveVisualAnchors and rejects invalid visualAnchor', () => {
  const operation = {
    id: 'cut-text-anchor',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  };
  expect(parseReviewOperation(operation, 12)).toEqual(operation);
  for (const invalid of [false, 'true', 1, null]) {
    expect(
      parseReviewOperation({ ...operation, preserveAnnotationTextAnchors: invalid }, 12)
    ).toBeNull();
  }
  expect(parseReviewOperation({ ...operation, preserveVisualAnchors: undefined }, 12)).toBeNull();

  const before = createQuickEditAdvancedContent();
  const baseClip = {
    id: 'title-1',
    enabled: true,
    text: 'Anchored title',
    start: 4,
    end: 7,
    order: 0,
    transform: { x: 0.15, y: 0.38, width: 0.7, height: 0.24, rotation: 0 },
    color: '#ffffff',
    fontSize: 0.075,
    entrance: {
      preset: 'fade' as const,
      duration: 0.35,
      direction: 'up' as const,
      distance: 0.15,
      stagger: 0.6,
    },
    loop: { preset: 'none' as const, period: 1.6, amount: 0.35 },
    exit: {
      preset: 'none' as const,
      duration: 0.35,
      direction: 'up' as const,
      distance: 0.15,
      stagger: 0.6,
    },
  };
  const anchored = {
    ...before,
    annotationEffects: {
      enabled: true,
      instances: [],
      textClips: [{ ...baseClip, visualAnchor: [{ start: 4, end: 7, offset: 0, rate: 1 }] }],
    },
  };
  const validOp = { id: 'add-text', at: 2, target: 'advancedContent', before, after: anchored };
  expect(parseReviewOperation(validOp, 12)).toEqual(validOp);

  for (const visualAnchor of [
    [],
    null,
    [{ start: 7, end: 4, offset: 0, rate: 1 }],
    [{ start: 4, end: 9, offset: 0, rate: 1 }],
    [
      { start: 4, end: 5, offset: 1, rate: 1 },
      { start: 5, end: 6, offset: 0.5, rate: 1 },
    ],
  ]) {
    expect(
      parseReviewOperation(
        {
          ...validOp,
          after: {
            ...before,
            annotationEffects: {
              enabled: true,
              instances: [],
              textClips: [{ ...baseClip, visualAnchor }],
            },
          },
        },
        12
      )
    ).toBeNull();
  }
});

it('round-trips preserveAudioAnchors with preserveVoiceoverAnchors and rejects invalid values', () => {
  const operation = {
    id: 'cut-audio-anchor',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    preserveVoiceoverAnchors: true,
    preserveAudioAnchors: true,
  };
  expect(parseReviewOperation(operation, 12)).toEqual(operation);
  for (const invalid of [false, 'true', 1, null]) {
    expect(parseReviewOperation({ ...operation, preserveAudioAnchors: invalid }, 12)).toBeNull();
  }
  expect(
    parseReviewOperation({ ...operation, preserveVoiceoverAnchors: undefined }, 12)
  ).toBeNull();
});

it.each(['preserveInteractionAnchors', 'preserveWebcamAnchors'])(
  'round-trips %s with preserveVisualAnchors and rejects invalid values',
  (flag) => {
    const operation = {
      id: 'cut-interaction-anchor',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
      preserveVisualAnchors: true,
      [flag]: true,
    };
    expect(parseReviewOperation(operation, 12)).toEqual(operation);
    for (const invalid of [false, 'true', 1, null]) {
      expect(parseReviewOperation({ ...operation, [flag]: invalid }, 12)).toBeNull();
    }
    expect(parseReviewOperation({ ...operation, preserveVisualAnchors: undefined }, 12)).toBeNull();
  }
);

it('parses editBatch delete operations, enforces bounds and flags, and accounts for encoded bytes', () => {
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const valid = {
    id: 'batch-1',
    at: 10,
    target: 'editBatch',
    operations: [
      { before: cut, after: null },
      { before: speed, after: null },
    ],
    preserveFocusAnchors: true,
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  };
  const admitted = parseReviewOperation({ ...valid, unrelated: 'drop-me' }, 12);
  expect(admitted).toEqual(valid);
  expect(admitted && getAdmittedReviewOperation(admitted, 12)).toBe(admitted);
  expect(admitted && getAdmittedReviewOperation(admitted, 10)).toBeNull();
  expect(admitted && reviewOperationEncodedBytes(admitted)).toBe(
    new TextEncoder().encode(JSON.stringify(valid)).byteLength
  );

  // Rejects fewer than 2 operations, duplicate before.id, non-null after, extra step keys, invalid flags.
  expect(parseReviewOperation({ ...valid, operations: [] }, 12)).toBeNull();
  expect(
    parseReviewOperation({ ...valid, operations: [{ before: cut, after: null }] }, 12)
  ).toBeNull();
  expect(
    parseReviewOperation(
      {
        ...valid,
        operations: [
          { before: cut, after: null },
          { before: { ...speed, id: 'cut-1' }, after: null },
        ],
      },
      12
    )
  ).toBeNull();
  expect(
    parseReviewOperation(
      {
        ...valid,
        operations: [
          { before: cut, after: cut },
          { before: speed, after: null },
        ],
      },
      12
    )
  ).toBeNull();
  expect(
    parseReviewOperation(
      {
        ...valid,
        operations: [
          { before: cut, after: null, extra: true },
          { before: speed, after: null },
        ],
      },
      12
    )
  ).toBeNull();
  expect(parseReviewOperation({ ...valid, preserveVisualAnchors: undefined }, 12)).toBeNull();
  expect(parseReviewOperation({ ...valid, preserveAudioAnchors: true }, 12)).toBeNull();
});

it('parses timelineDeleteBatch operations, enforces bounds and flags, and accounts for encoded bytes', async () => {
  const { createQuickEditAdvancedContent } = await import('./advanced/defaults');
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const before = createQuickEditAdvancedContent();
  const after = { ...before, zoom: { ...before.zoom, enabled: true } };
  const valid = {
    id: 'mixed-1',
    at: 10,
    target: 'timelineDeleteBatch',
    edits: [{ before: cut, after: null }],
    before,
    after,
    preserveFocusAnchors: true,
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  };
  const admitted = parseReviewOperation({ ...valid, unrelated: 'drop-me' }, 12);
  expect(admitted).toEqual(valid);
  expect(admitted && getAdmittedReviewOperation(admitted, 12)).toBe(admitted);
  expect(admitted && getAdmittedReviewOperation(admitted, 10)).toBeNull();
  expect(admitted && reviewOperationEncodedBytes(admitted)).toBe(
    new TextEncoder().encode(JSON.stringify(valid)).byteLength
  );

  // Rejects empty edits, duplicate edit id, non-null edit after, extra edit step key, invalid flags or content.
  expect(parseReviewOperation({ ...valid, edits: [] }, 12)).toBeNull();
  expect(
    parseReviewOperation(
      {
        ...valid,
        edits: [
          { before: cut, after: null },
          { before: cut, after: null },
        ],
      },
      12
    )
  ).toBeNull();
  expect(parseReviewOperation({ ...valid, edits: [{ before: cut, after: cut }] }, 12)).toBeNull();
  expect(
    parseReviewOperation({ ...valid, edits: [{ before: cut, after: null, extra: true }] }, 12)
  ).toBeNull();
  expect(parseReviewOperation({ ...valid, preserveVisualAnchors: undefined }, 12)).toBeNull();
  expect(parseReviewOperation({ ...valid, before: null }, 12)).toBeNull();
  expect(parseReviewOperation({ ...valid, after: null }, 12)).toBeNull();
});

it('admits only retained advancedContent/timelineDeleteBatch roots for zero-descriptor equality', () => {
  const makeContentWithPresses = (count: number) => {
    const content = createQuickEditAdvancedContent();
    content.interactionTimeline = {
      presses: Array.from({ length: count }, (_, index) => ({
        id: `press-${index}`,
        family: 'mouse' as const,
        start: index * 0.15,
        end: index * 0.15 + 0.1,
        button: 0,
        x: 0.4,
        y: 0.6,
        label: 'Click',
      })),
      overrides: [],
    };
    return content;
  };
  const collectObjects = (root: unknown): object[] => {
    const seen = new Set<object>();
    const stack: unknown[] = [root];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === null || typeof current !== 'object' || seen.has(current)) continue;
      seen.add(current);
      for (const child of Object.values(current)) stack.push(child);
    }
    return [...seen];
  };

  const before = makeContentWithPresses(16);
  const after = { ...before, actionsEnabled: false };
  const raw = { id: 'admitted-equality', at: 1, target: 'advancedContent', before, after };
  const retained = parseReviewOperation(raw, 10);
  const twin = parseReviewOperation({ ...raw, id: 'admitted-equality-twin' }, 10);
  const transient = parseReviewOperation(raw, 10, 'transient');
  const largeBefore = makeContentWithPresses(64);
  const largeRetained = parseReviewOperation(
    {
      id: 'admitted-equality-large',
      at: 2,
      target: 'advancedContent',
      before: largeBefore,
      after: { ...largeBefore, actionsEnabled: false },
    },
    10
  );
  const cut = {
    id: 'cut-admitted',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const rawBatch = {
    id: 'admitted-batch',
    at: 3,
    target: 'timelineDeleteBatch',
    edits: [{ before: cut, after: null }],
    before,
    after,
    preserveFocusAnchors: true,
    preserveVisualAnchors: true,
  };
  const batchRetained = parseReviewOperation(rawBatch, 10);
  const batchTransient = parseReviewOperation(rawBatch, 10, 'transient');
  const retainedAnnotation = parseReviewOperation(
    { id: 'admitted-annotation', at: 4, target: 'annotation', before: null, after: annotation },
    10
  );
  if (
    retained?.target !== 'advancedContent' ||
    twin?.target !== 'advancedContent' ||
    transient?.target !== 'advancedContent' ||
    largeRetained?.target !== 'advancedContent' ||
    batchRetained?.target !== 'timelineDeleteBatch' ||
    batchTransient?.target !== 'timelineDeleteBatch' ||
    retainedAnnotation?.target !== 'annotation'
  ) {
    throw new Error('Invalid admitted advancedContent proof');
  }

  // Deep freeze still covers the entire retained graph, while WeakSet admission stays O(1) root-only.
  expect(Object.isFrozen(retained.before.interactionTimeline?.presses[0])).toBe(true);
  expect(Object.isFrozen(transient.before)).toBe(false);
  expect(isAdmittedImmutableReviewValue(retained)).toBe(false);
  expect(isAdmittedImmutableReviewValue(retained.before)).toBe(true);
  expect(isAdmittedImmutableReviewValue(retained.after)).toBe(true);
  expect(isAdmittedImmutableReviewValue(retained.before.interactionTimeline)).toBe(false);
  expect(isAdmittedImmutableReviewValue(retained.before.interactionTimeline?.presses[0])).toBe(
    false
  );
  expect(isAdmittedImmutableReviewValue(retained.after.audio)).toBe(false);
  expect(isAdmittedImmutableReviewValue(batchRetained)).toBe(false);
  expect(isAdmittedImmutableReviewValue(batchRetained.before)).toBe(true);
  expect(isAdmittedImmutableReviewValue(batchRetained.after)).toBe(true);
  expect(isAdmittedImmutableReviewValue(batchRetained.edits)).toBe(false);
  expect(isAdmittedImmutableReviewValue(batchRetained.before.audio)).toBe(false);
  expect(isAdmittedImmutableReviewValue(batchTransient.before)).toBe(false);
  expect(isAdmittedImmutableReviewValue(batchTransient.after)).toBe(false);
  expect(isAdmittedImmutableReviewValue(retainedAnnotation)).toBe(false);
  expect(isAdmittedImmutableReviewValue(retainedAnnotation.after)).toBe(false);
  expect(isAdmittedImmutableReviewValue(transient)).toBe(false);
  expect(isAdmittedImmutableReviewValue(transient.before)).toBe(false);
  expect(isAdmittedImmutableReviewValue(transient.after)).toBe(false);
  expect(isAdmittedImmutableReviewValue(null)).toBe(false);
  expect(isAdmittedImmutableReviewValue('primitive')).toBe(false);

  // Deterministic O(1) registration bound: growing the nested graph never adds per-object entries.
  const retainedNodes = collectObjects(retained);
  const largeNodes = collectObjects(largeRetained);
  expect(retainedNodes.every((node) => Object.isFrozen(node))).toBe(true);
  expect(largeNodes.length).toBeGreaterThan(retainedNodes.length + 40);
  const admittedInRetained = retainedNodes.filter((node) => isAdmittedImmutableReviewValue(node));
  const admittedInLarge = largeNodes.filter((node) => isAdmittedImmutableReviewValue(node));
  const admittedInBatch = collectObjects(batchRetained).filter((node) =>
    isAdmittedImmutableReviewValue(node)
  );
  const admittedInAnnotation = collectObjects(retainedAnnotation).filter((node) =>
    isAdmittedImmutableReviewValue(node)
  );
  expect(admittedInRetained).toHaveLength(2);
  expect(new Set(admittedInRetained)).toEqual(new Set([retained.before, retained.after]));
  expect(admittedInLarge).toHaveLength(2);
  expect(new Set(admittedInLarge)).toEqual(new Set([largeRetained.before, largeRetained.after]));
  expect(admittedInBatch).toHaveLength(2);
  expect(new Set(admittedInBatch)).toEqual(new Set([batchRetained.before, batchRetained.after]));
  expect(admittedInAnnotation).toHaveLength(0);

  const descriptors = vi.spyOn(Object, 'getOwnPropertyDescriptor');
  try {
    expect(equalAdvancedContentValue(retained.before, twin.before)).toBe(true);
    expect(equalAdvancedContentValue(retained.before, retained.after)).toBe(false);
    expect(descriptors).not.toHaveBeenCalled();
  } finally {
    descriptors.mockRestore();
  }

  // Root pairs remain cached for replay, while arbitrary nested nodes compare fresh.
  const cacheKeys = vi.spyOn(Object, 'keys');
  try {
    expect(equalAdvancedContentValue(retained.before, twin.before)).toBe(true);
    expect(cacheKeys).not.toHaveBeenCalled();
    expect(
      equalAdvancedContentValue(
        retained.before.interactionTimeline,
        twin.before.interactionTimeline
      )
    ).toBe(true);
    expect(cacheKeys).toHaveBeenCalled();
    cacheKeys.mockClear();
    expect(
      equalAdvancedContentValue(
        retained.before.interactionTimeline,
        twin.before.interactionTimeline
      )
    ).toBe(true);
    expect(cacheKeys).toHaveBeenCalled();
  } finally {
    cacheKeys.mockRestore();
  }

  // Replay preserves before-mismatch and no-op rejection on admitted roots.
  expect(replayReviewHistory([retained], 1, source, retained.before).advancedContent).toBe(
    retained.after
  );
  expect(() => replayReviewHistory([retained], 1, source, retained.after)).toThrow(
    'does not match'
  );
  const noopRetained = parseReviewOperation({ ...raw, id: 'admitted-noop', after: before }, 10);
  if (noopRetained?.target !== 'advancedContent') throw new Error('Invalid no-op proof');
  expect(() => replayReviewHistory([noopRetained], 1, source, noopRetained.before)).toThrow(
    'no change'
  );

  expect(equalAdvancedContentValue(transient.before, retained.before)).toBe(true);
  transient.before.audio.original.volume = 0.25;
  expect(equalAdvancedContentValue(transient.before, retained.before)).toBe(false);

  const externalShallow = Object.freeze(structuredClone(retained.before));
  expect(getAdmittedReviewOperation(externalShallow, 10)).toBeNull();
  expect(isAdmittedImmutableReviewValue(externalShallow)).toBe(false);
  expect(equalAdvancedContentValue(externalShallow, retained.before)).toBe(true);
  externalShallow.audio.original.volume = 0.5;
  expect(equalAdvancedContentValue(externalShallow, retained.before)).toBe(false);

  let dynamicVolume = retained.before.audio.original.volume;
  const externalAccessor = Object.freeze({
    ...structuredClone(retained.before),
    audio: Object.freeze({
      ...structuredClone(retained.before.audio),
      original: Object.freeze({
        ...structuredClone(retained.before.audio.original),
        get volume() {
          return dynamicVolume;
        },
      }),
    }),
  });
  expect(isAdmittedImmutableReviewValue(externalAccessor)).toBe(false);
  expect(equalAdvancedContentValue(externalAccessor, retained.before)).toBe(true);
  dynamicVolume = 0.25;
  expect(equalAdvancedContentValue(externalAccessor, retained.before)).toBe(false);

  const deepFreeze = <T>(value: T): T => {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const child of Object.values(value)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };
  const externalDeep = deepFreeze(structuredClone(retained.before));
  expect(isAdmittedImmutableReviewValue(externalDeep)).toBe(false);
  expect(equalAdvancedContentValue(externalDeep, retained.before)).toBe(true);
  const keys = vi.spyOn(Object, 'keys');
  try {
    expect(equalAdvancedContentValue(externalDeep, retained.before)).toBe(true);
    expect(keys).toHaveBeenCalled();
  } finally {
    keys.mockRestore();
  }
});

it('rejects repeated or mismatched identities in a persisted recut', () => {
  const before = createQuickEditAdvancedContent();
  const cut = { id: 'a', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 };
  const step = { kind: 'replace', before: cut, after: null };
  const parse = (...edits: unknown[]) =>
    parseReviewOperation(
      {
        ...CANONICAL_REVIEW_EDIT_FLAGS,
        target: 'timelineInsertBatch',
        at: 1,
        id: 'op',
        before,
        after: before,
        edits,
      },
      10
    );
  expect(parse(step)).not.toBeNull();
  expect(parse(step, step)).toBeNull();
  expect(parse(step, cut)).toBeNull();
  expect(parse({ ...step, after: { ...cut, id: 'b' } })).toBeNull();
  expect(parse({ ...step, after: { ...cut, kind: 'speed', rate: 2 } })).toBeNull();
});

it('refuses a speed profile instead of flattening it in legacy Review and Redo', () => {
  const edit = {
    id: 'speed',
    kind: 'speed',
    rate: 4,
    audio: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
  };
  const advancedContent = createQuickEditAdvancedContent();
  const baseline = { annotations: [], edits: [edit], canvasComments: [], advancedContent };
  expect(parseReviewDocumentBaseline(baseline, 10)).toEqual(baseline);
  const op = { id: 'o', at: 1, target: 'edit', before: null, after: edit };
  expect(parseReviewOperation(op, 10)).toEqual(op);
  for (const ramp of [{ version: 2 }, null, {}, undefined]) {
    const after = { ...edit, ramp };
    expect(parseReviewDocumentBaseline({ ...baseline, edits: [after] }, 10)).toBeNull();
    expect(parseReviewOperation({ ...op, after }, 10)).toBeNull();
    expect(parseReviewOperation({ ...op, before: after, after: null }, 10)).toBeNull();
  }
});

it('refuses a damaged privacy phase even after the last speed edit is gone', () => {
  const shape = createReviewPrivacy(2, 2.4, 0, 'cover');
  const span = { start: 2, end: 3, offset: 0, rate: 4 };
  const content = (anchor: typeof span) => ({
    ...createQuickEditAdvancedContent(),
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [{ ...shape, visualAnchor: [anchor] }],
    },
  });
  const doc = { annotations: [], edits: [], canvasComments: [], advancedContent: content(span) };
  expect(parseReviewDocumentBaseline(doc, 10)).toEqual(doc);
  const damaged = { ...span, ramp: { version: 2 } };
  const after = content(damaged);
  expect(parseReviewDocumentBaseline({ ...doc, advancedContent: after }, 10)).toBeNull();
  const op = { id: 'o', at: 1, target: 'advancedContent', before: doc.advancedContent, after };
  expect(parseReviewOperation(op, 10)).toBeNull();
  expect(parseReviewDocumentBaseline(doc, 10)).toEqual(doc);
});

it('admits a calculated plateau only for versioned history and keeps immutable reads separate', () => {
  const ramp = {
    version: 1,
    mode: 'duration',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 2,
  };
  const after = {
    id: 'speed',
    kind: 'speed',
    rate: 7.4 / 1.4,
    audio: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    ramp,
  };
  const raw = { id: 'o', at: 1, target: 'edit', before: null, after };
  const retained = parseReviewOperation(raw, 10, 'retained', readSpeedRamps)!;
  expect(retained).toEqual(raw);
  expect(getAdmittedReviewOperation(retained, 10, readSpeedRamps)).toBe(retained);
  expect(getAdmittedReviewOperation(retained, 10)).toBeNull();
  expect(parseReviewOperation(retained, 10)).toBeNull();
  expect(parseReviewOperation(retained, 9, 'retained', readSpeedRamps)).toBeNull();
  expect(parseReviewOperation(raw, 10, 'transient', readSpeedRamps)).toEqual(raw);
  const advancedContent = createQuickEditAdvancedContent();
  const baseline = { annotations: [], edits: [after], canvasComments: [], advancedContent };
  expect(parseReviewDocumentBaseline(baseline, 10, readSpeedRamps)).toEqual(baseline);
  const { ramp: _, ...plain } = after;
  expect(parseReviewOperation({ ...raw, after: plain }, 10, 'retained', readSpeedRamps)).toBeNull();
  for (const patch of [
    { rate: 4 },
    { rate: 0 },
    { kind: 'cut' },
    { ramp: { ...ramp, version: 2 } },
    { ramp: { ...ramp, windowEnd: 1 } },
    { ramp: { ...ramp, sourceEnd: 11 } },
  ])
    expect(
      parseReviewOperation(
        { ...raw, after: { ...after, ...patch } },
        10,
        'retained',
        readSpeedRamps
      )
    ).toBeNull();
  const timeline = { ...raw, before: advancedContent, after: advancedContent };
  const remove = { before: after, after: null };
  for (const batch of [
    { ...timeline, target: 'timelineInsertBatch', edits: [after] },
    { ...timeline, target: 'timelineDeleteBatch', edits: [remove] },
    {
      ...timeline,
      target: 'timelineInsertBatch',
      ...CANONICAL_REVIEW_EDIT_FLAGS,
      edits: [{ kind: 'replace', before: after, after: { ...after, audio: 'mute' } }],
    },
    {
      id: raw.id,
      at: raw.at,
      target: 'editBatch',
      operations: [remove, { before: { ...after, id: 'other' }, after: null }],
    },
  ]) {
    expect(parseReviewOperation(batch, 10)).toBeNull();
    expect(parseReviewOperation(batch, 10, 'retained', readSpeedRamps)).toEqual(batch);
  }
  ramp.curve = 'linear';
  expect(retained).toMatchObject({ after: { ramp: { curve: 'smooth' } } });
});
