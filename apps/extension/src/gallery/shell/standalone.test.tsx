// @vitest-environment jsdom
import { editingTools } from '@sniptale/runtime-contracts/video/editing';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { StandaloneReview } from './standalone';

const io = vi.hoisted(() => ({
  inspect: vi.fn(),
  restore: vi.fn(),
  media: vi.fn(),
  inventory: vi.fn(),
}));
vi.mock('../../workflows/media-hub-backup', () => ({
  inspectMediaHubBackup: io.inspect,
  importMediaHubBackup: io.restore,
}));
vi.mock('../../workflows/media-hub-backup/v6/inspect', () => ({
  inspectMediaHubBackupV6: io.inventory,
}));
vi.mock('../library/actions/media-file-import', () => ({ importMediaFile: io.media }));
vi.mock('./app-shell', () => ({ GalleryApp: () => 'Library' }));
vi.mock('../video-review', () => ({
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
