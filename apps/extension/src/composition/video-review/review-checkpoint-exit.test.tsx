// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { VideoReview } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';
import type { createVideoReviewSession } from '../../workflows/video-review/session';
import type { loadVideoReviewSource } from '../../workflows/video-review/source';
import type { commitVideoWorkspaceWithProjection } from '../persistence/review-workspaces/store';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  create: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
}));
const sync = vi.hoisted(() => ({
  exit: vi.fn(),
  wake: vi.fn(),
  sessions: [] as ReturnType<typeof createVideoReviewSession>[],
}));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('./use-zoom-preview-source', async (original) => ({
  ...(await original<typeof import('./use-zoom-preview-source')>()),
  useZoomPreviewSource: () => null,
}));
vi.mock('../../platform/runtime-messaging/sync-product-client', async (original) => ({
  ...(await original<typeof import('../../platform/runtime-messaging/sync-product-client')>()),
  createSyncProductClient: () => ({ requestCheckpointExit: sync.exit, wakeCheckpoints: sync.wake }),
}));
vi.mock('../../workflows/video-review/session', async (original) => {
  const actual = await original<typeof import('../../workflows/video-review/session')>();
  return {
    ...actual,
    createVideoReviewSession: (...args: Parameters<typeof createVideoReviewSession>) => {
      const session = actual.createVideoReviewSession(...args);
      sync.sessions.push(session);
      return session;
    },
  };
});
vi.mock('../../workflows/video-review/source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async () => ['vp9']),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../persistence/review-workspaces/store', async (original) => ({
  ...(await original<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  saveVideoWorkspaceSnapshot: integration.snapshot,
  commitVideoWorkspace: integration.commit,
  createVideoWorkspaceProject: integration.create,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<typeof commitVideoWorkspaceWithProjection>[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));
vi.mock('../../platform/media-utils/blob-download', async (original) => ({
  ...(await original<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: integration.download,
}));

const receipt = (serial: number, rootId = 'recording:r') => ({
  rootKind: 'video-review' as const,
  rootId,
  revision: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  for (const mock of Object.values(integration)) mock.mockReset();
  sync.sessions.length = 0;
  sync.exit.mockReset().mockResolvedValue({ kind: 'checkpoint-exit', outcome: 'requested' });
  sync.wake.mockReset().mockResolvedValue({ kind: 'checkpoint-woken' });
});
async function mount(withReceipt = true, archived = false, onClose?: () => void) {
  const fixture = createEditorFixture(integration);
  let serial = 1;
  const load = integration.load.getMockImplementation()!;
  integration.load.mockImplementation(async (...args: Parameters<typeof loadVideoReviewSource>) => {
    const loaded: Awaited<ReturnType<typeof loadVideoReviewSource>> = await load(...args);
    const [projectId, , newProjectSource] = args;
    if (newProjectSource) {
      const { project: _project, ...workspace } = loaded.snapshot.workspace;
      return {
        ...loaded,
        original: { mediaId: newProjectSource, createdAt: workspace.createdAt, generation: null },
        snapshot: {
          workspace: {
            ...workspace,
            aggregateId: projectId,
            sourceMediaId: newProjectSource,
            history: [],
            cursor: 0,
            revision: 1,
          },
          draft: null,
        },
      };
    }
    return {
      ...loaded,
      snapshot: {
        ...loaded.snapshot,
        ...(archived
          ? {
              workspace: {
                ...loaded.snapshot.workspace,
                aggregateId: 'recording:editor-a',
                sourceMediaId: 'recording:r',
              },
            }
          : {}),
        ...(withReceipt
          ? {
              checkpointReceipt: receipt(
                serial,
                archived ? 'recording:editor-a' : loaded.snapshot.workspace.aggregateId
              ),
            }
          : {}),
      },
    };
  });
  for (const mock of [
    integration.draft,
    integration.commit,
    integration.history,
    integration.advanced,
    integration.snapshot,
  ]) {
    const write = mock.getMockImplementation()!;
    mock.mockImplementation(async (...args: unknown[]) => {
      const saved: VideoWorkspaceSnapshot = await write(...args);
      serial++;
      return {
        ...saved,
        ...(withReceipt ? { checkpointReceipt: receipt(serial, saved.workspace.aggregateId) } : {}),
      };
    });
  }
  await act(async () =>
    fixture.root.render(
      <VideoReview
        aggregateId={archived ? 'recording:editor-a' : 'recording:r'}
        onBack={fixture.back}
        {...(onClose ? { onClose } : {})}
      />
    )
  );
  return fixture;
}
const close = (fixture: Awaited<ReturnType<typeof mount>>) =>
  fixture.host.querySelector<HTMLButtonElement>('header [aria-label="common.actions.close"]')!;

it(
  'requests the exact normal-close receipt and disables actual edit/close controls ' +
    'while admission waits',
  async () => {
    const f = await mount();
    const rpc = deferred<unknown>();
    sync.exit.mockReturnValueOnce(rpc.promise);
    try {
      await f.click('comments');
      await act(async () => close(f).click());
      expect(sync.exit).toHaveBeenCalledExactlyOnceWith(receipt(1));
      expect(f.back).not.toHaveBeenCalled();
      expect(close(f).disabled).toBe(true);
      expect(f.button('addComment').disabled).toBe(true);
      await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
      expect(f.back).toHaveBeenCalledOnce();
    } finally {
      await f.cleanup();
    }
  }
);

it('does not issue exit RPC for an ordinary legacy Review without a receipt', async () => {
  const f = await mount(false);
  try {
    await act(async () => close(f).click());
    expect(sync.exit).not.toHaveBeenCalled();
    expect(f.back).toHaveBeenCalledOnce();
  } finally {
    await f.cleanup();
  }
});

it('allows safe normal close after advisory exit RPC rejection without native rereads', async () => {
  const f = await mount();
  const rpc = deferred<unknown>();
  sync.exit.mockReturnValueOnce(rpc.promise);
  try {
    await act(async () => close(f).click());
    const reads = integration.read.mock.calls.length;
    await act(async () => rpc.reject(new Error('Worker unavailable')));
    expect(f.back).toHaveBeenCalledOnce();
    expect(integration.read).toHaveBeenCalledTimes(reads);
    expect(sync.sessions[0]!.getSnapshot().error).toBeNull();
  } finally {
    await f.cleanup();
  }
});

it('keeps the Review open when a new authored capture appears during exit admission', async () => {
  const f = await mount();
  const rpc = deferred<unknown>();
  sync.exit.mockReturnValueOnce(rpc.promise);
  try {
    await act(async () => close(f).click());
    act(() =>
      sync.sessions[0]!.stageAutosave(
        'draft',
        () => ({
          change: { kind: 'draft', annotation: null, before: null },
          acknowledge: () => undefined,
          fail: () => undefined,
        }),
        { delay: 100000 }
      )
    );
    await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
    expect(f.back).not.toHaveBeenCalled();
    expect(sync.sessions[0]!.getSnapshot().dirty).toBe(true);
  } finally {
    await f.cleanup();
  }
});

it('does not dismiss a newer accepted native revision after an older exit RPC returns', async () => {
  const f = await mount();
  const rpc = deferred<unknown>();
  sync.exit.mockReturnValueOnce(rpc.promise);
  try {
    await act(async () => close(f).click());
    await act(async () =>
      sync.sessions[0]!.saveAdvanced({
        ...sync.sessions[0]!.getSnapshot().snapshot.workspace.advanced,
        ui: {
          ...sync.sessions[0]!.getSnapshot().snapshot.workspace.advanced.ui,
          overlaysVisible: false,
        },
      })
    );
    await act(async () => sync.sessions[0]!.flush());
    expect(sync.sessions[0]!.getCheckpointExitReceipt()).toEqual(receipt(2));
    await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
    expect(f.back).not.toHaveBeenCalled();
  } finally {
    await f.cleanup();
  }
});

it.each(['unmount', 'rebind'] as const)(
  'cannot resume an obsolete inspector close after %s',
  async (replacement) => {
    const f = await mount();
    const rpc = deferred<unknown>();
    sync.exit.mockReturnValueOnce(rpc.promise);
    try {
      await act(async () => close(f).click());
      if (replacement === 'unmount') await act(async () => f.root.render(null));
      else {
        const load = integration.load.getMockImplementation()!;
        integration.load.mockImplementationOnce(
          async (...args: Parameters<typeof loadVideoReviewSource>) => {
            const loaded: Awaited<ReturnType<typeof loadVideoReviewSource>> = await load(...args);
            return {
              ...loaded,
              snapshot: {
                ...loaded.snapshot,
                workspace: { ...loaded.snapshot.workspace, aggregateId: 'recording:other' },
                checkpointReceipt: receipt(1, 'recording:other'),
              },
            };
          }
        );
        await act(async () =>
          f.root.render(<VideoReview aggregateId="recording:other" onBack={f.back} />)
        );
      }
      await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
      expect(f.back).not.toHaveBeenCalled();
    } finally {
      await f.cleanup();
    }
  }
);

it('preserves unsaved note text after native failure and requests exit only after successful retry', async () => {
  const f = await mount();
  try {
    await f.click('addComment');
    await f.fill('Keep this note');
    const writeSnapshot = integration.snapshot.getMockImplementation()!;
    integration.snapshot.mockRejectedValue(new Error('Native refused'));
    await act(async () => close(f).click());
    expect(sync.exit).not.toHaveBeenCalled();
    expect(f.back).not.toHaveBeenCalled();
    expect(f.host.querySelector('textarea')?.value).toBe('Keep this note');
    integration.snapshot.mockImplementation(writeSnapshot);
    await act(async () => close(f).click());
    expect(sync.exit).toHaveBeenCalledOnce();
    expect(f.back).toHaveBeenCalledOnce();
  } finally {
    await f.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));

it(
  'requests the accepted recovery receipt when leaving an existing-note edit without ' +
    'committing the note',
  async () => {
    const f = await mount();
    try {
      await f.click('addComment');
      await f.fill('Original note');
      await f.click('save');
      await f.click('editComment');
      await f.fill('Recovery edit');
      const committed = f.snapshot.workspace.history.length;
      await act(async () => close(f).click());
      expect(f.snapshot.workspace.history).toHaveLength(committed);
      expect(f.persistedSnapshot.draft?.annotation.text).toBe('Recovery edit');
      expect(sync.exit).toHaveBeenCalledOnce();
      expect(f.back).toHaveBeenCalledOnce();
    } finally {
      await f.cleanup();
    }
  }
);

it(
  'retains an existing-note checkpoint after failed flush and releases it only for a ' +
    'later successful exit',
  async () => {
    const f = await mount();
    try {
      await f.click('addComment');
      await f.fill('Original note');
      await f.click('save');
      await f.click('editComment');
      await f.fill('Retained recovery');
      const writeSnapshot = integration.snapshot.getMockImplementation()!;
      integration.snapshot.mockRejectedValue(new Error('Native refused'));
      await act(async () => close(f).click());
      expect(sync.exit).not.toHaveBeenCalled();
      expect(f.back).not.toHaveBeenCalled();
      expect(sync.sessions[0]!.getSnapshot().dirty).toBe(true);
      expect(sync.sessions[0]!.getCheckpointExitReceipt()).toBeNull();
      integration.snapshot.mockImplementation(writeSnapshot);
      await act(async () => close(f).click());
      expect(sync.exit).toHaveBeenCalledOnce();
      expect(f.back).toHaveBeenCalledOnce();
    } finally {
      await f.cleanup();
    }
  }
);

it('reacquires the existing-note action for later input after an obsolete exit attempt', async () => {
  const f = await mount();
  const rpc = deferred<unknown>();
  sync.exit.mockReturnValueOnce(rpc.promise);
  try {
    await f.click('addComment');
    await f.fill('Original note');
    await f.click('save');
    await f.click('editComment');
    await f.fill('Recovery edit');
    await act(async () => close(f).click());
    expect(sync.exit).toHaveBeenCalledOnce();
    await act(async () =>
      sync.sessions[0]!.saveAdvanced(sync.sessions[0]!.getSnapshot().snapshot.workspace.advanced)
    );
    await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
    expect(f.back).not.toHaveBeenCalled();
    await f.fill('Later recovery edit');
    await act(async () => sync.sessions[0]!.flushAutosave(['draft']));
    expect(f.persistedSnapshot.draft?.annotation.text).toBe('Later recovery edit');
    expect(sync.sessions[0]!.getCheckpointExitReceipt()).toBeNull();
    await act(async () => close(f).click());
    expect(sync.exit).toHaveBeenCalledTimes(2);
    expect(f.back).toHaveBeenCalledOnce();
  } finally {
    await f.cleanup();
  }
});

async function clickNew(fixture: Awaited<ReturnType<typeof mount>>) {
  await fixture.click('moreActions');
  const button = document
    .querySelector('[data-ui="gallery.videoReview.newProject"]')
    ?.closest<HTMLButtonElement>('button');
  if (!button) throw new Error('Missing actual New Project action.');
  await act(async () => button.click());
}

it('offers backup after the first edit with autosave off and skips an untouched source', async () => {
  const f = await mount();
  const backup = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (item) => item.textContent === 'gallery.app.selectionBackup'
    );
  try {
    await f.click('moreActions');
    expect(backup()?.disabled).toBe(false);
    await f.click('moreActions');
    await clickNew(f);
    const session = sync.sessions.at(-1)!;
    await act(async () => {
      await session.setAutosaveEnabled(false);
    });
    await f.click('moreActions');
    expect(backup()).toBeUndefined();
    await f.click('moreActions');
    await f.click('addComment');
    await f.fill('Keep this edit');
    await f.click('save');
    expect(session.getSnapshot().dirty).toBe(true);
    await f.click('moreActions');
    expect(backup()?.disabled).toBe(false);
    expect(integration.create).not.toHaveBeenCalled();
  } finally {
    await f.cleanup();
  }
});

it.each([false, true])(
  'requests the retained receipt before opening an unsaved project on the same source; independent=%s',
  async (archived) => {
    const f = await mount(true, archived);
    const rpc = deferred<unknown>();
    sync.exit.mockReturnValueOnce(rpc.promise);
    try {
      await f.click('comments');
      await clickNew(f);
      expect(sync.exit).toHaveBeenCalledExactlyOnceWith(
        receipt(1, archived ? 'recording:editor-a' : 'recording:r')
      );
      expect(integration.load).toHaveBeenCalledOnce();
      expect(close(f).disabled).toBe(true);
      expect(f.button('addComment').disabled).toBe(true);
      await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
      expect(integration.load).toHaveBeenCalledTimes(2);
      expect(integration.load.mock.lastCall).toEqual([
        expect.stringMatching(/^recording:quick-project:/),
        expect.any(AbortSignal),
        'recording:r',
      ]);
      expect(integration.create).not.toHaveBeenCalled();
      expect(sync.sessions.at(-1)!.getCheckpointExitReceipt()).toBeNull();
    } finally {
      await f.cleanup();
    }
  }
);

it('offers explicit save with autosave off and recovers after cancelling exit or a refused write', async () => {
  const f = await mount();
  const session = sync.sessions[0]!;
  const save = vi.spyOn(session, 'saveBuffered');
  const choose = (key: string) => {
    const control = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'gallery.videoReview.' + key
    );
    if (!control) throw Error('Missing button ' + key);
    return act(async () => control.click());
  };
  const edit = async (text: string) => {
    await f.click('addComment');
    await f.fill(text);
    await f.click('save');
    expect(session.getSnapshot().dirty).toBe(true);
  };
  try {
    await act(async () => {
      await session.setAutosaveEnabled(false);
    });
    await f.click('comments');
    await edit('Unsaved text');
    await act(async () => close(f).click());
    await choose('resetCancel');
    expect(f.back).not.toHaveBeenCalled();
    expect(session.getSnapshot().dirty).toBe(true);
    save.mockRejectedValueOnce(Error('quota'));
    await f.click('moreActions');
    await choose('save');
    expect(session.getSnapshot().dirty).toBe(true);
    expect(f.back).not.toHaveBeenCalled();
    await f.click('moreActions');
    await choose('save');
    expect(session.getSnapshot()).toMatchObject({ dirty: false, autosaveEnabled: false });
    await edit('Save on exit');
    await act(async () => close(f).click());
    expect(
      document.querySelector('[role="alertdialog"] button[data-command-tone="primary"]')
        ?.textContent
    ).toBe('gallery.videoReview.saveAndClose');
    await choose('saveAndClose');
    expect(f.back).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledTimes(3);
    expect(session.getSnapshot().dirty).toBe(false);
  } finally {
    save.mockRestore();
    await f.cleanup();
  }
});

it('keeps the current project on a failed save and opens after an advisory RPC refusal', async () => {
  const f = await mount();
  const save = vi.spyOn(sync.sessions[0]!, 'saveBuffered');
  try {
    save.mockRejectedValueOnce(new Error('Native refused'));
    await clickNew(f);
    expect(sync.exit).not.toHaveBeenCalled();
    expect(integration.load).toHaveBeenCalledOnce();
    sync.exit.mockRejectedValueOnce(new Error('Worker unavailable'));
    await clickNew(f);
    expect(save).toHaveBeenCalledTimes(2);
    expect(sync.exit).toHaveBeenCalledExactlyOnceWith(receipt(1));
    expect(integration.load).toHaveBeenCalledTimes(2);
    expect(integration.create).not.toHaveBeenCalled();
  } finally {
    save.mockRestore();
    await f.cleanup();
  }
});

it('preserves new edits and keeps the current project after the advisory New request', async () => {
  const f = await mount(true, true);
  const rpc = deferred<unknown>();
  sync.exit.mockReturnValueOnce(rpc.promise);
  try {
    await clickNew(f);
    expect(sync.exit).toHaveBeenCalledOnce();
    act(() =>
      sync.sessions[0]!.stageAutosave(
        'draft',
        () => ({
          change: { kind: 'draft', annotation: null, before: null },
          acknowledge: () => undefined,
          fail: () => undefined,
        }),
        { delay: 100000 }
      )
    );
    await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
    expect(sync.exit).toHaveBeenCalledOnce();
    expect(integration.load).toHaveBeenCalledOnce();
    expect(sync.sessions[0]!.getSnapshot().dirty).toBe(true);
  } finally {
    await f.cleanup();
  }
});

it.each(['close', 'back'])(
  'dispatches the selected Gallery %s action after the exit checkpoint',
  async (action) => {
    const onClose = vi.fn();
    const f = await mount(true, false, onClose);
    const rpc = deferred<unknown>();
    sync.exit.mockReturnValueOnce(rpc.promise);
    try {
      if (action === 'close') await act(async () => close(f).click());
      else {
        await f.click('moreActions');
        const back = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
          (item) => item.textContent === 'gallery.videoReview.back'
        );
        expect(back).toBeDefined();
        await act(async () => back!.click());
      }
      expect(sync.exit).toHaveBeenCalledOnce();
      expect(f.back).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => rpc.resolve({ kind: 'checkpoint-exit', outcome: 'requested' }));
      expect(f.back).toHaveBeenCalledTimes(action === 'back' ? 1 : 0);
      expect(onClose).toHaveBeenCalledTimes(action === 'close' ? 1 : 0);
    } finally {
      await f.cleanup();
    }
  }
);
