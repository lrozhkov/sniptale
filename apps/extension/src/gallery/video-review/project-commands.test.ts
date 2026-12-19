import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { editingLease, projectCommands } from './project-commands';
import { projectEvents } from './project-events';

function open(allow?: (owner?: string) => boolean) {
  const session = createVideoReviewSession({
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
  });
  session.setAutosaveEnabled(false);
  const events = projectEvents(session, vi.fn());
  let active = true;
  const apply = projectCommands(
    session,
    events,
    (owner) => active && (allow ? allow(owner) : true)
  );
  const close = async () => {
    active = false;
    events.unsubscribe();
    await session.dispose();
  };
  return {
    session,
    apply,
    events,
    close,
    detach: () => {
      active = false;
    },
  };
}
function comment(text: string) {
  return {
    kind: 'commit',
    consumeDraft: false,
    operation: {
      id: crypto.randomUUID(),
      at: 1,
      target: 'annotation',
      before: null,
      after: { id: crypto.randomUUID(), text, anchor: { kind: 'point', time: 1 } },
    },
  };
}

it('accepts only one writer on a shared base', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    const first = apply(version, comment('one'));
    await expect(apply(version, comment('two'))).rejects.toThrow('busy');
    const receipt = await first;
    expect(receipt.checkpoint).toBe(session.getSnapshot().snapshot.workspace.history[0]?.id);
    await expect(apply(version, comment('two'))).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await apply(receipt.version, { kind: 'history', direction: 'undo' });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    await apply(events.version(), { kind: 'history', direction: 'redo' });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  } finally {
    await close();
  }
});

it('refuses delayed edits after the same ID reopens', async () => {
  const old = open();
  const next = open();
  try {
    const version = old.events.version();
    const queued = old.apply(version, comment('late'));
    old.detach();
    await expect(queued).rejects.toThrow('stale');
    await expect(next.apply(version, comment('late'))).rejects.toThrow('stale');
    expect(old.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(next.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await old.close();
    await next.close();
  }
});

it('refuses an invalid operation without suspending the owner', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    await expect(
      apply(version, { kind: 'tracks', changes: [['__proto__', true]] })
    ).rejects.toThrow();
    await expect(
      apply(version, { kind: 'commit', operation: null, consumeDraft: false })
    ).rejects.toThrow();
    await expect(apply(version, { kind: 'draft', annotation: {}, before: null })).rejects.toThrow();
    await expect(apply(version, { kind: 'content', content: {} })).rejects.toThrow();
    await expect(apply(version, { kind: 'advanced', advanced: {} })).rejects.toThrow();
    await apply(version, comment('valid'));
    expect(session.getSnapshot().error).toBeNull();
  } finally {
    await close();
  }
});

it('releases the editing lease on disconnect or expiry without blocking the next owner', () => {
  let time = 0;
  const lease = editingLease(() => time);
  expect(lease.mark('a', true)).toBe(true);
  expect(lease.blocked('a')).toBe(false);
  expect(lease.blocked()).toBe(true);
  expect(lease.mark('b', false)).toBe(false);
  expect(lease.mark('a', false)).toBe(true);
  expect(lease.blocked()).toBe(false);
  lease.mark('b', true);
  time = 4001;
  expect(lease.blocked('a')).toBe(false);
  expect(lease.mark('a', true)).toBe(true);
  expect(lease.mark('b', false)).toBe(false);
});

it('preserves concurrent content and refuses conflicting updates without discarding history', async () => {
  const { session, events, apply, close } = open();
  try {
    const base = events.capture().version;
    const value = session.getSnapshot().document.advancedContent;
    const volume = (n: number) => ({
      kind: 'content',
      content: {
        ...value,
        audio: { ...value.audio, original: { ...value.audio.original, volume: n } },
      },
    });
    const zoom = { kind: 'content', content: { ...value, zoom: { ...value.zoom, enabled: true } } };
    await Promise.all([apply(base, volume(0.7), 'first'), apply(base, zoom, 'second')]);
    expect(session.getSnapshot().document.advancedContent).toMatchObject({
      audio: { original: { volume: 0.7 } },
      zoom: { enabled: true },
    });
    await expect(apply(base, volume(0.3), 'late')).rejects.toThrow('conflict');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
    const latest = events.capture().version;
    await apply(latest, { kind: 'history', direction: 'undo' });
    expect(session.getSnapshot().document.advancedContent).toMatchObject({
      audio: { original: { volume: 0.7 } },
      zoom: { enabled: false },
    });
    await expect(apply(latest, volume(0.5), 'late')).rejects.toThrow('conflict');
  } finally {
    await close();
  }
});

it('refuses stale reset and invalid project names', async () => {
  const { session, apply, events, close } = open();
  try {
    const version = events.version();
    await expect(apply(version, { kind: 'rename', name: '   ' })).rejects.toThrow();
    await expect(apply(version, { kind: 'rename', name: 'a'.repeat(257) })).rejects.toThrow();
    await apply(version, comment('keep'));
    await expect(apply(version, { kind: 'reset' })).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await apply(events.version(), { kind: 'reset' });
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await close();
  }
});
const assets = vi.hoisted(() => ({ get: vi.fn(), apply: vi.fn() }));
vi.mock('../../composition/persistence/effect-bundles', () => ({ getEffectBundle: assets.get }));
vi.mock('../../workflows/video-review/annotation-acquisition', () => ({
  applyReviewAnnotationCatalogDocument: assets.apply,
}));
it('validates resources and uses the selected annotation revision', async () => {
  const { apply, events, close } = open();
  const run = (change: unknown) => apply(events.version(), change);
  try {
    await expect(
      run({ kind: 'image', target: 'background', upload: crypto.randomUUID() })
    ).rejects.toThrow('invalid');
    const annotation = {
      kind: 'annotation',
      packId: 'pack',
      sourceSha256: 'digest',
      instanceId: crypto.randomUUID(),
      documentId: 'arrow',
      start: 0,
      end: 1,
      endMax: 2,
      timeDomain: 'result',
      locale: 'en',
      attachment: 'content',
      presetId: 'left',
      plane: { width: 640, height: 360 },
    };
    await expect(run(annotation)).rejects.toThrow('stale');
    assets.get.mockResolvedValue({ sourceSha256: 'digest' });
    await run(annotation);
    expect(assets.apply).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'arrow', start: 0, end: 1, presetId: 'left' })
    );
    await expect(
      run({ kind: 'review', presence: crypto.randomUUID(), input: { type: 'detach' } })
    ).rejects.toThrow('review-closed');
    await run({ kind: 'autosave', enabled: false });
    await run({ kind: 'flush' });
    await run({ kind: 'draft', annotation: null, before: null });
    await run({ kind: 'advanced', advanced: createQuickEditAdvancedState() });
    await run({ kind: 'tracks', changes: [['zoom', false]] });
  } finally {
    await close();
  }
});

it('rejects mixed, missing and stale presentation inputs before admission', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    const change = { kind: 'presentation', slot: 'intro', muted: false };
    const upload = crypto.randomUUID();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    for (const input of [{}, { upload }, { libraryId: 'v', upload }]) {
      await expect(apply(version, { ...change, ...input }, undefined, file)).rejects.toThrow(
        'invalid'
      );
    }
    await expect(apply(version, { ...change, upload })).rejects.toThrow('invalid');
    await expect(apply(crypto.randomUUID(), { ...change, libraryId: 'v' })).rejects.toThrow(
      'stale'
    );
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await close();
  }
});

it('admits track outputVisible, inclusion, and lock with validation and ownership', async () => {
  const { session, events, apply, close, detach } = open((owner) => owner === 'editor');
  try {
    const base = events.version();
    await expect(
      apply(base, { kind: 'tracks', changes: [['zoom', { outputVisible: 'no' }]] }, 'editor')
    ).rejects.toThrow();
    await expect(
      apply(
        base,
        { kind: 'tracks', changes: [['zoom', { outputVisible: false, locked: true }]] },
        'editor'
      )
    ).rejects.toThrow();
    await expect(
      apply(
        base,
        { kind: 'tracks', changes: [['zoom', { outputVisible: false, extra: true }]] },
        'editor'
      )
    ).rejects.toThrow();
    await expect(
      apply(base, { kind: 'tracks', changes: [['zoom', { outputVisible: true }]] }, 'other')
    ).rejects.toThrow('stale');
    await expect(
      apply(base, { kind: 'tracks', changes: [['audio', { outputVisible: false }]] }, 'editor')
    ).rejects.toThrow('invalid-track');
    expect(session.getSnapshot().error).toBeNull();
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(false);

    const first = await apply(
      events.version(),
      {
        kind: 'tracks',
        changes: [
          ['zoom', true],
          ['zoom', { locked: true }],
          ['zoom', { outputVisible: true }],
          ['mouse', { outputVisible: false }],
        ],
      },
      'editor'
    );
    expect(first.checkpoint).toBe(session.getSnapshot().snapshot.workspace.history[0]?.id);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toEqual({
      mouse: false,
    });

    await expect(
      apply(base, { kind: 'tracks', changes: [['mouse', { outputVisible: true }]] }, 'editor')
    ).rejects.toThrow('stale');

    await apply(
      first.version,
      {
        kind: 'tracks',
        changes: [
          ['zoom', { outputVisible: false }],
          ['mouse', { outputVisible: true }],
        ],
      },
      'editor'
    );
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toBeUndefined();
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });

    const latest = events.version();
    detach();
    await expect(
      apply(latest, { kind: 'tracks', changes: [['mouse', { outputVisible: false }]] }, 'editor')
    ).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toBeUndefined();
  } finally {
    await close();
  }
});
