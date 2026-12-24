import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useId, useState } from 'react';
import {
  Download,
  Grid2x2,
  Layers3,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Wallpaper,
} from 'lucide-react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { EditorDivider, EditorIconButton } from '@sniptale/ui/editor-chrome';
import {
  InspectorShellFrame,
  InspectorShellHeaderAction,
  InspectorShellHeaderSegment,
  InspectorShellPanel,
} from '@sniptale/ui/inspector-shell';
import type { AppLocale } from '../../../platform/i18n';
import { designSystemPreview, type DesignSystemVariantPreview } from '../support/provider';

type InspectorSectionId = 'frame' | 'layers' | 'export';

interface InspectorSectionMeta {
  id: InspectorSectionId;
  icon: typeof Wallpaper;
  labelRu: string;
  labelEn: string;
  subtitleRu: string;
  subtitleEn: string;
  detailRu: string;
  detailEn: string;
}

const SECTIONS: readonly InspectorSectionMeta[] = [
  {
    id: 'frame',
    icon: Wallpaper,
    labelRu: 'Фон и рамка',
    labelEn: 'Background & frame',
    subtitleRu: 'Отступ 24px · Скругление 12px',
    subtitleEn: 'Padding 24px · Radius 12px',
    detailRu: 'Параметры холста и обводки снимка',
    detailEn: 'Canvas padding and frame styling',
  },
  {
    id: 'layers',
    icon: Layers3,
    labelRu: 'Слои',
    labelEn: 'Layers',
    subtitleRu: '3 объекта на холсте',
    subtitleEn: '3 objects on canvas',
    detailRu: 'Порядок аннотаций и видимость элементов',
    detailEn: 'Annotation order and element visibility',
  },
  {
    id: 'export',
    icon: Download,
    labelRu: 'Экспорт',
    labelEn: 'Export',
    subtitleRu: 'PNG 2× · 1920×1080',
    subtitleEn: 'PNG 2× · 1920×1080',
    detailRu: 'Формат файла и сохранение в библиотеку',
    detailEn: 'Output format and library export',
  },
];

const EXPANDED_WIDTH_CLASS = 'w-[min(220px,68%)] sm:w-[244px]';
const COLLAPSED_WIDTH_CLASS = 'w-14';

function CollapsibleInspectorShellPreview({ locale }: { locale: AppLocale }) {
  const isRu = locale === 'ru';
  const panelId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState<InspectorSectionId>('frame');
  const [gridEnabled, setGridEnabled] = useState(false);

  const currentSection = SECTIONS.find((item) => item.id === activeSection) ?? SECTIONS[0]!;
  const isDefaultState = !collapsed && activeSection === 'frame' && !gridEnabled;

  const toggleCollapsed = () => setCollapsed((value) => !value);
  const resetState = () => {
    setCollapsed(false);
    setActiveSection('frame');
    setGridEnabled(false);
  };

  return (
    <div
      data-ui="design-system.inspector-shell.live-preview"
      className="w-full max-w-[560px] overflow-hidden rounded-[var(--sniptale-radius-lg)] border
        border-[color:var(--sniptale-control-edge)] bg-[var(--sniptale-color-surface-canvas)]
        font-[family-name:var(--sniptale-font-interface)]"
    >
      <div
        className="flex min-w-0 items-center border-b border-[color:var(--sniptale-control-edge)]
        bg-[var(--sniptale-color-surface-panel)]"
      >
        <InspectorShellHeaderSegment
          collapsed={collapsed}
          expandedWidthClassName={EXPANDED_WIDTH_CLASS}
          collapsedWidthClassName={COLLAPSED_WIDTH_CLASS}
          className={collapsed ? 'justify-center px-0' : 'px-3'}
          dataUi="design-system.inspector-shell.header-segment"
        >
          {collapsed ? (
            <InspectorShellHeaderAction
              title={isRu ? 'Развернуть панель инспектора' : 'Expand inspector panel'}
              aria-expanded={false}
              aria-controls={panelId}
              onClick={toggleCollapsed}
              dataUi="design-system.inspector-shell.expand-action"
            >
              <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
            </InspectorShellHeaderAction>
          ) : (
            <>
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-[13px] leading-[18px] font-medium
                  text-[var(--sniptale-color-text-primary)]"
                >
                  {isRu ? currentSection.labelRu : currentSection.labelEn}
                </div>
                <div className="truncate text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                  {isRu ? currentSection.subtitleRu : currentSection.subtitleEn}
                </div>
              </div>
              <InspectorShellHeaderAction
                title={isRu ? 'Свернуть панель инспектора' : 'Collapse inspector panel'}
                aria-expanded={true}
                aria-controls={panelId}
                onClick={toggleCollapsed}
                className="ml-2"
                dataUi="design-system.inspector-shell.collapse-action"
              >
                <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
              </InspectorShellHeaderAction>
            </>
          )}
        </InspectorShellHeaderSegment>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3">
          <span className="truncate text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
            {isRu ? 'Рабочая область' : 'Workspace'}
          </span>
          <InspectorShellHeaderAction
            variant="surface"
            title={isRu ? 'Сбросить состояние панели' : 'Reset panel state'}
            disabled={isDefaultState}
            onClick={resetState}
            dataUi="design-system.inspector-shell.reset-action"
          >
            <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
          </InspectorShellHeaderAction>
        </div>
      </div>

      <div className="flex min-h-[196px] min-w-0">
        <InspectorShellFrame
          collapsed={collapsed}
          expandedWidthClassName={EXPANDED_WIDTH_CLASS}
          collapsedWidthClassName={COLLAPSED_WIDTH_CLASS}
          dataUi="design-system.inspector-shell.frame"
        >
          <InspectorShellPanel id={panelId} dataUi="design-system.inspector-shell.panel">
            {collapsed ? (
              <CommandPressScope value={true}>
                <div
                  data-ui="design-system.inspector-shell.compact-rail"
                  className="flex flex-1 flex-col items-center gap-1.5 py-2.5"
                >
                  {SECTIONS.map((section) => {
                    const Icon = section.icon;
                    const label = isRu ? section.labelRu : section.labelEn;
                    const active = activeSection === section.id;
                    return (
                      <EditorIconButton
                        key={section.id}
                        title={label}
                        active={active}
                        aria-pressed={active}
                        onClick={() => setActiveSection(section.id)}
                      >
                        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                      </EditorIconButton>
                    );
                  })}
                  <EditorDivider vertical={false} className="my-0.5 w-8 self-center" />
                  <EditorIconButton
                    variant="utility"
                    title={isRu ? 'Сетка выравнивания' : 'Alignment grid'}
                    active={gridEnabled}
                    aria-pressed={gridEnabled}
                    onClick={() => setGridEnabled((value) => !value)}
                  >
                    <Grid2x2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  </EditorIconButton>
                </div>
              </CommandPressScope>
            ) : (
              <div
                data-ui="design-system.inspector-shell.expanded-content"
                className="flex flex-1 flex-col gap-1.5 p-2.5"
              >
                {SECTIONS.map((section) => {
                  const Icon = section.icon;
                  const label = isRu ? section.labelRu : section.labelEn;
                  const active = activeSection === section.id;
                  return (
                    <ProductActionButton
                      tone="toggle"
                      compact
                      active={active}
                      key={section.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveSection(section.id)}
                      className="w-full !justify-start gap-2"
                    >
                      <Icon size={15} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                    </ProductActionButton>
                  );
                })}

                <EditorDivider vertical={false} className="my-1" />

                <ProductActionButton
                  tone="toggle"
                  compact
                  active={gridEnabled}
                  type="button"
                  aria-pressed={gridEnabled}
                  onClick={() => setGridEnabled((value) => !value)}
                  className="w-full !justify-start gap-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Grid2x2 size={14} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {isRu ? 'Сетка выравнивания' : 'Alignment grid'}
                    </span>
                  </span>
                  <span
                    className="shrink-0 [font:var(--sniptale-control-value-font)]
                    text-[var(--sniptale-color-accent)]"
                  >
                    {gridEnabled ? (isRu ? 'Вкл' : 'On') : isRu ? 'Выкл' : 'Off'}
                  </span>
                </ProductActionButton>
              </div>
            )}
          </InspectorShellPanel>
        </InspectorShellFrame>

        <div
          role="status"
          data-ui="design-system.inspector-shell.workspace-summary"
          className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-4"
        >
          <div className="truncate text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
            {isRu ? currentSection.labelRu : currentSection.labelEn}
          </div>
          <div className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
            {isRu ? currentSection.detailRu : currentSection.detailEn}
          </div>
          <div
            className="mt-1 [font:var(--sniptale-control-value-font)] tabular-nums
            text-[var(--sniptale-color-text-muted)]"
          >
            {collapsed
              ? isRu
                ? 'Режим: компактная полоса'
                : 'Mode: compact rail'
              : isRu
                ? 'Режим: развёрнутый'
                : 'Mode: expanded'}
            {' · '}
            {gridEnabled ? (isRu ? 'Сетка вкл' : 'Grid on') : isRu ? 'Сетка выкл' : 'Grid off'}
          </div>
        </div>
      </div>
    </div>
  );
}

export function buildInspectorShellSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.inspector-shell',
      'collapsible-panel',
      <CollapsibleInspectorShellPreview key={`inspector-${locale}`} locale={locale} />
    ),
  ];
}
