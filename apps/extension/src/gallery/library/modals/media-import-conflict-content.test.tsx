// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { modalFramePropsMock, productSelectPropsMock } = vi.hoisted(() => ({
  modalFramePropsMock: vi.fn(),
  productSelectPropsMock: vi.fn(),
}));

vi.mock('@sniptale/ui/product-form-controls', () => ({
  ProductSelect: (props: {
    disabled?: boolean;
    onChange: (value: 'duplicate') => void;
    options: Array<{ value: string }>;
    value: string;
  }) => {
    productSelectPropsMock(props);
    return (
      <button
        type="button"
        data-ui="test.media-conflict-select"
        disabled={props.disabled}
        onClick={() => props.onChange('duplicate')}
      >
        {props.value}
      </button>
    );
  },
}));

vi.mock('./frame', () => ({
  GalleryModalFrame: (props: {
    children: React.ReactNode;
    closeDisabled?: boolean;
    onClose: () => void;
    title: string;
  }) => {
    modalFramePropsMock(props);
    return (
      <div data-ui="test.modal-frame" data-close-disabled={props.closeDisabled ? 'true' : 'false'}>
        <div>{props.title}</div>
        {props.children}
      </div>
    );
  },
}));

import { MediaImportConflictModalContent } from './media-import-conflict-content';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('shows exact matches and confirms the selected local-file conflict strategy', () => {
  const onImport = vi.fn();
  act(() => {
    root.render(
      <MediaImportConflictModalContent
        conflicts={[{ filename: 'capture.png', size: 1024 }]}
        fileCount={3}
        onClose={vi.fn()}
        onImport={onImport}
      />
    );
  });

  expect(container.textContent).toContain('capture.png');
  expect(container.textContent).toContain('3');
  expect(productSelectPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      options: expect.arrayContaining([
        expect.objectContaining({ value: 'skip' }),
        expect.objectContaining({ value: 'duplicate' }),
      ]),
      value: 'skip',
    })
  );

  act(() => {
    container
      .querySelector('[data-ui="test.media-conflict-select"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const continueButton = Array.from(container.querySelectorAll('button')).at(-1);
  act(() => continueButton?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

  expect(onImport).toHaveBeenCalledWith('duplicate');
});

it('locks duplicate submission, strategy selection, and dismissal while async conflict inspection runs', async () => {
  let resolveImport: (() => void) | undefined;
  const onClose = vi.fn();
  const onImport = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveImport = resolve;
      })
  );

  act(() => {
    root.render(
      <MediaImportConflictModalContent
        conflicts={[{ filename: 'capture.png', size: 1024 }]}
        fileCount={2}
        onClose={onClose}
        onImport={onImport}
      />
    );
  });

  const selectButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="test.media-conflict-select"]'
  )!;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
  const cancelButton = buttons.at(-2)!;
  const continueButton = buttons.at(-1)!;

  act(() => {
    continueButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    continueButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(onImport).toHaveBeenCalledTimes(1);
  expect(onImport).toHaveBeenCalledWith('skip');
  expect(
    container.querySelector('[data-ui="test.modal-frame"]')?.getAttribute('data-close-disabled')
  ).toBe('true');
  expect(selectButton.disabled).toBe(true);
  expect(cancelButton.disabled).toBe(true);
  expect(continueButton.disabled).toBe(true);
  expect(continueButton.querySelector('svg.animate-spin')).not.toBeNull();

  act(() => {
    cancelButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const latestFrameProps = modalFramePropsMock.mock.calls.at(-1)?.[0] as
      | { onClose: () => void }
      | undefined;
    latestFrameProps?.onClose();
  });
  expect(onClose).not.toHaveBeenCalled();

  await act(async () => {
    resolveImport?.();
    await Promise.resolve();
  });

  expect(
    container.querySelector('[data-ui="test.modal-frame"]')?.getAttribute('data-close-disabled')
  ).toBe('false');
  expect(selectButton.disabled).toBe(false);
  expect(cancelButton.disabled).toBe(false);
  expect(continueButton.disabled).toBe(false);
  expect(continueButton.querySelector('svg.animate-spin')).toBeNull();

  act(() => {
    cancelButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(onClose).toHaveBeenCalledTimes(1);
});
