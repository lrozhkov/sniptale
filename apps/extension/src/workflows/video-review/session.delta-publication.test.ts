import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  VideoWorkspaceError,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspace,
  type VideoWorkspaceAtomicDeltaStep,
  type VideoWorkspaceDeltaAck,
  type VideoWorkspaceDeltaOperation,
  type VideoWorkspaceDraft,
  type VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { EDITOR_HISTORY_LIMITS } from '../../features/editor-history/policy';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { replayReviewHistory } from '../../features/video/review/document';
import type { ReviewAnnotation, ReviewOperation } from '../../features/video/review/types';
import { createVideoReviewSession } from './session';
import type { ReviewSessionPersistence } from './session-types';

vi.mock('../../composition/persistence/review-workspaces/parser', async (original) => {
  const actual =
    await original<typeof import('../../composition/persistence/review-workspaces/parser')>();
  return {
    ...actual,
    parseVideoWorkspace: vi.fn(actual.parseVideoWorkspace),
  };
});

vi.mock('../../features/video/review/document', async (original) => {
  const actual = await original<typeof import('../../features/video/review/document')>();
  return {
    ...actual,
    replayReviewHistory: vi.fn(actual.replayReviewHistory),
  };
});

vi.mock('../../composition/persistence/review-workspaces/asset-refs', async (original) => {
  const actual =
    await original<typeof import('../../composition/persistence/review-workspaces/asset-refs')>();
  return {
    ...actual,
    collectReviewAssetReferences: vi.fn(actual.collectReviewAssetReferences),
  };
});

function isVideoWorkspace(value: unknown): value is VideoWorkspace {
  return (
    typeof value === 'object' &&
    value !== null &&
    'aggregateId' in value &&
    'history' in value &&
    'cursor' in value
  );
}

function isVideoWorkspaceDraft(value: unknown): value is VideoWorkspaceDraft {
  return (
    typeof value === 'object' &&
    value !== null &&
    'aggregateId' in value &&
    'annotation' in value &&
    'before' in value
  );
}

type DeltaSessionPersistence = ReviewSessionPersistence & {
  publishVideoWorkspaceDelta?: (
    request: PublishVideoWorkspaceDeltaRequest
  ) => Promise<VideoWorkspaceDeltaAck>;
};

interface FixtureOptions {
  format6?: boolean;
  includeDeltaAdapter?: boolean;
  holdFirstDelta?: boolean;
  seedText?: boolean;
  firstProject?: boolean;
  firstSaveAckFormat6?: boolean;
  history?: ReviewOperation[];
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function deltaSteps(delta: VideoWorkspaceDeltaOperation): readonly VideoWorkspaceAtomicDeltaStep[] {
  return delta.kind === 'batch' ? delta.steps : [delta];
}

function note(id: string): ReviewOperation {
  return {
    id,
    at: 1,
    target: 'annotation',
    before: null,
    after: { id, text: `Note ${id}`, anchor: { kind: 'point', time: 1 } },
  };
}

function createFixture(options: FixtureOptions = {}) {
  const {
    format6 = true,
    includeDeltaAdapter = true,
    holdFirstDelta = false,
    seedText = false,
    firstProject = false,
    firstSaveAckFormat6 = false,
    history = [],
  } = options;

  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: firstProject ? 'recording:quick-project:first' : 'recording:delta',
      ...(firstProject
        ? { sourceMediaId: 'recording:delta', generation: 'first-project-generation' }
        : { generation: 'delta-generation' }),
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: history.length,
      history,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };

  if (seedText) {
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
  }

  let head = {
    revision: stored.workspace.revision,
    draftRevision: stored.draft?.revision ?? null,
    cursor: stored.workspace.cursor,
    historyLength: stored.workspace.history.length,
    historyStart: 0,
    updatedAt: stored.workspace.updatedAt,
    typing: stored.workspace.typing,
  };

  const entered = deferred();
  const release = deferred();
  let nextDeltaError: Error | null = null;
  let loseNextDeltaAck = false;
  let nextCheckpointReceipt: VideoWorkspaceDeltaAck['checkpointReceipt'];
  let appliedDeltaCount = 0;
  let lastDelta: { requestToken: string; payload: string; ack: VideoWorkspaceDeltaAck } | null =
    null;

  const deltaRequests: PublishVideoWorkspaceDeltaRequest[] = [];
  const fullSaves: Parameters<ReviewSessionPersistence['saveVideoWorkspaceSnapshot']>[0][] = [];
  const original = firstProject
    ? { mediaId: 'recording:delta', createdAt: 1, generation: null }
    : undefined;
  const onFirstSave = vi.fn();

  const readVideoWorkspace = vi.fn(async () =>
    firstProject && fullSaves.length === 0 ? null : structuredClone(stored)
  );

  const saveVideoWorkspaceSnapshot = vi.fn(
    async (request: Parameters<ReviewSessionPersistence['saveVideoWorkspaceSnapshot']>[0]) => {
      fullSaves.push(structuredClone(request));
      expect(request.expectedRevision).toBe(head.revision);
      const nextRevision = head.revision + 1;
      const nextUpdatedAt = Math.max(Date.now(), head.updatedAt + 1);
      const clonedWorkspace = structuredClone(request.workspace);
      if (!isVideoWorkspace(clonedWorkspace)) throw new VideoWorkspaceError('invalid');
      const clonedDraft = request.draft === null ? null : structuredClone(request.draft);
      if (clonedDraft !== null && !isVideoWorkspaceDraft(clonedDraft)) {
        throw new VideoWorkspaceError('invalid');
      }
      stored = {
        workspace: {
          ...clonedWorkspace,
          revision: nextRevision,
          updatedAt: nextUpdatedAt,
        },
        draft: clonedDraft
          ? {
              ...clonedDraft,
              revision: (head.draftRevision ?? 0) + 1,
              updatedAt: nextUpdatedAt,
            }
          : null,
      };
      head = {
        revision: stored.workspace.revision,
        draftRevision: stored.draft?.revision ?? null,
        cursor: stored.workspace.cursor,
        historyLength: stored.workspace.history.length,
        historyStart: 0,
        updatedAt: stored.workspace.updatedAt,
        typing: stored.workspace.typing,
      };
      const ack: VideoWorkspaceSnapshot =
        firstSaveAckFormat6 || format6
          ? { ...structuredClone(stored), storageFormatVersion: 6 }
          : structuredClone(stored);
      return ack;
    }
  );

  const publishVideoWorkspaceDelta = vi.fn(
    async (request: PublishVideoWorkspaceDeltaRequest): Promise<VideoWorkspaceDeltaAck> => {
      deltaRequests.push(structuredClone(request));
      if (deltaRequests.length === 1) {
        entered.resolve();
        if (holdFirstDelta) await release.promise;
      }
      if (nextDeltaError) {
        const error = nextDeltaError;
        nextDeltaError = null;
        throw error;
      }

      const payload = JSON.stringify(request);
      if (lastDelta && lastDelta.requestToken === request.requestToken) {
        if (lastDelta.payload !== payload) throw new VideoWorkspaceError('conflict');
        return structuredClone(lastDelta.ack);
      }

      if (
        request.expectedRevision !== head.revision ||
        request.expectedSourceAssetId !== stored.workspace.sourceAssetId ||
        request.expectedDraftRevision !== head.draftRevision ||
        ('expectedGeneration' in request &&
          request.expectedGeneration !== stored.workspace.generation)
      ) {
        throw new VideoWorkspaceError('conflict');
      }

      for (const step of deltaSteps(request.delta)) {
        if (step.kind === 'append') {
          head.historyLength = Math.min(head.cursor + 1, EDITOR_HISTORY_LIMITS.maxActions);
          head.cursor = head.historyLength;
          head.typing = undefined;
          if (step.consumeDraftRevision !== undefined) {
            if (head.draftRevision !== step.consumeDraftRevision) {
              throw new VideoWorkspaceError('conflict');
            }
            head.draftRevision = null;
          }
        } else if (step.kind === 'draft') {
          head.draftRevision = step.annotation === null ? null : (head.draftRevision ?? 0) + 1;
        } else if (step.kind === 'typing') {
          if (!step.change.continuation) {
            head.historyLength = head.cursor + 1;
            head.cursor = head.historyLength;
          }
          head.typing = {
            actionId: step.change.actionId,
            target: step.change.target,
            writeId: step.change.writeId,
            operationId: step.change.actionId,
          };
        } else if (step.kind === 'cursor') {
          if (step.direction === 'undo') head.cursor = Math.max(0, head.cursor - 1);
          else if (step.direction === 'redo')
            head.cursor = Math.min(head.historyLength, head.cursor + 1);
          else if (step.direction === 'start') head.cursor = 0;
          head.typing = undefined;
        }
      }

      head.revision += 1;
      head.updatedAt = Math.max(Date.now(), head.updatedAt + 1);
      appliedDeltaCount += 1;

      const receipt = nextCheckpointReceipt;
      nextCheckpointReceipt = undefined;
      const ack: VideoWorkspaceDeltaAck = {
        aggregateId: request.aggregateId,
        revision: head.revision,
        draftRevision: head.draftRevision,
        cursor: head.cursor,
        historyLength: head.historyLength,
        historyStart: head.historyStart,
        updatedAt: head.updatedAt,
        requestToken: request.requestToken,
        ...(head.typing ? { typing: structuredClone(head.typing) } : {}),
        ...(receipt ? { checkpointReceipt: receipt } : {}),
      };
      lastDelta = { requestToken: request.requestToken, payload, ack: structuredClone(ack) };

      if (loseNextDeltaAck) {
        loseNextDeltaAck = false;
        throw new Error('Acknowledgement lost');
      }
      return ack;
    }
  );

  const unexpected = (label: string) =>
    vi.fn(async (): Promise<VideoWorkspaceSnapshot> => {
      throw new Error(`Unexpected ${label}`);
    });

  const deps: DeltaSessionPersistence = {
    acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
    onFirstSave,
    readVideoWorkspace,
    saveVideoWorkspaceSnapshot,
    commitVideoWorkspace: unexpected('commitVideoWorkspace'),
    moveVideoWorkspaceHistory: unexpected('moveVideoWorkspaceHistory'),
    saveVideoWorkspaceAdvanced: unexpected('saveVideoWorkspaceAdvanced'),
    saveVideoWorkspaceDraft: unexpected('saveVideoWorkspaceDraft'),
    ...(includeDeltaAdapter ? { publishVideoWorkspaceDelta } : {}),
  };

  const initial: VideoWorkspaceSnapshot = format6
    ? { ...structuredClone(stored), storageFormatVersion: 6 }
    : structuredClone(stored);

  return {
    session: createVideoReviewSession(initial, deps, original),
    deps,
    onFirstSave,
    readVideoWorkspace,
    saveVideoWorkspaceSnapshot,
    publishVideoWorkspaceDelta,
    deltaRequests,
    fullSaves,
    entered,
    release,
    appliedDeltaCount: () => appliedDeltaCount,
    failNextDeltaWith: (error: Error) => {
      nextDeltaError = error;
    },
    loseNextDeltaAck: () => {
      loseNextDeltaAck = true;
    },
    setNextCheckpointReceipt: (receipt: VideoWorkspaceDeltaAck['checkpointReceipt']) => {
      nextCheckpointReceipt = receipt;
    },
  };
}

function stageTyping(
  session: ReturnType<typeof createVideoReviewSession>,
  actionId: string,
  text: string,
  continuation: boolean
) {
  const before = session.getSnapshot().document.advancedContent;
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
  const acknowledge = vi.fn();
  session.stageAutosave(
    'content',
    () => ({
      change: {
        kind: 'content',
        content,
        typing: {
          actionId,
          writeId: crypto.randomUUID(),
          continuation,
          target: { kind: 'text' as const, fragmentId: 'phrase', field: 'text' as const },
        },
      },
      acknowledge,
      fail: vi.fn(),
    }),
    EDITOR_AUTOSAVE_POLICY
  );
  return acknowledge;
}

function buildAnnotationEffectArgs() {
  const source = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const effect = readReviewAnnotationEffectDocument(source)!;
  const sha256 = createHash('sha256').update(source).digest('hex');
  const snapshot: ReviewAnnotationEffectSnapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effect.id,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
  const instance: ReviewAnnotationEffect = {
    id: 'annotation-effect-1',
    snapshotId: snapshot.id,
    enabled: true,
    start: 1,
    end: 3,
    attachment: 'content',
    controls: {},
    anchors: { tip: { x: 0.5, y: 0.5 } },
    order: 0,
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  };
  return { expectedSourceAssetId: 'source', snapshot, instance, resources: [] };
}

it('opts into Format 6 delta publication via transient marker without exporting it', async () => {
  const f = createFixture({ format6: true });
  const receipt = {
    rootKind: 'video-review' as const,
    rootId: 'recording:delta',
    revision: '11111111-1111-4111-8111-111111111111',
  };
  try {
    expect('storageFormatVersion' in f.session.getSnapshot().snapshot).toBe(false);
    f.session.setAutosaveEnabled(false);
    await f.session.commit(note('opt-in'));
    f.setNextCheckpointReceipt(receipt);
    const saved = await f.session.saveBuffered();

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(f.readVideoWorkspace).not.toHaveBeenCalled();
    expect(f.deltaRequests[0]).toMatchObject({
      aggregateId: 'recording:delta',
      expectedRevision: 1,
      expectedSourceAssetId: 'source',
      expectedDraftRevision: null,
      expectedGeneration: 'delta-generation',
    });
    expect(f.deltaRequests[0]!.requestToken.length).toBeGreaterThan(0);
    expect('storageFormatVersion' in saved).toBe(false);
    expect('storageFormatVersion' in f.session.getSnapshot().snapshot).toBe(false);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 2, cursor: 1 } },
    });
    expect(f.session.getCheckpointExitReceipt()).toEqual(receipt);
  } finally {
    await f.session.dispose();
  }
});

it('coalesces append, UI, draft, typing, and cursor steps into one delta batch without replay', async () => {
  vi.useFakeTimers();
  const f = createFixture({ format6: true, seedText: true });
  const actionId = crypto.randomUUID();
  const draftNote: ReviewAnnotation = {
    id: 'draft-1',
    text: 'Draft text',
    anchor: { kind: 'point', time: 2 },
  };
  try {
    await f.session.commit(note('note-1'));
    const currentAdvanced = f.session.getSnapshot().snapshot.workspace.advanced;
    await f.session.saveAdvanced({
      ...currentAdvanced,
      ui: { ...currentAdvanced.ui, overlaysVisible: false },
    });
    await f.session.saveDraft(draftNote, null);
    const typingAck = stageTyping(f.session, actionId, 'Hello', false);
    await f.session.drainAutosave(['content']);
    expect(typingAck).toHaveBeenCalledOnce();
    await f.session.history('undo');

    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1);
    expect(f.publishVideoWorkspaceDelta).not.toHaveBeenCalled();

    const documentBeforePublish = f.session.getSnapshot().document;
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    vi.mocked(collectReviewAssetReferences).mockClear();

    await vi.advanceTimersByTimeAsync(1);

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(f.readVideoWorkspace).not.toHaveBeenCalled();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(collectReviewAssetReferences).not.toHaveBeenCalled();

    const request = f.deltaRequests[0]!;
    expect(request.delta.kind).toBe('batch');
    const steps = deltaSteps(request.delta);
    expect(steps.map((step) => step.kind)).toEqual(['append', 'ui', 'draft', 'typing', 'cursor']);
    expect(steps[0]).toMatchObject({ kind: 'append', operation: { id: 'note-1' } });
    expect(steps[1]).toMatchObject({ kind: 'ui', ui: { overlaysVisible: false } });
    expect(steps[2]).toEqual({ kind: 'draft', annotation: draftNote, before: null });
    expect(steps[3]).toMatchObject({
      kind: 'typing',
      change: { actionId, continuation: false },
    });
    expect(steps[4]).toEqual({ kind: 'cursor', direction: 'undo' });

    const settled = f.session.getSnapshot();
    expect(settled.document).toBe(documentBeforePublish);
    expect(settled).toMatchObject({
      dirty: false,
      error: null,
      snapshot: {
        workspace: {
          revision: 2,
          cursor: 1,
          advanced: { ui: { overlaysVisible: false } },
        },
        draft: { revision: 1, annotation: draftNote },
      },
    });
    expect(settled.document.annotations.map((entry) => entry.id)).toEqual(['note-1']);
    expect(settled.document.advancedContent.text?.fragments[0]?.text).toBe('');

    f.session.setAutosaveEnabled(false);
    await f.session.history('redo');
    expect(f.session.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('Hello');
    await f.session.history('undo');
    await f.session.history('undo');
    expect(f.session.getSnapshot().document.annotations).toEqual([]);
  } finally {
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('preserves in-flight local edits across compact delta ACK and publishes only follow-up steps', async () => {
  vi.useFakeTimers();
  const f = createFixture({ format6: true, holdFirstDelta: true });
  try {
    await f.session.commit(note('first'));
    const publication = f.session.flush();
    await f.entered.promise;

    await f.session.commit(note('second'));
    const currentAdvanced = f.session.getSnapshot().snapshot.workspace.advanced;
    await f.session.saveAdvanced({
      ...currentAdvanced,
      ui: { ...currentAdvanced.ui, overlaysVisible: false },
    });
    const documentWhileInFlight = f.session.getSnapshot().document;

    f.release.resolve();
    await publication;

    expect(f.session.getSnapshot().document).toBe(documentWhileInFlight);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: true,
      error: null,
      snapshot: {
        workspace: {
          revision: 2,
          cursor: 2,
          advanced: { ui: { overlaysVisible: false } },
        },
      },
    });
    expect(f.session.getSnapshot().snapshot.workspace.history.map((op) => op.id)).toEqual([
      'first',
      'second',
    ]);

    await f.session.flush();

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(2);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(f.readVideoWorkspace).not.toHaveBeenCalled();
    expect(f.deltaRequests[0]!.expectedRevision).toBe(1);
    expect(deltaSteps(f.deltaRequests[0]!.delta)).toMatchObject([
      { kind: 'append', operation: { id: 'first' } },
    ]);
    expect(f.deltaRequests[1]!.expectedRevision).toBe(2);
    expect(f.deltaRequests[1]!.requestToken).not.toBe(f.deltaRequests[0]!.requestToken);
    expect(deltaSteps(f.deltaRequests[1]!.delta)).toMatchObject([
      { kind: 'append', operation: { id: 'second' } },
      { kind: 'ui', ui: { overlaysVisible: false } },
    ]);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 3, cursor: 2 } },
    });
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it.each(['failed', 'lost acknowledgement'] as const)(
  'retries %s delta publication with the same requestToken and no full read',
  async (outcome) => {
    vi.useFakeTimers();
    const f = createFixture({ format6: true });
    try {
      await f.session.commit(note('first'));
      if (outcome === 'failed') f.failNextDeltaWith(new Error('Storage unavailable'));
      else f.loseNextDeltaAck();

      await expect(f.session.flush()).rejects.toThrow();
      expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
      expect(f.readVideoWorkspace).not.toHaveBeenCalled();

      await f.session.commit(note('second'));
      await f.session.flush();

      expect(f.readVideoWorkspace).not.toHaveBeenCalled();
      expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
      expect(f.deltaRequests).toHaveLength(3);
      expect(f.deltaRequests[1]!.requestToken).toBe(f.deltaRequests[0]!.requestToken);
      expect(f.deltaRequests[1]!.expectedRevision).toBe(1);
      expect(f.deltaRequests[1]!.delta).toEqual(f.deltaRequests[0]!.delta);
      expect(f.deltaRequests[2]!.requestToken).not.toBe(f.deltaRequests[0]!.requestToken);
      expect(f.deltaRequests[2]!.expectedRevision).toBe(2);
      expect(deltaSteps(f.deltaRequests[2]!.delta)).toMatchObject([
        { kind: 'append', operation: { id: 'second' } },
      ]);
      expect(f.appliedDeltaCount()).toBe(2);
      expect(f.session.getSnapshot()).toMatchObject({
        dirty: false,
        error: null,
        snapshot: { workspace: { revision: 3, cursor: 2 } },
      });
      expect(f.session.getSnapshot().snapshot.workspace.history.map((op) => op.id)).toEqual([
        'first',
        'second',
      ]);
    } finally {
      await f.session.dispose();
      vi.useRealTimers();
    }
  }
);

it('keeps legacy full snapshot path when Format 6 marker or delta adapter is absent', async () => {
  const nonOptIn = createFixture({ format6: false, includeDeltaAdapter: true });
  const legacyAdapter = createFixture({ format6: true, includeDeltaAdapter: false });
  try {
    nonOptIn.session.setAutosaveEnabled(false);
    await nonOptIn.session.commit(note('legacy-format'));
    await nonOptIn.session.saveBuffered();
    expect(nonOptIn.publishVideoWorkspaceDelta).not.toHaveBeenCalled();
    expect(nonOptIn.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(nonOptIn.session.getSnapshot().dirty).toBe(false);

    legacyAdapter.session.setAutosaveEnabled(false);
    expect('storageFormatVersion' in legacyAdapter.session.getSnapshot().snapshot).toBe(false);
    await legacyAdapter.session.commit(note('legacy-adapter'));
    await legacyAdapter.session.saveBuffered();
    expect(legacyAdapter.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(legacyAdapter.session.getSnapshot().dirty).toBe(false);
  } finally {
    await nonOptIn.session.dispose();
    await legacyAdapter.session.dispose();
  }
});

it.each(['invalid', 'conflict'] as const)(
  'does not fall back to full snapshot save when delta publication rejects with %s',
  async (code) => {
    const f = createFixture({ format6: true });
    try {
      await f.session.commit(note('rejected'));
      f.failNextDeltaWith(new VideoWorkspaceError(code));
      await expect(f.session.flush()).rejects.toMatchObject({ code });

      expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
      expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
      expect(f.readVideoWorkspace).not.toHaveBeenCalled();
      expect(f.session.getSnapshot()).toMatchObject({ dirty: true, error: code });
      expect(f.session.getSnapshot().snapshot.workspace.history.map((op) => op.id)).toEqual([
        'rejected',
      ]);
    } finally {
      await f.session.dispose();
    }
  }
);

it('retains full snapshot publication for annotation resource-effect acquisition on Format 6', async () => {
  const f = createFixture({ format6: true });
  const args = buildAnnotationEffectArgs();
  try {
    await f.session.applyAnnotationEffect(args);

    expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(f.publishVideoWorkspaceDelta).not.toHaveBeenCalled();
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 2, effectSnapshots: [args.snapshot] } },
    });

    await f.session.commit(note('after-effect'));
    await f.session.flush();
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(f.deltaRequests[0]!.expectedRevision).toBe(2);
  } finally {
    await f.session.dispose();
  }
});

it.each([true, false])(
  'enables Format 6 delta publication after first full save ACK marker=%s without exporting it',
  async (ackHasMarker) => {
    const f = createFixture({
      format6: false,
      firstProject: true,
      firstSaveAckFormat6: ackHasMarker,
    });
    try {
      f.session.setAutosaveEnabled(false);
      await f.session.commit(note('first-edit'));
      const saved = await f.session.saveBuffered();

      expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
      expect(f.publishVideoWorkspaceDelta).not.toHaveBeenCalled();
      expect('storageFormatVersion' in saved).toBe(false);
      expect('storageFormatVersion' in f.session.getSnapshot().snapshot).toBe(false);
      expect(f.onFirstSave).toHaveBeenCalledOnce();
      expect('storageFormatVersion' in f.onFirstSave.mock.calls[0]![0]).toBe(false);

      await f.session.commit(note('second-edit'));
      await f.session.saveBuffered();

      if (ackHasMarker) {
        expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
        expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
        expect(f.deltaRequests[0]!.expectedRevision).toBe(2);
      } else {
        expect(f.publishVideoWorkspaceDelta).not.toHaveBeenCalled();
        expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(2);
      }
      expect('storageFormatVersion' in f.session.getSnapshot().snapshot).toBe(false);
      expect(f.session.getSnapshot()).toMatchObject({
        dirty: false,
        error: null,
        snapshot: { workspace: { revision: 3, cursor: 2 } },
      });
    } finally {
      await f.session.dispose();
    }
  }
);

it('coalesces maxActions + append + start into one delta batch with exact local/ACK parity', async () => {
  const max = EDITOR_HISTORY_LIMITS.maxActions;
  const f = createFixture({
    format6: true,
    history: Array.from({ length: max }, (_, i) => note(`s-${i}`)),
  });
  try {
    await f.session.commit(note('s-over'));
    await f.session.history('start');
    await f.session.flush();
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(deltaSteps(f.deltaRequests[0]!.delta).map((s) => s.kind)).toEqual(['append', 'cursor']);
    const snap = f.session.getSnapshot();
    expect(snap).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 2, cursor: 0 } },
    });
    expect(snap.snapshot.workspace.baseline?.annotations.map((a) => a.id)).toEqual(['s-0']);
    expect(snap.document.annotations.map((a) => a.id)).toEqual(['s-0']);
    expect([
      snap.snapshot.workspace.history[0]?.id,
      snap.snapshot.workspace.history.at(-1)?.id,
    ]).toEqual(['s-1', 's-over']);
    await f.session.history('redo');
    expect(f.session.getSnapshot().document.annotations.map((a) => a.id)).toEqual(['s-0', 's-1']);
  } finally {
    await f.session.dispose();
  }
});
