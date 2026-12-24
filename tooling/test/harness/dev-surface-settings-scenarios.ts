import { createSystemViewportPresetCatalog } from '../../../apps/extension/src/features/viewport-presets/catalog';
import type { AISettingsPageRuntimeDataPayload } from '../../../apps/extension/src/contracts/messaging/ai-settings-runtime';

export function settingsExample(value: string | null) {
  return value === 'studio' || value === 'compact' ? value : 'default';
}

export type SettingsExample = ReturnType<typeof settingsExample>;

export function settingsExampleStorage(example: SettingsExample) {
  if (example === 'default') return {};
  const studio = example === 'studio';
  const system = createSystemViewportPresetCatalog();
  const custom = Array.from({ length: studio ? 12 : 1 }, (_, index) => ({
    id: `20000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
    name: index % 2 ? `QA · Responsive web application · ${index + 1}` : `Studio · ${index + 1}`,
    target: 'window',
    kind: 'user',
    enabled: index % 3 !== 2,
    width: 960 + index * 80,
    height: 640 + index * 40,
    order: system.length + index,
  }));
  return {
    sniptale_annotation_template_tags: {
      schemaVersion: 2,
      activeFilterTagIds: [],
      tags: Array.from({ length: studio ? 10 : 1 }, (_, i) => ({
        id: `studio-tag-${i}`,
        label: `Studio · ${i + 1}`,
        origin: 'user',
      })),
    },
    sniptale_drawing_palette: {
      schemaVersion: 1,
      colors: [
        '#32324b',
        '#645bd9',
        '#7794ee',
        '#488a92',
        '#68ad83',
        '#ded369',
        '#e3904b',
        '#d55266',
        '#965a92',
        '#fdfbf7',
      ],
    },
    sniptale_settings: {
      pageLaunch: {
        enabled: studio,
        hoverOnly: studio,
        quickActionsCorner: studio,
        quickActionsPopup: !studio,
      },
      presets: ['Screenshots', 'Recordings', 'Exports', 'Archive', 'Shared']
        .slice(0, studio ? 5 : 1)
        .map((name, order) => ({
          id: `studio-folder-${order}`,
          name,
          path: `Studio/${name}`,
          enabled: order !== 3,
          order,
        })),
      defaultImagePresetId: 'studio-folder-0',
      defaultVideoPresetId: studio ? 'studio-folder-1' : null,
      defaultExportPresetId: studio ? 'studio-folder-2' : null,
      viewportPresets: [...system, ...custom],
      imageFormat: studio ? 'webp' : 'jpeg',
      imageQuality: studio ? 92 : 65,
      fullPageImage: { imageFormat: 'jpeg', imageQuality: studio ? 87 : 60 },
      saveCapturesToGallery: studio,
      contentToolbar: { displayMode: 'horizontal', compactMenus: !studio, position: null },
      externalSnapshotLinksEnabled: studio,
      voiceInput: {
        language: 'en-US',
        microphoneDeviceId: null,
        mode: 'local-first',
        backend: studio ? 'model' : 'browser',
      },
    },
  };
}

export function exampleProviders(
  example: SettingsExample
): AISettingsPageRuntimeDataPayload['selectionBootstrap']['providers'] {
  const count = example === 'studio' ? 4 : example === 'compact' ? 1 : 0;
  return Array.from({ length: count }, (_, index) => ({
    id: `10000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
    name: index === 1 ? 'Studio · Documentation and accessibility' : `Studio ${index + 1}`,
    connectionType: 'openai-compatible',
    baseUrl: `https://studio-${index}.invalid/v1`,
    enabled: index !== 2,
    hasStoredApiKey: false,
    createdAt: index + 1,
    incarnation: `demo-instance-${index}`,
  }));
}
