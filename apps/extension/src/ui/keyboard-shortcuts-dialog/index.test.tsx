// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatKeyboardCommandLines,
  KeyboardCommandNote,
  KeyboardCommandSection,
  KeyboardShortcutKeys,
  KeyboardShortcutsDialog,
} from './index';

const mocks = vi.hoisted(() => ({
  writeClipboard: vi.fn(),
}));

vi.mock('@sniptale/platform/browser/clipboard', () => ({
  writeBrowserClipboardText: mocks.writeClipboard,
}));

describe('KeyboardShortcutsDialog', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.writeClipboard.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('separates modifier symbols, alternatives and directional keys in the command column', () => {
    const keys = '⌘⇧Z / Ctrl+Shift+Z / Shift + ← ↑ ↓ →';
    act(() => root.render(<KeyboardShortcutKeys keys={keys} />));
    expect(host.textContent).toBe(keys);
    expect([...host.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual([
      '⌘',
      '⇧',
      'Z',
      'Ctrl',
      'Shift',
      'Z',
      'Shift',
      '←',
      '↑',
      '↓',
      '→',
    ]);
  });

  it('formats commands, renders sections/notes, copies text, and closes on Escape', async () => {
    mocks.writeClipboard.mockResolvedValue(undefined);
    const onClose = vi.fn();
    const commands = [
      ['Save', 'Ctrl+S / Cmd+S'],
      ['Undo', 'Ctrl+Z'],
    ] as const;
    expect(formatKeyboardCommandLines(commands)).toBe('Save — Ctrl+S / Cmd+S\nUndo — Ctrl+Z');

    await act(async () => {
      root.render(
        <KeyboardShortcutsDialog
          title="Shortcuts"
          width="600px"
          gridClassName="grid gap-4"
          copyText={formatKeyboardCommandLines(commands)}
          preferences={<button>Preferences</button>}
          closeLabel="Close"
          copyLabel="Copy"
          copiedLabel="Copied"
          copyFailedLabel="Copy failed"
          onClose={onClose}
        >
          <KeyboardCommandSection title="General" commands={commands} />
          <KeyboardCommandNote title="Tip" body="Use arrows" />
        </KeyboardShortcutsDialog>
      );
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.textContent).toContain('Shortcuts');
    expect(dialog?.textContent).toContain('General');
    expect(dialog?.textContent).toContain('Use arrows');
    expect(dialog?.querySelector('.sniptale-modal-scroll')?.textContent).toContain('Preferences');
    expect(dialog?.querySelector('footer')?.textContent).not.toContain('Preferences');
    expect(dialog?.querySelectorAll('kbd')).toHaveLength(6);

    const copyButton = Array.from(dialog?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Copy')
    );
    await act(async () => {
      copyButton?.click();
    });
    expect(mocks.writeClipboard).toHaveBeenCalledWith('Save — Ctrl+S / Cmd+S\nUndo — Ctrl+Z');
    expect(dialog?.textContent).toContain('Copied');

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows selectable fallback textarea when copy fails and showCopyFallback is enabled', async () => {
    mocks.writeClipboard.mockRejectedValue(new Error('denied'));

    await act(async () => {
      root.render(
        <KeyboardShortcutsDialog
          title="Shortcuts"
          width="600px"
          gridClassName="grid gap-4"
          copyText="Save — Ctrl+S"
          closeLabel="Close"
          copyLabel="Copy"
          copiedLabel="Copied"
          copyFailedLabel="Copy failed"
          showCopyFallback
          onClose={vi.fn()}
        >
          <KeyboardCommandSection title="General" commands={[['Save', 'Ctrl+S']]} />
        </KeyboardShortcutsDialog>
      );
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const copyButton = Array.from(dialog?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Copy')
    );
    await act(async () => {
      copyButton?.click();
    });

    const fallback = dialog?.querySelector<HTMLTextAreaElement>('textarea');
    expect(fallback?.value).toBe('Save — Ctrl+S');
    expect(dialog?.textContent).toContain('Copy failed');
  });
});
