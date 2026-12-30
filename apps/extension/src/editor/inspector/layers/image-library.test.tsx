// @vitest-environment jsdom

import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  controller: { canvas: {}, source: {} },
  load: vi.fn(),
  readFile: vi.fn(),
  upload: vi.fn(),
  insertRaster: vi.fn(),
  folders: vi.fn(),
}));
vi.mock('../../../composition/library-preview/folders', () => ({
  usePickerFolders: mocks.folders,
}));
vi.mock('../../application/controller-context', () => ({
  useEditorController: () => mocks.controller,
}));
vi.mock('../../workflows/image-layer-library', () => ({
  listImageLayerLibrary: mocks.load,
  readImageLayerLibraryFile: mocks.readFile,
}));
vi.mock('../../document/file-actions', () => ({
  insertEditorImageFromFile: mocks.upload,
  insertEditorImageFromRasterBlob: mocks.insertRaster,
}));

import { ImageLayerLibrary } from './image-library';
import { LayerPanelFrame } from './frame';

const dashboard = {
  id: 'dashboard',
  kind: 'screenshot',
  title: 'Dashboard',
  searchText: 'dashboard work',
  detail: '120 × 80',
  version: '1',
};
const poster = {
  ...dashboard,
  id: 'poster',
  title: 'Poster.png',
  kind: 'image',
  searchText: 'poster',
};
const file = new File(['pixels'], dashboard.title, { type: 'image/png' });

let host: HTMLDivElement;
let root: Root;
const revoke = vi.fn();
const onClose = vi.fn();
const item = () => host.querySelector('[data-ui="editor.layers.image-library.item"]');
const insert = () =>
  host.querySelector<HTMLButtonElement>('[data-ui="editor.layers.image-library.insert"]')!;
const buttons = () => Array.from(host.querySelectorAll('button'));

async function mount() {
  await act(async () =>
    root.render(<ImageLayerLibrary onClose={onClose} restoreFocus={() => null} />)
  );
}

async function click(button: Element | null | undefined) {
  if (!(button instanceof HTMLButtonElement)) throw new Error('Missing library button');
  await act(async () => button.click());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:library');
      static revokeObjectURL = revoke;
    }
  );
  mocks.load.mockResolvedValue([dashboard, poster]);
  mocks.readFile.mockResolvedValue(file);
  mocks.upload.mockResolvedValue(true);
  mocks.insertRaster.mockResolvedValue(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('filters, opens and decodes a preview, and inserts the selected full-size image', async () => {
  await mount();
  expect(insert().disabled).toBe(true);
  await click(
    buttons().find((button) => button.textContent === 'editor.imageLayerLibrary.screenshot')
  );
  expect(item()?.textContent).toContain(dashboard.title);
  expect(host.textContent).not.toContain(poster.title);
  await click(item());
  expect(insert().disabled).toBe(false);
  const previewButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="editor.layers.image-library.open-preview"]'
  );
  expect(previewButton?.getAttribute('data-active')).toBe('false');
  expect(previewButton?.getAttribute('aria-label')).toBe(
    'editor.imageLayerLibrary.preview — Dashboard'
  );
  expect(previewButton?.className).not.toContain('px-0!');
  await click(previewButton);
  expect(insert().disabled).toBe(true);
  const image = host.querySelector<HTMLImageElement>(
    '[data-ui="editor.layers.image-library.preview-image"]'
  )!;
  expect(image.getAttribute('src')).toBe('blob:library');
  expect(mocks.insertRaster).not.toHaveBeenCalled();
  act(() => image.dispatchEvent(new Event('load')));
  expect(insert().disabled).toBe(false);
  await click(insert());
  expect(mocks.insertRaster).toHaveBeenCalledWith(
    mocks.controller,
    file,
    'Dashboard',
    expect.any(Function)
  );
  expect(onClose).toHaveBeenCalledOnce();
});

it('navigates through a parent without images and inserts only the confirmed nested version', async () => {
  const folder = { id: 'course', name: 'Course', parentId: null, tree: 'files', revision: '1' };
  mocks.folders.mockReturnValue({
    enabled: true,
    snapshot: {
      revision: '1',
      folders: [folder, { ...folder, parentId: 'course', id: 'slides', name: 'Слайды' }],
      placements: [
        { item: { kind: 'media', id: dashboard.id }, folderId: 'slides', revision: '1' },
      ],
      conflicts: [],
      pending: 0,
      incomplete: false,
    },
  });
  await mount();
  expect(item()?.textContent).toContain(poster.title);
  const scroll = () => host.querySelector<HTMLElement>('.review-detail-scroll')!;
  scroll().scrollTop = 42;
  scroll().dispatchEvent(new Event('scroll'));
  await click(buttons().find((button) => button.textContent === 'Course'));
  expect(scroll().scrollTop).toBe(0);
  expect(item()).toBeNull();
  await click(host.querySelector('button[aria-label="shared.libraryPicker.up"]'));
  expect(scroll().scrollTop).toBe(42);
  await click(buttons().find((button) => button.textContent === 'Course'));
  await click(buttons().find((button) => button.textContent === 'Слайды'));
  expect(item()?.textContent).toContain(dashboard.title);
  expect(insert().disabled).toBe(true);
  expect(mocks.readFile).not.toHaveBeenCalled();
  scroll().scrollTop = 125;
  scroll().dispatchEvent(new Event('scroll'));
  await click(host.querySelector('[data-ui="editor.layers.image-library.open-preview"]'));
  await click(host.querySelector('button[aria-label="editor.imageLayerLibrary.backToLibrary"]'));
  expect(document.activeElement).toBe(item());
  expect(scroll().scrollTop).toBe(125);
  expect(mocks.insertRaster).not.toHaveBeenCalled();
  await click(insert());
  expect(mocks.readFile).toHaveBeenLastCalledWith(dashboard, expect.any(AbortSignal));
  expect(mocks.insertRaster).toHaveBeenCalledOnce();
});

it('returns from a failed preview and keeps the library available after a failed insertion', async () => {
  await mount();
  await click(host.querySelector('[data-ui="editor.layers.image-library.open-preview"]'));
  const image = host.querySelector('[data-ui="editor.layers.image-library.preview-image"]')!;
  act(() => image.dispatchEvent(new Event('error')));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'editor.imageLayerLibrary.unavailable'
  );
  expect(insert().disabled).toBe(true);
  await click(host.querySelector('button[aria-label="editor.imageLayerLibrary.backToLibrary"]'));
  expect(revoke).toHaveBeenCalledWith('blob:library');
  mocks.readFile.mockRejectedValueOnce(new Error('missing asset'));
  await click(insert());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'editor.imageLayerLibrary.insertFailed'
  );
  expect(onClose).not.toHaveBeenCalled();
  await click(host.querySelector('button[aria-label="editor.imageLayerLibrary.backToLayers"]'));
  expect(onClose).toHaveBeenCalledOnce();
});

it('retries catalogue errors and supports the existing computer file path without library items', async () => {
  mocks.load.mockRejectedValueOnce(new Error('read failure')).mockResolvedValueOnce([]);
  await mount();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'editor.imageLayerLibrary.libraryFailed'
  );
  await click(buttons().find((button) => button.textContent === 'common.actions.retry'));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    'editor.imageLayerLibrary.empty'
  );
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(mocks.upload).toHaveBeenCalledWith(mocks.controller, file, expect.any(Function));
  expect(onClose).toHaveBeenCalledOnce();
});

it('drops a delayed library read when the controller has loaded a different source', async () => {
  const previous = mocks.controller.source;
  const { promise, resolve } = Promise.withResolvers<File>();
  mocks.readFile.mockReturnValueOnce(promise);
  await mount();
  await click(item());
  await click(insert());
  expect(insert().disabled).toBe(true);
  try {
    mocks.controller.source = {};
    await act(async () => resolve(file));
    expect(mocks.insertRaster).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    mocks.controller.source = previous;
  }
});

it('keeps the picker and its selection available when the controller declined insertion', async () => {
  mocks.insertRaster.mockResolvedValueOnce(false);
  await mount();
  await click(item());
  await click(insert());
  expect(onClose).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'editor.imageLayerLibrary.insertFailed'
  );
  expect(insert().disabled).toBe(false);
  await click(insert());
  expect(onClose).toHaveBeenCalledOnce();
});

it('opens and closes the library inside the expanded layer panel', async () => {
  const frame = createRef<HTMLDivElement>();
  const header = createRef<HTMLDivElement>();
  await act(async () =>
    root.render(
      <LayerPanelFrame
        autoNavigateSelectedLayer={false}
        expanded
        expandedHeight={180}
        fillContainer={false}
        frameRef={frame}
        headerRef={header}
        layerCount={1}
        onToggle={() => undefined}
        onToggleAutoNavigateSelectedLayer={() => undefined}
      >
        <div>Layer list</div>
      </LayerPanelFrame>
    )
  );
  const trigger = host.querySelector('[data-ui="editor.layers.add-image"]');
  await click(trigger);
  expect(frame.current?.querySelector('[role="dialog"]')).toBeTruthy();
  expect(header.current?.closest('[inert]')).toBeTruthy();
  expect(frame.current?.style.height).not.toBe('180px');
  await click(host.querySelector('button[aria-label="editor.imageLayerLibrary.backToLayers"]'));
  expect(frame.current?.querySelector('[role="dialog"]')).toBeNull();
  expect(header.current?.closest('[inert]')).toBeNull();
  expect(frame.current?.style.height).toBe('180px');
});
