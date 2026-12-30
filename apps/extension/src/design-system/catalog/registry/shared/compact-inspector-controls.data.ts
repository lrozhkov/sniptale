import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const SHARED_DESIGN_SYSTEM_COMPACT_INSPECTOR_CONTROLS_REGISTRY: DesignSystemRegistryEntry[] =
  [
    {
      componentId: 'shared.ui.compact-inspector-controls',
      labelRu: 'Параметры инспектора',
      labelEn: 'Compact inspector controls',
      kind: 'primitive',
      scope: 'shared-ui',
      source: 'apps/extension/src/ui/compact-inspector-controls/index.tsx',
      sourceFiles: [
        'apps/extension/src/ui/compact-inspector-controls/searchable-select.tsx',
        'apps/extension/src/ui/compact-inspector-controls/linked-dimensions.tsx',
        'apps/extension/src/ui/color-selector/index.tsx',
        'apps/extension/src/design-system/previews/compact-inspector-controls/parameters.tsx',
        'apps/extension/src/ui/paint-selector/index.tsx',
        'apps/extension/src/ui/compact-inspector-controls/index.tsx',
        'apps/extension/src/design-system/previews/compact-inspector-controls/design-system.tsx',
        'apps/extension/src/ui/compact-inspector-controls/disclosure.tsx',
        'apps/extension/src/ui/compact-inspector-controls/layout.tsx',
        'apps/extension/src/ui/compact-inspector-controls/numeric.tsx',
        '@sniptale/ui/compact-inspector-controls/focus',
        'apps/extension/src/ui/compact-inspector-controls/scrubber.tsx',
        'apps/extension/src/ui/compact-inspector-controls/stepper.tsx',
        'apps/extension/src/ui/compact-inspector-controls/select.tsx',
        'apps/extension/src/ui/compact-inspector-controls/select-menu.tsx',
        '@sniptale/ui/compact-inspector-controls/select-helpers',
        'apps/extension/src/ui/compact-inspector-controls/controls.tsx',
        'apps/extension/src/ui/compact-inspector-controls/text-field.tsx',
        'apps/extension/src/ui/compact-inspector-controls/toggle-grid.tsx',
        'apps/extension/src/ui/compact-inspector-controls/list.tsx',
      ],
      descriptionRu:
        'Компактные элементы управления для инспекторов и боковых панелей в редакторах изображений, сценариев и видео.',
      descriptionEn:
        'Dense matte controls for inspector/sidebar interfaces in the image, scenario, and video editors.',
      variants: [
        variant(
          'searchable-select',
          'Список с поиском',
          'Searchable list',
          'Найдите коллекцию по названию или префиксу.',
          'Find a collection by name or prefix.',
          ['SearchableSelect'],
          ['SearchableSelect']
        ),
        variant(
          'dimensions',
          'Связанные размеры',
          'Linked dimensions',
          'Измените ширину с сохранением пропорций или отключите связь.',
          'Keep the aspect ratio or unlink width and height.',
          ['LinkedDimensions'],
          ['LinkedDimensions']
        ),
        variant(
          'toolbar-values',
          'Размер и цвет на панели',
          'Toolbar size and color',
          'Плотная компоновка для плавающей панели.',
          'Compact controls for a floating toolbar.',
          ['NumericValueField', 'CompactColorSelector'],
          ['NumericValueField', 'CompactColorSelector']
        ),
        variant(
          'stepper',
          'Степпер',
          'Stepper',
          'Кнопки по краям и ввод с клавиатуры.',
          'Side buttons and keyboard input.',
          ['NumericRow'],
          ['NumericRow']
        ),
        variant(
          'slider-input',
          'Слайдер с вводом',
          'Slider with input',
          'Перетащите ползунок или введите число.',
          'Drag or enter a number.',
          ['NumericRow'],
          ['NumericRow']
        ),
        variant(
          'segments',
          'Выбор масштаба',
          'Scale selector',
          'Выберите одно значение.',
          'Choose one value.',
          ['SegmentedRow'],
          ['SegmentedRow']
        ),
        variant(
          'alpha',
          'Цвет и прозрачность',
          'Color and opacity',
          'Измените цвет или процент прозрачности.',
          'Edit the color or opacity.',
          ['ColorField'],
          ['ColorField']
        ),
        variant(
          'paint',
          'Заливка и градиент',
          'Fill and gradient',
          'Выберите цвет или градиент.',
          'Choose a solid color or gradient.',
          ['CompactPaintSelector'],
          ['CompactPaintSelector']
        ),
        variant(
          'toggle-grid',
          'Форматирование текста',
          'Text formatting',
          'Компактная сетка независимых переключателей начертания в поверхности инспектора.',
          'Compact multi-toggle grid for text formatting inside the inspector surface.',
          ['ToggleGrid'],
          ['ToggleGrid']
        ),

        variant(
          'input',
          'Компактный ввод',
          'Compact input',
          'Однострочное поле для плотных inspector forms.',
          'Single-line field for dense inspector forms.',
          ['Рендерится через `CompactInput`.', 'Опирается на shared `ProductInput`.'],
          ['Rendered via `CompactInput`.', 'Built on top of shared `ProductInput`.']
        ),
        variant(
          'text-field',
          'Текст с подписью',
          'Text field',
          'Строка текстового ввода с названием слева и прозрачным input справа.',
          'Text-entry row with the field name on the left and a transparent input on the right.',
          ['Рендерится через `TextField`.', 'Следует row contract `SelectField/ColorField`.'],
          ['Rendered via `TextField`.', 'Follows the `SelectField/ColorField` row contract.']
        ),
        variant(
          'select',
          'Компактный список',
          'Compact select',
          'Плотный select для tool/sidebar параметров.',
          'Dense select for tool and sidebar parameters.',
          ['Рендерится через `CompactSelect`.', 'Имеет собственный compact trigger/menu.'],
          ['Rendered via `CompactSelect`.', 'Owns a dedicated compact trigger and menu.']
        ),
        variant(
          'select-field',
          'Список с подписью',
          'Select field',
          'Строка выбора с названием слева и compact select справа.',
          'Selection row with the field name on the left and compact select on the right.',
          ['Рендерится через `SelectField`.', 'Следует тому же row contract, что `NumericRow`.'],
          ['Rendered via `SelectField`.', 'Follows the same row contract as `NumericRow`.']
        ),
        variant(
          'panel-header',
          'Заголовок спойлера',
          'Spoiler header',
          'Интерактивный заголовок раскрывающейся секции инспектора с иконкой, сводкой и стрелкой.',
          'Interactive collapsible inspector section header with icon, inline summary, and chevron.',
          [
            'Рендерится через `InspectorDisclosureView`.',
            'Повторяет поведение живых секций видеоредактора и редактора изображений.',
          ],
          [
            'Rendered via `InspectorDisclosureView`.',
            'Matches live section disclosures in the video and image editors.',
          ]
        ),
        variant(
          'numeric-row',
          'Числовое поле',
          'Numeric row',
          'Единая строка постоянных числовых настроек.',
          'Canonical row for persistent numeric settings.',
          [
            'Рендерится через `NumericRow` и `NumericValueField`.',
            'Покрывает input, stepper, invalid, disabled и row-level range states.',
          ],
          [
            'Rendered via `NumericRow` and `NumericValueField`.',
            'Covers input, stepper, invalid, disabled, and row-level range states.',
          ]
        ),
        variant(
          'check-row',
          'Строка с галочкой',
          'Checkable row',
          'Нажмите в любом месте строки, чтобы изменить состояние.',
          'Click anywhere in the row to toggle the setting.',
          ['Галочка появляется справа, не сдвигая подпись.'],
          ['The check mark keeps its space when hidden.']
        ),
        variant(
          'toggle-row',
          'Текстовый переключатель',
          'Text toggle',
          'Один параметр в широкой и узкой колонке.',
          'The same setting in wide and narrow columns.',
          ['Подписи сокращаются по доступной ширине.'],
          ['Labels shorten to fit the available space.']
        ),
        variant(
          'preset-list',
          'Набор шаблонов',
          'Preset list',
          'Группированный список шаблонов инспектора с превью, активным состоянием и счётчиком.',
          'Grouped inspector template list with previews, active selection, and group counts.',
          ['Рендерится через `PresetList`.', 'Пустые группы не показываются.'],
          ['Rendered via `PresetList`.', 'Empty groups are not rendered.']
        ),
        variant(
          'curve',
          'Кривая с точным вводом',
          'Curve with numeric input',
          'Переместите точку графика или задайте значение в поле.',
          'Move the handle on the graph or enter an exact value.',
          ['У графиков общая ось. Стрелки меняют значение, Shift увеличивает шаг.'],
          ['Curves share an axis. Use arrow keys to adjust values and hold Shift for larger steps.']
        ),
        variant(
          'reference-panel',
          'Группа параметров',
          'Reference panel',
          'Живая группа параметров инспектора на базе раскрывающихся секций, числовых полей и выбора цвета.',
          'Live inspector parameter group built with collapsible disclosures, numeric rows, and color fields.',
          [
            'Собирает `InspectorDisclosureView`, `NumericRow` и `ColorField` в канонической сетке инспектора.',
            'InspectorColumn разделяет группы на независимые колонки при достаточной ширине.',
            'Отображает живые сводки в заголовках секций при изменении значений.',
          ],
          [
            'Combines `InspectorDisclosureView`, `NumericRow`, and `ColorField` in the canonical inspector grid.',
            'InspectorColumn keeps each stack independent when two columns fit.',
            'Updates live inline section summaries as values change.',
          ]
        ),
      ],
      usageContexts: [
        usage(
          'editor.inspector.compact-controls',
          'Редактор изображений > Параметры инспектора',
          'Image editor > Inspector controls',
          [
            'apps/extension/src/ui/color-selector/index.tsx',
            'apps/extension/src/editor/chrome/ui/primitives.tsx',
            'apps/extension/src/editor/chrome/ui/index.tsx',
            'apps/extension/src/editor/inspector/size-controls/row.tsx',
            'apps/extension/src/editor/inspector/elements/collection-filter.tsx',
            'apps/extension/src/editor/workspace/floating/raster-tools.tsx',
            'apps/extension/src/editor/workspace/floating/vector-style-properties.tsx',
          ]
        ),
      ],
      status: 'active',
      previewFidelity: 'canonical',
      canonicalImplementation: 'apps/extension/src/ui/compact-inspector-controls/index.tsx',
      canonicalPreview:
        'apps/extension/src/design-system/previews/compact-inspector-controls/design-system.tsx',
    },
  ];
