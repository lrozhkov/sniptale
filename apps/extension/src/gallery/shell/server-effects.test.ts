import { expect, vi, it } from 'vitest';
import { serverEffect } from './server-effects';

const storage = vi.hoisted(() => ({
  get: vi.fn(),
  remove: vi.fn(),
  toggle: vi.fn(),
  import: vi.fn(),
}));
vi.mock('../../composition/persistence/effect-bundles', () => ({
  getEffectBundle: storage.get,
  deleteEffectBundle: storage.remove,
  setEffectDocumentEnabled: storage.toggle,
}));
vi.mock('../../composition/persistence/effect-bundles/import-files', () => ({
  importEffectFiles: storage.import,
}));

it('rejects a stale change after removal or replacement and accepts a fresh toggle', async () => {
  const revision = { id: 'entry', sourceSha256: 'digest', createdAt: 1 };
  const remove = { action: 'delete-animation', ...revision };
  storage.get
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...revision, createdAt: 2 })
    .mockResolvedValueOnce({ ...revision, sourceSha256: 'other' });
  for (let i = 0; i < 3; i++) await expect(serverEffect(remove)).rejects.toThrow('stale');
  expect(storage.remove).not.toHaveBeenCalled();
  storage.get.mockResolvedValue({ ...revision, source: 'builtin' });
  await expect(serverEffect(remove)).rejects.toThrow('invalid');
  await serverEffect({ ...revision, action: 'animation', documentId: 'arrow', enabled: false });
  expect(storage.toggle).toHaveBeenCalledWith('entry', 'arrow', false);
  await expect(serverEffect({ action: 'import', upload: crypto.randomUUID() })).rejects.toThrow(
    'invalid'
  );
  expect(storage.import).not.toHaveBeenCalled();
});
vi.mock('../../composition/persistence/effect-bundles/gl-presets', () => ({
  getGlPresetCatalogEntry: storage.get,
  deleteGlPresetCatalogEntry: storage.remove,
  setBuiltinGlTransitionEnabled: storage.toggle,
  setGlPresetCatalogEnabled: storage.toggle,
}));
it('checks transition identity before deletion and imports the provided file', async () => {
  const entry = { id: 'gl', sourceSha256: 'digest', createdAt: 1 };
  storage.get.mockResolvedValueOnce(null).mockResolvedValue(entry);
  const remove = { ...entry, action: 'delete-transition' };
  await expect(serverEffect(remove)).rejects.toThrow('stale');
  await serverEffect({ ...entry, action: 'transition', enabled: true });
  expect(storage.toggle).toHaveBeenCalledWith('gl', true);
  await serverEffect(remove);
  expect(storage.remove).toHaveBeenCalledWith('gl');
  storage.import.mockResolvedValue(['loaded']);
  expect(
    await serverEffect(
      { action: 'import', upload: crypto.randomUUID() },
      new File(['{}'], 'effect.json')
    )
  ).toBe('loaded');
});
