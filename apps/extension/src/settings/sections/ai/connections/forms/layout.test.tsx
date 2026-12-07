// @vitest-environment jsdom

import { act, isValidElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translate } from '../../../../../platform/i18n';

const { actionButtonPropsSpy, modalHeaderPropsSpy, modalPropsSpy } = vi.hoisted(() => ({
  actionButtonPropsSpy: vi.fn(),
  modalHeaderPropsSpy: vi.fn(),
  modalPropsSpy: vi.fn(),
}));

vi.mock('@sniptale/ui/product-modal/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal/actions')>()),
  ProductActionButton: (
    props: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: string }
  ) => {
    actionButtonPropsSpy(props);
    return (
      <button type={props.type} disabled={props.disabled} onClick={props.onClick}>
        {props.children}
      </button>
    );
  },
}));

vi.mock('@sniptale/ui/product-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal')>()),
  ProductModal: (
    props: React.HTMLAttributes<HTMLDivElement> & {
      children: ReactNode;
      labelledBy?: string;
      role?: string;
    }
  ) => {
    modalPropsSpy(props);
    return (
      <div
        data-testid="modal"
        role={props.role}
        aria-labelledby={props.labelledBy}
        tabIndex={0}
        onKeyDown={props.onKeyDown}
      >
        {props.children}
      </div>
    );
  },
  ProductModalFooter: (props: { children: ReactNode }) => <div>{props.children}</div>,
  ProductModalHeader: (props: { title: ReactNode; onClose: () => void }) => {
    modalHeaderPropsSpy(props);
    return <div>{props.title}</div>;
  },
}));

import { AiProvidersFormModalLayout } from './layout';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderLayout(overrides: Partial<Parameters<typeof AiProvidersFormModalLayout>[0]> = {}) {
  const props = {
    children: <div data-testid="child">Child</div>,
    isEditing: false,
    isSaving: false,
    mode: 'provider' as const,
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    ...overrides,
  };

  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<AiProvidersFormModalLayout {...props} />);
  });

  return props;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  actionButtonPropsSpy.mockReset();
  modalHeaderPropsSpy.mockReset();
  modalPropsSpy.mockReset();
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

function expectAccessibleHeaderTitle(expectedTitle: string) {
  expect(modalPropsSpy).toHaveBeenLastCalledWith(
    expect.objectContaining({ labelledBy: expect.any(String) })
  );
  const labelledBy = modalPropsSpy.mock.lastCall?.[0]?.labelledBy as string | undefined;
  expect(labelledBy).toBeTruthy();
  expect(modalHeaderPropsSpy).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: expect.anything() })
  );
  const headerTitle = modalHeaderPropsSpy.mock.lastCall?.[0]?.title as unknown;
  expect(isValidElement(headerTitle)).toBe(true);
  if (isValidElement<{ id?: string; children?: ReactNode }>(headerTitle)) {
    expect(headerTitle.props.id).toBe(labelledBy);
    expect(headerTitle.props.children).toBe(expectedTitle);
  }
  const modal = container?.querySelector<HTMLElement>('[data-testid="modal"]');
  expect(modal?.getAttribute('aria-labelledby')).toBe(labelledBy);
  expect(document.getElementById(labelledBy ?? '')?.textContent).toBe(expectedTitle);
}

function verifyProviderCreateLayout() {
  const props = renderLayout();

  act(() => {
    container?.querySelectorAll<HTMLButtonElement>('button').forEach((button) => button.click());
  });

  expect(container?.querySelector('[data-testid="child"]')).toBeTruthy();
  expectAccessibleHeaderTitle(translate('settings.aiProviders.providerModalNewTitle'));
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(props.onSubmit).toHaveBeenCalledTimes(1);
  expect(container?.textContent).toContain(translate('common.actions.add'));
  expect(actionButtonPropsSpy).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ tone: 'secondary' })
  );
  expect(actionButtonPropsSpy).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ tone: 'primary', type: 'submit' })
  );
  expect(actionButtonPropsSpy.mock.calls[1]?.[0]).toHaveProperty('compact', true);
}

function verifyModelEditSavingLayout() {
  const onClose = vi.fn();
  renderLayout({
    isEditing: true,
    isSaving: true,
    mode: 'model',
    onClose,
  });

  act(() => {
    container
      ?.querySelector<HTMLElement>('[data-testid="modal"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });

  expectAccessibleHeaderTitle(translate('settings.aiProviders.modelModalEditTitle'));
  expect(onClose).not.toHaveBeenCalled();
  expect(container?.textContent).toContain(`${translate('common.states.saving')}...`);

  renderLayout({
    isEditing: true,
    isSaving: false,
    mode: 'model',
    onClose,
  });

  act(() => {
    container
      ?.querySelector<HTMLElement>('[data-testid="modal"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });

  expect(onClose).toHaveBeenCalledTimes(1);
}

function runAiProvidersFormModalLayoutSuite() {
  it(
    'renders provider-create copy and wires cancel and submit actions',
    verifyProviderCreateLayout
  );
  it(
    'blocks Escape while model-edit is saving and allows it after saving',
    verifyModelEditSavingLayout
  );
}

describe('AiProvidersFormModalLayout', runAiProvidersFormModalLayoutSuite);

it('keeps the provider form open during a pending save', () => {
  const onClose = vi.fn();
  renderLayout({ isSaving: true, onClose });
  const modal = container?.querySelector('[data-testid="modal"]');

  act(() => {
    modal?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    modalPropsSpy.mock.lastCall?.[0].onClose();
  });
  expect(onClose).not.toHaveBeenCalled();

  renderLayout({ isSaving: false, onClose });
  act(() => {
    modal?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps the form open when an inner choice has already handled Escape', () => {
  const props = renderLayout({
    children: <button onKeyDown={(event) => event.preventDefault()}>Inner choice</button>,
  });
  act(() => {
    container!
      .querySelector('button')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
  });
  expect(props.onClose).not.toHaveBeenCalled();
});
