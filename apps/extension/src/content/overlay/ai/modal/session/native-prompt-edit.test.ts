// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import { insertPromptText } from './native-prompt-edit';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('uses the native editor command on the exact focused textarea selection', async () => {
  const textarea = document.createElement('textarea');
  textarea.value = 'Original draft';
  document.body.append(textarea);
  const command = vi.fn((_command, _ui, text: string) => {
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(8);
    textarea.setRangeText(text, 0, 8, 'end');
    return true;
  });
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
  Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
  try {
    expect(insertPromptText(textarea, 0, 8, 'Updated')).toBe(true);
    expect(command).toHaveBeenCalledWith('insertText', false, 'Updated');
    expect(textarea.value).toBe('Updated draft');
    await Promise.resolve();
    expect(document.activeElement).toBe(textarea);
  } finally {
    if (original) Object.defineProperty(document, 'execCommand', original);
    else Reflect.deleteProperty(document, 'execCommand');
  }
});

it('does not edit a disconnected or read-only textarea', () => {
  const textarea = document.createElement('textarea');
  expect(insertPromptText(textarea, 0, 0, 'Template')).toBe(false);
  document.body.append(textarea);
  textarea.readOnly = true;
  expect(insertPromptText(textarea, 0, 0, 'Template')).toBe(false);
});

it('never executes a document editor command when focus admission fails', () => {
  const other = document.createElement('input');
  const textarea = document.createElement('textarea');
  textarea.value = 'Original';
  document.body.append(other, textarea);
  other.focus();
  vi.spyOn(textarea, 'focus').mockImplementation(() => undefined);
  const command = vi.fn();
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
  Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
  try {
    expect(insertPromptText(textarea, 0, 8, 'Template')).toBe(false);
    expect(document.activeElement).toBe(other);
    expect(command).not.toHaveBeenCalled();
    expect(textarea.value).toBe('Original');
  } finally {
    if (original) Object.defineProperty(document, 'execCommand', original);
    else Reflect.deleteProperty(document, 'execCommand');
  }
});

it('admits a partial native edit without reapplying the template', () => {
  const textarea = document.createElement('textarea');
  textarea.value = 'Original';
  document.body.append(textarea);
  const command = vi.fn((_command, _ui, text: string) => {
    expect(text).toBe('First\nSecond');
    textarea.setRangeText('First\nSec', 0, 8, 'end');
    return false;
  });
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
  Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
  try {
    expect(insertPromptText(textarea, 0, 8, 'First\r\nSecond')).toBe(true);
    expect(textarea.value).toBe('First\nSec');
    expect(command).toHaveBeenCalledTimes(1);
  } finally {
    if (original) Object.defineProperty(document, 'execCommand', original);
    else Reflect.deleteProperty(document, 'execCommand');
  }
});
