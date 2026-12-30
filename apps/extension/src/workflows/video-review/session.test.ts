import { inspectVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  withVideoWorkspaceStorageFormat,
  type VideoWorkspace,
  type VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import {
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from '../../composition/persistence/review-workspaces/storage-format';
import { EDITOR_HISTORY_LIMITS } from '../../features/editor-history/policy';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { advanceReviewJob, reviewDraft } from '../../features/video/review/jobs';
import { createVideoReviewSession } from './session';
import type { ReviewOperation } from '../../features/video/review/types';
import { saveReviewSpeechTranscript } from './speech-publication';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { parseReviewOperation } from '../../features/video/review/validation';

const annotation = { id: 'a', text: 'Comment', anchor: { kind: 'point' as const, time: 1 } };
it('reads an exact retained operation across Undo without writes; unavailable storage is not absence', async () => {
  const snapshot = initial();
  snapshot.workspace.history = [
    { id: 'retained', at: 1, target: 'annotation', before: null, after: annotation },
  ];
  const read = vi.fn(async (): Promise<VideoWorkspaceSnapshot | null> => snapshot);
  const write = vi.fn(async () => snapshot);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: read,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
  });
  const operation = await session.readRetainedReviewOperation('retained');
  expect(operation?.id).toBe('retained');
  if (operation) operation.at = 999;
  expect(snapshot.workspace.history[0]?.at).toBe(1);
  expect(await session.readRetainedReviewOperation('absent')).toBeNull();
  read.mockResolvedValueOnce(null);
  await expect(session.readRetainedReviewOperation('retained')).rejects.toThrow('unavailable');
  read.mockRejectedValueOnce(new Error('storage inaccessible'));
  await expect(session.readRetainedReviewOperation('retained')).rejects.toThrow('inaccessible');
  expect(write).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ dirty: false, pending: 0 });
});
function initial(): VideoWorkspaceSnapshot {
  return {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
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

it('keeps only admitted same-duration operations through the initial session clone and first edit', async () => {
  const snapshot = initial();
  const duration = snapshot.workspace.source.duration;
  const note = (id: string) => ({
    id,
    at: 1,
    target: 'annotation' as const,
    before: null,
    after: { ...annotation, id },
  });
  const admitted = parseReviewOperation(note('admitted'), duration)!;
  const otherDuration = parseReviewOperation(note('other-duration'), duration + 1)!;
  const external = Object.freeze(note('external'));
  const raw = note('raw');
  snapshot.workspace.history = [admitted, otherDuration, external, raw];
  snapshot.workspace.cursor = snapshot.workspace.history.length;
  snapshot.draft = {
    aggregateId: snapshot.workspace.aggregateId,
    revision: 1,
    annotation: { ...annotation, id: 'draft' },
    before: null,
    updatedAt: 2,
  };
  const write = vi.fn(async () => snapshot);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: write,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
  });
  try {
    const opened = session.getSnapshot().snapshot;
    expect(opened.workspace.history).not.toBe(snapshot.workspace.history);
    expect(opened.workspace.history[0]).toBe(admitted);
    for (const [index, operation] of [otherDuration, external, raw].entries()) {
      expect(opened.workspace.history[index + 1]).toEqual(operation);
      expect(opened.workspace.history[index + 1]).not.toBe(operation);
    }
    snapshot.workspace.source.width = 800;
    snapshot.draft.annotation.text = 'Changed after opening';
    raw.after.text = 'Changed after opening';
    expect(opened.workspace.source.width).toBe(640);
    expect(opened.draft?.annotation.text).toBe(annotation.text);
    expect(opened.workspace.history[3]).toMatchObject({ after: { text: annotation.text } });

    session.setAutosaveEnabled(false);
    const firstEdit: ReviewOperation = {
      id: 'local-audio',
      at: 2,
      target: 'sourceAudio',
      before: { muted: false, volume: 1 },
      after: { muted: true, volume: 1 },
    };
    await session.commit(firstEdit);
    const edited = session.getSnapshot();
    expect(edited).toMatchObject({ dirty: true, error: null });
    expect(edited.snapshot.workspace.cursor).toBe(5);
    expect(edited.snapshot.workspace.history[0]).toBe(admitted);
    expect(edited.snapshot.workspace.history.at(-1)).toEqual(firstEdit);
    expect(edited.document.advancedContent.audio.original).toEqual(firstEdit.after);
    expect(write).not.toHaveBeenCalled();
  } finally {
    await session.dispose();
  }
});

it('consumes a local draft in the same history buffer and publishes one coherent snapshot', async () => {
  const snapshot = initial();
  const operation: ReviewOperation = {
    id: 'op',
    at: 2,
    target: 'annotation',
    before: null,
    after: annotation,
  };
  const native = vi.fn(
    async (args: { workspace: unknown; draft: unknown; expectedRevision: number }) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace || args.draft !== null) throw new Error('Invalid publication');
      return { workspace: { ...workspace, revision: args.expectedRevision + 1 }, draft: null };
    }
  );
  const unused = vi.fn(async () => snapshot);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: unused,
    saveVideoWorkspaceSnapshot: native,
    saveVideoWorkspaceDraft: unused,
    saveVideoWorkspaceAdvanced: unused,
    commitVideoWorkspace: unused,
    moveVideoWorkspaceHistory: unused,
  });
  try {
    const draft = session.saveDraft(annotation, null);
    const save = session.commit(operation, true);
    expect(session.getSnapshot().pending).toBe(2);
    await Promise.all([draft, save]);
    expect(native).not.toHaveBeenCalled();
    expect(session.getSnapshot().snapshot.draft).toBeNull();
    expect(session.getSnapshot().document.annotations).toEqual([annotation]);
    await session.flush();
    expect(native).toHaveBeenCalledOnce();
    expect(native).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 1,
        expectedSourceAssetId: 'source',
        expectedDraftRevision: null,
        draft: null,
      })
    );
    expect(session.getSnapshot().snapshot.workspace.history).toEqual([operation]);
    expect(session.getSnapshot()).toMatchObject({ dirty: false, pending: 0 });
  } finally {
    await session.dispose();
  }
});

it('durably commits an explicit recording save while autosave stays disabled', async () => {
  const snapshot = initial();
  const operation = {
    id: 'voice-1',
    at: 2,
    target: 'annotation' as const,
    before: null,
    after: annotation,
  };
  const buffered = { ...snapshot, workspace: { ...snapshot.workspace, revision: 2 } };
  const committed = {
    ...buffered,
    workspace: { ...buffered.workspace, revision: 3, cursor: 1, history: [operation] },
  };
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async () => buffered),
    saveVideoWorkspaceAdvanced: vi.fn(async () => snapshot),
    commitVideoWorkspace: vi.fn(async () => committed),
    readVideoWorkspace: vi.fn(async () => committed),
    moveVideoWorkspaceHistory: vi.fn(async () => committed),
  };
  const session = createVideoReviewSession(snapshot, deps);
  session.setAutosaveEnabled(false);
  await session.saveAdvanced(snapshot.workspace.advanced);
  expect(deps.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
  await session.commitDurable(operation);
  expect(deps.saveVideoWorkspaceSnapshot).toHaveBeenCalledOnce();
  expect(deps.commitVideoWorkspace).toHaveBeenCalledWith(
    expect.objectContaining({ expectedRevision: 2, operation })
  );
  expect(session.getSnapshot()).toMatchObject({ autosaveEnabled: false, dirty: false });
});

it('keeps recovery and committed state after failed Save and exposes reload explicitly', async () => {
  const snapshot = initial();
  snapshot.draft = {
    aggregateId: 'recording:r',
    revision: 1,
    annotation,
    before: null,
    updatedAt: 2,
  };
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async () => {
      throw { code: 'conflict' };
    }),
    saveVideoWorkspaceAdvanced: vi.fn(async () => snapshot),
    commitVideoWorkspace: vi.fn(async () => {
      throw { code: 'conflict' };
    }),
    readVideoWorkspace: vi.fn(async () => snapshot),
    moveVideoWorkspaceHistory: vi.fn(async () => snapshot),
  };
  const session = createVideoReviewSession(snapshot, deps);
  await session.commit(
    { id: 'op', at: 2, target: 'annotation', before: null, after: annotation },
    true
  );
  await expect(session.flush()).rejects.toEqual({ code: 'conflict' });
  expect(session.getSnapshot()).toMatchObject({ error: 'conflict', pending: 0, dirty: true });
  expect(session.getSnapshot().document.annotations).toEqual([annotation]);
  await expect(session.flush()).rejects.toThrow();
  await session.reload();
  await session.history('undo');
  expect(session.getSnapshot().error).toBeNull();
  expect(session.getSnapshot().snapshot.draft?.annotation.text).toBe('Comment');
});

it('saves advanced state through the revisioned queue and reports failures as codes', async () => {
  const snapshot = initial();
  const advanced = {
    ...createQuickEditAdvancedState(),
    ui: {
      independentGraphics: true as const,
      mode: 'advanced' as const,
      tracks: { actions: true, zoom: true, audio: false },
      overlaysVisible: true,
    },
  };
  const saved = {
    ...snapshot,
    workspace: { ...snapshot.workspace, revision: 2, advanced },
  };
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async () => saved),
    saveVideoWorkspaceAdvanced: vi.fn(async () => saved),
    commitVideoWorkspace: vi.fn(async () => snapshot),
    readVideoWorkspace: vi.fn(async () => snapshot),
    moveVideoWorkspaceHistory: vi.fn(async () => snapshot),
  };
  const session = createVideoReviewSession(snapshot, deps);
  await session.saveAdvanced(advanced);
  expect(deps.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
  await session.flush();
  expect(deps.saveVideoWorkspaceSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      aggregateId: 'recording:r',
      expectedRevision: 1,
      expectedSourceAssetId: 'source',
      workspace: expect.objectContaining({ advanced }),
    })
  );
  expect(session.getSnapshot().snapshot.workspace.advanced).toEqual(advanced);
  expect(session.getSnapshot().error).toBeNull();
});

it('propagates an advanced save failure as a session error', async () => {
  const snapshot = initial();
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async () => structuredClone(snapshot)),
    saveVideoWorkspaceAdvanced: vi.fn(async () => {
      throw { code: 'invalid' };
    }),
    commitVideoWorkspace: vi.fn(async () => snapshot),
    readVideoWorkspace: vi.fn(async () => snapshot),
    moveVideoWorkspaceHistory: vi.fn(async () => snapshot),
  };
  const session = createVideoReviewSession(snapshot, deps);
  await expect(session.saveAdvanced({ broken: true })).rejects.toMatchObject({ code: 'invalid' });
  expect(session.getSnapshot()).toMatchObject({ error: 'invalid', pending: 0 });
});

it('keeps paused draft, history and advanced edits local, then atomically resumes', async () => {
  const snapshot = initial();
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    readVideoWorkspace: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async (args: { workspace: unknown; draft: unknown }) => {
      const { parseVideoWorkspace } =
        await import('../../composition/persistence/review-workspaces/parser');
      const workspace = parseVideoWorkspace(args.workspace)!;
      return { workspace: { ...workspace, revision: 2 }, draft: null };
    }),
  };
  const session = createVideoReviewSession(snapshot, deps);
  session.setAutosaveEnabled(false);
  await session.saveDraft(annotation, null);
  await session.commit(
    { id: 'paused', at: 2, target: 'annotation', before: null, after: annotation },
    true
  );
  await session.history('undo');
  expect(session.getSnapshot().document.annotations).toEqual([]);
  await session.history('redo');
  await session.saveAdvanced({
    ...snapshot.workspace.advanced,
    ui: { ...snapshot.workspace.advanced.ui, mode: 'advanced' },
  });
  await session.flush();
  expect(session.getSnapshot()).toMatchObject({ dirty: true, autosaveEnabled: false });
  for (const fn of [
    deps.saveVideoWorkspaceDraft,
    deps.commitVideoWorkspace,
    deps.moveVideoWorkspaceHistory,
    deps.saveVideoWorkspaceAdvanced,
    deps.saveVideoWorkspaceSnapshot,
  ])
    expect(fn).not.toHaveBeenCalled();
  session.setAutosaveEnabled(true);
  await session.flush();
  expect(deps.saveVideoWorkspaceSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({ expectedRevision: 1, expectedDraftRevision: null, draft: null })
  );
  expect(session.getSnapshot()).toMatchObject({ dirty: false, autosaveEnabled: true });
  expect(session.getSnapshot().document.annotations).toEqual([annotation]);
});

it.each(['conflict', 'storage'])('retains the paused buffer after %s on resume', async (code) => {
  const snapshot = initial();
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    readVideoWorkspace: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(async () => {
      throw { code };
    }),
  };
  const session = createVideoReviewSession(snapshot, deps);
  session.setAutosaveEnabled(false);
  await session.saveDraft(annotation, null);
  session.setAutosaveEnabled(true);
  await expect(session.flush()).rejects.toThrow();
  expect(session.getSnapshot()).toMatchObject({
    dirty: true,
    error: code,
    snapshot: { draft: { annotation } },
  });
  await session.reload();
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null, snapshot });
});

it('cancels queued resume when paused again before its write starts', async () => {
  const snapshot = initial();
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    readVideoWorkspace: vi.fn(async () => snapshot),
    saveVideoWorkspaceSnapshot: vi.fn(),
  };
  const session = createVideoReviewSession(snapshot, deps);
  session.setAutosaveEnabled(false);
  await session.saveDraft(annotation, null);
  session.setAutosaveEnabled(true);
  session.setAutosaveEnabled(false);
  await session.flush();
  expect(deps.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
  expect(session.getSnapshot().dirty).toBe(true);
});

it('keeps an existing conflict visible when autosave is toggled with a retained local buffer', async () => {
  const snapshot = initial();
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => {
      throw { code: 'conflict' };
    }),
    saveVideoWorkspaceAdvanced: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    readVideoWorkspace: vi.fn(),
    saveVideoWorkspaceSnapshot: vi.fn(async () => {
      throw { code: 'conflict' };
    }),
  };
  const session = createVideoReviewSession(snapshot, deps);
  await session.saveDraft(annotation, null);
  await expect(session.flush()).rejects.toEqual({ code: 'conflict' });
  session.setAutosaveEnabled(false);
  session.setAutosaveEnabled(true);
  expect(session.getSnapshot().error).toBe('conflict');
  expect(deps.saveVideoWorkspaceSnapshot).toHaveBeenCalledOnce();
});

it('retries the same failed speech save using fresh queued history and durable revision', async () => {
  const snapshot = initial();
  snapshot.workspace.advanced.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'project-asset:original',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  let stored = snapshot;
  const commitVideoWorkspace = vi.fn(
    async (
      args: Parameters<
        typeof import('../../composition/persistence/review-workspaces/store').commitVideoWorkspace
      >[0]
    ) => {
      stored = {
        ...stored,
        workspace: {
          ...stored.workspace,
          revision: stored.workspace.revision + 1,
          history: [...stored.workspace.history, args.operation as ReviewOperation],
          cursor: stored.workspace.cursor + 1,
        },
      };
      return stored;
    }
  );
  commitVideoWorkspace.mockRejectedValueOnce(new Error('storage failed'));
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => stored),
    saveVideoWorkspaceSnapshot: vi.fn(async () => stored),
    saveVideoWorkspaceAdvanced: vi.fn(async () => stored),
    commitVideoWorkspace,
    readVideoWorkspace: vi.fn(async () => stored),
    moveVideoWorkspaceHistory: vi.fn(async () => stored),
  };
  const session = createVideoReviewSession(snapshot, deps);
  const transcript = {
    version: 1 as const,
    phrases: [],
    replacements: [],
    profile: { modelId: 'model', voiceId: 'voice', responseFormat: 'wav' as const },
  };
  await expect(
    saveReviewSpeechTranscript(session, { kind: 'voiceover', clipId: 'voice' }, transcript)
  ).rejects.toThrow('storage failed');
  await expect(session.flush()).rejects.toThrow('storage');
  await saveReviewSpeechTranscript(session, { kind: 'voiceover', clipId: 'voice' }, transcript);
  await expect(session.flush()).resolves.toBeUndefined();
  expect(session.getSnapshot().document.advancedContent.audio.voiceover[0]?.transcript).toEqual(
    transcript
  );
  expect(commitVideoWorkspace).toHaveBeenCalledTimes(2);
  expect(commitVideoWorkspace.mock.calls[1]?.[0].expectedRevision).toBe(1);
  expect(stored.workspace.history).toHaveLength(1);
  await saveReviewSpeechTranscript(
    session,
    { kind: 'voiceover', clipId: 'voice' },
    structuredClone(transcript)
  );
  await saveReviewSpeechTranscript(
    session,
    { kind: 'voiceover', clipId: 'voice' },
    {
      ...transcript,
      profile: { responseFormat: 'wav', voiceId: 'voice', modelId: 'model' },
    }
  );
  expect(commitVideoWorkspace).toHaveBeenCalledTimes(2);
  expect(stored.workspace.history).toHaveLength(1);
  deps.saveVideoWorkspaceSnapshot.mockRejectedValueOnce(new Error('history failed'));
  await session.history('undo');
  await expect(session.flush()).rejects.toThrow('history failed');
  await expect(
    saveReviewSpeechTranscript(session, { kind: 'voiceover', clipId: 'voice' }, transcript)
  ).rejects.toThrow('storage');
  await expect(
    saveReviewSpeechTranscript(session, { kind: 'voiceover', clipId: 'voice' }, transcript)
  ).rejects.toThrow('storage');
  expect(commitVideoWorkspace).toHaveBeenCalledTimes(2);
});

it('queues original transcript saves with latest manual gain and preserves history-only accepted speech', async () => {
  const { reviewSpeechTextSignature } =
    await import('../../features/video/review/speech-transcript');
  const snapshot = initial();
  snapshot.workspace.advanced.audio.original.volume = 0.4;
  let stored = structuredClone(snapshot);
  const commitVideoWorkspace = vi.fn(
    async (
      args: Parameters<
        typeof import('../../composition/persistence/review-workspaces/store').commitVideoWorkspace
      >[0]
    ) => {
      stored = {
        ...stored,
        workspace: {
          ...stored.workspace,
          revision: stored.workspace.revision + 1,
          cursor: stored.workspace.cursor + 1,
          history: [...stored.workspace.history, args.operation as ReviewOperation],
        },
      };
      return stored;
    }
  );
  const deps = {
    saveVideoWorkspaceDraft: vi.fn(async () => stored),
    saveVideoWorkspaceSnapshot: vi.fn(async () => stored),
    saveVideoWorkspaceAdvanced: vi.fn(async () => stored),
    commitVideoWorkspace,
    readVideoWorkspace: vi.fn(async () => stored),
    moveVideoWorkspaceHistory: vi.fn(async () => stored),
  };
  const session = createVideoReviewSession(snapshot, deps);
  const profile = { modelId: 'm', voiceId: 'v', responseFormat: 'wav' as const };
  const replacement = {
    id: 'replacement',
    assetId: 'project-asset:generated',
    phraseId: 'phrase',
    revision: 0,
    start: 0,
    end: 1,
    duration: 0.8,
    text: 'word',
    profile,
    textSignature: reviewSpeechTextSignature('word', profile),
    enabled: false,
    originalVolume: 0.25,
  };
  const transcript = { version: 1 as const, phrases: [], replacements: [replacement] };
  await session.saveSpeechTranscript({ kind: 'original' }, 'source', transcript);
  expect(commitVideoWorkspace).toHaveBeenCalledTimes(1);
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(0.4);
  expect(
    session.getSnapshot().document.advancedContent.audio.originalSpeech?.transcript.replacements
  ).toEqual([replacement]);
  await session.saveSpeechTranscript({ kind: 'original' }, 'source', {
    ...transcript,
    replacements: [],
  });
  expect(
    await session.hasDurableSpeechAsset(
      { kind: 'original' },
      'replacement',
      'project-asset:generated'
    )
  ).toBe(true);
  expect(
    await session.hasDurableSpeechAsset({ kind: 'original' }, 'other', 'project-asset:generated')
  ).toBe(false);
  await expect(
    session.saveSpeechTranscript({ kind: 'original' }, 'other', transcript)
  ).rejects.toThrow('changed');
});

it('explicit buffer Save drains earlier edits without a synthetic operation or enabling autosave', async () => {
  const snapshot = initial();
  const saveSnapshot = vi.fn(async (args: { workspace: unknown; draft: unknown }) => {
    const { parseVideoWorkspace, parseVideoWorkspaceDraft } =
      await import('../../composition/persistence/review-workspaces/parser');
    const workspace = parseVideoWorkspace(args.workspace)!;
    return {
      workspace: { ...workspace, revision: 2 },
      draft: parseVideoWorkspaceDraft(args.draft, workspace.source.duration),
    };
  });
  const session = createVideoReviewSession(snapshot, {
    saveVideoWorkspaceSnapshot: saveSnapshot,
    saveVideoWorkspaceDraft: vi.fn(async () => snapshot),
    saveVideoWorkspaceAdvanced: vi.fn(async () => snapshot),
    commitVideoWorkspace: vi.fn(async () => snapshot),
    readVideoWorkspace: vi.fn(async () => snapshot),
    moveVideoWorkspaceHistory: vi.fn(async () => snapshot),
  });
  session.setAutosaveEnabled(false);
  const draft = session.saveDraft(annotation, null);
  const advanced = session.saveAdvanced({
    ...snapshot.workspace.advanced,
    ui: { ...snapshot.workspace.advanced.ui, mode: 'advanced' },
  });
  const saved = await session.saveBuffered();
  await Promise.all([draft, advanced]);
  expect(saveSnapshot).toHaveBeenCalledOnce();
  expect(saved.workspace).toMatchObject({ revision: 2, history: [], cursor: 0 });
  expect(saved.draft?.annotation).toEqual(annotation);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, autosaveEnabled: false, pending: 0 });
  await session.saveBuffered();
  expect(saveSnapshot).toHaveBeenCalledOnce();
});

it('keeps source mute autosave payload independent of unchanged text and preserves replay on reopen', async () => {
  let stored = initial();
  stored.workspace.advanced.text = {
    version: 1,
    fragments: Array.from({ length: 200 }, (_, index) => ({
      id: `text-${index}`,
      start: index / 100,
      end: (index + 1) / 100,
      text: 'Synthetic unchanged content '.repeat(20),
      originalText: '',
      revision: 0,
      timingRevision: 0,
      timeDomain: 'result' as const,
      alignment: 'manual' as const,
      showInVideo: false,
    })),
  };
  const unchangedText = structuredClone(stored.workspace.advanced.text);
  const read = vi.fn(async () => structuredClone(stored));
  const commit = vi.fn(async (request: { operation: unknown; expectedRevision: number }) => {
    expect(request.expectedRevision).toBe(stored.workspace.revision);
    const workspace = parseVideoWorkspace({
      ...stored.workspace,
      history: [...stored.workspace.history.slice(0, stored.workspace.cursor), request.operation],
      cursor: stored.workspace.cursor + 1,
      revision: stored.workspace.revision + 1,
      updatedAt: Date.now(),
    });
    if (!workspace) throw new Error('Invalid committed test workspace');
    stored = { workspace, draft: stored.draft };
    return structuredClone(stored);
  });
  const deps: Parameters<typeof createVideoReviewSession>[1] = {
    readVideoWorkspace: read,
    commitVideoWorkspace: commit,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    saveVideoWorkspaceSnapshot: async (request) => {
      const workspace = parseVideoWorkspace(request.workspace);
      if (!workspace || request.draft !== null) throw new Error('Invalid test snapshot');
      expect(request.expectedRevision).toBe(stored.workspace.revision);
      stored = {
        workspace: { ...workspace, revision: stored.workspace.revision + 1 },
        draft: null,
      };
      return structuredClone(stored);
    },
  };
  const session = createVideoReviewSession(stored, deps);
  const before = session.getSnapshot().document.advancedContent;
  const acknowledge = vi.fn();
  const fail = vi.fn();
  session.stageAutosave(
    'content',
    () => ({
      change: {
        kind: 'content',
        content: {
          ...before,
          audio: { ...before.audio, original: { ...before.audio.original, muted: true } },
        },
      },
      acknowledge,
      fail,
    }),
    { delay: 250 }
  );
  await session.flush();
  const operation = stored.workspace.history[0];
  expect(new TextEncoder().encode(JSON.stringify(operation)).byteLength).toBeLessThan(300);
  expect(operation).toMatchObject({
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: true, volume: 1 },
  });
  expect(acknowledge).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
  const reopened = createVideoReviewSession(structuredClone(stored), deps);
  expect(reopened.getSnapshot().document.advancedContent.audio.original.muted).toBe(true);
  expect(reopened.getSnapshot().document.advancedContent.text).toEqual(unchangedText);
  expect(stored.workspace.history).toHaveLength(1);
});

it('refuses a durable lane edit with track locks until the owner unlocks it', async () => {
  const snapshot = initial();
  snapshot.workspace.advanced.ui.lockedTracks = { source: true, originalAudio: true };
  const operation: ReviewOperation = {
    id: 'gain',
    at: 2,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: false, volume: 0.5 },
  };
  const committed = structuredClone(snapshot);
  committed.workspace.history = [operation];
  committed.workspace.cursor = 1;
  committed.workspace.revision = 2;
  const write = vi.fn(async () => committed);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: async () => snapshot,
    commitVideoWorkspace: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
    moveVideoWorkspaceHistory: write,
  });
  const admitted = vi.fn();
  await expect(session.commitDurable(operation, admitted)).rejects.toThrow(
    'track-locked:original-audio'
  );
  expect(admitted).not.toHaveBeenCalled();
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  expect(write).not.toHaveBeenCalled();
});

it('changes a master atomically while content Undo preserves lane membership', async () => {
  const snapshot = initial();
  snapshot.workspace.advanced.ui.mode = 'advanced';
  snapshot.workspace.advanced.ui.lockedTracks = { actions: true };
  const write = vi.fn(async () => snapshot);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: async () => snapshot,
    commitVideoWorkspace: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
    moveVideoWorkspaceHistory: write,
  });
  session.setAutosaveEnabled(false);
  await session.setTrackControl('actions', { enabled: false });
  expect(session.getSnapshot().snapshot.workspace.advanced.ui).toMatchObject({
    lockedTracks: { actions: true },
    tracks: { actions: false },
  });
  expect(session.getSnapshot().document.advancedContent.actionsEnabled).toBe(false);
  await session.setTrackControl('actions', { enabled: true });
  expect(session.getSnapshot().document.advancedContent.actionsEnabled).toBe(true);
  await session.history('undo');
  expect(session.getSnapshot().document.advancedContent.actionsEnabled).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.actions).toBe(true);
  await session.history('redo');
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.actions).toBe(true);
  expect(session.getSnapshot().document.advancedContent.actionsEnabled).toBe(true);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.actions).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it('rejects a locked track edit atomically and accepts a retry after unlocking', async () => {
  const snapshot = initial();
  snapshot.workspace.advanced.ui.lockedTracks = { source: true, originalAudio: true };
  const write = vi.fn(async () => snapshot);
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: async () => snapshot,
    commitVideoWorkspace: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
    moveVideoWorkspaceHistory: write,
  });
  session.setAutosaveEnabled(false);
  const operation: ReviewOperation = {
    id: 'gain',
    at: 1,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: false, volume: 0.5 },
  };
  const before = session.getSnapshot();
  await expect(session.commit(operation)).rejects.toThrow('track-locked:original-audio');
  expect(session.getSnapshot().document).toBe(before.document);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await session.setTrackControl('originalAudio', { locked: false });
  await session.commit(operation);
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(0.5);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toMatchObject({
    source: true,
  });
  expect(write).not.toHaveBeenCalled();
});

it('serializes project rename with content and publishes metadata without adding Undo history', async () => {
  let stored = initial();
  const rename = vi.fn(async (id: string, revision: number, name: string) => {
    expect(id).toBe(stored.workspace.aggregateId);
    expect(revision).toBe(stored.workspace.revision);
    stored = {
      ...stored,
      workspace: {
        ...stored.workspace,
        revision: revision + 1,
        project: { name, lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 } },
      },
    };
  });
  const read = vi.fn(async () => structuredClone(stored));
  const write = vi.fn(async () => structuredClone(stored));
  const session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
    renameVideoWorkspaceProject: rename,
  });
  await session.rename('Named project');
  expect(session.getSnapshot().snapshot.workspace.project?.name).toBe('Named project');
  expect(session.getSnapshot().snapshot.workspace.history).toEqual([]);
  expect(session.getSnapshot()).toMatchObject({ pending: 0, dirty: false, error: null });
  expect(rename).toHaveBeenCalledOnce();
  await session.dispose();
});

it('retains a rename draft for retry after a storage refusal without blocking content flush', async () => {
  let stored = initial();
  const rename = vi
    .fn(async (_id: string, _revision: number, name: string) => {
      stored = {
        ...stored,
        workspace: {
          ...stored.workspace,
          revision: stored.workspace.revision + 1,
          project: { name, lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 } },
        },
      };
    })
    .mockRejectedValueOnce(new Error('quota'));
  const read = vi.fn(async () => structuredClone(stored));
  const write = vi.fn(async () => structuredClone(stored));
  const session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: write,
    renameVideoWorkspaceProject: rename,
  });
  await expect(session.rename('Retry')).rejects.toThrow('quota');
  expect(session.getSnapshot().snapshot.workspace.project).toBeUndefined();
  await session.flush();
  read.mockRejectedValueOnce(new Error('read unavailable'));
  await expect(session.rename('Retry')).rejects.toThrow('read unavailable');
  await session.flush();
  await session.rename('Retry');
  expect(session.getSnapshot().snapshot.workspace.project?.name).toBe('Retry');
  expect(rename).toHaveBeenCalledTimes(2);
  await session.dispose();
});

it('saves buffered content before New and retries the same stable archive identity after refusal', async () => {
  let stored = initial();
  const read = vi.fn(async () => structuredClone(stored));
  const write = vi.fn(async () => structuredClone(stored));
  const save = vi.fn(async (args: { workspace: unknown }) => {
    const workspace = parseVideoWorkspace(args.workspace);
    if (!workspace) throw new Error('Invalid saved workspace');
    stored = { workspace: { ...workspace, revision: stored.workspace.revision + 1 }, draft: null };
    return structuredClone(stored);
  });
  const create = vi
    .fn(async (args: { expectedRevision: number; newProjectId: string }) => {
      expect(args.expectedRevision).toBe(2);
      expect(args.newProjectId).toBe('recording:quick-project:stable-command');
      expect(stored.workspace.history[0]).toMatchObject({
        target: 'annotation',
        after: annotation,
      });
      return {
        ...stored,
        workspace: { ...stored.workspace, revision: 3, history: [], cursor: 0, createdAt: 2 },
      };
    })
    .mockRejectedValueOnce(new Error('quota'));
  const session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: save,
    createVideoWorkspaceProject: create,
  });
  await session.setAutosaveEnabled(false);
  await session.commit({
    id: 'annotation-change',
    at: 1,
    target: 'annotation',
    before: null,
    after: annotation,
  });
  await expect(session.createProject('stable-command')).rejects.toThrow('quota');
  await session.flush();
  const created = await session.createProject('stable-command');
  expect(created.workspace.cursor).toBe(0);
  expect(created.workspace.createdAt).toBe(2);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0]?.[0]).toEqual(create.mock.calls[1]?.[0]);
  expect(save).toHaveBeenCalledOnce();
  await session.dispose();
});

it('acknowledges compacted Format 6 delta at cap with retained effects without reconcile read', async () => {
  const effectSource = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const sha = createHash('sha256').update(effectSource).digest('hex');
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const frameSnapshot: ReviewAnnotationEffectSnapshot = {
    id: `effect:${sha}`,
    sha256: sha,
    source: effectSource,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effectDoc.id,
    retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
    assets: [],
  };
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const base = initial();
  const advanced = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const withRadius = (radius: number) => ({
    ...baseContent,
    annotationEffects: {
      enabled: true,
      instances: [
        {
          id: 'session-frame-1',
          snapshotId: frameSnapshot.id,
          start: 0.5,
          end: 1.5,
          enabled: true,
          attachment: 'content' as const,
          controls: { radius },
          order: 0,
          transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3, rotation: 0 },
        },
      ],
    },
  });
  const history: ReviewOperation[] = Array.from({ length: max - 1 }, (_, index) => ({
    id: `sess-cap-note-${index}`,
    at: index + 1,
    target: 'annotation' as const,
    before: null,
    after: {
      id: `sess-cap-note-${index}`,
      text: `Note ${index}`,
      anchor: { kind: 'point' as const, time: 1 },
    },
  }));
  const initAfter = withRadius(18);
  history.push({
    id: 'sess-cap-frame-init',
    at: max,
    target: 'advancedContent',
    before: baseContent,
    after: initAfter,
  });
  const raw: VideoWorkspace = {
    ...base.workspace,
    generation: 'gen-session-f6-cap',
    formatVersion: 4,
    project: {
      name: 'Session Format 6 cap project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: max + 1 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baseContent,
    },
    advanced,
    effectSnapshots: [frameSnapshot],
    history,
    cursor: history.length,
    updatedAt: max + 1,
  };
  const { inspected } = materializeAndInspectWorkspaceStorage(
    structuredClone(workspaceStorageHead(raw, ['indexed:v1'], 0)),
    structuredClone(workspaceStorageRows(raw, 0)),
    'retained'
  );
  expect(inspected?.failure).toBeNull();
  const opened = withVideoWorkspaceStorageFormat(
    { workspace: inspected!.workspace!, draft: null },
    7
  );

  const read = vi.fn(async () => opened);
  const saveSnapshot = vi.fn(async () => opened);
  const publishDelta = vi.fn(
    async (
      request: Parameters<
        typeof import('../../composition/persistence/review-workspaces/store').publishVideoWorkspaceDelta
      >[0]
    ) => ({
      aggregateId: request.aggregateId,
      revision: request.expectedRevision + 1,
      draftRevision: null,
      cursor: max,
      historyLength: max,
      historyStart: 1,
      updatedAt: max + 10,
      requestToken: request.requestToken,
    })
  );
  const unused = vi.fn(async () => opened);
  const session = createVideoReviewSession(opened, {
    readVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: saveSnapshot,
    publishVideoWorkspaceDelta: publishDelta,
    commitVideoWorkspace: unused,
    moveVideoWorkspaceHistory: unused,
    saveVideoWorkspaceAdvanced: unused,
    saveVideoWorkspaceDraft: unused,
  });

  try {
    const openedEffectSnapshots = session.getSnapshot().snapshot.workspace.effectSnapshots;
    const overflowOp: ReviewOperation = {
      id: 'sess-cap-radius-over',
      at: max + 2,
      target: 'advancedContent',
      before: initAfter,
      after: withRadius(29),
    };
    await session.commit(overflowOp);
    await session.flush();

    expect(publishDelta).toHaveBeenCalledOnce();
    expect(saveSnapshot).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    const state = session.getSnapshot();
    expect(state).toMatchObject({ dirty: false, pending: 0, error: null });
    expect(state.snapshot.workspace.revision).toBe(opened.workspace.revision + 1);
    expect(state.snapshot.workspace.cursor).toBe(max);
    expect(state.snapshot.workspace.history).toHaveLength(max);
    expect(state.snapshot.workspace.effectSnapshots).toBe(openedEffectSnapshots);
    expect(state.document.advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
      radius: 29,
    });
  } finally {
    await session.dispose();
  }
});

function reviewWriter() {
  let stored = initial();
  let lose = false;
  const session = createVideoReviewSession(stored, {
    saveVideoWorkspaceDraft: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    readVideoWorkspace: async () => structuredClone(stored),
    saveVideoWorkspaceSnapshot: async (args) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace) throw new Error('invalid');
      stored = {
        workspace: { ...workspace, revision: stored.workspace.revision + 1 },
        draft: null,
      };
      if (lose) {
        lose = false;
        throw new Error('storage');
      }
      return stored;
    },
  });
  const submit = (id: string) =>
    session.changeReview((ledger) => {
      const entry = reviewDraft(ledger, id);
      advanceReviewJob(ledger, id, entry.revision, { kind: 'submit' });
      return {
        id: crypto.randomUUID(),
        at: 1,
        target: 'annotation',
        before: null,
        after: { ...annotation, id },
      };
    });
  return {
    session,
    submit,
    ledger: () => stored.workspace.advanced.ui.review!,
    lose: () => {
      lose = true;
    },
  };
}
it('orders review writers and refuses stale claims', async () => {
  const { session, submit, ledger } = reviewWriter();
  await Promise.all([submit('a'), submit('b'), submit('c')]);
  expect(ledger().jobs.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  const rev = ledger().jobs[0]!.revision;
  const change = (kind: 'withdraw' | 'claim') =>
    session.changeReview((value) => {
      advanceReviewJob(value, 'a', rev, { kind });
      return undefined;
    });
  const results = await Promise.allSettled([change('withdraw'), change('claim')]);
  expect(results.map((entry) => entry.status)).toEqual(['fulfilled', 'rejected']);
  expect(ledger().jobs[0]?.state).toBe('draft');
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(3);
  await session.saveAdvanced(initial().workspace.advanced);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.review).toEqual(ledger());
  await session.history('undo');
  await session.history('redo');
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.review?.jobs.at(-1)).toMatchObject({
    id: 'c',
    state: 'draft',
  });
  await session.dispose();
});
it('rejects delayed review writes after replacement', async () => {
  const { session, submit, ledger } = reviewWriter();
  await submit('a');
  const rev = ledger().jobs[0]!.revision;
  const delayed = (value: typeof session) =>
    value.changeReview((next) => {
      advanceReviewJob(next, 'a', rev, { kind: 'claim' });
      return undefined;
    });
  await session.history('undo');
  await submit('a');
  await expect(delayed(session)).rejects.toThrow('stale-review');
  await session.dispose();
  const replacement = reviewWriter();
  await replacement.submit('a');
  await expect(delayed(session)).rejects.toThrow('closed');
  expect(replacement.ledger().jobs[0]?.state).toBe('queued');
  await replacement.session.dispose();
});
it('reconciles review receipt on retry', async () => {
  const { session, submit, ledger, lose } = reviewWriter();
  await submit('a');
  const rev = ledger().jobs[0]!.revision;
  const id = crypto.randomUUID();
  const apply = () =>
    session.changeReview((value) => {
      const entry = advanceReviewJob(value, 'a', rev, { kind: 'claim' });
      advanceReviewJob(value, 'a', entry.revision, { kind: 'applied', requestId: id });
      return {
        id,
        at: 2,
        target: 'annotation',
        before: null,
        after: { ...annotation, id: 'other' },
      };
    });
  lose();
  await apply().catch(() => undefined);
  await expect(apply()).rejects.toThrow();
  expect(ledger().jobs[0]?.applied).toEqual([id]);
  expect(
    session.getSnapshot().snapshot.workspace.history.filter((item) => item.id === id)
  ).toHaveLength(1);
  await session.dispose();
});

it('protects a locked track from reset and history, then accepts an explicit unlock and retry', async () => {
  const snapshot = initial();
  const session = createVideoReviewSession(snapshot);
  session.setAutosaveEnabled(false);
  await session.commit({
    id: 'volume',
    at: 1,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: false, volume: 0.5 },
  });
  await session.setTrackControl('originalAudio', { locked: true });
  const saved = session.getSnapshot();
  await expect(session.history('undo')).rejects.toThrow('track-locked:original-audio');
  await expect(session.reset()).rejects.toThrow('track-locked:original-audio');
  expect(session.getSnapshot().document).toBe(saved.document);
  expect(session.getSnapshot().error).toBeNull();
  await session.setTrackControl('originalAudio', { locked: false });
  await session.reset();
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1);
});

it('keeps graphics ownership when a delayed settings capture predates a switch', async () => {
  const snapshot = initial();
  delete snapshot.workspace.advanced.ui.independentGraphics;
  const advanced = structuredClone(snapshot.workspace.advanced);
  const session = createVideoReviewSession(snapshot);
  session.setAutosaveEnabled(false);
  await session.setTrackControl('annotationEffects', { enabled: true });
  await session.saveAdvanced(advanced);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics).toBe(true);
});

it('allows output visibility on locked tracks and preserves it across delayed chrome saves', async () => {
  const snapshot = initial();
  snapshot.workspace.advanced.ui.mode = 'advanced';
  snapshot.workspace.advanced.ui.tracks = {
    ...snapshot.workspace.advanced.ui.tracks,
    zoom: true,
    mouse: true,
    voiceover: true,
    originalAudio: true,
  };
  snapshot.workspace.advanced.zoom.enabled = true;
  const staleAdvanced = structuredClone(snapshot.workspace.advanced);
  const session = createVideoReviewSession(snapshot);
  session.setAutosaveEnabled(false);

  await Promise.all([
    session.setTrackControl('zoom', { locked: true }),
    session.setTrackControl('mouse', { locked: true }),
    session.setTrackControl('voiceover', { locked: true }),
    session.setTrackControl('originalAudio', { locked: true }),
  ]);

  // Track inclusion and output visibility remain allowed on locked tracks.
  await Promise.all([
    session.setTrackControl('zoom', { enabled: false }),
    session.setTrackControl('mouse', { outputVisible: false }),
    session.setTrackControl('voiceover', { outputVisible: false }),
    session.setTrackControl('originalAudio', { outputVisible: false }),
  ]);

  const after = session.getSnapshot();
  expect(after.snapshot.workspace.advanced.ui.tracks.zoom).toBe(false);
  expect(after.document.advancedContent.zoom.enabled).toBe(true);
  expect(after.snapshot.workspace.advanced.ui.outputVisibility).toEqual({
    mouse: false,
    voiceover: false,
  });
  expect(after.document.advancedContent.audio.original.muted).toBe(true);

  // Delayed chrome autosave cannot overwrite ordered outputVisibility state.
  await session.saveAdvanced(staleAdvanced);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toEqual({
    mouse: false,
    voiceover: false,
  });

  // Authored content mutations on locked tracks remain blocked.
  await expect(
    session.commit({
      id: 'locked-volume',
      at: 2,
      target: 'sourceAudio',
      before: { muted: true, volume: 1 },
      after: { muted: true, volume: 0.4 },
    })
  ).rejects.toThrow('track-locked:original-audio');

  await session.dispose();
});

it(
  'establishes independentGraphics on Graphics output visibility including locked rows, ' +
    'delayed chrome saves, and undo',
  async () => {
    const { createReviewRectangle } =
      await import('../../features/video/review/annotation-effects/shape');
    const { resolveQuickEditEffectiveState } =
      await import('../../features/video/review/advanced/effective');
    const { usesPreviousGraphicsSwitch } =
      await import('../../features/video/review/advanced/track-controls');
    const snapshot = initial();
    snapshot.workspace.advanced.ui.mode = 'advanced';
    snapshot.workspace.advanced.ui.tracks = {
      ...snapshot.workspace.advanced.ui.tracks,
      zoom: true,
      annotationEffects: true,
    };
    snapshot.workspace.advanced.zoom.enabled = false;
    delete snapshot.workspace.advanced.ui.independentGraphics;
    snapshot.workspace.advanced.annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips: [createReviewRectangle(0, 3, 0, true)],
    };
    const staleChrome = structuredClone(snapshot.workspace.advanced);
    const session = createVideoReviewSession(snapshot);
    session.setAutosaveEnabled(false);

    const readEffective = () => {
      const current = session.getSnapshot();
      return {
        advanced: { ...current.snapshot.workspace.advanced, ...current.document.advancedContent },
      };
    };

    expect(usesPreviousGraphicsSwitch(readEffective().advanced)).toBe(true);
    expect(
      resolveQuickEditEffectiveState(readEffective().advanced).annotationEffects
    ).toBeUndefined();

    await session.setTrackControl('annotationEffects', { locked: true });
    await session.setTrackControl('annotationEffects', { outputVisible: false });
    await session.setTrackControl('zoom', { outputVisible: true });

    const afterDisable = readEffective().advanced;
    expect(afterDisable.ui.independentGraphics).toBe(true);
    expect(afterDisable.annotationEffects?.enabled).toBe(false);
    expect(usesPreviousGraphicsSwitch(afterDisable)).toBe(false);
    expect(resolveQuickEditEffectiveState(afterDisable).annotationEffects).toBeUndefined();

    // Delayed chrome save predating the switch cannot clear independentGraphics.
    await session.saveAdvanced(staleChrome);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics).toBe(true);

    // Undo restores enabled while preserving independentGraphics.
    await session.history('undo');
    await session.history('undo');
    const afterUndo = readEffective().advanced;
    expect(afterUndo.annotationEffects?.enabled).toBe(true);
    expect(afterUndo.ui.independentGraphics).toBe(true);
    expect(resolveQuickEditEffectiveState(afterUndo).annotationEffects?.shapeClips).toHaveLength(1);

    await session.dispose();
  }
);

it.each([
  { dirty: false, code: 'storage' },
  { dirty: true, code: 'storage' },
  { dirty: false, code: 'conflict' },
  { dirty: false, code: 'invalid' },
])(
  'rolls back a refused first cover without losing edits ($code, dirty $dirty)',
  async ({ dirty, code }) => {
    const snapshot = initial();
    const automatic = new Blob(['initial']);
    const rejected = new Blob(['rejected']);
    const replacement = new Blob(['replacement']);
    const write = vi.fn(async () => snapshot);
    const save = vi.fn(async ({ workspace }: { workspace: unknown }) => ({
      workspace: { ...(workspace as VideoWorkspace), revision: 2 },
      draft: null,
    }));
    save.mockRejectedValueOnce({ code });
    const session = createVideoReviewSession(
      snapshot,
      {
        readVideoWorkspace: vi.fn(async () => null),
        commitVideoWorkspace: write,
        moveVideoWorkspaceHistory: write,
        saveVideoWorkspaceAdvanced: write,
        saveVideoWorkspaceDraft: write,
        saveVideoWorkspaceSnapshot: save,
      },
      { mediaId: 'original', createdAt: 1, generation: null },
      Promise.resolve(automatic)
    );
    session.setAutosaveEnabled(false);
    try {
      if (dirty)
        await session.commit({
          id: 'note',
          at: 1,
          target: 'annotation',
          before: null,
          after: annotation,
        });
      const observed = vi.fn();
      const unsubscribe = session.subscribe(() => observed(session.getSnapshot()));
      await expect(session.setProjectCover(rejected)).rejects.toMatchObject({ code });
      unsubscribe();
      expect(observed).toHaveBeenLastCalledWith(session.getSnapshot());
      expect(session.getSnapshot()).toMatchObject({
        error: code === 'storage' ? null : code,
        dirty,
        saving: false,
        pending: 0,
      });
      expect(session.hasPendingOriginal()).toBe(true);
      expect(await session.readProjectCover()).toBe(automatic);
      if (code !== 'storage') return;
      if (dirty) await session.saveBuffered();
      else await session.setProjectCover(replacement);
      expect(save).toHaveBeenCalledTimes(2);
      expect(save).toHaveBeenLastCalledWith(
        expect.objectContaining({
          initialCover: dirty ? automatic : replacement,
          explicitCover: !dirty,
        })
      );
      expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(dirty ? 1 : 0);
      expect(session.hasPendingOriginal()).toBe(false);
    } finally {
      await session.dispose();
    }
  }
);

it('saves a complete ramp while undone and reopens redo after a lost acknowledgement', async () => {
  const snapshot = initial();
  snapshot.workspace.source.duration = 12;
  let durable = snapshot;
  const write = vi.fn(async () => snapshot);
  const publish = vi.fn(async (args: { workspace: unknown; expectedRevision: number }) => {
    const checked = inspectVideoWorkspace(args.workspace, readSpeedRamps);
    if (!checked.workspace || durable.workspace.revision !== args.expectedRevision)
      throw new Error('invalid');
    durable = {
      workspace: { ...checked.workspace, revision: args.expectedRevision + 1 },
      draft: null,
    };
    if (args.expectedRevision === 1) throw new Error('lost acknowledgement');
    return durable;
  });
  const deps = {
    readVideoWorkspace: async () => durable,
    commitVideoWorkspace: write,
    moveVideoWorkspaceHistory: write,
    saveVideoWorkspaceAdvanced: write,
    saveVideoWorkspaceDraft: write,
    saveVideoWorkspaceSnapshot: publish,
  };
  const session = createVideoReviewSession(snapshot, deps);
  session.setAutosaveEnabled(false);
  try {
    const motion = SpeedRamp.create(
      { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
      { mode: 'speed', rate: 4 }
    );
    const edit = {
      id: 'typing',
      kind: 'speed',
      start: 2,
      end: 10,
      requestedStart: 2,
      requestedEnd: 10,
      rate: 4,
      audio: 'speed',
      ramp: motion.store(),
    } as const;
    await session.commit({ id: 'local-speed', at: 1, target: 'edit', before: null, after: edit });
    await session.history('undo');

    await expect(session.saveBuffered()).rejects.toThrow('lost acknowledgement');
    expect(session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    await session.saveBuffered();
    expect(publish).toHaveBeenCalledOnce();
    expect(durable.workspace).toMatchObject({ formatVersion: 6, cursor: 0, revision: 2 });
    const reopened = createVideoReviewSession(durable, deps);
    reopened.setAutosaveEnabled(false);
    try {
      await reopened.history('redo');
      expect(reopened.getSnapshot().document.edits).toEqual([edit]);
      await reopened.saveBuffered();
      expect(durable.workspace).toMatchObject({ formatVersion: 6, cursor: 1, revision: 3 });
    } finally {
      await reopened.dispose();
    }
    expect(write).not.toHaveBeenCalled();
    expect(snapshot.workspace.history).toHaveLength(0);
  } finally {
    await session.dispose();
  }
});
