// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';

import { applyIsolatedContentRootStyle } from './isolated';

describe('applyIsolatedContentRootStyle', () => {
  it('resets host-page visual bleed before applying root-specific layout styles', () => {
    const element = document.createElement('div');
    const declaration = vi.spyOn(element.style, 'cssText', 'set');

    applyIsolatedContentRootStyle(
      element,
      `
        position: fixed;
        top: 0;
        left: 0;
        z-index: 2147483647;
      `
    );

    // The following layout overrides prevent the CSSOM from serializing the all shorthand.
    expect(declaration).toHaveBeenCalledWith(expect.stringMatching(/^\s*all:\s*initial;/u));
    declaration.mockRestore();
    expect(element.style.color).toBe('initial');
    expect(element.style.display).toBe('block');
    document.body.append(element);
    expect(getComputedStyle(element).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(element.style.opacity).toBe('1');
    expect(element.style.position).toBe('fixed');
    expect(element.style.top).toBe('0px');
    expect(element.style.left).toBe('0px');
    expect(element.style.zIndex).toBe('2147483647');
  });
});
