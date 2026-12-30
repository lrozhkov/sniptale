import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import type { CursorFocusPath } from '../../../features/video/project/cursor-focus-path/types';
import {
  reviewAdvancedContentBaseline,
  replayReviewHistory,
} from '../../../features/video/review/document';
import { differenceOfSequence } from '../../../features/video/review/montage/history';
import { SpeedRamp } from '../../../features/video/review/speed-ramp';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import {
  parsePortableVideoReview,
  preparePortableRampReview,
  prepareRampReviewRestore,
  prepareVideoReviewRestore,
  readVideoReviewForBackup,
} from './backup-restore';
import { annotation, sequenceWithSources, workspace } from './backup-restore.test-support';
import type { RampWorkspace, RampWorkspaceSnapshot } from './contracts';
import { getAdmittedVideoWorkspaceSnapshot, inspectVideoWorkspace } from './parser';
import { retainedSequenceSources, sequenceCarrier } from './sequence-sources';

const speed = {
  version: 1,
  mode: 'speed',
  curve: 'smooth',
  sourceStart: 2,
  sourceEnd: 10,
  seconds: 2.45,
  inSeconds: 0.4,
  outSeconds: 0.8,
  windowStart: 0,
  windowEnd: 2.45,
} as const;

function frameEffect(): ReviewAnnotationEffectSnapshot {
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const sha256 = createHash('sha256').update(source).digest('hex');
  return {
    id: 'effect:' + sha256,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: readReviewAnnotationEffectDocument(source)!.id,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
}

function reviewProject(): RampWorkspace {
  const fitted = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'duration', duration: 2 }
  ).resize({ mode: 'duration', duration: 0.8 });
  const { rate, entryEnd: _entry, exitStart: _exit, ...motion } = fitted.profile;
  const ramp = {
    ...motion,
    requested: fitted.requested,
    version: 1,
    mode: 'duration',
    windowStart: 0,
    windowEnd: motion.seconds,
  } as const;
  const edit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    rate,
    audio: 'speed',
    ramp,
  } as const;
  const path: CursorFocusPath = {
    version: 1,
    smoothing: 0.5,
    sensitivity: 0.5,
    mode: 'follow',
    gapPolicy: 'hold',
    segments: [
      {
        id: 'focus',
        binding: { kind: 'recording-source', recordingId: 'one', sourceInstanceId: 'source' },
        start: 0,
        end: 2,
        keys: [{ id: 'manual', time: 0, x: 0.2, y: 0.4, anchor: 'manual', interpolation: 'hold' }],
      },
    ],
  };
  const advanced = { ...workspace.advanced, cursorFocusPath: path };
  const content = reviewAdvancedContentBaseline(advanced);
  const snapshot = frameEffect();
  const image = {
    enabled: true,
    type: 'image',
    imageFit: 'cover',
    assetId: 'project-asset:background',
    layout: { padding: 8, cornerRadius: 12 },
  } as const;
  return {
    ...workspace,
    source: { ...workspace.source, duration: 12 },
    generation: 'first-generation',
    sourceMediaId: 'local-source',
    formatVersion: 6,
    advanced,
    effectSnapshots: [snapshot],
    project: { name: 'Fitted', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 } },
    baseline: { edits: [], annotations: [], canvasComments: [], advancedContent: content },
    history: [
      { id: 'add', target: 'edit', at: 1, before: null, after: edit },
      {
        id: 'image',
        target: 'advancedContent',
        at: 2,
        before: content,
        after: {
          ...content,
          background: image,
          annotationEffects: {
            enabled: true,
            instances: [
              {
                id: 'frame',
                snapshotId: snapshot.id,
                start: 1,
                end: 3,
                enabled: true,
                attachment: 'content',
                controls: { radius: 18 },
                order: 0,
                transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3, rotation: 0 },
              },
            ],
          },
        },
      },
    ],
  };
}

function backup(project: RampWorkspace) {
  const time = project.formatVersion === 7 ? 14 : 1;
  const before = { ...annotation, anchor: { ...annotation.anchor, time } };
  const snapshot: RampWorkspaceSnapshot = {
    workspace: project,
    draft: {
      aggregateId: project.aggregateId,
      revision: 3,
      updatedAt: 3,
      before,
      annotation: { ...before, text: 'Unsaved' },
    },
  };
  return {
    aggregateId: project.aggregateId,
    sourceAssetId: sequenceCarrier(project)?.assetId ?? project.sourceAssetId,
    snapshot,
    expectedSnapshot: structuredClone(snapshot),
  };
}

const target = {
  targetAggregateId: 'recording:copied',
  sourceAssetId: 'new-a',
  recordingIdMap: new Map([['one', 'copied']]),
  assetIdMap: new Map([['background', 'copied-image']]),
};

it('moves a fitted Review ramp and its recording and image bindings through redo', async () => {
  const input = backup(reviewProject());
  const original = structuredClone(input);
  const encoded = preparePortableRampReview(input);
  const json = JSON.stringify(encoded);
  expect(json).not.toMatch(/original-local|first-generation|local-source|"assetId"/);
  expect(json).toContain('"assetRef"');
  const review = JSON.parse(json);
  const args = { ...target, sourceAggregateId: input.aggregateId, review };
  expect(() => parsePortableVideoReview(review, input.aggregateId)).toThrow();
  expect(() => prepareVideoReviewRestore(args)).toThrow();
  await expect(
    readVideoReviewForBackup({
      ...input,
      expectedSnapshot: JSON.parse(JSON.stringify(input.expectedSnapshot)),
      db: {
        frozenReview: JSON.parse(JSON.stringify(input.snapshot)),
        transaction() {
          throw new Error('transaction');
        },
      },
    })
  ).rejects.toThrow('source');
  const restored = prepareRampReviewRestore(args);
  expect(restored.workspace.formatVersion).toBe(6);
  expect(restored.workspace).not.toHaveProperty('generation');
  expect(getAdmittedVideoWorkspaceSnapshot(restored.workspace)).toBeNull();
  expect(restored.draft).toEqual({
    ...input.snapshot.draft,
    aggregateId: target.targetAggregateId,
  });
  expect(restored.workspace.effectSnapshots).toEqual(input.snapshot.workspace.effectSnapshots);
  expect(restored.workspace.history[0]).toEqual(input.snapshot.workspace.history[0]);
  expect(restored.workspace.history[1]).toMatchObject({
    before: { cursorFocusPath: { segments: [{ binding: { recordingId: 'copied' } }] } },
    after: {
      background: { assetId: 'project-asset:copied-image' },
      annotationEffects: {
        instances: [{ snapshotId: restored.workspace.effectSnapshots![0]!.id }],
      },
    },
  });
  for (const cursor of [0, 1, 2, 1, 0]) {
    const current = inspectVideoWorkspace({ ...restored.workspace, cursor }, readSpeedRamps);
    expect(current.failure).toBeNull();
    expect(current.document?.edits).toHaveLength(cursor ? 1 : 0);
    expect(current.document?.advancedContent.cursorFocusPath?.segments[0]?.binding).toMatchObject({
      recordingId: 'copied',
    });
  }
  expect(input).toEqual(original);
});

function recording(id: string, startedAt?: number) {
  const group = {
    role: 'display' as const,
    groupId: 'group-' + id,
    order: 0,
    sourceLabel: null,
    ...(startedAt === undefined ? {} : { startedAt }),
  };
  const mediaId = 'recording:' + id;
  const ref = { assetId: 'bytes-' + id, size: 6, mimeType: 'video/webm' };
  const media = {
    id: mediaId,
    size: ref.size,
    mimeType: ref.mimeType,
    recordingGroup: group,
    kind: 'recording' as const,
    source: { kind: 'recording' as const, recordingId: id },
  };
  const source = {
    ...workspace.source,
    ...ref,
    duration: 12,
    hasAudio: true,
    mediaId,
    id,
    recording: {
      id,
      role: group.role,
      groupId: group.groupId,
      ...(startedAt === undefined ? {} : { startedAt }),
    },
  };
  return { source, original: { media, ref, recordingGroup: { ...group } } };
}

function sequenceProject(cursor: 0 | 1 | 2, startedAt?: number) {
  const a = recording('a', 0);
  const b = recording('b', startedAt);
  const project = sequenceWithSources(cursor, a.source, b.source);
  const sequence = replayReviewHistory(
    project.history,
    2,
    project.source,
    project.baseline
  ).sequence!;
  const row = sequence.tracks[0]!;
  const clip = { ...row.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp: speed };
  const change = differenceOfSequence(sequence, {
    ...sequence,
    tracks: [{ ...row, clips: [clip] }],
  });
  project.history.push({ id: 'ramp', target: 'sequence', action: 'speed', at: 3, change });
  const input = {
    ...backup({ ...project, formatVersion: 7 }),
    originals: new Map([
      [a.source.mediaId, a.original],
      [b.source.mediaId, b.original],
    ]),
  };
  const next = {
    sourceAggregateId: project.aggregateId,
    targetAggregateId: target.targetAggregateId,
    sourceAssetId: cursor === 2 ? 'bytes-y' : 'bytes-x',
    originals: new Map([
      [a.source.mediaId, recording('x', 0).original],
      [b.source.mediaId, recording('y', startedAt).original],
    ]),
  };
  return { input, next };
}

it('moves every Sequence original including the inactive recording and the speed change', () => {
  for (const cursor of [0, 1, 2] as const) {
    const { input, next } = sequenceProject(cursor, 3.125);
    const before = structuredClone(input);
    const encoded = preparePortableRampReview(input);
    const json = JSON.stringify(encoded);
    expect(json).not.toMatch(/bytes-|first-generation|"assetId"/);
    const review = JSON.parse(json);
    expect(() => parsePortableVideoReview(review, input.aggregateId)).toThrow();
    const restored = prepareRampReviewRestore({ ...next, review });
    expect(restored.workspace).toMatchObject({
      formatVersion: 7,
      cursor,
      sourceMediaId: cursor === 2 ? 'recording:y' : 'recording:x',
    });
    expect(restored.draft).toEqual({
      ...input.snapshot.draft,
      aggregateId: next.targetAggregateId,
    });
    expect(retainedSequenceSources(restored.workspace)).toMatchObject([
      { id: 'a', assetId: 'bytes-x', recording: { id: 'x', groupId: 'group-x', startedAt: 0 } },
      { id: 'b', assetId: 'bytes-y', recording: { id: 'y', groupId: 'group-y', startedAt: 3.125 } },
    ]);
    for (const at of [0, 1, 2, 3, 2, 1, 0]) {
      const current = inspectVideoWorkspace({ ...restored.workspace, cursor: at }, readSpeedRamps);
      expect(current.failure).toBeNull();
      const sequence = current.document?.sequence;
      expect(sequence?.sources.map((item) => item.mediaId)).toEqual(
        at === 0 ? ['recording:x'] : at === 1 ? ['recording:x', 'recording:y'] : ['recording:y']
      );
      expect(sequence?.tracks[0]?.clips[0]?.ramp).toEqual(at === 3 ? speed : undefined);
    }
    expect(input).toEqual(before);
  }
});

it('refuses stale snapshots and unresolved or corrupted redo without changing either copy', () => {
  const input = backup(reviewProject());
  const original = structuredClone(input);
  const stale = input.expectedSnapshot;
  for (const change of [
    { generation: 'recreated' },
    { revision: 5 },
    { sourceMediaId: 'stale-media' },
    { sourceAssetId: 'stale-bytes' },
    { cursor: 1 },
    { history: [] },
  ]) {
    const expectedSnapshot = { ...stale, workspace: { ...stale.workspace, ...change } };
    expect(() => preparePortableRampReview({ ...input, expectedSnapshot })).toThrow();
  }
  for (const draft of [null, { ...stale.draft!, revision: 4 }]) {
    const expectedSnapshot = { ...stale, draft };
    expect(() => preparePortableRampReview({ ...input, expectedSnapshot })).toThrow();
  }
  expect(() => preparePortableRampReview({ ...input, sourceAssetId: 'wrong' })).toThrow();
  const encoded = JSON.stringify(preparePortableRampReview(input));
  const args = { ...target, sourceAggregateId: input.aggregateId, review: JSON.parse(encoded) };
  expect(() => prepareRampReviewRestore({ ...args, assetIdMap: new Map() })).toThrow('unresolved');
  for (const invalid of [
    { formatVersion: 4 },
    { formatVersion: 7 },
    { formatVersion: 8 },
    { effectSnapshots: [] },
    { generation: 'injected' },
    { sourceMediaId: 'local' },
    { typing: {} },
    { sourceAssetId: 'local' },
  ]) {
    const review = JSON.parse(encoded);
    Object.assign(review.workspace, invalid);
    expect(() => prepareRampReviewRestore({ ...args, review })).toThrow();
  }
  const bad = JSON.parse(encoded);
  bad.workspace.history[0].after.ramp.windowEnd = 1;
  const before = structuredClone(bad);
  expect(() => prepareRampReviewRestore({ ...args, review: bad })).toThrow();
  expect(bad).toEqual(before);
  const local = JSON.parse(encoded);
  local.workspace.history[1].after.background.assetId = 'local';
  expect(() => prepareRampReviewRestore({ ...args, review: local })).toThrow('local asset id');
  expect(prepareRampReviewRestore(args)).toEqual(prepareRampReviewRestore(args));
  expect(args.review).toEqual(JSON.parse(encoded));
  expect(input).toEqual(original);
});

it('checks exact first sample times in the catalogue and recording on both sides', () => {
  for (const start of [undefined, 0, 3.125]) {
    const { input, next } = sequenceProject(0, start);
    const review = preparePortableRampReview(input);
    const change = start === undefined ? 0 : start === 0 ? undefined : 3.25;
    for (const [args, id] of [
      [input, 'b'],
      [next, 'y'],
    ] as const) {
      const wrong = recording(id, change).original;
      const correct = args.originals.get('recording:b')!;
      for (const replacement of [
        wrong,
        { ...correct, recordingGroup: wrong.recordingGroup },
        { ...correct, media: wrong.media },
        { ...correct, ref: { ...correct.ref, size: 15 } },
        { ...correct, recordingGroup: { ...correct.recordingGroup, groupId: 'other' } },
      ]) {
        const originals = new Map(args.originals).set('recording:b', replacement);
        if ('snapshot' in args)
          expect(() => preparePortableRampReview({ ...args, originals })).toThrow();
        else expect(() => prepareRampReviewRestore({ ...args, review, originals })).toThrow();
      }
    }
    const merged = recording('y', start).original;
    merged.media.recordingGroup.groupId = 'group-x';
    merged.recordingGroup.groupId = 'group-x';
    const mergedGroups = new Map(next.originals).set('recording:b', merged);
    expect(() => prepareRampReviewRestore({ ...next, review, originals: mergedGroups })).toThrow(
      'overlap'
    );
    const incomplete = new Map(next.originals);
    incomplete.delete('recording:b');
    expect(() => prepareRampReviewRestore({ ...next, review, originals: incomplete })).toThrow();
    const duplicate = new Map(next.originals).set(
      'recording:b',
      next.originals.get('recording:a')!
    );
    expect(() => prepareRampReviewRestore({ ...next, review, originals: duplicate })).toThrow();
    const restored = prepareRampReviewRestore({ ...next, review });
    const recordingB = retainedSequenceSources(restored.workspace)[1]!.recording!;
    expect(recordingB.startedAt).toBe(start);
    expect(Object.hasOwn(recordingB, 'startedAt')).toBe(start !== undefined);
  }
});

it('keeps the mask clock after clearing speed on an exported original', () => {
  const shape = createReviewPrivacy(2, 2.4, 0, 'cover');
  const span = { start: 2, end: 3, offset: 0, rate: 4, ramp: { ...speed, windowEnd: 0.4 } };
  const annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [{ ...shape, visualAnchor: [span] }],
  };
  const advanced = { ...workspace.advanced, annotationEffects };
  const original = (id: string) => {
    const ref = { assetId: 'bytes-' + id, size: 6, mimeType: 'video/webm' };
    const media = {
      id: 'export:' + id,
      size: ref.size,
      mimeType: ref.mimeType,
      kind: 'export' as const,
      source: { kind: 'project-export' as const, exportId: id, projectId: 'project' },
    };
    return { ref, media };
  };
  const first = original('old');
  const copy = original('copy');
  const source = {
    ...workspace.source,
    ...first.ref,
    mediaId: first.media.id,
    id: 'a',
    duration: 12,
    hasAudio: true,
  };
  const project = sequenceWithSources(0, source, recording('b').source);
  const sequence = project.baseline!.sequence!;
  const row = sequence.tracks[0]!;
  const binding = {
    id: 'link',
    itemId: shape.id,
    kind: 'shape',
    position: 'layer',
    time: 'material',
  } as const;
  const clip = { ...row.clips[0]!, bindings: [binding] };
  const input = backup({
    ...project,
    advanced,
    history: [],
    formatVersion: 7,
    baseline: {
      ...project.baseline!,
      advancedContent: reviewAdvancedContentBaseline(advanced),
      sequence: { ...sequence, tracks: [{ ...row, clips: [clip] }] },
    },
  });
  const encoded = preparePortableRampReview({
    ...input,
    originals: new Map([[first.media.id, first]]),
  });
  const next = {
    sourceAggregateId: input.aggregateId,
    targetAggregateId: target.targetAggregateId,
    sourceAssetId: copy.ref.assetId,
    originals: new Map([[first.media.id, copy]]),
  };
  const invalid = JSON.parse(JSON.stringify(encoded));
  for (const content of [invalid.workspace.advanced, invalid.workspace.baseline.advancedContent])
    content.annotationEffects.shapeClips[0].visualAnchor[0].ramp.sourceEnd = 13;
  expect(() => prepareRampReviewRestore({ ...next, review: invalid })).toThrow();
  const restored = prepareRampReviewRestore({ ...next, review: encoded });
  expect(restored.workspace.sourceMediaId).toBe(copy.media.id);
  expect(restored.workspace.baseline?.sequence?.tracks[0]?.clips[0]?.ramp).toBeUndefined();
  expect(restored.workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual([
    span,
  ]);
});

it('rejects source keys and incomplete recording aliases in retained focus paths', () => {
  const input = backup(reviewProject());
  const encoded = JSON.stringify(preparePortableRampReview(input));
  const args = { ...target, sourceAggregateId: input.aggregateId, review: JSON.parse(encoded) };
  expect.soft(() => prepareRampReviewRestore({ ...args, recordingIdMap: new Map() })).toThrow();
  const binding = { kind: 'source' as const, assetId: 'local-source', sourceInstanceId: 'source' };
  const redo = args.review.workspace.history[1].after;
  redo.cursorFocusPath.segments[0].binding = binding;
  expect.soft(() => prepareRampReviewRestore(args)).toThrow();
  const recovery = JSON.parse(encoded);
  recovery.workspace.advanced.recoveryV1 = JSON.stringify({
    cursorFocusPath: redo.cursorFocusPath,
  });
  expect(() => prepareRampReviewRestore({ ...args, review: recovery })).toThrow();
  const project = reviewProject();
  const change = project.history[1]!;
  if (change.target !== 'advancedContent') throw new Error('Missing focus change');
  change.after.cursorFocusPath = structuredClone(change.after.cursorFocusPath!);
  change.after.cursorFocusPath.segments[0]!.binding = binding;
  const unsafe = backup(project);
  expect(inspectVideoWorkspace(project, readSpeedRamps).failure).toBeNull();
  expect(() => preparePortableRampReview(unsafe)).toThrow();
});
