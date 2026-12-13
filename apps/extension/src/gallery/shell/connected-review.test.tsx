// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ConnectedReview } from './connected-review';
vi.mock('./app-shell', () => ({ GalleryApp: () => 'library' }));
vi.mock('../video-review/standalone-settings', () => ({ StandaloneSettings: () => null }));
vi.mock('../../platform/i18n', () => ({ translate: (s: string) => s }));
vi.mock('../video-review/feedback', () => ({
  ReviewFeedback: ({ message }: { message: string }) => message,
}));
vi.mock('../video-review', () => ({
  VideoReview: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>back</button>,
}));
it('recovers the archive, reports blocked navigation and releases a captured pointer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const node = document.createElement('div');
  const root = createRoot(node);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const connection = {
    current: vi.fn().mockReturnValue(null),
    subscribe: vi.fn(() => () => {}),
    install: vi.fn(),
    settingsMessage: vi.fn(),
    read: vi
      .fn()
      .mockResolvedValueOnce({ ticket: 'saved', name: 'file.zip' })
      .mockResolvedValueOnce({ id: 'grant' })
      .mockResolvedValue(null),
    newProject: vi.fn(),
    create: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn().mockRejectedValueOnce(Error('save-required')).mockResolvedValue(undefined),
  };
  const render = () => act(async () => root.render(<ConnectedReview connection={connection} />));
  try {
    await render();
    expect(node.textContent).toContain('file.zip');
    await act(async () => node.querySelector('button')!.click());
    expect(click).toHaveBeenCalledOnce();
    for (const kind of ['create', 'open'])
      await act(async () => {
        window.dispatchEvent(new CustomEvent('sniptale-' + kind + '-project', { detail: 'p' }));
      });
    expect(connection.create).toHaveBeenCalledWith('p');
    expect(node.textContent).toContain('gallery.videoReview.saveFailed');
    const pointer = vi.fn();
    connection.current.mockReturnValue({ pointer, generation: 'g', projectId: 'p' });
    await render();
    for (const kind of ['pointerdown', 'pointerup'])
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event(kind), { isPrimary: true }));
      });
    expect(pointer.mock.calls).toEqual([[true], [false]]);
    node.querySelector('button')!.click();
    expect(connection.navigate).toHaveBeenLastCalledWith(null);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    click.mockRestore();
  }
});
