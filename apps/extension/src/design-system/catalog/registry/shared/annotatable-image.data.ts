import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_ANNOTATABLE_IMAGE_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.annotatable-image-surface',
    labelRu: 'Область аннотации изображения',
    labelEn: 'Annotatable image surface',
    kind: 'composition',
    scope: 'shared-ui',
    source: '@sniptale/ui/annotatable-image-surface',
    sourceFiles: [
      '@sniptale/ui/annotatable-image-surface',
      'apps/extension/src/design-system/previews/annotatable-image-surface/design-system.tsx',
      'apps/extension/src/design-system/previews/annotatable-image-surface/preview-copy.ts',
    ],
    descriptionRu:
      'Общий контейнер рабочей области изображения и панели инструментов для редактора изображений и быстрого редактирования.',
    descriptionEn: [
      'Neutral shell for image-stage and toolbar surfaces used by',
      'the scenario quick edit flow and the image editor.',
    ].join(' '),
    variants: [
      variant(
        'surface',
        'Рабочая область',
        'Stage surface',
        'Контейнер с шахматной подложкой для холста, SVG-превью и редактируемых изображений.',
        'Shared checker-backed container for canvas, SVG preview, and similar image stages.',
        ['Рендерится через `AnnotatableImageSurface`.'],
        ['Rendered with `AnnotatableImageSurface`.']
      ),
      variant(
        'toolbar',
        'Инструменты изображения',
        'Image toolbar',
        'Панель инструментов для локального редактирования изображения.',
        'Shared toolbar shell for local image editing control strips.',
        ['Рендерится через `AnnotatableImageToolbar`.'],
        ['Rendered with `AnnotatableImageToolbar`.']
      ),
    ],
    usageContexts: [
      usage(
        'editor.canvas.stage-shell',
        'Редактор изображения > Холст',
        'Image editor > Canvas shell',
        ['apps/extension/src/editor/workspace/canvas/views.tsx'],
        'active'
      ),
    ],
    status: 'planned',
  },
];
