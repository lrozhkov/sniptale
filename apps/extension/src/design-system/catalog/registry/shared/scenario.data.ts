import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_SCENARIO_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.searchable-project-picker',
    labelRu: 'Выбор проекта',
    labelEn: 'Searchable project picker',
    kind: 'surface',
    scope: 'shared-ui',
    source: '@sniptale/ui/searchable-project-picker',
    sourceFiles: [
      '@sniptale/ui/searchable-project-picker',
      'apps/extension/src/design-system/previews/searchable-project-picker/design-system.tsx',
      '@sniptale/ui/searchable-project-picker/layout',
      '@sniptale/ui/searchable-project-picker/parts',
      'apps/extension/src/design-system/previews/searchable-project-picker/preview-copy.ts',
      '@sniptale/ui/searchable-project-picker/helpers',
    ],
    descriptionRu:
      'Выбор сценарных проектов из боковой панели записи с поиском, переключением и созданием проекта.',
    descriptionEn:
      'Scenario recorder sidebar project picker with live search, selection, and inline project creation.',
    variants: [
      variant(
        'default',
        'Выбор проекта',
        'Project picker',
        'Поиск, переключение активного проекта и локальное создание нового проекта.',
        'Live search, active project selection, and local inline project creation.',
        ['Использует `SearchableProjectPicker` в компактном виде боковой панели.'],
        ['Uses `SearchableProjectPicker` in compact sidebar presentation.']
      ),
      variant(
        'empty',
        'Первый проект',
        'First project',
        'Пустой список проектов с быстрым созданием первого проекта из строки поиска.',
        'Empty project list where typing a name enables creating the first project locally.',
        ['Поиск и создание проекта работают локально в каталоге.'],
        ['Search and project creation work locally inside the catalog preview.']
      ),
    ],
    usageContexts: [
      usage(
        'content.scenario.project-picker',
        'Страница > Запись сценария > Выбор проекта',
        'Content > Scenario recorder > Project picker',
        ['apps/extension/src/content/overlay/scenario-recorder/sidebar/controls.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/searchable-project-picker',
    canonicalPreview:
      'apps/extension/src/design-system/previews/searchable-project-picker/design-system.tsx',
  },
  {
    componentId: 'shared.ui.scenario-capture-metadata-dialog',
    labelRu: 'Данные шага сценария',
    labelEn: 'Scenario step details',
    kind: 'surface',
    scope: 'shared-ui',
    source: 'apps/extension/src/features/scenario/capture-metadata-dialog/index.tsx',
    sourceFiles: [
      'apps/extension/src/features/scenario/capture-metadata-dialog/index.tsx',
      'apps/extension/src/design-system/previews/scenario-capture-metadata-dialog/design-system.tsx',
    ],
    descriptionRu: 'Элемент, страница и действия пользователя в момент записи шага.',
    descriptionEn:
      'Shared read-only dialog that presents human-readable metadata collected for a captured scenario step.',
    variants: [
      variant(
        'default',
        'Данные шага',
        'Step details',
        'Диалоговое окно с разделами элемента, страницы, захвата, указателя и прокрутки.',
        'Dialog with target, page, capture, pointer, and scroll sections.',
        ['Заголовок остаётся на месте при прокрутке данных шага.'],
        ['Uses the shared modal shell and capture metadata without exposing raw JSON.']
      ),
    ],
    usageContexts: [
      usage(
        'content.scenario.sidebar.metadata',
        'Страница > Запись сценария > Метаданные шага',
        'Content > Scenario recorder > Step metadata',
        ['apps/extension/src/content/overlay/scenario-recorder/sidebar/overlays.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation:
      'apps/extension/src/features/scenario/capture-metadata-dialog/index.tsx',
    canonicalPreview:
      'apps/extension/src/design-system/previews/scenario-capture-metadata-dialog/design-system.tsx',
  },
];
