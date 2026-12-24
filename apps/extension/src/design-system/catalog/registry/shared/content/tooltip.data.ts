import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const SHARED_DESIGN_SYSTEM_CONTENT_TOOLTIP_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.content-size-tooltip',
    labelRu: 'Подсказка размера',
    labelEn: 'Content size tooltip',
    kind: 'surface',
    scope: 'shared-ui',
    source: '@sniptale/ui/content-size-tooltip',
    sourceFiles: [
      '@sniptale/ui/content-size-tooltip',
      'apps/extension/src/design-system/previews/content-size-tooltip/design-system.tsx',
      '@sniptale/ui/content-size-tooltip/core',
      '@sniptale/ui/content-size-tooltip/dom',
      '@sniptale/ui/content-size-tooltip/types',
      'packages/ui/src/content-size-tooltip/views.tsx',
      'packages/ui/src/content-size-tooltip/helpers.ts',
      '@sniptale/ui/content-size-tooltip/styles',
    ],
    descriptionRu:
      'Всплывающая подсказка для точной настройки ширины и высоты выделенной области на странице.',
    descriptionEn:
      'Floating tooltip for precise width and height editing in the content runtime, shared by the React and DOM implementations.',
    variants: [
      variant(
        'floating',
        'Всплывающая подсказка',
        'Floating tooltip',
        'Компактная панель с полями ширины и высоты, фиксацией пропорций и подтверждением.',
        'Compact floating surface with width and height steppers, a ratio lock toggle, and confirm actions.',
        [
          'Рендерится через `ContentSizeTooltip` и DOM helper-ветку.',
          'Используется поверх selection и interactive-frame surfaces.',
        ],
        [
          'Rendered through `ContentSizeTooltip` and the DOM helper variant.',
          'Used above selection and interactive-frame surfaces.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'content.interactive-frame.size-tooltip',
        'Страница > Выделенная область > Подсказка размера',
        'Content > Interactive frame > Size tooltip',
        ['apps/extension/src/content/selection/interactive-frame/size-panel/view.tsx']
      ),
      usage(
        'content.selection.size-tooltip',
        'Страница > Режим выделения > Подсказка размера',
        'Content > Selection mode > Size tooltip',
        [
          'apps/extension/src/content/selection/selection-mode/ui/final-elements/tooltip.ts',
          'apps/extension/src/content/selection/selection-mode/ui/frame-updates/index.ts',
        ]
      ),
      usage(
        'content.region-selector.size-tooltip',
        'Страница > Выбор области > Подсказка размера',
        'Content > Region selector > Size tooltip',
        [
          'apps/extension/src/content/selection/region-selector/tooltip.ts',
          'apps/extension/src/content/selection/region-selector/surface.ts',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/content-size-tooltip',
    canonicalPreview:
      'apps/extension/src/design-system/previews/content-size-tooltip/design-system.tsx',
  },
];
