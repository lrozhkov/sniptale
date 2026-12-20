import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import { createSequence } from '../../../features/video/review/montage/clips';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import type { VideoWorkspace } from './contracts';

export const annotation = { id: 'a', text: 'Comment', anchor: { kind: 'point' as const, time: 1 } };
export const workspace: VideoWorkspace = {
  aggregateId: 'recording:one',
  formatVersion: 1,
  sourceAssetId: 'original-local',
  source: { duration: 2, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
  revision: 4,
  cursor: 0,
  history: [{ id: 'op', at: 2, target: 'annotation', before: null, after: annotation }],
  advanced: createQuickEditAdvancedState(),
  createdAt: 1,
  updatedAt: 3,
};

/** Project with independently owned recording A and imported video B. A is retained for Undo. */
export function sequenceBackupWorkspace(cursor: 0 | 1 | 2): VideoWorkspace {
  const first = {
    ...workspace.source,
    mediaId: 'recording:one',
    assetId: 'original-local',
    id: 'A',
    hasAudio: true,
    recording: { id: 'one', role: 'display' as const, groupId: 'capture-one' },
  };
  const second = {
    ...workspace.source,
    mediaId: 'project-asset:two',
    assetId: 'local-second',
    id: 'B',
    hasAudio: false,
    size: 7,
    duration: 4,
  };
  return sequenceWithSources(cursor, first, second);
}

export function sequenceWithSources(
  cursor: 0 | 1 | 2,
  first: SequenceSource & { mediaId: string },
  second: SequenceSource
): VideoWorkspace {
  const sequence = createSequence(first, {
    trackId: 'screen',
    clipId: 'first',
    occurrenceId: 'one',
  });
  let serial = 0;
  const ids = () => 'new' + ++serial;
  const add = planSequenceEdit(
    sequence,
    {
      kind: 'insert',
      trackId: 'other',
      source: second,
      time: 0,
      newTrack: true,
      ripple: false,
    },
    ids
  )!;
  const remove = planSequenceEdit(add.after, { kind: 'delete-track', trackId: 'screen' }, ids)!;
  return {
    ...workspace,
    aggregateId: 'recording:quick-project:montage',
    generation: 'first-generation',
    source: {
      duration: first.duration,
      size: first.size,
      mimeType: first.mimeType,
      width: first.width,
      height: first.height,
    },
    sourceAssetId: first.assetId,
    sourceMediaId: first.mediaId,
    formatVersion: 5,
    project: { name: 'Sequence', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 } },
    cursor,
    baseline: {
      sequence,
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
    },
    history: [
      { target: 'sequence', action: 'insert', change: add.change, id: 'insert', at: 2 },
      { target: 'sequence', action: 'delete-track', change: remove.change, id: 'remove', at: 3 },
    ],
  };
}

export function snapshotDatabase(raw: unknown, rawDraft: unknown, rows: unknown[] = []) {
  return {
    transaction: () => ({
      objectStore: (store: string) => ({
        index: () => ({ getAll: async () => rows }),
        get: async () => (store === 'video_workspaces' ? raw : rawDraft),
      }),
      done: Promise.resolve(),
    }),
  };
}
