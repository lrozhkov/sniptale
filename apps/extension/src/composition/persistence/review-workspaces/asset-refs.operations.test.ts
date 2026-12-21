import { expect, it } from 'vitest';
import {
  assertPortableReviewAssetRefs,
  collectReviewAssetReferences,
  decodePortableReviewAssetRefs,
  encodePortableReviewAssetRefs,
  remapReviewAssetReferences,
} from './asset-refs';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import type { SequenceCommand } from '../../../features/video/review/montage/commands';
import { compositionOf } from '../../../features/video/review/montage/composition';
import {
  applySequenceChange,
  planSequenceEdit,
} from '../../../features/video/review/montage/history';
import type { ReviewSequence } from '../../../features/video/review/montage/model';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import type { VideoWorkspaceSnapshot } from './contracts';
import { stripReviewAssetReference } from './strip-asset';
import { sequenceBackupWorkspace } from './backup-restore.test-support';

function sequenceSnapshot() {
  const advanced = createQuickEditAdvancedState();
  const base = sequenceFixture();
  const source = base.sources[0]!;
  const track = base.tracks[0]!;
  const sequence: ReviewSequence = {
    ...base,
    tracks: [
      {
        ...track,
        appearance: {
          background: {
            enabled: false,
            rememberedImage: { assetId: 'project-asset:remembered', imageFit: 'cover' },
          },
        },
      },
    ],
  };
  const snapshot: VideoWorkspaceSnapshot = {
    draft: null,
    workspace: {
      formatVersion: 5,
      aggregateId: 'sequence',
      sourceAssetId: source.assetId,
      sourceMediaId: source.mediaId!,
      source,
      advanced,
      createdAt: 1,
      updatedAt: 2,
      revision: 1,
      cursor: 0,
      baseline: {
        sequence,
        advancedContent: reviewAdvancedContentBaseline(advanced),
        annotations: [],
        edits: [],
        canvasComments: [],
      },
      history: [],
    },
  };
  let serial = 0;
  let current = sequence;
  function edit(command: SequenceCommand) {
    const result = planSequenceEdit(current, command, () => 'new' + ++serial)!;
    snapshot.workspace.history.push({
      at: 2,
      id: 'step' + ++serial,
      target: 'sequence',
      action: command.kind,
      change: result.change,
    });
    current = result.after;
  }
  const trackId = track.id;
  const scene = compositionOf(current);
  edit({
    kind: 'composition',
    value: {
      ...scene,
      initial: {
        ...scene.initial,
        background: {
          enabled: true,
          type: 'image',
          assetId: 'project-asset:poster',
          imageFit: 'cover',
          layout: { padding: 8, cornerRadius: 2 },
        },
      },
    },
  });
  edit({ kind: 'cut', trackId, range: { start: 2, end: 5 }, mode: 'ripple' });
  edit({
    kind: 'insert',
    source: { ...source, id: 'B', mediaId: 'project-asset:video', assetId: 'bytes-B' },
    time: 0,
    trackId: 'camera',
    newTrack: true,
    ripple: false,
  });
  edit({ kind: 'delete-track', trackId });
  return snapshot;
}

it('keeps content on sequence redo through transfer and drops only the pair when stripping its only asset', () => {
  const snapshot = { workspace: sequenceBackupWorkspace(1), draft: null };
  const { workspace } = snapshot;
  const op = workspace.history.at(-1)!;
  if (op.target !== 'sequence') throw new Error('Expected sequence');
  const before = workspace.baseline!.advancedContent;
  const after = {
    ...before,
    background: {
      ...before.background,
      rememberedImage: { assetId: 'project-asset:pending', imageFit: 'cover' as const },
    },
  };
  op.content = { before, after };
  const original = structuredClone(snapshot);
  expect(collectReviewAssetReferences(workspace)).toContain('project-asset:pending');
  const copy = remapReviewAssetReferences(
    snapshot,
    new Map([
      ['remembered', 'memory'],
      ['poster', 'frame'],
      ['pending', 'replacement'],
    ])
  );
  const encoded = encodePortableReviewAssetRefs(copy);
  expect(() => assertPortableReviewAssetRefs(encoded.workspace)).not.toThrow();
  const decoded = decodePortableReviewAssetRefs(encoded.workspace);
  expect(decoded).toEqual(copy.workspace);
  expect(collectReviewAssetReferences(decoded)).toContain('project-asset:replacement');
  const stripped = stripReviewAssetReference(workspace, 'project-asset:pending', 5);
  expect(stripped.history.at(-1)).not.toHaveProperty('content');
  expect(stripped.history.at(-1)).toMatchObject({ change: op.change });
  expect(snapshot).toEqual(original);
});

it('transfers retained sequence images without remapping a video through the project image table', () => {
  const snapshot = sequenceSnapshot();
  const original = structuredClone(snapshot);
  expect(collectReviewAssetReferences(snapshot.workspace)).toEqual(
    new Set(['project-asset:remembered', 'project-asset:poster'])
  );
  expect(() => remapReviewAssetReferences(snapshot, new Map([['remembered', 'copy']]))).toThrow(
    'unresolved'
  );
  const restored = remapReviewAssetReferences(
    snapshot,
    new Map([
      ['remembered', 'memory'],
      ['poster', 'frame'],
      ['video', 'unrelated'],
    ])
  );
  const encoded = encodePortableReviewAssetRefs(restored);
  expect(() => assertPortableReviewAssetRefs(encoded.workspace)).not.toThrow();
  for (const field of ['baseline', 'history'] as const) {
    expect(() =>
      assertPortableReviewAssetRefs({
        ...encoded.workspace,
        [field]: restored.workspace[field],
      })
    ).toThrow('local asset id');
  }
  const decoded = decodePortableReviewAssetRefs(encoded.workspace);
  expect(decoded).toEqual(restored.workspace);
  expect(collectReviewAssetReferences(decoded)).toEqual(
    new Set(['project-asset:memory', 'project-asset:frame'])
  );
  let current = decoded.baseline!.sequence!;
  for (const op of decoded.history) {
    if (op.target !== 'sequence') throw new Error('Expected sequence');
    current = applySequenceChange(current, op.change, 'redo');
    if (op.action === 'composition') {
      expect(current.composition?.initial.background).toMatchObject({
        assetId: 'project-asset:frame',
      });
    }
  }
  expect(current.sources).toMatchObject([
    { id: 'B', mediaId: 'project-asset:video', assetId: 'bytes-B' },
  ]);
  for (const op of [...decoded.history].reverse()) {
    if (op.target !== 'sequence') throw new Error('Expected sequence');
    current = applySequenceChange(current, op.change, 'undo');
  }
  expect(current).toEqual(decoded.baseline!.sequence);
  expect(snapshot).toEqual(original);
});

it('refuses to strip a baseline or redo-only source needed for sequence replay', () => {
  const { workspace } = sequenceSnapshot();
  const original = structuredClone(workspace);
  for (const id of [
    'project-asset:remembered',
    'project-asset:poster',
    'bytes-B',
    'project-asset:video',
  ])
    expect(() => stripReviewAssetReference(workspace, id, 5)).toThrow('sequence source');
  expect(stripReviewAssetReference(workspace, 'unused', 5)).toBe(workspace);
  expect(workspace).toEqual(original);
});

it('retains mixed-history assets while compact gain contains no reference or remapping authority', () => {
  const baseline = createQuickEditAdvancedState();
  const before = reviewAdvancedContentBaseline(baseline);
  const after = {
    ...before,
    webcam: createQuickEditWebcam(
      'project-asset:camera',
      { width: 640, height: 480 },
      { width: 1920, height: 1080 }
    ),
  };
  const snapshot: VideoWorkspaceSnapshot = {
    draft: null,
    workspace: {
      aggregateId: 'recording:mixed',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 12, width: 1920, height: 1080, mimeType: 'video/webm', size: 100 },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      advanced: baseline,
      cursor: 0,
      history: [
        { id: 'camera', at: 1, target: 'advancedContent', before, after },
        {
          id: 'gain',
          at: 2,
          target: 'sourceAudio',
          before: { muted: false, volume: 1 },
          after: { muted: true, volume: 0.5 },
        },
      ],
    },
  };
  const original = structuredClone(snapshot);
  expect(collectReviewAssetReferences(snapshot.workspace)).toEqual(
    new Set(['project-asset:camera'])
  );
  const restored = remapReviewAssetReferences(snapshot, new Map([['camera', 'copy']]));
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(new Set(['project-asset:copy']));
  expect(restored.workspace.history[1]).toBe(snapshot.workspace.history[1]);
  const encoded = encodePortableReviewAssetRefs(restored);
  expect(() => assertPortableReviewAssetRefs(encoded.workspace)).not.toThrow();
  const decoded = decodePortableReviewAssetRefs(encoded.workspace);
  expect(decoded.history[1]).toEqual(snapshot.workspace.history[1]);
  expect(snapshot).toEqual(original);
});
