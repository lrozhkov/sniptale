import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_COMMANDS_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.command-palette',
    labelRu: 'Палитра команд',
    labelEn: 'Command palette',
    kind: 'composition',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/command-palette/index.tsx',
    sourceFiles: [
      'apps/extension/src/ui/command-palette/index.tsx',
      'apps/extension/src/ui/command-palette/types.ts',
      'apps/extension/src/ui/command-palette/hotkey.ts',
      'apps/extension/src/design-system/previews/command-palette/design-system.tsx',
      'apps/extension/src/ui/command-palette/helpers.ts',
      'apps/extension/src/ui/command-palette/sections.tsx',
      'apps/extension/src/ui/command-palette/views.tsx',
      'apps/extension/src/ui/command-palette/controller.ts',
    ],
    descriptionRu:
      'Единое диалоговое окно быстрого поиска действий, разделов и горячих клавиш в настройках, библиотеке и редакторах.',
    descriptionEn:
      'Shared keyboard-first dialog for searching actions, routes, and shortcuts across settings, library, and full-page editors.',
    variants: [
      variant(
        'default',
        'Палитра команд',
        'Command palette',
        'Палитра с поисковой строкой, списком результатов и подсказками клавиш.',
        'Default palette with the search input, result list, and shortcut hints.',
        [
          'Использует `CommandPalette`.',
          'Должен получать реальные runtime actions вместо synthetic demo-only handlers.',
        ],
        [
          'Uses `CommandPalette`.',
          'Should receive real runtime actions rather than synthetic demo-only handlers.',
        ]
      ),
      variant(
        'empty',
        'Палитра без результатов',
        'Empty command palette',
        'Состояние без совпадений после фильтрации или при пустом списке действий.',
        'No-results state after filtering or when the action set is empty.',
        [
          'Показывает shared empty copy из i18n.',
          'Не должен рендерить raw inline strings в preview или runtime.',
        ],
        [
          'Uses shared empty copy from i18n.',
          'Should not render raw inline strings in preview or runtime.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'settings.command-palette',
        'Настройки > Палитра команд',
        'Settings > Command palette',
        [
          'apps/extension/src/settings/shell/command-palette/index.tsx',
          'apps/extension/src/settings/shell/page/index.tsx',
        ]
      ),
      usage('gallery.command-palette', 'Библиотека > Палитра команд', 'Library > Command palette', [
        'apps/extension/src/gallery/shell/command-palette/index.tsx',
        'apps/extension/src/gallery/shell/app-shell/index.tsx',
      ]),
      usage(
        'design-system.command-palette',
        'Дизайн-система > Палитра команд',
        'Design System > Command palette',
        [
          'apps/extension/src/design-system/shell/command-palette/index.tsx',
          'apps/extension/src/design-system/shell/page/index.tsx',
        ]
      ),
      usage(
        'editor.command-palette',
        'Редактор изображения > Палитра команд',
        'Image editor > Command palette',
        [
          'apps/extension/src/editor/shell/command-palette/index.tsx',
          'apps/extension/src/editor/shell/page/index.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: 'apps/extension/src/ui/command-palette/index.tsx',
    canonicalPreview: 'apps/extension/src/design-system/previews/command-palette/design-system.tsx',
  },
];
