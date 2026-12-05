// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  isLoading: false,
  updateSettings: vi.fn(),
}));
vi.mock('../../../runtime/store/useSettingsStore', () => ({ useSettingsStore: () => state }));
vi.mock('../../../../platform/i18n', () => ({
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

import { FilenameRulesSettings } from './filename-rules';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  state.settings = {};
  state.isLoading = false;
  state.updateSettings.mockReset().mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<FilenameRulesSettings />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function dialog() {
  return document.body.querySelector<HTMLElement>('[role="dialog"]');
}

function editor(key: string) {
  return document.body.querySelector<HTMLDivElement>(`#filename-${key}`)!;
}

function editorValue(key: string) {
  return editor(key).getAttribute('data-value') ?? '';
}

function tokenChips(key: string) {
  return Array.from(
    editor(key).querySelectorAll<HTMLElement>('[data-ui="settings.filename-rules.token-chip"]')
  );
}

function button(key: string, scope: ParentNode = document.body) {
  return [...scope.querySelectorAll('button')].find((node) => node.textContent === key)!;
}

function ruleButton(key: string) {
  return button(`settings.filenameRules.${key}`);
}

async function openEditor() {
  await act(async () => ruleButton('edit').click());
}

function setEditorSelection(
  startNode: Node,
  startOffset: number,
  endNode = startNode,
  endOffset = startOffset
) {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  selection.removeAllRanges();
  selection.addRange(range);
}

async function change(key: string, value: string) {
  await act(async () => {
    const el = editor(key);
    el.focus();
    el.replaceChildren(document.createTextNode(value));
    setEditorSelection(el.firstChild!, value.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function createClipboardEvent(type: 'copy' | 'cut' | 'paste', initialText = '') {
  const data = new Map<string, string>();
  if (initialText) data.set('text/plain', initialText);
  const event = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (mime: string) => data.get(mime) ?? '',
      setData: (mime: string, text: string) => {
        data.set(mime, text);
      },
    },
  });
  return { event, data };
}

it('shows read-only summary with resolved extensions and inheritance before opening the editor', async () => {
  expect(container.querySelector('section')?.className).not.toMatch(/\bfunction\s|=>/u);
  expect(dialog()).toBeNull();
  expect(container.textContent).toContain('Sniptale_images_2026-09-26_12-30-45-123.png');
  expect(container.textContent).toContain('Sniptale_recordings_2026-09-26_12-30-45-123.mp4');
  expect(container.textContent).toContain('Sniptale_documents_2026-09-26_12-30-45-123.html');
  expect(container.textContent).toContain('Sniptale_archives_2026-09-26_12-30-45-123.zip');
  expect(container.textContent).toContain(
    'Sniptale_resources_2026-09-26_12-30-45-123.sniptale-settings.json'
  );
  expect(container.textContent).toContain('settings.filenameRules.standard');
  expect(container.textContent).toContain('settings.filenameRules.inherited');

  state.settings = { filenameRules: { template: 'Team_{type}', images: 'Shot' } };
  await act(async () => root.render(<FilenameRulesSettings />));
  expect(container.textContent).toContain('Team_images.png');
  expect(container.textContent).toContain('Shot.png');
  expect(container.textContent).toContain('Team_recordings.mp4');
  expect(container.textContent).toContain('settings.filenameRules.custom');
});

it('renders supported tokens as localized chips and keeps invalid tokens as plain text', async () => {
  state.settings = {
    filenameRules: {
      template: 'Lead_{type}_{date}_{time}_{title}_{index}_End',
      images: 'Bad_{unknown}_Shot',
    },
  };
  await act(async () => root.render(<FilenameRulesSettings />));
  await openEditor();

  const chips = tokenChips('template');
  expect(chips.map((chip) => chip.getAttribute('data-filename-token'))).toEqual([
    'type',
    'date',
    'time',
    'title',
    'index',
  ]);
  expect(chips.map((chip) => chip.querySelector('span')?.textContent)).toEqual([
    'settings.filenameRules.type',
    'settings.filenameRules.date',
    'settings.filenameRules.time',
    'settings.filenameRules.title',
    'settings.filenameRules.index',
  ]);
  expect(chips.every((chip) => chip.querySelector('[data-action="remove-token"]') !== null)).toBe(
    true
  );

  // Unknown token stays plain text without data loss and triggers validation error.
  expect(tokenChips('images')).toHaveLength(0);
  expect(editorValue('images')).toBe('Bad_{unknown}_Shot');
  expect(dialog()?.querySelector('#filename-images-error[role="alert"]')?.textContent).toContain(
    'settings.filenameRules.invalid'
  );
  expect(ruleButton('save').disabled).toBe(true);
});

it('removes whole tokens via close button, Backspace, and Delete while keeping focus', async () => {
  state.settings = {
    filenameRules: {
      template: 'A_{type}_{date}_{index}_Z',
    },
  };
  await act(async () => root.render(<FilenameRulesSettings />));
  await openEditor();

  // 1. Click close button on {date} chip.
  const dateChip = tokenChips('template')[1]!;
  const removeBtn = dateChip.querySelector<HTMLButtonElement>('[data-action="remove-token"]')!;
  await act(async () => removeBtn.click());
  expect(editorValue('template')).toBe('A_{type}__{index}_Z');
  expect(document.activeElement).toBe(editor('template'));
  expect(tokenChips('template').map((c) => c.getAttribute('data-filename-token'))).toEqual([
    'type',
    'index',
  ]);

  // 2. Backspace right after {type} deletes the entire {type} token in one keypress.
  await act(async () => {
    const el = editor('template');
    el.focus();
    // Child nodes: Text("A_"), Chip({type}), Text("__"), Chip({index}), Text("_Z")
    setEditorSelection(el.childNodes[2]!, 0);
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    );
  });
  expect(editorValue('template')).toBe('A___{index}_Z');
  expect(tokenChips('template').map((c) => c.getAttribute('data-filename-token'))).toEqual([
    'index',
  ]);

  // 3. Delete right before {index} deletes the entire {index} token in one keypress.
  await act(async () => {
    const el = editor('template');
    el.focus();
    // Child nodes: Text("A___"), Chip({index}), Text("_Z")
    const prefixText = el.childNodes[0]!;
    setEditorSelection(prefixText, prefixText.nodeValue!.length);
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    );
  });
  expect(editorValue('template')).toBe('A____Z');
  expect(tokenChips('template')).toHaveLength(0);
  expect(document.activeElement).toBe(editor('template'));
});

it('supports copy, cut, and paste using canonical token strings', async () => {
  state.settings = {
    filenameRules: {
      template: 'Pre_{type}_Post',
    },
  };
  await act(async () => root.render(<FilenameRulesSettings />));
  await openEditor();

  const el = editor('template');
  el.focus();
  // Select across Text("Pre_"), Chip({type}), Text("_Post") -> full content.
  setEditorSelection(el, 0, el, el.childNodes.length);

  const copyPayload = createClipboardEvent('copy');
  await act(async () => {
    el.dispatchEvent(copyPayload.event);
  });
  expect(copyPayload.data.get('text/plain')).toBe('Pre_{type}_Post');

  // Paste canonical tokens into inherited images field.
  const imgEl = editor('images');
  await act(async () => {
    imgEl.focus();
    const pastePayload = createClipboardEvent('paste', 'Clip_{date}_{index}');
    imgEl.dispatchEvent(pastePayload.event);
  });
  expect(editorValue('images')).toBe('Clip_{date}_{index}');
  expect(tokenChips('images').map((c) => c.getAttribute('data-filename-token'))).toEqual([
    'date',
    'index',
  ]);

  // Cut {date} chip from images field.
  await act(async () => {
    imgEl.focus();
    // Child nodes: Text("Clip_"), Chip({date}), Text("_"), Chip({index})
    setEditorSelection(imgEl, 1, imgEl, 2);
    const cutPayload = createClipboardEvent('cut');
    imgEl.dispatchEvent(cutPayload.event);
    expect(cutPayload.data.get('text/plain')).toBe('{date}');
  });
  expect(editorValue('images')).toBe('Clip__{index}');
});

it('previews inheritance, blocks invalid save and retains a failed draft for retry', async () => {
  await openEditor();
  expect(dialog()).not.toBeNull();

  await change('template', '{bad}');
  expect(ruleButton('save').disabled).toBe(true);
  expect(dialog()?.querySelector('#filename-template-error[role="alert"]')?.textContent).toContain(
    'settings.filenameRules.invalid'
  );

  await change('template', 'Project_{type}');
  expect(dialog()?.textContent).toContain('Project_images.png');
  expect(dialog()?.textContent).toContain('Project_recordings.mp4');
  expect(tokenChips('template').map((c) => c.getAttribute('data-filename-token'))).toEqual([
    'type',
  ]);

  await change('images', 'Shot');
  expect(dialog()?.textContent).toContain('Shot.png');
  // Default template preview remains independent of the images override.
  expect(dialog()?.textContent).toContain('Project_images.png');

  state.updateSettings.mockRejectedValueOnce(new Error('quota'));
  await act(async () => ruleButton('save').click());
  expect(dialog()?.querySelector('p[role="status"]')?.textContent).toBe(
    'settings.filenameRules.failed'
  );
  expect(editorValue('template')).toBe('Project_{type}');
  expect(editorValue('images')).toBe('Shot');

  await act(async () => ruleButton('save').click());
  expect(state.updateSettings).toHaveBeenCalledTimes(2);
  expect(state.updateSettings).toHaveBeenLastCalledWith({
    filenameRules: { template: 'Project_{type}', images: 'Shot' },
  });
  expect(dialog()).toBeNull();
});

it('inserts variables at the real cursor/selection without resetting other fields', async () => {
  await openEditor();
  await change('template', 'Base_{type}');
  await change('images', 'Prefix_OLD_End');

  await act(async () => {
    const el = editor('images');
    el.focus();
    setEditorSelection(el.firstChild!, 7, el.firstChild!, 10);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const tokensGroup = dialog()?.querySelector('[data-ui="settings.filename-rules.tokens"]');
  expect(tokensGroup?.getAttribute('data-target-field')).toBe('images');

  await act(async () => ruleButton('date').click());
  expect(editorValue('images')).toBe('Prefix_{date}_End');
  expect(editorValue('template')).toBe('Base_{type}');

  // Caret moved right after {date}, so inserting another token continues there.
  await act(async () => ruleButton('index').click());
  expect(editorValue('images')).toBe('Prefix_{date}{index}_End');
  expect(editorValue('template')).toBe('Base_{type}');
  expect(tokenChips('images').map((c) => c.getAttribute('data-filename-token'))).toEqual([
    'date',
    'index',
  ]);
});

it('supports local single-rule reset, draft-only global reset, and guarded cancel', async () => {
  state.settings = { filenameRules: { template: 'Base_{type}', images: 'Shot' } };
  await act(async () => root.render(<FilenameRulesSettings />));
  await openEditor();

  // Local reset clears only images while keeping template intact.
  const resetImages = dialog()!.querySelector<HTMLButtonElement>(
    '[data-ui="settings.filename-rules.reset-rule"][data-field="images"]'
  )!;
  await act(async () => resetImages.click());
  expect(editorValue('images')).toBe('');
  expect(editorValue('template')).toBe('Base_{type}');
  expect(state.updateSettings).not.toHaveBeenCalled();

  // Global reset clears only the draft.
  await act(async () => ruleButton('reset').click());
  expect(editorValue('template')).toBe('');
  expect(state.updateSettings).not.toHaveBeenCalled();

  // Cancel on dirty draft asks for confirmation; keeping editing preserves the draft.
  await act(async () => ruleButton('cancel').click());
  const discardDialog = document.body.querySelector('[role="alertdialog"]');
  expect(discardDialog).not.toBeNull();
  await act(async () => button('settings.editorDialog.keepEditing', discardDialog!).click());
  expect(dialog()).not.toBeNull();
  expect(editorValue('template')).toBe('');

  // Confirming discard closes without saving.
  await act(async () => ruleButton('cancel').click());
  const discardDialogAgain = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () => button('settings.editorDialog.discardAction', discardDialogAgain).click());
  expect(dialog()).toBeNull();
  expect(state.updateSettings).not.toHaveBeenCalled();
});

it('shows strict fallback for corrupted preferences until a valid reset is saved', async () => {
  state.settings = { filenameRules: null };
  await act(async () => root.render(<FilenameRulesSettings />));
  expect(container.textContent).toContain('Z_example_1.png');
  expect(container.textContent).toContain('settings.filenameRules.fallback');
  expect(container.textContent).toContain('settings.filenameRules.corrupted');

  await openEditor();
  expect(dialog()?.textContent).toContain('Z_example_1.png');
  expect(dialog()?.textContent).toContain('settings.filenameRules.fallback');

  await act(async () => ruleButton('reset').click());
  expect(dialog()?.textContent).not.toContain('settings.filenameRules.fallback');

  await act(async () => ruleButton('save').click());
  expect(state.updateSettings).toHaveBeenCalledWith({ filenameRules: { template: '' } });
});

it('renders framed neutral field surfaces for both valid and invalid template inputs', async () => {
  state.settings = {
    filenameRules: {
      template: 'Project_{type}',
      images: 'Bad_{unknown}',
    },
  };
  await act(async () => root.render(<FilenameRulesSettings />));
  await openEditor();

  const templateWrapper = editor('template').closest('.sniptale-text-value[data-framed]');
  const imagesWrapper = editor('images').closest('.sniptale-text-value[data-framed]');
  const recordingsWrapper = editor('recordings').closest('.sniptale-text-value[data-framed]');

  for (const wrapper of [templateWrapper, imagesWrapper, recordingsWrapper]) {
    expect(wrapper).not.toBeNull();
    expect(wrapper?.className).toContain('rounded-[4px]');
    expect(wrapper?.className).toContain('border');
    expect(wrapper?.className).toContain('bg-[var(--sniptale-color-field)]');
  }
  expect(templateWrapper?.className).toContain('border-[var(--sniptale-color-field-border)]');
  expect(recordingsWrapper?.className).toContain('border-[var(--sniptale-color-field-border)]');
  expect(imagesWrapper?.className).toContain('border-[var(--sniptale-color-danger)]');
});
