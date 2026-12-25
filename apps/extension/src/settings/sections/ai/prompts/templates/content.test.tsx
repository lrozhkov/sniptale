// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translate } from '../../../../../platform/i18n';
import type { PromptTemplate } from '../../../../../contracts/settings';

const { confirmDialogPropsSpy, promptTemplateEditorPropsSpy } = vi.hoisted(() => ({
  confirmDialogPropsSpy: vi.fn(),
  promptTemplateEditorPropsSpy: vi.fn(),
}));

vi.mock('../../../../../features/prompt-templates/editor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/prompt-templates/editor')>()),
  PromptTemplateEditor: (props: {
    isOpen: boolean;
    isLoading: boolean;
    onClose: () => void;
    onSave: (name: string, content: string) => Promise<void>;
    submitError?: string | null;
    template?: { id: string; name: string; content: string };
  }) => {
    promptTemplateEditorPropsSpy(props);

    return props.isOpen ? (
      <div data-testid="template-editor">{props.template?.name ?? 'new'}</div>
    ) : null;
  },
}));

vi.mock('@sniptale/ui/product-feedback/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/confirm-dialog')>()),
  ProductConfirmDialog: (props: {
    cancelText: string;
    confirmText: string;
    isOpen: boolean;
    message: string;
    onCancel: () => void;
    onConfirm: () => Promise<void>;
    title: string;
  }) => {
    confirmDialogPropsSpy(props);

    if (!props.isOpen) {
      return null;
    }

    return (
      <div data-testid="confirm-dialog">
        <span>{props.title}</span>
        <span>{props.message}</span>
        <button onClick={() => void props.onConfirm()}>{props.confirmText}</button>
        <button onClick={props.onCancel}>{props.cancelText}</button>
      </div>
    );
  },
}));

import { TemplatesSectionContent } from './content';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createTemplate(overrides: Partial<PromptTemplate> = {}): PromptTemplate {
  return {
    id: overrides.id ?? 'template-1',
    name: overrides.name ?? 'Template 1',
    content: overrides.content ?? 'Template body',
    isDefault: overrides.isDefault ?? false,
    ...(overrides.customized === undefined ? {} : { customized: overrides.customized }),
    ...(overrides.lastUsedAt === undefined ? {} : { lastUsedAt: overrides.lastUsedAt }),
  };
}

function createProps(overrides: Partial<Parameters<typeof TemplatesSectionContent>[0]> = {}) {
  return {
    closeDeleteDialog: vi.fn(),
    closeTemplateEditor: vi.fn(),
    confirmDelete: vi.fn(async () => undefined),
    confirmState: { isOpen: false, template: null },
    handleEditTemplate: vi.fn(),
    handleSaveTemplate: vi.fn(async () => undefined),
    templateLifecycle: {
      move: vi.fn(async () => undefined),
      requestDelete: vi.fn(),
      restore: vi.fn(async () => undefined),
      setEnabled: vi.fn(async () => undefined),
    },
    isEditorOpen: false,
    status: { isLoading: false, isMutating: false, mutatingTemplateId: null, submitError: null },
    openNewTemplateEditor: vi.fn(),
    templates: [],
    ...(overrides.editingTemplate === undefined
      ? overrides
      : { ...overrides, editingTemplate: overrides.editingTemplate }),
  };
}

function renderSection(overrides: Partial<Parameters<typeof TemplatesSectionContent>[0]> = {}) {
  const props = createProps(overrides);

  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<TemplatesSectionContent {...props} />);
  });

  return props;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  confirmDialogPropsSpy.mockReset();
  promptTemplateEditorPropsSpy.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function verifyEmptyStateAndAddAction() {
  const props = renderSection();

  expect(container?.textContent).toContain(translate('templates.section.emptyTitle'));

  act(() => {
    container?.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      if (button.textContent?.includes(translate('templates.section.addButton'))) {
        button.click();
      }
    });
  });

  expect(props.openNewTemplateEditor).toHaveBeenCalledTimes(1);
}

function verifyTemplateRowActionsAndDialogs() {
  const systemTemplate = createTemplate({
    id: 'template-2',
    name: 'Template 2',
    isDefault: true,
    customized: true,
  });
  const userTemplate = createTemplate({ id: 'template-user', name: 'User template' });
  const props = renderSection({
    confirmState: { isOpen: true, template: userTemplate },
    editingTemplate: {
      id: systemTemplate.id,
      name: systemTemplate.name,
      content: systemTemplate.content,
    },
    isEditorOpen: true,
    templates: [systemTemplate, userTemplate],
  });
  act(() => {
    container
      ?.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate('settings.collection.actions.edit')}"]`
      )
      ?.click();
    container
      ?.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate('settings.collection.actions.disable')}"]`
      )
      ?.click();
  });
  const commands = container?.querySelectorAll<HTMLButtonElement>('[aria-haspopup="menu"]');
  for (const [index, command] of ['reset', 'delete'].entries()) {
    act(() => commands?.[index]?.click());
    const item = container?.querySelector<HTMLButtonElement>(
      `[data-ui="settings.collection.${command}"]`
    );
    expect(item?.textContent).toBe(
      translate(
        command === 'reset'
          ? 'templates.section.restoreAction'
          : 'settings.collection.actions.delete'
      )
    );
    act(() => item?.click());
  }
  act(() => {
    container?.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      if (button.textContent === translate('common.actions.delete')) {
        button.click();
      }
      if (button.textContent === translate('common.actions.cancel')) {
        button.click();
      }
    });
  });

  expect(props.handleEditTemplate).toHaveBeenCalledWith(systemTemplate);
  expect(props.templateLifecycle.requestDelete).toHaveBeenCalledWith(userTemplate);
  expect(props.templateLifecycle.restore).toHaveBeenCalledWith(systemTemplate.id);
  expect(props.templateLifecycle.setEnabled).toHaveBeenCalledWith(systemTemplate.id, false);
  expect(container?.textContent).not.toContain(translate('settings.collection.defaultBadge'));
  expect(container?.textContent).not.toContain(translate('settings.collection.builtInBadge'));
  expect(props.confirmDelete).toHaveBeenCalledTimes(1);
  expect(props.closeDeleteDialog).toHaveBeenCalledTimes(1);
  expect(promptTemplateEditorPropsSpy).toHaveBeenLastCalledWith(
    expect.objectContaining({
      isOpen: true,
      renderContainer: expect.any(Function),
      template: expect.objectContaining({ id: systemTemplate.id }),
    })
  );
  expect(confirmDialogPropsSpy).toHaveBeenLastCalledWith(
    expect.objectContaining({
      isOpen: true,
      title: translate('templates.section.deleteCustomTitle'),
    })
  );
}

function verifyTemplatesLoadingStateDelay() {
  renderSection({
    status: { isLoading: true, isMutating: false, mutatingTemplateId: null, submitError: null },
  });
  expect(container?.querySelector('[data-testid="settings-card-loading"]')).toBeTruthy();
  expect(container?.textContent).not.toContain(translate('templates.section.emptyTitle'));
}

function verifyTemplatesStayVisibleWhileMutating() {
  renderSection({
    status: {
      isLoading: false,
      isMutating: true,
      mutatingTemplateId: 'template-1',
      submitError: null,
    },
    templates: [createTemplate()],
  });
  expect(container?.textContent).toContain('Template 1');
  expect(container?.querySelector('[data-testid="settings-card-loading"]')).toBeFalsy();
}

function verifyOnlyMutatingTemplateRowIsBusy() {
  renderSection({
    status: {
      isLoading: false,
      isMutating: true,
      mutatingTemplateId: 'template-1',
      submitError: null,
    },
    templates: [
      createTemplate({ id: 'template-1', name: 'Template 1' }),
      createTemplate({ id: 'template-2', name: 'Template 2' }),
    ],
  });
  expect(
    container?.querySelector('[data-settings-collection-item="template-1"]')?.className
  ).toContain('cursor-wait');
  expect(
    container?.querySelector('[data-settings-collection-item="template-2"]')?.className
  ).not.toContain('cursor-wait');
  expect(
    container?.querySelector<HTMLButtonElement>(
      '[data-settings-collection-item="template-2"] button[role="switch"]'
    )?.disabled
  ).toBe(false);
}

function verifyTemplatesLoadErrorShowsAlertInsteadOfEmptyState() {
  renderSection({
    status: {
      isLoading: false,
      isMutating: false,
      mutatingTemplateId: null,
      submitError: 'Failed to load templates',
    },
    templates: [],
  });

  expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
    'Failed to load templates'
  );
  expect(container?.textContent).not.toContain(translate('templates.section.emptyTitle'));
}

function runTemplatesSectionContentSuite() {
  it('renders the empty templates state and opens the add flow', verifyEmptyStateAndAddAction);
  it(
    'renders a collection error alert instead of empty state when loading fails',
    verifyTemplatesLoadErrorShowsAlertInsteadOfEmptyState
  );
  it('delays the card loading placeholder while templates load', verifyTemplatesLoadingStateDelay);
  it(
    'keeps template rows mounted while a mutation is saving',
    verifyTemplatesStayVisibleWhileMutating
  );
  it('marks only the template being updated as busy', verifyOnlyMutatingTemplateRowIsBusy);
  it(
    'routes row actions, hover updates, editor props, and delete dialog events',
    verifyTemplateRowActionsAndDialogs
  );
  it('wraps the template editor in a SettingsEditorDialog right-edge drawer with dirty guard', () => {
    renderSection({ isEditorOpen: true });
    const renderContainer = promptTemplateEditorPropsSpy.mock.lastCall?.[0]?.renderContainer as
      | ((props: {
          children: React.ReactNode;
          closeTitle: string;
          footer: (args: { requestClose: () => void }) => React.ReactNode;
          hasUnsavedChanges: boolean;
          isLoading: boolean;
          onClose: () => void;
          onKeyDown: () => void;
          title: string;
        }) => React.ReactNode)
      | undefined;
    expect(renderContainer).toBeTypeOf('function');

    const onClose = vi.fn();
    const drawerHost = document.createElement('div');
    document.body.appendChild(drawerHost);
    const drawerRoot = createRoot(drawerHost);
    act(() => {
      drawerRoot.render(
        renderContainer!({
          children: <div>editor-body</div>,
          closeTitle: 'Close',
          footer: ({ requestClose }) => (
            <button type="button" onClick={requestClose}>
              Cancel
            </button>
          ),
          hasUnsavedChanges: true,
          isLoading: false,
          onClose,
          onKeyDown: vi.fn(),
          title: 'Edit template',
        })
      );
    });

    expect(drawerHost.querySelector('.sniptale-settings-editor-dialog')).not.toBeNull();
    act(() => {
      drawerHost.querySelector<HTMLButtonElement>('button')?.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(
      drawerHost.querySelector('[data-ui="settings.editor-dialog.discard-confirm"]')
    ).not.toBeNull();

    act(() => {
      drawerRoot.unmount();
    });
    drawerHost.remove();
  });
}

describe('TemplatesSectionContent', runTemplatesSectionContentSuite);
