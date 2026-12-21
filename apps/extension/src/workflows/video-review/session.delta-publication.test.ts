import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  VideoWorkspaceError,
  withVideoWorkspaceStorageFormat,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspace,
  type VideoWorkspaceAtomicDeltaStep,
  type VideoWorkspaceDeltaAck,
  type VideoWorkspaceDeltaOperation,
  type VideoWorkspaceDraft,
  type VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import {
  parseAdmittedVideoWorkspace,
  parseVideoWorkspace,
} from '../../composition/persistence/review-workspaces/parser';
import {
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from '../../composition/persistence/review-workspaces/storage-format';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { EDITOR_HISTORY_LIMITS } from '../../features/editor-history/policy';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import {
  applyReviewOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../features/video/review/document';
import { parseReviewOperation } from '../../features/video/review/validation';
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
    applyReviewOperation: vi.fn(actual.applyReviewOperation),
    replayReviewHistory: vi.fn(actual.replayReviewHistory),
  };
});

vi.mock('../../features/video/review/validation', async (original) => {
  const actual = await original<typeof import('../../features/video/review/validation')>();
  return {
    ...actual,
    parseReviewOperation: vi.fn(actual.parseReviewOperation),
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
  effectSnapshots?: ReviewAnnotationEffectSnapshot[];
  admitInitial?: boolean;
  coldFormat6?: boolean;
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

type AnnotationReviewOperation = Extract<ReviewOperation, { target: 'annotation' }> & {
  before: null;
  after: ReviewAnnotation;
};

function note(id: string): AnnotationReviewOperation {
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
    effectSnapshots,
    admitInitial = false,
    coldFormat6 = false,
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
      ...(effectSnapshots ? { effectSnapshots } : {}),
      revision: 1,
      cursor: history.length,
      history,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: admitInitial ? Math.max(1, history.length + 1) : 1,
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

  if (coldFormat6) {
    stored = {
      ...stored,
      workspace: {
        ...stored.workspace,
        formatVersion: 4,
        project: {
          name: 'Cold Format 6 delta project',
          lifecycle: {
            storageClass: 'library',
            savedAt: 1,
            updatedAt: Math.max(1, history.length + 1),
          },
        },
        baseline: {
          annotations: [],
          edits: [],
          canvasComments: [],
          advancedContent: reviewAdvancedContentBaseline(stored.workspace.advanced),
        },
        updatedAt: Math.max(1, history.length + 1),
      },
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
          ? { ...structuredClone(stored), storageFormatVersion: 7 }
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

  let initial: VideoWorkspaceSnapshot;
  if (coldFormat6) {
    const coldHead = structuredClone(workspaceStorageHead(stored.workspace, ['indexed:v1'], 0));
    const coldRows = structuredClone(workspaceStorageRows(stored.workspace, 0));
    const { inspected } = materializeAndInspectWorkspaceStorage(
      coldHead,
      [...coldRows].reverse(),
      'retained'
    );
    expect(inspected?.failure).toBeNull();
    expect(inspected?.workspace).not.toBeNull();
    initial = withVideoWorkspaceStorageFormat(
      { workspace: inspected!.workspace!, draft: structuredClone(stored.draft) },
      7
    );
  } else {
    const admittedInitialWorkspace = admitInitial
      ? parseAdmittedVideoWorkspace(stored.workspace)
      : null;
    if (admitInitial) expect(admittedInitialWorkspace).not.toBeNull();
    const initialBase: VideoWorkspaceSnapshot = admittedInitialWorkspace
      ? { workspace: admittedInitialWorkspace, draft: stored.draft }
      : structuredClone(stored);
    initial = format6 ? { ...initialBase, storageFormatVersion: 7 } : initialBase;
  }

  if (coldFormat6) vi.mocked(replayReviewHistory).mockClear();
  const session = createVideoReviewSession(initial, deps, original);
  const constructorReplayCalls = vi.mocked(replayReviewHistory).mock.calls.length;

  return {
    session,
    constructorReplayCalls,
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

function buildLongFrameRadiusHistory(
  frameSnapshot: ReviewAnnotationEffectSnapshot,
  operationCount = 520,
  baseContent: QuickEditAdvancedContent = createQuickEditAdvancedContent()
): { history: ReviewOperation[]; currentRadius: number } {
  let currentContent = baseContent;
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
  return { history, currentRadius };
}

it('avoids full history parse and replay during local frame-radius append in a long Format 6 session', async () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const { history, currentRadius } = buildLongFrameRadiusHistory(frameSnapshot, 520);
  const f = createFixture({
    format6: true,
    history,
    effectSnapshots: [frameSnapshot],
    admitInitial: true,
  });
  try {
    const before = f.session.getSnapshot();
    const originalHistory = structuredClone(before.snapshot.workspace.history);
    const nextRadius = currentRadius === 24 ? 25 : 24;
    const radiusOp: ReviewOperation = {
      id: 'frame-radius-session-append',
      at: 10_000,
      target: 'advancedContent',
      before: before.document.advancedContent,
      after: withFrameRadius(before.document.advancedContent, frameSnapshot.id, nextRadius),
    };

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(parseReviewOperation).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit(radiusOp);

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(3);

    const after = f.session.getSnapshot();
    expect(after.dirty).toBe(true);
    expect(after.error).toBeNull();
    expect(after.snapshot.workspace.history).toHaveLength(521);
    expect(after.snapshot.workspace.cursor).toBe(521);
    expect(after.snapshot.workspace.history.slice(0, 520)).toEqual(originalHistory);
    expect(after.snapshot.workspace.history[520]?.id).toBe(radiusOp.id);
    expect(after.document.advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
      radius: nextRadius,
    });

    const coldWorkspace = parseVideoWorkspace(JSON.parse(JSON.stringify(after.snapshot.workspace)));
    expect(coldWorkspace).toEqual(after.snapshot.workspace);
    const coldDocument = replayReviewHistory(
      coldWorkspace!.history,
      coldWorkspace!.cursor,
      coldWorkspace!.source,
      reviewDocumentBaseline(coldWorkspace!)
    );
    expect(after.document).toEqual(coldDocument);

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.flush();

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(f.session.getSnapshot().document).toBe(after.document);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 2, cursor: 521 } },
    });
    expect(deltaSteps(f.deltaRequests[0]!.delta)).toMatchObject([
      { kind: 'append', operation: { id: radiusOp.id } },
    ]);
  } finally {
    await f.session.dispose();
  }
});

it('preserves fast-path provenance across a Format 6 delta flush for a later frame-radius append', async () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const { history, currentRadius } = buildLongFrameRadiusHistory(frameSnapshot, 520);
  const f = createFixture({
    format6: true,
    history,
    effectSnapshots: [frameSnapshot],
    admitInitial: true,
  });
  try {
    const firstRadius = currentRadius === 24 ? 25 : 24;
    const secondRadius = 32;
    const before1 = f.session.getSnapshot();
    const firstOp: ReviewOperation = {
      id: 'frame-radius-session-first',
      at: 10_000,
      target: 'advancedContent',
      before: before1.document.advancedContent,
      after: withFrameRadius(before1.document.advancedContent, frameSnapshot.id, firstRadius),
    };

    await f.session.commit(firstOp);
    await f.session.flush();

    const before2 = f.session.getSnapshot();
    const secondOp: ReviewOperation = {
      id: 'frame-radius-session-second',
      at: 10_001,
      target: 'advancedContent',
      before: before2.document.advancedContent,
      after: withFrameRadius(before2.document.advancedContent, frameSnapshot.id, secondRadius),
    };

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(parseReviewOperation).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit(secondOp);

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(3);

    const after2 = f.session.getSnapshot();
    expect(after2.snapshot.workspace.history).toHaveLength(522);
    expect(after2.snapshot.workspace.cursor).toBe(522);
    expect(after2.document.advancedContent.annotationEffects?.instances[0]?.controls).toEqual({
      radius: secondRadius,
    });

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.flush();

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(2);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(f.session.getSnapshot().document).toBe(after2.document);
    expect(f.session.getSnapshot()).toMatchObject({
      dirty: false,
      error: null,
      snapshot: { workspace: { revision: 3, cursor: 522 } },
    });
  } finally {
    await f.session.dispose();
  }
});

it('uses local fast path after cold Format 6 read and after undo-branch or typing fallbacks', async () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const baseWithText: QuickEditAdvancedContent = {
    ...createQuickEditAdvancedContent(),
    text: {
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
    },
  };
  const { history, currentRadius } = buildLongFrameRadiusHistory(frameSnapshot, 520, baseWithText);
  const f = createFixture({
    format6: true,
    coldFormat6: true,
    seedText: true,
    history,
    effectSnapshots: [frameSnapshot],
  });
  try {
    // Session constructor must reuse cold-admitted provenance without full replay.
    expect(f.constructorReplayCalls).toBe(0);

    // 1. Rapid ordinary clicks immediately after cold Format 6 read must avoid full parse/replay.
    const r1 = currentRadius === 24 ? 25 : 24;
    const r2 = 30;
    const r3 = 36;
    const before1 = f.session.getSnapshot();
    const afterContent1 = withFrameRadius(before1.document.advancedContent, frameSnapshot.id, r1);
    const afterContent2 = withFrameRadius(afterContent1, frameSnapshot.id, r2);
    const afterContent3 = withFrameRadius(afterContent2, frameSnapshot.id, r3);

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(parseReviewOperation).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit({
      id: 'cold-f6-session-click-1',
      at: 10_000,
      target: 'advancedContent',
      before: before1.document.advancedContent,
      after: afterContent1,
    });
    await f.session.commit({
      id: 'cold-f6-session-click-2',
      at: 10_001,
      target: 'advancedContent',
      before: afterContent1,
      after: afterContent2,
    });
    await f.session.commit({
      id: 'cold-f6-session-click-3',
      at: 10_002,
      target: 'advancedContent',
      before: afterContent2,
      after: afterContent3,
    });

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(6);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(9);

    const afterClicks = f.session.getSnapshot();
    expect(afterClicks.snapshot.workspace.history).toHaveLength(523);
    expect(afterClicks.snapshot.workspace.cursor).toBe(523);
    const coldAfterClicks = parseVideoWorkspace(
      JSON.parse(JSON.stringify(afterClicks.snapshot.workspace))
    );
    expect(coldAfterClicks).toEqual(afterClicks.snapshot.workspace);
    expect(afterClicks.document).toEqual(
      replayReviewHistory(
        coldAfterClicks!.history,
        coldAfterClicks!.cursor,
        coldAfterClicks!.source,
        reviewDocumentBaseline(coldAfterClicks!)
      )
    );

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    await f.session.flush();
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();

    // 2. Undo + branch fallback -> subsequent tail append must avoid full parse/replay.
    await f.session.history('undo');
    const beforeBranch = f.session.getSnapshot();
    const branchedContent = withFrameRadius(
      beforeBranch.document.advancedContent,
      frameSnapshot.id,
      44
    );
    await f.session.commit({
      id: 'cold-f6-session-branch',
      at: 10_010,
      target: 'advancedContent',
      before: beforeBranch.document.advancedContent,
      after: branchedContent,
    });

    const afterBranchContent = withFrameRadius(branchedContent, frameSnapshot.id, 45);
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(parseReviewOperation).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit({
      id: 'cold-f6-session-after-branch-tail',
      at: 10_011,
      target: 'advancedContent',
      before: branchedContent,
      after: afterBranchContent,
    });

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(3);
    const afterBranchTail = f.session.getSnapshot();
    expect(afterBranchTail.snapshot.workspace.history).toHaveLength(524);
    expect(
      parseVideoWorkspace(JSON.parse(JSON.stringify(afterBranchTail.snapshot.workspace)))
    ).toEqual(afterBranchTail.snapshot.workspace);

    // 3. Typing fallback -> clearing commit -> subsequent tail append must avoid full parse/replay.
    const typingAck = stageTyping(f.session, crypto.randomUUID(), 'Hello', false);
    await f.session.drainAutosave(['content']);
    expect(typingAck).toHaveBeenCalledOnce();
    const afterTypingDoc = f.session.getSnapshot().document.advancedContent;
    const clearTypingContent = withFrameRadius(afterTypingDoc, frameSnapshot.id, 50);
    await f.session.commit({
      id: 'cold-f6-session-clear-typing',
      at: 10_020,
      target: 'advancedContent',
      before: afterTypingDoc,
      after: clearTypingContent,
    });

    const afterTypingTailContent = withFrameRadius(clearTypingContent, frameSnapshot.id, 51);
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(parseReviewOperation).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit({
      id: 'cold-f6-session-after-typing-tail',
      at: 10_021,
      target: 'advancedContent',
      before: clearTypingContent,
      after: afterTypingTailContent,
    });

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();
    expect(vi.mocked(parseReviewOperation).mock.calls.length).toBeLessThanOrEqual(2);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(3);

    const finalState = f.session.getSnapshot();
    const coldFinal = parseVideoWorkspace(
      JSON.parse(JSON.stringify(finalState.snapshot.workspace))
    );
    expect(coldFinal).toEqual(finalState.snapshot.workspace);
    expect(finalState.document).toEqual(
      replayReviewHistory(
        coldFinal!.history,
        coldFinal!.cursor,
        coldFinal!.source,
        reviewDocumentBaseline(coldFinal!)
      )
    );

    // 4. Safety: invalid control value is still rejected without mutating history.
    const historyCountBeforeReject = finalState.snapshot.workspace.history.length;
    await expect(
      f.session.commit({
        id: 'cold-f6-session-invalid-radius',
        at: 10_022,
        target: 'advancedContent',
        before: afterTypingTailContent,
        after: withFrameRadius(afterTypingTailContent, frameSnapshot.id, 999),
      })
    ).rejects.toThrow();
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(
      historyCountBeforeReject
    );
  } finally {
    await f.session.dispose();
  }
});

it('retains immutable admitted metadata across Format 6 appends, delta ACKs, and in-flight edits', async () => {
  const frameSnapshot = loadFrameEffectSnapshot();
  const { history, currentRadius } = buildLongFrameRadiusHistory(frameSnapshot, 520);
  const f = createFixture({
    format6: true,
    coldFormat6: true,
    holdFirstDelta: true,
    history,
    effectSnapshots: [frameSnapshot],
  });
  try {
    expect(f.constructorReplayCalls).toBe(0);

    const before = f.session.getSnapshot();
    const r1 = currentRadius === 24 ? 25 : 24;
    const r2 = 30;
    const afterContent1 = withFrameRadius(before.document.advancedContent, frameSnapshot.id, r1);
    const afterContent2 = withFrameRadius(afterContent1, frameSnapshot.id, r2);

    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();

    await f.session.commit({
      id: 'cold-f6-immutable-click-1',
      at: 10_000,
      target: 'advancedContent',
      before: before.document.advancedContent,
      after: afterContent1,
    });

    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();

    const after1 = f.session.getSnapshot();
    expect(after1.snapshot.workspace).not.toBe(before.snapshot.workspace);
    expect(after1.snapshot.workspace.history).not.toBe(before.snapshot.workspace.history);
    expect(before.snapshot.workspace.history).toHaveLength(520);
    expect(after1.snapshot.workspace.history).toHaveLength(521);
    expect(after1.snapshot.workspace.effectSnapshots).toBe(
      before.snapshot.workspace.effectSnapshots
    );
    expect(after1.snapshot.workspace.effectSnapshots?.[0]).toBe(
      before.snapshot.workspace.effectSnapshots?.[0]
    );
    expect(after1.snapshot.workspace.baseline).toBe(before.snapshot.workspace.baseline);
    expect(after1.snapshot.workspace.project).toBe(before.snapshot.workspace.project);
    expect(after1.snapshot.workspace.source).toBe(before.snapshot.workspace.source);
    expect(after1.snapshot.workspace.advanced).toBe(before.snapshot.workspace.advanced);

    // Start delta #1 and commit click #2 while delta #1 is in flight, exercising the in-flight ACK branch.
    const firstFlush = f.session.flush();
    await f.entered.promise;

    await f.session.commit({
      id: 'cold-f6-immutable-click-2',
      at: 10_001,
      target: 'advancedContent',
      before: afterContent1,
      after: afterContent2,
    });

    const after2 = f.session.getSnapshot();
    expect(after2.snapshot.workspace).not.toBe(after1.snapshot.workspace);
    expect(after2.snapshot.workspace.history).not.toBe(after1.snapshot.workspace.history);
    expect(after2.snapshot.workspace.history).toHaveLength(522);
    expect(after2.snapshot.workspace.effectSnapshots).toBe(
      before.snapshot.workspace.effectSnapshots
    );
    expect(after2.snapshot.workspace.baseline).toBe(before.snapshot.workspace.baseline);
    expect(after2.snapshot.workspace.project).toBe(before.snapshot.workspace.project);
    expect(after2.snapshot.workspace.source).toBe(before.snapshot.workspace.source);
    expect(after2.snapshot.workspace.advanced).toBe(before.snapshot.workspace.advanced);

    f.release.resolve();
    await firstFlush;

    const afterInFlightAck = f.session.getSnapshot();
    expect(afterInFlightAck.dirty).toBe(true);
    expect(afterInFlightAck.snapshot.workspace.revision).toBe(2);
    expect(afterInFlightAck.snapshot.workspace.history).toHaveLength(522);
    expect(afterInFlightAck.snapshot.workspace).not.toBe(after2.snapshot.workspace);
    expect(afterInFlightAck.snapshot.workspace.effectSnapshots).toBe(
      before.snapshot.workspace.effectSnapshots
    );
    expect(afterInFlightAck.snapshot.workspace.effectSnapshots?.[0]).toBe(
      before.snapshot.workspace.effectSnapshots?.[0]
    );
    expect(afterInFlightAck.snapshot.workspace.baseline).toBe(before.snapshot.workspace.baseline);
    expect(afterInFlightAck.snapshot.workspace.project).toBe(before.snapshot.workspace.project);
    expect(afterInFlightAck.snapshot.workspace.source).toBe(before.snapshot.workspace.source);
    expect(afterInFlightAck.snapshot.workspace.advanced).toBe(before.snapshot.workspace.advanced);

    // Flush click #2 to exercise the clean ACK branch.
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    await f.session.flush();

    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(2);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();

    const afterCleanAck = f.session.getSnapshot();
    expect(afterCleanAck.dirty).toBe(false);
    expect(afterCleanAck.snapshot.workspace.revision).toBe(3);
    expect(afterCleanAck.document).toBe(after2.document);
    expect(afterCleanAck.snapshot.workspace).not.toBe(afterInFlightAck.snapshot.workspace);
    expect(afterCleanAck.snapshot.workspace.effectSnapshots).toBe(
      before.snapshot.workspace.effectSnapshots
    );
    expect(afterCleanAck.snapshot.workspace.effectSnapshots?.[0]).toBe(
      before.snapshot.workspace.effectSnapshots?.[0]
    );
    expect(afterCleanAck.snapshot.workspace.baseline).toBe(before.snapshot.workspace.baseline);
    expect(afterCleanAck.snapshot.workspace.project).toBe(before.snapshot.workspace.project);
    expect(afterCleanAck.snapshot.workspace.source).toBe(before.snapshot.workspace.source);
    expect(afterCleanAck.snapshot.workspace.advanced).toBe(before.snapshot.workspace.advanced);
    expect(
      parseVideoWorkspace(JSON.parse(JSON.stringify(afterCleanAck.snapshot.workspace)))
    ).toEqual(afterCleanAck.snapshot.workspace);

    // Retained immutable references must block caller mutation of accepted session state.
    expect(Object.isFrozen(afterCleanAck.snapshot.workspace.effectSnapshots)).toBe(true);
    expect(Object.isFrozen(afterCleanAck.snapshot.workspace.effectSnapshots?.[0])).toBe(true);
    expect(Object.isFrozen(afterCleanAck.snapshot.workspace.baseline)).toBe(true);
    expect(Object.isFrozen(afterCleanAck.snapshot.workspace.project)).toBe(true);
    expect(() => {
      after1.snapshot.workspace.effectSnapshots![0]!.source = 'tampered';
    }).toThrow(TypeError);
    expect(() => {
      after1.snapshot.workspace.baseline!.edits.push({
        id: 'tampered-cut',
        kind: 'cut',
        start: 0,
        end: 1,
        requestedStart: 0,
        requestedEnd: 1,
      });
    }).toThrow(TypeError);
    expect(() => {
      after1.snapshot.workspace.project!.name = 'Tampered';
    }).toThrow(TypeError);
    expect(afterCleanAck.snapshot.workspace.effectSnapshots?.[0]?.source).toBe(
      frameSnapshot.source
    );
    expect(afterCleanAck.snapshot.workspace.baseline?.edits).toEqual([]);
    expect(afterCleanAck.snapshot.workspace.project?.name).toBe('Cold Format 6 delta project');

    // Explicit metadata updates replace retained metadata and must not revert across subsequent fast appends or ACK.
    await f.session.saveAdvanced({
      ...afterCleanAck.snapshot.workspace.advanced,
      ui: {
        ...afterCleanAck.snapshot.workspace.advanced.ui,
        overlaysVisible: false,
      },
    });
    const afterUiChange = f.session.getSnapshot();
    expect(afterUiChange.snapshot.workspace.advanced.ui.overlaysVisible).toBe(false);
    expect(afterUiChange.snapshot.workspace.advanced).not.toBe(before.snapshot.workspace.advanced);

    const r3 = 36;
    const afterContent3 = withFrameRadius(afterContent2, frameSnapshot.id, r3);
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    await f.session.commit({
      id: 'cold-f6-immutable-click-3-after-ui',
      at: 10_002,
      target: 'advancedContent',
      before: afterContent2,
      after: afterContent3,
    });
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(replayReviewHistory).not.toHaveBeenCalled();

    const afterClick3 = f.session.getSnapshot();
    expect(afterClick3.snapshot.workspace.advanced.ui.overlaysVisible).toBe(false);
    expect(afterClick3.snapshot.workspace.advanced).not.toBe(before.snapshot.workspace.advanced);
    expect(Object.isFrozen(afterClick3.snapshot.workspace.advanced)).toBe(true);

    await f.session.flush();
    const afterUiFlushAck = f.session.getSnapshot();
    expect(afterUiFlushAck.dirty).toBe(false);
    expect(afterUiFlushAck.snapshot.workspace.advanced.ui.overlaysVisible).toBe(false);
    expect(afterUiFlushAck.snapshot.workspace.advanced).toBe(
      afterClick3.snapshot.workspace.advanced
    );
    expect(afterUiFlushAck.snapshot.workspace.advanced).not.toBe(
      before.snapshot.workspace.advanced
    );
    expect(afterUiFlushAck.snapshot.workspace.effectSnapshots).toBe(
      afterClick3.snapshot.workspace.effectSnapshots
    );
  } finally {
    await f.session.dispose();
  }

  // Mutable untrusted initial workspace must stay isolated from caller mutation after session open.
  const untrustedAdvanced = createQuickEditAdvancedState();
  const untrustedBaselineContent = reviewAdvancedContentBaseline(untrustedAdvanced);
  const { history: smallHistory, currentRadius: smallRadius } = buildLongFrameRadiusHistory(
    frameSnapshot,
    2,
    untrustedBaselineContent
  );
  const untrustedInitial: VideoWorkspaceSnapshot = withVideoWorkspaceStorageFormat(
    {
      workspace: {
        aggregateId: 'recording:untrusted-initial',
        generation: 'untrusted-gen',
        sourceAssetId: 'source',
        formatVersion: 4,
        project: {
          name: 'Untrusted initial project',
          lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 },
        },
        baseline: {
          annotations: [],
          edits: [],
          canvasComments: [],
          advancedContent: structuredClone(untrustedBaselineContent),
        },
        source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
        effectSnapshots: [structuredClone(frameSnapshot)],
        revision: 1,
        cursor: smallHistory.length,
        history: structuredClone(smallHistory),
        advanced: untrustedAdvanced,
        createdAt: 1,
        updatedAt: 3,
      },
      draft: null,
    },
    7
  );
  const untrustedSession = createVideoReviewSession(untrustedInitial, f.deps);
  try {
    untrustedInitial.workspace.project!.name = 'Mutated untrusted caller';
    untrustedInitial.workspace.effectSnapshots![0]!.source = 'mutated-untrusted-source';
    untrustedInitial.workspace.baseline!.edits.push({
      id: 'mutated-untrusted-cut',
      kind: 'cut',
      start: 0,
      end: 1,
      requestedStart: 0,
      requestedEnd: 1,
    });
    untrustedInitial.workspace.source.duration = 999;
    untrustedInitial.workspace.advanced.zoom.enabled =
      !untrustedInitial.workspace.advanced.zoom.enabled;
    untrustedInitial.workspace.history.length = 0;

    const openedUntrusted = untrustedSession.getSnapshot();
    expect(openedUntrusted.snapshot.workspace.project?.name).toBe('Untrusted initial project');
    expect(openedUntrusted.snapshot.workspace.effectSnapshots?.[0]?.source).toBe(
      frameSnapshot.source
    );
    expect(openedUntrusted.snapshot.workspace.baseline?.edits).toEqual([]);
    expect(openedUntrusted.snapshot.workspace.source.duration).toBe(4);
    expect(openedUntrusted.snapshot.workspace.history).toHaveLength(2);

    const nextUntrustedRadius = smallRadius === 24 ? 25 : 24;
    await untrustedSession.commit({
      id: 'untrusted-isolated-append',
      at: 10_000,
      target: 'advancedContent',
      before: openedUntrusted.document.advancedContent,
      after: withFrameRadius(
        openedUntrusted.document.advancedContent,
        frameSnapshot.id,
        nextUntrustedRadius
      ),
    });
    const afterUntrustedCommit = untrustedSession.getSnapshot();
    expect(afterUntrustedCommit.snapshot.workspace.project?.name).toBe('Untrusted initial project');
    expect(afterUntrustedCommit.snapshot.workspace.effectSnapshots?.[0]?.source).toBe(
      frameSnapshot.source
    );
    expect(afterUntrustedCommit.snapshot.workspace.baseline?.edits).toEqual([]);
    expect(afterUntrustedCommit.snapshot.workspace.history).toHaveLength(3);
  } finally {
    await untrustedSession.dispose();
  }
});

it('routes legacy Format 6 session through full save to upgrade to Format 7, then uses narrow delta', async () => {
  const f = createFixture({
    format6: false,
    firstSaveAckFormat6: true,
  });
  const baseInitial = f.session.getSnapshot().snapshot;
  await f.session.dispose();

  const legacyFormat6Initial = withVideoWorkspaceStorageFormat(structuredClone(baseInitial), 6);
  const session = createVideoReviewSession(legacyFormat6Initial, f.deps);
  try {
    session.setAutosaveEnabled(false);
    await session.commit(note('upgrade-from-f6'));
    await session.saveBuffered();

    expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(f.publishVideoWorkspaceDelta).not.toHaveBeenCalled();

    await session.commit(note('delta-on-f7'));
    await session.saveBuffered();

    expect(f.saveVideoWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(1);
    expect(f.deltaRequests[0]!.expectedRevision).toBe(2);
    expect(session.getSnapshot().snapshot.workspace.revision).toBe(3);
  } finally {
    await session.dispose();
  }
});

it('retains admitted typing provenance after a durable acknowledgement and continues the same group', async () => {
  const f = createFixture({
    coldFormat6: true,
    seedText: true,
    history: Array.from({ length: 520 }, (_, i) => note(`typing-prefix-${i}`)),
  });
  const id = crypto.randomUUID();
  try {
    const before = f.session.getSnapshot().snapshot.workspace.history[0];
    stageTyping(f.session, id, 'First', false);
    await f.session.flush();
    const first = f.session.getSnapshot();
    expect(first.dirty).toBe(false);
    expect(first.snapshot.workspace.typing?.actionId).toBe(id);
    expect(first.snapshot.workspace.history[0]).toBe(before);
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    vi.mocked(applyReviewOperation).mockClear();
    stageTyping(f.session, id, 'Final', true);
    await f.session.flush();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(vi.mocked(replayReviewHistory).mock.calls.every((call) => call[1] === 0)).toBe(true);
    expect(vi.mocked(applyReviewOperation).mock.calls.length).toBeLessThanOrEqual(3);
    const final = f.session.getSnapshot();
    expect(final.dirty).toBe(false);
    expect(final.snapshot.workspace.history).toHaveLength(521);
    expect(final.snapshot.workspace.history[0]).toBe(before);
    expect(final.snapshot.workspace.history[520]).toMatchObject({
      id,
      before: { text: { fragments: [{ text: '' }] } },
      after: { text: { fragments: [{ text: 'Final' }] } },
    });
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(2);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
  } finally {
    await f.session.dispose();
  }
});

it('retains the newer typing group and provenance when an older delta acknowledgement arrives', async () => {
  vi.useFakeTimers();
  const f = createFixture({
    coldFormat6: true,
    holdFirstDelta: true,
    seedText: true,
    history: Array.from({ length: 520 }, (_, i) => note(`typing-inflight-${i}`)),
  });
  const id = crypto.randomUUID();
  try {
    stageTyping(f.session, id, 'A', false);
    await f.session.drainAutosave(['content']);
    const first = f.session.flush();
    await f.entered.promise;
    stageTyping(f.session, id, 'AB', true);
    await f.session.drainAutosave(['content']);
    const newer = f.session.getSnapshot();
    f.release.resolve();
    await first;
    expect(f.session.getSnapshot().document).toBe(newer.document);
    expect(f.session.getSnapshot().snapshot.workspace.typing).toEqual(
      newer.snapshot.workspace.typing
    );
    expect(f.session.getSnapshot().snapshot.workspace.revision).toBe(2);
    vi.mocked(parseVideoWorkspace).mockClear();
    vi.mocked(replayReviewHistory).mockClear();
    stageTyping(f.session, id, 'ABC', true);
    await f.session.flush();
    expect(parseVideoWorkspace).not.toHaveBeenCalled();
    expect(vi.mocked(replayReviewHistory).mock.calls.every((call) => call[1] === 0)).toBe(true);
    expect(f.session.getSnapshot().snapshot.workspace.history).toHaveLength(521);
    expect(f.session.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('ABC');
    expect(f.session.getSnapshot().dirty).toBe(false);
    expect(f.publishVideoWorkspaceDelta).toHaveBeenCalledTimes(2);
    expect(f.saveVideoWorkspaceSnapshot).not.toHaveBeenCalled();
  } finally {
    f.release.resolve();
    await f.session.dispose();
    vi.useRealTimers();
  }
});

it('invalidates document after competing writer during compacted acknowledgement', async () => {
  // 1. Compacted ACK at the exact acknowledged revision preserves the unchanged document reference.
  const sameRevisionBase = createFixture({ format6: true });
  const initialSnapshot = sameRevisionBase.session.getSnapshot().snapshot;
  await sameRevisionBase.session.dispose();

  let storedSame: VideoWorkspaceSnapshot = structuredClone(initialSnapshot);
  const sameSession = createVideoReviewSession(
    withVideoWorkspaceStorageFormat(structuredClone(storedSame), 7),
    {
      acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
      readVideoWorkspace: async () =>
        withVideoWorkspaceStorageFormat(structuredClone(storedSame), 7),
      saveVideoWorkspaceSnapshot: vi.fn(async () => {
        throw new Error('Unexpected full save');
      }),
      commitVideoWorkspace: vi.fn(async () => {
        throw new Error('Unexpected commit');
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
      publishVideoWorkspaceDelta: async (request) => {
        const op = note('compacted-same');
        storedSame = {
          workspace: {
            ...storedSame.workspace,
            revision: request.expectedRevision + 1,
            cursor: 0,
            history: [],
            baseline: {
              annotations: [op.after],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(storedSame.workspace.advanced),
            },
            updatedAt: storedSame.workspace.updatedAt + 1,
          },
          draft: null,
        };
        return {
          aggregateId: request.aggregateId,
          revision: storedSame.workspace.revision,
          draftRevision: null,
          cursor: 0,
          historyLength: 0,
          historyStart: 1,
          updatedAt: storedSame.workspace.updatedAt,
          requestToken: request.requestToken,
        };
      },
    }
  );
  try {
    sameSession.setAutosaveEnabled(false);
    await sameSession.commit(note('compacted-same'));
    const docBeforeCompacted = sameSession.getSnapshot().document;
    await sameSession.saveBuffered();
    expect(sameSession.getSnapshot().dirty).toBe(false);
    expect(sameSession.getSnapshot().document).toBe(docBeforeCompacted);
  } finally {
    await sameSession.dispose();
  }

  // 2. Competing external writer advances revision before compacted ACK read completes -> invalidates reference
  //    even when the resulting canonical document is structurally identical.
  let storedCompeting: VideoWorkspaceSnapshot = structuredClone(initialSnapshot);
  const readEntered = deferred();
  const readRelease = deferred();
  const competingSession = createVideoReviewSession(
    withVideoWorkspaceStorageFormat(structuredClone(storedCompeting), 7),
    {
      acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
      readVideoWorkspace: async () => {
        readEntered.resolve();
        await readRelease.promise;
        return withVideoWorkspaceStorageFormat(structuredClone(storedCompeting), 7);
      },
      saveVideoWorkspaceSnapshot: vi.fn(async () => {
        throw new Error('Unexpected full save');
      }),
      commitVideoWorkspace: vi.fn(async () => {
        throw new Error('Unexpected commit');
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
      publishVideoWorkspaceDelta: async (request) => {
        const op = note('compacted-competing');
        storedCompeting = {
          workspace: {
            ...storedCompeting.workspace,
            revision: request.expectedRevision + 1,
            cursor: 0,
            history: [],
            baseline: {
              annotations: [op.after],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(storedCompeting.workspace.advanced),
            },
            updatedAt: storedCompeting.workspace.updatedAt + 1,
          },
          draft: null,
        };
        return {
          aggregateId: request.aggregateId,
          revision: storedCompeting.workspace.revision,
          draftRevision: null,
          cursor: 0,
          historyLength: 0,
          historyStart: 1,
          updatedAt: storedCompeting.workspace.updatedAt,
          requestToken: request.requestToken,
        };
      },
    }
  );
  try {
    competingSession.setAutosaveEnabled(false);
    await competingSession.commit(note('compacted-competing'));
    const docBeforeSave = competingSession.getSnapshot().document;
    const save = competingSession.saveBuffered();
    await readEntered.promise;
    // External writer commits a newer revision while keeping the same visible document.
    storedCompeting = {
      ...storedCompeting,
      workspace: {
        ...storedCompeting.workspace,
        revision: storedCompeting.workspace.revision + 1,
        updatedAt: storedCompeting.workspace.updatedAt + 1,
      },
    };
    readRelease.resolve();
    await save;
    expect(competingSession.getSnapshot().dirty).toBe(false);
    expect(competingSession.getSnapshot().snapshot.workspace.revision).toBe(3);
    expect(competingSession.getSnapshot().document).not.toBe(docBeforeSave);
    expect(competingSession.getSnapshot().document).toEqual(docBeforeSave);
  } finally {
    readRelease.resolve();
    await competingSession.dispose();
  }
});

it('refuses delayed compacted acknowledgement after delete or restore', async () => {
  for (const outcome of ['delete', 'restore'] as const) {
    const base = createFixture({ format6: true });
    const initialSnapshot = base.session.getSnapshot().snapshot;
    await base.session.dispose();

    let stored: VideoWorkspaceSnapshot | null = structuredClone(initialSnapshot);
    const readEntered = deferred();
    const readRelease = deferred();
    const session = createVideoReviewSession(
      withVideoWorkspaceStorageFormat(structuredClone(initialSnapshot), 7),
      {
        acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
        readVideoWorkspace: async () => {
          readEntered.resolve();
          await readRelease.promise;
          return stored ? withVideoWorkspaceStorageFormat(structuredClone(stored), 7) : null;
        },
        saveVideoWorkspaceSnapshot: vi.fn(async () => {
          throw new Error('Unexpected full save');
        }),
        commitVideoWorkspace: vi.fn(async () => {
          throw new Error('Unexpected commit');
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
        publishVideoWorkspaceDelta: async (request) => {
          const op = note(`before-${outcome}`);
          const nextStored: VideoWorkspaceSnapshot = {
            workspace: {
              ...initialSnapshot.workspace,
              revision: request.expectedRevision + 1,
              cursor: 0,
              history: [],
              baseline: {
                annotations: [op.after],
                edits: [],
                canvasComments: [],
                advancedContent: reviewAdvancedContentBaseline(initialSnapshot.workspace.advanced),
              },
              updatedAt: initialSnapshot.workspace.updatedAt + 1,
            },
            draft: null,
          };
          stored = nextStored;
          return {
            aggregateId: request.aggregateId,
            revision: nextStored.workspace.revision,
            draftRevision: null,
            cursor: 0,
            historyLength: 0,
            historyStart: 1,
            updatedAt: nextStored.workspace.updatedAt,
            requestToken: request.requestToken,
          };
        },
      }
    );
    try {
      session.setAutosaveEnabled(false);
      await session.commit(note(`before-${outcome}`));
      const docBeforeSave = session.getSnapshot().document;
      const save = session.saveBuffered();
      await readEntered.promise;
      if (outcome === 'delete') {
        stored = null;
      } else {
        if (!stored) throw new Error('Expected stored snapshot before restore');
        stored = {
          ...stored,
          workspace: {
            ...stored.workspace,
            generation: 'restored-generation',
          },
        };
      }
      readRelease.resolve();
      await expect(save).rejects.toMatchObject({ code: 'conflict' });
      expect(session.getSnapshot()).toMatchObject({ dirty: true, error: 'conflict' });
      expect(session.getSnapshot().document).toBe(docBeforeSave);
      expect(session.getSnapshot().snapshot.workspace.history.map((entry) => entry.id)).toEqual([
        `before-${outcome}`,
      ]);
    } finally {
      readRelease.resolve();
      await session.dispose();
    }
  }
});
