import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const PRODUCT_DESIGN_SYSTEM_MENU_SURFACES_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.dropdown-menu',
    labelRu: 'Выпадающее меню',
    labelEn: 'Dropdown menu',
    kind: 'surface',
    scope: 'product-ui',
    source: '@sniptale/ui/product-menus/dropdown',
    sourceFiles: [
      '@sniptale/ui/product-menus/dropdown',
      'apps/extension/src/design-system/previews/product-menus/dropdown/design-system.tsx',
      '@sniptale/ui/styles/ai-modal-content',
      '@sniptale/ui/styles/overlays',
      '@sniptale/ui/styles/overlays/menu-surfaces',
    ],
    descriptionRu: 'Меню команд для выбранного элемента.',
    descriptionEn: 'Shared matte-neutral dropdown/menu pattern for item actions.',
    variants: [
      variant(
        'default',
        'Действия с элементом',
        'Item actions',
        'Создайте копию или удалите элемент.',
        'Duplicate or remove the item.',
        ['Строка подсвечивается при наведении или выборе.'],
        ['Idle rows stay flat, with the surface appearing on hover and selected state.']
      ),
      variant(
        'commands',
        'Меню с разделами',
        'Sectioned menu',
        'Настройки вида и основная команда.',
        'View options and a primary command.',
        ['При смене видимости меню остаётся открытым.'],
        ['Changing visibility keeps the menu open.']
      ),
    ],
    usageContexts: [
      usage(
        'video.timeline.commands',
        'Видеоредактор > Меню дорожек и проекта',
        'Video editor > Track and project menus',
        [
          'apps/extension/src/composition/video-review/track-controls-menu.tsx',
          'apps/extension/src/composition/video-review/keyboard-help.tsx',
          'apps/extension/src/composition/video-review/preview-monitor-controls.tsx',
        ]
      ),
      usage(
        'content.ai.model-menu',
        'Контент > AI modal > Выбор модели',
        'Content > AI modal > Model menu',
        ['apps/extension/src/content/overlay/ai/modal/shell/model-selector.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-menus/dropdown',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-menus/dropdown/design-system.tsx',
  },
  {
    componentId: 'product.ui.toolbar-menu',
    labelRu: 'Меню панели инструментов',
    labelEn: 'Toolbar menu',
    kind: 'surface',
    scope: 'product-ui',
    source: '@sniptale/ui/product-menus/toolbar',
    sourceFiles: [
      '@sniptale/ui/product-menus/toolbar',
      'apps/extension/src/design-system/previews/product-menus/toolbar/design-system.tsx',
      '@sniptale/ui/styles/toolbar',
      '@sniptale/ui/styles/toolbar/transient/root',
      '@sniptale/ui/styles/toolbar/menu-surface',
      '@sniptale/ui/styles/toolbar/menu-items',
      '@sniptale/ui/styles/toolbar/menu-status',
      '@sniptale/ui/styles/toolbar/transient/menus',
      '@sniptale/ui/styles/overlays/menu-surfaces',
    ],
    descriptionRu:
      'Плавающее меню панели инструментов для выбора размера окна, режимов захвата и быстрых переключений.',
    descriptionEn:
      'Matte-neutral floating toolbar menu for viewport, capture modes, and quick-switch lists.',
    variants: [
      variant(
        'default',
        'Меню панели инструментов',
        'Toolbar menu',
        'Базовое меню со списком выбираемых пунктов.',
        'Base popover menu with selectable rows.',
        [
          'Использует `.sniptale-popover-menu` и `.sniptale-popover-item`.',
          'Заголовок оформляется через `.sniptale-toolbar-menu-title`.',
          'Idle rows остаются flat до hover.',
        ],
        [
          'Uses `.sniptale-popover-menu` and `.sniptale-popover-item`.',
          'The heading uses `.sniptale-toolbar-menu-title`.',
          'Idle rows stay flat until hover.',
        ]
      ),
      variant(
        'compact',
        'Компактное меню',
        'Compact menu',
        'Уплотнённая версия для узких вспомогательных меню toolbar.',
        'Denser version for narrower auxiliary toolbar menus.',
        [
          'Использует модификатор `.sniptale-toolbar-menu--compact`.',
          'Применяется к спискам с короткими подписями.',
        ],
        [
          'Uses the `.sniptale-toolbar-menu--compact` modifier.',
          'Applied to menus with short labels.',
        ]
      ),
      variant(
        'selected',
        'Выбранная строка',
        'Selected row',
        'Активный выбранный item с badge/check и усиленным контрастом.',
        'Active selected item with badge/check and elevated contrast.',
        [
          'Использует `.sniptale-popover-item-selected`.',
          'Подсказки размеров и secondary text переключаются вместе с selected state.',
          'Selected state опирается на matte surface и selected border, а не на accent wash.',
        ],
        [
          'Uses `.sniptale-popover-item-selected`.',
          'Size hints and secondary text switch with the selected state.',
          'The selected state relies on a matte surface and selected border instead of an accent wash.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'content.viewport.menu',
        'Контент > Viewport selector > Меню',
        'Content > Viewport selector > Menu',
        ['apps/extension/src/content/overlay/viewport-selector/index.tsx']
      ),
      usage(
        'content.toolbar.capture-menu',
        'Контент > Toolbar > Capture actions menu',
        'Content > Toolbar > Capture actions menu',
        ['apps/extension/src/content/overlay/toolbar/capture/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-menus/toolbar',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-menus/toolbar/design-system.tsx',
  },
];
