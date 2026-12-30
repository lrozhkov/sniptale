import { reviewSelectionSeekTarget } from '../../composition/video-review/use-review-selection';
import { reviewTargets } from '../../features/video/review/jobs';
import type { projectView } from './connected-session';
import { applyProjectUpdate, projectEvents } from './project-events';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import * as agentExport from './agent-export';
import { createGalleryAgentSession, bindGalleryAgentSession } from './agent-session';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import * as picker from '../../composition/library-preview/catalog';
import * as batchOwner from '../../workflows/video-review/sequence-batch';
import { parseReviewOperation } from '../../features/video/review/validation';
import { insertRecordingGroup } from '../../features/video/review/montage/recording-group';
import * as fontCatalog from '../../workflows/fonts/catalog';
import * as tracking from '../../workflows/video-review/track-region';

it('follows a new shape against B only on an unambiguous part of the output and releases the read', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const file = new File(['second'], 'B.webm');
  const release = vi.fn();
  const read = vi.fn(async () => ({ file }));
  const bind = vi.fn(() => ({ read, release }));
  const context = {
    resource: {
      session,
      file: new File(['first'], 'A.webm'),
      sequenceMedia: { bind },
      source: workspace.source,
    },
    exporter: { index: { boundaries: [0, 2], audioCodec: 'opus' } },
  } as unknown as import('./agent-output').OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const spy = vi.spyOn(tracking, 'trackRegion').mockImplementation(async (plan) => {
    expect(plan.file).toBe(file);
    expect(plan.physical?.segment).toMatchObject({ sourceStart: 0, sourceEnd: 4 });
    const annotationEffects = plan.content.annotationEffects!;
    return {
      clip: annotationEffects.shapeClips![0]!,
      content: { ...plan.content, annotationEffects },
      report: { keys: 0, through: plan.at, manualAt: plan.at },
    };
  });
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const preview = (at: number) =>
      agent.execute({
        type: 'edit.batch',
        dryRun: true,
        version,
        requestId: crypto.randomUUID(),
        operations: [
          {
            type: 'shape.create',
            timeDomain: 'result',
            ref: 'row',
            start: at,
            end: 3.9,
            source: { x: 0.1, y: 0.3, width: 0.5, height: 0.2 },
          },
        ],
        follow: { id: '$row', at },
      });
    await expect(preview(1)).rejects.toThrow('choose-source');
    expect(bind).not.toHaveBeenCalled();
    await expect(preview(2.2)).resolves.toMatchObject({
      applied: false,
      follow: { manualAt: 2.2 },
    });
    expect(read).toHaveBeenCalledWith('B', expect.any(AbortSignal));
    expect(release).toHaveBeenCalledOnce();
    expect(session.getSnapshot().dirty).toBe(false);
  } finally {
    spy.mockRestore();
    agent.close();
    await session.dispose();
  }
});

it.each([1, 2] as const)(
  'checks a chosen original against the active cursor %i before navigation',
  async (cursor) => {
    const session = createVideoReviewSession({
      workspace: sequenceBackupWorkspace(cursor),
      draft: null,
    });
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const unbind = bindGalleryAgentSession(
      session,
      () => true,
      () => {
        throw new Error('unexpected-media');
      }
    );
    try {
      const command = Reflect.get(target, 'sniptaleGalleryCommand');
      const original = Reflect.get(command, 'originalId');
      expect(original('B')).toBe('project-asset:two');
      expect(() => original('project-asset:two')).toThrow('missing-source');
      if (cursor === 1) expect(() => original()).toThrow('choose-source');
      else {
        expect(original()).toBe('project-asset:two');
        expect(() => original('A')).toThrow('missing-source');
      }
      expect(session.getSnapshot().dirty).toBe(false);
    } finally {
      unbind();
      await session.dispose();
      vi.unstubAllGlobals();
    }
  }
);

function open(
  context?: Parameters<typeof createGalleryAgentSession>[2],
  duration = 4,
  advanced = createQuickEditAdvancedState(),
  mode: 'advanced' | 'basic' = 'advanced'
) {
  advanced.ui.mode = mode;
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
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
  const agent = createGalleryAgentSession(session, () => !gesture, context);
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
  await expect(agent.execute({ type: 'tracks.read', path: ['canvas'] })).resolves.toMatchObject({
    value: null,
  });
  const preview = await send('edit.batch', {
    dryRun: true,
    operations: [
      { type: 'background.style', mode: 'gradient', color: '#101b2d', endColor: '#204768' },
      {
        type: 'track.patch',
        changes: [
          {
            action: 'set',
            path: ['background', 'layout', 'shadow'],
            value: { color: '#081325', intensity: 26 },
          },
        ],
      },
    ],
  });
  expect(preview).toMatchObject({
    applied: false,
    results: [expect.anything(), expect.anything()],
  });
  expect(preview).not.toHaveProperty('issues');
  const mixed = await send('edit.batch', {
    dryRun: true,
    operations: [
      {
        type: 'track.patch',
        changes: [
          { action: 'remove', path: ['background', 'nonexistent'] },
          { action: 'set', path: ['audio', 'original', 'volume'], value: -1 },
          { action: 'set', path: ['background', 'layout', 'padding'], value: 4 },
        ],
      },
    ],
  });
  expect(mixed).toMatchObject({
    issues: [
      { change: 0, path: ['background', 'nonexistent'], code: 'missing-field' },
      { change: 1, path: ['audio', 'original', 'volume'], code: 'invalid-track' },
    ],
  });
  const invalid = await send('edit.batch', {
    dryRun: true,
    operations: [
      { type: 'title.create', timeDomain: 'result', start: 1, end: 999, text: 'X' },
      {
        type: 'track.patch',
        changes: [{ action: 'set', path: ['audio', 'original', 'volume'], value: -1 }],
      },
    ],
  });
  expect(invalid).toMatchObject({
    applied: false,
    results: [],
    issues: [
      { index: 0, code: 'invalid-range' },
      { index: 1, path: ['audio', 'original', 'volume'] },
    ],
  });
  expect(await inspect()).toMatchObject({ titles: [], undo: 0, dirty: false });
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
  const retainedFont = `face-file-${'c'.repeat(64)}` as const;
  const seed = captionSession(retainedFont);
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
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => {
      throw new Error('unexpected media access');
    }
  );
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
    const before = session.getSnapshot().snapshot.workspace.cursor;
    await expect(
      call('edit.batch', {
        version: updated.version,
        requestId: crypto.randomUUID(),
        review,
        recipe: rowsRecipe,
        timeline: [{ kind: 'cut', start: 0, end: 0.2 }],
      })
    ).rejects.toThrow('review-unsupported');
    for (const operation of [
      { type: 'object.edit', action: 'delete', id: 'annotations/@a' },
      { type: 'object.split', id: 'annotationEffects/shapeClips/@a', at: 1 },
      {
        type: 'track.patch',
        changes: [{ action: 'set', path: ['zoom', 'enabled'], value: false }],
      },
    ]) {
      await expect(
        call('edit.batch', {
          ...edit,
          requestId: crypto.randomUUID(),
          version: updated.version,
          operations: [...edit.operations, operation],
        })
      ).rejects.toThrow('review-unsupported');
      expect(session.getSnapshot().snapshot.workspace.cursor).toBe(before);
    }
    const catalog = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
    try {
      const revise = (font: string) => ({
        type: 'captions.style',
        enabled: true,
        style: { ...captionFields, font, margin: 0.25 },
      });
      for (const dryRun of [true, false]) {
        await expect(
          call('edit.batch', {
            ...edit,
            requestId: crypto.randomUUID(),
            version: updated.version,
            dryRun,
            operations: [revise(`face-file-${'d'.repeat(64)}`)],
          })
        ).rejects.toThrow('review-unsupported');
        expect(session.getSnapshot().snapshot.workspace.cursor).toBe(before);
      }
      await call('edit.batch', {
        ...edit,
        version: updated.version,
        operations: [...edit.operations, revise(retainedFont)],
      });
      expect(session.getSnapshot().document.advancedContent.captions?.style).toMatchObject({
        font: retainedFont,
        margin: 0.25,
      });
      expect(catalog).not.toHaveBeenCalled();
    } finally {
      catalog.mockRestore();
    }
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
    await expect(
      call('timeline.edit', {
        version: (await agent.execute({ type: 'project.inspect' })).version,
        requestId: crypto.randomUUID(),
        edit: { kind: 'overlay', lane: 'annotation', id: 'a', value: null },
      })
    ).rejects.toThrow('invalid-request');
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

it.each(['face-literata', `face-system-4142-${'a'.repeat(64)}`] as const)(
  'round-trips the caption margin through project.inspect without losing %s',
  async (font) => {
    const { editingTools, parseEditingRequest } =
      await import('@sniptale/runtime-contracts/video/editing');
    const inspect = editingTools.find(({ name }) => name === 'project.inspect')!.output;
    const fields = {
      position: 'top' as const,
      margin: 0.125,
      fontSize: 0.04,
      color: '#ffffffff',
      background: '#000000ff',
    };
    const agent = open(undefined, 4, {
      ...createQuickEditAdvancedState(),
      captions: { enabled: true, style: { ...fields, font } },
    });
    agent.session.setAutosaveEnabled(false);
    try {
      const current = inspect.parse(await agent.inspect());
      const style = font === 'face-literata' ? { ...fields, font } : fields;
      if (!('version' in current && 'captions' in current))
        throw new Error('Expected project details');
      expect(current.captions).toEqual({ enabled: true, style });
      expect(
        inspect.safeParse({
          ...current,
          captions: { enabled: true, style: { ...fields, font: 'file:///local.ttf' } },
        }).success
      ).toBe(false);
      const modify = parseEditingRequest({
        type: 'edit.batch',
        requestId: crypto.randomUUID(),
        version: current.version,
        operations: [{ type: 'captions.style', enabled: true, style: { ...style, margin: 0 } }],
      });
      await agent.execute(modify);
      expect(inspect.parse(await agent.inspect())).toMatchObject({
        captions: { enabled: true, style: { ...style, margin: 0 } },
      });
      expect(agent.session.getSnapshot().document.advancedContent.captions?.style).toEqual({
        ...fields,
        margin: 0,
        font,
      });
    } finally {
      agent.close();
      await agent.session.dispose();
    }
  }
);

const captionFields = {
  position: 'bottom',
  margin: 0.1,
  fontSize: 0.04,
  color: '#ffffffff',
  background: '#000000ff',
} as const;

function captionSession(font?: `face-${string}`, inherited = false, cueFont = font) {
  const style = { ...captionFields, ...(font && { font }) };
  const agent = open(
    () =>
      ({
        resource: {
          session: agent.session,
          file: new File(['video'], 'review.webm'),
          source: { mimeType: 'video/webm' },
        },
        exporter: { index: { boundaries: [0, 4], audioCodec: 'opus' } },
      }) as unknown as import('./agent-output').OutputContext,
    4,
    {
      ...createQuickEditAdvancedState(),
      captions: { enabled: true, style },
      text: {
        version: 1,
        fragments: [
          {
            id: 'cue',
            text: 'Line',
            originalText: '',
            timeDomain: 'result',
            start: 0,
            end: 2,
            revision: 0,
            timingRevision: 0,
            showInVideo: true,
            alignment: 'manual',
            ...(!inherited && { style: { ...captionFields, ...(cueFont && { font: cueFont }) } }),
          },
        ],
      },
    }
  );
  agent.session.setAutosaveEnabled(false);
  return agent;
}

it('keeps system caption fonts local on track reads and complete style edits', async () => {
  const font = `face-system-4142-${'a'.repeat(64)}` as const;
  const agent = captionSession(font);
  const read = (path?: string[]) => agent.execute({ type: 'tracks.read', path });
  const paths = [
    ['captions', 'style'],
    ['text', 'fragments', '@cue', 'style'],
  ];
  try {
    expect(JSON.stringify(await read())).not.toContain(font);
    for (const path of paths) {
      expect(await read(path)).toMatchObject({ value: captionFields });
      await expect(read([...path, 'font'])).rejects.toThrow('missing-field');
    }
    const value = { ...captionFields, margin: 0 };
    await agent.execute({
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      operations: [
        { type: 'track.patch', changes: paths.map((path) => ({ action: 'set', path, value })) },
      ],
    });
    const data = agent.session.getSnapshot().document.advancedContent;
    expect(data.captions?.style).toEqual({ ...value, font });
    expect(data.text?.fragments[0]?.style).toEqual({ ...value, font });
    expect(JSON.stringify(await read())).not.toContain(font);
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it.each([`face-system-4142-${'a'.repeat(64)}`, `face-file-${'c'.repeat(64)}`] as const)(
  'preserves inherited caption font %s on the first cue margin edit',
  async (font) => {
    const agent = captionSession(font, true);
    const files = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
    try {
      const { version } = await agent.inspect();
      const path = ['text', 'fragments', '@cue', 'style'];
      const value = {
        ...captionFields,
        margin: 0.2,
        ...(font.startsWith('face-file-') && { font }),
      };
      await agent.execute({
        type: 'edit.batch',
        version,
        requestId: crypto.randomUUID(),
        operations: [{ type: 'track.patch', changes: [{ path, action: 'set', value }] }],
      });
      const data = agent.session.getSnapshot().document.advancedContent;
      expect(data.captions?.style).toEqual({ ...captionFields, font });
      expect(data.text?.fragments[0]?.style).toEqual({ ...value, font });
      await expect(agent.execute({ type: 'tracks.read', path })).resolves.toHaveProperty(
        'value',
        value
      );
      expect(files).not.toHaveBeenCalled();
    } finally {
      files.mockRestore();
      agent.close();
      await agent.session.dispose();
    }
  }
);

it.each([`face-system-4142-${'a'.repeat(64)}`, `face-file-${'c'.repeat(64)}`, undefined] as const)(
  'rejects stale inheritance of %s after the track font changes in a shared editor',
  async (font) => {
    vi.stubGlobal('sniptaleProjectHost', true);
    const agent = captionSession(font, true);
    const files = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
    const command = (version: string, operation: object) =>
      agent.execute({
        type: 'edit.batch',
        version,
        requestId: crypto.randomUUID(),
        operations: [operation],
      });
    const setMargin = (version: string, style: object) =>
      command(version, {
        type: 'track.patch',
        changes: [
          {
            path: ['text', 'fragments', '@cue', 'style'],
            action: 'set',
            value: { ...style, margin: 0.25 },
          },
        ],
      });
    try {
      const first = await agent.inspect();
      const original = { ...captionFields, ...(font?.startsWith('face-file-') && { font }) };
      const replacement = { ...captionFields, font: 'face-literata' };
      await command(first.version, { type: 'captions.style', enabled: true, style: replacement });
      const second = await agent.inspect();
      const accepted = agent.session.getSnapshot().document;
      await expect(setMargin(first.version, original)).rejects.toThrow('conflict');
      const duplicate = (version: string, value: object) =>
        command(version, {
          type: 'object.edit',
          id: 'text/fragments/@cue',
          action: 'duplicate',
          changes: [{ path: ['style'], action: 'set', value }],
        });
      await expect(duplicate(first.version, { ...original, margin: 0.25 })).rejects.toThrow(
        font?.startsWith('face-file-') ? 'stale' : 'conflict'
      );
      expect(agent.session.getSnapshot().document).toBe(accepted);
      expect(await agent.inspect()).toMatchObject({ version: second.version, undo: 1 });
      await setMargin(second.version, replacement);
      expect(
        agent.session.getSnapshot().document.advancedContent.text?.fragments[0]?.style
      ).toEqual({
        ...replacement,
        margin: 0.25,
      });
      await duplicate((await agent.inspect()).version, { ...replacement, margin: 0.3 });
      const cues = agent.session.getSnapshot().document.advancedContent.text?.fragments;
      expect(cues).toHaveLength(2);
      expect(cues?.[1]?.style).toEqual({ ...replacement, margin: 0.3 });
      expect(files).not.toHaveBeenCalled();
    } finally {
      files.mockRestore();
      agent.close();
      await agent.session.dispose();
      vi.unstubAllGlobals();
    }
  }
);

it('does not restore an obsolete caption file after an intermediate font selection', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const font = `face-file-${'c'.repeat(64)}` as const;
  const agent = captionSession(font, true);
  const files = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
  const send = (version: string, operations: object[]) =>
    agent.execute({ type: 'edit.batch', version, requestId: crypto.randomUUID(), operations });
  const patch = (face: string) => ({
    type: 'track.patch',
    changes: [
      {
        path: ['text', 'fragments', '@cue', 'style'],
        action: 'set',
        value: { ...captionFields, font: face, margin: 0.25 },
      },
    ],
  });
  try {
    const first = await agent.inspect();
    await send(first.version, [
      { type: 'captions.style', enabled: true, style: { ...captionFields, font: 'face-literata' } },
    ]);
    const second = await agent.inspect();
    const accepted = agent.session.getSnapshot().document;
    await expect(send(first.version, [patch('face-golos'), patch(font)])).rejects.toThrow(
      'conflict'
    );
    expect(files).not.toHaveBeenCalled();
    await expect(send(second.version, [patch(font)])).rejects.toThrow('font-unavailable');
    expect(files).toHaveBeenCalledOnce();
    expect(agent.session.getSnapshot().document).toBe(accepted);
    expect(await agent.inspect()).toMatchObject({ version: second.version, undo: 1 });
  } finally {
    files.mockRestore();
    agent.close();
    await agent.session.dispose();
    vi.unstubAllGlobals();
  }
});

it.each(['reset original', 'reset copy', 'new cue', 'copy of copy'])(
  'checks the track font at the first override in a multi-step cue batch (%s)',
  async (scenario) => {
    vi.stubGlobal('sniptaleProjectHost', true);
    const font = `face-system-4142-${'a'.repeat(64)}` as const;
    const agent = captionSession(font, false, 'face-golos');
    const send = (version: string, operations: object[]) =>
      agent.execute({ type: 'edit.batch', version, requestId: crypto.randomUUID(), operations });
    const steps = (value: object) => {
      const reset = {
        type: 'object.edit',
        id: 'text/fragments/@cue',
        action: scenario === 'reset original' ? 'update' : 'duplicate',
        changes: [{ path: ['style'], action: 'remove' }],
        ref: 'target',
      };
      const create = {
        type: 'text.create',
        timeDomain: 'result',
        start: 2,
        end: 3,
        text: 'New',
        ref: 'target',
      };
      const edit = { type: 'object.edit', id: '$target' };
      return [
        scenario === 'new cue' ? create : reset,
        {
          ...edit,
          action: scenario === 'new cue' ? 'duplicate' : 'update',
          changes: [{ path: ['style'], action: 'set', value }],
        },
        ...(scenario === 'copy of copy'
          ? [
              { ...edit, action: 'duplicate' },
              { ...edit, action: 'delete' },
            ]
          : []),
      ];
    };
    try {
      const first = await agent.inspect();
      const replacement = { ...captionFields, font: 'face-literata' };
      await send(first.version, [{ type: 'captions.style', enabled: true, style: replacement }]);
      const second = await agent.inspect();
      const accepted = agent.session.getSnapshot().document;
      await expect(send(first.version, steps({ ...captionFields, margin: 0.25 }))).rejects.toThrow(
        'conflict'
      );
      expect(agent.session.getSnapshot().document).toBe(accepted);
      expect(await agent.inspect()).toMatchObject({ version: second.version, undo: 1 });
      const value = { ...replacement, margin: 0.25 };
      const receipt = await send(second.version, steps(value));
      expect(JSON.stringify(receipt)).not.toContain(font);
      expect(JSON.stringify(receipt)).not.toContain('inheritedFontCues');
      const data = agent.session.getSnapshot().document.advancedContent;
      expect(data.captions?.style).toEqual(replacement);
      expect(data.text?.fragments.at(-1)?.style).toEqual(value);
    } finally {
      agent.close();
      await agent.session.dispose();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['clear', 'replace'])(
  'allows a multi-step cue batch to %s an intermediate inherited font',
  async (change) => {
    vi.stubGlobal('sniptaleProjectHost', true);
    const agent = captionSession(`face-system-4142-${'a'.repeat(64)}`, true);
    try {
      const { version } = await agent.inspect();
      const send = (operations: object[]) =>
        agent.execute({ type: 'edit.batch', version, requestId: crypto.randomUUID(), operations });
      const replacement = { ...captionFields, font: 'face-literata' };
      await send([{ type: 'captions.style', enabled: true, style: replacement }]);
      const own = { ...captionFields, font: 'face-oswald', margin: 0.25 };
      const path = ['style'];
      await send([
        {
          type: 'object.edit',
          id: 'text/fragments/@cue',
          action: 'duplicate',
          ref: 'copy',
          changes: [{ path, action: 'set', value: { ...captionFields, margin: 0.25 } }],
        },
        {
          type: 'object.edit',
          id: '$copy',
          action: 'update',
          changes: [
            change === 'clear' ? { path, action: 'remove' } : { path, action: 'set', value: own },
          ],
        },
      ]);
      const data = agent.session.getSnapshot().document.advancedContent;
      expect(data.captions?.style).toEqual(replacement);
      expect(data.text?.fragments.map((cue) => cue.style)).toEqual([
        undefined,
        change === 'clear' ? undefined : own,
      ]);
    } finally {
      agent.close();
      await agent.session.dispose();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['face-golos', `face-system-4142-${'a'.repeat(64)}`] as const)(
  'allows a stale duplicate with a custom cue font %s independent of the track',
  async (font) => {
    vi.stubGlobal('sniptaleProjectHost', true);
    const agent = captionSession(font);
    try {
      const { version } = await agent.inspect();
      const send = (operation: object) =>
        agent.execute({
          type: 'edit.batch',
          version,
          requestId: crypto.randomUUID(),
          operations: [operation],
        });
      await send({
        type: 'captions.style',
        enabled: true,
        style: { ...captionFields, font: 'face-literata' },
      });
      const result = await send({
        type: 'object.edit',
        id: 'text/fragments/@cue',
        action: 'duplicate',
      });
      expect(result).not.toHaveProperty('inheritedFontCues');
      const data = agent.session.getSnapshot().document.advancedContent;
      expect(data.captions?.style.font).toBe('face-literata');
      expect(data.text?.fragments.map((cue) => cue.style?.font)).toEqual([font, font]);
    } finally {
      agent.close();
      await agent.session.dispose();
      vi.unstubAllGlobals();
    }
  }
);

it('edits caption objects without exposing or replacing the local font', async () => {
  const font = `face-system-4142-${'a'.repeat(64)}` as const;
  const agent = captionSession(font);
  const id = 'text/fragments/@cue';
  try {
    for (const target of [id, 'captions']) {
      const row = await agent.execute({
        type: 'tracks.read',
        catalog: { kind: 'objects', id: target },
      });
      expect(JSON.stringify(row)).not.toContain(font);
    }
    await agent.execute({
      type: 'edit.batch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      operations: [
        {
          type: 'object.edit',
          id,
          action: 'update',
          changes: [{ path: ['text'], action: 'set', value: 'New line' }],
        },
      ],
    });
    expect(agent.session.getSnapshot().document.advancedContent.text?.fragments[0]).toMatchObject({
      text: 'New line',
      style: { font },
    });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('refuses a missing caption file in a timeline object and a combined timeline batch', async () => {
  const agent = captionSession();
  const files = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
  const font = `face-file-${'a'.repeat(64)}`;
  try {
    const { version } = await agent.inspect();
    const before = agent.session.getSnapshot().document;
    await expect(
      agent.execute({
        type: 'edit.batch',
        requestId: crypto.randomUUID(),
        version,
        timeline: [{ kind: 'cut', start: 2, end: 3 }],
        operations: [{ type: 'captions.style', enabled: true, style: { ...captionFields, font } }],
      })
    ).rejects.toThrow('font-unavailable');
    await expect(
      agent.execute({
        type: 'timeline.edit',
        requestId: crypto.randomUUID(),
        version,
        edit: {
          kind: 'object',
          id: 'text/fragments/@cue',
          action: 'update',
          changes: [{ action: 'set', path: ['style', 'font'], value: font }],
        },
      })
    ).rejects.toThrow('font-unavailable');
    expect(agent.session.getSnapshot().document).toBe(before);
  } finally {
    files.mockRestore();
    agent.close();
    await agent.session.dispose();
  }
});

it('refuses a new system caption font on either track before committing any change', async () => {
  const agent = captionSession();
  try {
    const { version } = await agent.inspect();
    const before = agent.session.getSnapshot().document;
    for (const path of [
      ['captions', 'style'],
      ['text', 'fragments', '@cue', 'style'],
    ]) {
      const changes = [
        { path: ['captions', 'enabled'], action: 'set', value: false },
        { path, action: 'merge', value: { font: `face-system-4142-${'b'.repeat(64)}` } },
      ];
      await expect(
        agent.execute({
          type: 'edit.batch',
          requestId: crypto.randomUUID(),
          version,
          operations: [{ type: 'track.patch', changes }],
        })
      ).rejects.toThrow('protected-field');
      expect(agent.session.getSnapshot().document).toBe(before);
    }
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('checks new caption files in previews and commits and rechecks the version after loading', async () => {
  const agent = captionSession();
  const files = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
  const font = `face-file-${'b'.repeat(64)}` as const;
  const file = {
    id: font,
    source: 'file',
    family: 'Book',
    style: 'Regular',
    fullName: 'Book Regular',
    minWeight: 300,
    maxWeight: 800,
    italic: false,
    format: 'woff2',
    embedding: true,
    incarnation: 'gen',
    license: 'licensed',
    notice: 'notice',
  } as const;
  const select = vi.spyOn(fontCatalog, 'selectFont').mockResolvedValue({ id: font, info: file });
  try {
    const before = agent.session.getSnapshot().document;
    const { version } = await agent.inspect();
    const change = (dryRun: boolean, cue = false) =>
      agent.execute({
        type: 'edit.batch',
        requestId: crypto.randomUUID(),
        version,
        dryRun,
        operations: [
          cue
            ? {
                type: 'track.patch',
                changes: [
                  {
                    path: ['text', 'fragments', '@cue', 'style'],
                    action: 'merge',
                    value: { font },
                  },
                ],
              }
            : { type: 'captions.style', enabled: true, style: { ...captionFields, font } },
        ],
      });
    await expect(change(true)).rejects.toThrow('font-unavailable');
    await expect(change(false)).rejects.toThrow('font-unavailable');
    await expect(change(false, true)).rejects.toThrow('font-unavailable');
    expect(agent.session.getSnapshot().document).toBe(before);
    const delayed = Promise.withResolvers<Awaited<ReturnType<typeof fontCatalog.availableFiles>>>();
    files.mockReturnValueOnce(delayed.promise);
    const waiting = change(false);
    expect(files).toHaveBeenCalledTimes(4);
    agent.session.setAutosaveEnabled(true);
    delayed.resolve([file]);
    await expect(waiting).rejects.toThrow('stale');
    expect(agent.session.getSnapshot().document).toBe(before);
    agent.session.setAutosaveEnabled(false);
    files.mockResolvedValueOnce([file]);
    const apply = async (margin: number) =>
      agent.execute({
        type: 'edit.batch',
        requestId: crypto.randomUUID(),
        version: (await agent.inspect()).version,
        operations: [
          { type: 'captions.style', enabled: true, style: { ...captionFields, margin, font } },
        ],
      });
    expect(select).not.toHaveBeenCalled();
    select.mockRejectedValueOnce(new Error('Missing local file'));
    await expect(apply(0.1)).rejects.toThrow('font-unavailable');
    expect(agent.session.getSnapshot().document).toBe(before);
    files.mockResolvedValueOnce([file]);
    await apply(0.1);
    await apply(0.2);
    expect(files).toHaveBeenCalledTimes(6);
    expect(select).toHaveBeenCalledTimes(2);
    expect(select).toHaveBeenCalledWith(file, false);
    expect(agent.session.getSnapshot().document.advancedContent.captions?.style).toMatchObject({
      font,
      margin: 0.2,
    });
  } finally {
    select.mockRestore();
    files.mockRestore();
    agent.close();
    await agent.session.dispose();
  }
});

it('undoes and redoes canvas, watermark and caption commands in one shared history entry', async () => {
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
      {
        type: 'captions.style',
        enabled: true,
        style: {
          position: 'top',
          margin: 0.125,
          fontSize: 0.04,
          color: '#ffffff',
          background: '#000000',
        },
      },
    ];
    await send('edit.batch', { operations, dryRun: true });
    expect(await agent.inspect()).toMatchObject({ undo: 0 });
    await send('edit.batch', { operations });
    expect(await agent.inspect()).toMatchObject({
      background: { enabled: true },
      watermark: { text: { value: 'Proof' } },
      captions: { style: { margin: 0.125 } },
      undo: 1,
    });
    await send('history.undo');
    expect(await agent.inspect()).toMatchObject({
      background: { enabled: false },
      captions: null,
      undo: 0,
    });
    await send('history.redo');
    expect(await agent.inspect()).toMatchObject({
      watermark: { mode: 'text' },
      captions: { style: { margin: 0.125 } },
      undo: 1,
    });
  } finally {
    agent.close();
    agent.session.dispose();
  }
});

it('reads the output mute from the UI and rejects an old version before restoring it', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    await agent.session.setTrackControls([['music', true]]);
    const { version } = await agent.inspect();
    await agent.session.setTrackControls([['music', { outputVisible: false }]]);
    const read = () => agent.execute({ type: 'tracks.read', path: ['audio'] });
    const restore = (version: string) =>
      agent.execute({
        type: 'tracks.switch',
        version,
        requestId: crypto.randomUUID(),
        outputVisible: { music: true },
      });
    const muted = await read();
    expect(muted).toMatchObject({ enabled: { music: true }, outputVisible: { music: false } });
    await expect(restore(version)).rejects.toThrow('stale');
    await restore(muted.version);
    await expect(read()).resolves.toMatchObject({ outputVisible: { music: true } });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('switches modes in an initialized project without discarding track settings', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const before = await agent.inspect();
    const tracks = agent.session.getSnapshot().snapshot.workspace.advanced.ui.tracks;
    const change = (version: string, mode: string) =>
      agent.execute({
        type: 'project.manage',
        version,
        requestId: crypto.randomUUID(),
        edit: { kind: 'mode', mode },
      });
    const basic = await change(before.version, 'basic');
    expect(await agent.inspect()).toMatchObject({ mode: 'basic' });
    await expect(change(before.version, 'advanced')).rejects.toThrow('stale');
    await change(basic.version, 'advanced');
    expect(await agent.inspect()).toMatchObject({ mode: 'advanced' });
    expect(agent.session.getSnapshot().snapshot.workspace.advanced.ui.tracks).toEqual(tracks);
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

function libraryMaterial(id: string, kind: 'video' | 'audio'): picker.PickerMedia {
  return {
    id,
    kind,
    filename: 'Example',
    originalFilename: 'Example',
    createdAt: 1,
    updatedAt: 1,
    size: 5,
    mimeType: kind === 'video' ? 'video/webm' : 'audio/wav',
    width: null,
    height: null,
    duration: 2,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    hasThumbnail: false,
  };
}

it('replaces a group microphone by public ID without admitting ordinary audio as a source', async () => {
  const workspace = sequenceBackupWorkspace(0);
  workspace.history = [];
  workspace.advanced.ui.mode = 'advanced';
  const base = workspace.baseline!.sequence!;
  const mic = (id: string) => ({
    ...base.sources[0]!,
    id,
    assetId: 'asset-' + id,
    mediaId: 'recording:' + id,
    width: 0,
    height: 0,
    hasAudio: true,
    mimeType: 'audio/webm',
    recording: { id, groupId: 'capture-one', role: 'microphone' as const },
  });
  const sequence = insertRecordingGroup(base, [{ source: mic('prior'), offset: 0 }], () =>
    crypto.randomUUID()
  );
  workspace.baseline = { ...workspace.baseline!, sequence };
  const source = mic('next');
  const audio = libraryMaterial('ordinary', 'audio');
  const entries = vi.spyOn(picker, 'listPickerMedia').mockResolvedValue([
    audio,
    {
      ...libraryMaterial(source.mediaId, 'audio'),
      mimeType: source.mimeType,
      recordingGroup: { role: 'microphone', order: 2, sourceLabel: null, groupId: 'capture-one' },
    },
  ]);
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const media = { prepareInsert: vi.fn(async () => source), bind: vi.fn(), dispose: vi.fn() };
  const agent = createGalleryAgentSession(
    session,
    () => true,
    undefined,
    undefined,
    undefined,
    media
  );
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const preview = { type: 'montage.source', version };
    const listed = await agent.execute(preview);
    expect(listed).toMatchObject({
      materials: [{ mediaId: audio.id }, { mediaId: source.mediaId, microphone: true }],
    });
    const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
    editingTools.find((t) => t.name === 'montage.source')!.output.parse(listed);
    const expected = { id: source.id, duration: source.duration };
    const replace = (mediaId: string) =>
      agent.execute({
        type: 'montage.edit',
        version,
        requestId: crypto.randomUUID(),
        edit: { kind: 'replace-source', sourceId: 'prior', expected, mediaId },
      });
    await expect(agent.execute({ ...preview, mediaId: audio.id })).rejects.toThrow('missing-media');
    await expect(replace(audio.id)).rejects.toThrow('missing-media');
    expect(media.prepareInsert).not.toHaveBeenCalled();
    await expect(agent.execute({ ...preview, mediaId: source.mediaId })).resolves.toMatchObject({
      source: { ...expected, role: 'microphone' },
    });
    await replace(source.mediaId);
    const soundId = sequence.sounds[0]!.id;
    const basis = await agent.execute({ type: 'project.inspect' });
    const speed = (id: string) =>
      agent.execute({
        type: 'montage.edit',
        version: basis.version,
        requestId: crypto.randomUUID(),
        dryRun: true,
        edit: {
          kind: 'speed',
          trackIds: ['screen'],
          range: { start: 0, end: 2 },
          microphoneSoundIds: [id],
          rate: 2,
          ramp: { mode: 'speed', curve: 'linear', inSeconds: 0.25, outSeconds: 0.25 },
        },
      });
    await expect(speed(source.id)).rejects.toThrow('recording-member');
    await expect(speed(soundId)).resolves.toMatchObject({
      version: basis.version,
      applied: false,
      speed: {
        profiles: [
          { trackId: 'screen', duration: 1.125 },
          { id: soundId, duration: 1.125 },
        ],
      },
    });
    await expect(
      agent.execute({ type: 'tracks.read', path: ['sequence', 'sounds'] })
    ).resolves.toMatchObject({
      value: [{ id: sequence.sounds[0]!.id, lane: 'voiceover', sourceId: 'next' }],
    });
  } finally {
    entries.mockRestore();
    agent.close();
    await session.dispose();
  }
});

it('rechecks each known library ID and admits only available audio to a durable batch', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession(
    { workspace, draft: null },
    {
      readVideoWorkspace: vi.fn(),
      saveVideoWorkspaceAdvanced: vi.fn(),
      saveVideoWorkspaceDraft: vi.fn(),
      moveVideoWorkspaceHistory: vi.fn(),
      saveVideoWorkspaceSnapshot: vi.fn(),
      commitVideoWorkspace: async ({ operation, expectedRevision }) => ({
        workspace: {
          ...workspace,
          revision: expectedRevision + 1,
          history: [
            ...workspace.history.slice(0, workspace.cursor),
            parseReviewOperation(operation, workspace.source.duration)!,
          ],
          cursor: workspace.cursor + 1,
        },
        draft: null,
      }),
    }
  );
  const video = libraryMaterial('recording:other', 'video');
  const audio = libraryMaterial('project-asset:music', 'audio');
  const entries = vi.spyOn(picker, 'listPickerMedia').mockResolvedValue([video, audio]);
  const batch = vi
    .spyOn(batchOwner, 'withBatchAudio')
    .mockImplementation(async (items, _id, _signal, check, _retained, commit) => {
      check();
      return commit(items.map((item) => ({ ...item, assetId: audio.id, clipId: 'result-music' })));
    });
  const media = { prepareInsert: vi.fn(), bind: vi.fn(), dispose: vi.fn() };
  const agent = createGalleryAgentSession(
    session,
    () => true,
    undefined,
    undefined,
    undefined,
    media
  );
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const preview = { type: 'montage.source', version };
    const listed = await agent.execute(preview);
    expect(listed).toMatchObject({
      materials: [{ mediaId: video.id }, { mediaId: audio.id, duration: audio.duration }],
    });
    if (!('materials' in listed) || !listed.materials) throw Error('missing-materials');
    const song = listed.materials.find((item) => item.kind === 'audio')!;
    entries.mockResolvedValue([{ ...audio, duration: null }]);
    const unavailable = await agent.execute(preview);
    expect(unavailable).not.toHaveProperty('materials.0.duration');
    entries.mockResolvedValue([video, audio]);
    const select = () => agent.execute({ ...preview, mediaId: video.id });
    const insert = {
      kind: 'insert',
      trackId: 'screen',
      newTrack: false,
      mute: false,
      time: 2,
      ripple: true,
      mediaId: video.id,
      expected: { id: 'B', duration: 4 },
    };
    const write = (edit: unknown) =>
      agent.execute({ type: 'montage.edit', version, requestId: crypto.randomUUID(), edit });
    const mix = {
      kind: 'insert-batch',
      items: [],
      audio: [{ mediaId: song.mediaId, time: 0, duration: song.duration, lane: 'music' }],
    };
    entries.mockResolvedValue([
      { ...video, savedIndependently: false },
      { ...audio, prepareNative: true },
    ]);
    await expect(select()).rejects.toThrow('missing-media');
    await expect(write(insert)).rejects.toThrow('missing-media');
    await expect(
      write({ kind: 'replace-source', sourceId: 'A', mediaId: video.id, expected: insert.expected })
    ).rejects.toThrow('missing-media');
    await expect(write({ kind: 'insert-batch', items: [insert], audio: [] })).rejects.toThrow(
      'missing-media'
    );
    await expect(write(mix)).rejects.toThrow('missing-media');
    expect(media.prepareInsert).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(workspace.cursor);
    entries.mockResolvedValue([audio]);
    await expect(write(mix)).resolves.toMatchObject({ applied: true });
    expect(session.getSnapshot().document.advancedContent.audio.music).toMatchObject([
      { id: 'result-music', duration: audio.duration },
    ]);
  } finally {
    batch.mockRestore();
    entries.mockRestore();
    agent.close();
    await session.dispose();
  }
});

it('previews a granted material and manages autosave and history through the agent', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const source = session.getSnapshot().document.sequence!.sources[0]!;
  const entries = vi
    .spyOn(picker, 'listPickerMedia')
    .mockResolvedValue([
      libraryMaterial(source.mediaId!, 'video'),
      libraryMaterial('different', 'video'),
    ]);
  const media = { prepareInsert: vi.fn(async () => source), bind: vi.fn(), dispose: vi.fn() };
  const agent = createGalleryAgentSession(
    session,
    () => true,
    undefined,
    undefined,
    undefined,
    media
  );
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const preview = { type: 'montage.source', version, mediaId: source.mediaId };
    const result = await agent.execute(preview);
    const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
    editingTools.find((t) => t.name === 'montage.source')!.output.parse(result);
    expect(result).toMatchObject({ version, source: { id: source.id, duration: source.duration } });
    await expect(agent.execute({ ...preview, mediaId: 'different' })).rejects.toThrow(
      'changed-source'
    );
    const changed = await agent.execute({
      type: 'project.manage',
      version,
      requestId: crypto.randomUUID(),
      edit: { kind: 'autosave', enabled: true },
    });
    expect(changed.version).not.toBe(version);
    editingTools.find((t) => t.name === 'project.manage')!.output.parse(changed);
    expect(session.getSnapshot().autosaveEnabled).toBe(true);
    await expect(agent.execute(preview)).rejects.toThrow('stale');
    const history = await agent.execute({ type: 'project.inspect', history: true });
    editingTools.find((t) => t.name === 'project.inspect')!.output.parse(history);
    expect(history).toMatchObject({
      version: changed.version,
      history: workspace.history.map(({ id }) => ({ id })),
    });
  } finally {
    entries.mockRestore();
    agent.close();
    await session.dispose();
  }
});

it('uses the same project locks during a projection, a write and an unlocked retry', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  const read = () => agent.execute({ type: 'tracks.read', path: ['sequence'] });
  const lock = (version: string, value: boolean) =>
    agent.execute({
      type: 'tracks.switch',
      version,
      requestId: crypto.randomUUID(),
      locked: { source: value, style: value, composition: value },
    });
  const rename = (version: string, dryRun: boolean) =>
    agent.execute({
      type: 'montage.edit',
      version,
      requestId: crypto.randomUUID(),
      dryRun,
      edit: { kind: 'rename-track', trackId: 'screen', name: 'Report' },
    });
  try {
    const { version } = await lock((await read()).version, true);
    const locked = { source: true, style: true, composition: true };
    await expect(read()).resolves.toMatchObject({ version, locked });
    await expect(agent.execute({ type: 'project.inspect' })).resolves.toMatchObject({
      version,
      locked,
    });
    const snapshot = session.getSnapshot();
    for (const dry of [true, false]) {
      await expect(rename(version, dry)).rejects.toThrow('track-locked:source');
      expect(session.getSnapshot().snapshot.workspace).toEqual(snapshot.snapshot.workspace);
      expect((await read()).version).toBe(version);
    }
    const unlocked = await lock(version, false);
    await expect(read()).resolves.toMatchObject({
      locked: { source: false, style: false, composition: false },
    });
    await expect(rename(unlocked.version, true)).resolves.toMatchObject({
      applied: false,
      version: unlocked.version,
    });
    await rename(unlocked.version, false);
    expect(
      session.getSnapshot().document.sequence!.tracks.find((t) => t.id === 'screen')?.name
    ).toBe('Report');
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('edits an identified track and reads the accepted structure without replacing project data', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const inspect = () => agent.execute({ type: 'project.inspect' });
    const edit = (version: string, value: unknown) =>
      agent.execute({ type: 'montage.edit', version, requestId: crypto.randomUUID(), edit: value });
    const before = await inspect();
    const split = { kind: 'split', trackId: 'screen', clipId: 'first', time: 1 };
    await expect(edit(before.version, { ...split, source: {} })).rejects.toThrow('invalid-request');
    const snapshot = session.getSnapshot();
    const simulate = (edit: unknown) =>
      agent.execute({
        type: 'montage.edit',
        version: before.version,
        requestId: crypto.randomUUID(),
        dryRun: true,
        edit,
      });
    await expect(simulate(split)).resolves.toMatchObject({
      version: before.version,
      applied: false,
    });
    const copy = {
      kind: 'copy-clips',
      token: crypto.randomUUID(),
      trackId: 'screen',
      clipId: 'first',
    };
    const paste = {
      kind: 'paste-clips',
      token: copy.token,
      time: 5,
      toTrackId: 'screen',
      ripple: false,
    };
    await simulate(copy);
    await expect(simulate(paste)).rejects.toThrow('stale');
    await edit(before.version, copy);
    await simulate({ ...copy, token: crypto.randomUUID() });
    await expect(simulate(paste)).rejects.toThrow('missing-media');
    await expect(
      simulate({
        kind: 'insert-batch',
        items: [],
        audio: [{ lane: 'music', mediaId: 'abc', time: 0, duration: 1 }],
      })
    ).rejects.toThrow('dry-run-unavailable');
    expect(session.getSnapshot().snapshot.workspace).toEqual(snapshot.snapshot.workspace);
    const changed = await edit(before.version, split);
    const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
    editingTools.find((t) => t.name === 'montage.edit')!.output.parse(changed);
    await expect(edit(before.version, split)).rejects.toThrow('stale');
    const value = {
      scenes: [{ id: 'opening', start: 0, end: 1, title: 'Intro', chapter: true, excluded: false }],
      markers: [],
    };
    const accepted = await edit(changed.version, { kind: 'structure', value });
    const read = () => agent.execute({ type: 'tracks.read', path: ['sequence', 'structure'] });
    await expect(read()).resolves.toMatchObject({ value });
    await agent.execute({
      type: 'history.undo',
      version: accepted.version,
      requestId: crypto.randomUUID(),
    });
    expect(session.getSnapshot().document.sequence?.structure?.scenes ?? []).toEqual([]);
    const current = await inspect();
    await agent.execute({
      type: 'history.redo',
      version: current.version,
      requestId: crypto.randomUUID(),
    });
    await expect(read()).resolves.toMatchObject({ value });
    const locked = await edit((await inspect()).version, {
      kind: 'lock',
      trackId: 'screen',
      locked: true,
    });
    await expect(edit(locked.version, { ...split, time: 0.5 })).rejects.toThrow('track-locked');
    expect((await inspect()).version).toBe(locked.version);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('switches tracks together and rejects a queued change after the version changes', async () => {
  const agent = open();
  const { version } = await agent.inspect();
  const change = (enabled: boolean) =>
    agent.execute({
      type: 'tracks.switch',
      version,
      requestId: crypto.randomUUID(),
      enabled: { audio: true, music: enabled, voiceover: enabled },
    });
  const first = change(false);
  const second = change(true);
  await expect(first).resolves.toMatchObject({ dirty: true });
  await expect(second).rejects.toThrow('busy');
  await expect(change(true)).rejects.toThrow('stale');
  await expect(
    agent.execute({ type: 'tracks.read', path: ['audio', 'original'] })
  ).resolves.toMatchObject({
    enabled: { music: false, voiceover: false },
    value: { muted: false },
  });
  agent.close();
});

const catalogIo = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  verify: vi.fn(),
  apply: vi.fn(),
}));
vi.mock('../../composition/persistence/effect-bundles', () => ({
  listEffectBundles: catalogIo.list,
  getEffectBundle: catalogIo.get,
}));
vi.mock('../../features/video/project/effect-instance/catalog-reader', () => ({
  readVerifiedCatalogDocument: catalogIo.verify,
}));
vi.mock('../../workflows/video-review/annotation-acquisition', () => ({
  applyReviewAnnotationCatalogDocument: catalogIo.apply,
}));

it('lists usable animation documents and verifies the selected digest before insertion', async () => {
  const agent = open(() => {
    throw new Error('unexpected media access');
  });
  vi.stubGlobal('document', { documentElement: { lang: 'en' } });
  const sha256 = 'a'.repeat(64);
  const documents = [
    { id: 'arrow', sha256 },
    { id: 'hidden', enabled: false },
  ];
  const pack = { status: 'ready', enabled: true, packId: 'demo', documents, entry: { documents } };
  const selection = { kind: 'animation', packId: 'demo', documentId: 'arrow' };
  const read = (catalog: object) => agent.execute({ type: 'tracks.read', catalog });
  catalogIo.list.mockResolvedValue([pack, { ...pack, enabled: false }, { status: 'error' }]);
  catalogIo.get.mockResolvedValueOnce(null).mockResolvedValue(pack);
  catalogIo.verify.mockResolvedValue({
    document: { controls: ['size'] },
    catalogDocument: { sha256, presetPreferences: [] },
  });
  catalogIo.apply.mockImplementation(({ assertCurrentTarget }) => {
    assertCurrentTarget();
    return 'added';
  });
  try {
    await expect(read({ kind: 'animations' })).resolves.toMatchObject({
      value: [{ documentId: 'arrow', sha256 }],
    });
    await expect(read(selection)).rejects.toThrow('missing-animation');
    await expect(read(selection)).resolves.toMatchObject({ value: { controls: ['size'], sha256 } });
    expect(catalogIo.verify).toHaveBeenCalledWith(pack, 'arrow');
    const { version } = await agent.inspect();
    const insert = (options: object) =>
      agent.execute({
        type: 'timeline.edit',
        requestId: crypto.randomUUID(),
        version,
        edit: { ...selection, start: 1, end: 2, timeDomain: 'source', sha256, ...options },
      });
    await expect(insert({ sha256: 'b'.repeat(64) })).rejects.toThrow('missing-animation');
    expect(catalogIo.apply).not.toHaveBeenCalled();
    await expect(insert({ attachment: 'viewport', timeDomain: 'result' })).resolves.toMatchObject({
      id: 'added',
    });
    expect(catalogIo.apply).toHaveBeenCalledWith(
      expect.objectContaining({ attachment: 'viewport', timeDomain: 'result', documentId: 'arrow' })
    );
    await expect(insert({ presetId: 'large' })).resolves.toMatchObject({ id: 'added' });
  } finally {
    vi.unstubAllGlobals();
    agent.close();
  }
});

it('looks up GL transition controls and refuses an unknown selection', async () => {
  const agent = open();
  const read = (name?: string) =>
    agent.execute({ type: 'tracks.read', catalog: { kind: 'transitions', name } });
  try {
    const data = await read();
    const value = 'value' in data ? data.value : null;
    expect(Array.isArray(value)).toBe(true);
    await expect(read(String(Array.isArray(value) && value[0]))).resolves.toHaveProperty(
      'value.controls'
    );
    await expect(read('unknown-transition')).rejects.toThrow('missing-transition');
  } finally {
    agent.close();
  }
});

it('rejects title pixels at the schema boundary with the field and units', async () => {
  const agent = open();
  const { version } = await agent.execute({ type: 'project.inspect' });
  await expect(
    agent.execute({
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      version,
      operations: [
        { type: 'title.create', timeDomain: 'result', start: 0, end: 1, text: 'A', fontSize: 55 },
      ],
    })
  ).rejects.toThrow('operation:0:font-size-fraction');
  agent.close();
});

it('keeps object addresses through duplication, deletion, undo and stale edits', async () => {
  const agent = open(() => {
    throw new Error('unexpected-media');
  });
  agent.session.setAutosaveEnabled(false);
  const send = async (type: string, fields: object = {}) =>
    agent.execute({
      type,
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      ...fields,
    });
  const read = (id?: string) =>
    agent.execute({ type: 'tracks.read', catalog: { kind: 'objects', id } });
  const edit = (id: string, action: string, changes?: object[]) =>
    send('timeline.edit', { edit: { kind: 'object', id, action, changes } });
  try {
    await send('edit.batch', {
      operations: [
        { type: 'title.create', text: 'first', start: 0, end: 1, timeDomain: 'result' },
        {
          type: 'focus.create',
          centerX: 0.5,
          centerY: 0.5,
          scale: 1.5,
          start: 0,
          end: 1,
          timeDomain: 'result',
        },
      ],
    });
    const state = await agent.inspect();
    if (!('titles' in state)) throw new Error('missing-project');
    const title = 'annotationEffects/textClips/@' + state.titles[0]!.id;
    const focus = 'zoom/regions/@' + state.focus[0]!.id;
    expect(await read()).toMatchObject({
      value: expect.arrayContaining([expect.objectContaining({ id: title })]),
    });
    expect(await read(focus)).toMatchObject({
      value: {
        properties: expect.arrayContaining([
          expect.objectContaining({
            path: ['transform', 'scale'],
            animation: 'focus-key',
            current: 1.5,
            min: 1,
            max: 4,
          }),
        ]),
      },
    });
    const copy = await edit(title, 'duplicate', [
      { path: ['text'], action: 'set', value: 'second' },
    ]);
    if (!('id' in copy) || typeof copy.id !== 'string') throw new Error('missing-copy');
    expect(copy.id).not.toBe(title);
    await edit(title, 'delete');
    await expect(read(title)).rejects.toThrow('missing-item');
    expect(await read(copy.id)).toMatchObject({ value: { value: { text: 'second' } } });
    await send('history.undo');
    await edit(title, 'update', [{ path: ['text'], action: 'set', value: 'original' }]);
    expect(await read(title)).toMatchObject({ value: { value: { text: 'original' } } });
    await expect(
      edit(copy.id, 'update', [{ path: ['id'], action: 'set', value: 'forged' }])
    ).rejects.toThrow('protected-field');
    const titleId = state.titles[0]!.id;
    const container = 'annotationEffects';
    const target = ['textClips', '@' + titleId];
    for (const change of [
      { path: [...target, 'id'], action: 'set', value: 'forged' },
      { path: target, action: 'merge', value: { id: 'forged' } },
      {
        path: ['textClips'],
        action: 'set',
        value: agent.session
          .getSnapshot()
          .document.advancedContent.annotationEffects!.textClips!.map((clip) => ({
            ...clip,
            id: 'forged',
          })),
      },
    ])
      await expect(edit(container, 'update', [change])).rejects.toThrow('protected-field');
    expect(await read(title)).toMatchObject({ value: { value: { text: 'original' } } });
    await edit(container, 'update', [{ path: [...target, 'text'], action: 'set', value: 'valid' }]);
    expect(await read(title)).toMatchObject({ value: { value: { text: 'valid' } } });
    await expect(edit('background', 'duplicate')).rejects.toThrow('singleton');
    await expect(
      send('timeline.edit', {
        version: state.version,
        edit: { kind: 'object', action: 'delete', id: title },
      })
    ).rejects.toThrow('stale');
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('keeps the viewer project address stable across an agent batch and rejects delayed writes', async () => {
  const { session, close } = open();
  session.setAutosaveEnabled(false);
  const file = new File(['video'], 'review.webm');
  const target = new EventTarget();
  vi.stubGlobal('window', target);
  const unbind = bindGalleryAgentSession(
    session,
    () => true,
    () =>
      ({
        resource: { session, file, source: { mimeType: 'video/webm' } },
        exporter: { index: { boundaries: [0, 4], audioCodec: 'opus' } },
      }) as unknown as import('./agent-output').OutputContext
  );
  try {
    const read = () =>
      Reflect.get(target, 'sniptaleGalleryCommand') as ReturnType<
        typeof createGalleryAgentSession
      >['execute'] & {
        projectId: string;
        source(): { file: File; type: string };
        view(): NonNullable<ReturnType<typeof projectView>>;
      };
    const command = read();
    expect(command.projectId).toBe('recording:r');
    expect(command.source().file).toBe(file);
    expect(command.source().type).toBe('video/webm');
    expect(command.view().state).not.toHaveProperty('document');
    const { version } = await command({ type: 'project.inspect' });
    const batch = {
      type: 'edit.batch',
      version,
      requestId: crypto.randomUUID(),
      timeline: [{ kind: 'cut', start: 1, end: 2 }],
      operations: [{ type: 'title.create', text: 'Intro', start: 0, end: 1, timeDomain: 'result' }],
    };
    const splitPreview = (at: number) =>
      command({
        ...batch,
        requestId: crypto.randomUUID(),
        dryRun: true,
        inspectAt: [0.5, 1],
        operations: [
          { type: 'shape.create', timeDomain: 'result', start: 0, end: 2, ref: 'plate' },
          { type: 'object.split', at, id: '$plate', ref: 'right' },
        ],
      });
    await expect(splitPreview(2)).resolves.toMatchObject({
      applied: false,
      issues: [{ section: 'operations', index: 1, code: 'invalid-split' }],
    });
    await expect(splitPreview(1)).resolves.toMatchObject({
      version,
      applied: false,
      results: [{ ref: 'plate' }, { ref: 'right' }],
      checks: [
        { at: 0.5, layers: [{ id: expect.any(String), space: 'viewport', box: { width: 0.5 } }] },
        { at: 1, layers: [{ id: expect.any(String), space: 'viewport', box: { width: 0.5 } }] },
      ],
    });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    const pending = command(batch);
    expect(read().projectId).toBe('recording:r');
    const result = await pending;
    expect(result.version).not.toBe(version);
    const { projectReviewWorkspace } =
      await import('../../workflows/video-review/session-durable-access');
    const transferred = JSON.parse(JSON.stringify(command.view().state));
    expect(transferred.snapshot.workspace.history.length).toBeGreaterThan(0);
    expect(projectReviewWorkspace(transferred.snapshot)).toEqual(session.getSnapshot().document);
    expect(read().projectId).toBe('recording:r');
    await expect(read()({ ...batch, requestId: crypto.randomUUID() })).rejects.toThrow('stale');
    expect(await read()({ type: 'project.inspect' })).toMatchObject({
      version: result.version,
      resultDuration: 3,
      titles: [{ text: 'Intro' }],
    });
  } finally {
    unbind();
    expect(Reflect.has(target, 'sniptaleGalleryCommand')).toBe(false);
    close();
    vi.unstubAllGlobals();
    await session.dispose();
  }
});

it('replays a coalesced change and branches from undo without losing history or drafts', async () => {
  const agent = open();
  const { session } = agent;
  session.setAutosaveEnabled(false);
  const notify = vi.fn();
  const events = projectEvents(session, notify);
  let state = session.getSnapshot();
  let { sequence } = events.capture();
  const send = async (type: 'text.create' | 'history.undo' | 'history.redo') => {
    const { version } = await agent.inspect();
    const base = { version, requestId: crypto.randomUUID() };
    await agent.execute(
      type === 'text.create'
        ? { ...base, type, start: 1, end: 2, timeDomain: 'source', text: 'Hi' }
        : { ...base, type }
    );
  };
  const receive = () => {
    const update = events.update(sequence)!;
    const packet = JSON.parse(JSON.stringify(update));
    state = applyProjectUpdate(state, packet);
    sequence = update.sequence;
    expect(JSON.stringify(state.document)).toEqual(JSON.stringify(session.getSnapshot().document));
    expect(state.snapshot.workspace.history).toEqual(
      session.getSnapshot().snapshot.workspace.history
    );
    expect(events.update(sequence)).toBeNull();
    return update;
  };
  try {
    expect(events.update(sequence)).toBeNull();
    await send('text.create');
    await send('history.undo');
    receive();
    await send('history.redo');
    expect(receive().change?.history).toEqual({ retained: 1, appended: [] });
    await send('history.undo');
    await send('text.create');
    expect(receive().change?.history.retained).toBe(0);
    expect(notify).toHaveBeenCalled();
  } finally {
    events.unsubscribe();
    agent.close();
    await session.dispose();
  }
});

it.each([true, false])(
  'merges a focus and a title from the same base in either order (focus first %s)',
  async (focusFirst) => {
    const { session, close } = open();
    session.setAutosaveEnabled(false);
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    vi.stubGlobal('sniptaleProjectHost', true);
    const unbind = bindGalleryAgentSession(
      session,
      () => true,
      () => {
        throw Error('unexpected-media');
      }
    );
    try {
      const command = Reflect.get(target, 'sniptaleGalleryCommand') as ReturnType<
        typeof createGalleryAgentSession
      >['execute'] & {
        editing(id: string, value: boolean, navigation?: boolean): void;
        depart(version: string): void;
      };
      const { version } = await command({ type: 'project.inspect' });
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
      };
      const title = {
        type: 'text.create',
        version,
        requestId: crypto.randomUUID(),
        start: 1,
        end: 2,
        timeDomain: 'source',
        text: 'Hi',
      };
      command.editing('take', false, true);
      expect(() => command.depart(version)).toThrow('save-required');
      command.editing('take', false, false);
      command.depart(version);
      command.editing('drag', true);
      await command(focusFirst ? focus : title);
      await command(focusFirst ? title : focus);
      const after = await command({ type: 'project.inspect' });
      expect(after).toMatchObject({
        undo: 2,
        focus: [{ transform: { scale: 2 } }],
        text: [{ text: 'Hi' }],
      });
      await expect(
        command({ type: 'history.undo', requestId: crypto.randomUUID(), version: after.version })
      ).rejects.toThrow('busy');
      command.editing('drag', false);
      await command({
        type: 'history.undo',
        requestId: crypto.randomUUID(),
        version: after.version,
      });
      expect(await command({ type: 'project.inspect' })).toMatchObject(
        focusFirst
          ? { undo: 1, text: [], focus: [{ transform: { scale: 2 } }] }
          : { undo: 1, text: [{ text: 'Hi' }], focus: [] }
      );
    } finally {
      unbind();
      close();
      vi.unstubAllGlobals();
      await session.dispose();
    }
  }
);

it('limits profile fonts to the current owner and checks again after loading the catalog', async () => {
  const agent = open();
  const fonts = vi.spyOn(fontCatalog, 'availableFiles').mockResolvedValue([]);
  const request = { type: 'tracks.read', catalog: { kind: 'fonts' } };
  try {
    const { version } = await agent.inspect();
    const connected = await agent.execute({
      type: 'review.attach',
      client: 'codex',
      version,
      requestId: crypto.randomUUID(),
    });
    if (!('connectionId' in connected)) throw Error('attach');
    const { connectionId } = connected;
    await expect(agent.execute(request)).rejects.toThrow('review-required');
    await expect(agent.execute(request, crypto.randomUUID())).rejects.toThrow('review-closed');
    await expect(agent.execute({ type: 'tracks.read', path: ['audio'] })).resolves.toHaveProperty(
      'value'
    );
    expect(fonts).not.toHaveBeenCalled();
    await expect(agent.execute(request, connectionId)).resolves.toHaveProperty('value');
    const delayed = Promise.withResolvers<Awaited<ReturnType<typeof fontCatalog.availableFiles>>>();
    fonts.mockReturnValueOnce(delayed.promise);
    const pending = agent.execute(request, connectionId);
    expect(fonts).toHaveBeenCalledTimes(2);
    await agent.execute({ type: 'review.detach', connectionId });
    delayed.resolve([]);
    await expect(pending).rejects.toThrow('review-closed');
  } finally {
    fonts.mockRestore();
    agent.close();
    await agent.session.dispose();
  }
});

it('accepts a direct edit from the attached idle thread and refuses a retired owner', async () => {
  const agent = open();
  try {
    const { version } = await agent.inspect();
    const connected = await agent.execute({
      type: 'review.attach',
      client: 'codex',
      version,
      requestId: crypto.randomUUID(),
    });
    if (!('connectionId' in connected)) throw Error('attach');
    const { connectionId } = connected;
    const command = {
      type: 'text.create',
      requestId: crypto.randomUUID(),
      version,
      start: 1,
      end: 2,
      timeDomain: 'source',
      text: 'Hi',
    };
    for (const request of [
      { type: 'montage.source', version },
      { type: 'templates.read', version, tool: 'text' },
    ]) {
      await expect(agent.execute(request)).rejects.toThrow('review-required');
      await expect(agent.execute(request, crypto.randomUUID())).rejects.toThrow('review-closed');
    }
    await expect(agent.execute(command)).rejects.toThrow('review-required');
    await expect(agent.execute(command, crypto.randomUUID())).rejects.toThrow('review-closed');
    await agent.execute(command, connectionId);
    expect(await agent.inspect()).toMatchObject({ undo: 1 });
    await agent.execute({ type: 'review.detach', connectionId });
    await expect(agent.execute(command, connectionId)).rejects.toThrow('review-closed');
  } finally {
    agent.close();
  }
});

it('accepts a catalog effect on an empty role and undoes the assignment', async () => {
  const agent = open();
  try {
    const { version } = await agent.inspect();
    const path = ['audio', 'roleProcessing', 'sfx'];
    const read = () => agent.execute({ type: 'tracks.read', path: ['audio'] });
    await expect(
      agent.execute({ type: 'tracks.read', catalog: { kind: 'audio-effects' } })
    ).resolves.toMatchObject({
      value: {
        roles: expect.arrayContaining(['sfx']),
        effects: expect.arrayContaining([expect.objectContaining({ kind: 'eq' })]),
      },
    });
    const effect = { kind: 'eq', parameters: { gain: -6 } };
    await agent.execute({
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      version,
      operations: [
        { type: 'track.patch', changes: [{ action: 'set', path, value: { effects: [effect] } }] },
      ],
    });
    await expect(read()).resolves.toMatchObject({
      value: { roleProcessing: { sfx: { effects: [effect] } } },
    });
    await agent.execute({
      type: 'history.undo',
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
    });
    await expect(read()).resolves.not.toHaveProperty('value.roleProcessing.sfx');
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('blocks beat analysis during a gesture without blocking ordinary metadata', async () => {
  const agent = open();
  try {
    agent.gesture(true);
    await expect(
      agent.execute({ type: 'tracks.read', catalog: { kind: 'beats', id: 'audio/music/@song' } })
    ).rejects.toThrow('busy');
    await expect(agent.execute({ type: 'tracks.read', path: ['audio'] })).resolves.toHaveProperty(
      'version'
    );
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('detaches a copied title at its inspected first frame after a speed edit', async () => {
  const agent = open(
    () =>
      ({
        resource: { session: agent.session, source: { mimeType: 'video/webm' } },
        exporter: { index: { boundaries: [0, 6, 10, 11, 12], audioCodec: 'opus' } },
      }) as unknown as import('./agent-output').OutputContext,
    12
  );
  agent.session.setAutosaveEnabled(false);
  const batch = async (operations: object[], timeline?: object[]) =>
    agent.execute({
      type: 'edit.batch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      operations,
      timeline,
    });
  try {
    const range = { start: 5, end: 6, timeDomain: 'result' };
    await batch([
      { type: 'shape.create', ref: 'row', ...range },
      { type: 'title.create', ...range, text: 'Row', parent: { id: '$row', at: 5 } },
    ]);
    await batch(
      [{ type: 'titles.style', color: '#abcdef' }],
      [
        { kind: 'cut', start: 10, end: 11 },
        { kind: 'speed', start: 0, end: 6, rate: 1.5, audio: 'speed' },
      ]
    );
    const shape =
      agent.session.getSnapshot().document.advancedContent.annotationEffects!.shapeClips![0]!;
    await batch([
      {
        type: 'object.edit',
        id: 'annotationEffects/shapeClips/@' + shape.id,
        action: 'duplicate',
        group: { at: 1.4 },
      },
    ]);
    const state = await agent.inspect();
    if (!('titles' in state)) throw new Error('missing-project');
    const { id, resultSlices } = state.titles[1]!;
    const at = resultSlices[0]!.start;
    const { document, snapshot } = agent.session.getSnapshot();
    const target = reviewTargets(document, 12);
    const selection = reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id },
      {
        document,
        duration: 12,
        advanced: { ...snapshot.workspace.advanced, ...document.advancedContent },
        sourceTime: 0,
        resultTime: 0,
        markers: [],
      }
    );
    expect(selection).toEqual({ domain: 'result', time: at });
    const task = target({ kind: 'element', type: 'title', id });
    await batch([{ type: 'titles.style', ids: [id], parent: { id: null, at } }]);
    expect(at).toBe(1.4);
    expect(task.slices[0]?.start).toBe(at);
    const lane = agent.session.getSnapshot().document.advancedContent.annotationEffects;
    expect(lane?.textClips?.find((title) => title.id === id)?.parent).toBeUndefined();
  } finally {
    agent.close();
  }
});

it('publishes track locks and rejects writes and dry runs before changing any field', async () => {
  const agent = open();
  const { version } = await agent.inspect();
  const locked = await agent.execute({
    type: 'tracks.switch',
    version,
    requestId: crypto.randomUUID(),
    locked: { originalAudio: true },
  });
  expect(locked.version).not.toBe(version);
  const read = () => agent.execute({ type: 'tracks.read', path: ['audio', 'original'] });
  await expect(read()).resolves.toMatchObject({
    locked: { originalAudio: true },
    value: { muted: false, volume: 1 },
  });
  const change = (version: string, dryRun: boolean) =>
    agent.execute({
      type: 'edit.batch',
      version,
      requestId: crypto.randomUUID(),
      dryRun,
      operations: [
        {
          type: 'track.patch',
          changes: [
            { action: 'set', path: ['audio', 'original', 'muted'], value: true },
            { action: 'set', path: ['audio', 'original', 'volume'], value: 0.5 },
          ],
        },
      ],
    });
  for (const dry of [true, false])
    await expect(change(locked.version, dry)).rejects.toThrow('track-locked:original-audio');
  await expect(read()).resolves.toMatchObject({
    version: locked.version,
    value: { muted: false, volume: 1 },
  });
  const unlocked = await agent.execute({
    type: 'tracks.switch',
    version: locked.version,
    requestId: crypto.randomUUID(),
    locked: { originalAudio: false },
  });
  await change(unlocked.version, false);
  await expect(read()).resolves.toMatchObject({ value: { muted: true, volume: 0.5 } });
  agent.close();
});

it('refuses privacy on locked Graphics and accepts a retry with the current version', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const lock = (version: string, value: boolean) =>
    agent.execute({
      type: 'tracks.switch',
      version,
      requestId: crypto.randomUUID(),
      locked: { annotationEffects: value },
    });
  const apply = (version: string, dryRun: boolean) =>
    agent.execute({
      type: 'edit.batch',
      version,
      requestId: crypto.randomUUID(),
      dryRun,
      operations: [
        {
          type: 'shape.create',
          start: 1,
          end: 3,
          timeDomain: 'result',
          privacy: { mode: 'cover' },
        },
      ],
    });
  try {
    const locked = await lock((await agent.inspect()).version, true);
    for (const dryRun of [true, false]) {
      await expect(apply(locked.version, dryRun)).rejects.toThrow(
        'track-locked:annotation-effects'
      );
    }
    expect(agent.session.getSnapshot().document.advancedContent.annotationEffects).toBeUndefined();
    const unlocked = await lock(locked.version, false);
    await expect(apply(locked.version, true)).rejects.toThrow('stale');
    const changed = await apply(unlocked.version, false);
    await expect(
      agent.execute({ type: 'tracks.read', path: ['annotationEffects', 'shapeClips'] })
    ).resolves.toMatchObject({
      version: changed.version,
      value: [{ privacy: { mode: 'cover', blurRadius: 12 } }],
    });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('allows a border on locked View and refuses a mixed batch on locked Graphics', async () => {
  const agent = open();
  try {
    const { version } = await agent.inspect();
    const lock = (version: string, locked: Record<string, boolean>) =>
      agent.execute({ type: 'tracks.switch', version, requestId: crypto.randomUUID(), locked });
    const view = await lock(version, { zoom: true });
    const border = {
      type: 'highlight.create',
      kind: 'border',
      start: 1,
      end: 3,
      timeDomain: 'result',
      area: { x: 0.2, y: 0.4, width: 0.3, height: 0.2 },
    };
    const batch = (version: string, operations: unknown[]) =>
      agent.execute({ type: 'edit.batch', version, requestId: crypto.randomUUID(), operations });
    const created = await batch(view.version, [border]);
    const inspected = await agent.inspect();
    expect(inspected).toMatchObject({
      locked: { zoom: true },
      focus: [{ family: 'border', track: 'annotationEffects' }],
    });
    const objects = await agent.execute({ type: 'tracks.read', catalog: { kind: 'objects' } });
    if (!('value' in objects)) throw new Error('Expected the object catalog');
    expect(objects.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          track: 'annotationEffects',
          path: ['zoom', 'regions', expect.any(String)],
        }),
      ])
    );
    const graphics = await lock(created.version, { zoom: false, annotationEffects: true });
    await expect(
      batch(graphics.version, [
        {
          type: 'track.patch',
          changes: [{ action: 'set', path: ['audio', 'original', 'muted'], value: true }],
        },
        { ...border, start: 3, end: 4 },
      ])
    ).rejects.toThrow('track-locked:annotation-effects');
    await expect(
      agent.execute({ type: 'tracks.read', path: ['audio', 'original'] })
    ).resolves.toMatchObject({ version: graphics.version, value: { muted: false } });
  } finally {
    agent.close();
  }
});

it.each([true, false])(
  'allows visibility changes without editing locked legacy Graphics (View %s)',
  async (view) => {
    const { createReviewRectangle } =
      await import('../../features/video/review/annotation-effects/shape');
    const advanced = createQuickEditAdvancedState();
    delete advanced.ui.independentGraphics;
    advanced.ui.tracks.zoom = view;
    advanced.zoom.enabled = view;
    advanced.ui.tracks.annotationEffects = !view;
    advanced.ui.lockedTracks = { annotationEffects: true };
    advanced.annotationEffects = {
      enabled: !view,
      instances: [],
      shapeClips: [createReviewRectangle(0, 3, 0, true)],
    };
    const agent = open(undefined, 4, advanced);
    const change = (version: string, controls: object) =>
      agent.execute({
        type: 'tracks.switch',
        version,
        requestId: crypto.randomUUID(),
        ...controls,
      });
    try {
      const { version } = await agent.inspect();
      const before = agent.session.getSnapshot().document.advancedContent.annotationEffects;
      const adopted = await change(version, { enabled: { annotationEffects: !view } });
      expect(adopted.version).not.toBe(version);
      const switched = await change(adopted.version, { enabled: { zoom: !view } });
      expect(switched.version).not.toBe(adopted.version);
      const current = agent.session.getSnapshot();
      expect(current.snapshot.workspace.advanced.ui).toMatchObject({
        independentGraphics: true,
        tracks: { zoom: !view, annotationEffects: !view },
        lockedTracks: { annotationEffects: true },
      });
      expect(current.document.advancedContent.annotationEffects).toEqual(before);
    } finally {
      agent.close();
    }
  }
);

it('protects legacy Graphics through history, direct content patches and focus creation', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const advanced = createQuickEditAdvancedState();
  delete advanced.ui.independentGraphics;
  advanced.ui.tracks.annotationEffects = true;
  advanced.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 3, 0, true)],
  };
  const agent = open(undefined, 8, advanced);
  const send = async (type: string, args: object = {}) =>
    agent.execute({
      type,
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      ...args,
    });
  const lock = (annotationEffects: boolean) =>
    send('tracks.switch', { locked: { annotationEffects } });
  const blocked = async (type: string, args: object = {}) => {
    const { version } = await agent.inspect();
    const before = agent.session.getSnapshot().snapshot;
    await expect(send(type, args)).rejects.toThrow('track-locked:annotation-effects');
    expect((await agent.inspect()).version).toBe(version);
    expect(agent.session.getSnapshot().snapshot).toBe(before);
  };
  try {
    const shape = advanced.annotationEffects.shapeClips![0]!;
    const operations = [
      {
        type: 'track.patch',
        changes: [
          {
            action: 'set',
            path: ['annotationEffects', 'shapeClips', '@' + shape.id, 'x'],
            value: 0.15,
          },
        ],
      },
    ];
    await send('edit.batch', { operations });
    await lock(true);
    await blocked('history.undo');
    await lock(false);
    await send('history.undo');
    await lock(true);
    for (const dryRun of [true, false]) await blocked('edit.batch', { dryRun, operations });
    const focus = { start: 5, end: 7, timeDomain: 'source', centerX: 0.5, centerY: 0.5, scale: 2 };
    await send('focus.create', focus);
    expect(agent.session.getSnapshot().document.advancedContent.annotationEffects).toEqual(
      advanced.annotationEffects
    );
    expect(agent.session.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);
  } finally {
    agent.close();
  }
});

it('edits implicit canvas from source and restores the override through history', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const send = async (type: string, fields = {}) =>
    agent.execute({
      type,
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      ...fields,
    });
  const read = () =>
    agent.execute({ type: 'tracks.read', catalog: { kind: 'objects', id: 'canvas' } });
  const raw = () => agent.execute({ type: 'tracks.read', path: ['canvas'] });
  const update = (fields: Record<string, unknown>) => ({
    type: 'object.edit',
    id: 'canvas',
    action: 'update',
    changes: Object.entries(fields).map(([field, value]) => ({
      action: 'set',
      path: field.split('.'),
      value,
    })),
  });
  try {
    expect(await read()).toMatchObject({
      value: {
        value: { width: 640, height: 360 },
        actions: ['update'],
        properties: expect.arrayContaining([
          expect.objectContaining({ path: ['width'], step: 2, max: 7680 }),
          expect.objectContaining({ path: ['cropMode'], current: 'fit' }),
          expect.objectContaining({ path: ['crop', 'x'], active: false }),
        ]),
      },
    });
    const operations = [update({ width: 360, cropMode: 'crop' })];
    await send('edit.batch', { operations, dryRun: true });
    expect(await raw()).toMatchObject({ value: null });
    await send('edit.batch', { operations });
    const square = {
      width: 360,
      height: 360,
      crop: { x: 0.21875, y: 0, width: 0.5625, height: 1 },
    };
    expect(await raw()).toMatchObject({ value: square });
    await send('history.undo');
    expect(await raw()).toMatchObject({ value: null });
    await send('history.redo');
    for (const fields of [
      { width: 361 },
      { width: 7680, height: 7680 },
      { 'crop.x': 0.9 },
      { cropMode: 'fit', 'crop.width': 0.4 },
      { cropMode: 'other' },
    ]) {
      await expect(send('edit.batch', { operations: [update(fields)] })).rejects.toThrow();
    }
    expect(await raw()).toMatchObject({ value: square });
    await send('edit.batch', { operations: [update({ 'crop.x': 0 }), update({ width: 180 })] });
    expect(await raw()).toMatchObject({
      value: { width: 180, crop: { width: 0.28125, x: 0.140625 } },
    });
    await send('edit.batch', {
      operations: [{ type: 'object.edit', id: 'canvas', action: 'delete' }],
    });
    expect(await raw()).toMatchObject({ value: null });
  } finally {
    agent.close();
  }
});

it('resolves source dimensions for a direct canvas timeline edit', async () => {
  const agent = open(() => {
    throw Error('unexpected-media');
  });
  agent.session.setAutosaveEnabled(false);
  try {
    await agent.execute({
      type: 'timeline.edit',
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      edit: {
        kind: 'object',
        id: 'canvas',
        action: 'update',
        changes: [{ action: 'set', path: ['width'], value: 180 }],
      },
    });
    expect(await agent.execute({ type: 'tracks.read', path: ['canvas'] })).toMatchObject({
      value: { width: 180, height: 360 },
    });
  } finally {
    agent.close();
  }
});

it('pages the project, one scene and addresses with a shared budget and rejects stale cursors', async () => {
  const agent = open();
  const cue = { timeDomain: 'result', start: 0, end: 3 };
  const { version } = await agent.execute({
    type: 'edit.batch',
    version: (await agent.inspect()).version,
    requestId: crypto.randomUUID(),
    operations: [
      { type: 'text.create', ...cue, text: 'Cue' },
      { type: 'title.create', ...cue, text: 'First' },
      { type: 'title.create', ...cue, text: 'Last' },
    ],
  });
  const project = { type: 'project.inspect', limit: 2 };
  const first = await agent.execute(project);
  expect(first).toMatchObject({
    version,
    text: [{ text: 'Cue' }],
    titles: [{ text: 'First' }],
    nextCursor: expect.any(String),
  });
  const cursor = Reflect.get(first, 'nextCursor');
  const end = await agent.execute({ ...project, cursor });
  expect(end).toMatchObject({ version, text: [], titles: [{ text: 'Last' }] });
  expect(end).not.toHaveProperty('nextCursor');
  await expect(agent.execute({ ...project, cursor, at: 1 })).rejects.toThrow();
  const point = { ...project, at: 1, limit: 1 };
  const scene = await agent.execute(point);
  expect(scene).toMatchObject({ scene: { layers: [{ text: 'First' }] } });
  const next = Reflect.get(scene, 'nextCursor');
  await expect(agent.execute({ ...point, cursor: next })).resolves.toMatchObject({
    scene: { layers: [{ text: 'Last' }] },
  });
  await expect(agent.execute({ ...point, cursor: next, at: 2 })).rejects.toThrow();
  const objects = { type: 'tracks.read', catalog: { kind: 'objects' } };
  const full = Reflect.get(await agent.execute(objects), 'value');
  const page = await agent.execute({ ...objects, limit: 1 });
  expect(page).toMatchObject({ value: full.slice(0, 1) });
  const more = Reflect.get(page, 'nextCursor');
  expect(await agent.execute({ ...objects, limit: 2, cursor: more })).toMatchObject({
    value: full.slice(1, 3),
  });
  await expect(agent.execute({ ...objects, cursor })).rejects.toThrow();
  await agent.execute({ type: 'history.undo', requestId: crypto.randomUUID(), version });
  await expect(agent.execute({ ...objects, cursor: more })).rejects.toThrow('stale');
  await expect(agent.execute({ ...project, cursor })).rejects.toThrow('stale');
  agent.close();
});

it('binds captured pages to the window, telemetry generation and document version', async () => {
  const request = { type: 'tracks.read', catalog: { kind: 'captured' } };
  const unavailable = open();
  await expect(unavailable.execute(request)).rejects.toThrow('history-unavailable');
  unavailable.close();
  await unavailable.session.dispose();
  const resource: Pick<
    import('../../composition/video-review/use-session').LoadedReview,
    'telemetry'
  > = {
    telemetry: {
      recordingId: 'r',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      signals: [],
      actionEvents: Array.from({ length: 33 }, (_, i) => ({
        id: 'click-' + i,
        kind: 'CLICK' as const,
        time: i / 10,
        duration: 0.05,
        point: { x: 1, y: 2 },
        recordingPoint: { x: 0.5, y: 0.4 },
        label: 'Click',
        preset: 'NONE' as const,
        data: { button: 0 },
      })),
    },
  };
  const agent = open(() => ({ resource }) as unknown as import('./agent-output').OutputContext);
  agent.session.setAutosaveEnabled(false);
  try {
    const first = await agent.execute(request);
    expect(Reflect.get(first, 'value')).toHaveLength(32);
    const cursor = Reflect.get(first, 'nextCursor');
    await expect(agent.execute({ ...request, cursor })).resolves.toMatchObject({
      value: [{ ref: { id: 'click-32' } }],
    });
    await expect(
      agent.execute({ ...request, cursor, catalog: { kind: 'captured', start: 1 } })
    ).rejects.toThrow('stale');
    await expect(
      agent.execute({ ...request, cursor, catalog: { kind: 'objects' } })
    ).rejects.toThrow('stale');
    const pending = agent.execute(request);
    resource.telemetry = structuredClone(resource.telemetry);
    await expect(pending).rejects.toThrow('stale');
    await expect(agent.execute({ ...request, cursor })).rejects.toThrow('stale');
    const current = Reflect.get(await agent.execute(request), 'nextCursor');
    await agent.execute({
      type: 'text.create',
      requestId: crypto.randomUUID(),
      version: (await agent.inspect()).version,
      start: 1,
      end: 2,
      timeDomain: 'source',
      text: 'New revision',
    });
    await expect(agent.execute({ ...request, cursor: current })).rejects.toThrow('stale');
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

const rowsRecipe = {
  kind: 'titleRows',
  groups: [
    {
      at: 0.5,
      duration: 1.5,
      area: { x: 0.05, y: 0.06, width: 0.46, height: 0.22 },
      rows: [
        { ref: 'heading', text: 'Title' },
        { ref: 'line', text: 'Line', delay: 0.2 },
      ],
      detail: {
        ref: 'detail',
        source: { x: 0.1, y: 0.6, width: 0.4, height: 0.1 },
        box: { x: 0.57, y: 0.1, width: 0.4, height: 0.1 },
        shadow: 0.25,
      },
    },
  ],
};
it('keeps layout preview, lock checks, the final failure and undo on one Gallery session', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const call = async (type: string, fields: object = {}) =>
    agent.execute({
      type,
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      ...fields,
    });
  try {
    const recipe = rowsRecipe;
    const before = await agent.inspect();
    const dry = await call('edit.batch', { recipe, dryRun: true, inspectAt: [1] });
    expect(dry).toMatchObject({
      applied: false,
      checks: [{ warnings: [] }],
      results: [{ ref: 'heading' }, { ref: 'line' }, { ref: 'detail' }],
    });
    const last = {
      ...recipe.groups[0],
      at: 8,
      detail: undefined,
      rows: [{ ref: 'last', text: 'Late' }],
    };
    await expect(
      call('edit.batch', { recipe: { ...recipe, groups: [...recipe.groups, last] } })
    ).rejects.toThrow('operation:3:');
    expect(await agent.inspect()).toEqual(before);
    await call('tracks.switch', { locked: { annotationEffects: true } });
    await expect(call('edit.batch', { recipe })).rejects.toThrow('track-locked');
    await call('tracks.switch', { locked: { annotationEffects: false } });
    const saved = await agent.inspect();
    const result = await call('edit.batch', { recipe });
    expect(result).toMatchObject({
      applied: true,
      results: [
        { ref: 'heading', objectId: expect.any(String) },
        { ref: 'line' },
        { ref: 'detail' },
      ],
    });
    await expect(
      agent.execute({
        type: 'edit.batch',
        version: saved.version,
        requestId: crypto.randomUUID(),
        recipe,
      })
    ).rejects.toThrow('stale');
    await call('history.undo');
    expect(await agent.inspect()).toMatchObject({ titles: [] });
    await call('history.redo');
    expect(await agent.inspect()).toMatchObject({ titles: [{ text: 'Title' }, { text: 'Line' }] });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('preserves version across unchanged save and rejects real change', async () => {
  const { parseVideoWorkspace } =
    await import('../../composition/persistence/review-workspaces/parser');
  const seed = open();
  let stored = structuredClone(seed.session.getSnapshot().snapshot);
  seed.close();
  await seed.session.dispose();

  let normalizeNextSave = false;
  const session = createVideoReviewSession(structuredClone(stored), {
    acquireSyncCheckpointEdit: async () => ({ release: async () => undefined }),
    readVideoWorkspace: async () => structuredClone(stored),
    saveVideoWorkspaceAdvanced: vi.fn(),
    saveVideoWorkspaceDraft: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    saveVideoWorkspaceSnapshot: async (args) => {
      const workspace = parseVideoWorkspace(args.workspace)!;
      const history = normalizeNextSave
        ? workspace.history.map((entry, index) => {
            if (index !== workspace.history.length - 1 || entry.target !== 'advancedContent') {
              return entry;
            }
            const effects = entry.after.annotationEffects;
            if (!effects || !effects.textClips) return entry;
            return {
              ...entry,
              after: {
                ...entry.after,
                annotationEffects: {
                  ...effects,
                  textClips: effects.textClips.map((clip) => ({
                    ...clip,
                    text: `${clip.text} (canonical)`,
                  })),
                },
              },
            };
          })
        : workspace.history;
      normalizeNextSave = false;
      stored = {
        workspace: { ...workspace, revision: args.expectedRevision + 1, history },
        draft: null,
      };
      return structuredClone(stored);
    },
  });
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const initial = await agent.execute({ type: 'project.inspect' });
    const batch = await agent.execute({
      type: 'edit.batch',
      version: initial.version,
      requestId: crypto.randomUUID(),
      operations: [{ type: 'title.create', timeDomain: 'result', start: 1, end: 2, text: 'Hello' }],
    });
    expect(batch.version).not.toBe(initial.version);

    // Unchanged full autosave completes before explicit project.save(batch.version).
    await session.flush();
    expect(session.getSnapshot().dirty).toBe(false);
    await expect(
      agent.execute({
        type: 'project.save',
        requestId: crypto.randomUUID(),
        version: batch.version,
      })
    ).resolves.toMatchObject({ version: batch.version, dirty: false });

    // A real canonical content change during save must invalidate the version.
    const secondBatch = await agent.execute({
      type: 'edit.batch',
      version: batch.version,
      requestId: crypto.randomUUID(),
      operations: [{ type: 'title.create', timeDomain: 'result', start: 2, end: 3, text: 'World' }],
    });
    normalizeNextSave = true;
    await session.flush();
    await expect(
      agent.execute({
        type: 'project.save',
        requestId: crypto.randomUUID(),
        version: secondBatch.version,
      })
    ).rejects.toThrow('stale');

    const refreshed = await agent.execute({ type: 'project.inspect' });
    expect(refreshed.version).not.toBe(secondBatch.version);
    await expect(
      agent.execute({
        type: 'project.save',
        requestId: crypto.randomUUID(),
        version: refreshed.version,
      })
    ).resolves.toMatchObject({ version: refreshed.version, dirty: false });
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('reports exact fractional stretch speed 12/7 in project.inspect and tracks.read', async () => {
  const { createSequence } = await import('../../features/video/review/montage/clips');
  const { planSequenceEdit } = await import('../../features/video/review/montage/history');
  const { reviewAdvancedContentBaseline } = await import('../../features/video/review/document');
  const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
  const { isReviewSpeedRate } = await import('../../features/video/review/speed');

  const rate = 12 / 7;
  expect(isReviewSpeedRate(rate)).toBe(false);

  const source = {
    duration: 12,
    width: 640,
    height: 360,
    size: 12,
    mimeType: 'video/webm',
    mediaId: 'recording:stretch',
    assetId: 'original-local',
    id: 'A',
    hasAudio: true,
  };
  const sequence = createSequence(source, {
    trackId: 'screen',
    clipId: 'clip-1',
    occurrenceId: 'occ-1',
  });
  const stretch = planSequenceEdit(
    sequence,
    {
      kind: 'speed',
      trackIds: ['screen'],
      range: { start: 0, end: 12 },
      rate,
    },
    () => 'stretch-id'
  )!;
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:stretch',
      sourceAssetId: source.assetId,
      sourceMediaId: source.mediaId,
      formatVersion: 5,
      source: {
        duration: source.duration,
        width: source.width,
        height: source.height,
        size: source.size,
        mimeType: source.mimeType,
      },
      revision: 1,
      cursor: 1,
      baseline: {
        sequence,
        edits: [],
        annotations: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [{ target: 'sequence', action: 'speed', change: stretch.change, id: 'op-1', at: 2 }],
      advanced,
      createdAt: 1,
      updatedAt: 2,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const inspectTool = editingTools.find((tool) => tool.name === 'project.inspect')!;
    const inspected = inspectTool.output.parse(await agent.execute({ type: 'project.inspect' }));
    if (!('edits' in inspected)) throw new Error('missing-project');
    expect(inspected.edits).toEqual([
      expect.objectContaining({
        id: 'clip-1',
        kind: 'speed',
        start: 0,
        end: 12,
        rate,
        audio: 'speed',
      }),
    ]);

    const editsTrack = await agent.execute({ type: 'tracks.read', path: ['edits'] });
    expect(editsTrack).toMatchObject({
      value: [
        expect.objectContaining({
          id: 'clip-1',
          kind: 'speed',
          rate,
        }),
      ],
    });
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('requires a saved Advanced session for render intent and preserves the original version', async () => {
  const agent = open(() => {
    throw Error('unavailable');
  });
  try {
    const ui = agent.session.getSnapshot().snapshot.workspace.advanced.ui;
    ui.mode = 'basic';
    ui.modeSelectionPending = false;
    const { version } = await agent.inspect();
    const request = {
      type: 'export.start',
      requestId: crypto.randomUUID(),
      version,
      format: 'video',
      render: { preset: 'fast' },
    };
    await expect(agent.execute({ ...request, version: crypto.randomUUID() })).rejects.toThrow(
      'stale'
    );
    await expect(agent.execute(request)).rejects.toThrow('advanced-required');
    const remote = { ...request, render: { provider: 'server' } };
    await expect(agent.execute(remote, undefined, crypto.randomUUID())).rejects.toThrow(
      'advanced-required'
    );
    await expect(agent.execute({ ...remote, renderTicket: crypto.randomUUID() })).rejects.toThrow(
      'invalid-request'
    );
    expect(await agent.inspect()).toMatchObject({ version, dirty: false });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('rechecks the saved version after a capability probe and allows a fresh read without a job', async () => {
  const agent = open(
    () =>
      ({
        resource: { session: agent.session },
        exporter: {},
      }) as unknown as import('./agent-output').OutputContext
  );
  const query = vi.spyOn(agentExport, 'agentExportCapabilities');
  const gate = Promise.withResolvers<void>();
  query.mockImplementation(async (_context, version) => {
    await gate.promise;
    return {
      version,
      providers: [{ provider: 'browser', status: 'unavailable', reason: 'unsupported' }],
    };
  });
  const type = 'export.capabilities';
  try {
    const { version } = await agent.inspect();
    const ticket = crypto.randomUUID();
    const reading = agent.execute({ type, version }, undefined, ticket);
    await expect(agent.execute({ type, version })).rejects.toThrow('busy');
    expect(query.mock.calls[0]?.[3]).toBe(ticket);
    agent.session.setAutosaveEnabled(!agent.session.getSnapshot().autosaveEnabled);
    gate.resolve();
    await expect(reading).rejects.toThrow('stale');
    await expect(agent.execute({ type, version })).rejects.toThrow('stale');
    const next = await agent.inspect();
    expect(next.version).not.toBe(version);
    expect(await agent.execute({ type, version: next.version })).toMatchObject({
      version: next.version,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[4]).toBeUndefined();
    await agent.execute(
      {
        type,
        version: next.version,
        container: 'mp4',
        render: { provider: 'server', codec: 'avc', preset: 'size', targetBytes: 8874171 },
      },
      undefined,
      ticket
    );
    expect(query.mock.calls[2]?.slice(3)).toEqual([ticket, 8874171]);
    agent.depart(next.version);
    expect(await agent.inspect()).toEqual(next);
  } finally {
    query.mockRestore();
    agent.close();
    await agent.session.dispose();
  }
});

it('refuses basic, foreign and unsaved capability reads before consulting codecs', async () => {
  const basic = open(
    () => {
      throw Error('unexpected access');
    },
    4,
    undefined,
    'basic'
  );
  let foreign = true;
  const agent = open(
    () =>
      ({
        resource: { session: foreign ? basic.session : agent.session },
        exporter: {},
      }) as unknown as import('./agent-output').OutputContext
  );
  const query = vi.spyOn(agentExport, 'agentExportCapabilities');
  const type = 'export.capabilities';
  try {
    await expect(basic.execute({ type, version: (await basic.inspect()).version })).rejects.toThrow(
      'advanced-required'
    );
    agent.session.setAutosaveEnabled(false);
    const { version } = await agent.inspect();
    await expect(agent.execute({ type, version })).rejects.toThrow('stale');
    foreign = false;
    await agent.execute({
      type: 'text.create',
      requestId: crypto.randomUUID(),
      version,
      start: 1,
      end: 2,
      timeDomain: 'source',
      text: 'Hi',
    });
    const next = await agent.inspect();
    await expect(agent.execute({ type, version: next.version })).rejects.toThrow('save-required');
    expect(await agent.inspect()).toEqual(next);
    expect(query).not.toHaveBeenCalled();
  } finally {
    query.mockRestore();
    basic.close();
    agent.close();
    await basic.session.dispose();
    await agent.session.dispose();
  }
});

it('discards a capability reply after loss of access or session close', async () => {
  const agent = open(
    () =>
      ({
        resource: { session: agent.session },
        exporter: {},
      }) as unknown as import('./agent-output').OutputContext
  );
  const gate = Promise.withResolvers<void>();
  const query = vi
    .spyOn(agentExport, 'agentExportCapabilities')
    .mockImplementation(async (_context, version) => {
      await gate.promise;
      return {
        version,
        providers: [{ provider: 'browser', status: 'unavailable', reason: 'unsupported' }],
      };
    });
  try {
    const { version } = await agent.inspect();
    const connected = await agent.execute({
      type: 'review.attach',
      client: 'codex',
      version,
      requestId: crypto.randomUUID(),
    });
    if (!('connectionId' in connected)) throw Error('attach');
    const { connectionId } = connected;
    const request = { type: 'export.capabilities', version };
    const pending = agent.execute(request, connectionId);
    await agent.execute({ type: 'review.detach', connectionId });
    gate.resolve();
    await expect(pending).rejects.toThrow('review-closed');
    const last = agent.execute(request);
    agent.close();
    expect(query.mock.calls[1]?.[2].aborted).toBe(true);
    await expect(last).rejects.toThrow('closed');
  } finally {
    query.mockRestore();
    await agent.session.dispose();
  }
});

it('previews both speed goals on one source clock and rejects the last invalid batch item', async () => {
  const agent = open(
    () =>
      ({
        resource: { session: agent.session, source: { mimeType: 'video/webm' } },
        exporter: { index: { boundaries: [0, 2, 10, 12], audioCodec: 'opus' } },
      }) as unknown as import('./agent-output').OutputContext,
    12
  );
  agent.session.setAutosaveEnabled(false);
  const batch = async (timeline: object[], dryRun: boolean) =>
    agent.execute({
      type: 'edit.batch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      timeline,
      operations: [],
      dryRun,
      ...(dryRun && { inspectAt: [2.2, 3] }),
    });
  const edges = { curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 };
  const interval = { kind: 'speed', start: 2, end: 10, audio: 'speed' };
  const byRate = { ...interval, rate: 4, ramp: { ...edges, mode: 'speed' } };
  const byTime = { ...interval, ramp: { ...edges, mode: 'duration', duration: 2 } };
  try {
    const before = await agent.inspect();
    const planned = await batch([byRate], true);
    expect(planned).toMatchObject({
      version: before.version,
      applied: false,
      speed: {
        resultDuration: expect.closeTo(6.45, 10),
        profiles: [
          {
            source: { start: 2, end: 10 },
            result: { start: 2, end: expect.closeTo(4.45, 10) },
            rate: 4,
            ramp: byRate.ramp,
          },
        ],
      },
    });
    const invalid = { ...byTime, start: 10, end: 12, ramp: { ...byTime.ramp, duration: 0.1 } };
    await expect(batch([byTime, invalid], true)).resolves.toMatchObject({
      applied: false,
      issues: [{ section: 'timeline', index: 1, path: ['ramp'] }],
    });
    await expect(batch([byTime, invalid], false)).rejects.toThrow('timeline:1:invalid-speed-ramp');
    expect(await agent.inspect()).toEqual(before);
    const accepted = await batch([byTime], false);
    expect(accepted).toMatchObject({
      applied: true,
      speed: {
        resultDuration: 6,
        profiles: [
          {
            result: { start: 2, end: 4 },
            rate: expect.closeTo(37 / 7, 10),
            ramp: byTime.ramp,
          },
        ],
      },
    });
    const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
    const tool = editingTools.find((t) => t.name === 'edit.batch')!;
    expect(tool.output.parse(planned)).toEqual(planned);
    expect(tool.output.parse(accepted)).toEqual(accepted);
    expect(await agent.inspect()).toMatchObject({ edits: [{ ...interval, ramp: byTime.ramp }] });
    expect(agent.session.getSnapshot().snapshot.workspace.cursor).toBe(1);
    await agent.execute({
      type: 'history.undo',
      version: accepted.version,
      requestId: crypto.randomUUID(),
    });
    expect(await agent.inspect()).toMatchObject({ edits: [], resultDuration: 12 });
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});
