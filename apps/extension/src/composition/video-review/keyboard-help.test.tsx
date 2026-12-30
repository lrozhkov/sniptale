// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewKeyboardHelp } from './keyboard-help';
import { translateCatalogFixture } from '../../platform/i18n/catalog-fixture.test-support';
import { translate } from '../../platform/i18n';

let host: HTMLDivElement;
let root: Root;
const show = vi.fn(function (this: HTMLDialogElement) {
  this.open = true;
});
const close = vi.fn(function (this: HTMLDialogElement) {
  this.open = false;
});
const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  show.mockClear();
  close.mockClear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: show,
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: close });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  for (const [name, descriptor] of [
    ['showModal', originalShow],
    ['close', originalClose],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function trigger() {
  return host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.moreActions"]')!;
}
function item(key: Parameters<typeof translate>[0]) {
  const result = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.textContent === translate(key)
  );
  if (!result) throw new Error(`Missing menu item: ${key}`);
  return result;
}
function key(value: string) {
  act(() =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: value,
        bubbles: true,
        cancelable: true,
      })
    )
  );
}
function open() {
  act(() => trigger().click());
}

it('opens help through More as a native modal and restores the utility trigger after cancellation', () => {
  act(() => root.render(<ReviewKeyboardHelp />));
  open();
  expect(show).not.toHaveBeenCalled();
  expect(document.querySelectorAll('[role="menuitemcheckbox"]')).toHaveLength(2);
  expect(trigger().getAttribute('aria-expanded')).toBe('true');
  act(() => item('gallery.keyboard.title').click());
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(show).toHaveBeenCalledOnce();
  const dialog = host.querySelector('dialog')!;
  expect(dialog.querySelectorAll('[role="switch"]')).toHaveLength(2);
  expect([...dialog.querySelectorAll('kbd')].some((cap) => cap.textContent === 'D')).toBe(true);
  expect(dialog.textContent).toContain('F6');
  expect(dialog.textContent).toContain('1–9');
  expect(dialog.textContent).toContain(translate('gallery.videoReview.keyboardTrackTools'));
  expect(dialog.textContent).toContain(translate('gallery.videoReview.keyboardDuplicate'));
  expect(dialog.textContent).toContain(translate('gallery.videoReview.keyboardInterval'));
  expect(dialog.textContent).toMatch(/Ctrl\+D|⌘D/);
  expect(dialog.textContent).toMatch(/Ctrl\+I|⌘I/);
  expect(dialog.textContent).toMatch(/Delete \/ Backspace \/ (Ctrl\+Backspace|⌘Backspace)/);
  expect(dialog.textContent).not.toContain('Enter / Space');
  act(() =>
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    )
  );
  expect(dialog.contains(document.activeElement)).toBe(true);
  act(() => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(host.querySelector('dialog')).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger());
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
});

it('navigates available utility commands with arrows and returns focus on Escape or Tab', () => {
  act(() => root.render(<ReviewKeyboardHelp onNewProject={vi.fn()} onBackup={vi.fn()} />));
  act(() => trigger().focus());
  key('ArrowUp');
  expect(document.activeElement).toBe(item('gallery.keyboard.title'));
  key('Home');
  expect(document.activeElement).toBe(item('videoEditor.app.newProjectAction'));
  key('ArrowDown');
  expect(document.activeElement).toBe(item('gallery.app.selectionBackup'));
  key('End');
  expect(document.activeElement).toBe(item('gallery.keyboard.title'));
  key('ArrowDown');
  expect(document.activeElement).toBe(item('videoEditor.app.newProjectAction'));
  key('Escape');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(trigger());
  key('ArrowDown');
  key('Tab');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(trigger());
});

it('calls each project command once and leaves only help available while busy', () => {
  const onNewProject = vi.fn(),
    onSave = vi.fn(),
    onOpenEditHistory = vi.fn(),
    onBackup = vi.fn();
  const render = (busy = false) =>
    root.render(
      <ReviewKeyboardHelp {...{ busy, onNewProject, onOpenEditHistory, onBackup, onSave }} />
    );
  act(() => render());
  expect(host.querySelector('[data-ui="gallery.videoReview.newProject"]')).toBeNull();
  open();
  act(() => item('videoEditor.app.newProjectAction').click());
  expect(onNewProject).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger());
  open();
  act(() => item('gallery.videoReview.save').click());
  expect(onSave).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger());
  open();
  act(() => item('gallery.videoReview.editHistoryTitle').click());
  expect(onOpenEditHistory).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(trigger());
  open();
  act(() => item('gallery.app.selectionBackup').click());
  expect(onBackup).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  act(() => render(true));
  open();
  const create = item('videoEditor.app.newProjectAction'),
    history = item('gallery.videoReview.editHistoryTitle'),
    backup = item('gallery.app.selectionBackup');
  expect(create.disabled).toBe(true);
  expect(item('gallery.videoReview.save').disabled).toBe(true);
  expect(history.disabled).toBe(true);
  expect(backup.disabled).toBe(true);
  act(() => {
    create.click();
    history.click();
    backup.click();
  });
  expect(onNewProject).toHaveBeenCalledOnce();
  expect(onOpenEditHistory).toHaveBeenCalledOnce();
  expect(onBackup).toHaveBeenCalledOnce();
  key('Home');
  expect(document.activeElement).toBe(item('gallery.keyboard.title'));
  act(() => item('gallery.keyboard.title').click());
  expect(show).toHaveBeenCalledOnce();
});

it('closes the menu on an outside pointer action without stealing outside focus', () => {
  act(() => root.render(<ReviewKeyboardHelp />));
  open();
  act(() => document.body.focus());
  act(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).not.toBe(trigger());
});

it('offers guarded exit in the existing utility menu and disables it while busy', () => {
  const onClose = vi.fn();
  act(() => root.render(<ReviewKeyboardHelp onClose={onClose} />));
  open();
  act(() => item('common.actions.close').click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  act(() => root.render(<ReviewKeyboardHelp onClose={onClose} busy />));
  open();
  expect(item('common.actions.close').disabled).toBe(true);
  act(() => item('common.actions.close').click());
  expect(onClose).toHaveBeenCalledOnce();
});

it('copies the entire localized shortcut list as plain text and allows retry after refusal', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(Error('denied')).mockResolvedValueOnce(undefined);
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    act(() => root.render(<ReviewKeyboardHelp />));
    open();
    act(() => item('gallery.keyboard.title').click());
    const dialog = host.querySelector('dialog')!;
    const copy = dialog.querySelector('footer button') as HTMLButtonElement;
    await act(async () => copy.click());
    expect(dialog.querySelector('[role=alert]')?.textContent).toBe(
      translate('gallery.videoReview.keyboardCopyFailed')
    );
    const field = dialog.querySelector('textarea')!;
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
    await act(async () => copy.click());
    expect(dialog.querySelector('[role=status]')?.textContent).toBe(
      translate('gallery.preview.copied')
    );
    const text = writeText.mock.calls[1]![0] as string;
    expect(text.startsWith(translate('gallery.keyboard.title') + '\n\n')).toBe(true);
    for (const section of dialog.querySelectorAll('section')) {
      expect(text).toContain('\n\n' + section.querySelector('h3')!.textContent + '\n');
      for (const label of section.querySelectorAll('dt')) {
        expect(text).toContain(label.textContent + ' — ' + label.nextElementSibling!.textContent);
      }
    }
    expect(text.endsWith(translate('gallery.videoReview.keyboardContext'))).toBe(true);
    expect(text).toContain(translate('gallery.videoReview.keyboardSeek') + ' — ← / →');
    expect(text).toContain(translate('gallery.videoReview.keyboardInsertStep') + ' — ← / →');
    expect(text).toContain(translate('gallery.videoReview.keyboardInsertBounds') + ' — I / O');
    expect(text).toContain(translate('gallery.videoReview.keyboardTrim') + ' — ← / →');
    expect(text).toContain(translate('gallery.videoReview.keyboardNudge') + ' — ← ↑ ↓ →');
    expect(text).toContain(translate('gallery.videoReview.clipboardCopy'));
    expect(text).toContain(translate('gallery.videoReview.clipboardPaste'));
    expect(text).toContain(translate('gallery.videoReview.keyboardDragCopy') + ' — D');
    expect(text).toContain(translate('gallery.videoReview.keyboardDragReplace') + ' — 3');
    expect(text).not.toContain('1/30');
    expect(text).not.toContain(translate('gallery.preview.copied'));
    act(() => copy.focus());
    key('Tab');
    expect(document.activeElement).toBe(dialog.querySelector('header button'));
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('copies selected plain text inside the modal without the Clipboard API', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');
  const command = vi.fn(() => {
    const field = document.activeElement as HTMLTextAreaElement;
    return field.value
      .slice(field.selectionStart, field.selectionEnd)
      .endsWith(translate('gallery.videoReview.keyboardContext'));
  });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
  try {
    act(() => root.render(<ReviewKeyboardHelp />));
    open();
    act(() => item('gallery.keyboard.title').click());
    const dialog = host.querySelector('dialog')!;
    const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;
    copy.focus();
    await act(async () => copy.click());
    expect(command).toHaveBeenCalledWith('copy');
    expect(document.activeElement).toBe(copy);
    expect(dialog.querySelector('[role=status]')?.textContent).toBe(
      translate('gallery.preview.copied')
    );
  } finally {
    if (descriptor) Object.defineProperty(document, 'execCommand', descriptor);
    else Reflect.deleteProperty(document, 'execCommand');
  }
});

it('describes adjacent frames in both locales', () => {
  expect(translateCatalogFixture('gallery.videoReview.keyboardSeek', 'ru')).toContain('кадр');
  expect(translateCatalogFixture('gallery.videoReview.keyboardSeek', 'en').toLowerCase()).toContain(
    'frame'
  );
});
