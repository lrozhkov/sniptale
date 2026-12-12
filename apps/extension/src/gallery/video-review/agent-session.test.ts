import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createGalleryAgentSession, bindGalleryAgentSession } from './agent-session';

function open() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  let gesture = false;
  const agent = createGalleryAgentSession(session, () => !gesture);
  return {
    ...agent,
    session,
    gesture: (active: boolean) => {
      gesture = active;
    },
    inspect: () => agent.execute({ type: 'project.inspect' }),
  };
}

it('revokes an old session even when the project identity is recreated', async () => {
  const first = open();
  const { version } = await first.inspect();
  first.close();
  await expect(first.inspect()).rejects.toThrow('closed');
  const second = open();
  await expect(
    second.execute({ type: 'project.save', requestId: crypto.randomUUID(), version })
  ).rejects.toThrow('stale');
  second.close();
});

it('preserves the current draft and history on gesture refusal', async () => {
  const agent = open();
  const { version } = await agent.inspect();
  agent.gesture(true);
  await expect(
    agent.execute({
      type: 'text.create',
      requestId: crypto.randomUUID(),
      version,
      start: 1,
      end: 2,
      timeDomain: 'source',
      text: 'Hi',
    })
  ).rejects.toThrow('busy');
  expect(await agent.inspect()).toMatchObject({ version, text: [], undo: 0 });
  agent.close();
});

it('admits fifty styled titles as one undoable change and refuses the last bad operation atomically', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 180, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  const send = async (type: string, args: object = {}) => {
    const { version } = await agent.execute({ type: 'project.inspect' });
    return agent.execute({ version, requestId: crypto.randomUUID(), type, ...args });
  };
  const inspect = () => agent.execute({ type: 'project.inspect' });
  const operations = [
    ...Array.from({ length: 50 }, (_, i) => ({
      type: i < 5 ? 'chapter.create' : 'title.create',
      timeDomain: 'result',
      start: 3 * i,
      end: 3 * i + 2,
      text: 'Title ' + i,
    })),
    { type: 'titles.style', color: '#abcdef' },
  ];
  try {
    await expect(
      send('edit.batch', { operations: [...operations, { ...operations[0], end: 999 }] })
    ).rejects.toThrow('operation:51:invalid-range');
    await expect(send('edit.batch', { operations, dryRun: true })).resolves.toMatchObject({
      applied: false,
    });
    expect(await inspect()).toMatchObject({ titles: [], undo: 0, dirty: false });
    await send('edit.batch', { operations });
    const result = await inspect();
    expect(result).toMatchObject({
      undo: 1,
      titles: Array.from({ length: 50 }, () => ({ color: '#abcdef' })),
    });
    await send('history.undo');
    expect(await inspect()).toMatchObject({ titles: [], undo: 0, redo: 1 });
    await send('history.redo');
    expect(await inspect()).toMatchObject({ undo: 1, redo: 0 });
  } finally {
    agent.close();
    session.dispose();
  }
});

it('blocks edits until pointer release, then revokes captured commands on unmount', async () => {
  const { session, close } = open();
  session.setAutosaveEnabled(false);
  const target = new EventTarget();
  vi.stubGlobal('window', target);
  const unbind = bindGalleryAgentSession(
    session,
    () => true,
    () => {
      throw new Error('unexpected-media');
    }
  );
  const execute = Reflect.get(target, 'sniptaleGalleryCommand') as ReturnType<
    typeof createGalleryAgentSession
  >['execute'];
  try {
    const { version } = await execute({ type: 'project.inspect' });
    const focus = {
      type: 'focus.create',
      version,
      requestId: crypto.randomUUID(),
      start: 1,
      end: 3,
      timeDomain: 'source',
      centerX: 0.5,
      centerY: 0.5,
      scale: 2,
      keyframes: [{ at: 0, centerX: 0.5, centerY: 0.5, scale: 1.75 }],
    };
    target.dispatchEvent(new Event('pointerdown'));
    await expect(execute(focus)).rejects.toThrow('busy');
    target.dispatchEvent(new Event('pointercancel'));
    target.dispatchEvent(new Event('pointerdown'));
    target.dispatchEvent(new Event('blur'));
    await execute(focus);
    expect(await execute({ type: 'project.inspect' })).toMatchObject({
      focus: [{ keyframes: [{ scale: 1.75 }] }],
    });
    await expect(execute(focus)).rejects.toThrow('stale');
  } finally {
    unbind();
    close();
    vi.unstubAllGlobals();
    await session.dispose();
  }
  expect(Reflect.has(target, 'sniptaleGalleryCommand')).toBe(false);
  await expect(execute({ type: 'project.inspect' })).rejects.toThrow('closed');
});

it('refuses unavailable output and empty undo without writing', async () => {
  const agent = open();
  try {
    const { version } = await agent.inspect();
    const requestId = crypto.randomUUID();
    await expect(agent.execute({ version, requestId, type: 'history.undo' })).rejects.toThrow(
      'empty-history'
    );
    await expect(agent.execute({ type: 'frames.render', version, times: [0] })).rejects.toThrow(
      'unavailable'
    );
    await expect(
      agent.execute({ type: 'export.start', version, requestId, format: 'archive' })
    ).rejects.toThrow('save-required');
    await expect(agent.execute({ type: 'export.cancel', jobId: requestId })).rejects.toThrow(
      'unavailable'
    );
    expect(await agent.inspect()).toMatchObject({ version, dirty: false });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('refuses stale, busy or dirty departure', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const { version } = await agent.inspect();
  agent.gesture(true);
  expect(() => agent.depart(version)).toThrow('busy');
  agent.gesture(false);
  agent.depart(version);
  await agent.execute({
    type: 'text.create',
    requestId: crypto.randomUUID(),
    version,
    start: 1,
    end: 2,
    timeDomain: 'source',
    text: 'Hi',
  });
  expect(() => agent.depart(version)).toThrow('stale');
  const next = await agent.inspect();
  expect(() => agent.depart(next.version)).toThrow('save-required');
  expect(await agent.inspect()).toMatchObject({ undo: 1, dirty: true });
  agent.close();
});

it('claims once, serializes clarification against edits and cancels a wait on disconnect', async () => {
  const { parseVideoWorkspace } =
    await import('../../composition/persistence/review-workspaces/parser');
  const { advanceReviewJob, reviewDraft } = await import('../../features/video/review/jobs');
  const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
  const seed = open();
  const session = createVideoReviewSession(seed.session.getSnapshot().snapshot, {
    readVideoWorkspace: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    saveVideoWorkspaceDraft: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    saveVideoWorkspaceSnapshot: async (args) => {
      const workspace = parseVideoWorkspace(args.workspace)!;
      return { workspace: { ...workspace, revision: args.expectedRevision + 1 }, draft: null };
    },
  });
  seed.close();
  await seed.session.dispose();
  const agent = createGalleryAgentSession(session, () => true);
  const call = async (type: string, fields: object = {}) => {
    const value = await agent.execute({ type, ...fields });
    return editingTools.find((tool) => tool.name === type)!.output.parse(value);
  };
  try {
    await session.changeReview(() => ({
      target: 'annotation',
      before: null,
      id: crypto.randomUUID(),
      at: 1,
      after: { id: 'old', text: 'Before attach', anchor: { kind: 'point', time: 0 } },
    }));
    const { version } = await agent.execute({ type: 'project.inspect' });
    await expect(call('review.list')).resolves.toMatchObject({
      total: 1,
      tasks: [
        {
          noteId: 'old',
          text: 'Before attach',
          state: 'draft',
          context: { kind: 'point', time: 0 },
        },
      ],
    });
    const attach = { client: 'codex', version, requestId: crypto.randomUUID() };
    const connected = await call('review.attach', attach);
    if (!('connectionId' in connected)) throw new Error('attach');
    const { connectionId } = connected;
    await expect(
      call('review.attach', { ...attach, requestId: crypto.randomUUID() })
    ).rejects.toThrow('review-in-use:codex');
    expect(agent.heartbeat({ connectionId, delivery: 'offline' })).toMatchObject({
      paused: true,
      assignment: null,
    });
    await expect(call('review.next', { connectionId })).resolves.toMatchObject({
      paused: true,
      assignment: null,
    });
    await expect(call('review.read', { connectionId, delivery: 'automatic' })).rejects.toThrow(
      'invalid-request'
    );
    await expect(call('review.next', { connectionId })).resolves.toMatchObject({
      paused: true,
      assignment: null,
    });
    expect(agent.heartbeat({ connectionId, delivery: 'wait' })).toMatchObject({
      paused: false,
    });
    const pending = call('review.next', { connectionId, waitMs: 15000 });
    await expect(call('project.inspect')).resolves.toMatchObject({ version });
    await session.changeReview((ledger) => {
      const entry = reviewDraft(ledger, 'a');
      advanceReviewJob(ledger, 'a', entry.revision, { kind: 'submit' });
      return {
        target: 'annotation',
        before: null,
        id: crypto.randomUUID(),
        at: 1,
        after: { id: 'a', text: 'Hi', anchor: { kind: 'project' } },
      };
    });
    const claim = await pending;
    if (!('assignment' in claim) || !claim.assignment) throw new Error('claim');
    expect(claim.assignment.context).toEqual({ kind: 'project' });
    await expect(call('review.next', { connectionId })).resolves.toEqual(claim);
    const review = { connectionId, noteId: 'a', revision: claim.assignment.revision };
    const edit = {
      version: claim.version,
      review,
      requestId: crypto.randomUUID(),
      operations: [{ type: 'title.create', timeDomain: 'result', start: 1, end: 2, text: 'Title' }],
    };
    agent.heartbeat({ connectionId, delivery: 'denied' });
    await expect(call('review.read', { connectionId, delivery: 'wait' })).rejects.toThrow(
      'invalid-request'
    );
    await expect(call('edit.batch', edit)).rejects.toThrow('stale-review');
    agent.heartbeat({ connectionId, delivery: 'automatic' });
    await session.changeReview((ledger) => {
      advanceReviewJob(ledger, 'a', review.revision, { kind: 'clarification', text: 'More' });
      return undefined;
    });
    await expect(call('edit.batch', edit)).rejects.toThrow('stale-review');
    const updated = await call('review.read', { connectionId });
    if (!('assignment' in updated) || !updated.assignment) throw new Error('read');
    review.revision = updated.assignment.revision;
    expect(updated.assignment.messages[0]?.text).toBe('More');
    await call('edit.batch', { ...edit, version: updated.version });
    const checked = await call('review.read', { connectionId });
    if (!('assignment' in checked) || !checked.assignment) throw new Error('read');
    expect(checked.assignment.applied).toEqual([edit.requestId]);
    review.revision = checked.assignment.revision;
    await call('review.resolve', {
      review,
      version: checked.version,
      requestId: crypto.randomUUID(),
      outcome: 'summary',
      text: 'Done',
    });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(3);
    const waiting = call('review.next', { connectionId, waitMs: 10000 });
    await call('review.detach', { connectionId });
    await expect(waiting).rejects.toThrow('review-closed');
    await expect(call('review.list', { limit: 1 })).resolves.toMatchObject({
      total: 2,
      tasks: [{ noteId: 'a', state: 'done', messages: [{ text: 'More' }, { text: 'Done' }] }],
    });
    await expect(call('review.read', { connectionId })).rejects.toThrow('review-closed');
    const cue = await call('text.create', {
      version: (await agent.execute({ type: 'project.inspect' })).version,
      requestId: crypto.randomUUID(),
      timeDomain: 'source',
      start: 1,
      end: 2,
      text: 'Remove me',
    });
    if (!('id' in cue) || typeof cue.id !== 'string') throw new Error('cue');
    const cueId = cue.id;
    await session.changeReview((ledger) => {
      const job = reviewDraft(ledger, 'delete');
      advanceReviewJob(ledger, job.id, job.revision, { kind: 'submit' });
      return {
        id: crypto.randomUUID(),
        at: 3,
        target: 'annotation',
        before: null,
        after: {
          id: 'delete',
          text: 'Delete',
          anchor: { kind: 'element', type: 'text', id: cueId },
        },
      };
    });
    const another = await call('review.attach', {
      ...attach,
      version: (await agent.execute({ type: 'project.inspect' })).version,
      requestId: crypto.randomUUID(),
      resume: true,
    });
    if (!('connectionId' in another)) throw new Error('attach');
    const active = await call('review.next', { connectionId: another.connectionId });
    if (!('assignment' in active) || !active.assignment) throw new Error('claim');
    const deletion = {
      connectionId: another.connectionId,
      noteId: 'delete',
      revision: active.assignment.revision,
    };
    await call('edit.batch', {
      version: active.version,
      requestId: crypto.randomUUID(),
      operations: [{ type: 'text.delete', id: cueId }],
      review: deletion,
    });
    const receipt = await call('review.read', { connectionId: another.connectionId });
    if (!('assignment' in receipt) || !receipt.assignment)
      throw new Error('missing deletion receipt');
    deletion.revision = receipt.assignment.revision;
    await expect(
      call('edit.batch', {
        ...edit,
        version: receipt.version,
        review: deletion,
        requestId: crypto.randomUUID(),
      })
    ).rejects.toThrow('stale-review');
    await call('review.resolve', {
      review: deletion,
      version: receipt.version,
      requestId: crypto.randomUUID(),
      outcome: 'summary',
      text: 'Deleted',
    });
    expect(
      session
        .getSnapshot()
        .snapshot.workspace.advanced.ui.review?.jobs.find((job) => job.id === 'delete')
    ).toMatchObject({ state: 'done', missing: true });
  } finally {
    agent.close();
    await session.dispose();
  }
});

it.each([true, false])(
  'clears working assignments on reset and reopens with autosave %s',
  async (enabled) => {
    const { parseVideoWorkspace } =
      await import('../../composition/persistence/review-workspaces/parser');
    const { reviewDraft, advanceReviewJob } = await import('../../features/video/review/jobs');
    const seed = open();
    let stored = seed.session.getSnapshot().snapshot;
    seed.close();
    await seed.session.dispose();
    const session = createVideoReviewSession(stored, {
      readVideoWorkspace: async () => stored,
      saveVideoWorkspaceAdvanced: vi.fn(),
      saveVideoWorkspaceDraft: vi.fn(),
      commitVideoWorkspace: vi.fn(),
      moveVideoWorkspaceHistory: vi.fn(),
      saveVideoWorkspaceSnapshot: async (args) => {
        const workspace = parseVideoWorkspace(args.workspace)!;
        stored = { workspace: { ...workspace, revision: args.expectedRevision + 1 }, draft: null };
        return stored;
      },
    });
    session.setAutosaveEnabled(enabled);
    await session.changeReview((ledger) => {
      const job = reviewDraft(ledger, 'n');
      advanceReviewJob(ledger, 'n', job.revision, { kind: 'submit' });
      advanceReviewJob(ledger, 'n', job.revision, { kind: 'claim' });
      return {
        id: crypto.randomUUID(),
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'n', text: 'Task', anchor: { kind: 'project' } },
      };
    });
    expect(stored.workspace.advanced.ui.review?.jobs[0]?.state).toBe('working');
    await session.reset();
    await session.saveBuffered();
    await session.dispose();
    expect(stored.workspace.advanced.ui.review?.jobs ?? []).toEqual([]);
    const reopened = createVideoReviewSession(stored);
    const agent = createGalleryAgentSession(reopened, () => true);
    try {
      const { version } = await agent.execute({ type: 'project.inspect' });
      await expect(
        agent.execute({
          type: 'review.attach',
          version,
          client: 'codex',
          requestId: crypto.randomUUID(),
        })
      ).resolves.toMatchObject({ assignment: null, paused: false });
    } finally {
      agent.close();
      await reopened.dispose();
    }
  }
);

it('undoes and redoes canvas and watermark commands in one shared history entry', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const send = async (type: string, fields = {}) =>
    agent.execute({
      type,
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      ...fields,
    });
  try {
    const operations = [
      { type: 'background.style', mode: 'solid', color: '#101020ff' },
      { type: 'watermark.style', mode: 'text', text: 'Proof' },
    ];
    await send('edit.batch', { operations, dryRun: true });
    expect(await agent.inspect()).toMatchObject({ undo: 0 });
    await send('edit.batch', { operations });
    expect(await agent.inspect()).toMatchObject({
      background: { enabled: true },
      watermark: { text: { value: 'Proof' } },
      undo: 1,
    });
    await send('history.undo');
    expect(await agent.inspect()).toMatchObject({ background: { enabled: false }, undo: 0 });
    await send('history.redo');
    expect(await agent.inspect()).toMatchObject({ watermark: { mode: 'text' }, undo: 1 });
  } finally {
    agent.close();
    agent.session.dispose();
  }
});
