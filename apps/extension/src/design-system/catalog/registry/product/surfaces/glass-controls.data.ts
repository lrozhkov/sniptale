import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const PRODUCT_DESIGN_SYSTEM_GLASS_CONTROLS_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.glass-controls',
    labelRu: 'Компактные поля',
    labelEn: 'Glass controls',
    kind: 'primitive',
    scope: 'product-ui',
    source: '@sniptale/ui/product-glass-controls',
    sourceFiles: [
      'apps/extension/src/ui/effect-catalog-controls.tsx',
      '@sniptale/ui/product-form-controls',
      '@sniptale/ui/product-glass-controls',
      'apps/extension/src/design-system/previews/product-glass-controls/design-system.tsx',
      '@sniptale/ui/product-glass-controls/controls',
      '@sniptale/ui/product-glass-controls/primitives',
      '@sniptale/ui/product-glass-controls/color',
      '@sniptale/ui/product-glass-controls/layout',
      '@sniptale/ui/styles/glass',
      '@sniptale/ui/styles/glass/popover-controls',
      '@sniptale/ui/styles/glass/input-controls',
      '@sniptale/ui/styles/glass/color-controls',
      '@sniptale/ui/styles/glass/step-badge',
      '@sniptale/ui/glass-popover/controls-styles.data',
      '@sniptale/ui/glass-popover/toolbar-form-input-styles.data',
      '@sniptale/ui/glass-popover/toolbar-form-color-styles.data',
      '@sniptale/ui/glass-popover/toolbar-form-styles.data',
    ],
    descriptionRu:
      'Набор компактных элементов управления для всплывающих панелей: метки, кнопки с иконкой, поля, палитра цвета и списки шаблонов.',
    descriptionEn:
      'Set of glass controls for popovers: chips, icon buttons, inputs, color palette, and preset lists.',
    variants: [
      variant(
        'chip',
        'Метка',
        'Chip',
        'Плотный selectable control для режимов, размеров и stacked options.',
        'Dense selectable control for modes, sizes, and stacked options.',
        [
          'Использует `.sniptale-glass-chip` и `.sniptale-glass-chip--active`.',
          'Stacked режим доступен через `.sniptale-glass-chip--stacked`.',
        ],
        [
          'Uses `.sniptale-glass-chip` and `.sniptale-glass-chip--active`.',
          'The stacked mode is available through `.sniptale-glass-chip--stacked`.',
        ]
      ),
      variant(
        'icon-button',
        'Кнопка с иконкой',
        'Icon button',
        'Кнопка-иконка для directional, alignment и color tool actions.',
        'Icon-only button for directional, alignment, and color tool actions.',
        [
          'Использует `.sniptale-glass-icon-button`.',
          'Active state оформляется через `.sniptale-glass-icon-button--active`.',
        ],
        [
          'Uses `.sniptale-glass-icon-button`.',
          'The active state is provided by `.sniptale-glass-icon-button--active`.',
        ]
      ),
      variant(
        'input',
        'Поиск эффектов',
        'Effect search',
        'Короткий запрос для фильтрации каталога.',
        'A short query to filter the catalog.',
        ['ProductGlassInput использует общее поле ProductInput.', 'Escape очищает запрос.'],
        ['ProductGlassInput uses the shared ProductInput.', 'Escape clears the query.']
      ),
      variant(
        'preset-list',
        'Шаблоны оформления',
        'Appearance presets',
        'Список шаблонов с превью, названием и активным состоянием.',
        'Preset list with preview, name, and active state.',
        [
          'Использует `.sniptale-glass-preset-list` и `.sniptale-glass-preset-item`.',
          'Активный preset выделяется через `.sniptale-glass-preset-item--active`.',
        ],
        [
          'Uses `.sniptale-glass-preset-list` and `.sniptale-glass-preset-item`.',
          'The active preset is highlighted with `.sniptale-glass-preset-item--active`.',
        ]
      ),
      variant(
        'color-trigger',
        'Выбор цвета',
        'Color trigger',
        'Триггер выбора цвета и палитра быстрых оттенков для аннотаций и фона.',
        'Color picker trigger and quick palette swatches for annotations and background.',
        [
          'Использует `CompactColorSelector` вместе с `ProductGlassColorPalette` и `ProductGlassColorOption`.',
          'Активный оттенок выделяется через `.sniptale-glass-color-option--active`.',
        ],
        [
          'Uses `CompactColorSelector` with `ProductGlassColorPalette` and `ProductGlassColorOption`.',
          'The active swatch is highlighted via `.sniptale-glass-color-option--active`.',
        ]
      ),
      variant(
        'bold-button',
        'Полужирный текст',
        'Bold button',
        'Компактная emphasis toggle button для text formatting actions.',
        'Compact emphasis toggle button for text formatting actions.',
        [
          'Использует `.sniptale-glass-bold-button`.',
          'Активное состояние задаётся `.sniptale-glass-bold-button--active`.',
        ],
        [
          'Uses `.sniptale-glass-bold-button`.',
          'The active state is added through `.sniptale-glass-bold-button--active`.',
        ]
      ),
      variant(
        'arrow-grid',
        'Направления стрелок',
        'Arrow grid',
        'Трёхколоночная directional grid для anchor/side pickers.',
        'Three-column directional grid for anchor and side pickers.',
        [
          'Использует `.sniptale-glass-arrow-grid`.',
          'Центральная ячейка может содержать auto/dim marker вместо arrow icon.',
        ],
        [
          'Uses `.sniptale-glass-arrow-grid`.',
          'The center cell may contain an auto or dim marker instead of an arrow icon.',
        ]
      ),
      variant(
        'row',
        'Строка параметра',
        'Control row',
        'Базовая row-композиция для горизонтальной раскладки контролов внутри glass popover.',
        'Base row composition for horizontally arranged controls inside a glass popover.',
        [
          'Использует `.sniptale-glass-row` и опционально `.sniptale-glass-row--spread`.',
          'Подходит для chips, mini-buttons и split control groups.',
        ],
        [
          'Uses `.sniptale-glass-row` and optionally `.sniptale-glass-row--spread`.',
          'Fits chips, mini buttons, and split control groups.',
        ]
      ),
      variant(
        'dim-marker',
        'Приглушённая метка',
        'Dim marker',
        'Приглушённый inline marker для auto/neutral ячеек внутри direction и state grids.',
        'Muted inline marker for auto or neutral cells inside direction and state grids.',
        [
          'Использует `.sniptale-glass-dim`.',
          'Подходит для `±`, `A` и похожих compact center markers.',
        ],
        ['Uses `.sniptale-glass-dim`.', 'Fits `±`, `A`, and similar compact center markers.']
      ),
    ],
    usageContexts: [
      usage(
        'content.step-badge.controls',
        'Контент > Step badge > Glass controls',
        'Content > Step badge > Glass controls',
        ['apps/extension/src/content/selection/step-badge-popover/index.tsx']
      ),
      usage(
        'content.callout.settings-controls',
        'Контент > Callout settings > Glass controls',
        'Content > Callout settings > Glass controls',
        ['apps/extension/src/content/selection/callout-settings-popover/index.tsx']
      ),
      usage(
        'content.frame-settings.controls',
        'Контент > Frame settings > Glass controls',
        'Content > Frame settings > Glass controls',
        ['apps/extension/src/content/selection/frame-settings-popover/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-glass-controls',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-glass-controls/design-system.tsx',
  },
];
