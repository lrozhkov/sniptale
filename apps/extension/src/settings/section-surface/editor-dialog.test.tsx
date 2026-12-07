// @vitest-environment jsdom

import { act, createRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsEditorDialog, type SettingsEditorDialogControls } from './editor-dialog';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(node);
  });
}

function requireButton(selector: string): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(selector);
  if (!button) {
    throw new Error(`Expected button matching ${selector}`);
  }
  return button;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('SettingsEditorDialog', () => {
  it('renders a right-edge editor drawer with a compact header and closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog title="Edit preset" onClose={onClose} width="440px">
        <div className="sniptale-modal-body-sm">Body content</div>
      </SettingsEditorDialog>
    );

    const dialog = container?.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.className).toContain('sniptale-settings-editor-dialog');
    expect(dialog?.className).toContain('sniptale-settings-drawer');
    expect(dialog?.style.width).toBe('440px');
    expect(dialog?.style.maxHeight).toBe('100dvh');
    expect(container?.querySelector('.sniptale-settings-drawer-backdrop')).not.toBeNull();
    expect(container?.querySelector('.sniptale-modal-title-sm')?.textContent).toBe('Edit preset');
    const labelledBy = dialog?.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy ?? '')?.textContent).toBe('Edit preset');

    render(
      <SettingsEditorDialog
        title="Edit preset"
        labelledBy="custom-dialog-title"
        onClose={onClose}
        width="440px"
      >
        <div className="sniptale-modal-body-sm">Body content</div>
      </SettingsEditorDialog>
    );
    expect(dialog?.getAttribute('aria-labelledby')).toBe('custom-dialog-title');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks Escape and close actions while closeDisabled is true', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog title="Saving preset" onClose={onClose} closeDisabled>
        <div>Body</div>
      </SettingsEditorDialog>
    );

    const closeButton = container?.querySelector<HTMLButtonElement>('.sniptale-modal-close');
    expect(closeButton?.disabled).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    act(() => {
      container?.querySelector<HTMLElement>('.sniptale-modal-backdrop')?.click();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('restores focus to the Add button after Escape even when an autoFocus input grabs focus on open', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Add';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    try {
      const onClose = vi.fn();
      render(
        <SettingsEditorDialog isOpen title="New item" onClose={onClose}>
          <input autoFocus aria-label="Item name" />
        </SettingsEditorDialog>
      );

      const input = container?.querySelector<HTMLInputElement>('input');
      expect(document.activeElement).toBe(input);

      act(() => {
        input?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      render(
        <SettingsEditorDialog isOpen={false} title="New item" onClose={onClose}>
          <input autoFocus aria-label="Item name" />
        </SettingsEditorDialog>
      );

      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('restores focus to the opener when conditionally unmounted after Escape', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Add';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    try {
      render(
        <SettingsEditorDialog isOpen title="New item" onClose={vi.fn()}>
          <input autoFocus aria-label="Item name" />
        </SettingsEditorDialog>
      );

      const input = container?.querySelector<HTMLInputElement>('input');
      expect(document.activeElement).toBe(input);

      render(null);

      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('lets an expanded child selector consume Escape before closing the editor dialog', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog isOpen title="Edit item" onClose={onClose}>
        <button type="button" aria-haspopup="listbox" aria-expanded="true">
          Option
        </button>
      </SettingsEditorDialog>
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    render(
      <SettingsEditorDialog isOpen title="Edit item" onClose={onClose}>
        <button type="button" aria-haspopup="listbox" aria-expanded="false">
          Option
        </button>
      </SettingsEditorDialog>
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports headless presentation mode without rendering a duplicate header or Escape handler', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog role="presentation" onClose={onClose}>
        <div role="dialog">Embedded popup</div>
      </SettingsEditorDialog>
    );

    expect(container?.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(container?.querySelector('.sniptale-modal-header-sm')).toBeNull();
    expect(container?.querySelector('[role="presentation"]')?.hasAttribute('aria-labelledby')).toBe(
      false
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not close on backdrop click by default', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog title="Edit preset" onClose={onClose}>
        <div>Body</div>
      </SettingsEditorDialog>
    );

    act(() => {
      container?.querySelector<HTMLElement>('.sniptale-modal-backdrop')?.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('closes directly on Escape, header close, and cancel when draft is clean', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog title="Edit preset" onClose={onClose} hasUnsavedChanges={false}>
        {({ requestClose }) => (
          <button type="button" data-testid="cancel-button" onClick={requestClose}>
            Cancel
          </button>
        )}
      </SettingsEditorDialog>
    );

    act(() => {
      container?.querySelector<HTMLButtonElement>('.sniptale-modal-close')?.click();
    });
    act(() => {
      container?.querySelector<HTMLButtonElement>('[data-testid="cancel-button"]')?.click();
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('preserves draft values and focus when dismissing via Escape, close, or cancel', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Edit';
    document.body.appendChild(trigger);
    trigger.focus();

    try {
      const onClose = vi.fn();
      render(
        <SettingsEditorDialog isOpen title="Edit preset" onClose={onClose} hasUnsavedChanges>
          {({ requestClose }) => (
            <>
              <input aria-label="Preset name" defaultValue="Custom draft" />
              <button type="button" data-testid="cancel-button" onClick={requestClose}>
                Cancel
              </button>
            </>
          )}
        </SettingsEditorDialog>
      );

      const input = container?.querySelector<HTMLInputElement>('input');
      input?.focus();
      expect(document.activeElement).toBe(input);

      // Backdrop click still does nothing.
      act(() => {
        container?.querySelector<HTMLElement>('.sniptale-modal-backdrop')?.click();
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(container?.querySelector('[role="alertdialog"]')).toBeNull();

      // Escape opens discard confirmation and moves focus to "Return to form".
      act(() => {
        input?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
      expect(onClose).not.toHaveBeenCalled();
      const alertDialog = container?.querySelector<HTMLElement>('[role="alertdialog"]');
      expect(alertDialog).not.toBeNull();
      const returnButton = alertDialog?.querySelector<HTMLButtonElement>(
        '[data-discard-return="true"]'
      );
      expect(document.activeElement).toBe(returnButton);

      // Second Escape closes confirmation and returns focus to the input with its value intact.
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.activeElement).toBe(input);
      expect(input?.value).toBe('Custom draft');

      // Header close opens confirmation; clicking "Return to form" dismisses confirmation.
      act(() => {
        container?.querySelector<HTMLButtonElement>('.sniptale-modal-close')?.click();
      });
      expect(container?.querySelector('[role="alertdialog"]')).not.toBeNull();
      act(() => {
        container?.querySelector<HTMLButtonElement>('[data-discard-return="true"]')?.click();
      });
      expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      // Cancel opens confirmation; clicking "Discard and close" calls onClose.
      act(() => {
        container?.querySelector<HTMLButtonElement>('[data-testid="cancel-button"]')?.click();
      });
      const discardButton = container?.querySelector<HTMLButtonElement>(
        '[role="alertdialog"] button:not([data-discard-return="true"])'
      );
      expect(discardButton).not.toBeNull();
      act(() => {
        discardButton?.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      render(null);
      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('keeps nested dropdown Escape priority before opening discard confirmation on a dirty draft', () => {
    const onClose = vi.fn();
    render(
      <SettingsEditorDialog isOpen title="Edit item" onClose={onClose} hasUnsavedChanges>
        <button type="button" aria-haspopup="listbox" aria-expanded="true">
          Option
        </button>
      </SettingsEditorDialog>
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="alertdialog"]')).toBeNull();

    render(
      <SettingsEditorDialog isOpen title="Edit item" onClose={onClose} hasUnsavedChanges>
        <button type="button" aria-haspopup="listbox" aria-expanded="false">
          Option
        </button>
      </SettingsEditorDialog>
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  it('supports controlsRef for presentation-mode dialogs with unsaved changes', () => {
    const onClose = vi.fn();
    const controlsRef = createRef<SettingsEditorDialogControls | null>();
    render(
      <SettingsEditorDialog
        role="presentation"
        onClose={onClose}
        hasUnsavedChanges
        controlsRef={controlsRef}
      >
        <div role="dialog">Embedded popup</div>
      </SettingsEditorDialog>
    );

    act(() => {
      controlsRef.current?.handleEscape();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="alertdialog"]')).not.toBeNull();

    act(() => {
      controlsRef.current?.handleEscape();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('falls back to viewport anchoring when no central settings content panel is present', () => {
    render(
      <SettingsEditorDialog title="Standalone editor" onClose={vi.fn()} width="440px">
        <div>Body</div>
      </SettingsEditorDialog>
    );

    const host = container?.querySelector<HTMLElement>('[data-ui="settings.editor-dialog.host"]');
    expect(host?.dataset['drawerAnchor']).toBe('viewport');
    expect(host?.dataset['footerPlacement']).toBe('bottom');
    expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe('');
  });

  it('supports content-adjacent footer placement for short forms', () => {
    render(
      <SettingsEditorDialog
        title="Short editor"
        onClose={vi.fn()}
        width="440px"
        footerPlacement="content"
      >
        <div className="sniptale-modal-body-sm">Short body</div>
        <div className="sniptale-modal-footer-sm">Actions</div>
      </SettingsEditorDialog>
    );

    const host = container?.querySelector<HTMLElement>('[data-ui="settings.editor-dialog.host"]');
    expect(host?.dataset['footerPlacement']).toBe('content');
  });

  it('anchors inline drawers to the central settings content inner box and updates across viewport resizes', () => {
    const main = document.createElement('main');
    main.dataset['ui'] = 'settings.page.content';
    main.style.borderWidth = '1px';
    main.style.borderStyle = 'solid';
    main.style.borderRadius = '4px';
    document.body.appendChild(main);

    let viewportWidth = 2560;
    let viewportHeight = 1305;
    let mainRect = {
      top: 12,
      left: 824,
      right: 1988,
      bottom: 1293,
      width: 1164,
      height: 1281,
      x: 824,
      y: 12,
      toJSON: () => ({}),
    };

    const clientWidthSpy = vi
      .spyOn(document.documentElement, 'clientWidth', 'get')
      .mockImplementation(() => viewportWidth);
    const clientHeightSpy = vi
      .spyOn(document.documentElement, 'clientHeight', 'get')
      .mockImplementation(() => viewportHeight);
    const rectSpy = vi.spyOn(main, 'getBoundingClientRect').mockImplementation(() => mainRect);

    let resizeObserverCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeObserverCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const mountPoint = document.createElement('div');
    main.appendChild(mountPoint);
    const localRoot = createRoot(mountPoint);

    try {
      act(() => {
        localRoot.render(
          <SettingsEditorDialog title="Anchored editor" onClose={vi.fn()} width="520px">
            <div>Body</div>
          </SettingsEditorDialog>
        );
      });

      const host = main.querySelector<HTMLElement>('[data-ui="settings.editor-dialog.host"]');
      const dialog = main.querySelector<HTMLElement>('[role="dialog"]');
      expect(host?.dataset['drawerAnchor']).toBe('content');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-top')).toBe('13px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe('573px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-bottom')).toBe('13px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-left')).toBe('825px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-height')).toBe('1279px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-anchor-width')).toBe(
        '1162px'
      );
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-max-width')).toBe(
        'min(calc(100vw - 24px), 1162px)'
      );
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right-radius-top')).toBe(
        '3px'
      );
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right-radius-bottom')).toBe(
        '3px'
      );
      expect(dialog?.style.maxHeight).toBe('1279px');

      // Resize viewport to 1280x720.
      viewportWidth = 1280;
      viewportHeight = 720;
      mainRect = {
        top: 12,
        left: 264,
        right: 1268,
        bottom: 708,
        width: 1004,
        height: 696,
        x: 264,
        y: 12,
        toJSON: () => ({}),
      };
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });

      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-top')).toBe('13px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe('13px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-bottom')).toBe('13px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-height')).toBe('694px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-max-width')).toBe(
        'min(calc(100vw - 24px), 1002px)'
      );

      // Layout change reported by ResizeObserver (narrow panel clamps drawer width to panel width).
      viewportWidth = 640;
      mainRect = {
        top: 8,
        left: 72,
        right: 632,
        bottom: 712,
        width: 560,
        height: 704,
        x: 72,
        y: 8,
        toJSON: () => ({}),
      };
      act(() => {
        resizeObserverCallback?.([], {} as ResizeObserver);
      });

      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-anchor-width')).toBe('558px');
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-max-width')).toBe(
        'min(calc(100vw - 24px), 558px)'
      );
      expect(host?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe('9px');
    } finally {
      act(() => {
        localRoot.unmount();
      });
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
      rectSpy.mockRestore();
      main.remove();
    }
  });

  it('anchors both root-sibling and portaled native-dialog callers to the central content panel', () => {
    const main = document.createElement('main');
    main.dataset['ui'] = 'settings.page.content';
    main.style.borderWidth = '1px';
    main.style.borderStyle = 'solid';
    main.style.borderRadius = '4px';
    document.body.appendChild(main);

    const clientWidthSpy = vi
      .spyOn(document.documentElement, 'clientWidth', 'get')
      .mockReturnValue(2560);
    const clientHeightSpy = vi
      .spyOn(document.documentElement, 'clientHeight', 'get')
      .mockReturnValue(1305);
    const rectSpy = vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({
      top: 12,
      left: 824,
      right: 1988,
      bottom: 1293,
      width: 1164,
      height: 1281,
      x: 824,
      y: 12,
      toJSON: () => ({}),
    });

    try {
      // 1. Root-sibling caller (e.g., SettingsSecretProtectionProvider)
      render(
        <SettingsEditorDialog title="Secret protection" onClose={vi.fn()} width="440px">
          <div>Sibling body</div>
        </SettingsEditorDialog>
      );

      const siblingHost = container?.querySelector<HTMLElement>(
        '[data-ui="settings.editor-dialog.host"]'
      );
      expect(siblingHost?.dataset['drawerAnchor']).toBe('content');
      expect(siblingHost?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe('573px');

      // 2. Portaled native <dialog> caller (e.g., AnimationSlotMappingDialog)
      const portalTarget = document.createElement('div');
      document.body.appendChild(portalTarget);
      try {
        render(
          createPortal(
            <dialog open>
              <SettingsEditorDialog
                role="presentation"
                title="Slot mapping"
                onClose={vi.fn()}
                width="min(680px, calc(100vw - 32px))"
              >
                <div>Portaled body</div>
              </SettingsEditorDialog>
            </dialog>,
            portalTarget
          )
        );

        const portalHost = portalTarget.querySelector<HTMLElement>(
          '[data-ui="settings.editor-dialog.host"]'
        );
        expect(portalHost?.dataset['drawerAnchor']).toBe('content');
        expect(portalHost?.style.getPropertyValue('--sniptale-settings-drawer-right')).toBe(
          '573px'
        );
        expect(portalHost?.style.getPropertyValue('--sniptale-settings-drawer-top')).toBe('13px');
        expect(portalHost?.style.getPropertyValue('--sniptale-settings-drawer-height')).toBe(
          '1279px'
        );
      } finally {
        portalTarget.remove();
      }
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
      rectSpy.mockRestore();
      main.remove();
    }
  });

  it('moves initial focus into the drawer and cycles Tab and Shift+Tab within visible controls', () => {
    const backgroundButton = document.createElement('button');
    backgroundButton.textContent = 'Background';
    document.body.appendChild(backgroundButton);
    backgroundButton.focus();

    try {
      render(
        <SettingsEditorDialog isOpen title="Edit item" onClose={vi.fn()}>
          <div className="sniptale-modal-body-sm">
            <input aria-label="Item name" />
            <div contentEditable suppressContentEditableWarning tabIndex={0} role="textbox">
              token
            </div>
            <button type="button" disabled>
              Disabled
            </button>
          </div>
          <div className="sniptale-modal-footer-sm">
            <button type="button" data-testid="save-button">
              Save
            </button>
          </div>
        </SettingsEditorDialog>
      );

      const closeButton = container?.querySelector<HTMLButtonElement>('.sniptale-modal-close');
      const input = container?.querySelector<HTMLInputElement>('input');
      const saveButton = container?.querySelector<HTMLButtonElement>('[data-testid="save-button"]');

      expect(document.activeElement).toBe(input);

      // Tab from last control wraps to first control (header close button).
      saveButton?.focus();
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
        );
      });
      expect(document.activeElement).toBe(closeButton);

      // Shift+Tab from first control wraps to last control (Save button).
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Tab',
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          })
        );
      });
      expect(document.activeElement).toBe(saveButton);
    } finally {
      backgroundButton.remove();
    }
  });

  it('respects external native open dialogs before consuming Escape or trapping Tab', () => {
    const onClose = vi.fn();
    const nativeDialog = document.createElement('dialog');
    nativeDialog.setAttribute('open', '');
    const nativeButton = document.createElement('button');
    nativeButton.textContent = 'Native action';
    nativeDialog.appendChild(nativeButton);
    document.body.appendChild(nativeDialog);

    try {
      render(
        <SettingsEditorDialog isOpen title="Backgrounds" onClose={onClose}>
          <div className="sniptale-modal-body-sm">
            <input aria-label="Name" />
          </div>
        </SettingsEditorDialog>
      );

      nativeButton.focus();
      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.dispatchEvent(tabEvent);
      });
      expect(tabEvent.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(nativeButton);

      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      nativeDialog.remove();
    }
  });

  it('does not throw or steal focus when the opener element is removed before drawer close', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    const sibling = document.createElement('button');
    sibling.textContent = 'Sibling';
    document.body.append(trigger, sibling);
    trigger.focus();

    try {
      render(
        <SettingsEditorDialog isOpen title="Edit item" onClose={vi.fn()}>
          <input aria-label="Name" />
        </SettingsEditorDialog>
      );

      trigger.remove();
      sibling.focus();
      render(null);

      expect(document.activeElement).toBe(sibling);
    } finally {
      trigger.remove();
      sibling.remove();
    }
  });

  it('traps Tab and Shift+Tab on first/last buttons even when a child stops propagation', () => {
    render(
      <SettingsEditorDialog isOpen title="Quick action" onClose={vi.fn()}>
        <div
          className="sniptale-modal-body-sm"
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
        >
          <input aria-label="Action name" />
        </div>
        <div
          className="sniptale-modal-footer-sm"
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
        >
          <button type="button" data-testid="cancel-button">
            Cancel
          </button>
          <button type="button" data-testid="save-button">
            Save
          </button>
        </div>
      </SettingsEditorDialog>
    );

    const closeButton = requireButton('.sniptale-modal-close');
    const saveButton = requireButton('[data-testid="save-button"]');

    saveButton.focus();
    const forwardTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      saveButton.dispatchEvent(forwardTab);
    });
    expect(forwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton);

    const backwardTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      closeButton.dispatchEvent(backwardTab);
    });
    expect(backwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(saveButton);
  });

  it('wraps correctly when the trailing footer button is disabled or aria-disabled', () => {
    render(
      <SettingsEditorDialog isOpen title="Icon collection" onClose={vi.fn()}>
        <div className="sniptale-modal-body-sm">
          <input aria-label="Collection name" />
        </div>
        <div className="sniptale-modal-footer-sm">
          <button type="button" data-testid="cancel-button">
            Cancel
          </button>
          <button type="button" data-testid="save-button" disabled>
            Create
          </button>
        </div>
      </SettingsEditorDialog>
    );

    const closeButton = requireButton('.sniptale-modal-close');
    const cancelButton = requireButton('[data-testid="cancel-button"]');

    cancelButton.focus();
    const tabFromCancel = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      cancelButton.dispatchEvent(tabFromCancel);
    });
    expect(tabFromCancel.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton);

    render(
      <SettingsEditorDialog isOpen title="Icon collection" onClose={vi.fn()}>
        <div className="sniptale-modal-body-sm">
          <input aria-label="Collection name" />
        </div>
        <div className="sniptale-modal-footer-sm">
          <button type="button" data-testid="cancel-button">
            Cancel
          </button>
          <button type="button" data-testid="save-button" aria-disabled="true">
            Create
          </button>
        </div>
      </SettingsEditorDialog>
    );

    const ariaDisabledSave = requireButton('[data-testid="save-button"]');
    ariaDisabledSave.focus();
    const tabFromAriaDisabled = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      ariaDisabledSave.dispatchEvent(tabFromAriaDisabled);
    });
    expect(tabFromAriaDisabled.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton);
  });

  it('includes owned portaled popovers in the Tab cycle while yielding to external unowned popups', () => {
    const ownedPortal = document.createElement('div');
    ownedPortal.setAttribute('data-floating-ui-owned-by', 'owner-1');
    ownedPortal.setAttribute('role', 'listbox');
    const ownedOption = document.createElement('button');
    ownedOption.type = 'button';
    ownedOption.textContent = 'Owned option';
    ownedPortal.appendChild(ownedOption);

    const externalMenu = document.createElement('div');
    externalMenu.setAttribute('role', 'menu');
    const externalItem = document.createElement('button');
    externalItem.type = 'button';
    externalItem.textContent = 'External menu item';
    externalMenu.appendChild(externalItem);

    document.body.append(ownedPortal, externalMenu);

    try {
      render(
        <SettingsEditorDialog isOpen title="Edit style" onClose={vi.fn()}>
          <div className="sniptale-modal-body-sm">
            <button type="button" data-floating-ui-owner-id="owner-1">
              Open picker
            </button>
          </div>
          <div className="sniptale-modal-footer-sm">
            <button type="button" data-testid="save-button">
              Save
            </button>
          </div>
        </SettingsEditorDialog>
      );

      const closeButton = requireButton('.sniptale-modal-close');

      // Owned layer is part of the trap even when it has role="listbox".
      ownedOption.focus();
      const tabFromOwned = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        ownedOption.dispatchEvent(tabFromOwned);
      });
      expect(tabFromOwned.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeButton);

      // Shift+Tab from first drawer control wraps to last owned layer control.
      const shiftTabFromFirst = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        closeButton.dispatchEvent(shiftTabFromFirst);
      });
      expect(shiftTabFromFirst.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(ownedOption);

      // Unowned external menu is allowed to keep focus and handle its own Tab.
      externalItem.focus();
      expect(document.activeElement).toBe(externalItem);
      const tabInExternalMenu = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        externalItem.dispatchEvent(tabInExternalMenu);
      });
      expect(tabInExternalMenu.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(externalItem);
    } finally {
      ownedPortal.remove();
      externalMenu.remove();
    }
  });

  it('pulls escaped focus back via focusin guard, ignores hidden dialogs, and still restores opener on close', () => {
    const sidebarButton = document.createElement('button');
    sidebarButton.textContent = 'Sidebar nav';
    const hiddenDialog = document.createElement('div');
    hiddenDialog.setAttribute('role', 'dialog');
    hiddenDialog.hidden = true;
    const hiddenAlert = document.createElement('div');
    hiddenAlert.setAttribute('role', 'alertdialog');
    hiddenAlert.style.display = 'none';
    document.body.append(sidebarButton, hiddenDialog, hiddenAlert);
    sidebarButton.focus();

    try {
      render(
        <SettingsEditorDialog isOpen title="Anchored drawer" onClose={vi.fn()}>
          <div className="sniptale-modal-body-sm">
            <input aria-label="Field" />
          </div>
          <div className="sniptale-modal-footer-sm">
            <button type="button" data-testid="save-button">
              Save
            </button>
          </div>
        </SettingsEditorDialog>
      );

      const closeButton = requireButton('.sniptale-modal-close');
      const saveButton = requireButton('[data-testid="save-button"]');

      // Hidden external dialogs do not disable Tab trapping.
      saveButton.focus();
      const wrapEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        saveButton.dispatchEvent(wrapEvent);
      });
      expect(wrapEvent.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeButton);

      // Focus escaping to background is immediately pulled back into the drawer.
      act(() => {
        sidebarButton.focus();
      });
      expect(document.activeElement).toBe(closeButton);

      // Closing the drawer detaches the focusin guard before restoring focus to opener.
      render(
        <SettingsEditorDialog isOpen={false} title="Anchored drawer" onClose={vi.fn()}>
          <div className="sniptale-modal-body-sm">
            <input aria-label="Field" />
          </div>
        </SettingsEditorDialog>
      );
      expect(document.activeElement).toBe(sidebarButton);
    } finally {
      sidebarButton.remove();
      hiddenDialog.remove();
      hiddenAlert.remove();
    }
  });
});
