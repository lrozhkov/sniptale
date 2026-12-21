import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewOperation } from '../../features/video/review/types';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { createVideoReviewSession } from './session';
import { projectReviewWorkspace } from './session-durable-access';
import type { ReviewSessionPersistence } from './session-types';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { createReviewMusicAttachment } from './music-library';
import { reviewSpeechPublicationBasis } from './speech-publication-state';
import { importedAudioClip, prepareReviewAudio } from './audio-import';
import { reviewWorkspaceHasAudioClip } from '../../composition/persistence/review-workspaces/asset-refs';

vi.mock('./audio-import', async (original) => ({
  ...(await original<typeof import('./audio-import')>()),
  prepareReviewAudio: vi.fn(),
}));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(holdFirst = true, seedText = false, firstProject = false) {
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:buffer',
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
  if (firstProject) {
    stored.workspace.aggregateId = 'recording:quick-project:first';
    stored.workspace.sourceMediaId = 'recording:buffer';
    stored.workspace.generation = 'first-project-generation';
  }
  if (seedText)
    stored.workspace.advanced.text = {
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
  const entered = deferred();
  const release = deferred();
  let active = 0;
  let maximumActive = 0;
  let calls = 0;
  let failNext = false;
  let loseNextAck = false;
  const writes: VideoWorkspaceSnapshot[] = [];
  const original = firstProject
    ? { mediaId: 'recording:buffer', createdAt: 1, generation: null }
    : undefined;
  const onFirstSave = vi.fn();
  const write = async (expectedRevision: number, raw: unknown, draft: unknown) => {
    calls++;
    active++;
    maximumActive = Math.max(maximumActive, active);
    try {
      if (calls === 1) {
        entered.resolve();
        if (holdFirst) await release.promise;
      }
      if (failNext) {
        failNext = false;
        throw new Error('Storage unavailable');
      }
      expect(expectedRevision).toBe(stored.workspace.revision);
      const workspace = parseVideoWorkspace(raw);
      if (!workspace || draft !== null) throw new Error('Invalid controlled publication');
      stored = { workspace: { ...workspace, revision: expectedRevision + 1 }, draft: null };
      writes.push(structuredClone(stored));
      if (loseNextAck) {
        loseNextAck = false;
        throw new Error('Acknowledgement lost');
      }
      return structuredClone(stored);
    } finally {
      active--;
    }
  };
  const read = async () => structuredClone(stored);
  const deps: ReviewSessionPersistence = {
    acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
    readVideoWorkspace: async () => (firstProject && !writes.length ? null : read()),
    onFirstSave,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    saveVideoWorkspaceSnapshot: (request) => {
      if (firstProject) expect(request.original).toEqual(writes.length ? undefined : original);
      return write(request.expectedRevision, request.workspace, request.draft);
    },
    commitVideoWorkspace: (request) =>
      write(
        request.expectedRevision,
        {
          ...stored.workspace,
          history: [
            ...stored.workspace.history.slice(0, stored.workspace.cursor),
            request.operation,
          ],
          cursor: stored.workspace.cursor + 1,
        },
        null
      ),
  };
  return {
    session: createVideoReviewSession(stored, deps, original),
    onFirstSave,
    entered,
    release,
    read,
    writes,
    calls: () => calls,
    maximumActive: () => maximumActive,
    failNext: () => {
      failNext = true;
    },
    loseNextAck: () => {
      loseNextAck = true;
    },
    externalWrite: () => {
      stored = {
        ...stored,
        workspace: {
          ...stored.workspace,
          revision: stored.workspace.revision + 1,
          history: [note('external')],
          cursor: 1,
        },
      };
    },
    replaceSource: () => {
      stored = {
        workspace: { ...stored.workspace, sourceAssetId: 'replacement', revision: 1, createdAt: 2 },
        draft: null,
      };
    },
  };
}

function note(id: string): ReviewOperation {
  return {
    id,
    at: 1,
    target: 'annotation',
    before: null,
    after: { id, text: 'Synthetic note', anchor: { kind: 'point', time: 1 } },
  };
}

it.each(['failed', 'lost acknowledgement'] as const)(
  'opens without a write and retries the first Quick Edit save after %s',
  async (outcome) => {
    const f = fixture(false, false, true);
    const initial = f.session.getSnapshot().snapshot;
    f.session.setAutosaveEnabled(false);
    await f.session.saveAdvanced(initial.workspace.advanced);
    await f.session.saveBuffered();
    expect(f.calls()).toBe(0);
    expect(f.onFirstSave).not.toHaveBeenCalled();

    await f.session.commit(note('first-edit'));
    if (outcome === 'failed') f.failNext();
    else f.loseNextAck();
    await expect(f.session.saveBuffered()).rejects.toThrow();
    expect(f.onFirstSave).not.toHaveBeenCalled();
    const saved = await f.session.saveBuffered();
    expect(f.calls()).toBe(outcome === 'failed' ? 2 : 1);
    expect(f.writes).toHaveLength(1);
    expect(saved.workspace.history).toHaveLength(1);
    expect(saved.workspace.sourceMediaId).toBe('recording:buffer');
    expect(f.onFirstSave).toHaveBeenCalledExactlyOnceWith(saved);
    await f.session.dispose();
  }
);

it.each(['failed', 'lost acknowledgement'] as const)(
  'reconciles the first explicit document operation after %s without repeating it',
  async (outcome) => {
    const f = fixture(false, false, true);
    const operation = note('first-operation');
    if (outcome === 'failed') f.failNext();
    else f.loseNextAck();
    await expect(f.session.commitDurable(operation)).rejects.toThrow();
    await expect(f.session.recoverDurableOperation(operation, 1, { kind: 'text' })).resolves.toBe(
      outcome === 'lost acknowledgement'
    );
    if (outcome === 'failed') await f.session.commitDurable(operation);
    expect(f.calls()).toBe(outcome === 'failed' ? 2 : 1);
    expect(f.writes).toHaveLength(1);
    expect(f.session.getSnapshot().snapshot.workspace.history).toEqual([operation]);
    expect(f.onFirstSave).toHaveBeenCalledOnce();
    await f.session.dispose();
  }
);

it.each(['refused', 'lost acknowledgement'] as const)(
  'retries the first uploaded music attachment after %s',
  async (outcome) => {
    const f = fixture(false, false, true);
    const asset = (name: string) => ({
      assetId: `project-asset:${name}`,
      duration: 1,
      protect: vi.fn(async () => undefined),
      publish: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      discard: vi.fn(async () => undefined),
    });
    const first = asset('first');
    const replacement = asset('replacement');
    const prepare = vi.mocked(prepareReviewAudio);
    prepare.mockReset().mockResolvedValueOnce(first).mockResolvedValueOnce(replacement);
    const clipId = 'music-add';
    const operation = createReviewMusicAttachment({
      selection: { kind: 'file', file: new File(['music'], 'one.wav', { type: 'audio/wav' }) },
      aggregateId: f.session.getSnapshot().snapshot.workspace.aggregateId,
      clipId,
      signal: new AbortController().signal,
      assertCurrentTarget() {},
      async attach(assetId, duration) {
        const before = f.session.getSnapshot().document.advancedContent;
        const clip = { ...importedAudioClip(assetId, duration, 0, 2), id: clipId };
        try {
          await f.session.commitDurable({
            id: `insert:${assetId}`,
            at: 1,
            target: 'advancedContent',
            before,
            after: { ...before, audio: { ...before.audio, music: [clip] } },
          });
        } catch (error) {
          if (reviewWorkspaceHasAudioClip((await f.read()).workspace, clipId, assetId))
            await f.session.reload();
          throw error;
        }
      },
      async hasDurableReference(assetId) {
        return reviewWorkspaceHasAudioClip((await f.read()).workspace, clipId, assetId);
      },
    });

    if (outcome === 'refused') f.failNext();
    else f.loseNextAck();
    await expect(operation.run()).rejects.toThrow();
    if (outcome === 'refused') {
      expect(first.cancel).toHaveBeenCalledOnce();
      expect(f.session.getSnapshot().document.advancedContent.audio.music).toEqual([]);
    } else {
      expect(first.cancel).not.toHaveBeenCalled();
      expect(f.onFirstSave).toHaveBeenCalledOnce();
    }
    const accepted = outcome === 'refused' ? replacement : first;
    await expect(operation.run()).resolves.toMatchObject({ assetId: accepted.assetId });
    expect(accepted.publish).toHaveBeenCalledOnce();
    expect(f.session.getSnapshot().document.advancedContent.audio.music).toEqual([
      expect.objectContaining({ assetId: accepted.assetId }),
    ]);
    expect(f.writes).toHaveLength(1);
    await f.session.commitDurable(note('later-edit'));
    expect(f.writes).toHaveLength(2);
    expect(f.onFirstSave).toHaveBeenCalledOnce();
    await f.session.dispose();
  }
);

it('discards a refused first speech publication before admitting a new prepared attempt', async () => {
  const f = fixture(false, false, true);
  const state = f.session.getSnapshot();
  const target = { kind: 'original' as const };
  const changes = (text: string) => [
    {
      target,
      ...reviewSpeechPublicationBasis(state.snapshot, state.document, target),
      transcript: {
        version: 1 as const,
        replacements: [],
        phrases: [
          {
            id: 'phrase',
            start: 0,
            end: 1,
            text,
            originalText: text,
            revision: 0,
            alignment: 'range' as const,
          },
        ],
      },
    },
  ];
  const receipt = f.session.createSpeechPublicationReceipt();
  f.failNext();
  await expect(f.session.publishSpeechTranscripts(changes('Refused.'), receipt)).rejects.toThrow();
  expect(f.session.getSnapshot().snapshot.workspace.history).toEqual([]);
  await expect(
    f.session.recoverSpeechPublication(receipt, { discardUncommittedAttempt: true })
  ).resolves.toBe(false);
  await expect(f.session.flush()).resolves.toBeUndefined();
  await f.session.reset();
  expect(f.writes).toHaveLength(0);
  await f.session.publishSpeechTranscripts(changes('Accepted.'), receipt);
  expect(f.writes).toHaveLength(1);
  expect(
    f.session.getSnapshot().document.advancedContent.audio.originalSpeech?.transcript.phrases
  ).toMatchObject([{ text: 'Accepted.' }]);
  await f.session.dispose();
});

it('adopts an exact first-save receipt before accepting another local edit', async () => {
  const f = fixture(false, false, true);
  const first = note('first');
  const later = note('later');
  f.loseNextAck();
  await expect(f.session.commitDurable(first)).rejects.toThrow('Acknowledgement lost');
  expect(f.session.getSnapshot().snapshot.workspace.history).toEqual([]);
  await f.session.commit(later);
  const saved = await f.session.saveBuffered();
  expect(saved.workspace.history).toEqual([first, later]);
  expect(f.onFirstSave).toHaveBeenCalledOnce();
  expect(f.writes).toHaveLength(2);
  await f.session.dispose();
});

function stageContent(
  session: ReturnType<typeof createVideoReviewSession>,
  value: number,
  typing = false
) {
  const before = session.getSnapshot().document.advancedContent;
  const content = typing
    ? {
        ...before,
        text: {
          version: 1 as const,
          fragments: before.text!.fragments.map((fragment) => ({
            ...fragment,
            text: String(value),
            revision: fragment.revision + 1,
          })),
        },
      }
    : {
        ...before,
        audio: { ...before.audio, original: { ...before.audio.original, volume: value } },
      };
  const acknowledge = vi.fn();
  session.stageAutosave(
    'content',
    () => ({
      change: {
        kind: 'content',
        content,
        ...(typing
          ? {
              typing: {
                actionId: crypto.randomUUID(),
                writeId: crypto.randomUUID(),
                continuation: false,
                target: { kind: 'text' as const, fragmentId: 'phrase', field: 'text' as const },
              },
            }
          : {}),
      },
      acknowledge,
      fail: vi.fn(),
    }),
    EDITOR_AUTOSAVE_POLICY
  );
  return acknowledge;
}

it.each([false, true])(
  'publishes a staged capture after one idle delay with typing=%s',
  async (typing) => {
    vi.useFakeTimers();
    const f = fixture(false, typing);
    try {
      const acknowledged = stageContent(f.session, 1.25, typing);
      await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
      expect(f.calls()).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(acknowledged).toHaveBeenCalledOnce();
      expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
      expect(f.calls()).toBe(1);
      expect((await f.read()).workspace.history).toHaveLength(1);
      expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    } finally {
      await f.session.dispose();
      vi.useRealTimers();
    }
  }
);

it('publishes continuous captures within the original maximum wait', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    stageContent(f.session, 1.001);
    for (let at = 100; at < EDITOR_AUTOSAVE_POLICY.maxWait; at += 100) {
      await vi.advanceTimersByTimeAsync(100);
      stageContent(f.session, 1 + at / 100_000);
    }
    expect(f.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.calls()).toBe(1);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.049);
    expect((await f.read()).workspace.history).toHaveLength(1);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('retains the ordinary idle debounce for direct session commands', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    await f.session.commit(note('direct'));
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
    expect(f.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls()).toBe(1);
    expect((await f.read()).workspace.history).toEqual([note('direct')]);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('acknowledges an unchanged capture without creating history or a native write', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    const acknowledged = stageContent(f.session, 1);
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.maxWait);
    expect(acknowledged).toHaveBeenCalledOnce();
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(f.calls()).toBe(0);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('keeps staged captures local with autosave off until explicit Save', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    f.session.setAutosaveEnabled(false);
    stageContent(f.session, 1.25);
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.maxWait);
    expect(f.calls()).toBe(0);
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    await f.session.saveBuffered();
    expect(f.calls()).toBe(1);
    expect((await f.read()).workspace.history).toHaveLength(1);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('keeps due captures and local history available while the native writer is acquired', async () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    stageContent(f.session, 1.25);
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay);
    expect(f.calls()).toBe(1);
    stageContent(f.session, 1.5);
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay);
    expect(f.calls()).toBe(1);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.5);
    await f.session.history('undo');
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    await f.session.history('redo');
    const publication = f.session.flush();
    f.release.resolve();
    await publication;
    expect(f.calls()).toBe(2);
    expect(f.maximumActive()).toBe(1);
    expect((await f.read()).workspace.history).toHaveLength(2);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('accepts local actions and history while publication waits, then saves only the latest pending state', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const first = f.session.commit(note('first'));
  try {
    const admitted = await Promise.race([
      first.then(() => 'local'),
      f.entered.promise.then(() => 'writer'),
    ]);
    expect(admitted).toBe('local');
    expect(f.calls()).toBe(0);
    const publication = f.session.flush();
    await f.entered.promise;
    await f.session.commit(note('second'));
    await f.session.history('undo');
    await f.session.history('redo');
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: true,
      snapshot: { workspace: { cursor: 2, history: [note('first'), note('second')] } },
    });
    expect(f.calls()).toBe(1);
    f.release.resolve();
    await publication;
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: true,
      snapshot: { workspace: { cursor: 2 } },
    });
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
    await f.session.flush();
    expect(f.calls()).toBe(2);
    expect(f.maximumActive()).toBe(1);
    expect((await f.read()).workspace.history).toHaveLength(2);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      snapshot: { workspace: { cursor: 2 } },
    });
  } finally {
    f.release.resolve();
    await first.catch(() => undefined);
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('keeps local actions write-free with autosave off and waits for explicit Save', async () => {
  const f = fixture(false);
  try {
    f.session.setAutosaveEnabled(false);
    await f.session.commit(note('first'));
    await f.session.commit(note('second'));
    await f.session.flush();
    expect(f.calls()).toBe(0);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: true,
      snapshot: { workspace: { cursor: 2 } },
    });
    await f.session.saveBuffered();
    expect(f.calls()).toBe(1);
    expect((await f.read()).workspace.history).toHaveLength(2);
    expect(f.session.getSnapshot().dirty).toBe(false);
  } finally {
    await f.session.dispose();
  }
});

it('retains accepted history after publication failure and retries without duplicating actions', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    await f.session.commit(note('first'));
    f.failNext();
    await expect(f.session.flush()).rejects.toThrow();
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await f.session.commit(note('second'));
    await f.session.flush();
    expect((await f.read()).workspace.history.map((entry) => entry.id)).toEqual([
      'first',
      'second',
    ]);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    expect(f.maximumActive()).toBe(1);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('recovers a committed publication with a lost ACK before publishing newer local actions', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    await f.session.commit(note('first'));
    f.loseNextAck();
    await expect(f.session.flush()).rejects.toThrow('Acknowledgement lost');
    expect(f.writes).toHaveLength(1);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    await f.session.commit(note('second'));
    await f.session.flush();
    expect(f.calls()).toBe(2);
    expect(f.writes).toHaveLength(2);
    expect((await f.read()).workspace.history.map((entry) => entry.id)).toEqual([
      'first',
      'second',
    ]);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('finishes an acquired publication after autosave is disabled without writing newer local state', async () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    await f.session.commit(note('first'));
    const publication = f.session.flush();
    await f.entered.promise;
    await f.session.commit(note('second'));
    f.session.setAutosaveEnabled(false);
    f.release.resolve();
    await publication;
    await f.session.flush();
    expect(f.calls()).toBe(1);
    expect((await f.read()).workspace.history.map((entry) => entry.id)).toEqual(['first']);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, autosaveEnabled: false });
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
    await f.session.saveBuffered();
    expect(f.calls()).toBe(2);
    expect(f.session.getSnapshot().dirty).toBe(false);
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('refuses retry into a replacement source and keeps the accepted local history until reload', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    await f.session.commit(note('first'));
    f.failNext();
    await expect(f.session.flush()).rejects.toThrow();
    f.replaceSource();
    await expect(f.session.flush()).rejects.toMatchObject({ code: 'conflict' });
    expect(f.calls()).toBe(1);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'conflict' });
    expect(f.session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
      'first',
    ]);
    await f.session.reload();
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { sourceAssetId: 'replacement', history: [] } },
    });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('keeps a typing continuation local during a lost ACK and restores one complete Undo group', async () => {
  vi.useFakeTimers();
  const f = fixture(true, true);
  const actionId = crypto.randomUUID();
  const acknowledged = vi.fn();
  const stage = async (text: string, continuation: boolean) => {
    const before = f.session.getSnapshot().document.advancedContent;
    const content = {
      ...before,
      text: {
        version: 1 as const,
        fragments: before.text!.fragments.map((fragment) => ({
          ...fragment,
          text,
          revision: fragment.revision + 1,
        })),
      },
    };
    f.session.stageAutosave(
      'content',
      () => ({
        change: {
          kind: 'content',
          content,
          typing: {
            actionId,
            writeId: crypto.randomUUID(),
            continuation,
            target: { kind: 'text', fragmentId: 'phrase', field: 'text' },
          },
        },
        acknowledge: acknowledged,
        fail: vi.fn(),
      }),
      { delay: 250 }
    );
    await f.session.flushAutosave(['content']);
  };
  try {
    await stage('A', false);
    f.loseNextAck();
    const publication = f.session.flush();
    await f.entered.promise;
    await stage('AB', true);
    expect(f.session.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('AB');
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(acknowledged).toHaveBeenCalledTimes(2);
    f.release.resolve();
    await expect(publication).rejects.toThrow('Acknowledgement lost');
    await f.session.flush();
    expect(f.calls()).toBe(2);
    expect(f.session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
      actionId,
    ]);
    const reopened = createVideoReviewSession(await f.read(), {
      readVideoWorkspace: f.read,
      moveVideoWorkspaceHistory: f.read,
      saveVideoWorkspaceAdvanced: f.read,
      saveVideoWorkspaceDraft: f.read,
      saveVideoWorkspaceSnapshot: f.read,
      commitVideoWorkspace: f.read,
    });
    try {
      reopened.setAutosaveEnabled(false);
      await reopened.history('undo');
      expect(reopened.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('');
      await reopened.history('redo');
      expect(reopened.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('AB');
    } finally {
      await reopened.dispose();
    }
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('does not treat a competing writer at the next revision as its own lost acknowledgement', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    await f.session.commit(note('local'));
    f.failNext();
    await expect(f.session.flush()).rejects.toThrow();
    f.externalWrite();
    await expect(f.session.flush()).rejects.toMatchObject({ code: 'conflict' });
    expect(f.calls()).toBe(1);
    expect((await f.read()).workspace.history.map((entry) => entry.id)).toEqual(['external']);
    expect(f.session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
      'local',
    ]);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'conflict' });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

function stageAdvanced(
  session: ReturnType<typeof createVideoReviewSession>,
  overlaysVisible: boolean
) {
  const current = session.getSnapshot().snapshot.workspace.advanced;
  const advanced = { ...current, ui: { ...current.ui, overlaysVisible } };
  const acknowledge = vi.fn();
  session.stageAutosave(
    'advanced',
    () => ({
      change: { kind: 'advanced', advanced },
      acknowledge,
      fail: vi.fn(),
    }),
    EDITOR_AUTOSAVE_POLICY
  );
  return acknowledge;
}

it('coalesces mixed staged and direct changes until idle into one durable save', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    const contentAck = stageContent(f.session, 1.25);
    await vi.advanceTimersByTimeAsync(400);
    await f.session.commit(note('direct'));
    await vi.advanceTimersByTimeAsync(300);
    const advancedAck = stageAdvanced(f.session, false);
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
    expect(f.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(contentAck).toHaveBeenCalledOnce();
    expect(advancedAck).toHaveBeenCalledOnce();
    expect(f.calls()).toBe(1);
    expect(f.writes).toHaveLength(1);
    const saved = await f.read();
    expect(saved.workspace.history).toHaveLength(2);
    expect(saved.workspace.history.some((entry) => entry.id === 'direct')).toBe(true);
    expect(saved.workspace.advanced.ui.overlaysVisible).toBe(false);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('publishes continuous mixed staged and direct changes once at the original maximum wait', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    stageContent(f.session, 1.25);
    for (let at = 500; at < EDITOR_AUTOSAVE_POLICY.maxWait; at += 500) {
      await vi.advanceTimersByTimeAsync(500);
      await f.session.commit(note(`step-${at}`));
    }
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.maxWait - 4500 - 1);
    expect(f.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls()).toBe(1);
    expect(f.writes).toHaveLength(1);
    const saved = await f.read();
    expect(saved.workspace.history).toHaveLength(10);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('coalesces mixed edits made during an in-flight durable save into one follow-up save after idle', async () => {
  vi.useFakeTimers();
  const f = fixture(true);
  try {
    await f.session.commit(note('first'));
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay);
    await f.entered.promise;
    expect(f.calls()).toBe(1);
    stageContent(f.session, 1.25);
    await vi.advanceTimersByTimeAsync(400);
    await f.session.commit(note('second'));
    f.release.resolve();
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
    expect(f.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls()).toBe(2);
    expect(f.maximumActive()).toBe(1);
    const saved = await f.read();
    expect(saved.workspace.history).toHaveLength(3);
    expect(saved.workspace.history.some((entry) => entry.id === 'first')).toBe(true);
    expect(saved.workspace.history.some((entry) => entry.id === 'second')).toBe(true);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('flushes mixed staged and direct edits in a single durable save', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    stageContent(f.session, 1.25);
    await f.session.commit(note('direct'));
    stageAdvanced(f.session, false);
    expect(f.calls()).toBe(0);
    await f.session.flush();
    expect(f.calls()).toBe(1);
    expect(f.writes).toHaveLength(1);
    const saved = await f.read();
    expect(saved.workspace.history).toHaveLength(2);
    expect(saved.workspace.history.some((entry) => entry.id === 'direct')).toBe(true);
    expect(saved.workspace.advanced.ui.overlaysVisible).toBe(false);
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('coalesces drainAutosave boundaries and UI-only track controls until idle into one durable save', async () => {
  vi.useFakeTimers();
  const f = fixture(false);
  try {
    const firstAck = stageContent(f.session, 1.25);
    await f.session.drainAutosave(['advanced', 'content']);
    expect(firstAck).toHaveBeenCalledOnce();
    expect(f.calls()).toBe(0);
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(f.session.getSnapshot().dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(250);
    const secondAck = stageContent(f.session, 1.5);
    await f.session.drainAutosave(['advanced', 'content']);
    expect(secondAck).toHaveBeenCalledOnce();
    expect(f.calls()).toBe(0);

    await vi.advanceTimersByTimeAsync(250);
    await f.session.setTrackControl('annotationEffects', { enabled: false });
    expect(f.calls()).toBe(0);

    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
    expect(f.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls()).toBe(1);
    expect(f.writes).toHaveLength(1);
    const saved = await f.read();
    expect(saved.workspace.history).toHaveLength(2);
    expect(saved.workspace.cursor).toBe(2);
    expect(saved.workspace.advanced.ui.tracks.annotationEffects).toBe(false);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });

    f.session.setAutosaveEnabled(false);
    await f.session.history('undo');
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
    expect(f.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects).toBe(
      false
    );
    await f.session.history('undo');
    expect(f.session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1);
    expect(f.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects).toBe(
      false
    );
    expect(f.calls()).toBe(1);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it(
  'reuses projected ACK document and checkpointReceipt, guards newer buffer versions, ' +
    'and falls back for legacy adapters',
  async () => {
    const makeInitial = (): VideoWorkspaceSnapshot => ({
      workspace: {
        aggregateId: 'recording:buffer',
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
    });

    // 1. Projected adapter: reuses returned document, consumes outer checkpointReceipt, and guards version skew.
    let stored = makeInitial();
    let holdSave: ReturnType<typeof deferred> | null = null;
    const entered = deferred();
    const receipt1 = {
      rootKind: 'video-review' as const,
      rootId: 'recording:buffer',
      revision: '11111111-1111-4111-8111-111111111111',
    };
    const receipt2 = {
      rootKind: 'video-review' as const,
      rootId: 'recording:buffer',
      revision: '22222222-2222-4222-8222-222222222222',
    };
    const receiptReset = {
      rootKind: 'video-review' as const,
      rootId: 'recording:buffer',
      revision: '33333333-3333-4333-8333-333333333333',
    };
    const receipts = [receipt1, receipt2, receiptReset];
    const projectedDocs: Array<ReturnType<typeof projectReviewWorkspace>> = [];
    const legacySave = vi.fn(async () => {
      throw new Error('Legacy save must not run when projected helper is available.');
    });
    const projectedSave = vi.fn(
      async (args: Parameters<ReviewSessionPersistence['saveVideoWorkspaceSnapshot']>[0]) => {
        if (holdSave) {
          entered.resolve();
          await holdSave.promise;
          holdSave = null;
        }
        const workspace = parseVideoWorkspace(args.workspace);
        if (!workspace) throw new Error('Invalid workspace');
        stored = {
          workspace: { ...workspace, revision: args.expectedRevision + 1 },
          draft: null,
        };
        const snapshot = structuredClone(stored);
        const document = projectReviewWorkspace(snapshot);
        projectedDocs.push(document);
        const checkpointReceipt = receipts.shift();
        return {
          snapshot,
          document,
          ...(checkpointReceipt ? { checkpointReceipt } : {}),
        };
      }
    );
    const projectedSession = createVideoReviewSession(structuredClone(stored), {
      readVideoWorkspace: async () => structuredClone(stored),
      saveVideoWorkspaceSnapshot: legacySave,
      saveVideoWorkspaceSnapshotWithProjection: projectedSave,
      commitVideoWorkspace: vi.fn(async () => {
        throw new Error('Unexpected direct commit');
      }),
      moveVideoWorkspaceHistory: vi.fn(async () => {
        throw new Error('Unexpected history move');
      }),
      saveVideoWorkspaceAdvanced: vi.fn(async () => {
        throw new Error('Unexpected advanced save');
      }),
      saveVideoWorkspaceDraft: vi.fn(async () => {
        throw new Error('Unexpected draft save');
      }),
    });
    try {
      projectedSession.setAutosaveEnabled(false);
      await projectedSession.commit(note('ack-1'));
      const docBeforeSave = projectedSession.getSnapshot().document;
      await projectedSession.saveBuffered();
      expect(legacySave).not.toHaveBeenCalled();
      expect(projectedSave).toHaveBeenCalledTimes(1);
      expect(projectedSession.getSnapshot().document).toBe(docBeforeSave);
      expect(projectedSession.getSnapshot().document).toEqual(projectedDocs[0]);
      expect(projectedSession.getSnapshot().dirty).toBe(false);
      expect(projectedSession.getCheckpointExitReceipt()).toEqual(receipt1);

      // Version guard: a newer local edit during an in-flight buffered publication
      // must not be overwritten by the older projected document.
      await projectedSession.commit(note('ack-2'));
      projectedSession.setAutosaveEnabled(true);
      holdSave = deferred();
      const inFlight = projectedSession.flush();
      await entered.promise;
      await projectedSession.commit(note('ack-3'));
      const newerLocalDoc = projectedSession.getSnapshot().document;
      holdSave.resolve();
      await inFlight;
      expect(projectedSession.getSnapshot().document).toBe(newerLocalDoc);
      expect(projectedSession.getSnapshot().document).not.toBe(projectedDocs[1]);
      expect(projectedSession.getSnapshot().dirty).toBe(true);
      expect(projectedSession.getSnapshot().snapshot.workspace.revision).toBe(3);

      // Reset uses saveReviewWorkspaceSnapshot and reuses projected document + outer checkpointReceipt.
      await projectedSession.saveBuffered();
      receipts.splice(0, receipts.length, receiptReset);
      const beforeResetDocs = projectedDocs.length;
      await projectedSession.reset();
      expect(projectedSession.getSnapshot().document).toBe(projectedDocs[beforeResetDocs]);
      expect(projectedSession.getSnapshot().dirty).toBe(false);
      expect(projectedSession.getCheckpointExitReceipt()).toEqual(receiptReset);
    } finally {
      await projectedSession.dispose();
    }

    // 2. Legacy adapter fallback (no saveVideoWorkspaceSnapshotWithProjection).
    let legacyStored = makeInitial();
    const legacyReceipt = {
      rootKind: 'video-review' as const,
      rootId: 'recording:buffer',
      revision: '44444444-4444-4444-8444-444444444444',
    };
    const legacyOnlySave = vi.fn(
      async (args: Parameters<ReviewSessionPersistence['saveVideoWorkspaceSnapshot']>[0]) => {
        const workspace = parseVideoWorkspace(args.workspace);
        if (!workspace) throw new Error('Invalid workspace');
        legacyStored = {
          workspace: { ...workspace, revision: args.expectedRevision + 1 },
          draft: null,
        };
        return {
          ...structuredClone(legacyStored),
          checkpointReceipt: legacyReceipt,
        };
      }
    );
    const legacySession = createVideoReviewSession(structuredClone(legacyStored), {
      readVideoWorkspace: async () => structuredClone(legacyStored),
      saveVideoWorkspaceSnapshot: legacyOnlySave,
      commitVideoWorkspace: vi.fn(async () => {
        throw new Error('Unexpected direct commit');
      }),
      moveVideoWorkspaceHistory: vi.fn(async () => {
        throw new Error('Unexpected history move');
      }),
      saveVideoWorkspaceAdvanced: vi.fn(async () => {
        throw new Error('Unexpected advanced save');
      }),
      saveVideoWorkspaceDraft: vi.fn(async () => {
        throw new Error('Unexpected draft save');
      }),
    });
    try {
      legacySession.setAutosaveEnabled(false);
      await legacySession.commit(note('legacy-1'));
      await legacySession.saveBuffered();
      expect(legacyOnlySave).toHaveBeenCalledTimes(1);
      expect(legacySession.getSnapshot().dirty).toBe(false);
      expect(legacySession.getSnapshot().document.annotations).toHaveLength(1);
      expect(legacySession.getCheckpointExitReceipt()).toEqual(legacyReceipt);
    } finally {
      await legacySession.dispose();
    }
  }
);

it('preserves version on unchanged acknowledgement and rejects competing content', async () => {
  const f = fixture(false);
  try {
    f.session.setAutosaveEnabled(false);
    await f.session.commit(note('unchanged-ack'));
    const documentBeforeSave = f.session.getSnapshot().document;

    await f.session.saveBuffered();
    expect(f.calls()).toBe(1);
    expect(f.session.getSnapshot().dirty).toBe(false);
    expect(f.session.getSnapshot().document).toBe(documentBeforeSave);

    // Competing writer advances storage revision with different content while a save is queued.
    await f.session.commit(note('local-before-conflict'));
    const localDocument = f.session.getSnapshot().document;
    f.externalWrite();
    await expect(f.session.saveBuffered()).rejects.toThrow();
    expect(f.session.getSnapshot().dirty).toBe(true);
    expect(f.session.getSnapshot().document).toBe(localDocument);
    expect(f.session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
      'unchanged-ack',
      'local-before-conflict',
    ]);
  } finally {
    await f.session.dispose();
  }

  // Normalization of the visible document in the canonical ACK must advance the document reference.
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:normalized',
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
  const normalizedSession = createVideoReviewSession(structuredClone(stored), {
    acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
    readVideoWorkspace: async () => structuredClone(stored),
    moveVideoWorkspaceHistory: async () => structuredClone(stored),
    saveVideoWorkspaceAdvanced: async () => structuredClone(stored),
    saveVideoWorkspaceDraft: async () => structuredClone(stored),
    commitVideoWorkspace: async () => structuredClone(stored),
    saveVideoWorkspaceSnapshot: async (request) => {
      const workspace = parseVideoWorkspace(request.workspace)!;
      const normalizedHistory = workspace.history.map((entry) =>
        entry.target === 'annotation' && entry.after
          ? { ...entry, after: { ...entry.after, text: `${entry.after.text} (canonical)` } }
          : entry
      );
      stored = {
        workspace: {
          ...workspace,
          revision: request.expectedRevision + 1,
          history: normalizedHistory,
        },
        draft: null,
      };
      return structuredClone(stored);
    },
  });
  try {
    normalizedSession.setAutosaveEnabled(false);
    await normalizedSession.commit(note('needs-normalization'));
    const beforeNormalize = normalizedSession.getSnapshot().document;
    await normalizedSession.saveBuffered();
    const afterNormalize = normalizedSession.getSnapshot();
    expect(afterNormalize.dirty).toBe(false);
    expect(afterNormalize.document).not.toBe(beforeNormalize);
    expect(afterNormalize.document.annotations[0]?.text).toBe('Synthetic note (canonical)');
  } finally {
    await normalizedSession.dispose();
  }
});

it('refuses acknowledgement after identity recreation', async () => {
  for (const mutation of ['generation', 'createdAt'] as const) {
    const entered = deferred();
    const release = deferred();
    let stored: VideoWorkspaceSnapshot = {
      workspace: {
        aggregateId: 'recording:recreated',
        sourceAssetId: 'source',
        generation: 'gen-1',
        formatVersion: 1,
        source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
        revision: 1,
        cursor: 0,
        history: [],
        advanced: createQuickEditAdvancedState(),
        createdAt: 100,
        updatedAt: 100,
      },
      draft: null,
    };
    const session = createVideoReviewSession(structuredClone(stored), {
      acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
      readVideoWorkspace: async () => structuredClone(stored),
      moveVideoWorkspaceHistory: async () => structuredClone(stored),
      saveVideoWorkspaceAdvanced: async () => structuredClone(stored),
      saveVideoWorkspaceDraft: async () => structuredClone(stored),
      commitVideoWorkspace: async () => structuredClone(stored),
      saveVideoWorkspaceSnapshot: async (request) => {
        entered.resolve();
        await release.promise;
        const workspace = parseVideoWorkspace(request.workspace)!;
        stored = {
          workspace: {
            ...workspace,
            revision: request.expectedRevision + 1,
            ...(mutation === 'generation' ? { generation: 'gen-2' } : { createdAt: 200 }),
          },
          draft: null,
        };
        return structuredClone(stored);
      },
    });
    try {
      session.setAutosaveEnabled(false);
      await session.commit(note(`recreate-${mutation}`));
      const beforeSave = session.getSnapshot().document;
      const save = session.saveBuffered();
      await entered.promise;
      release.resolve();
      await expect(save).rejects.toMatchObject({ code: 'conflict' });
      expect(session.getSnapshot()).toMatchObject({ dirty: true, error: 'conflict' });
      expect(session.getSnapshot().document).toBe(beforeSave);
      expect(session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
        `recreate-${mutation}`,
      ]);
    } finally {
      release.resolve();
      await session.dispose();
    }
  }
});

it('retains version on retry and advances for tentative publication', async () => {
  // 1. Retry after storage error and after lost ACK both retain the accepted document reference.
  const f = fixture(false);
  try {
    await f.session.commit(note('retry-after-error'));
    const docAfterErrorCommit = f.session.getSnapshot().document;
    f.failNext();
    await expect(f.session.flush()).rejects.toThrow('Storage unavailable');
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    expect(f.session.getSnapshot().document).toBe(docAfterErrorCommit);

    await f.session.flush();
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    expect(f.session.getSnapshot().document).toBe(docAfterErrorCommit);
    expect(f.writes).toHaveLength(1);

    await f.session.commit(note('retry-after-lost-ack'));
    const docAfterLostAckCommit = f.session.getSnapshot().document;
    f.loseNextAck();
    await expect(f.session.flush()).rejects.toThrow('Acknowledgement lost');
    expect(f.writes).toHaveLength(2);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    expect(f.session.getSnapshot().document).toBe(docAfterLostAckCommit);

    await f.session.flush();
    expect(f.writes).toHaveLength(2);
    expect(f.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    expect(f.session.getSnapshot().document).toBe(docAfterLostAckCommit);
  } finally {
    await f.session.dispose();
  }

  // 2. Tentative first publication always advances the document reference (including after lost ACK recovery).
  const firstChanged = fixture(false, false, true);
  try {
    const docBeforeTentative = firstChanged.session.getSnapshot().document;
    await firstChanged.session.commitDurable(note('tentative-first'));
    expect(firstChanged.session.getSnapshot().document).not.toBe(docBeforeTentative);
    expect(
      firstChanged.session.getSnapshot().document.annotations.map((entry) => entry.id)
    ).toEqual(['tentative-first']);
  } finally {
    await firstChanged.session.dispose();
  }

  const firstLostAck = fixture(false, false, true);
  try {
    const docBeforeTentative = firstLostAck.session.getSnapshot().document;
    firstLostAck.loseNextAck();
    await expect(firstLostAck.session.commitDurable(note('tentative-lost-ack'))).rejects.toThrow(
      'Acknowledgement lost'
    );
    expect(firstLostAck.session.getSnapshot().document).toBe(docBeforeTentative);
    await firstLostAck.session.saveBuffered();
    expect(firstLostAck.writes).toHaveLength(1);
    expect(firstLostAck.session.getSnapshot().document).not.toBe(docBeforeTentative);
    expect(
      firstLostAck.session.getSnapshot().document.annotations.map((entry) => entry.id)
    ).toEqual(['tentative-lost-ack']);
  } finally {
    await firstLostAck.session.dispose();
  }
});
