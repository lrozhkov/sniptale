import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { afterEach, expect, it, vi } from 'vitest';
import { createReviewWorkspaceStoreFixture } from '../../composition/persistence/review-workspaces/store.test-support';
import { acquireAssetResourceSession } from '../../composition/persistence/assets/resource-sessions';
import { deleteVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/project-commands';
import {
  openVideoWorkspace,
  readVideoWorkspace,
} from '../../composition/persistence/review-workspaces/store';
import { createVideoReviewSession } from './session';
import { reviewSessionPersistence } from './session-durable-access';

const harness = vi.hoisted(() => ({ database: vi.fn() }));
// These fixtures replace the native database; cached video bytes have their own IDB owner.
vi.mock('../../composition/persistence/video-preview-cache', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/video-preview-cache')>()),
  deleteVideoPreviewCacheProjectRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: harness.database,
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: async (operation: (db: unknown) => Promise<unknown>) =>
    operation(await harness.database()),
}));
vi.mock('../../composition/persistence/infrastructure/mutation-barrier', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/mutation-barrier')
  >()),
  runWithDurableAssetLifecycleLock: async (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('../../composition/persistence/assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));
afterEach(() => vi.unstubAllGlobals());

it.each([
  'text',
  'native title',
  'graphic group',
  'crop',
  'workspace color',
  'track controls',
  'initial mode',
] as const)(
  'no deleted %s returns: delayed editor write, purge retry, and same-identity recreation',
  async (kind) => {
    vi.stubGlobal('chrome', undefined);
    let readers = 0;
    vi.stubGlobal('navigator', {
      locks: {
        request: async (
          _name: string,
          options: { mode: string },
          action: (lock: object | null) => Promise<unknown>
        ) => {
          if (options.mode === 'exclusive') return action(readers ? null : {});
          readers++;
          try {
            return await action({});
          } finally {
            readers--;
          }
        },
      },
    });
    const fixture = createReviewWorkspaceStoreFixture(() => false);
    harness.database.mockResolvedValue(fixture.database);
    const id = 'recording:beta-v1-recording';
    const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
    const reader = await acquireAssetResourceSession();
    const initial = await openVideoWorkspace(id, source);
    let resume!: () => void;
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const waitForRelease = async () => {
      entered();
      await pending;
    };
    const oldEditor = createVideoReviewSession(initial, {
      ...reviewSessionPersistence,
      saveVideoWorkspaceSnapshot: async (args) => {
        await waitForRelease();
        return reviewSessionPersistence.saveVideoWorkspaceSnapshot(args);
      },
      saveVideoWorkspaceSnapshotWithProjection: async (args) => {
        await waitForRelease();
        return reviewSessionPersistence.saveVideoWorkspaceSnapshotWithProjection(args);
      },
      saveVideoWorkspaceAdvanced: async (args) => {
        return reviewSessionPersistence.saveVideoWorkspaceAdvanced(args);
      },
      saveVideoWorkspaceDraft: async (args) => {
        return reviewSessionPersistence.saveVideoWorkspaceDraft(args);
      },
      commitVideoWorkspaceWithProjection: async (args) => {
        return reviewSessionPersistence.commitVideoWorkspaceWithProjection(args);
      },
    });
    const annotation = {
      id: 'old',
      text: 'Deleted project text',
      anchor: { kind: 'point' as const, time: 1 },
    };
    const before = oldEditor.getSnapshot().document.advancedContent;
    const cropOperation = {
      id: 'crop',
      at: 1,
      target: 'advancedContent' as const,
      before,
      after: {
        ...before,
        canvas: { width: 360, height: 360, crop: { x: 0.2, y: 0, width: 0.5625, height: 1 } },
      },
    };
    const titleOperation = {
      id: 'title',
      at: 1,
      target: 'advancedContent' as const,
      before,
      after: {
        ...before,
        annotationEffects: {
          enabled: true,
          instances: [],
          textClips: [
            createReviewAnnotationTextClip('old-title', 'Deleted project title', 2, 4, 0),
            ...(kind === 'graphic group'
              ? [createReviewAnnotationTextClip('old-second', 'Deleted second title', 1, 5, 1)]
              : []),
          ],
          ...(kind === 'graphic group'
            ? {
                graphicGroups: [
                  {
                    id: 'old-group',
                    name: 'Deleted group',
                    members: ['old-title', 'old-second'],
                    x: 0.5,
                    y: 0.5,
                    width: 0.5,
                    height: 0.25,
                    rotation: 15,
                    scale: 1.25,
                  },
                ],
              }
            : {}),
        },
      },
    };
    const write = () =>
      kind === 'native title' || kind === 'graphic group'
        ? oldEditor.commit(titleOperation)
        : kind === 'text'
          ? oldEditor.saveDraft(annotation, null)
          : kind === 'crop'
            ? oldEditor.commit(cropOperation)
            : kind === 'track controls'
              ? oldEditor.setTrackControl('zoom', { enabled: false })
              : oldEditor.saveAdvanced({
                  ...initial.workspace.advanced,
                  ui:
                    kind === 'initial mode'
                      ? {
                          ...initial.workspace.advanced.ui,
                          mode: 'advanced',
                          modeSelectionPending: false,
                        }
                      : {
                          ...initial.workspace.advanced.ui,
                          workspaceColors: { dark: '#123456ff' },
                        },
                });
    await write();
    const delayedWrite = oldEditor.flush();
    await started;
    try {
      let purgedWhileLive = false;
      try {
        await deleteVideoWorkspaceProject(id, initial.workspace.revision);
        purgedWhileLive = true;
      } catch (error) {
        expect(error).toMatchObject({ code: 'conflict' });
      }
      // Reproduce the ABA write if purge incorrectly admitted the still-live editor.
      if (purgedWhileLive) await openVideoWorkspace(id, source);
      expect((await readVideoWorkspace(id))?.draft).toBeNull();
      resume();
      await delayedWrite;
      await oldEditor.dispose();
      await reader.release();
      if (!purgedWhileLive) {
        await deleteVideoWorkspaceProject(id, oldEditor.getSnapshot().snapshot.workspace.revision);
        expect(await readVideoWorkspace(id)).toBeNull();
      }
      const recreated = await openVideoWorkspace(id, source);
      expect(recreated.workspace.revision).toBe(initial.workspace.revision);
      await expect(write()).rejects.toThrow('closed');
      expect(await readVideoWorkspace(id)).toEqual(recreated);
      expect(
        recreated.draft,
        'Deleted project text must not return through a delayed old editor write'
      ).toBeNull();
      expect(purgedWhileLive).toBe(false);
      expect(recreated.workspace.history).toEqual([]);
      expect(recreated.workspace.advanced.canvas).toBeUndefined();
      expect(recreated.workspace.advanced.annotationEffects).toBeUndefined();
      expect(recreated.workspace.advanced.ui.workspaceColors).toBeUndefined();
      expect(recreated.workspace.advanced.ui.lockedTracks).toBeUndefined();
      expect(recreated.workspace.advanced.ui.modeSelectionPending).toBe(true);
    } finally {
      resume();
      await delayedWrite.catch(() => undefined);
      await oldEditor.dispose();
      await reader.release();
    }
  }
);
