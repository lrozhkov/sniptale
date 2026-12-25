// @vitest-environment jsdom

import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  focusGuideMenuEdge,
  handleGuideMenuBlur,
  handleGuideMenuKeyDown,
  handleGuideMenuMouseDown,
} from './menu-events';

function makeMenu() {
  const container = document.createElement('div');
  const menu = document.createElement('div');
  const first = document.createElement('button');
  const disabled = document.createElement('button');
  disabled.disabled = true;
  const second = document.createElement('button');
  const chrome = document.createElement('span');
  menu.append(first, disabled, second, chrome);
  document.body.append(container, menu);
  return { container, menu, first, disabled, second, chrome };
}

describe('guide menu keyboard and focus events', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('focuses first and last enabled menu buttons and prevents non-button mousedown focus loss', () => {
    const { menu, first, second, chrome } = makeMenu();
    focusGuideMenuEdge(menu, 'first');
    expect(document.activeElement).toBe(first);
    focusGuideMenuEdge(menu, 'last');
    expect(document.activeElement).toBe(second);
    focusGuideMenuEdge(null, 'first');

    const chromePrevent = vi.fn();
    handleGuideMenuMouseDown({
      target: chrome,
      preventDefault: chromePrevent,
    } as unknown as MouseEvent);
    expect(chromePrevent).toHaveBeenCalledOnce();

    const buttonPrevent = vi.fn();
    handleGuideMenuMouseDown({
      target: first,
      preventDefault: buttonPrevent,
    } as unknown as MouseEvent);
    expect(buttonPrevent).not.toHaveBeenCalled();
  });

  it('closes on blur only when open and focus leaves both container and menu', () => {
    const { container, menu, first } = makeMenu();
    const outside = document.createElement('button');
    document.body.append(outside);
    const onClose = vi.fn();

    handleGuideMenuBlur(
      { relatedTarget: outside } as unknown as FocusEvent,
      container,
      menu,
      onClose,
      false
    );
    expect(onClose).not.toHaveBeenCalled();

    handleGuideMenuBlur(
      { relatedTarget: first } as unknown as FocusEvent,
      container,
      menu,
      onClose
    );
    expect(onClose).not.toHaveBeenCalled();

    handleGuideMenuBlur(
      { relatedTarget: outside } as unknown as FocusEvent,
      container,
      menu,
      onClose
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('handles Escape, Tab, Home, End, and vertical/both arrow roving', () => {
    const { menu, first, second } = makeMenu();
    const onEscape = vi.fn();
    const onTab = vi.fn();
    const keyEvent = (key: string, target: EventTarget | null = first) =>
      ({
        key,
        target,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      }) as unknown as KeyboardEvent;

    handleGuideMenuKeyDown(keyEvent('Escape'), {
      menu,
      orientation: 'vertical',
      onEscape,
      onTab,
    });
    expect(onEscape).toHaveBeenCalledOnce();

    handleGuideMenuKeyDown(keyEvent('Tab'), {
      menu,
      orientation: 'vertical',
      onEscape,
      onTab,
    });
    expect(menu.hidden).toBe(true);
    expect(onTab).toHaveBeenCalledOnce();
    menu.hidden = false;

    handleGuideMenuKeyDown(keyEvent('End'), { menu, orientation: 'both', onEscape, onTab });
    expect(document.activeElement).toBe(second);
    handleGuideMenuKeyDown(keyEvent('Home'), { menu, orientation: 'both', onEscape, onTab });
    expect(document.activeElement).toBe(first);

    handleGuideMenuKeyDown(keyEvent('ArrowRight'), { menu, orientation: 'both', onEscape, onTab });
    expect(document.activeElement).toBe(second);
    handleGuideMenuKeyDown(keyEvent('ArrowLeft', second), {
      menu,
      orientation: 'both',
      matchCurrent: 'target',
      onEscape,
      onTab,
    });
    expect(document.activeElement).toBe(first);

    document.body.focus();
    handleGuideMenuKeyDown(keyEvent('ArrowUp'), { menu, orientation: 'vertical', onEscape, onTab });
    expect(document.activeElement).toBe(second);

    document.body.focus();
    handleGuideMenuKeyDown(keyEvent('ArrowDown'), {
      menu,
      orientation: 'vertical',
      onEscape,
      onTab,
    });
    expect(document.activeElement).toBe(first);

    handleGuideMenuKeyDown(keyEvent('a'), { menu, orientation: 'vertical', onEscape, onTab });
    handleGuideMenuKeyDown(keyEvent('ArrowDown'), {
      menu: document.createElement('div'),
      orientation: 'vertical',
      onEscape,
      onTab,
    });
  });
});
