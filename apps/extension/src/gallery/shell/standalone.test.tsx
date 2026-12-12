// @vitest-environment jsdom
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
    arg: { projectId: string } | { file: File }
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
