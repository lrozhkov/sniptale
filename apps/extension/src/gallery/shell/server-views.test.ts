import { expect, vi, it } from 'vitest';
import { serverViews } from './server-views';
import { GallerySavedViewError } from '../../composition/persistence/gallery-saved-views';
const mocks = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn() }));
vi.mock('../../composition/persistence/gallery-saved-views', async () => ({
  ...(await import('../../composition/persistence/gallery-saved-views/contract')),
  listGallerySavedViews: mocks.list,
  deleteGallerySavedView: mocks.remove,
}));

it('refuses stale order, edits after deletion and same-ID recreation', async () => {
  const rows = [{ id: 'a' }, { id: 'b' }];
  mocks.list.mockResolvedValue(rows);
  const host = serverViews();
  const first = await host.read();
  const change = { action: 'delete', id: 'a' };
  mocks.list.mockResolvedValue([...rows].reverse());
  await expect(host.write({ revision: first.revision, change })).rejects.toThrow('stale');
  const second = await host.read();
  mocks.list.mockResolvedValueOnce(second.views).mockResolvedValueOnce([rows[1]]);
  await host.write({ revision: second.revision, change });
  await expect(host.write({ revision: second.revision, change })).rejects.toThrow('stale');
  expect(mocks.remove).toHaveBeenCalledTimes(1);
});

it('preserves a valid retry after refusal', async () => {
  mocks.list.mockResolvedValue([{ id: 'a' }]);
  const host = serverViews();
  const { revision } = await host.read();
  const input = { revision, change: { action: 'delete', id: 'a' } };
  mocks.remove.mockRejectedValueOnce(new GallerySavedViewError('not-found', 'missing'));
  expect(await host.write(input)).toEqual({ error: 'not-found' });
  expect(await host.write(input)).toMatchObject({ revision: expect.not.stringMatching(revision) });
});
