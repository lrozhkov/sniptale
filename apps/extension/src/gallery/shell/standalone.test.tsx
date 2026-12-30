// @vitest-environment jsdom
import { editingTools } from '@sniptale/runtime-contracts/video/editing';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { StandaloneReview } from './standalone';

const io = vi.hoisted(() => ({
  inspect: vi.fn(),
  restore: vi.fn(),
  media: vi.fn(),
  inventory: vi.fn(),
  candidate: vi.fn(),
  extraItems: vi.fn(),
  local: vi.fn(),
  duplicate: vi.fn(),
}));
vi.mock('../../workflows/sync-transfer/native-residency', async (original) => ({
  ...(await original<typeof import('../../workflows/sync-transfer/native-residency')>()),
  isNativeEditingRootReady: io.local,
}));
vi.mock('../../workflows/video-review/duplicate-project', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/duplicate-project')>()),
  duplicateReviewProject: io.duplicate,
}));
vi.mock('../../workflows/media-hub-backup', () => ({
  inspectMediaHubBackup: io.inspect,
  listResumableMediaHubRestores: async () => [],
  importMediaHubBackup: io.restore,
}));
vi.mock('../../workflows/media-hub-backup/v6/inspect', () => ({
  inspectMediaHubBackupV6: io.inventory,
}));
vi.mock('../library/actions/media-file-import', () => ({ importMediaFile: io.media }));
vi.mock('./app-shell', () => ({ GalleryApp: () => 'Library' }));
vi.mock('../../composition/video-review', () => ({
  VideoReview: ({ aggregateId, onBack }: { aggregateId: string; onBack: () => void }) => (
    <button onClick={onBack}>{aggregateId}</button>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<StandaloneReview />));
  const open = Reflect.get(window, 'sniptaleOpenReview') as (
    arg: { projectId: string } | { file: File } | { archives: File[]; projectId?: string } | null
  ) => Promise<string>;
  return { open, host, close: () => act(() => root.unmount()) };
}

it('opens one video per grant and drops the host entry on unmount', async () => {
  const { open, host, close } = await mount();
  io.media.mockResolvedValue('source');
  const file = new File(['video'], 'take.webm');
  await act(async () => {
    await open({ file });
  });
  expect(io.media.mock.calls[0]?.[0]).toBe(file);
  expect(host.textContent).toMatch(/^recording:quick-project:/);
  await expect(open({ projectId: 'other' })).rejects.toThrow('already-open');
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toBe('Library');
  await close();
  expect(Reflect.has(window, 'sniptaleOpenReview')).toBe(false);
});

it('opens an existing workspace without reimporting its media', async () => {
  const { open, host, close } = await mount();
  await act(async () => {
    await open({ projectId: 'recording:one' });
  });
  expect(host.textContent).toBe('recording:one');
  expect(io.media).not.toHaveBeenCalled();
  await close();
});

it('refuses an older editor archive before restoring its standalone project or sources', async () => {
  const editor = await mount();
  io.inspect.mockResolvedValue({ conflicts: [] });
  io.inventory.mockResolvedValue({
    linkedProjectKinds: new Map([['old', 'video-review']]),
    unsupportedReviews: new Set(['old']),
  });
  try {
    await expect(editor.open({ file: new File(['zip'], 'old.zip') })).rejects.toThrow(
      'unsupported-version'
    );
    expect(io.restore).not.toHaveBeenCalled();
  } finally {
    await editor.close();
  }
});

it('refuses conflicts before restore and opens only a single restored review', async () => {
  const file = new File(['zip'], 'project.zip');
  const first = await mount();
  io.inspect
    .mockResolvedValueOnce({ conflicts: ['existing'] })
    .mockResolvedValue({ conflicts: [] });
  await expect(first.open({ file })).rejects.toThrow('archive-conflict');
  await first.close();
  const second = await mount();
  io.inventory
    .mockResolvedValueOnce({})
    .mockResolvedValue({ linkedProjectKinds: new Map([['one', 'video-review']]) });
  await expect(second.open({ file })).rejects.toThrow('single-project-required');
  expect(io.restore).not.toHaveBeenCalled();
  await second.close();
  const third = await mount();
  io.restore.mockResolvedValue({ imported: 1, skipped: 0 });
  await act(async () => {
    await third.open({ file });
  });
  expect(third.host.textContent).toBe('one');
  await third.close();
});

vi.mock('../video-review/standalone-settings', async () => {
  const { useEffect, useState } = await import('react');
  return {
    StandaloneSettings() {
      const [visible, show] = useState(false);
      useEffect(() => {
        const open = () => show(true);
        window.addEventListener('sniptale-open-settings', open);
        return () => window.removeEventListener('sniptale-open-settings', open);
      }, []);
      return visible ? <dialog open /> : null;
    },
  };
});

it('admits an immediate settings request at empty Gallery startup', async () => {
  const { open, host, close } = await mount();
  await act(async () => {
    await open(null);
    window.dispatchEvent(new Event('sniptale-open-settings'));
  });
  expect(host.querySelector('dialog[open]')).not.toBeNull();
  await close();
});
vi.mock('../library/snapshot', () => ({
  loadGalleryLibrarySnapshot: async () => ({
    nextItems: [
      {
        type: 'media',
        id: 'raw',
        entityId: 'recording:x',
        source: { kind: 'recording' },
        mimeType: 'video/webm',
        filename: 'clip.webm',
        sourceUrl: 'https://private.invalid',
        tags: ['private'],
      },
      ...(io.extraItems() ?? []),
      { type: 'quick-edit-project', entityId: 'one', filename: 'Video', unavailableReason: null },
      {
        type: 'quick-edit-project',
        entityId: 'gone',
        unavailableReason: null,
        lifecycle: { trashedAt: 5 },
      },
      { type: 'quick-edit-project', entityId: 'broken', unavailableReason: 'missing' },
    ],
  }),
}));

it('rejects stale navigation after close and reopening', async () => {
  const { host, close, open } = await mount();
  await act(async () => {
    await open(null);
  });
  expect(host.textContent).toBe('Library');
  const library = Reflect.get(window, 'sniptaleLibraryCommand') as (
    arg: unknown
  ) => Promise<{ version: string }>;
  const initial = await library({ type: 'project.list' });
  expect(initial).toMatchObject({ active: null, projects: [{ id: 'one', name: 'Video' }] });
  const request = { type: 'project.open', version: initial.version, projectId: 'one' };
  await expect(library({ ...request, projectId: 'gone' })).rejects.toThrow('project-unavailable');
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  await expect(library(request)).rejects.toThrow('save-required');
  field.remove();
  window.addEventListener('sniptale-before-navigation', (event) => event.preventDefault(), {
    once: true,
  });
  await expect(library(request)).rejects.toThrow('save-required');
  expect(host.textContent).toBe('Library');
  await act(async () => {
    await library(request);
  });
  expect(host.textContent).toBe('one');
  await act(async () => host.querySelector('button')!.click());
  await expect(library(request)).rejects.toThrow('stale');
  const { version } = await library({ type: 'project.list' });
  await act(async () => {
    await library({ ...request, version });
  });
  expect(host.textContent).toBe('one');
  await expect(library({ type: 'project.close', version })).rejects.toThrow('stale');
  await close();
});

it('keeps the library unavailable while a direct launch is importing', async () => {
  const { host, open, close } = await mount();
  const pending = Promise.withResolvers<string>();
  io.media.mockReturnValue(pending.promise);
  const work = open({ file: new File(['video'], 'slow.webm') });
  expect(host.textContent).toBe('');
  await act(async () => {
    pending.resolve('source');
    await work;
  });
  expect(host.textContent).toMatch(/^recording:quick-project:/);
  await close();
});

it('restores selected archives in order and refuses a conflicting retry before writing', async () => {
  const files = ['a.zip', 'b.zip'].map((name) => new File(['zip'], name));
  const first = await mount();
  io.inspect.mockResolvedValue({ conflicts: [] });
  io.inventory.mockResolvedValue({ linkedProjectKinds: new Map([['one', 'video-review']]) });
  io.restore.mockResolvedValue({ imported: 1, skipped: 0 });
  await act(async () => {
    await first.open({ archives: files, projectId: 'one' });
  });
  expect(io.restore.mock.calls.map(([file]) => file)).toEqual(files);
  expect(first.host.textContent).toBe('one');
  await first.close();
  const next = await mount();
  io.inspect.mockResolvedValue({ conflicts: ['one'] });
  await expect(next.open({ archives: files })).rejects.toThrow('archive-conflict');
  expect(io.restore).toHaveBeenCalledTimes(2);
  await next.close();
});

it('checks all three navigation responses against their published schemas', async () => {
  const { open, close } = await mount();
  const version = crypto.randomUUID();
  const depart = vi.fn();
  try {
    await act(async () => {
      await open(null);
    });
    const library = Reflect.get(window, 'sniptaleLibraryCommand') as (
      arg: unknown
    ) => Promise<unknown>;
    const call = async (type: 'project.list' | 'project.open' | 'project.close', args = {}) => {
      const result = await library({ type, ...args });
      return editingTools.find((tool) => tool.name === type)!.output.parse(result);
    };
    const list = await call('project.list');
    if (!('projects' in list) || !('version' in list)) throw new Error('missing-projects');
    await act(async () => {
      expect(
        await call('project.open', {
          version: list.version,
          projectId: 'one',
          requestId: crypto.randomUUID(),
        })
      ).toEqual({ active: 'one' });
    });
    vi.stubGlobal(
      'sniptaleGalleryCommand',
      Object.assign(async () => ({ version, projectId: 'one' }), { depart })
    );
    await act(async () => {
      expect(await call('project.close', { version, requestId: crypto.randomUUID() })).toEqual({
        active: null,
      });
    });
    expect(depart).toHaveBeenCalledWith(version);
  } finally {
    await close();
  }
});

it('hands off only a saved, current editor and preserves manual drafts', async () => {
  const { open, host, close } = await mount();
  try {
    await act(async () => {
      await open({ projectId: 'one' });
    });
    const library = Reflect.get(window, 'sniptaleLibraryCommand') as {
      handoff(): Promise<string | null>;
    };
    const state = { projectId: 'one', version: 'v1', dirty: true, autosave: false };
    const depart = vi.fn();
    const execute = vi.fn(async (request: { type: string }) => {
      if (request.type === 'project.save') {
        state.dirty = false;
        state.version = 'v2';
      }
      return { ...state };
    });
    vi.stubGlobal('sniptaleGalleryCommand', Object.assign(execute, { depart }));
    await expect(library.handoff()).rejects.toThrow('save-required');
    expect(depart).not.toHaveBeenCalled();
    expect(host.textContent).toBe('one');
    state.autosave = true;
    await act(async () => {
      expect(await library.handoff()).toBe('one');
    });
    expect(depart).toHaveBeenCalledWith('v2');
    expect(host.textContent).toBe('');
  } finally {
    await close();
  }
});

it('opens the project icon inside the mounted library without a second navigation', async () => {
  const { host, open, close } = await mount();
  try {
    await act(async () => {
      await open(null);
    });
    await act(async () => {
      const event = new CustomEvent('sniptale-open-project', { detail: 'one', cancelable: true });
      expect(window.dispatchEvent(event)).toBe(false);
    });
    expect(host.textContent).toBe('one');
  } finally {
    await close();
  }
});

vi.mock('./server-review', async () => {
  const { useLayoutEffect } = await import('react');
  return {
    ServerReview: ({
      aggregateId,
      sourceMediaId,
      admission,
    }: {
      aggregateId: string;
      sourceMediaId?: string;
      admission?: { resolve(): void; reject(reason: unknown): void };
    }) => {
      useLayoutEffect(() => {
        if (admission)
          void Promise.resolve(io.candidate(aggregateId, sourceMediaId)).then(
            () => admission.resolve(),
            admission.reject
          );
      }, [admission, aggregateId, sourceMediaId]);
      return admission ? null : 'session ' + aggregateId;
    },
  };
});

function libraryCommand() {
  return Reflect.get(window, 'sniptaleLibraryCommand') as {
    (
      request: unknown,
      owner?: string
    ): Promise<{
      version: string;
      active: string | null;
      materials?: { id: string; name: string }[];
    }>;
    session(): string;
  };
}

it('lists only available local originals and creates a project from a current material ID', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  const library = libraryCommand();
  const video = { type: 'media', source: { kind: 'recording' }, mimeType: 'video/webm' };
  io.extraItems.mockReturnValue([
    { ...video, id: 'hidden', savedIndependently: false },
    { ...video, id: 'trashed', lifecycle: { trashedAt: 4 } },
    { ...video, id: 'camera', recordingGroup: { role: 'camera' } },
    { ...video, id: 'remote', type: 'remote-root' },
    { ...video, id: 'photo', mimeType: 'image/png' },
    { ...video, id: 'offline', filename: 'offline.webm' },
  ]);
  io.local.mockImplementation(async ({ rootId }) => rootId === 'recording:x');
  try {
    await act(async () => {
      await open(null);
    });
    expect(await library({ type: 'project.list' })).not.toHaveProperty('materials');
    expect(io.local).not.toHaveBeenCalled();
    const list = await library({ type: 'project.list', materials: true });
    expect(list.materials).toEqual([{ id: expect.any(String), name: 'clip.webm' }]);
    const schema = editingTools.find((tool) => tool.name === 'project.list')!.output;
    expect(schema.parse(list)).toEqual(list);
    const mediaId = list.materials![0]!.id;
    expect(mediaId).not.toBe('recording:x');
    const request = (id = mediaId, version = list.version) =>
      library({
        type: 'project.fromLibrary',
        mediaId: id,
        version,
        requestId: crypto.randomUUID(),
      });
    await expect(request('recording:x')).rejects.toThrow('project-unavailable');
    await expect(request('hidden')).rejects.toThrow('project-unavailable');
    await expect(request(mediaId, crypto.randomUUID())).rejects.toThrow('stale');
    io.local.mockResolvedValueOnce(false);
    await expect(request()).rejects.toThrow('project-unavailable');
    expect(io.candidate).not.toHaveBeenCalled();
    await act(async () => {
      const result = await request();
      const create = editingTools.find((tool) => tool.name === 'project.fromLibrary')!.output;
      expect(create.parse(result)).toEqual(result);
      expect(result.active).toMatch(/^recording:quick-project:/);
      expect(io.candidate).toHaveBeenCalledWith(result.active, 'recording:x');
      expect(host.textContent).toBe('session ' + result.active);
    });
    await expect(request()).rejects.toThrow();
    expect(io.candidate).toHaveBeenCalledOnce();
    expect(io.media).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it('refuses a material from a replaced catalog item or session during admission', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  const library = libraryCommand();
  io.local.mockResolvedValue(true);
  const item = {
    type: 'media',
    source: { kind: 'recording' },
    mimeType: 'video/webm',
    id: 'recording:reused',
    filename: 'second.webm',
    originalSaveId: 'original',
  };
  io.extraItems.mockReturnValue([item]);
  try {
    await act(async () => {
      await open(null);
    });
    const list = await library({ type: 'project.list', materials: true });
    const request = (mediaId: string) =>
      library({
        type: 'project.fromLibrary',
        version: list.version,
        mediaId,
        requestId: crypto.randomUUID(),
      });
    io.local.mockImplementationOnce(async () => {
      io.extraItems.mockReturnValue([{ ...item, originalSaveId: 'replaced' }]);
      return true;
    });
    const second = list.materials!.find((entry) => entry.name === 'second.webm')!;
    await expect(request(second.id)).rejects.toThrow('project-unavailable');
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<boolean>();
    io.local.mockImplementationOnce(() => {
      started.resolve();
      return gate.promise;
    });
    const first = list.materials!.find((entry) => entry.name === 'clip.webm')!;
    await act(async () => {
      const pending = request(first.id);
      await started.promise;
      await expect(request(first.id)).rejects.toThrow('busy');
      window.dispatchEvent(new Event('sniptale-session-change'));
      gate.resolve(true);
      await expect(pending).rejects.toThrow('stale');
    });
    expect(host.textContent).toBe('');
    expect(io.candidate).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

function copyEditor() {
  const version = crypto.randomUUID();
  const view = crypto.randomUUID();
  const projectId = 'recording:quick-project:original';
  const editor = Object.assign(async () => ({ version, projectId }), {
    guardCopy: vi.fn((owner?: string) => {
      if (owner !== 'owner') throw Error('review-required');
    }),
    viewVersion: () => view,
    savedSnapshot: vi.fn((_version: string) => ({
      workspace: {
        aggregateId: projectId,
        generation: 'previous',
        sourceMediaId: 'recording:x',
        sourceAssetId: 'source',
        revision: 3,
      },
    })),
    depart: vi.fn((current: string) => {
      if (current !== version) throw Error('stale');
    }),
  });
  vi.stubGlobal('sniptaleGalleryCommand', editor);
  return { editor, version, view, projectId };
}

it('copies a saved project once across a lost write receipt and a refused opening', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  const library = libraryCommand();
  const { editor, version, view, projectId } = copyEditor();
  const copy = (owner = 'owner', token = version) =>
    library({ type: 'project.copy', version: token, requestId: crypto.randomUUID() }, owner);
  try {
    await act(async () => {
      await open({ projectId });
    });
    await expect(copy('other')).rejects.toThrow('review-required');
    await expect(copy('owner', view)).rejects.toThrow('stale');
    editor.depart.mockImplementationOnce(() => {
      throw Error('save-required');
    });
    await expect(copy()).rejects.toThrow('save-required');
    expect(io.duplicate).not.toHaveBeenCalled();
    io.duplicate
      .mockRejectedValueOnce(Error('unknown-result'))
      .mockImplementation(async ({ newProjectId }) => ({ aggregateId: newProjectId }));
    await expect(copy()).rejects.toThrow('unknown-result');
    const target = io.duplicate.mock.calls[0]![0]!.newProjectId;
    expect(target).toMatch(/^recording:quick-project:/);
    io.candidate.mockRejectedValueOnce(Error('project-unavailable'));
    await act(async () => {
      await expect(copy()).rejects.toThrow('project-unavailable');
    });
    expect(host.textContent).toBe('session ' + projectId);
    await act(async () => {
      const result = await copy();
      const schema = editingTools.find((tool) => tool.name === 'project.copy')!.output;
      expect(schema.parse(result)).toEqual({ active: target });
      expect(host.textContent).toBe('session ' + target);
    });
    expect(editor.savedSnapshot).toHaveBeenCalledWith(view);
    expect(io.duplicate).toHaveBeenCalledTimes(2);
    expect(io.duplicate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        aggregateId: projectId,
        newProjectId: target,
        expectedRevision: 3,
        expectedGeneration: 'previous',
        expectedSourceAssetId: 'source',
      })
    );
  } finally {
    await close();
  }
});

it('keeps the active editor when the copy owner changes before the candidate opens', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  const library = libraryCommand();
  const { version, projectId } = copyEditor();
  try {
    await act(async () => {
      await open({ projectId });
    });
    io.duplicate.mockResolvedValue({ aggregateId: 'recording:quick-project:copy' });
    io.candidate.mockImplementationOnce(() => {
      copyEditor();
    });
    await act(async () => {
      const copy = { type: 'project.copy', version, requestId: crypto.randomUUID() };
      await expect(library(copy, 'owner')).rejects.toThrow('stale');
      await expect(library(copy, 'owner')).rejects.toThrow('stale');
    });
    expect(host.textContent).toBe('session ' + projectId);
    expect(io.duplicate).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

it('mounts only the command session in a server runtime', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  try {
    await act(async () => {
      await open({ projectId: 'recording:one' });
    });
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).toBe('session recording:one');
  } finally {
    await close();
  }
});

it('rejects concurrent selection, stale close after reopening and late library reads', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  try {
    await act(async () => {
      await open(null);
    });
    const library = Reflect.get(window, 'sniptaleLibraryCommand') as {
      session(): string;
      snapshot(generation: string): Promise<{ nextItems: unknown[] }>;
      navigate(generation: string, version: string, id: string | null): Promise<unknown>;
    };
    const initial = library.session();
    expect((await library.snapshot(initial)).nextItems.length).toBeGreaterThan(0);
    await expect(library.navigate(initial, initial, 'gone')).rejects.toThrow('project-unavailable');
    expect(library.session()).toBe(initial);
    await act(async () => {
      const calls = await Promise.allSettled([
        library.navigate(initial, initial, 'one'),
        library.navigate(initial, initial, 'one'),
      ]);
      expect(calls.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    });
    expect(host.textContent).toBe('session one');
    await expect(library.snapshot(initial)).rejects.toThrow('stale');
    const editor = Object.assign(async () => ({ version: 'v1', projectId: 'one' }), {
      depart: vi.fn(),
      viewVersion: () => 'v1',
    });
    vi.stubGlobal('sniptaleGalleryCommand', editor);
    const first = library.session();
    await expect(library.navigate(first, 'v0', null)).rejects.toThrow('stale');
    await act(async () => {
      await library.navigate(first, 'v1', null);
    });
    vi.stubGlobal('sniptaleGalleryCommand', undefined);
    const idle = library.session();
    await act(async () => {
      await library.navigate(idle, idle, 'one');
    });
    vi.stubGlobal('sniptaleGalleryCommand', editor);
    await expect(library.navigate(first, 'v1', null)).rejects.toThrow('stale');
    expect(editor.depart).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

it('opens the candidate before releasing the active session and rechecks edits after a delay', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, host, close } = await mount();
  try {
    await act(async () => {
      await open({ projectId: 'previous' });
    });
    const library = Reflect.get(window, 'sniptaleLibraryCommand') as {
      (request: unknown): Promise<unknown>;
      session(): string;
    };
    const first = library.session();
    let changed = false;
    const editor = Object.assign(async () => ({ version: 'v1', projectId: 'previous' }), {
      depart: vi.fn(() => {
        if (changed) throw Error('stale');
      }),
    });
    vi.stubGlobal('sniptaleGalleryCommand', editor);
    const select = () => library({ type: 'project.open', version: 'v1', projectId: 'one' });
    io.candidate.mockRejectedValueOnce(Error('project-unavailable'));
    await act(async () => {
      await expect(select()).rejects.toThrow('project-unavailable');
    });
    expect(host.textContent).toBe('session previous');
    expect(library.session()).toBe(first);
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    io.candidate.mockImplementationOnce(() => {
      started.resolve();
      return gate.promise;
    });
    await act(async () => {
      const work = select();
      await started.promise;
      expect(host.textContent).toBe('session previous');
      await expect(select()).rejects.toThrow('busy');
      changed = true;
      gate.resolve();
      await expect(work).rejects.toThrow('stale');
    });
    expect(library.session()).toBe(first);
    expect(host.textContent).toBe('session previous');
    changed = false;
    await act(async () => {
      await select();
    });
    expect(host.textContent).toBe('session one');
    expect(library.session()).not.toBe(first);
  } finally {
    await close();
  }
});
vi.mock('./server-settings', () => ({
  serverSettings: async (value: unknown, allowed?: () => Promise<boolean>) =>
    allowed ? allowed() : value,
}));
vi.mock('./server-effects', () => ({ serverEffect: async (value: unknown) => value }));
vi.mock('./server-views', () => ({
  serverViews: () => ({
    clear: vi.fn(),
    read: async () => [],
    write: async (value: unknown) => value,
  }),
}));
vi.mock('../video-review/project-resources', () => ({
  readCatalogResource: async (value: unknown) => ({ value }),
}));
vi.mock('../library/actions/media-file-conflicts', () => ({
  inspectMediaFileConflicts: async () => ({ conflicts: [] }),
}));
vi.mock('../library/items/thumbnails', () => ({
  ensureGalleryItemThumbnail: async () => ({ blob: new Blob(['ok'], { type: 'image/png' }) }),
}));
vi.mock('../../composition/persistence/library-lifecycle', () => ({
  getLibraryTrashStorageBytes: async () => 5,
}));
vi.mock('../state/useGalleryLibraryState', () => ({ useGalleryMaintenance: () => {} }));
it('routes scoped library operations and refuses calls from a replaced generation', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, close } = await mount();
  try {
    await act(async () => {
      await open(null);
    });
    const lib = Reflect.get(window, 'sniptaleLibraryCommand') as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    const gen = lib['session']!();
    const call = (name: string, ...args: unknown[]) => lib[name]!(gen, ...args);
    await act(async () => {
      await call('snapshot');
    });
    expect(await call('trashSize')).toBe(5);
    expect(await call('thumbnail', 'raw')).toMatchObject({
      url: expect.stringContaining('data:image/png'),
    });
    expect(await call('thumbnail', 'gone')).toBeNull();
    expect(await call('effect', 'flag')).toBe('flag');
    expect(await call('catalogResource', 'list')).toBe('list');
    expect(await call('configure', 'theme')).toBe('theme');
    expect(await call('configure', 'palette-read', async () => true)).toBe(true);
    expect(await call('configure', 'palette-prepare', async () => false)).toBe(false);
    const permission = Promise.withResolvers<boolean>();
    const pending = call('configure', 'palette-change', () => permission.promise);
    expect(await call('views')).toEqual([]);
    const zip = new File(['archive'], 'archive.zip');
    io.inspect.mockResolvedValue({ conflicts: ['same'] });
    const inspected = (await call('media', zip, 'inspect-archive')) as { ticket: string };
    expect(await call('views', 'save')).toBe('save');
    await expect(call('restore', inspected.ticket, 'replace')).rejects.toThrow('stale');
    expect(io.restore).not.toHaveBeenCalled();
    expect(await call('retention', { patch: {} })).toMatchObject({ action: 'retention' });
    expect(await call('archiveRecovery')).toBeNull();
    expect(call('restoreStatus', 'unknown', true)).toBeNull();
    await expect(call('restore', 'unknown', 'skip')).rejects.toThrow('stale');
    await expect(call('details', 'metadata', 'missing')).rejects.toThrow('unavailable');
    await expect(call('libraryChange', {})).rejects.toThrow();
    await expect(call('folderChange', {})).rejects.toThrow();
    await expect(call('readFolders', { kind: 'library-folders', surface: '/' })).rejects.toThrow();
    await expect(call('download', {})).rejects.toThrow();
    await expect(call('archive', gen, { ticket: 'invalid' })).rejects.toThrow();
    const file = new File(['video'], 'original.webm');
    expect(await call('media', file, 'inspect')).toBe(false);
    io.media.mockResolvedValue('imported');
    expect(await call('media', file, 'import')).toBe('imported');
    await act(async () => {
      expect(await call('create', 'raw')).toMatch(/^recording:quick-project:/);
    });
    permission.resolve(true);
    expect(await pending).toBe(false);
    expect(() => call('configure', 'theme')).toThrow('stale');
    for (const op of [
      'catalogResource',
      'effect',
      'views',
      'retention',
      'trashSize',
      'archive',
      'readFolders',
      'folderChange',
      'download',
    ])
      await expect(call(op)).rejects.toThrow('stale');
  } finally {
    await close();
  }
});

it('copies a format 7 project under the current carrier after the recording was replaced', async () => {
  vi.stubGlobal('sniptaleProjectHost', true);
  const { open, close } = await mount();
  const library = libraryCommand();
  const { editor, version, view, projectId } = copyEditor();
  const sequence = sequenceFixture();
  const source = { ...sequence.sources[0]!, mediaId: 'project-asset:replacement' };
  const workspace = {
    ...editor.savedSnapshot(view).workspace,
    formatVersion: 7,
    source,
    history: [],
    cursor: 0,
    baseline: {
      sequence: { ...sequence, sources: [source] },
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    },
  };
  editor.savedSnapshot.mockReturnValue({ workspace });
  io.duplicate.mockImplementationOnce(async ({ newProjectId }) => ({ aggregateId: newProjectId }));
  try {
    await act(async () => {
      await open({ projectId });
    });
    await act(async () => {
      const result = await library(
        { type: 'project.copy', version, requestId: crypto.randomUUID() },
        'owner'
      );
      expect(result).toMatchObject({
        active: expect.stringMatching(/^project-asset:quick-project:/),
      });
    });
    expect(io.duplicate).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});
