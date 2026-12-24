// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { createScenarioItem } from '../actions/test-support';
import { ProjectMaterials } from './project-materials';
import { translate } from '../../../platform/i18n';
const mocks = vi.hoisted(() => ({ load: vi.fn(), open: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('../../../composition/persistence/media-library/project-materials', () => ({
  listProjectMaterials: mocks.load,
}));
vi.mock('../../../composition/persistence/media-library/usage', () => ({
  subscribeToPreviewProjectUsageInvalidation: () => mocks.unsubscribe,
}));
vi.mock('../../../platform/navigation/extension-pages', () => ({ openGalleryPage: mocks.open }));
it('reads on disclosure, recovers from failure, links only available originals and cleans up on close', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  mocks.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([
    { state: 'available', filename: 'a.wav', mediaId: 'file', key: 'a', mimeType: 'audio/wav' },
    { state: 'embedded', key: 'b', role: 'background' },
  ]);
  try {
    await act(async () =>
      root.render(<ProjectMaterials item={createScenarioItem()} trashMode={false} />)
    );
    expect(mocks.load).not.toHaveBeenCalled();
    const details = node.querySelector('details')!;
    async function toggle(open: boolean) {
      await act(async () => {
        details.open = open;
        details.dispatchEvent(new Event('toggle'));
      });
    }
    await toggle(true);
    await vi.waitFor(() => expect(node.querySelector('[role=alert]')).not.toBeNull());
    await act(async () => node.querySelector('button')!.click());
    await vi.waitFor(() => expect(node.textContent).toContain('a.wav'));
    expect(node.textContent).toContain(translate('gallery.preview.materialBackground'));
    expect(node.querySelectorAll('button')).toHaveLength(1);
    await act(async () => node.querySelector('button')!.click());
    expect(mocks.open).toHaveBeenCalledWith({ mediaId: 'file' });
    await toggle(false);
    expect(mocks.load.mock.calls.at(-1)?.[1].aborted).toBe(true);
    expect(mocks.unsubscribe).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
