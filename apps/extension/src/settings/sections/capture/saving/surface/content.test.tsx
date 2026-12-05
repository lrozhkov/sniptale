// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { downloadsPropsSpy, editorModalPropsSpy, listPropsSpy } = vi.hoisted(() => ({
  downloadsPropsSpy: vi.fn(),
  editorModalPropsSpy: vi.fn(),
  listPropsSpy: vi.fn(),
}));

vi.mock('./cards', () => ({
  DownloadPresetRows: (props: unknown) => {
    downloadsPropsSpy(props);
    return <div data-testid="download-rows" />;
  },
}));

vi.mock('../editor-modal', () => ({
  SavePresetEditorModal: (props: unknown) => {
    editorModalPropsSpy(props);
    return <div data-testid="preset-editor-modal" />;
  },
}));

vi.mock('./list/root', () => ({
  PresetsList: (props: unknown) => {
    listPropsSpy(props);
    return <div data-testid="presets-list" />;
  },
}));

import { SavePresetsSectionContent } from './content';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProps(
  overrides: Partial<Parameters<typeof SavePresetsSectionContent>[0]> = {}
): Parameters<typeof SavePresetsSectionContent>[0] {
  return {
    closeDeleteDialog: vi.fn(),
    closeEditor: vi.fn(),
    confirmDelete: null,
    confirmDeletePreset: vi.fn(async () => undefined),
    defaultExportPresetId: null,
    defaultImagePresetId: null,
    defaultVideoPresetId: null,
    handleDefaultExportChange: vi.fn(async () => undefined),
    handleDefaultImageChange: vi.fn(async () => undefined),
    handleDefaultVideoChange: vi.fn(async () => undefined),
    handleDeletePreset: vi.fn(),
    handleSavePreset: vi.fn(async () => undefined),
    handleTogglePresetEnabled: vi.fn(async () => undefined),
    isEditorOpen: false,
    isLoading: false,
    onMoveBefore: vi.fn(async () => undefined),
    openEditor: vi.fn(),
    presetOptions: [],
    presets: [],
    view: 'files',
    ...overrides,
  };
}

function renderSection(props: Parameters<typeof SavePresetsSectionContent>[0]) {
  act(() => root?.render(<SavePresetsSectionContent {...props} />));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  downloadsPropsSpy.mockReset();
  editorModalPropsSpy.mockReset();
  listPropsSpy.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('shows only folder templates and forwards their controller actions', () => {
  const props = createProps({ view: 'templates' });
  renderSection(props);

  expect(container?.querySelector('[data-testid="download-rows"]')).toBeNull();
  expect(container?.querySelector('[data-testid="presets-list"]')).toBeTruthy();
  expect(listPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      onEdit: props.openEditor,
      onMoveBefore: props.onMoveBefore,
      onSavePreset: props.handleSavePreset,
    })
  );
});

it('shows only compact file download controls on the files subpage', () => {
  const props = createProps({ view: 'files', defaultImagePresetId: 'images' });
  renderSection(props);

  expect(container?.querySelector('[data-testid="download-rows"]')).toBeTruthy();
  expect(container?.querySelector('[data-testid="presets-list"]')).toBeNull();
  expect(container?.firstElementChild?.className).toContain('max-w-[720px]');
  expect(downloadsPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultImagePresetId: 'images',
      onDefaultImageChange: props.handleDefaultImageChange,
    })
  );
  expect(container?.querySelector('[data-testid="preset-editor-modal"]')).toBeNull();
});

it('wires quick folder creation from files subpage to the editor modal', async () => {
  const openEditorForDefaultField = vi.fn();
  const props = createProps({
    view: 'files',
    openEditorForDefaultField,
    isEditorOpen: false,
  });
  renderSection(props);

  const initialDownloadsProps = downloadsPropsSpy.mock.calls.at(-1)?.[0] as {
    isEditorOpen?: boolean;
    onAddPresetForField?: (field: 'defaultImagePresetId') => void;
  };
  expect(initialDownloadsProps.isEditorOpen).toBe(false);
  expect(initialDownloadsProps.onAddPresetForField).toBe(openEditorForDefaultField);
  expect(container?.querySelector('[data-testid="preset-editor-modal"]')).toBeNull();

  initialDownloadsProps.onAddPresetForField?.('defaultImagePresetId');
  expect(openEditorForDefaultField).toHaveBeenCalledWith('defaultImagePresetId');

  renderSection({ ...props, isEditorOpen: true });

  const openDownloadsProps = downloadsPropsSpy.mock.calls.at(-1)?.[0] as {
    isEditorOpen?: boolean;
  };
  expect(openDownloadsProps.isEditorOpen).toBe(true);
  expect(container?.querySelector('[data-testid="preset-editor-modal"]')).toBeTruthy();

  const modalProps = editorModalPropsSpy.mock.calls.at(-1)?.[0] as {
    onClose: () => void;
    onSave: (name: string, path: string, enabled: boolean) => Promise<void>;
    preset?: unknown;
  };
  expect('preset' in modalProps).toBe(false);
  expect(modalProps.onClose).toBe(props.closeEditor);
  expect(modalProps.onSave).toBe(props.handleSavePreset);

  await modalProps.onSave('Screenshots', 'Sniptale/Screenshots', true);
  expect(props.handleSavePreset).toHaveBeenCalledWith('Screenshots', 'Sniptale/Screenshots', true);
  modalProps.onClose();
  expect(props.closeEditor).toHaveBeenCalledTimes(1);
});

it('forwards editingPreset to SavePresetEditorModal when editing on the files subpage', () => {
  const editingPreset = {
    id: 'preset-images',
    name: 'Images',
    path: 'Sniptale/Images',
    enabled: true,
    order: 0,
  };
  const props = createProps({
    view: 'files',
    isEditorOpen: true,
    editingPreset,
  });
  renderSection(props);

  expect(container?.querySelector('[data-testid="preset-editor-modal"]')).toBeTruthy();
  expect(editorModalPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      onClose: props.closeEditor,
      onSave: props.handleSavePreset,
      preset: editingPreset,
    })
  );
});
