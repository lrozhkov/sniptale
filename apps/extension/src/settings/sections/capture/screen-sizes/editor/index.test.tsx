// @vitest-environment jsdom

import { act, isValidElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserViewportPreset } from '../../../../../contracts/settings';

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  footer: vi.fn(),
  header: vi.fn(),
  modal: vi.fn(),
  resolveTitle: vi.fn(() => 'Preset title'),
  useState: vi.fn(),
}));

vi.mock('@sniptale/ui/product-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal')>()),
  ProductModal: (props: React.PropsWithChildren<Record<string, unknown>>) => {
    mocks.modal(props);
    return (
      <div
        role={typeof props['role'] === 'string' ? props['role'] : undefined}
        aria-labelledby={typeof props['labelledBy'] === 'string' ? props['labelledBy'] : undefined}
      >
        {props.children}
      </div>
    );
  },
  ProductModalHeader: (props: Record<string, unknown>) => {
    mocks.header(props);
    return <div>{props['title'] as ReactNode}</div>;
  },
}));
vi.mock('./helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  resolveViewportPresetEditorTitle: mocks.resolveTitle,
}));
vi.mock('./state', () => ({ useViewportPresetEditorState: mocks.useState }));
vi.mock('./views', () => ({
  ViewportPresetEditorContent: (props: Record<string, unknown>) => {
    mocks.content(props);
    return <div />;
  },
  ViewportPresetEditorFooter: (props: Record<string, unknown>) => {
    mocks.footer(props);
    return <div />;
  },
}));

import { ViewportPresetEditor } from '.';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  mocks.useState.mockReturnValue({
    form: {
      height: 720,
      label: 'Desktop',
      setHeight: vi.fn(),
      setLabel: vi.fn(),
      setTarget: vi.fn(),
      setWidth: vi.fn(),
      target: 'window',
      width: 1280,
    },
    handlers: { handleKeyDown: vi.fn(), handleSubmit: vi.fn() },
    status: { isDisabled: false, isSaving: false },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('wires edit mode through the modal, form, and footer role contracts', () => {
  const preset: UserViewportPreset = {
    enabled: true,
    height: 900,
    id: 'window-1',
    kind: 'user',
    name: 'Desktop',
    order: 0,
    target: 'window',
    width: 1440,
  };
  const onClose = vi.fn();
  const onSave = vi.fn();

  act(() =>
    root?.render(
      <ViewportPresetEditor isOpen onClose={onClose} onSave={onSave} preset={preset} isLoading />
    )
  );

  expect(mocks.useState).toHaveBeenCalledWith({
    isLoading: true,
    isOpen: true,
    onClose,
    onSave: expect.any(Function),
    preset,
  });
  expect(mocks.modal).toHaveBeenCalledWith(
    expect.objectContaining({ isOpen: true, width: '420px', labelledBy: expect.any(String) })
  );
  const labelledBy = mocks.modal.mock.lastCall?.[0]?.['labelledBy'] as string | undefined;
  expect(labelledBy).toBeTruthy();
  expect(mocks.header).toHaveBeenCalledWith(
    expect.objectContaining({ disabled: false, title: expect.anything() })
  );
  const headerTitle = mocks.header.mock.lastCall?.[0]?.['title'] as unknown;
  expect(isValidElement(headerTitle)).toBe(true);
  if (isValidElement<{ id?: string; children?: ReactNode }>(headerTitle)) {
    expect(headerTitle.props.id).toBe(labelledBy);
    expect(headerTitle.props.children).toBe('Preset title');
  }
  const dialog = container?.querySelector<HTMLElement>('[role="dialog"]');
  expect(dialog?.getAttribute('aria-labelledby')).toBe(labelledBy);
  expect(document.getElementById(labelledBy ?? '')?.textContent).toBe('Preset title');
  expect(mocks.content).toHaveBeenCalledWith(
    expect.objectContaining({ width: 1280, height: 720, isSystemPreset: false, saveFailed: false })
  );
  expect(mocks.footer).toHaveBeenCalledWith(expect.objectContaining({ preset }));
});

it('omits optional preset data in create mode and surfaces inline save errors', async () => {
  const onClose = vi.fn();
  const onSave = vi.fn().mockRejectedValueOnce(new Error('save failed'));
  act(() => root?.render(<ViewportPresetEditor isOpen onClose={onClose} onSave={onSave} />));

  expect(mocks.useState).toHaveBeenCalledWith({
    isLoading: false,
    isOpen: true,
    onClose,
    onSave: expect.any(Function),
  });
  expect(mocks.resolveTitle).toHaveBeenCalledWith(undefined);
  expect(mocks.footer.mock.calls.at(-1)?.[0]).not.toHaveProperty('preset');

  const wrappedOnSave = mocks.useState.mock.lastCall?.[0]?.onSave as
    | ((draft: { height: number; name: string; target: 'window'; width: number }) => Promise<void>)
    | undefined;
  await act(async () => {
    await expect(
      wrappedOnSave?.({ height: 720, name: 'Demo', target: 'window', width: 1280 })
    ).rejects.toThrow('save failed');
  });

  expect(onSave).toHaveBeenCalledWith({
    height: 720,
    name: 'Demo',
    target: 'window',
    width: 1280,
  });
  expect(mocks.content.mock.lastCall?.[0]).toMatchObject({ saveFailed: true });
});
