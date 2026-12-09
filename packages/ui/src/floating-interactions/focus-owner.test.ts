// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
} from './focus-owner';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
});

describe('createFloatingFocusOwner', () => {
  it('marks trigger with pointer restoration attribute when opened by pointer and clears on keydown', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-haspopup', 'menu');
    document.body.append(trigger);

    const owner = createFloatingFocusOwner();
    const unbind = owner.bind();

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    trigger.click();
    owner.setActiveLayer('settings');
    const snapshot = owner.snapshot();
    expect(snapshot).toMatchObject({ keyboard: false, trigger });

    owner.setActiveLayer(null);
    owner.restore(snapshot);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(trigger.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);
    expect(owner.isKeyboardNavigation()).toBe(true);

    unbind();
  });

  it('restores keyboard focus without pointer restoration attribute when opened via keyboard', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-haspopup', 'dialog');
    document.body.append(trigger);

    const owner = createFloatingFocusOwner();
    const unbind = owner.bind();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    trigger.click();
    owner.setActiveLayer('frame-style');
    const snapshot = owner.snapshot();
    expect(snapshot).toMatchObject({ keyboard: true, trigger });

    owner.setActiveLayer(null);
    owner.restore(snapshot);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);

    unbind();
  });

  it('ignores stale snapshots after another layer opens', () => {
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-haspopup', 'menu');
    document.body.append(trigger);

    const owner = createFloatingFocusOwner();
    const unbind = owner.bind();

    trigger.click();
    owner.setActiveLayer('menu-a');
    const snapshot = owner.snapshot();
    owner.setActiveLayer('menu-b');
    owner.setActiveLayer(null);
    owner.restore(snapshot);
    expect(document.activeElement).not.toBe(trigger);

    unbind();
  });

  it('maintains root modality attribute and does not flip pointer to keyboard on Escape or modifiers', () => {
    const root = document.createElement('div');
    document.body.append(root);

    const owner = createFloatingFocusOwner({ getModalityRoot: () => root });
    const unbind = owner.bind();

    expect(owner.getModality()).toBe('pointer');
    expect(root.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(owner.getModality()).toBe('pointer');
    expect(root.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(owner.getModality()).toBe('keyboard');
    expect(root.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('keyboard');

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(owner.getModality()).toBe('pointer');
    expect(root.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    unbind();
    expect(root.hasAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(false);
  });

  it('tracks restoreFocus marked elements and clears pointer attribute on blur or keyboard key', () => {
    const button = document.createElement('button');
    const sibling = document.createElement('button');
    document.body.append(button, sibling);

    const owner = createFloatingFocusOwner();
    const unbind = owner.bind();

    expect(owner.restoreFocus(button)).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    button.dispatchEvent(new FocusEvent('blur'));
    expect(button.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);

    expect(owner.restoreFocus(button, { mode: 'pointer' })).toBe(true);
    expect(button.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(button.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);

    unbind();
  });

  it('observes non-composed Shadow DOM events when modality root lives inside a ShadowRoot', () => {
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const contentRoot = document.createElement('div');
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-haspopup', 'menu');
    contentRoot.append(trigger);
    shadowRoot.append(contentRoot);
    document.body.append(host);

    const owner = createFloatingFocusOwner({ getModalityRoot: () => contentRoot });
    const unbind = owner.bind();

    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: false })
    );
    expect(owner.getModality()).toBe('keyboard');
    expect(contentRoot.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('keyboard');

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: false }));
    expect(owner.getModality()).toBe('pointer');
    expect(contentRoot.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    unbind();
  });

  it('avoids redundant modality attribute writes on repeated same-modality input', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    let currentRoot: Element = rootA;
    const rootASetAttribute = vi.spyOn(rootA, 'setAttribute');
    const rootBSetAttribute = vi.spyOn(rootB, 'setAttribute');

    const owner = createFloatingFocusOwner({ getModalityRoot: () => currentRoot });
    const unbind = owner.bind();

    expect(rootASetAttribute).toHaveBeenCalledTimes(1);
    expect(rootASetAttribute).toHaveBeenCalledWith(FLOATING_INPUT_MODALITY_ATTRIBUTE, 'pointer');
    expect(rootA.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    rootASetAttribute.mockClear();
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(rootASetAttribute).not.toHaveBeenCalled();
    expect(rootA.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(rootASetAttribute).toHaveBeenCalledTimes(1);
    expect(rootASetAttribute).toHaveBeenCalledWith(FLOATING_INPUT_MODALITY_ATTRIBUTE, 'keyboard');
    expect(rootA.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('keyboard');

    rootASetAttribute.mockClear();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(rootASetAttribute).not.toHaveBeenCalled();
    expect(rootA.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('keyboard');

    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(rootASetAttribute).toHaveBeenCalledTimes(1);
    expect(rootASetAttribute).toHaveBeenCalledWith(FLOATING_INPUT_MODALITY_ATTRIBUTE, 'pointer');
    expect(rootA.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    currentRoot = rootB;
    rootASetAttribute.mockClear();
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(rootA.hasAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(false);
    expect(rootASetAttribute).not.toHaveBeenCalled();
    expect(rootBSetAttribute).toHaveBeenCalledTimes(1);
    expect(rootBSetAttribute).toHaveBeenCalledWith(FLOATING_INPUT_MODALITY_ATTRIBUTE, 'pointer');
    expect(rootB.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    rootBSetAttribute.mockClear();
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(rootBSetAttribute).not.toHaveBeenCalled();
    expect(rootB.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');

    unbind();
    expect(rootB.hasAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(false);
  });
});
