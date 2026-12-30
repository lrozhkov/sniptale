// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { TextDocument } from '../../ui/text-document';
import { useReviewEditorShortcuts } from './use-review-shortcuts';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import {
  focusReviewRegion,
  isReviewDeleteShortcut,
  reviewKeyboardTarget,
  reviewOwnsKeys,
  reviewOwnsPlaybackKeys,
  reviewTrackToolDigit,
} from './keyboard-context';

it('keeps editor shortcuts inactive while the initial mode choice owns the dialog', () => {
  const editor = document.createElement('div');
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  const chooser = document.createElement('section');
  chooser.dataset['ui'] = 'gallery.videoReview.modeChoice';
  const button = document.createElement('button');
  chooser.append(button);
  editor.append(chooser);
  expect(reviewKeyboardTarget({ target: button })).toBeNull();
  expect(reviewKeyboardTarget({ target: editor })).toBeNull();
  chooser.remove();
  editor.append(button);
  expect(reviewKeyboardTarget({ target: button })).toBe(button);
});

it('limits editor keys to its surface and yields to open layers including native dialogs', () => {
  const editor = document.createElement('div');
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  const control = document.createElement('button');
  editor.append(control);
  document.body.append(editor);
  try {
    expect(reviewKeyboardTarget({ target: document.body })).toBeNull();
    expect(reviewKeyboardTarget({ target: control })).toBe(control);
    for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
      const layer = document.createElement('div');
      layer.setAttribute('role', role);
      editor.append(layer);
      expect(reviewKeyboardTarget({ target: control })).toBeNull();
      layer.hidden = true;
      expect(reviewKeyboardTarget({ target: control })).toBe(control);
      layer.remove();
    }
    const dialog = document.createElement('dialog');
    editor.append(dialog);
    expect(reviewKeyboardTarget({ target: control })).toBe(control);
    dialog.open = true;
    expect(reviewKeyboardTarget({ target: control })).toBeNull();
  } finally {
    editor.remove();
  }
});

it('recovers document shortcuts after the focused control is removed from the open editor', () => {
  const editor = document.createElement('dialog');
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  editor.open = true;
  const control = document.createElement('button');
  editor.append(control);
  document.body.append(editor);
  try {
    control.focus();
    control.remove();
    expect(document.activeElement).toBe(document.body);
    const event = { target: document.body };
    expect(reviewKeyboardTarget(event)).toBeNull();
    expect(reviewKeyboardTarget(event, true)).toBe(editor);
    const other = document.createElement('dialog');
    other.open = true;
    document.body.append(other);
    try {
      expect(reviewKeyboardTarget(event, true)).toBeNull();
    } finally {
      other.remove();
    }
    editor.open = false;
    expect(reviewKeyboardTarget(event, true)).toBeNull();
  } finally {
    editor.remove();
  }
});

it('cycles regions in both directions while preserving each region’s local controls', () => {
  const editor = document.createElement('div');
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  const regions = ['previewFrame', 'timeline', 'inspector'].map((name) => {
    const region = document.createElement('div');
    region.dataset['ui'] = `gallery.videoReview.${name}`;
    const button = document.createElement('button');
    if (name === 'timeline') button.dataset['ui'] = 'gallery.videoReview.timePlane';
    const hiddenButton = document.createElement('button');
    hiddenButton.style.display = 'none';
    hiddenButton.checkVisibility = () => false;
    region.append(hiddenButton, button);
    editor.append(region);
    return button;
  });
  document.body.append(editor);
  try {
    for (const index of [0, 1, 2]) {
      expect(focusReviewRegion(regions[index]!, false)).toBe(true);
      expect(document.activeElement).toBe(regions[(index + 1) % 3]);
      expect(focusReviewRegion(regions[index]!, true)).toBe(true);
      expect(document.activeElement).toBe(regions[(index + 2) % 3]);
    }
    expect(focusReviewRegion(editor, true)).toBe(true);
    expect(document.activeElement).toBe(regions[2]);
  } finally {
    editor.remove();
  }
});

it('preserves input, composite and resize control ownership', () => {
  for (const role of [
    'textbox',
    'combobox',
    'spinbutton',
    'separator',
    'slider',
    'tablist',
    'radiogroup',
    'tree',
  ]) {
    const control = document.createElement('div');
    control.setAttribute('role', role);
    expect(reviewOwnsKeys(control)).toBe(true);
  }
  const field = document.createElement('div');
  field.setAttribute('contenteditable', 'true');
  const child = document.createElement('span');
  field.append(child);
  expect(reviewOwnsKeys(child)).toBe(true);
});

it('reserves playback Space for command surfaces while preserving editing and open widgets', () => {
  for (const type of ['text', 'number', 'checkbox', 'radio']) {
    const input = document.createElement('input');
    input.type = type;
    expect(reviewOwnsPlaybackKeys(input)).toBe(true);
  }
  const toggle = document.createElement('button');
  toggle.setAttribute('role', 'switch');
  expect(reviewOwnsPlaybackKeys(toggle)).toBe(true);
  const lane = document.createElement('button');
  lane.dataset['reviewTrackSelect'] = '';
  const label = document.createElement('span');
  lane.append(label);
  expect(reviewOwnsPlaybackKeys(label)).toBe(true);
  expect(reviewOwnsKeys(label)).toBe(false);
  const slider = document.createElement('input');
  slider.type = 'range';
  expect(reviewOwnsPlaybackKeys(slider)).toBe(false);
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  expect(reviewOwnsPlaybackKeys(trigger)).toBe(false);
  trigger.setAttribute('aria-expanded', 'true');
  expect(reviewOwnsPlaybackKeys(trigger)).toBe(true);
});

it('leaves phrase Space with its local receiver while retaining Gallery transport on other commands', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(host);
  const root = createRoot(host),
    play = vi.fn(),
    activate = vi.fn();
  function Harness() {
    useReviewEditorShortcuts({
      commands: createReviewCommandFixture(() => ({ duration: 4, time: 0 })),
      time: 0,
      navigation: { start: 0, end: 4 },
      seek: vi.fn(),
      play,
      composerAnnotation: null,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo: async () => {},
      redo: async () => {},
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove: vi.fn(),
      addComment: vi.fn(),
      toggleCut: vi.fn(),
    });
    return createElement(TextDocument, {
      label: 'Document',
      phrases: [{ id: 'a', text: 'Phrase' }],
      selectedIds: [],
      onSelection: vi.fn(),
      onActivate: activate,
    });
  }
  try {
    act(() => root.render(createElement(Harness)));
    const phrase = host.querySelector<HTMLElement>('[data-text-phrase-id]')!;
    act(() => {
      phrase.focus();
      phrase.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
      );
    });
    expect(activate).toHaveBeenCalledExactlyOnceWith('a');
    expect(play).not.toHaveBeenCalled();
    const command = document.createElement('button');
    host.append(command);
    act(() =>
      command.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
      )
    );
    expect(play).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['presetDrawer', 'pointDrawer'])(
  'keeps %s button shortcuts local without changing the timeline shortcut scope',
  (drawerType) => {
    const inspector = document.createElement('section');
    const drawer = document.createElement('section');
    drawer.dataset['ui'] = `gallery.videoReview.${drawerType}`;
    const card = document.createElement('button');
    const outside = document.createElement('button');
    inspector.append(drawer, outside);
    drawer.append(card);
    expect(reviewOwnsKeys(card)).toBe(true);
    expect(reviewOwnsKeys(card, true)).toBe(drawerType === 'presetDrawer');
    const field = document.createElement('input');
    drawer.append(field);
    expect(reviewOwnsKeys(field, true)).toBe(true);
    expect(reviewOwnsPlaybackKeys(card)).toBe(true);
    expect(reviewOwnsKeys(outside)).toBe(false);
    expect(reviewOwnsPlaybackKeys(outside)).toBe(false);
  }
);

it('keeps keyboard chord input and buttons local to avoid playback and editor shortcuts', () => {
  const inspector = document.createElement('section');
  const chord = document.createElement('div');
  chord.dataset['ui'] = 'gallery.videoReview.keyboardChord';
  const combobox = document.createElement('input');
  combobox.setAttribute('role', 'combobox');
  const remove = document.createElement('button');
  const outside = document.createElement('button');
  chord.append(combobox, remove);
  inspector.append(chord, outside);
  expect(reviewOwnsKeys(combobox)).toBe(true);
  expect(reviewOwnsPlaybackKeys(combobox)).toBe(true);
  expect(reviewOwnsKeys(remove)).toBe(true);
  expect(reviewOwnsPlaybackKeys(remove)).toBe(true);
  expect(reviewOwnsKeys(outside)).toBe(false);
  expect(reviewOwnsPlaybackKeys(outside)).toBe(false);
});

it.each(['presetDrawer', 'pointDrawer'])(
  'returns to %s rather than an inert inspector field when cycling regions',
  (drawerType) => {
    const editor = document.createElement('div');
    editor.dataset['ui'] = 'gallery.videoReview.dialog';
    const timeline = document.createElement('div');
    timeline.dataset['ui'] = 'gallery.videoReview.timeline';
    const inspector = document.createElement('aside');
    inspector.dataset['ui'] = 'gallery.videoReview.inspector';
    const inactive = document.createElement('div');
    inactive.setAttribute('inert', '');
    inactive.append(document.createElement('button'));
    const drawer = document.createElement('section');
    drawer.dataset['ui'] = `gallery.videoReview.${drawerType}`;
    const entry =
      drawerType === 'presetDrawer'
        ? document.createElement('input')
        : document.createElement('button');
    if (entry instanceof HTMLInputElement) entry.type = 'search';
    drawer.append(entry);
    inspector.append(inactive, drawer);
    editor.append(timeline, inspector);
    document.body.append(editor);
    try {
      expect(focusReviewRegion(timeline, false)).toBe(true);
      expect(document.activeElement).toBe(entry);
    } finally {
      editor.remove();
    }
  }
);

it('yields to portaled overlays inside the modal scope without reacting to background layers', () => {
  const outer = document.createElement('dialog');
  outer.open = true;
  const editor = document.createElement('div');
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  editor.append(trigger);
  outer.append(editor);
  document.body.append(outer);
  const modalPortal = document.createElement('div');
  modalPortal.setAttribute('role', 'menu');
  const backgroundLayer = document.createElement('div');
  backgroundLayer.setAttribute('role', 'menu');
  try {
    expect(reviewKeyboardTarget({ target: trigger })).toBe(trigger);
    expect(reviewOwnsKeys(trigger)).toBe(false);
    document.body.append(backgroundLayer);
    expect(reviewKeyboardTarget({ target: trigger })).toBe(trigger);
    outer.append(modalPortal);
    expect(reviewKeyboardTarget({ target: trigger })).toBeNull();
    modalPortal.remove();
    expect(reviewKeyboardTarget({ target: trigger })).toBe(trigger);
    trigger.setAttribute('aria-expanded', 'true');
    expect(reviewOwnsKeys(trigger)).toBe(true);
  } finally {
    backgroundLayer.remove();
    modalPortal.remove();
    outer.remove();
  }
});

it('matches layout digits and guarded delete chords without capturing punctuation or browser chords', () => {
  expect(reviewTrackToolDigit({ key: '1', altKey: false, ctrlKey: false, metaKey: false })).toBe(1);
  expect(reviewTrackToolDigit({ key: '6', altKey: false, ctrlKey: false, metaKey: false })).toBe(6);
  expect(
    reviewTrackToolDigit({ key: '0', altKey: false, ctrlKey: false, metaKey: false })
  ).toBeNull();
  expect(
    reviewTrackToolDigit({ key: '!', altKey: false, ctrlKey: false, metaKey: false })
  ).toBeNull();
  expect(
    reviewTrackToolDigit({ key: '1', altKey: false, ctrlKey: true, metaKey: false })
  ).toBeNull();
  expect(
    reviewTrackToolDigit({ key: '1', altKey: true, ctrlKey: false, metaKey: false })
  ).toBeNull();
  expect(
    reviewTrackToolDigit({ key: '1', altKey: false, ctrlKey: false, metaKey: true })
  ).toBeNull();

  const key = (init: Partial<KeyboardEvent>) => ({
    defaultPrevented: false,
    isComposing: false,
    key: 'Delete',
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    ...init,
  });
  expect(isReviewDeleteShortcut(key({ key: 'Delete' }))).toBe(true);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace' }))).toBe(true);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', ctrlKey: true }))).toBe(true);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', metaKey: true }))).toBe(true);
  expect(isReviewDeleteShortcut(key({ key: 'Delete', ctrlKey: true, shiftKey: true }))).toBe(false);
  expect(isReviewDeleteShortcut(key({ key: 'Delete', ctrlKey: true }))).toBe(false);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', altKey: true }))).toBe(false);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', shiftKey: true }))).toBe(false);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', ctrlKey: true, metaKey: true }))).toBe(
    false
  );
  expect(isReviewDeleteShortcut(key({ key: 'Process' }))).toBe(false);
  expect(isReviewDeleteShortcut(key({ key: 'Backspace', isComposing: true }))).toBe(false);
});
