// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { EditorSettingsButton, StandaloneSettings } from './standalone-settings';

vi.mock('../../platform/i18n', () => ({
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

it('opens one settings frame and protects nested form navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <>
          <EditorSettingsButton />
          <StandaloneSettings />
        </>
      )
    );
    const dialog = host.querySelector('dialog')!;
    dialog.showModal = () => {
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.open = false;
      dialog.dispatchEvent(new Event('close'));
    };
    await act(async () => host.querySelector('button')!.click());
    const frame = dialog.querySelector('iframe')!;
    expect(frame.src).toContain('/apps/extension/src/settings/index.html');
    frame.contentWindow!.addEventListener('sniptale-settings-close', (e) => e.preventDefault(), {
      once: true,
    });
    await act(async () => dialog.querySelector('button')!.click());
    expect(dialog.open).toBe(true);
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel'));
    });
    expect(dialog.querySelector('iframe')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
