import { expect, it } from 'vitest';
import { applyLocalReviewChange, prepareReviewSpeechTranscriptChange } from './local-session';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createReviewEditDeleteOperation,
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../features/video/review/document';
import {
  anchorReviewVoiceover,
  projectReviewVoiceover,
} from '../../features/video/review/voiceover-edits';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewEdit, ReviewOperation } from '../../features/video/review/types';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { createHistoryRetentionWorkspace } from '../../composition/persistence/review-workspaces/history-retention.test-support';
import { EDITOR_HISTORY_LIMITS } from '../../features/editor-history/policy';

function initial(): VideoWorkspaceSnapshot {
  return {
    workspace: {
      aggregateId: 'recording:voice-tempo',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 12, width: 1280, height: 720, mimeType: 'video/webm', size: 1000 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
}

function document(snapshot: VideoWorkspaceSnapshot) {
  const { workspace } = snapshot;
  return replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
}

function commit(snapshot: VideoWorkspaceSnapshot, operation: ReviewOperation) {
  return applyLocalReviewChange(snapshot, { kind: 'commit', operation, consumeDraft: false });
}

it('keeps the existing local edit timing policy for a Source deletion batch', () => {
  const first: ReviewEdit = {
    id: 'first-cut',
    kind: 'cut',
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
  };
  const second: ReviewEdit = {
    ...first,
    id: 'second-cut',
    start: 5,
    end: 6,
    requestedStart: 5,
    requestedEnd: 6,
  };
  const opened = commit(initial(), {
    id: 'add-first',
    at: 1,
    target: 'edit',
    before: null,
    after: first,
  });
  const withCuts = commit(opened, {
    id: 'add-second',
    at: 2,
    target: 'edit',
    before: null,
    after: second,
  });
  const singleDeletes = [first, second].reduce(
    (snapshot, before, index) =>
      commit(snapshot, {
        id: `delete-${index}`,
        at: 3 + index,
        target: 'edit',
        before,
        after: null,
      }),
    withCuts
  );
  const batch = createReviewEditDeleteOperation({ id: 'batch', at: 3, edits: [first, second] })!;
  const grouped = commit(withCuts, batch);
  expect(singleDeletes.workspace.history.at(-1)).not.toHaveProperty('preserveResultText');
  expect(grouped.workspace.history.at(-1)).not.toHaveProperty('preserveResultText');
  expect(document(grouped)).toEqual(document(singleDeletes));
  const undone = applyLocalReviewChange(grouped, { kind: 'history', direction: 'undo' });
  expect(document(undone)).toEqual(document(withCuts));
});

it.each([600, 1190])(
  'bounds the paused local buffer after an admitted legacy history mutation at cursor %i',
  (cursor) => {
    const workspace = createHistoryRetentionWorkspace({ fragments: 4, cursor });
    const opened: VideoWorkspaceSnapshot = { workspace, draft: null };
    const before = document(opened);
    const operation: ReviewOperation = {
      id: 'new-note',
      at: 2000,
      target: 'annotation',
      before: null,
      after: {
        id: 'authored-note',
        text: 'New synthetic note.',
        anchor: { kind: 'point', time: 4 },
      },
    };
    const updated = commit(opened, operation);
    expect(updated.workspace.history).toHaveLength(
      Math.min(cursor + 1, EDITOR_HISTORY_LIMITS.maxActions)
    );
    expect(updated.workspace.revision).toBe(workspace.revision);
    expect(updated.workspace.formatVersion).toBe(
      cursor + 1 > EDITOR_HISTORY_LIMITS.maxActions ? 2 : workspace.formatVersion
    );
    expect(document(updated)).toEqual({
      ...before,
      annotations: [...before.annotations, operation.after!].sort((a, b) =>
        a.id.localeCompare(b.id)
      ),
    });
    expect(opened.workspace.history).toHaveLength(1190);
    const undone = applyLocalReviewChange(updated, { kind: 'history', direction: 'undo' });
    expect(document(undone)).toEqual(before);
    const invalid = structuredClone(opened);
    invalid.workspace.history[0]!.at = -1;
    expect(() => commit(invalid, operation)).toThrow('Invalid review workspace');
  }
);

it('resets a complete retained baseline without carrying old Cuts or content into an empty history', () => {
  const opened = initial();
  const baseline = document(opened);
  const retained: VideoWorkspaceSnapshot = {
    ...opened,
    workspace: {
      ...opened.workspace,
      formatVersion: 2,
      baseline: {
        ...baseline,
        edits: [
          { id: 'old-cut', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
        ],
      },
    },
  };
  const reset = applyLocalReviewChange(retained, { kind: 'reset' });
  expect(reset.workspace).not.toHaveProperty('baseline');
  expect(reset.workspace.history).toEqual([]);
  expect(document(reset).edits).toEqual([]);
});

it('applies locally with Undo/Redo and clears only discarded resources', async () => {
  const opened = initial();
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/title.sniptale-animation.json',
    'utf8'
  );
  const sha256 = createHash('sha256').update(source).digest('hex');
  const effect = readReviewAnnotationEffectDocument(source)!;
  const retained: ReviewAnnotationEffectSnapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effect.id,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
  const before = document(opened).advancedContent;
  const after = {
    ...before,
    annotationEffects: {
      enabled: true,
      instances: [
        {
          id: 'annotation',
          snapshotId: retained.id,
          start: 1,
          end: 4,
          enabled: true,
          attachment: 'content' as const,
          controls: {},
          order: 0,
          transform: { x: 0, y: 0, width: 0.5, height: 0.3, rotation: 0 },
        },
      ],
    },
  };
  const operation: ReviewOperation = {
    id: 'effect',
    at: 1,
    target: 'advancedContent',
    before,
    after,
  };
  const saved = applyLocalReviewChange(opened, {
    kind: 'commit',
    operation,
    consumeDraft: false,
    effectSnapshots: [retained],
  });
  expect(saved.workspace.revision).toBe(opened.workspace.revision);
  expect(saved.draft).toEqual(opened.draft);
  expect(saved.workspace.effectSnapshots).toEqual([retained]);
  expect(saved.workspace.history).toHaveLength(1);
  expect(opened.workspace).not.toHaveProperty('effectSnapshots');
  const undone = applyLocalReviewChange(saved, { kind: 'history', direction: 'undo' });
  expect(undone.workspace.effectSnapshots).toEqual([retained]);
  expect(document(undone).advancedContent.annotationEffects).toBeUndefined();
  expect(
    document(applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' })).advancedContent
      .annotationEffects
  ).toEqual(after.annotationEffects);
  const branch = applyLocalReviewChange(undone, {
    kind: 'commit',
    consumeDraft: false,
    operation: {
      id: 'branch',
      at: 2,
      target: 'advancedContent',
      before,
      after: {
        ...before,
        audio: { ...before.audio, original: { ...before.audio.original, volume: 0.2 } },
      },
    },
  });
  expect(branch.workspace.effectSnapshots).toEqual([]);
  expect(applyLocalReviewChange(saved, { kind: 'reset' }).workspace.effectSnapshots).toEqual([]);
  expect(() =>
    applyLocalReviewChange(saved, {
      kind: 'commit',
      operation,
      consumeDraft: false,
      effectSnapshots: [
        {
          ...retained,
          source: retained.source + ' ',
          retainedByteLength: retained.retainedByteLength + 1,
        },
      ],
    })
  ).toThrow('immutable');
  expect(saved.workspace.effectSnapshots).toEqual([retained]);
});

it('prepares original speech without changing authored text, captions, gain or visibility', () => {
  const before = document(initial()).advancedContent;
  const transcript = { version: 1 as const, phrases: [], replacements: [] };
  before.audio.original.volume = 0.4;
  before.audio.originalSpeech = { enabled: false, transcript };
  const captured = {
    ...transcript,
    profile: { modelId: 'model', voiceId: 'voice', responseFormat: 'wav' as const },
  };
  const frozen = structuredClone(before);
  const change = prepareReviewSpeechTranscriptChange(
    before,
    { kind: 'original' },
    'source',
    'source',
    captured
  )!;
  expect(before).toEqual(frozen);
  expect(change.before).toBe(before);
  expect(change.after).toEqual({
    ...before,
    audio: { ...before.audio, originalSpeech: { enabled: false, transcript: captured } },
  });
  expect(
    prepareReviewSpeechTranscriptChange(
      change.after,
      { kind: 'original' },
      'source',
      'source',
      structuredClone(captured)
    )
  ).toBeNull();
  expect(() =>
    prepareReviewSpeechTranscriptChange(
      before,
      { kind: 'original' },
      'source',
      'changed-source',
      captured
    )
  ).toThrow('changed');
});

it('updates only the matching voice transcript and refuses a changed or missing clip asset', () => {
  const before = document(initial()).advancedContent;
  const clip = {
    id: 'voice',
    assetId: 'voice-asset',
    timelineStart: 1,
    sourceOffset: 0,
    duration: 2,
    volume: 0.6,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  before.audio.voiceover = [clip, { ...clip, id: 'neighbor' }];
  const captured = { version: 1 as const, phrases: [], replacements: [] };
  const target = { kind: 'voiceover' as const, clipId: 'voice' };
  const change = prepareReviewSpeechTranscriptChange(
    before,
    target,
    'source',
    'voice-asset',
    captured
  )!;
  expect(change.after.audio.voiceover).toEqual([
    { ...clip, transcript: captured },
    { ...clip, id: 'neighbor' },
  ]);
  expect(before.audio.voiceover[0]?.transcript).toBeUndefined();
  expect(
    prepareReviewSpeechTranscriptChange(
      change.after,
      target,
      'source',
      'voice-asset',
      structuredClone(captured)
    )
  ).toBeNull();
  expect(() =>
    prepareReviewSpeechTranscriptChange(before, target, 'source', 'changed-asset', captured)
  ).toThrow('changed');
  expect(() =>
    prepareReviewSpeechTranscriptChange(
      before,
      { kind: 'voiceover', clipId: 'missing' },
      'source',
      'voice-asset',
      captured
    )
  ).toThrow('changed');
});

it.each([2, 0.5, 0.75] as const)(
  'persists decimal voice insertion, overlapping voices and history under Speed %sx',
  (rate) => {
    const speed: ReviewEdit = {
      id: 's',
      kind: 'speed',
      start: 2,
      end: 8,
      requestedStart: 2,
      requestedEnd: 8,
      rate,
      audio: 'speed',
    };
    let snapshot = commit(initial(), {
      id: 'speed',
      at: 1,
      target: 'edit',
      before: null,
      after: speed,
    });
    const before = document(snapshot).advancedContent;
    const map = buildReviewTimeMap(12, [speed]);
    const voiceover = [1.1, 1.3].map((timelineStart, index) =>
      anchorReviewVoiceover(
        {
          id: `v${index}`,
          assetId: 'voice-asset',
          timelineStart,
          sourceOffset: 0.2,
          duration: 3.3,
          volume: 1,
          muted: false,
          fadeIn: 0.2,
          fadeOut: 0.3,
        },
        map
      )
    );
    snapshot = commit(snapshot, {
      id: 'voices',
      at: 2,
      target: 'advancedContent',
      before,
      after: { ...before, audio: { ...before.audio, voiceover } },
    });
    const inspect = () => {
      const audio = document(snapshot).advancedContent.audio;
      const clips = projectReviewVoiceover(audio.voiceover, audio.voiceoverSegments);
      expect(clips).toHaveLength(2);
      clips.forEach((clip) => {
        expect(clip.playbackRate).toBe(1);
        expect(clip.duration).toBeCloseTo(3.3);
        expect(clip.sourceOffset).toBe(0.2);
      });
    };
    inspect();
    snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'undo' });
    expect(document(snapshot).advancedContent.audio.voiceover).toEqual([]);
    snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'redo' });
    inspect();
    snapshot = commit(snapshot, {
      id: 'remove-speed',
      at: 3,
      target: 'edit',
      before: speed,
      after: null,
    });
    inspect();
    const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
    expect(reopened).toEqual(snapshot.workspace);
  }
);

it.each([2, 0.5] as const)(
  'restores native voice tempo after removing creation Speed %sx',
  (rate) => {
    const speed: ReviewEdit = {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 8,
      requestedStart: 0,
      requestedEnd: 8,
      rate,
      audio: 'speed',
    };
    let snapshot = commit(initial(), {
      id: 'add-speed',
      at: 1,
      target: 'edit',
      before: null,
      after: speed,
    });
    const before = document(snapshot).advancedContent;
    const voice = anchorReviewVoiceover(
      {
        id: 'voice',
        assetId: 'voice-asset',
        timelineStart: 1,
        sourceOffset: 0.2,
        duration: 2,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
      buildReviewTimeMap(12, [speed])
    );
    snapshot = commit(snapshot, {
      id: 'add-voice',
      at: 2,
      target: 'advancedContent',
      before,
      after: { ...before, audio: { ...before.audio, voiceover: [voice] } },
    });
    const audible = () => {
      const audio = document(snapshot).advancedContent.audio;
      return projectReviewVoiceover(audio.voiceover, audio.voiceoverSegments);
    };
    expect(audible()).toMatchObject([{ playbackRate: 1, duration: 2, sourceOffset: 0.2 }]);
    snapshot = commit(snapshot, {
      id: 'remove-speed',
      at: 3,
      target: 'edit',
      before: speed,
      after: null,
    });
    expect(audible()).toMatchObject([{ playbackRate: 1, duration: 2, sourceOffset: 0.2 }]);
    expect(document(snapshot).advancedContent.audio.voiceover[0]).toMatchObject({
      duration: 2,
      sourceOffset: 0.2,
      timelineStart: rate,
    });
    const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
    expect(reopened).not.toBeNull();
    snapshot = { ...snapshot, workspace: reopened! };
    expect(audible()).toMatchObject([{ playbackRate: 1, duration: 2 }]);
  }
);

it('applies absolute subsequent Speed and reopens old snapshot history without rewriting it', () => {
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 0,
    end: 8,
    requestedStart: 0,
    requestedEnd: 8,
    rate: 2,
    audio: 'speed',
  };
  let snapshot = initial();
  const legacyCommit = (operation: ReviewOperation) => {
    const workspace = parseVideoWorkspace({
      ...snapshot.workspace,
      history: [...snapshot.workspace.history, operation],
      cursor: snapshot.workspace.cursor + 1,
    });
    expect(workspace).not.toBeNull();
    snapshot = { ...snapshot, workspace: workspace! };
  };
  legacyCommit({
    id: 'legacy-speed',
    at: 1,
    target: 'edit',
    before: null,
    after: speed,
    preserveVoiceoverAnchors: true,
  });
  const before = document(snapshot).advancedContent;
  const recording = anchorReviewVoiceover(
    {
      id: 'voice',
      assetId: 'voice',
      timelineStart: 1,
      sourceOffset: 0.4,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0.1,
      fadeOut: 0.2,
    },
    buildReviewTimeMap(12, [speed])
  );
  legacyCommit({
    id: 'legacy-voice',
    at: 2,
    target: 'advancedContent',
    before,
    after: { ...before, audio: { ...before.audio, voiceover: [recording] } },
  });
  const legacyHistory = structuredClone(snapshot.workspace.history);
  const faster = { ...speed, rate: 4 as const };
  snapshot = commit(snapshot, {
    id: 'new-speed',
    at: 3,
    target: 'edit',
    before: speed,
    after: faster,
  });
  const audio = document(snapshot).advancedContent.audio;
  expect(projectReviewVoiceover(audio.voiceover, audio.voiceoverSegments)).toMatchObject([
    { playbackRate: 1, duration: 2, sourceOffset: 0.4 },
  ]);
  expect(snapshot.workspace.history.slice(0, 2)).toEqual(legacyHistory);
  const normalized = document(snapshot).advancedContent;
  snapshot = commit(snapshot, {
    id: 'new-audio-edit',
    at: 4,
    target: 'advancedContent',
    before: normalized,
    after: {
      ...normalized,
      audio: {
        ...normalized.audio,
        voiceover: normalized.audio.voiceover.map((voice) => ({ ...voice, volume: 0.7 })),
      },
    },
  });
  snapshot = commit(snapshot, { id: 'remove', at: 5, target: 'edit', before: faster, after: null });
  const removed = document(snapshot).advancedContent.audio;
  expect(projectReviewVoiceover(removed.voiceover, removed.voiceoverSegments)).toMatchObject([
    { playbackRate: 1, duration: 2, sourceOffset: 0.4, volume: 0.7 },
  ]);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'undo' });
  const undone = document(snapshot).advancedContent.audio;
  expect(projectReviewVoiceover(undone.voiceover, undone.voiceoverSegments)[0]?.playbackRate).toBe(
    1
  );
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'redo' });
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
  expect(reopened).toEqual(snapshot.workspace);
  expect(reopened?.history.slice(0, 2)).toEqual(legacyHistory);
  expect(recording.sourceAnchor).toEqual([{ start: 2, end: 6, offset: 0, duration: 2 }]);
});

it('roundtrips per-cut transition edits through workspace history without shifting montage time', () => {
  let snapshot = initial();
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  snapshot = commit(snapshot, { id: 'add', at: 1, target: 'edit', before: null, after: cut });
  const before = document(snapshot);
  const edited: ReviewEdit = {
    ...cut,
    transition: { type: 'dissolve', before: 0.25, after: 0.75 },
  };
  snapshot = commit(snapshot, {
    id: 'transition',
    at: 2,
    target: 'edit',
    before: cut,
    after: edited,
  });
  expect(document(snapshot).edits).toEqual([edited]);
  expect(buildReviewTimeMap(12, document(snapshot).edits)).toEqual(
    buildReviewTimeMap(12, before.edits)
  );
  expect(document(snapshot).advancedContent).toEqual(before.advancedContent);
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
  expect(reopened).toEqual(snapshot.workspace);
  snapshot = { ...snapshot, workspace: reopened! };
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'undo' });
  expect(document(snapshot).edits).toEqual([cut]);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'redo' });
  expect(document(snapshot).edits).toEqual([edited]);
});

it('attaches preserveAudioAnchors on buffered Cut add/move/delete/undo/redo and survives reopen', () => {
  let snapshot = initial();
  const base = document(snapshot).advancedContent;
  const clip = (id: string, timelineStart: number, duration: number) => ({
    id,
    assetId: `asset:${id}`,
    timelineStart,
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  });
  snapshot = commit(snapshot, {
    id: 'add-audio',
    at: 1,
    target: 'advancedContent',
    before: base,
    after: {
      ...base,
      audio: {
        ...base.audio,
        music: [clip('m-in', 2.5, 1.2), clip('m-across', 4.2, 2)],
        voiceover: [clip('v-in', 2.5, 1.2), clip('v-across', 4.2, 2)],
      },
    },
  });
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const moved: ReviewEdit = {
    ...cut,
    start: 3.5,
    end: 6.5,
    requestedStart: 3.5,
    requestedEnd: 6.5,
  };
  snapshot = commit(snapshot, { id: 'add-cut', at: 2, target: 'edit', before: null, after: cut });
  expect(snapshot.workspace.history[1]).toMatchObject({ preserveAudioAnchors: true });
  expect(document(snapshot).advancedContent.audio.music.map((c) => c.id)).toEqual([
    'm-in',
    'm-across',
  ]);
  expect(document(snapshot).advancedContent.audio.voiceover.map((c) => c.id)).toEqual([
    'v-in',
    'v-across',
  ]);
  snapshot = commit(snapshot, { id: 'move-cut', at: 3, target: 'edit', before: cut, after: moved });
  snapshot = commit(snapshot, { id: 'del-cut', at: 4, target: 'edit', before: moved, after: null });
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
  expect(reopened).toEqual(snapshot.workspace);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'undo' });
  expect(document(snapshot).edits).toEqual([moved]);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'redo' });
  expect(document(snapshot).edits).toEqual([]);
  expect(document(snapshot).advancedContent.audio.music.map((c) => c.id)).toEqual([
    'm-in',
    'm-across',
  ]);
});

it('preserves keyboard, mouse and override placement across Cut, Undo/Redo and reopen locally', () => {
  let snapshot = initial();
  const before = document(snapshot).advancedContent;
  snapshot = commit(snapshot, {
    id: 'add-interactions',
    at: 1,
    target: 'advancedContent',
    before,
    after: {
      ...before,
      interactionTimeline: {
        presses: [
          {
            timeDomain: 'result',
            id: 'k-in',
            family: 'keyboard',
            start: 2.4,
            end: 2.6,
            label: 'K',
            keys: ['K'],
            button: 0,
            x: 0.5,
            y: 0.5,
          },
          {
            timeDomain: 'result',
            id: 'm-after',
            family: 'mouse',
            start: 8.2,
            end: 9.0,
            label: 'Click',
            button: 0,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [
          {
            timeDomain: 'result',
            ref: { kind: 'action', id: 'click-1' },
            start: 3.4,
            end: 3.6,
            enabled: true,
            sourceRange: { start: 1, end: 1.2 },
          },
        ],
      },
    },
  });
  const cut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const moved: ReviewEdit = {
    ...cut,
    start: 3.5,
    end: 6.5,
    requestedStart: 3.5,
    requestedEnd: 6.5,
  };
  snapshot = commit(snapshot, { id: 'add-cut', at: 2, target: 'edit', before: null, after: cut });
  snapshot = commit(snapshot, { id: 'move-cut', at: 3, target: 'edit', before: cut, after: moved });
  snapshot = commit(snapshot, { id: 'del-cut', at: 4, target: 'edit', before: moved, after: null });
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(snapshot.workspace)));
  expect(reopened).toEqual(snapshot.workspace);
  expect(
    document(snapshot).advancedContent.interactionTimeline?.presses.map((p) => [
      p.id,
      p.start,
      p.end,
    ])
  ).toEqual([
    ['k-in', 2.4, 2.6],
    ['m-after', 8.2, 9.0],
  ]);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'undo' });
  expect(document(snapshot).edits).toEqual([moved]);
  snapshot = applyLocalReviewChange(snapshot, { kind: 'history', direction: 'redo' });
  expect(document(snapshot).edits).toEqual([]);
  expect(document(snapshot).advancedContent.interactionTimeline?.overrides[0]).toMatchObject({
    ref: { kind: 'action', id: 'click-1' },
    start: 3.4,
    end: 3.6,
  });
});

it('keeps local edit timing policy for timelineDeleteBatch with exact undo/redo and reopen', async () => {
  const { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS, createReviewTimelineDeleteOperation } =
    await import('../../features/video/review/document');
  const { createQuickEditZoomRegion } = await import('../../features/video/review/advanced/zoom');
  const cut: ReviewEdit = {
    id: 'mixed-cut',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  let snapshot = commit(initial(), {
    id: 'add-zoom',
    at: 1,
    target: 'advancedContent',
    before: document(initial()).advancedContent,
    after: {
      ...document(initial()).advancedContent,
      zoom: {
        enabled: true,
        regions: [
          createQuickEditZoomRegion({ id: 'z-del', at: 5, duration: 1 }),
          createQuickEditZoomRegion({ id: 'z-keep', at: 8, duration: 1 }),
        ],
      },
    },
  });
  snapshot = commit(snapshot, { id: 'add-cut', at: 2, target: 'edit', before: null, after: cut });
  const beforeMixedDoc = document(snapshot);
  const admittedCut = beforeMixedDoc.edits[0]!;
  const projected = applyReviewOperation(
    beforeMixedDoc,
    {
      id: 'proj-cut',
      at: 3,
      target: 'edit',
      before: admittedCut,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    snapshot.workspace.source
  );
  const mixedOp = createReviewTimelineDeleteOperation({
    id: 'mixed-del',
    at: 3,
    edits: [admittedCut],
    before: projected.advancedContent,
    after: {
      ...projected.advancedContent,
      zoom: {
        ...projected.advancedContent.zoom,
        regions: projected.advancedContent.zoom.regions.filter((r) => r.id !== 'z-del'),
      },
    },
  })!;
  const afterMixed = commit(snapshot, mixedOp);
  expect(afterMixed.workspace.history.at(-1)).not.toHaveProperty('preserveResultText');
  expect(document(afterMixed).edits).toEqual([]);
  expect(document(afterMixed).advancedContent.zoom.regions.map((r) => r.id)).toEqual(['z-keep']);
  const undone = applyLocalReviewChange(afterMixed, { kind: 'history', direction: 'undo' });
  expect(document(undone)).toEqual(beforeMixedDoc);
  const redone = applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' });
  expect(document(redone)).toEqual(document(afterMixed));
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(afterMixed.workspace)));
  expect(reopened).toEqual(afterMixed.workspace);
});
