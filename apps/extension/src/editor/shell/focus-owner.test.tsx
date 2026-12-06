// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
  type FloatingFocusOwner,
} from '@sniptale/ui/floating-interactions/focus-owner';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../../composition/frame-annotation-controls/popover/hooks';
import { EditorFocusOwnerScope } from './focus-owner';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.documentElement.removeAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
  vi.unstubAllGlobals();
});

describe('EditorFocusOwnerScope', () => {
  it('tracks documentElement modality and reuses one owner across nested scopes', () => {
    const owners: Array<FloatingFocusOwner | null> = [];
    function OwnerProbe({ slot }: { slot: number }) {
      owners[slot] = useFloatingFocusOwner();
      return <button type="button" data-ui={`probe.${slot}`} />;
    }

    act(() => {
      root.render(
        <EditorFocusOwnerScope>
          <OwnerProbe slot={0} />
          <EditorFocusOwnerScope>
            <OwnerProbe slot={1} />
          </EditorFocusOwnerScope>
        </EditorFocusOwnerScope>
      );
    });

    expect(owners[0]).not.toBeNull();
    expect(owners[1]).toBe(owners[0]);
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'pointer'
    );

    // Escape and modifier keys do not switch pointer modality to keyboard.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'pointer'
    );

    // Navigation key switches modality to keyboard.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'keyboard'
    );

    // Unmounting the nested scope keeps the root owner and modality intact.
    act(() => {
      root.render(
        <EditorFocusOwnerScope>
          <OwnerProbe slot={0} />
        </EditorFocusOwnerScope>
      );
    });
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'keyboard'
    );

    // Pointer interaction returns modality to pointer.
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'pointer'
    );

    // Pointer restoration suppresses focus ring until keyboard navigation resumes.
    const button = container.querySelector<HTMLButtonElement>('[data-ui="probe.0"]')!;
    expect(restoreFloatingFocus(button, owners[0] ?? null)).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(button.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);
    expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(
      'keyboard'
    );

    // Unmounting the root scope cleans up the document modality attribute.
    act(() => root.unmount());
    expect(document.documentElement.hasAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe(false);
  });
});
