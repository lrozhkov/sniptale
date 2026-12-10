// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { translate } from '../../../../platform/i18n';

vi.mock('./borders', () => ({ HighlighterSection: () => <div>borders-owner</div> }));
vi.mock('./callouts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./callouts')>()),
  useCalloutPresetCatalogController: () => ({}),
  CalloutPresetCatalogSettings: () => <div>callouts-owner</div>,
}));
vi.mock('./numbering', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./numbering')>()),
  useStepBadgePresetCatalogController: () => ({}),
  StepBadgePresetCatalogSettings: () => <div>numbering-owner</div>,
}));
vi.mock('./tags', () => ({ AnnotationTemplateTagsSettings: () => <div>tags-owner</div> }));
import { AnnotationsSection } from '.';
import { SettingsPresetEditorDrawer } from './preset-editor-drawer';

it('renders only the selected annotation owner', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<AnnotationsSection view="numbering" />));
  expect(container.textContent).toContain('numbering-owner');
  expect(container.textContent).not.toContain('borders-owner');
  act(() => root.unmount());
});

it('defaults to borders and renders callouts independently', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<AnnotationsSection />));
  expect(container.textContent).toContain('borders-owner');
  act(() => root.render(<AnnotationsSection view="callouts" />));
  expect(container.textContent).toContain('callouts-owner');
  expect(container.textContent).not.toContain('numbering-owner');
  act(() => root.unmount());
});

it('renders the shared tag manager as an independent annotation tab', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<AnnotationsSection view="tags" />));
  expect(container.textContent).toContain('tags-owner');
  expect(container.textContent).not.toContain('borders-owner');
  act(() => root.unmount());
});

it('routes the tags tab through the shared view navigation contract', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const onViewChange = vi.fn();
  act(() => root.render(<AnnotationsSection view="borders" onViewChange={onViewChange} />));
  const tagsButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === translate('settings.navigation.views.tags')
  );
  act(() => tagsButton?.click());
  expect(onViewChange).toHaveBeenCalledWith('tags');
  act(() => root.unmount());
});

it('forwards plain preset content to the default right-edge drawer and closes on Escape', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onClose = vi.fn();
  try {
    act(() =>
      root.render(
        <SettingsPresetEditorDrawer title="Annotation preset" onClose={onClose}>
          <div data-ui="preset-body">Preview</div>
        </SettingsPresetEditorDrawer>
      )
    );
    const drawer = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(drawer?.classList.contains('sniptale-settings-drawer')).toBe(true);
    expect(drawer?.style.width).toBe('520px');
    expect(drawer?.querySelector('[data-ui="preset-body"]')?.textContent).toBe('Preview');
    expect(
      document.getElementById(drawer?.getAttribute('aria-labelledby') ?? '')?.textContent
    ).toBe('Annotation preset');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('keeps preset drawer sizing and guarded requestClose when saving or editing a dirty draft', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onClose = vi.fn();
  const render = (closeDisabled: boolean) =>
    act(() =>
      root.render(
        <SettingsPresetEditorDrawer
          title="Edit annotation"
          width="440px"
          dialogClassName="preset-drawer-custom"
          closeDisabled={closeDisabled}
          hasUnsavedChanges
          onClose={onClose}
        >
          {({ requestClose }) => (
            <button type="button" data-ui="preset-cancel" onClick={requestClose}>
              Cancel
            </button>
          )}
        </SettingsPresetEditorDrawer>
      )
    );
  try {
    render(true);
    const drawer = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(drawer?.style.width).toBe('440px');
    expect(drawer?.classList.contains('preset-drawer-custom')).toBe(true);
    expect(drawer?.querySelector<HTMLButtonElement>('.sniptale-modal-close')?.disabled).toBe(true);
    const cancel = () => {
      const button = drawer?.querySelector<HTMLButtonElement>('[data-ui="preset-cancel"]');
      if (!button) throw new Error('Missing preset cancel action');
      act(() => button.click());
    };
    cancel();
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();

    render(false);
    cancel();
    const confirmation = container.querySelector('[role="alertdialog"]');
    expect(confirmation).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    const keepEditing = confirmation?.querySelector<HTMLButtonElement>(
      '[data-discard-return="true"]'
    );
    if (!keepEditing) throw new Error('Missing keep-editing action');
    act(() => keepEditing.click());
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    cancel();
    const discard = container.querySelector<HTMLButtonElement>(
      '[role="alertdialog"] button:not([data-discard-return="true"])'
    );
    if (!discard) throw new Error('Missing discard action');
    act(() => discard.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
