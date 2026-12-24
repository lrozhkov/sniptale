import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_EDITOR_CHROME_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.editor-chrome',
    labelRu: 'Инструменты редактора',
    labelEn: 'Editor chrome primitives',
    kind: 'primitive',
    scope: 'shared-ui',
    source: '@sniptale/ui/editor-chrome',
    sourceFiles: [
      '@sniptale/ui/editor-chrome',
      'apps/extension/src/design-system/previews/editor-chrome/design-system.tsx',
    ],
    descriptionRu:
      'Общая панель инструментов и компактные кнопки действий редактора: группы инструментов, история, разделители и действия слоёв.',
    descriptionEn:
      'Shared toolbar shell, dividers, and icon action buttons used by the image editor toolbar and layer action rails.',
    variants: [
      variant(
        'toolbar',
        'Панель инструментов редактора',
        'Editor toolbar',
        'Живая панель редактора с переключением инструментов, историей Undo/Redo и сбросом изменений.',
        'Live editor toolbar with tool switching, undo/redo history, and reset actions.',
        [
          'Собирается из `EditorToolbarShell`, `EditorToolbarSection`, `EditorDivider` и `EditorIconButton`.',
          'Передаёт `active` и `aria-pressed` для выбранного инструмента и `variant="utility"` для истории.',
        ],
        [
          'Composed from `EditorToolbarShell`, `EditorToolbarSection`, `EditorDivider`, and `EditorIconButton`.',
          'Uses `active` and `aria-pressed` for active tools and `variant="utility"` for history controls.',
        ]
      ),
      variant(
        'layer-actions',
        'Действия строки слоя',
        'Layer row actions',
        'Компактный ряд кнопок слоя: видимость, блокировка и удаление с защитой заблокированных слоёв.',
        'Compact layer action rail for visibility, lock state, and destructive removal with lock protection.',
        [
          'Использует `EditorIconButton` внутри `CommandPressScope` с `variant="utility"` и `danger`.',
          'Блокировка слоя отключает переключение видимости и удаление.',
        ],
        [
          'Uses `EditorIconButton` inside `CommandPressScope` with `variant="utility"` and `danger`.',
          'Locking a layer disables visibility toggle and deletion.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'editor.toolbar.chrome',
        'Редактор изображения > Панель инструментов',
        'Image editor > Toolbar',
        [
          'apps/extension/src/editor/workspace/toolbar/content.tsx',
          'apps/extension/src/editor/workspace/toolbar/shared.tsx',
          'apps/extension/src/editor/chrome/ui/index.tsx',
        ]
      ),
      usage(
        'editor.layers.actions',
        'Редактор изображения > Инспектор > Слои',
        'Image editor > Inspector > Layers',
        [
          'apps/extension/src/editor/inspector/layers/actions.tsx',
          'apps/extension/src/editor/inspector/compact/toolbar-groups.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/editor-chrome',
    canonicalPreview: 'apps/extension/src/design-system/previews/editor-chrome/design-system.tsx',
  },
];
