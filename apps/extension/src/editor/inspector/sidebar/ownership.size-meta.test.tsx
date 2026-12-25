// @vitest-environment jsdom

import {
  editorFixtureMessages,
  prepareEditorTranslations,
} from '../../testing/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: vi.fn(async (locale: Parameters<typeof editorFixtureMessages>[0]) =>
    editorFixtureMessages(locale)
  ),
}));

beforeAll(async () => {
  await prepareEditorTranslations('en');
});

import { act } from 'react';
import { beforeAll, expect, it, vi } from 'vitest';
import { translate } from '../../../platform/i18n';
import {
  cleanupDom,
  createControllerMock,
  flushAsyncWork,
  renderWithController,
  resetEditorStore,
} from '../../../../../../tooling/test/harness/editor/ownership/helpers';

vi.mock('../../persistence/ui-state/technical-data', () => ({
  loadEditorTechnicalDataPreference: vi.fn().mockResolvedValue({ kinds: [], layout: 'column' }),
  saveEditorTechnicalDataPreference: vi.fn().mockResolvedValue(undefined),
}));

async function renderSidebarForInspector(
  controller: ReturnType<typeof createControllerMock>,
  state: Parameters<typeof resetEditorStore>[0]
) {
  const { EditorInspectorSidebar } = await import('.');

  resetEditorStore(state);
  renderWithController(<EditorInspectorSidebar hasImage />, controller);
  await flushAsyncWork();
}

function getButtonWithText(text: string) {
  return Array.from(document.querySelectorAll('button')).find((button) =>
    button.textContent?.includes(text)
  );
}

function getDisabledButtonWithText(text: string) {
  return Array.from(document.querySelectorAll('button')).find(
    (button) => button.disabled && button.textContent?.includes(text)
  );
}

async function clickOptionalButton(button: HTMLButtonElement | undefined) {
  await act(async () => {
    button?.click();
  });
}

async function expectImageSizeInspectorUsesController(
  controller: ReturnType<typeof createControllerMock>
) {
  await renderSidebarForInspector(controller, { cropReady: false, inspector: 'image-size' });

  const applyImageSizeButton = getDisabledButtonWithText(
    translate('editor.compact.applyImageSize')
  );
  await clickOptionalButton(applyImageSizeButton);

  expect(document.body.textContent).toContain(translate('editor.compact.imageSize'));
  expect(document.body.textContent).not.toContain(translate('editor.compact.cropCanvas'));
  expect(document.querySelector('[data-section="image-size"]')).not.toBeNull();
  expect(document.querySelector('[data-section="browser-frame"]')).toBeNull();
  expect(document.querySelector('[data-section="meta"]')).toBeNull();
  expect(applyImageSizeButton?.hasAttribute('disabled')).toBe(true);
  expect(controller.resizeCanvas).not.toHaveBeenCalled();
}

async function expectCanvasSizeInspectorUsesController(
  controller: ReturnType<typeof createControllerMock>
) {
  cleanupDom();
  await renderSidebarForInspector(controller, { cropReady: false, inspector: 'canvas-size' });

  const applyCanvasSizeButton = getDisabledButtonWithText(
    translate('editor.compact.applyCropCanvas')
  );
  await clickOptionalButton(applyCanvasSizeButton);

  expect(applyCanvasSizeButton?.hasAttribute('disabled')).toBe(true);
  expect(
    document.querySelector(`section[aria-label="${translate('editor.compact.cropCanvas')}"]`)
  ).not.toBeNull();
  expect(document.querySelector('[data-section="canvas-size"]')).not.toBeNull();
  expect(document.querySelector('[data-section="image-size"]')).toBeNull();
  expect(document.querySelector('[data-section="browser-frame"]')).toBeNull();
  expect(controller.resizeCanvas).not.toHaveBeenCalled();
}

async function expectMetaInspectorUsesController(
  controller: ReturnType<typeof createControllerMock>
) {
  cleanupDom();
  await renderSidebarForInspector(controller, { activeTool: 'select', inspector: 'meta' });

  const technicalDataOptions = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-ui^="editor.technical-data.field-"]')
  );
  const insertTechnicalDataButton = getButtonWithText(
    translate('editor.compact.technicalDataInsert')
  );

  expect(insertTechnicalDataButton?.className).toContain(
    'border-[color:var(--sniptale-color-border-soft)]'
  );
  expect(insertTechnicalDataButton?.className).toContain('text-[12px]');

  await act(async () => {
    technicalDataOptions[2]?.click();
    technicalDataOptions[1]?.click();
    technicalDataOptions[0]?.click();
  });
  await act(async () => {
    insertTechnicalDataButton?.click();
  });

  expect(controller.insertTechnicalData).toHaveBeenCalledWith(['url', 'date', 'browser'], 'column');
}

it('renders size and meta inspectors through the same provider-owned controller', async () => {
  const controller = createControllerMock();

  await expectImageSizeInspectorUsesController(controller);
  await expectCanvasSizeInspectorUsesController(controller);
  await expectMetaInspectorUsesController(controller);
}, 30000);
