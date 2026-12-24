// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => {
  const ReactModule = await import('react');
  const actual = await importOriginal<typeof import('@sniptale/ui/product-form-controls')>();
  return {
    ...actual,
    ProductTextarea: ReactModule.forwardRef<
      HTMLTextAreaElement,
      React.TextareaHTMLAttributes<HTMLTextAreaElement>
    >(function ProductTextarea(props, ref) {
      return <textarea ref={ref} {...props} />;
    }),
  };
});

import { translate } from '../../../../../platform/i18n';
import { AIProvidersPromptCard } from './prompt-card';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderUi(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(node);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
});

it('renders prompt save failures inline and disables the save button while a prompt is saving', async () => {
  await renderUi(
    <AIProvidersPromptCard
      prompt={{
        status: {
          canReset: true,
          isDirty: false,
          isSaving: true,
          saveError: 'Prompt save failed',
        },
        value: 'Global prompt',
        textareaRef: { current: null },
        setValue: vi.fn(),
        handleReset: vi.fn().mockResolvedValue(undefined),
        handleSave: vi.fn().mockResolvedValue(undefined),
        handleResizeStart: vi.fn(),
      }}
      descriptionKey="settings.aiProviders.globalPromptDescription"
      titleKey="settings.aiProviders.globalPromptTitle"
    />
  );

  expect(container?.querySelector('[role="alert"]')?.textContent).toContain('Prompt save failed');
  expect(container?.querySelector('textarea')?.disabled).toBe(true);
  const saveButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes(translate('common.states.saving'))
  );
  expect(saveButton?.disabled).toBe(true);
});

it('forwards prompt edits, reset, and save requests using SettingsDraftTextarea', async () => {
  const setValue = vi.fn();
  const handleSave = vi.fn().mockResolvedValue(undefined);
  const handleReset = vi.fn().mockResolvedValue(undefined);
  await renderUi(
    <AIProvidersPromptCard
      prompt={{
        status: { canReset: true, isDirty: true, isSaving: false, saveError: null },
        value: 'Initial',
        textareaRef: { current: null },
        setValue,
        handleReset,
        handleSave,
        handleResizeStart: vi.fn(),
      }}
      descriptionKey="settings.aiProviders.globalPromptDescription"
      titleKey="settings.aiProviders.globalPromptTitle"
    />
  );
  const textarea = container?.querySelector('textarea');
  expect(textarea?.rows).toBe(5);
  expect(container?.querySelector('.settings-draft-textarea')).not.toBeNull();
  expect(container?.querySelector('.cursor-ns-resize')).toBeNull();
  act(() => {
    if (textarea) {
      textarea.value = 'Changed';
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    const resetButton = buttons.find((button) =>
      button.textContent?.includes(translate('settings.aiProviders.globalPromptResetButton'))
    );
    expect(resetButton).not.toBeUndefined();
    resetButton?.click();
    buttons.find((button) => button.textContent === translate('common.actions.save'))?.click();
  });
  expect(handleReset).toHaveBeenCalledOnce();
  expect(handleSave).toHaveBeenCalledOnce();
});

it('shows the generated scenario protocol separately from editable guidance', async () => {
  const prompt = {
    status: { canReset: false, isDirty: false, isSaving: false, saveError: null },
    value: 'Keep explanations short.',
    textareaRef: { current: null },
    setValue: vi.fn(),
    handleReset: vi.fn(),
    handleSave: vi.fn(),
    handleResizeStart: vi.fn(),
  };
  await renderUi(
    <AIProvidersPromptCard
      titleKey="settings.aiProviders.scenarioEditorPromptTitle"
      descriptionKey="settings.aiProviders.scenarioEditorPromptDescription"
      prompt={prompt}
    />
  );
  const preview = container!.querySelector<HTMLTextAreaElement>('textarea[readonly]');
  const disclosure = preview?.closest('details');
  const saveButton = Array.from(container!.querySelectorAll('button')).find((button) =>
    button.textContent?.includes(translate('common.actions.save'))
  );
  expect(preview?.value).toContain('Keep explanations short.');
  expect(preview?.value).toContain('replaceStructure');
  expect(preview?.value).toContain('setStepTitle');
  expect(disclosure?.open).toBe(false);
  expect(
    saveButton && disclosure
      ? Boolean(saveButton.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING)
      : false
  ).toBe(true);
  expect(container!.querySelectorAll('textarea:not([readonly])')).toHaveLength(1);
});

it('clears editable prompt text through the existing change callback and retains field focus', async () => {
  const setValue = vi.fn();
  await renderUi(
    <CommandPressScope value={true}>
      <AIProvidersPromptCard
        prompt={{
          status: { canReset: false, isDirty: true, isSaving: false, saveError: null },
          value: 'Ordinary prompt text',
          textareaRef: { current: null },
          setValue,
          handleReset: vi.fn().mockResolvedValue(undefined),
          handleSave: vi.fn().mockResolvedValue(undefined),
          handleResizeStart: vi.fn(),
        }}
        descriptionKey="settings.aiProviders.globalPromptDescription"
        titleKey="settings.aiProviders.globalPromptTitle"
      />
    </CommandPressScope>
  );
  const textarea = container!.querySelector('textarea')!;
  await act(async () =>
    container!.querySelector<HTMLButtonElement>('.sniptale-field-clear')!.click()
  );
  expect(setValue).toHaveBeenCalledWith('');
  expect(document.activeElement).toBe(textarea);
});
