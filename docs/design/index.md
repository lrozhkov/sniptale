# Sniptale design reference

This document owns product UI rules and their routing. Shared components and surface-specific owners implement these rules. Working examples and these rules define one reference. Expert review does not imply user approval.

## Общие компоненты редакторов

[Послойный план и критерии качества инспектора](inspector.md)

Общие контролы во всех приложениях получают оформление и поведение по умолчанию. [Границы ответственности и правила переиспользования](../architecture/shared-controls.md) описывают, где менять контрол и как проверять потребителей. Основное popup-меню расширения сохраняет отдельную компоновку.

- На границе рабочей области выбирайте светлый или тёмный режим. Компонент работает без специального класса редактора. Панель, меню и диалог одной операции должны наследовать одни и те же роли. Для портала проверьте фактического родителя. Значения для обеих тем задаёт [общий файл токенов](../../packages/ui/src/styles/design-tokens.css). Базовая высота поля 32 px, радиус 6 px, внутренний отступ группы 6 px. Не дублируйте палитру в инструменте.
- Перед заменой запишите владельца компонента, потребителей, источник значения и все способы изменения. Сверьте черновик, предпросмотр, подтверждение, отмену, сброс, историю, наследование, блокировку и поведение при ошибке. Если меняется только оформление, сохраняйте рабочие обработчики. Для каждого удаляемого элемента укажите, где теперь доступно его действие.
- Разделы инспектора сохраняют иконки. Если подписи не помещаются, оставьте иконки с доступными именами и подсказками. Не повторяйте видимую подпись в подсказке. Управление высотой завершает шапку справа, включая режим задач. Проверяйте узкий и широкий инспектор с прокруткой и без неё. Исключите горизонтальную прокрутку параметров и сдвиг полей.
- Подсвечивайте область действия. У составного поля одна внешняя рамка. При наведении на процент не закрашивайте часть поля отдельно. Заголовок раскрытой группы и содержимое образуют единую поверхность. При фокусе с клавиатуры сохраняйте видимый контур. При клике мышью не оставляйте его после действия. Используйте прямое начертание для подсказок в полях.
- Выбор из двух или трёх коротких вариантов показывайте сразу, если они помещаются. Для небольшого точного диапазона используйте шаговый ввод, для непрерывного — шкалу с точным вводом. Сохраняйте доступ к точному значению при работе с графиком. У фона сначала выбирают источник, затем образец, затем параметры применённого фона. Учитывайте незавершённый импорт.
- На таймлайне выравнивайте Play по центру доступной панели. Время или интервал располагается справа. У выбранной дорожки единый фон заголовка и содержимого. Выделение клипа усиливает контраст текста и тонкой границы. У каждого доступного края одна риска. Сохраняйте отдельные жесты обрезки, растяжения, стыка, появления и затухания.
- После каждого переноса откройте компонент в приложении вместе с соседями. Сравните с исходным поведением в обеих темах при наведении, уходе указателя, вводе, перетаскивании, смене раздела и отмене. Отдельно укажите непроверенные пути. Удаляйте старый вариант только после проверки всех потребителей.

## Read only the relevant section

Identify the surface through [Surface-specific patterns](surfaces.md) first. Then read [Foundations](foundations.md) for applicable shared rules. Read [Localization and text fitting](localization.md) whenever an element displays text. Then use the applicable group below. Open its working example and inspect the required state before implementation.

Read [Compositions](compositions.md) when controls share a parameter editor or screen. Read [Layout adaptation](responsive.md) for resizing, compaction, overflow, and target viewports. Read [Runtime boundaries](runtime.md) for shells, portals, embedded UI, and cross-editor rollout. Do not read all sections for a local control change.

Use [Font families](fonts.md) for replacement and installation, [Field accessories](field-accessories.md) for Clear and dictation, and [Parameter layout](parameter-layout.md) for detailed construction. [Command activation](command-press.md) owns the complete press cycle.

| Task | Rules | Working example |
| --- | --- | --- |
| Typography, spacing, radii, contrast, focus | [Foundations](foundations.md) | [Foundations](../../tooling/design-reference/examples/foundations/index.html) |
| Boolean settings, selection, exclusive radio | [Selection](selection.md) | [Selection](../../tooling/design-reference/examples/selection/index.html) |
| Segments, dropdowns, searchable choices | [Choices](choices-and-surfaces.md) | [Choices](../../tooling/design-reference/examples/choices/index.html) |
| Numbers, ranges, steppers, contextual slider | [Numbers](numbers.md) | [Numbers](../../tooling/design-reference/examples/numbers/index.html) |
| Text, search, validation, form drafts | [Fields](fields.md) | [Fields](../../tooling/design-reference/examples/fields/index.html) |
| Static metadata, copyable values, related projects | [Properties](properties.md) | [Properties](../../tooling/design-reference/examples/properties/index.html) |
| Commands, toolbar tools, press cycle | [Buttons](buttons.md) | [Buttons](../../tooling/design-reference/examples/buttons/index.html) |
| Tabs, categories, structural and information disclosure | [Navigation](navigation.md) | [Navigation](../../tooling/design-reference/examples/navigation/index.html) |
| Menus, anchored editors, dialogs, color transaction | [Layers](layers.md) | [Layers](../../tooling/design-reference/examples/layers/index.html) |
| Object rows, cards, filtering, batch actions | [Collections](collections.md) | [Collections](../../tooling/design-reference/examples/collections/index.html) |
| Timeline, trim, canvas, scrub, native handoffs | [Specialized](specialized.md) | [Specialized](../../tooling/design-reference/examples/specialized/index.html) |
| Adjacent controls and real screen patterns | [Compositions](compositions.md) | [Compositions](../../tooling/design-reference/examples/compositions/index.html) |

See the [Scenario editor design](scenario-editor.md) for guide, tour, and output workflows.

## Authority and boundaries

- The interface supports work: keep it compact, quiet, readable, and predictable.
- Use existing semantic token and localization owners. Do not promote prototype constants into feature-local tokens or duplicate translated strings.
- Popup, timeline, canvas, and embedded surfaces retain their specific patterns. Do not apply generic geometry without checking equivalence.
- Shared controls own their geometry and interaction. Consumers select explicit semantic variants.
- Parameter names remain secondary. Values and meaningful current states remain primary.
- Для обычных команд используйте нейтральное оформление. Активный инструмент получает цвет из `--sniptale-color-accent` текущей темы.
- Preserve commit timing, drafts, Undo, focus, persistence, and specialized mechanics during visual alignment.
- Identify the actual product owner and consumers before implementation. Sandbox module topology does not prescribe product topology.
- If a required state lacks a clear rule or example, record the gap. Do not invent a product contract.

## Use and verification

The [catalog](../../tooling/design-reference/index.html) is the only example index. Each group has one page and one rule entry. Entries route focused subtopics without copying rules. The [tool guide](../../tooling/design-reference/README.md) explains local serving and the runtime boundary. [Verification](verification.md) defines the acceptance checks and unproven integration boundaries. [Coverage](coverage.md) maps inspected product surfaces to this reference.

The layers sandbox demonstrates the complete color and gradient pickers. [Layers](layers.md#color-and-gradient-editors) defines their accepted behavior. Circular checkbox geometry and unrelated glass tuning remain proposed decisions. Do not claim full accessibility compliance from prototype checks.
