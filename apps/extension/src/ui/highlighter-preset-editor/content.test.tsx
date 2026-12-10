// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createBaseState,
  createPreset,
  type BorderPresetEditorTestState,
} from './content.test-support';

const { fieldsPropsSpy, modalPropsSpy } = vi.hoisted(() => ({
  fieldsPropsSpy: vi.fn(),
  modalPropsSpy: vi.fn(),
}));

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

type MockProductModalProps = React.HTMLAttributes<HTMLDivElement> & {
  children: React.ReactNode;
  dialogClassName?: string;
  isOpen?: boolean;
  maxHeight?: string;
  maxWidth?: string;
  onClose?: () => void;
  scrollable?: boolean;
  width?: string;
};

function MockProductModal({
  children,
  dialogClassName,
  isOpen,
  maxHeight,
  maxWidth,
  onClose,
  scrollable,
  width,
  ...props
}: MockProductModalProps) {
  modalPropsSpy({
    isOpen,
    maxHeight,
    maxWidth,
    onClose,
    scrollable,
    width,
    ...props,
  });
  return isOpen ? (
    <div className={dialogClassName} data-testid="product-modal" {...props}>
      {children}
    </div>
  ) : null;
}

vi.mock('@sniptale/ui/product-modal/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal/actions')>()),
  ProductActionButton: ({
    children,
    onClick,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" onClick={onClick} {...props}>
      {children}
    </button>
  ),
}));

vi.mock('@sniptale/ui/product-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal')>()),
  ProductModal: MockProductModal,
  ProductModalBody: ({
    children,
    compact: _compact,
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { compact?: boolean }) => (
    <div data-testid="product-modal-body" {...props}>
      {children}
    </div>
  ),
  ProductModalFooter: ({
    children,
    compact: _compact,
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { compact?: boolean }) => (
    <div data-testid="product-modal-footer" {...props}>
      {children}
    </div>
  ),
  ProductModalHeader: ({
    compact: _compact,
    onClose,
    title,
  }: {
    compact?: boolean;
    onClose?: () => void;
    title: string;
  }) => (
    <header>
      <span>{title}</span>
      <button type="button" onClick={onClose}>
        close
      </button>
    </header>
  ),
}));

vi.mock('./fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./fields')>()),
  BorderPresetEditorFields: (props: unknown) => {
    fieldsPropsSpy(props);
    return <div data-testid="border-preset-editor-fields">fields</div>;
  },
}));

import { BorderPresetEditorContent } from './content';

type EditorState = BorderPresetEditorTestState;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState(overrides: Partial<EditorState> = {}): EditorState {
  return {
    ...createBaseState(),
    ...overrides,
  };
}

async function renderComponent(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(node);
  });
}

function createButtons() {
  const buttons = Array.from(container?.querySelectorAll('button') ?? []);

  return {
    cancelButton: buttons.find((button) => button.textContent?.includes('common.actions.cancel')),
    createButton: buttons.find((button) =>
      button.textContent?.includes('highlighter.editor.createButton')
    ),
    headerCloseButton: buttons.find((button) => button.textContent === 'close'),
    saveButton: buttons.find((button) => button.textContent?.includes('common.actions.save')),
  };
}

function expectSharedModalState(state: EditorState) {
  expect(fieldsPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({ state, tagAssignment: expect.any(Object) })
  );
  expect(modalPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      isOpen: true,
      maxHeight: '86vh',
      maxWidth: '94vw',
      scrollable: true,
      width: '720px',
    })
  );
  expect(modalPropsSpy.mock.calls[0]?.[0]).not.toHaveProperty('accent');

  expect(container?.querySelector('[data-testid="product-modal-body"]')?.className).toContain(
    'space-y-3'
  );
}

beforeEach(() => {
  fieldsPropsSpy.mockReset();
  modalPropsSpy.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

describe('BorderPresetEditorContent', () => {
  it('renders create-mode copy, passes state to fields, and disables save when invalid', async () => {
    const onClose = vi.fn();
    const state = createState({ hasBlockedProps: true, name: '  ' });

    await renderComponent(<BorderPresetEditorContent onClose={onClose} state={state} />);

    expect(container?.textContent).toContain('highlighter.editor.newTitle');
    expect(container?.textContent).toContain('highlighter.editor.createButton');
    expectSharedModalState(state);

    const { cancelButton, createButton } = createButtons();
    expect(createButton?.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      cancelButton?.click();
    });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('disables save when css validation reports an error', async () => {
    const state = createState({ cssError: 'shared.runtime.cssRecognitionFailed' });

    await renderComponent(<BorderPresetEditorContent onClose={vi.fn()} state={state} />);

    const { createButton } = createButtons();
    expect(createButton?.hasAttribute('disabled')).toBe(true);
  });

  it('disables and marks save busy while persistence is pending', async () => {
    await renderComponent(
      <BorderPresetEditorContent isSaving onClose={vi.fn()} state={createState()} />
    );

    const { createButton } = createButtons();
    expect(createButton?.hasAttribute('disabled')).toBe(true);
    expect(createButton?.getAttribute('aria-busy')).toBe('true');
  });
});

describe('BorderPresetEditorContent edit mode', () => {
  it('renders edit-mode copy and forwards save actions when the draft is valid', async () => {
    const onClose = vi.fn();
    const state = createState();

    await renderComponent(
      <BorderPresetEditorContent onClose={onClose} preset={createPreset()} state={state} />
    );

    expect(container?.textContent).toContain('highlighter.editor.editTitle');
    expect(container?.textContent).toContain('common.actions.save');

    const { headerCloseButton, saveButton } = createButtons();
    expect(saveButton?.hasAttribute('disabled')).toBe(false);

    await act(async () => {
      saveButton?.click();
      headerCloseButton?.click();
    });

    expect(state.handleSave).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders a reset button for customized system presets via the shared footer', async () => {
    const onReset = vi.fn();
    await renderComponent(
      <BorderPresetEditorContent
        onClose={vi.fn()}
        onReset={onReset}
        preset={{ ...createPreset(), customized: true, origin: 'system' }}
        state={createState()}
      />
    );
    const resetButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('highlighter.section.resetSystemPresetTitle')
    );
    expect(resetButton).toBeDefined();
    await act(async () => {
      resetButton?.click();
    });
    expect(onReset).toHaveBeenCalledOnce();
  });

  it('closes on Escape without consuming ordinary editor keys', async () => {
    const onClose = vi.fn();
    await renderComponent(
      <BorderPresetEditorContent onClose={onClose} preset={createPreset()} state={createState()} />
    );
    const modal = container?.querySelector<HTMLElement>('[data-testid="product-modal"]');
    if (!modal) throw new Error('Expected product modal');

    await act(async () => {
      modal.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      modal.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('moves focus inside the dialog, traps Tab, and restores the trigger on close', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const onClose = vi.fn();
    await renderComponent(
      <BorderPresetEditorContent onClose={onClose} preset={createPreset()} state={createState()} />
    );
    const modal = container?.querySelector<HTMLElement>('[data-testid="product-modal"]');
    const buttons = [
      ...(modal?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []),
    ];
    if (!modal || buttons.length < 2) throw new Error('Expected focusable product modal');

    expect(modal.contains(document.activeElement)).toBe(true);
    trigger.focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    trigger.focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }));
    });
    expect(document.activeElement).toBe(buttons.at(-1));

    buttons.at(-1)?.focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => {
      root?.render(null);
    });
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
