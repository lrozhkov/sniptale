// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const patchDefaults = vi.hoisted(() => vi.fn());
vi.mock('../../persistence/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../persistence/workspace')>()),
  patchEditorWorkspaceDefaults: patchDefaults,
}));

import { useEditorStore } from '../../state/useEditorStore';
import { SelectionVisibilitySetting } from './selection-visibility';

afterEach(() => {
  useEditorStore.getState().updateWorkspace({ hideSelectionWhileDragging: true });
  patchDefaults.mockReset();
});

it('persists the visibility choice and restores it if storage rejects the change', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  useEditorStore.getState().updateWorkspace({ hideSelectionWhileDragging: true });
  await act(async () => root.render(<SelectionVisibilitySetting />));
  const group = host.querySelector(
    '[data-ui="editor.workspace.selection-visibility"] [role="radiogroup"]'
  );
  const [off, on] = Array.from(
    group?.querySelectorAll<HTMLButtonElement>('button[role="radio"]') ?? []
  );
  if (!off || !on) throw new Error('Expected both visibility choices');
  expect(off.getAttribute('aria-checked')).toBe('false');
  expect(on.getAttribute('aria-checked')).toBe('true');
  await act(async () => on.click());
  expect(patchDefaults).not.toHaveBeenCalled();

  let finish!: () => void;
  patchDefaults.mockImplementationOnce(() =>
    new Promise<void>((resolve) => {
      finish = resolve;
    }).then(() => ({ backgroundColor: '#ffffff', hideSelectionWhileDragging: false }))
  );
  await act(async () => off.click());
  expect(off.closest('[aria-busy="true"]')).not.toBeNull();
  expect(on.disabled).toBe(true);
  await act(async () => on.click());
  expect(patchDefaults).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(on.disabled).toBe(false);
  expect(off.closest('[aria-busy="true"]')).toBeNull();
  expect(patchDefaults).toHaveBeenCalledWith({ hideSelectionWhileDragging: false });
  expect(off.getAttribute('aria-checked')).toBe('true');
  expect(on.getAttribute('aria-checked')).toBe('false');

  patchDefaults.mockRejectedValueOnce(new Error('storage unavailable'));
  await act(async () => on.click());
  expect(off.getAttribute('aria-checked')).toBe('true');
  expect(on.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();

  await act(async () => root.unmount());
  host.remove();
});
