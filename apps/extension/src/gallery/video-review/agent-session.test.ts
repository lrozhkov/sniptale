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
