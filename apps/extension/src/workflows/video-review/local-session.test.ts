import { expect, it, vi } from 'vitest';
import { applyLocalReviewChange, prepareReviewSpeechTranscriptChange } from './local-session';
import type {
  VideoWorkspace,
  VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import {
  getAdmittedVideoWorkspaceDocument,
  getAdmittedVideoWorkspaceSnapshot,
  parseAdmittedVideoWorkspace,
  parseVideoWorkspace,
} from '../../composition/persistence/review-workspaces/parser';
import {
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from '../../composition/persistence/review-workspaces/storage-format';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  projectReviewTimeline,
  createReviewEditDeleteOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../features/video/review/document';
import {
  parseReviewOperation,
  reviewOperationEncodedBytes,
} from '../../features/video/review/validation';
import { compactVideoWorkspaceHistory } from '../../composition/persistence/review-workspaces/history-retention';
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

const fullAdmission = vi.hoisted(() => vi.fn());

vi.mock('../../composition/persistence/review-workspaces/parser', async (original) => {
  const actual =
    await original<typeof import('../../composition/persistence/review-workspaces/parser')>();
  return {
    ...actual,
    parseVideoWorkspace(value: unknown) {
      fullAdmission();
      return actual.parseVideoWorkspace(value);
    },
    inspectVideoWorkspace(...args: Parameters<typeof actual.inspectVideoWorkspace>) {
      fullAdmission();
      return actual.inspectVideoWorkspace(...args);
    },
  };
});

vi.mock('../../features/video/review/validation', async (original) => {
  const actual = await original<typeof import('../../features/video/review/validation')>();
  return {
    ...actual,
    parseReviewOperation: vi.fn(actual.parseReviewOperation),
  };
});

vi.mock('../../features/video/review/document', async (original) => {
  const actual = await original<typeof import('../../features/video/review/document')>();
  return {
    ...actual,
    applyReviewOperation: vi.fn(actual.applyReviewOperation),
    replayReviewHistory: vi.fn(actual.replayReviewHistory),
  };
});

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

it('accepts a Cut transition with result-clock words spanning a Freeze', () => {
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const hold: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 5,
    frameDuration: 0.04,
  };
  const source = commit(
    commit(initial(), {
      id: 'add-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: cut,
    }),
    {
      id: 'add-hold',
      at: 2,
      target: 'edit',
      before: null,
      after: hold,
    }
  );
  const content = document(source).advancedContent;
  const phrase = {
    id: 'narration',
    start: 3.5,
    end: 7.5,
    text: 'One two',
    originalText: 'One two',
    revision: 1,
    timingRevision: 1,
    alignment: 'word' as const,
    timeDomain: 'result' as const,
    showInVideo: false,
    words: [
      { text: 'One', start: 3.5, end: 5 },
      { text: 'two', start: 6, end: 7.5 },
    ],
  };
  const withText = commit(source, {
    id: 'text',
    at: 3,
    target: 'advancedContent',
    before: content,
    after: { ...content, text: { version: 1, fragments: [phrase] } },
  });
  const edited = commit(withText, {
    id: 'change-transition',
    at: 4,
    target: 'edit',
    before: cut,
    after: { ...cut, transition: { type: 'dissolve', before: 0.2, after: 0.2 } },
  });
  expect(edited.workspace.history.at(-1)).toHaveProperty('preserveResultText', true);
  expect(document(edited).advancedContent.text?.fragments).toEqual([phrase]);
  const undone = applyLocalReviewChange(edited, { kind: 'history', direction: 'undo' });
  expect(document(undone)).toEqual(document(withText));
  const redone = applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' });
  expect(document(redone)).toEqual(document(edited));
});

it('recovers result-clock words after removing a Cut that covered the phrase', () => {
  const opened = initial();
  const content = document(opened).advancedContent;
  const phrase = {
    id: 'hidden',
    start: 4,
    end: 6,
    text: 'One two',
    originalText: 'One two',
    revision: 1,
    timingRevision: 1,
    alignment: 'word' as const,
    timeDomain: 'result' as const,
    showInVideo: true,
    words: [
      { text: 'One', start: 4, end: 5 },
      { text: 'two', start: 5, end: 6 },
    ],
  };
  const withText = commit(opened, {
    id: 'text',
    at: 1,
    target: 'advancedContent',
    before: content,
    after: { ...content, text: { version: 1, fragments: [phrase] } },
  });
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 3,
    end: 7,
    requestedStart: 3,
    requestedEnd: 7,
  };
  const covered = commit(withText, {
    id: 'cover',
    at: 2,
    target: 'edit',
    before: null,
    after: cut,
  });
  expect(document(covered).advancedContent.text?.fragments[0]?.sourceAnchor?.words).toEqual([
    { text: 'One', start: 0, end: 1 },
    { text: 'two', start: 1, end: 2 },
  ]);
  const restored = commit(covered, {
    id: 'restore',
    at: 3,
    target: 'edit',
    before: cut,
    after: null,
  });
  expect(document(restored).advancedContent.text?.fragments[0]).toMatchObject(phrase);
});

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
  expect(singleDeletes.workspace.history.at(-1)).toHaveProperty('preserveResultText', true);
  expect(grouped.workspace.history.at(-1)).toHaveProperty('preserveResultText', true);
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
  expect(afterMixed.workspace.history.at(-1)).toHaveProperty('preserveResultText', true);
  expect(document(afterMixed).edits).toEqual([]);
  expect(document(afterMixed).advancedContent.zoom.regions.map((r) => r.id)).toEqual(['z-keep']);
  const undone = applyLocalReviewChange(afterMixed, { kind: 'history', direction: 'undo' });
  expect(document(undone)).toEqual(beforeMixedDoc);
  const redone = applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' });
  expect(document(redone)).toEqual(document(afterMixed));
  const reopened = parseVideoWorkspace(JSON.parse(JSON.stringify(afterMixed.workspace)));
  expect(reopened).toEqual(afterMixed.workspace);
});

function loadFrameEffectSnapshot(): ReviewAnnotationEffectSnapshot {
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const sha256 = createHash('sha256').update(source).digest('hex');
  const effect = readReviewAnnotationEffectDocument(source)!;
  return {
    id: `effect:${sha256}`,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effect.id,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
}

function withFrameRadius(
  content: QuickEditAdvancedContent,
  snapshotId: string,
  radius: number
): QuickEditAdvancedContent {
  return {
    ...content,
    annotationEffects: {
      enabled: true,
      instances: [
        {
          id: 'frame-annotation-1',
          snapshotId,
          start: 1,
          end: 3,
          enabled: true,
          attachment: 'content',
          controls: { radius },
          order: 0,
          transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3, rotation: 0 },
        },
      ],
    },
  };
}

function buildAdmittedLongFrameRadiusSnapshot(operationCount = 520): {
  opened: VideoWorkspaceSnapshot;
  frameSnapshot: ReviewAnnotationEffectSnapshot;
  currentRadius: number;
} {
  const base = initial();
  const frameSnapshot = loadFrameEffectSnapshot();
  let currentContent = document(base).advancedContent;
  const history: ReviewOperation[] = [];
  let currentRadius = 18;
  const firstAfter = withFrameRadius(currentContent, frameSnapshot.id, currentRadius);
  history.push({
    id: 'frame-op-0',
    at: 1,
    target: 'advancedContent',
    before: currentContent,
    after: firstAfter,
  });
  currentContent = firstAfter;
  for (let index = 1; index < operationCount; index++) {
    const nextRadius = (index % 60) + 1;
    const after = withFrameRadius(currentContent, frameSnapshot.id, nextRadius);
    history.push({
      id: `frame-op-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before: currentContent,
      after,
    });
    currentContent = after;
    currentRadius = nextRadius;
  }
  const admitted = parseAdmittedVideoWorkspace({
    ...base.workspace,
    effectSnapshots: [frameSnapshot],
    history,
    cursor: history.length,
    updatedAt: history.length + 1,
  });
  expect(admitted).not.toBeNull();
  return {
    opened: { workspace: admitted!, draft: null },
    frameSnapshot,
    currentRadius,
  };
}

it('avoids reparsing and replaying long history on an ordinary advancedContent frame-radius local append', () => {
  const { opened, frameSnapshot, currentRadius } = buildAdmittedLongFrameRadiusSnapshot(520);
  const beforeDoc = document(opened);
  const originalHistory = structuredClone(opened.workspace.history);
  const nextRadius = currentRadius === 24 ? 25 : 24;
  const radiusOp: ReviewOperation = {
    id: 'frame-radius-append',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, nextRadius),
  };

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const updated = commit(opened, radiusOp);

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(replayReviewHistory).not.toHaveBeenCalled();

  expect(updated.workspace.revision).toBe(opened.workspace.revision);
  expect(updated.workspace.history).toHaveLength(521);
  expect(updated.workspace.cursor).toBe(521);
  expect(updated.workspace.history.slice(0, 520)).toEqual(originalHistory);
  expect(updated.workspace.history[520]?.id).toBe(radiusOp.id);

  const coldWorkspace = parseVideoWorkspace(JSON.parse(JSON.stringify(updated.workspace)));
  expect(coldWorkspace).toEqual(updated.workspace);
  const projected = document(updated);
  const coldDocument = replayReviewHistory(
    coldWorkspace!.history,
    coldWorkspace!.cursor,
    coldWorkspace!.source,
    reviewDocumentBaseline(coldWorkspace!)
  );
  expect(projected).toEqual(coldDocument);
  expect(projected.advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
    radius: nextRadius,
  });

  const undone = applyLocalReviewChange(updated, { kind: 'history', direction: 'undo' });
  expect(document(undone)).toEqual(beforeDoc);
  const redone = applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' });
  expect(document(redone)).toEqual(projected);
});

it('rejects malformed frame-radius ops and keeps retention and redo-branch semantics on long history', () => {
  const { opened, frameSnapshot, currentRadius } = buildAdmittedLongFrameRadiusSnapshot(520);
  const beforeDoc = document(opened);
  const nextRadius = currentRadius === 24 ? 25 : 24;
  const validOp: ReviewOperation = {
    id: 'frame-radius-valid',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, nextRadius),
  };

  expect(() => commit(opened, { ...validOp, at: -1 })).toThrow('Invalid review workspace');
  expect(() =>
    commit(opened, {
      ...validOp,
      id: 'frame-radius-out-of-range',
      after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, 999),
    })
  ).toThrow('Invalid review workspace');
  expect(() =>
    commit(opened, {
      ...validOp,
      id: opened.workspace.history[0]!.id,
    })
  ).toThrow('Invalid review workspace');
  const staleRadius = currentRadius === 10 ? 11 : 10;
  expect(() =>
    commit(opened, {
      ...validOp,
      id: 'frame-radius-stale-before',
      before: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, staleRadius),
    })
  ).toThrow('Invalid review workspace');

  let rewound = opened;
  for (let step = 0; step < 5; step++) {
    rewound = applyLocalReviewChange(rewound, { kind: 'history', direction: 'undo' });
  }
  expect(rewound.workspace.cursor).toBe(515);
  const rewoundDoc = document(rewound);
  const branchRadius = 33;
  const branched = commit(rewound, {
    id: 'frame-radius-branch',
    at: 10_001,
    target: 'advancedContent',
    before: rewoundDoc.advancedContent,
    after: withFrameRadius(rewoundDoc.advancedContent, frameSnapshot.id, branchRadius),
  });
  expect(branched.workspace.history).toHaveLength(516);
  expect(branched.workspace.cursor).toBe(516);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(branched.workspace)))).toEqual(
    branched.workspace
  );
  expect(document(branched).advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
    radius: branchRadius,
  });

  const base = initial();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const baseContent = document(base).advancedContent;
  const fullHistory: ReviewOperation[] = [];
  for (let index = 0; index < max - 1; index++) {
    fullHistory.push({
      id: `retention-note-${index}`,
      at: index + 1,
      target: 'annotation',
      before: null,
      after: {
        id: `retention-note-${index}`,
        text: `Note ${index}`,
        anchor: { kind: 'point', time: 1 },
      },
    });
  }
  const initialFrameContent = withFrameRadius(baseContent, frameSnapshot.id, 18);
  fullHistory.push({
    id: 'retention-frame-init',
    at: max,
    target: 'advancedContent',
    before: baseContent,
    after: initialFrameContent,
  });
  const atLimitWorkspace = parseAdmittedVideoWorkspace({
    ...base.workspace,
    effectSnapshots: [frameSnapshot],
    history: fullHistory,
    cursor: fullHistory.length,
    updatedAt: fullHistory.length + 1,
  });
  expect(atLimitWorkspace).not.toBeNull();
  const atLimit: VideoWorkspaceSnapshot = { workspace: atLimitWorkspace!, draft: null };
  const atLimitBefore = document(atLimit);
  const compacted = commit(atLimit, {
    id: 'retention-frame-radius-over-limit',
    at: max + 1,
    target: 'advancedContent',
    before: atLimitBefore.advancedContent,
    after: withFrameRadius(atLimitBefore.advancedContent, frameSnapshot.id, 29),
  });
  expect(compacted.workspace.history).toHaveLength(max);
  expect(compacted.workspace.cursor).toBe(max);
  expect(compacted.workspace.formatVersion).toBe(2);
  expect(compacted.workspace.baseline?.annotations.map((entry) => entry.id)).toEqual([
    'retention-note-0',
  ]);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(compacted.workspace)))).toEqual(
    compacted.workspace
  );
  expect(document(compacted).advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
    radius: 29,
  });
  const compactedUndone = applyLocalReviewChange(compacted, { kind: 'history', direction: 'undo' });
  expect(document(compactedUndone)).toEqual(atLimitBefore);
});

it('keeps consecutive ordinary frame-radius local appends on the fast path while preserving active drafts', () => {
  const { opened, frameSnapshot, currentRadius } = buildAdmittedLongFrameRadiusSnapshot(520);
  const activeDraft = {
    aggregateId: opened.workspace.aggregateId,
    revision: 3,
    annotation: {
      id: 'draft-note',
      text: 'Unsaved note',
      anchor: { kind: 'point' as const, time: 2 },
    },
    before: null,
    updatedAt: 500,
  };
  const withDraft: VideoWorkspaceSnapshot = { workspace: opened.workspace, draft: activeDraft };
  const beforeDoc = document(withDraft);
  const radius1 = currentRadius === 24 ? 25 : 24;
  const radius2 = 30;
  const afterContent1 = withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, radius1);
  const afterContent2 = withFrameRadius(afterContent1, frameSnapshot.id, radius2);

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const after1 = commit(withDraft, {
    id: 'frame-radius-seq-1',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: afterContent1,
  });
  const after2 = commit(after1, {
    id: 'frame-radius-seq-2',
    at: 10_001,
    target: 'advancedContent',
    before: afterContent1,
    after: afterContent2,
  });

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(4);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(4);
  expect(after2.workspace.history).toHaveLength(522);
  expect(after2.workspace.cursor).toBe(522);
  expect(after2.draft).toEqual(activeDraft);

  const coldWorkspace = parseVideoWorkspace(JSON.parse(JSON.stringify(after2.workspace)));
  expect(coldWorkspace).toEqual(after2.workspace);
  expect(document(after2)).toEqual(
    replayReviewHistory(
      coldWorkspace!.history,
      coldWorkspace!.cursor,
      coldWorkspace!.source,
      reviewDocumentBaseline(coldWorkspace!)
    )
  );
  expect(document(after2).advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
    radius: radius2,
  });
});

it('falls back to full workspace parsing for untrusted, mutated, resource-adding, or unpruned-snapshot local appends', () => {
  const { opened, frameSnapshot, currentRadius } = buildAdmittedLongFrameRadiusSnapshot(10);
  const beforeDoc = document(opened);
  const nextRadius = currentRadius === 24 ? 25 : 24;
  const radiusOp: ReviewOperation = {
    id: 'frame-radius-fallback-op',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, nextRadius),
  };

  // Untrusted (plain cloned) workspace must fall back to full parse.
  const untrusted = structuredClone(opened);
  fullAdmission.mockClear();
  const untrustedUpdated = commit(untrusted, radiusOp);
  expect(fullAdmission).toHaveBeenCalledTimes(1);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(untrustedUpdated.workspace)))).toEqual(
    untrustedUpdated.workspace
  );

  // In-place mutated admitted workspace must fall back to full parse.
  const { opened: mutated } = buildAdmittedLongFrameRadiusSnapshot(10);
  mutated.workspace.updatedAt += 1;
  fullAdmission.mockClear();
  commit(mutated, radiusOp);
  expect(fullAdmission).toHaveBeenCalledTimes(1);

  // Adding a project-asset resource binding must fall back to full parse.
  const { opened: resourceBase } = buildAdmittedLongFrameRadiusSnapshot(10);
  const resourceBefore = document(resourceBase).advancedContent;
  const resourceOp: ReviewOperation = {
    id: 'frame-radius-add-voiceover',
    at: 10_002,
    target: 'advancedContent',
    before: resourceBefore,
    after: {
      ...resourceBefore,
      audio: {
        ...resourceBefore.audio,
        voiceover: [
          {
            id: 'voice-1',
            assetId: 'project-asset:voice-1',
            timelineStart: 1,
            sourceOffset: 0,
            duration: 2,
            volume: 1,
            muted: false,
            fadeIn: 0,
            fadeOut: 0,
          },
        ],
      },
    },
  };
  fullAdmission.mockClear();
  const resourceUpdated = commit(resourceBase, resourceOp);
  expect(fullAdmission).toHaveBeenCalledTimes(1);
  expect(document(resourceUpdated).advancedContent.audio.voiceover).toHaveLength(1);

  // Admitted workspace with an unreferenced effectSnapshot must fall back so pruning still runs.
  const base = initial();
  const unprunedAdmitted = parseAdmittedVideoWorkspace({
    ...base.workspace,
    effectSnapshots: [frameSnapshot],
  });
  expect(unprunedAdmitted).not.toBeNull();
  const unprunedSnapshot: VideoWorkspaceSnapshot = { workspace: unprunedAdmitted!, draft: null };
  const unprunedBefore = document(unprunedSnapshot).advancedContent;
  fullAdmission.mockClear();
  const prunedResult = commit(unprunedSnapshot, {
    id: 'prune-unused-snapshot-op',
    at: 10_003,
    target: 'advancedContent',
    before: unprunedBefore,
    after: {
      ...unprunedBefore,
      zoom: { ...unprunedBefore.zoom, enabled: true },
    },
  });
  expect(fullAdmission).toHaveBeenCalledTimes(1);
  expect(prunedResult.workspace.effectSnapshots).toEqual([]);

  // Fast path strictly rejects no-op and missing effectSnapshot references.
  expect(() =>
    commit(opened, {
      id: 'frame-radius-noop',
      at: 10_004,
      target: 'advancedContent',
      before: beforeDoc.advancedContent,
      after: beforeDoc.advancedContent,
    })
  ).toThrow('Invalid review workspace');
  expect(() =>
    commit(opened, {
      id: 'frame-radius-missing-snapshot',
      at: 10_005,
      target: 'advancedContent',
      before: beforeDoc.advancedContent,
      after: withFrameRadius(beforeDoc.advancedContent, `effect:${'b'.repeat(64)}`, nextRadius),
    })
  ).toThrow('Invalid review workspace');
});

function buildColdFormat6FrameRadiusSnapshot(
  operationCount = 520,
  options: { seedText?: boolean } = {}
): {
  opened: VideoWorkspaceSnapshot;
  frameSnapshot: ReviewAnnotationEffectSnapshot;
  currentRadius: number;
} {
  const base = initial();
  const frameSnapshot = loadFrameEffectSnapshot();
  const advanced = createQuickEditAdvancedState();
  if (options.seedText) {
    advanced.text = {
      version: 1,
      fragments: [
        {
          id: 'phrase',
          start: 0,
          end: 2,
          text: '',
          originalText: '',
          revision: 0,
          timingRevision: 0,
          alignment: 'manual',
          timeDomain: 'result',
          showInVideo: false,
        },
      ],
    };
  }
  const baselineContent = reviewAdvancedContentBaseline(advanced);
  let currentContent = baselineContent;
  const history: ReviewOperation[] = [];
  let currentRadius = 18;
  const firstAfter = withFrameRadius(currentContent, frameSnapshot.id, currentRadius);
  history.push({
    id: 'cold-f6-frame-op-0',
    at: 1,
    target: 'advancedContent',
    before: currentContent,
    after: firstAfter,
  });
  currentContent = firstAfter;
  for (let index = 1; index < operationCount; index++) {
    const nextRadius = (index % 60) + 1;
    const after = withFrameRadius(currentContent, frameSnapshot.id, nextRadius);
    history.push({
      id: `cold-f6-frame-op-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before: currentContent,
      after,
    });
    currentContent = after;
    currentRadius = nextRadius;
  }
  const raw: VideoWorkspace = {
    ...base.workspace,
    formatVersion: 4,
    project: {
      name: 'Cold Format 6 local project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: history.length + 1 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baselineContent,
    },
    advanced,
    effectSnapshots: [frameSnapshot],
    history,
    cursor: history.length,
    updatedAt: history.length + 1,
  };
  const head = structuredClone(workspaceStorageHead(raw, ['indexed:v1'], 0));
  const rows = structuredClone(workspaceStorageRows(raw, 0));
  const { inspected } = materializeAndInspectWorkspaceStorage(
    head,
    [...rows].reverse(),
    'retained'
  );
  expect(inspected?.failure).toBeNull();
  expect(inspected?.workspace).not.toBeNull();
  return {
    opened: { workspace: inspected!.workspace!, draft: null },
    frameSnapshot,
    currentRadius,
  };
}

it('keeps Format 6 cold-inspected 520-op workspace on the local fast path for ordinary frame-radius appends', () => {
  const { opened, frameSnapshot, currentRadius } = buildColdFormat6FrameRadiusSnapshot(520);
  const beforeDoc = document(opened);
  const originalHistory = structuredClone(opened.workspace.history);
  const nextRadius = currentRadius === 24 ? 25 : 24;
  const radiusOp: ReviewOperation = {
    id: 'cold-f6-frame-radius-append',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, nextRadius),
  };

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const updated = commit(opened, radiusOp);

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(updated.workspace.history).toHaveLength(521);
  expect(updated.workspace.cursor).toBe(521);
  expect(updated.workspace.history.slice(0, 520)).toEqual(originalHistory);
  expect(updated.workspace.history[520]?.id).toBe(radiusOp.id);

  const coldWorkspace = parseVideoWorkspace(JSON.parse(JSON.stringify(updated.workspace)));
  expect(coldWorkspace).toEqual(updated.workspace);
  expect(document(updated)).toEqual(
    replayReviewHistory(
      coldWorkspace!.history,
      coldWorkspace!.cursor,
      coldWorkspace!.source,
      reviewDocumentBaseline(coldWorkspace!)
    )
  );
  expect(document(updated).advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
    radius: nextRadius,
  });

  // Safety: invalid control values and duplicate ids remain rejected.
  expect(() =>
    commit(updated, {
      id: 'cold-f6-invalid-radius',
      at: 10_001,
      target: 'advancedContent',
      before: document(updated).advancedContent,
      after: withFrameRadius(document(updated).advancedContent, frameSnapshot.id, 999),
    })
  ).toThrow('Invalid review workspace');
  expect(() =>
    commit(updated, {
      id: updated.workspace.history[0]!.id,
      at: 10_002,
      target: 'advancedContent',
      before: document(updated).advancedContent,
      after: withFrameRadius(document(updated).advancedContent, frameSnapshot.id, nextRadius + 1),
    })
  ).toThrow('Invalid review workspace');
});

it('re-establishes fast-path provenance after undo-branch, typing, and compaction fallbacks', () => {
  // 1. Undo + branch fallback -> subsequent tail append must stay on the fast path.
  const { opened: branchBase, frameSnapshot } = buildColdFormat6FrameRadiusSnapshot(520);
  let rewound = applyLocalReviewChange(branchBase, { kind: 'history', direction: 'undo' });
  rewound = applyLocalReviewChange(rewound, { kind: 'history', direction: 'undo' });
  const rewoundDoc = document(rewound);
  const branched = commit(rewound, {
    id: 'cold-f6-branch-op',
    at: 10_000,
    target: 'advancedContent',
    before: rewoundDoc.advancedContent,
    after: withFrameRadius(rewoundDoc.advancedContent, frameSnapshot.id, 33),
  });
  expect(branched.workspace.history).toHaveLength(519);
  const branchedDoc = document(branched);

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const afterBranchTail = commit(branched, {
    id: 'cold-f6-after-branch-tail',
    at: 10_001,
    target: 'advancedContent',
    before: branchedDoc.advancedContent,
    after: withFrameRadius(branchedDoc.advancedContent, frameSnapshot.id, 34),
  });
  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(afterBranchTail.workspace.history).toHaveLength(520);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(afterBranchTail.workspace)))).toEqual(
    afterBranchTail.workspace
  );

  // 2. Typing fallback -> clearing commit -> subsequent tail append must stay on the fast path.
  const { opened: typingBase } = buildColdFormat6FrameRadiusSnapshot(520, { seedText: true });
  const beforeTyping = document(typingBase).advancedContent;
  const afterTypingContent: QuickEditAdvancedContent = {
    ...beforeTyping,
    text: {
      version: 1,
      fragments: beforeTyping.text!.fragments.map((fragment) => ({
        ...fragment,
        text: 'Typed',
        revision: fragment.revision + 1,
      })),
    },
  };
  const typed = applyLocalReviewChange(typingBase, {
    kind: 'typing',
    change: {
      actionId: crypto.randomUUID(),
      writeId: crypto.randomUUID(),
      continuation: false,
      target: { kind: 'text', fragmentId: 'phrase', field: 'text' },
      before: beforeTyping,
      after: afterTypingContent,
      at: 10_010,
    },
  });
  const afterTypingClear = commit(typed, {
    id: 'cold-f6-clear-typing',
    at: 10_011,
    target: 'advancedContent',
    before: afterTypingContent,
    after: withFrameRadius(afterTypingContent, frameSnapshot.id, 41),
  });
  const afterTypingClearDoc = document(afterTypingClear);

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const afterTypingTail = commit(afterTypingClear, {
    id: 'cold-f6-after-typing-tail',
    at: 10_012,
    target: 'advancedContent',
    before: afterTypingClearDoc.advancedContent,
    after: withFrameRadius(afterTypingClearDoc.advancedContent, frameSnapshot.id, 42),
  });
  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(afterTypingTail.workspace)))).toEqual(
    afterTypingTail.workspace
  );

  // 3. Compaction fallback -> preserves provenance and allows subsequent non-compacting tail append on fast path.
  const base = initial();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const advanced = createQuickEditAdvancedState();
  const baselineContent = reviewAdvancedContentBaseline(advanced);
  const fullHistory: ReviewOperation[] = [];
  for (let index = 0; index < max - 1; index++) {
    fullHistory.push({
      id: `cold-compact-note-${index}`,
      at: index + 1,
      target: 'annotation',
      before: null,
      after: {
        id: `cold-compact-note-${index}`,
        text: `Note ${index}`,
        anchor: { kind: 'point', time: 1 },
      },
    });
  }
  const initialFrameContent = withFrameRadius(baselineContent, frameSnapshot.id, 18);
  fullHistory.push({
    id: 'cold-compact-frame-init',
    at: max,
    target: 'advancedContent',
    before: baselineContent,
    after: initialFrameContent,
  });
  const atLimitRaw: VideoWorkspace = {
    ...base.workspace,
    formatVersion: 4,
    project: {
      name: 'Cold Format 6 compaction project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: max + 1 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baselineContent,
    },
    advanced,
    effectSnapshots: [frameSnapshot],
    history: fullHistory,
    cursor: fullHistory.length,
    updatedAt: max + 1,
  };
  const atLimitInspect = materializeAndInspectWorkspaceStorage(
    structuredClone(workspaceStorageHead(atLimitRaw, ['indexed:v1'], 0)),
    structuredClone(workspaceStorageRows(atLimitRaw, 0)),
    'retained'
  );
  expect(atLimitInspect.inspected?.failure).toBeNull();
  const atLimit: VideoWorkspaceSnapshot = {
    workspace: atLimitInspect.inspected!.workspace!,
    draft: null,
  };
  const atLimitBefore = document(atLimit);
  const compacted = commit(atLimit, {
    id: 'cold-compact-over-limit',
    at: max + 1,
    target: 'advancedContent',
    before: atLimitBefore.advancedContent,
    after: withFrameRadius(atLimitBefore.advancedContent, frameSnapshot.id, 29),
  });
  expect(compacted.workspace.history).toHaveLength(max);
  expect(compacted.workspace.baseline?.annotations.map((entry) => entry.id)).toEqual([
    'cold-compact-note-0',
  ]);
  expect(getAdmittedVideoWorkspaceSnapshot(compacted.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(compacted.workspace)).toEqual(document(compacted));

  let compactedRewound = applyLocalReviewChange(compacted, { kind: 'history', direction: 'undo' });
  compactedRewound = applyLocalReviewChange(compactedRewound, {
    kind: 'history',
    direction: 'undo',
  });
  const compactedRewoundDoc = document(compactedRewound);
  const compactedBranched = commit(compactedRewound, {
    id: 'cold-compact-branch',
    at: max + 2,
    target: 'advancedContent',
    before: compactedRewoundDoc.advancedContent,
    after: withFrameRadius(compactedRewoundDoc.advancedContent, frameSnapshot.id, 35),
  });
  expect(compactedBranched.workspace.history).toHaveLength(max - 1);
  const compactedBranchedDoc = document(compactedBranched);

  fullAdmission.mockClear();
  vi.mocked(parseReviewOperation).mockClear();
  vi.mocked(applyReviewOperation).mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const compactedTail = commit(compactedBranched, {
    id: 'cold-compact-tail-append',
    at: max + 3,
    target: 'advancedContent',
    before: compactedBranchedDoc.advancedContent,
    after: withFrameRadius(compactedBranchedDoc.advancedContent, frameSnapshot.id, 36),
  });
  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
  expect(compactedTail.workspace.history).toHaveLength(max);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(compactedTail.workspace)))).toEqual(
    compactedTail.workspace
  );
  const compactedUndone = applyLocalReviewChange(compactedTail, {
    kind: 'history',
    direction: 'undo',
  });
  expect(document(compactedUndone)).toEqual(compactedBranchedDoc);
});

it('retains immutable admitted metadata across Format 6 local appends with untrusted-input isolation', () => {
  const { opened, frameSnapshot, currentRadius } = buildColdFormat6FrameRadiusSnapshot(520);
  const admitted0 = getAdmittedVideoWorkspaceSnapshot(opened.workspace)!;
  expect(admitted0).not.toBeNull();

  const beforeDoc = document(opened);
  const radius1 = currentRadius === 24 ? 25 : 24;
  const radius2 = 30;
  const afterContent1 = withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, radius1);
  const afterContent2 = withFrameRadius(afterContent1, frameSnapshot.id, radius2);

  fullAdmission.mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const after1 = commit(opened, {
    id: 'cold-f6-immutable-meta-1',
    at: 10_000,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: afterContent1,
  });
  const after2 = commit(after1, {
    id: 'cold-f6-immutable-meta-2',
    at: 10_001,
    target: 'advancedContent',
    before: afterContent1,
    after: afterContent2,
  });

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();

  // Stable immutable metadata references across consecutive local appends (no repeated structuredClone).
  expect(after1.workspace.effectSnapshots).toBe(admitted0.effectSnapshots);
  expect(after2.workspace.effectSnapshots).toBe(after1.workspace.effectSnapshots);
  expect(after2.workspace.effectSnapshots?.[0]).toBe(after1.workspace.effectSnapshots?.[0]);
  expect(after1.workspace.baseline).toBe(admitted0.baseline);
  expect(after2.workspace.baseline).toBe(after1.workspace.baseline);
  expect(after1.workspace.project).toBe(admitted0.project);
  expect(after2.workspace.project).toBe(after1.workspace.project);
  expect(after1.workspace.source).toBe(admitted0.source);
  expect(after2.workspace.source).toBe(after1.workspace.source);
  expect(after1.workspace.advanced).toBe(admitted0.advanced);
  expect(after2.workspace.advanced).toBe(after1.workspace.advanced);

  // Old/new snapshot isolation for workspace envelope and history array.
  expect(after1.workspace).not.toBe(opened.workspace);
  expect(after2.workspace).not.toBe(after1.workspace);
  expect(after1.workspace.history).not.toBe(opened.workspace.history);
  expect(after2.workspace.history).not.toBe(after1.workspace.history);
  expect(opened.workspace.history).toHaveLength(520);
  expect(after1.workspace.history).toHaveLength(521);
  expect(after2.workspace.history).toHaveLength(522);

  // Defensive immutability: callers cannot mutate accepted metadata references.
  expect(Object.isFrozen(after2.workspace.effectSnapshots)).toBe(true);
  expect(Object.isFrozen(after2.workspace.effectSnapshots?.[0])).toBe(true);
  expect(Object.isFrozen(after2.workspace.baseline)).toBe(true);
  expect(Object.isFrozen(after2.workspace.project)).toBe(true);
  expect(() => {
    after1.workspace.effectSnapshots![0]!.source = 'tampered';
  }).toThrow(TypeError);
  expect(() => {
    after1.workspace.baseline!.edits.push({
      id: 'tampered-cut',
      kind: 'cut',
      start: 0,
      end: 1,
      requestedStart: 0,
      requestedEnd: 1,
    });
  }).toThrow(TypeError);
  expect(() => {
    after1.workspace.project!.name = 'Tampered';
  }).toThrow(TypeError);
  expect(after2.workspace.effectSnapshots?.[0]?.source).toBe(frameSnapshot.source);
  expect(after2.workspace.baseline?.edits).toEqual([]);
  expect(after2.workspace.project?.name).toBe('Cold Format 6 local project');

  // Mutating the initial mutable parser output after local append cannot alter accepted snapshots.
  opened.workspace.project!.name = 'Mutated opened';
  opened.workspace.effectSnapshots![0]!.source = 'mutated-opened-source';
  expect(after1.workspace.project?.name).toBe('Cold Format 6 local project');
  expect(after2.workspace.project?.name).toBe('Cold Format 6 local project');
  expect(after2.workspace.effectSnapshots?.[0]?.source).toBe(frameSnapshot.source);

  // Mutable untrusted initial workspace must fall back and remain completely isolated.
  const { opened: cleanOpened, currentRadius: untrustedRadius } =
    buildColdFormat6FrameRadiusSnapshot(10);
  const untrusted = structuredClone(cleanOpened);
  const untrustedBefore = document(untrusted).advancedContent;
  const untrustedNextRadius = untrustedRadius === 24 ? 25 : 24;
  fullAdmission.mockClear();
  const untrustedAfter = commit(untrusted, {
    id: 'cold-f6-untrusted-isolation',
    at: 10_002,
    target: 'advancedContent',
    before: untrustedBefore,
    after: withFrameRadius(untrustedBefore, frameSnapshot.id, untrustedNextRadius),
  });
  expect(fullAdmission).toHaveBeenCalledTimes(1);
  untrusted.workspace.project!.name = 'Tampered untrusted';
  untrusted.workspace.effectSnapshots![0]!.source = 'tampered-untrusted-source';
  untrusted.workspace.baseline!.edits.push({
    id: 'tampered-untrusted-cut',
    kind: 'cut',
    start: 0,
    end: 1,
    requestedStart: 0,
    requestedEnd: 1,
  });
  untrusted.workspace.source.duration = 999;
  untrusted.workspace.advanced.zoom.enabled = !untrusted.workspace.advanced.zoom.enabled;
  expect(untrustedAfter.workspace.project?.name).toBe('Cold Format 6 local project');
  expect(untrustedAfter.workspace.effectSnapshots?.[0]?.source).toBe(frameSnapshot.source);
  expect(untrustedAfter.workspace.baseline?.edits).toEqual([]);
  expect(untrustedAfter.workspace.source.duration).toBe(cleanOpened.workspace.source.duration);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(untrustedAfter.workspace)))).toEqual(
    untrustedAfter.workspace
  );
});

function openColdFormat6CapWorkspace(
  history: ReviewOperation[],
  frameSnapshot: ReviewAnnotationEffectSnapshot,
  advanced = createQuickEditAdvancedState()
): VideoWorkspaceSnapshot {
  const base = initial();
  const baselineContent = reviewAdvancedContentBaseline(advanced);
  const raw: VideoWorkspace = {
    ...base.workspace,
    formatVersion: 4,
    project: {
      name: 'Cold Format 6 cap project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: history.length + 1 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baselineContent,
    },
    advanced,
    effectSnapshots: [frameSnapshot],
    history,
    cursor: history.length,
    updatedAt: history.length + 1,
  };
  const { inspected } = materializeAndInspectWorkspaceStorage(
    workspaceStorageHead(raw, ['indexed:v1'], 0),
    workspaceStorageRows(raw, 0),
    'retained'
  );
  expect(inspected?.failure).toBeNull();
  return { workspace: inspected!.workspace!, draft: null };
}

it('compacts cold Format 6 workspace incrementally at maxActions cap with retained effectSnapshots', () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const maxAdvanced = createQuickEditAdvancedState();
  const maxBaseContent = reviewAdvancedContentBaseline(maxAdvanced);
  const maxHistory: ReviewOperation[] = Array.from({ length: max - 1 }, (_, index) => ({
    id: `local-max-note-${index}`,
    at: index + 1,
    target: 'annotation' as const,
    before: null,
    after: {
      id: `local-max-note-${index}`,
      text: `Note ${index}`,
      anchor: { kind: 'point' as const, time: 1 },
    },
  }));
  maxHistory.push({
    id: 'local-max-frame-init',
    at: max,
    target: 'advancedContent',
    before: maxBaseContent,
    after: withFrameRadius(maxBaseContent, frameSnapshot.id, 18),
  });
  const atLimit = openColdFormat6CapWorkspace(maxHistory, frameSnapshot, maxAdvanced);
  const admitted0 = getAdmittedVideoWorkspaceSnapshot(atLimit.workspace)!;
  expect(admitted0).not.toBeNull();
  const beforeDoc = document(atLimit);
  const overflowOp: ReviewOperation = {
    id: 'local-max-radius-over',
    at: max + 1,
    target: 'advancedContent',
    before: beforeDoc.advancedContent,
    after: withFrameRadius(beforeDoc.advancedContent, frameSnapshot.id, 29),
  };
  const expectedMax = compactVideoWorkspaceHistory({
    ...atLimit.workspace,
    history: [...atLimit.workspace.history, overflowOp],
    cursor: atLimit.workspace.cursor + 1,
  }).workspace;

  fullAdmission.mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const compactedMax = commit(atLimit, overflowOp);

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(compactedMax.workspace).toEqual(expectedMax);
  expect(Object.isFrozen(compactedMax.workspace.baseline)).toBe(true);
  expect(compactedMax.workspace.effectSnapshots).toBe(admitted0.effectSnapshots);
  expect(getAdmittedVideoWorkspaceDocument(compactedMax.workspace)).toEqual(document(compactedMax));
  const undoneMax = applyLocalReviewChange(compactedMax, { kind: 'history', direction: 'undo' });
  expect(document(undoneMax)).toEqual(beforeDoc);
  const redoneMax = applyLocalReviewChange(undoneMax, { kind: 'history', direction: 'redo' });
  expect(document(redoneMax)).toEqual(document(compactedMax));
});

it('compacts cold Format 6 workspace incrementally at byte cap with retained effectSnapshots', () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const byteAdvanced = createQuickEditAdvancedState();
  const byteBaseContent = reviewAdvancedContentBaseline(byteAdvanced);
  const byteFrameInit: ReviewOperation = {
    id: 'local-byte-frame-init',
    at: 1000,
    target: 'advancedContent',
    before: byteBaseContent,
    after: withFrameRadius(byteBaseContent, frameSnapshot.id, 20),
  };
  const byteFrameWeight = reviewOperationEncodedBytes(byteFrameInit) + 1;
  const byteLimit = EDITOR_HISTORY_LIMITS.maxBytes - 1 - byteFrameWeight;
  const noteA = {
    id: 'local-byte-note-0',
    text: 'a'.repeat(99_000),
    anchor: { kind: 'point' as const, time: 1 },
  };
  const noteB = {
    id: 'local-byte-note-0',
    text: 'b'.repeat(99_000),
    anchor: { kind: 'point' as const, time: 1 },
  };
  const firstOp: ReviewOperation = {
    id: 'local-byte-note-0',
    at: 1,
    target: 'annotation',
    before: null,
    after: noteA,
  };
  const byteHistory: ReviewOperation[] = [firstOp];
  let totalBytes = reviewOperationEncodedBytes(firstOp) + 1;
  const baseUpdateWeight =
    reviewOperationEncodedBytes({
      id: 'local-byte-note-1',
      at: 2,
      target: 'annotation',
      before: noteA,
      after: noteB,
    }) + 1;
  let current = noteA;
  let idx = 1;
  while (true) {
    const next = current === noteA ? noteB : noteA;
    const weight = baseUpdateWeight + (String(idx).length - 1) + (String(idx + 1).length - 1);
    if (totalBytes + weight > byteLimit) break;
    byteHistory.push({
      id: `local-byte-note-${idx}`,
      at: idx + 1,
      target: 'annotation',
      before: current,
      after: next,
    });
    totalBytes += weight;
    current = next;
    idx++;
  }
  while (byteLimit - totalBytes > 500) {
    const padLength = Math.min(99_000, byteLimit - totalBytes - 300);
    const padOp: ReviewOperation = {
      id: `local-byte-note-${idx}`,
      at: idx + 1,
      target: 'annotation',
      before: null,
      after: {
        id: `local-byte-note-${idx}`,
        text: 'p'.repeat(padLength),
        anchor: { kind: 'point', time: 1 },
      },
    };
    const weight = reviewOperationEncodedBytes(padOp) + 1;
    if (totalBytes + weight > byteLimit) break;
    byteHistory.push(padOp);
    totalBytes += weight;
    idx++;
  }
  byteHistory.push({ ...byteFrameInit, at: byteHistory.length + 1 });
  expect(byteHistory.length).toBeLessThan(max);

  const atByteCap = openColdFormat6CapWorkspace(byteHistory, frameSnapshot, byteAdvanced);
  const byteBeforeDoc = document(atByteCap);
  const byteOverflowOp: ReviewOperation = {
    id: 'local-byte-radius-over',
    at: byteHistory.length + 5,
    target: 'advancedContent',
    before: byteBeforeDoc.advancedContent,
    after: withFrameRadius(byteBeforeDoc.advancedContent, frameSnapshot.id, 31),
  };
  const expectedByte = compactVideoWorkspaceHistory({
    ...atByteCap.workspace,
    history: [...atByteCap.workspace.history, byteOverflowOp],
    cursor: atByteCap.workspace.cursor + 1,
  }).workspace;

  fullAdmission.mockClear();
  vi.mocked(replayReviewHistory).mockClear();

  const compactedByte = commit(atByteCap, byteOverflowOp);

  expect(fullAdmission).not.toHaveBeenCalled();
  expect(replayReviewHistory).not.toHaveBeenCalled();
  expect(compactedByte.workspace).toEqual(expectedByte);
  expect(compactedByte.workspace.history.length).toBeLessThan(byteHistory.length + 1);
  expect(getAdmittedVideoWorkspaceSnapshot(compactedByte.workspace)).not.toBeNull();
});

it('falls back and prunes effectSnapshots when cold Format 6 compaction drops last reference', () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const dropAdvanced = createQuickEditAdvancedState();
  const dropBase = reviewAdvancedContentBaseline(dropAdvanced);
  const dropWithFx = withFrameRadius(dropBase, frameSnapshot.id, 18);
  const dropHistory: ReviewOperation[] = [
    { id: 'local-drop-add', at: 1, target: 'advancedContent', before: dropBase, after: dropWithFx },
    { id: 'local-drop-rem', at: 2, target: 'advancedContent', before: dropWithFx, after: dropBase },
    ...Array.from({ length: max - 2 }, (_, index) => ({
      id: `local-drop-tail-${index}`,
      at: index + 3,
      target: 'annotation' as const,
      before: null,
      after: {
        id: `local-drop-tail-${index}`,
        text: `Tail ${index}`,
        anchor: { kind: 'point' as const, time: 1 },
      },
    })),
  ];
  let dropSnap = openColdFormat6CapWorkspace(dropHistory, frameSnapshot, dropAdvanced);
  const zoomOn = { ...dropBase, zoom: { ...dropBase.zoom, enabled: true } };
  const zoomOff = { ...dropBase, zoom: { ...dropBase.zoom, enabled: false } };
  dropSnap = commit(dropSnap, {
    id: 'local-drop-over-1',
    at: max + 1,
    target: 'advancedContent',
    before: dropBase,
    after: zoomOn,
  });
  dropSnap = commit(dropSnap, {
    id: 'local-drop-over-2',
    at: max + 2,
    target: 'advancedContent',
    before: zoomOn,
    after: zoomOff,
  });
  fullAdmission.mockClear();
  const prunedSnap = commit(dropSnap, {
    id: 'local-drop-over-3',
    at: max + 3,
    target: 'advancedContent',
    before: zoomOff,
    after: zoomOn,
  });
  expect(fullAdmission).toHaveBeenCalled();
  expect(prunedSnap.workspace.effectSnapshots).toEqual([]);
});

it.each([520, EDITOR_HISTORY_LIMITS.maxActions])(
  'admits typing append and continuation without replaying retained history (%i operations)',
  (operationCount) => {
    const { opened } = buildColdFormat6FrameRadiusSnapshot(operationCount, { seedText: true });
    const expectedLength = Math.min(operationCount + 1, EDITOR_HISTORY_LIMITS.maxActions);
    const dropped = operationCount + 1 - expectedLength;
    const actionId = crypto.randomUUID();
    const target = { kind: 'text', fragmentId: 'phrase', field: 'text' } as const;
    let current = opened;
    for (const [index, text] of ['First', 'First and second'].entries()) {
      const before = getAdmittedVideoWorkspaceDocument(current.workspace)!.advancedContent;
      const after = {
        ...before,
        text: {
          ...before.text!,
          fragments: before.text!.fragments.map((fragment) => ({
            ...fragment,
            text,
            revision: fragment.revision + 1,
          })),
        },
      };
      const change = {
        actionId,
        target,
        writeId: crypto.randomUUID(),
        at: 20_000 + index,
        continuation: index > 0,
        before,
        after,
      };
      fullAdmission.mockClear();
      vi.mocked(replayReviewHistory).mockClear();
      vi.mocked(applyReviewOperation).mockClear();
      const next = applyLocalReviewChange(current, { kind: 'typing', change });
      expect(fullAdmission).not.toHaveBeenCalled();
      expect(vi.mocked(replayReviewHistory).mock.calls.every((call) => call[1] === 0)).toBe(true);
      expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(2 + dropped);
      expect(next.workspace.history).toHaveLength(expectedLength);
      expect(next.workspace.history[0]).toBe(opened.workspace.history[dropped]);
      expect(next.workspace.typing).toEqual({
        actionId,
        target,
        writeId: change.writeId,
        operationId: actionId,
      });
      expect(next.workspace.history.at(-1)).toMatchObject({
        id: actionId,
        at: 20_000,
        before: getAdmittedVideoWorkspaceDocument(opened.workspace)!.advancedContent,
        after,
      });
      const cold = parseVideoWorkspace(JSON.parse(JSON.stringify(next.workspace)));
      expect(cold).toEqual(next.workspace);
      expect(getAdmittedVideoWorkspaceDocument(next.workspace)).toEqual(
        getAdmittedVideoWorkspaceDocument(cold)
      );
      if (index === 0) {
        expect(() =>
          applyLocalReviewChange(next, {
            kind: 'typing',
            change: {
              ...change,
              actionId: crypto.randomUUID(),
              continuation: true,
              before: after,
              after: {
                ...after,
                text: {
                  ...after.text,
                  fragments: after.text.fragments.map((fragment) => ({
                    ...fragment,
                    text: 'Invalid continuation',
                    revision: fragment.revision + 1,
                  })),
                },
              },
            },
          })
        ).toThrow('Typing action expired.');
      }
      current = next;
    }
    const undone = applyLocalReviewChange(current, { kind: 'history', direction: 'undo' });
    expect(document(undone)).toEqual(document(opened));
  }
);

it('admits timeline source edits against the current document without replaying the retained history', () => {
  const { opened } = buildColdFormat6FrameRadiusSnapshot(520, { seedText: true });
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 4,
    end: 5,
    requestedStart: 4,
    requestedEnd: 5,
    rate: 2,
    audio: 'speed',
  };
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 8,
    end: 9,
    requestedStart: 8,
    requestedEnd: 9,
  };
  let current = opened;
  const changes: [ReviewEdit | null, ReviewEdit | null][] = [
    [null, speed],
    [speed, { ...speed, rate: 4 }],
    [null, cut],
  ];
  for (const [index, [before, after]] of changes.entries()) {
    fullAdmission.mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    const next = commit(current, {
      id: `fast-timeline-${index}`,
      at: 20_000 + index,
      target: 'edit',
      before,
      after,
    });
    expect(fullAdmission).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(1);
    expect(next.workspace.history[0]).toBe(opened.workspace.history[0]);
    const cold = parseVideoWorkspace(JSON.parse(JSON.stringify(next.workspace)));
    expect(cold).toEqual(next.workspace);
    expect(getAdmittedVideoWorkspaceDocument(next.workspace)).toEqual(
      getAdmittedVideoWorkspaceDocument(cold)
    );
    current = next;
  }
  expect(() =>
    commit(current, {
      id: 'overlap',
      at: 20_004,
      target: 'edit',
      before: null,
      after: {
        ...cut,
        id: 'overlapping-cut',
        start: 8.5,
        requestedStart: 8.5,
        end: 9.5,
        requestedEnd: 9.5,
      },
    })
  ).toThrow('Invalid review workspace');
});

it('reports timeline audio overflow before fast and full admission and allows retry', () => {
  const snapshot = initial();
  snapshot.workspace.advanced.audio.music = [
    {
      id: 'bed',
      assetId: 'music',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 8.69,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      binding: 'timeline',
      timeDomain: 'result',
    },
  ];
  const admitted = parseVideoWorkspace(snapshot.workspace);
  if (!admitted) throw Error('fixture');
  const op = (end: number): ReviewOperation => ({
    id: 'trim',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'part', kind: 'cut', start: 2, end, requestedStart: 2, requestedEnd: end },
  });
  for (const workspace of [admitted, structuredClone(admitted)]) {
    const current = { workspace, draft: null };
    expect(() => commit(current, op(6.85))).toThrow('audio-outside-timeline');
    expect(workspace.cursor).toBe(0);
    expect(commit(current, op(3)).workspace.cursor).toBe(1);
  }
});

it('reopens a single recut after long history and replays its final map', () => {
  const { opened } = buildColdFormat6FrameRadiusSnapshot(520, { seedText: true });
  const cut = {
    kind: 'cut' as const,
    id: 'first',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const seed = commit(opened, { id: 'seed', at: 20000, target: 'edit', before: null, after: cut });
  const doc = getAdmittedVideoWorkspaceDocument(seed.workspace)!;
  const edits = [
    { kind: 'replace' as const, before: doc.edits.find((e) => e.id === cut.id)!, after: null },
    { ...cut, id: 'next' },
  ];
  const projected = projectReviewTimeline(doc, edits, seed.workspace.source);
  const next = commit(seed, {
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    id: 'recut',
    at: 20001,
    target: 'timelineInsertBatch',
    edits,
    before: projected.advancedContent,
    after: projected.advancedContent,
  });
  expect(next.workspace.cursor).toBe(seed.workspace.cursor + 1);
  const cold = parseVideoWorkspace(JSON.parse(JSON.stringify(next.workspace)));
  expect(getAdmittedVideoWorkspaceDocument(cold)).toEqual(projected);
});

it('promotes a legacy buffer once and retains its exact ramp after undo and redo', () => {
  const opening = initial();
  const after = {
    id: 'typing',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    rate: 4,
    audio: 'speed',
    ramp: {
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
    },
  } as const;
  const command = {
    kind: 'commit',
    operation: { id: 'ramp', at: 1, target: 'edit', before: null, after },
    consumeDraft: false,
  } as const;
  const changed = applyLocalReviewChange(opening, command);
  expect(changed.workspace.formatVersion).toBe(6);
  const undone = applyLocalReviewChange(changed, { kind: 'history', direction: 'undo' });
  expect(undone.workspace.formatVersion).toBe(6);
  expect(document(undone).edits).toEqual([]);
  const restored = applyLocalReviewChange(undone, { kind: 'history', direction: 'redo' });
  expect(document(restored).edits).toEqual([after]);
  expect(buildReviewTimeMap(12, document(restored).edits).at(-1)?.resultEnd).toBeCloseTo(6.45);
  expect(opening.workspace.history).toHaveLength(0);
  expect(opening.workspace.formatVersion).toBe(1);
  expect(applyLocalReviewChange(undone, { kind: 'reset' }).workspace.formatVersion).toBe(6);
});
