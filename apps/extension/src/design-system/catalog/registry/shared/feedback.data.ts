import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_FEEDBACK_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.skeleton',
    labelRu: 'Загрузка',
    labelEn: 'Skeleton',
    kind: 'primitive',
    scope: 'shared-ui',
    source: '@sniptale/ui/skeleton',
    sourceFiles: [
      '@sniptale/ui/skeleton',
      'apps/extension/src/design-system/previews/skeleton/design-system.tsx',
    ],
    descriptionRu: 'Базовая заглушка загрузки для панелей, разделов настроек и списков действий.',
    descriptionEn:
      'Base loading placeholder for extension panels, settings sections, and action lists.',
    variants: [
      variant(
        'lines',
        'Строки',
        'Lines',
        'Набор строковых заглушек для текстовых блоков и списков.',
        'Stacked line placeholders for text blocks and lists.',
        ['Использует `Skeleton` как line-shape.', 'Не должен содержать inline loading copy.'],
        ['Uses `Skeleton` as the line shape.', 'Should not embed inline loading copy.']
      ),
      variant(
        'card',
        'Карточка',
        'Card',
        'Карточная заглушка с медиа-блоком и несколькими строками текста.',
        'Card loading placeholder with an avatar/media block and several text rows.',
        [
          'Использует один и тот же primitive для block и circle placeholders.',
          'Подходит для состояний загрузки панелей и списков.',
        ],
        [
          'Reuses the same primitive for block and circle placeholders.',
          'Fits loading states in panels and lists.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'popup.home.quick-actions-loading',
        'Меню расширения > Главная > Загрузка быстрых действий',
        'Popup > Home > Quick actions loading',
        ['apps/extension/src/popup/shell/home/page-shell/sections/quick-actions-section.tsx']
      ),
      usage(
        'settings.loading-sections',
        'Настройки > Загрузка разделов',
        'Settings > Loading sections',
        [
          'apps/extension/src/settings/section-surface/loading-state.tsx',
          'apps/extension/src/settings/sections/styles/annotations/borders/index.tsx',
          'apps/extension/src/settings/sections/ai/connections/index.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/skeleton',
    canonicalPreview: 'apps/extension/src/design-system/previews/skeleton/design-system.tsx',
  },
];
