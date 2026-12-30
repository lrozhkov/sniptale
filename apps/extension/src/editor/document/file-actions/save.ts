import { createFilenameSession, createOutputFilename } from '../../../workflows/file-naming/index';
import { useEditorStore } from '../../state/useEditorStore';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { SavePreset } from '../../../contracts/settings';
import {
  createScenarioEditorEmbedApplyMessage,
  readEditorEmbedSession,
  readEditorEmbedMode,
} from '../../../features/editor/contracts/embed';
import { translate } from '../../../platform/i18n';
import { sendRuntimeMessage } from '../../../platform/runtime-messaging';
import { loadEditorExportSettings } from '../../persistence/export-settings';
import { loadSettings } from '../../../composition/persistence/settings';
import type { EditorRenderedImageOptions } from '../model/render-options';
import type { EditorRenderedImagePort } from './ports';
import { assertBackgroundResponse, EditorStoragePromptError } from './save-errors';

export { EditorStoragePromptError } from './save-errors';

type SaveEditorRenderedImageController = EditorRenderedImagePort;

export interface SaveEditorRenderedImageOptions {
  actionType?: 'download_default' | 'ask_system';
  filename?: string;
  outputSize?: EditorRenderedImageOptions['outputSize'];
  presetId?: string | null;
}

export interface EditorSaveOptions {
  defaultImagePresetId: string | null;
  presets: SavePreset[];
}

async function executeSave(
  dataUrl: string,
  options: SaveEditorRenderedImageOptions,
  settings: Awaited<ReturnType<typeof loadSettings>>,
  imageFormat: Awaited<ReturnType<typeof loadEditorExportSettings>>['imageFormat']
): Promise<void> {
  const session = await createFilenameSession(undefined, async () => settings);
  const name = (options.filename ?? useEditorStore.getState().pageTitle)
    .trim()
    .replace(/\.(png|jpe?g|webp)$/iu, '');
  const filename = await createOutputFilename(
    {
      category: 'images',
      type: 'screenshot',
      extension: imageFormat,
      ...(name ? { title: name } : { suffix: 'edited' }),
    },
    name ? { ...session, rules: { template: '{title}' } } : session
  );
  const presetId =
    options.presetId ??
    (options.actionType === 'download_default'
      ? (settings.defaultImagePresetId ?? undefined)
      : undefined);

  const result = await sendRuntimeMessage({
    type: MessageType.EXECUTE_SAVE,
    ...(options.actionType === undefined ? {} : { actionType: options.actionType }),
    dataUrl,
    filename,
    ...(presetId === undefined ? {} : { presetId }),
  });
  await assertBackgroundResponse(result, translate('editor.runtime.saveImageFailed'));
}

type EmbedDocument = ReturnType<SaveEditorRenderedImageController['exportDocument']>;

/** Compare the large raster and scene strings directly, without copying them into another JSON. */
function sameEmbedDocument(before: EmbedDocument, after: EmbedDocument) {
  const { sourceImageData, canvasJson, ...settings } = before;
  const { sourceImageData: source, canvasJson: scene, ...current } = after;
  return (
    sourceImageData === source &&
    canvasJson === scene &&
    JSON.stringify(settings) === JSON.stringify(current)
  );
}

function applyEmbedSave(sessionId: string, document: EmbedDocument, dataUrl: string): void {
  if (
    readEditorEmbedMode(window.location.search) !== 'scenario' ||
    readEditorEmbedSession(window.location.search) !== sessionId
  )
    throw new Error(translate('editor.runtime.saveImageFailed'));
  window.parent.postMessage(
    createScenarioEditorEmbedApplyMessage(dataUrl, document, sessionId),
    window.location.origin
  );
}

export async function loadEditorSaveOptions(): Promise<EditorSaveOptions> {
  const settings = await loadSettings();

  return {
    presets: (settings.presets ?? []).filter((preset) => preset.enabled),
    defaultImagePresetId: settings.defaultImagePresetId ?? null,
  };
}

export function isEditorStoragePromptError(error: unknown): error is EditorStoragePromptError {
  return error instanceof EditorStoragePromptError && error.shouldOfferStorageManager;
}

export async function saveEditorRenderedImage(
  controller: SaveEditorRenderedImageController,
  options: SaveEditorRenderedImageOptions = {}
): Promise<void> {
  await controller.getRasterRuntime?.()?.prepareRasterSave();
  const [settings, exportSettings] = await Promise.all([
    loadSettings(),
    loadEditorExportSettings(),
  ]);
  const renderOptions = {
    format: exportSettings.imageFormat,
    quality: exportSettings.imageQuality,
    ...(options.outputSize ? { outputSize: options.outputSize } : {}),
  } as const;
  const dataUrl = controller.renderForExport
    ? await controller.renderForExport(renderOptions)
    : controller.renderToDataUrl(renderOptions);
  const actionType = options.actionType ?? 'download_default';

  await executeSave(dataUrl, { ...options, actionType }, settings, exportSettings.imageFormat);
}

/** Applies the rendered draft only through the active scenario embed session. */
export async function applyEditorRenderedImageToScenario(
  controller: SaveEditorRenderedImageController
): Promise<void> {
  const sessionId = readEditorEmbedSession(window.location.search);
  if (readEditorEmbedMode(window.location.search) !== 'scenario' || !sessionId) {
    throw new Error(translate('editor.runtime.saveImageFailed'));
  }
  await controller.getRasterRuntime?.()?.prepareRasterSave();
  const settings = await loadEditorExportSettings();
  const options = { format: settings.imageFormat, quality: settings.imageQuality } as const;
  const document = controller.exportDocument();
  const dataUrl = controller.renderForExport
    ? await controller.renderForExport(options)
    : controller.renderToDataUrl(options);
  if (controller.renderForExport && !sameEmbedDocument(document, controller.exportDocument()))
    throw new Error(translate('editor.runtime.saveImageFailed'));
  applyEmbedSave(sessionId, document, dataUrl);
}
