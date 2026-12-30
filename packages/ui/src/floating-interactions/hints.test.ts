// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindHints, resolveHintContent, type HintContent } from './hints';

let dispose: ReturnType<typeof bindHints> | undefined;

function bind(
  root: Document | ShadowRoot = document,
  resolve: (element: HTMLElement, title: string | null) => HintContent | null = (
    element,
    title
  ) => {
    const label = element.dataset['hintLabel'] ?? title ?? element.getAttribute('aria-label');
    return label ? { label } : null;
  }
) {
  dispose = bindHints(root, { resolve, excludeSelector: '[data-own-hints]' });
  return dispose;
}

function icon(label: string, parent: ParentNode = document.body) {
  const button = document.createElement('button');
  button.title = label;
  parent.append(button);
  return button;
}

function pointer(
  target: Element,
  type = 'pointerover',
  relatedTarget: Element | null = null,
  clientY = 40
) {
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, relatedTarget, clientX: 120, clientY })
  );
}

function tip(root: Document | ShadowRoot = document) {
  return root.querySelector<HTMLElement>('[role="tooltip"]');
}

function escape(target: Element) {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.getAttribute('role') === 'tooltip') {
      return new DOMRect(
        Number.parseFloat(this.style.left) || 0,
        Number.parseFloat(this.style.top) || 0,
        this.querySelector('kbd') ? 180 : 120,
        this.querySelector('[id]') ? 58 : 34
      );
    }
    return new DOMRect(100, 20, 32, 32);
  });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('keeps one delay across SVG, padding and the gap to a hoverable hint', () => {
  bind();
  const button = icon('Draw');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  button.append(svg);
  pointer(svg);
  expect(button.title).toBe('');
  expect(button.getAttribute('aria-label')).toBe('Draw');
  vi.advanceTimersByTime(450);
  pointer(svg, 'pointerout', button);
  pointer(button);
  vi.advanceTimersByTime(149);
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(1);
  const surface = tip()!;
  expect(surface.textContent).toBe('Draw');
  pointer(button, 'pointerout', document.body, 52);
  vi.advanceTimersByTime(130);
  pointer(document.body, 'pointermove', null, 55);
  vi.advanceTimersByTime(120);
  expect(tip()).toBe(surface);
  pointer(surface);
  vi.advanceTimersByTime(5000);
  expect(tip()).toBe(surface);
  pointer(surface, 'pointerout', document.body);
  vi.advanceTimersByTime(139);
  expect(tip()).toBe(surface);
  vi.advanceTimersByTime(1);
  expect(tip()).toBeNull();
  expect(button.title).toBe('Draw');
  expect(button.hasAttribute('aria-label')).toBe(false);
});

it('accelerates only after a visible hint in the same group, without extending on flyovers', () => {
  bind();
  const toolbar = document.createElement('div');
  toolbar.setAttribute('role', 'toolbar');
  document.body.append(toolbar);
  const a = icon('Copy', toolbar);
  const b = icon('Paste', toolbar);
  const c = icon('Duplicate', toolbar);
  const other = icon('Settings');
  pointer(a);
  vi.advanceTimersByTime(600);
  expect(tip()?.textContent).toBe('Copy');
  pointer(a, 'pointerout', b);
  pointer(b);
  vi.advanceTimersByTime(249);
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(tip()?.textContent).toBe('Paste');
  for (const action of [c, a, b]) {
    pointer(action);
    vi.advanceTimersByTime(180);
    expect(tip()).toBeNull();
  }
  pointer(c);
  vi.advanceTimersByTime(599);
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(tip()?.textContent).toBe('Duplicate');
  pointer(other);
  vi.advanceTimersByTime(599);
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(tip()?.textContent).toBe('Settings');
});

it('uses keyboard focus, separate keys and extra description without repeating the name', () => {
  let expanded = true;
  const binding = bind(document, () => ({
    label: 'Arrow',
    keys: ['Ctrl', 'D'],
    description: expanded ? 'Adds an arrow.' : undefined,
    gesture: expanded ? { label: 'Snap to 15°', keys: ['Shift'] } : undefined,
  }));
  const button = icon('Arrow');
  button.setAttribute('aria-label', 'Arrow');
  button.setAttribute('aria-describedby', 'existing');
  button.focus();
  expect(document.activeElement).toBe(button);
  expect([...tip()!.querySelectorAll('kbd')].map((node) => node.textContent)).toEqual([
    'Ctrl',
    'D',
    'Shift',
  ]);
  const detail = tip()!.querySelector('[id]')!;
  expect(detail.textContent).toContain('Adds an arrow.');
  expect(detail.textContent).toContain('Snap to 15°');
  expect(detail.textContent).not.toContain('Arrow');
  expect(button.getAttribute('aria-describedby')).toBe('existing ' + detail.id);
  expanded = false;
  binding.refresh();
  expect(tip()!.querySelectorAll('kbd')).toHaveLength(2);
  expect(button.getAttribute('aria-describedby')).toBe('existing');
  expect(escape(button)).toBe(true);
  expect(tip()).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(button.title).toBe('');
  binding.refresh();
  vi.advanceTimersByTime(1000);
  expect(tip()).toBeNull();
  expect(escape(button)).toBe(false);
  button.blur();
  expect(button.title).toBe('Arrow');
  button.focus();
  expect(tip()?.textContent).toContain('Arrow');
});

it('does not open for touch, pointer focus, activation or a gesture', () => {
  bind();
  const button = icon('Select');
  const touch = new MouseEvent('pointerover', { bubbles: true });
  Object.defineProperty(touch, 'pointerType', { value: 'touch' });
  button.dispatchEvent(touch);
  vi.advanceTimersByTime(600);
  expect(tip()).toBeNull();
  pointer(button);
  pointer(button, 'pointerdown');
  button.focus();
  vi.advanceTimersByTime(700);
  expect(tip()).toBeNull();
  pointer(button, 'pointerout');
  pointer(button);
  vi.advanceTimersByTime(600);
  expect(tip()).not.toBeNull();
  pointer(button, 'dragstart');
  vi.advanceTimersByTime(1000);
  expect(tip()).toBeNull();
  pointer(button, 'pointerout');
  pointer(button);
  vi.advanceTimersByTime(600);
  button.click();
  expect(tip()).toBeNull();
});

it('cancels a pending hint on early leave, cancellation, window blur and disposal', () => {
  const release = bind();
  const button = icon('Save');
  for (const event of ['pointerout', 'pointercancel']) {
    pointer(button);
    vi.advanceTimersByTime(599);
    pointer(button, event);
    vi.advanceTimersByTime(600);
    expect(tip()).toBeNull();
    expect(button.title).toBe('Save');
  }
  pointer(button);
  window.dispatchEvent(new Event('blur'));
  vi.advanceTimersByTime(600);
  expect(tip()).toBeNull();
  pointer(button);
  release();
  vi.advanceTimersByTime(600);
  expect(tip()).toBeNull();
  expect(button.title).toBe('Save');
});

it('respects native title replacement, removal and the latest accessible name', async () => {
  bind();
  const target = icon('Old name');
  target.focus();
  target.title = 'New name';
  await Promise.resolve();
  expect(tip()?.textContent).toBe('New name');
  expect(target.title).toBe('');
  target.removeAttribute('title');
  target.setAttribute('aria-label', 'Owner name');
  await Promise.resolve();
  expect(tip()?.textContent).toBe('Owner name');
  target.remove();
  await Promise.resolve();
  expect(tip()).toBeNull();
  expect(target.hasAttribute('title')).toBe(false);
  expect(target.getAttribute('aria-label')).toBe('Owner name');
});

it('suppresses an inherited row title and leaves another hint owner untouched', () => {
  bind();
  const row = document.createElement('div');
  row.title = 'Item details';
  document.body.append(row);
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Delete');
  row.append(button);
  pointer(button);
  vi.advanceTimersByTime(600);
  expect(tip()?.textContent).toBe('Delete');
  expect(button.getAttribute('title')).toBe('');
  pointer(button, 'pointerout');
  vi.advanceTimersByTime(140);
  expect(button.hasAttribute('title')).toBe(false);
  const separate = icon('Time');
  separate.setAttribute('data-own-hints', '');
  pointer(separate);
  vi.advanceTimersByTime(600);
  expect(separate.title).toBe('Time');
  expect(tip()).toBeNull();
});

it('reveals only the clipped caption and drops the hint when the label fits again', () => {
  bind(document, () => ({ label: 'File name', keys: ['F2'], description: 'Rename the file.' }));
  const button = icon('File name');
  const label = document.createElement('span');
  label.textContent = 'File name';
  label.style.overflowY = 'hidden';
  Object.defineProperties(label, {
    scrollHeight: { value: 32 },
    clientHeight: { value: 31, configurable: true },
  });
  button.append(label);
  button.focus();
  expect(tip()?.textContent).toBe('File name');
  expect(tip()?.querySelector('kbd')).toBeNull();
  Object.defineProperty(label, 'clientHeight', { value: 32 });
  window.dispatchEvent(new Event('resize'));
  expect(tip()).toBeNull();
});

it('reveals ordinary CSS ellipsis on a static label without creating a tab stop', () => {
  bind();
  const label = document.createElement('span');
  label.textContent = 'File name.png';
  label.style.textOverflow = 'ellipsis';
  label.style.overflowX = 'hidden';
  Object.defineProperties(label, { scrollWidth: { value: 120 }, clientWidth: { value: 60 } });
  document.body.append(label);
  pointer(label);
  vi.advanceTimersByTime(600);
  expect(tip()?.textContent).toBe('File name.png');
  expect(label.hasAttribute('title')).toBe(false);
  expect(label.hasAttribute('tabindex')).toBe(false);
});

it('distinguishes an accessible label, an extra fact and an unavailable reason', () => {
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Switch language');
  button.textContent = 'Русский';
  document.body.append(button);
  expect(resolveHintContent(button, { label: 'Switch language' })).toBeNull();
  const extra = { label: 'Русский → English' };
  expect(resolveHintContent(button, extra)).toEqual(extra);
  button.disabled = true;
  const reason = { label: 'Русский', description: 'Offline' };
  expect(resolveHintContent(button, { ...reason, keys: ['S'] })).toEqual(reason);
});

it('honors the shadow root and native dialog bounds, and repositions after scrolling', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'closed' });
  bind(shadow);
  const external = icon('Host page');
  pointer(external);
  vi.advanceTimersByTime(600);
  expect(external.title).toBe('Host page');
  expect(tip(shadow)).toBeNull();
  const dialog = document.createElement('dialog');
  dialog.open = true;
  shadow.append(dialog);
  dialog.getBoundingClientRect = () => new DOMRect(20, 10, 300, 180);
  const toolbar = document.createElement('div');
  toolbar.setAttribute('role', 'toolbar');
  dialog.append(toolbar);
  const button = icon('Edit', toolbar);
  toolbar.getBoundingClientRect = () => new DOMRect(30, 130, 270, 48);
  button.getBoundingClientRect = () => new DOMRect(34, 138, 32, 32);
  pointer(button);
  vi.advanceTimersByTime(600);
  expect(tip()).toBeNull();
  const surface = tip(shadow)!;
  expect(surface.parentElement).toBe(dialog);
  expect(surface.style.left).toBe('28px');
  expect(surface.style.top).toBe('90px');
  toolbar.getBoundingClientRect = () => new DOMRect(30, 20, 270, 48);
  button.getBoundingClientRect = () => new DOMRect(34, 28, 32, 32);
  dialog.dispatchEvent(new Event('scroll'));
  expect(surface.style.top).toBe('74px');
  host.remove();
  await Promise.resolve();
  expect(tip(shadow)).toBeNull();
  expect(button.title).toBe('Edit');
});

it('stops clipping at a modal dialog but respects its own scroll area', () => {
  bind();
  const background = document.body.appendChild(document.createElement('div'));
  background.style.overflowY = 'auto';
  background.getBoundingClientRect = () => new DOMRect(0, 0, 300, 12);
  const dialog = background.appendChild(document.createElement('dialog'));
  dialog.open = true;
  dialog.getBoundingClientRect = () => new DOMRect(10, 10, 300, 200);
  // jsdom does not implement showModal. Change only the browser's top-layer state.
  let modal = true;
  const matches = dialog.matches.bind(dialog);
  vi.spyOn(dialog, 'matches').mockImplementation((selector) =>
    selector === ':modal' ? modal : matches(selector)
  );
  const scroll = dialog.appendChild(document.createElement('div'));
  scroll.style.overflowY = 'auto';
  scroll.getBoundingClientRect = () => new DOMRect(10, 10, 300, 120);
  const button = icon('Continue', scroll);
  button.getBoundingClientRect = () => new DOMRect(80, 60, 32, 32);
  button.focus();
  expect(tip()?.textContent).toBe('Continue');
  expect(tip()?.parentElement).toBe(dialog);

  scroll.getBoundingClientRect = () => new DOMRect(10, 10, 300, 30);
  scroll.dispatchEvent(new Event('scroll'));
  expect(tip()).toBeNull();
  scroll.getBoundingClientRect = () => new DOMRect(10, 10, 300, 120);
  scroll.dispatchEvent(new Event('scroll'));
  expect(tip()?.textContent).toBe('Continue');

  modal = false;
  window.dispatchEvent(new Event('resize'));
  expect(tip()).toBeNull();
});

it('removes optional details, then keys, and finally the hint before covering a command', () => {
  bind(document, () => ({ label: 'Copy', description: 'Copy to clipboard.', keys: ['Ctrl', 'C'] }));
  const dialog = document.createElement('dialog');
  dialog.open = true;
  document.body.append(dialog);
  const button = icon('Copy', dialog);
  dialog.getBoundingClientRect = () => new DOMRect(0, 0, 240, 110);
  button.focus();
  expect(tip()?.querySelectorAll('kbd')).toHaveLength(2);
  expect(tip()?.textContent).not.toContain('clipboard');
  dialog.getBoundingClientRect = () => new DOMRect(0, 0, 160, 110);
  window.dispatchEvent(new Event('resize'));
  expect(tip()?.textContent).toBe('Copy');
  dialog.getBoundingClientRect = () => new DOMRect(0, 0, 160, 70);
  window.dispatchEvent(new Event('resize'));
  expect(tip()).toBeNull();
  expect(document.activeElement).toBe(button);
});

it('keeps an action operable if layout measurement fails', () => {
  bind();
  const button = icon('Apply');
  button.getBoundingClientRect = () => {
    throw new Error('Unavailable layout');
  };
  const click = vi.fn();
  button.addEventListener('click', click);
  button.focus();
  button.click();
  expect(click).toHaveBeenCalledOnce();
  expect(tip()).toBeNull();
  expect(button.getAttribute('aria-label')).toBe('Apply');
});
