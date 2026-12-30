// @vitest-environment jsdom
import { act } from 'react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ list: vi.fn(), open: vi.fn(), subscribe: vi.fn(() => vi.fn()) }));
vi.mock('../../workflows/recent-images', () => ({
  listRecentEditorImages: mocks.list,
  readRecentEditorThumbnail: vi.fn(),
}));
vi.mock('../../workflows/switch-image', () => ({ openRecentEditorImage: mocks.open }));
vi.mock('../../../features/media-hub/events', () => ({
  subscribeToMediaHubEvents: mocks.subscribe,
}));
vi.mock('../../application/controller-context', () => ({ useEditorController: () => ({}) }));
vi.mock('../../state/useEditorStore', () => ({
  useEditorStore: (select: (state: { sessionId: string }) => unknown) =>
    select({ sessionId: 'image-0' }),
}));
import { EditorRecentImagesButton } from './recent-images';
import { translate } from '../../../platform/i18n';
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const query = (ui: string) => host.querySelector<HTMLButtonElement>(`[data-ui="${ui}"]`)!;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.list.mockReset().mockResolvedValue(
    Array.from({ length: 15 }, (_, i) => ({
      id: `image-${i}`,
      title: `Image ${i}`,
      detail: 'example.org\n11/8/26, 10:00 AM',
      updatedAt: 100 - i,
    }))
  );
  mocks.open.mockReset().mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function open() {
  await act(async () =>
    root.render(
      <CommandPressScope value={true}>
        <EditorRecentImagesButton />
      </CommandPressScope>
    )
  );
  expect(query('editor.recent-images.panel')).toBeNull();
  await act(async () => query('editor.floating.document-bar.menu-button').click());
}
it('opens a transient bounded list, marks current, and closes with Escape restoring focus', async () => {
  await open();
  const button = query('editor.floating.document-bar.menu-button');
  expect(button.dataset['commandChrome']).toBe('true');
  expect(button.hasAttribute('data-menu-indicator')).toBe(false);
  expect(button.hasAttribute('data-primary-menu')).toBe(true);
  expect(button.querySelector('.lucide-menu')).not.toBeNull();
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(button.classList.contains('sniptale-glass-toolbar-button--active')).toBe(false);
  expect(host.querySelectorAll('[data-ui="editor.recent-images.item"]')).toHaveLength(12);
  expect(host.querySelector('[data-recent-close]')).toBeNull();
  expect(query('editor.recent-images.panel').textContent).not.toContain('Image 0');
  expect(query('editor.recent-images.panel').querySelector('[title="Image 0"]')).toBeNull();
  expect(host.querySelector('[aria-current="true"]')?.getAttribute('aria-label')).toContain(
    'example.org'
  );
  expect(query('editor.recent-images.panel').textContent).not.toContain('Recent images');
  expect(document.activeElement).toBe(host.querySelector('[aria-current="true"]'));
  expect(host.querySelector('[aria-current="true"]')?.getAttribute('data-asset-id')).toBe(
    'image-0'
  );
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-current="true"]')?.click());
  expect(mocks.open).not.toHaveBeenCalled();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(query('editor.recent-images.panel')).toBeNull();
  expect(document.activeElement).toBe(query('editor.floating.document-bar.menu-button'));
});
it('admits one switch at a time and retains the popup and selection after failure for retry', async () => {
  await open();
  let reject!: (error: Error) => void;
  mocks.open.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      })
  );
  const buttons = host.querySelectorAll<HTMLButtonElement>('[data-ui="editor.recent-images.item"]');
  await act(async () => {
    buttons[1]!.click();
    buttons[2]!.click();
  });
  expect(mocks.open).toHaveBeenCalledOnce();
  await act(async () => reject(new Error('save refused')));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelector('[aria-current="true"]')).not.toBeNull();
  await act(async () => buttons[1]!.click());
  expect(mocks.open).toHaveBeenCalledTimes(2);
  expect(query('editor.recent-images.panel')).toBeNull();
});
it('outside dismissal keeps the destination focus', async () => {
  await open();
  const other = document.createElement('button');
  document.body.append(other);
  other.focus();
  act(() => {
    other.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(query('editor.recent-images.panel')).toBeNull();
  expect(document.activeElement).toBe(other);
  other.remove();
});
it('does not switch the document after dismissing a pending remote selection', async () => {
  const gate = Promise.withResolvers<string>();
  const prepare = vi.fn(() => gate.promise);
  mocks.list.mockResolvedValue([
    { id: 'remote', title: 'Image', detail: 'Details', updatedAt: 2, prepare },
  ]);
  await open();
  await act(async () => query('editor.recent-images.item').click());
  expect(prepare).toHaveBeenCalledTimes(1);
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await act(async () => gate.resolve('target'));
  expect(mocks.open).not.toHaveBeenCalled();
});
it('shows empty and retryable loading error states', async () => {
  mocks.list.mockRejectedValueOnce(new Error('read refused'));
  await open();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  mocks.list.mockResolvedValue([]);
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button');
  expect(retry?.textContent).toBe(translate('shared.editorStart.retry'));
  expect(retry?.getAttribute('role')).toBe('menuitem');
  await act(async () => retry?.click());
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    translate('editor.recentImages.empty')
  );
  expect(host.querySelectorAll('[data-ui="editor.recent-images.item"]')).toHaveLength(0);
});

it('navigates the menu by keyboard, returns focus on Tab, and respects dialog ownership', async () => {
  const onOrdinary = vi.fn();
  const onDialog = vi.fn();
  await act(async () =>
    root.render(
      <EditorRecentImagesButton
        menuActions={[
          {
            id: 'save',
            dataUi: 'editor.menu.save',
            label: 'Save',
            icon: <span />,
            onSelect: onOrdinary,
            after: (
              <button type="button" role="menuitemcheckbox" aria-checked="false">
                Hints
              </button>
            ),
          },
          {
            id: 'close',
            dataUi: 'editor.menu.close',
            label: 'Close',
            icon: <span />,
            opensDialog: true,
            onSelect: onDialog,
          },
        ]}
      />
    )
  );
  const trigger = query('editor.floating.document-bar.menu-button');
  await act(async () => trigger.click());

  const menu = host.querySelector<HTMLElement>('[role="menu"]')!;
  expect(menu).not.toBeNull();
  const items = Array.from(
    menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemcheckbox"]')
  );
  expect(items.length).toBe(15); // 2 actions, 1 setting and 12 recent rows
  expect(items[1]?.getAttribute('role')).toBe('menuitemcheckbox');
  expect(document.activeElement).toBe(items[0]);

  act(() => {
    items[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(document.activeElement).toBe(items[1]);
  act(() => items[1]!.click());
  expect(query('editor.recent-images.panel')).not.toBeNull();

  act(() => {
    items[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(document.activeElement).toBe(items[2]);

  act(() => {
    items[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  expect(document.activeElement).toBe(items[items.length - 1]);

  act(() => {
    items[items.length - 1]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
    );
  });
  expect(document.activeElement).toBe(items[0]);

  // Tab closes menu and restores focus to trigger
  act(() => {
    items[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
  });
  expect(query('editor.recent-images.panel')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  // Ordinary action closes menu and restores focus to trigger
  await act(async () => trigger.click());
  act(() => query('editor.menu.save').click());
  expect(onOrdinary).toHaveBeenCalledOnce();
  expect(query('editor.recent-images.panel')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  // Dialog-opening action closes menu without stealing focus back to trigger
  await act(async () => trigger.click());
  const externalDialogFocus = document.createElement('button');
  document.body.append(externalDialogFocus);
  onDialog.mockImplementationOnce(() => externalDialogFocus.focus());
  act(() => query('editor.menu.close').click());
  expect(onDialog).toHaveBeenCalledOnce();
  expect(query('editor.recent-images.panel')).toBeNull();
  expect(document.activeElement).toBe(externalDialogFocus);
  externalDialogFocus.remove();
});
