// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GalleryDeletionActions } from './actions';
import { GalleryDeletionMenu } from './menu';
import type { GalleryDeletionRequest } from './types';

const confirm = vi.fn(async () => true);
function Test({ blocked = false }) {
  const [request, setRequest] = useState<GalleryDeletionRequest | null>(null);
  return (
    <>
      <GalleryDeletionActions
        onDelete={(opening) =>
          setRequest({
            ...opening,
            contextKey: 'test',
            targets: [],
            moveToTrash: null,
            preparePermanent: async () => ({
              warning: 'warning',
              confirm: blocked ? null : confirm,
            }),
          })
        }
      />
      {request && (
        <GalleryDeletionMenu request={request} contextKey="test" onClose={() => setRequest(null)} />
      )}
    </>
  );
}
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  confirm.mockClear();
});

it.each([false, true])(
  'keeps permanent confirmation on the same button and guards rapid activation, blocked=%s',
  async (blocked) => {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Test blocked={blocked} />));
    const button = host.querySelectorAll('button')[1]!;
    const click = (detail: number) =>
      act(async () => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      });
    vi.useFakeTimers();
    await click(1);
    expect(document.querySelector('[role=alertdialog]')).toBeNull();
    expect(document.querySelector('[role=status]')?.textContent).toBe('warning');
    await click(1);
    act(() => vi.advanceTimersByTime(600));
    await click(2);
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role=status]')).toBeNull();
    await click(1);
    act(() => vi.advanceTimersByTime(600));
    await click(1);
    expect(confirm).toHaveBeenCalledTimes(blocked ? 0 : 1);
  }
);
