import { usage, variant } from '../helpers';
import type { DesignSystemRegistryEntry } from '../types';

export const SHARED_DESIGN_SYSTEM_POPUP_SHELL_INSPECTOR_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.inspector-shell',
    labelRu: 'Панель инспектора',
    labelEn: 'Inspector shell',
    kind: 'composition',
    scope: 'shared-ui',
    source: '@sniptale/ui/inspector-shell',
    sourceFiles: [
      '@sniptale/ui/inspector-shell',
      'apps/extension/src/design-system/previews/inspector-shell/design-system.tsx',
    ],
    descriptionRu:
      'Общий каркас сворачиваемой боковой панели инспектора и библиотеки: заголовок, рамка ширины, внутренняя панель и действия сворачивания.',
    descriptionEn:
      'Shared collapsible sidebar shell used by the image editor inspector and library sidebar, combining header segment, frame, panel, and header actions.',
    variants: [
      variant(
        'collapsible-panel',
        'Сворачиваемая панель инспектора',
        'Collapsible inspector panel',
        'Связная боковая панель с заголовком, сворачиванием в компактную полосу и рабочими действиями разделов.',
        'Cohesive collapsible sidebar with synced header segment, compact icon rail when collapsed, and working section actions.',
        [
          'Объединяет `InspectorShellHeaderSegment`, `InspectorShellHeaderAction`, `InspectorShellFrame` и `InspectorShellPanel`.',
          'Переключение сворачивания синхронно меняет ширину заголовка и панели без потери активного раздела.',
        ],
        [
          'Combines `InspectorShellHeaderSegment`, `InspectorShellHeaderAction`, `InspectorShellFrame`, and `InspectorShellPanel`.',
          'Collapsing synchronizes header and sidebar widths while preserving the active section state.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'editor.inspector.sidebar-shell',
        'Редактор изображения > Инспектор > Панель',
        'Image editor > Inspector > Panel',
        [
          'apps/extension/src/editor/inspector/sidebar/index.tsx',
          'apps/extension/src/editor/workspace/toolbar/inspector-summary.tsx',
        ]
      ),
      usage('gallery.library.sidebar-shell', 'Библиотека > Боковая панель', 'Library > Sidebar', [
        'apps/extension/src/gallery/library/sidebar/index.tsx',
        'apps/extension/src/gallery/library/main-content/header.tsx',
      ]),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/inspector-shell',
    canonicalPreview: 'apps/extension/src/design-system/previews/inspector-shell/design-system.tsx',
  },
];
