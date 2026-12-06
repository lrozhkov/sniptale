// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/trusted-events')>()),
  isTrustedDomEvent: vi.fn(() => true),
}));

import { createFloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import { isTrustedDomEvent } from '../../platform/trusted-events';
import { installEditableKeydownBridge } from './targets';

beforeEach(() => {
  document.body.replaceChildren();
});

it('owns host-cancelled contenteditable deletion and claimed Escape', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const dispose = installEditableKeydownBridge(root);
  const editable = document.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  editable.textContent = 'abc';
  root.append(editable);
  const range = document.createRange();
  range.selectNodeContents(editable);
  range.collapse(false);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  const backspace = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    key: 'Backspace',
  });
  backspace.preventDefault();

  editable.dispatchEvent(backspace);

  expect(editable.textContent).toBe('ab');

  editable.addEventListener('keydown', (event) => event.preventDefault());
  const laterOwner = vi.fn();
  window.addEventListener('keydown', laterOwner, { capture: true });
  const escape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    key: 'Escape',
  });
  escape.preventDefault();
  editable.dispatchEvent(escape);

  expect(laterOwner).not.toHaveBeenCalled();
  window.removeEventListener('keydown', laterOwner, { capture: true });
  dispose();
});

it('replays editable Tab locally and transitions owned root modality without a trusted event', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const input = document.createElement('input');
  shadow.append(input);
  const disposeBridge = installEditableKeydownBridge(shadow);
  const focusOwner = createFloatingFocusOwner({
    getEventTargets: () => [document, shadow],
    getModalityRoot: () => host,
  });
  const disposeFocus = focusOwner.bind();
  const received = vi.fn();
  input.addEventListener('keydown', received);
  try {
    expect(host.getAttribute('data-sniptale-input-modality')).toBe('pointer');
    const original = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: 'Tab',
      code: 'Tab',
      shiftKey: true,
    });
    input.dispatchEvent(original);
    expect(original.defaultPrevented).toBe(false);
    expect(received).toHaveBeenCalledOnce();
    const local = received.mock.calls[0]?.[0] as KeyboardEvent;
    expect(local).toBeInstanceOf(Event);
    expect(local).not.toBeInstanceOf(KeyboardEvent);
    expect(local).toMatchObject({
      key: 'Tab',
      code: 'Tab',
      shiftKey: true,
      composed: false,
      isTrusted: false,
    });
    expect(host.getAttribute('data-sniptale-input-modality')).toBe('keyboard');
    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: false }));
    expect(host.getAttribute('data-sniptale-input-modality')).toBe('pointer');
  } finally {
    disposeFocus();
    disposeBridge();
  }
});

it('keeps untrusted keyboard events outside the replay boundary', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const input = document.createElement('input');
  shadow.append(input);
  const dispose = installEditableKeydownBridge(shadow);
  const received = vi.fn();
  input.addEventListener('keydown', received);
  try {
    vi.mocked(isTrustedDomEvent).mockReturnValueOnce(false);
    const original = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: 'Tab',
    });
    input.dispatchEvent(original);
    expect(received).toHaveBeenCalledExactlyOnceWith(original);
    expect(original.defaultPrevented).toBe(false);
  } finally {
    dispose();
  }
});
