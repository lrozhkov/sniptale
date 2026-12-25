import { useState } from 'react';
import {
  ArrowRight,
  Crop,
  Eye,
  EyeOff,
  Lock,
  MousePointer2,
  Redo2,
  RotateCcw,
  Trash2,
  Type,
  Undo2,
  Unlock,
} from 'lucide-react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import {
  EditorBackButton,
  EditorDivider,
  EditorIconButton,
  EditorToolbarSection,
  EditorToolbarShell,
} from '@sniptale/ui/editor-chrome';
import { FloatingChromeToolbar } from '@sniptale/ui/floating-chrome';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AutosaveControl } from '@sniptale/ui/autosave-control';
import { documentAutosaveLabels } from '../../../ui/document-autosave-labels';
import { translate, type AppLocale } from '../../../platform/i18n';
import { designSystemPreview, type DesignSystemVariantPreview } from '../support/provider';

type PreviewToolId = 'select' | 'arrow' | 'text' | 'crop';

interface PreviewLayer {
  id: string;
  nameRu: string;
  nameEn: string;
  visible: boolean;
  locked: boolean;
}

const TOOL_ITEMS: ReadonlyArray<{
  id: PreviewToolId;
  labelRu: string;
  labelEn: string;
  icon: typeof MousePointer2;
}> = [
  { id: 'select', labelRu: 'Выбор', labelEn: 'Select', icon: MousePointer2 },
  { id: 'arrow', labelRu: 'Стрелка', labelEn: 'Arrow', icon: ArrowRight },
  { id: 'text', labelRu: 'Текст', labelEn: 'Text', icon: Type },
  { id: 'crop', labelRu: 'Кадрирование', labelEn: 'Crop', icon: Crop },
];

const INITIAL_LAYERS: readonly PreviewLayer[] = [
  { id: 'callout', nameRu: 'Выноска #1', nameEn: 'Callout #1', visible: true, locked: false },
  { id: 'frame', nameRu: 'Фон и рамка', nameEn: 'Background frame', visible: true, locked: true },
];

function EditorToolbarLivePreview({ locale }: { locale: AppLocale }) {
  const isRu = locale === 'ru';
  const [history, setHistory] = useState<PreviewToolId[]>(['select']);
  const [cursor, setCursor] = useState(0);

  const activeTool = history[cursor] ?? 'select';
  const canUndo = cursor > 0;
  const canRedo = cursor < history.length - 1;
  const activeToolMeta = TOOL_ITEMS.find((item) => item.id === activeTool) ?? TOOL_ITEMS[0]!;

  const selectTool = (tool: PreviewToolId) => {
    if (tool === activeTool) {
      return;
    }
    const nextHistory = [...history.slice(0, cursor + 1), tool];
    setHistory(nextHistory);
    setCursor(nextHistory.length - 1);
  };

  const undo = () => {
    if (canUndo) {
      setCursor((value) => value - 1);
    }
  };

  const redo = () => {
    if (canRedo) {
      setCursor((value) => value + 1);
    }
  };

  const reset = () => {
    setHistory(['select']);
    setCursor(0);
  };

  return (
    <div
      data-ui="design-system.editor-chrome.toolbar-preview"
      className="w-full max-w-full overflow-hidden rounded-[var(--sniptale-radius-md)] border
        border-[color:var(--sniptale-control-edge)] bg-[var(--sniptale-color-surface-panel)]
        font-[family-name:var(--sniptale-font-interface)]"
    >
      <EditorToolbarShell className="flex-wrap items-center gap-y-1.5 border-b-0 px-2.5 py-2 shadow-none">
        <EditorToolbarSection dataUi="design-system.editor-chrome.tools">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const label = isRu ? item.labelRu : item.labelEn;
            const active = activeTool === item.id;
            return (
              <EditorIconButton
                key={item.id}
                title={label}
                active={active}
                aria-pressed={active}
                onClick={() => selectTool(item.id)}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              </EditorIconButton>
            );
          })}
        </EditorToolbarSection>

        <EditorDivider className="mx-1.5 h-6 self-center" />

        <EditorToolbarSection dataUi="design-system.editor-chrome.history">
          <EditorIconButton
            variant="utility"
            title={isRu ? 'Отменить' : 'Undo'}
            disabled={!canUndo}
            onClick={undo}
          >
            <Undo2 size={18} strokeWidth={1.75} aria-hidden="true" />
          </EditorIconButton>
          <EditorIconButton
            variant="utility"
            title={isRu ? 'Повторить' : 'Redo'}
            disabled={!canRedo}
            onClick={redo}
          >
            <Redo2 size={18} strokeWidth={1.75} aria-hidden="true" />
          </EditorIconButton>
          <EditorIconButton
            variant="utility"
            danger
            title={isRu ? 'Сбросить к исходному' : 'Reset to original'}
            disabled={!canUndo}
            onClick={reset}
          >
            <RotateCcw size={18} strokeWidth={1.75} aria-hidden="true" />
          </EditorIconButton>
        </EditorToolbarSection>

        <div
          role="status"
          data-ui="design-system.editor-chrome.toolbar-status"
          className="ml-auto flex min-w-0 items-center gap-2 px-1.5 [font:var(--sniptale-control-value-font)]
            tabular-nums text-[var(--sniptale-color-text-secondary)]"
        >
          <span className="truncate text-[var(--sniptale-color-text-primary)]">
            {isRu ? activeToolMeta.labelRu : activeToolMeta.labelEn}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {isRu ? `Шаг ${cursor + 1}/${history.length}` : `Step ${cursor + 1}/${history.length}`}
          </span>
        </div>
      </EditorToolbarShell>
    </div>
  );
}

function LayerActionsLivePreview({ locale }: { locale: AppLocale }) {
  const isRu = locale === 'ru';
  const [layers, setLayers] = useState<PreviewLayer[]>(() =>
    INITIAL_LAYERS.map((item) => ({ ...item }))
  );

  const toggleVisibility = (id: string) => {
    setLayers((current) =>
      current.map((layer) => (layer.id === id ? { ...layer, visible: !layer.visible } : layer))
    );
  };

  const toggleLock = (id: string) => {
    setLayers((current) =>
      current.map((layer) => (layer.id === id ? { ...layer, locked: !layer.locked } : layer))
    );
  };

  const deleteLayer = (id: string) => {
    setLayers((current) => current.filter((layer) => layer.id !== id));
  };

  const restoreLayers = () => {
    setLayers(INITIAL_LAYERS.map((item) => ({ ...item })));
  };

  return (
    <CommandPressScope value={true}>
      <div
        data-ui="design-system.editor-chrome.layer-actions-preview"
        className="w-full max-w-[420px] rounded-[var(--sniptale-radius-md)] border
          border-[color:var(--sniptale-control-edge)] bg-[var(--sniptale-color-surface-panel)]
          p-2 font-[family-name:var(--sniptale-font-interface)]"
      >
        <div className="flex flex-col gap-1.5">
          {layers.map((layer) => {
            const name = isRu ? layer.nameRu : layer.nameEn;
            const statusText = layer.locked
              ? isRu
                ? 'Заблокирован'
                : 'Locked'
              : layer.visible
                ? isRu
                  ? 'Видим'
                  : 'Visible'
                : isRu
                  ? 'Скрыт'
                  : 'Hidden';
            return (
              <div
                key={layer.id}
                data-ui={`design-system.editor-chrome.layer-row.${layer.id}`}
                className="flex min-w-0 items-center gap-2 rounded-[var(--sniptale-control-radius)] border
                  border-[color:var(--sniptale-control-edge)]
                  bg-[var(--sniptale-color-field)] px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-[13px] leading-[18px] font-medium
                    text-[var(--sniptale-color-text-primary)]"
                  >
                    {name}
                  </div>
                  <div className="truncate text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                    {statusText}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <EditorIconButton
                    variant="utility"
                    title={
                      layer.visible
                        ? isRu
                          ? `Скрыть слой: ${name}`
                          : `Hide layer: ${name}`
                        : isRu
                          ? `Показать слой: ${name}`
                          : `Show layer: ${name}`
                    }
                    active={!layer.visible}
                    aria-pressed={!layer.visible}
                    disabled={layer.locked}
                    onClick={() => toggleVisibility(layer.id)}
                  >
                    {layer.visible ? (
                      <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </EditorIconButton>
                  <EditorIconButton
                    variant="utility"
                    title={
                      layer.locked
                        ? isRu
                          ? `Разблокировать слой: ${name}`
                          : `Unlock layer: ${name}`
                        : isRu
                          ? `Заблокировать слой: ${name}`
                          : `Lock layer: ${name}`
                    }
                    active={layer.locked}
                    aria-pressed={layer.locked}
                    onClick={() => toggleLock(layer.id)}
                  >
                    {layer.locked ? (
                      <Lock size={15} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Unlock size={15} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </EditorIconButton>
                  <EditorDivider className="mx-0.5 h-5 self-center" />
                  <EditorIconButton
                    variant="utility"
                    danger
                    title={isRu ? `Удалить слой: ${name}` : `Delete layer: ${name}`}
                    disabled={layer.locked}
                    onClick={() => deleteLayer(layer.id)}
                  >
                    <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
                  </EditorIconButton>
                </div>
              </div>
            );
          })}
        </div>

        {layers.length < INITIAL_LAYERS.length ? (
          <div
            className="mt-2 flex items-center justify-between border-t border-[color:var(--sniptale-control-edge)]
            pt-2"
          >
            <span className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
              {isRu ? 'Слой удалён из списка' : 'Layer removed from list'}
            </span>
            <EditorIconButton
              variant="utility"
              title={isRu ? 'Восстановить слои' : 'Restore layers'}
              onClick={restoreLayers}
            >
              <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
            </EditorIconButton>
          </div>
        ) : null}
      </div>
    </CommandPressScope>
  );
}

function AutosavePreview({ locale }: { locale: AppLocale }) {
  const [enabled, setEnabled] = useState(true);
  const labels = documentAutosaveLabels(locale);
  return (
    <CommandPressScope value>
      <FloatingChromeToolbar role="toolbar" aria-label={labels.title} className="w-fit">
        <AutosaveControl
          enabled={enabled}
          state="saved"
          onChange={setEnabled}
          labels={{
            ...labels,
            errorDescription: translate('editor.documentActions.saveErrorDescription', locale),
            conflict: translate('editor.documentActions.conflictDescription', locale),
          }}
        />
        <span className="pr-1 text-xs">{enabled ? labels.saved : labels.paused}</span>
      </FloatingChromeToolbar>
    </CommandPressScope>
  );
}

function BackButtonPreview({ locale }: { locale: AppLocale }) {
  const [detail, setDetail] = useState(true);
  const title = locale === 'ru' ? 'Настройки слоя' : 'Layer settings';
  return (
    <CommandPressScope value>
      {detail ? (
        <div className="flex items-center gap-2">
          <EditorBackButton
            label={locale === 'ru' ? 'Назад к слоям' : 'Back to layers'}
            onBack={() => setDetail(false)}
          />
          <span className="text-sm font-medium">{title}</span>
        </div>
      ) : (
        <ProductActionButton tone="secondary" compact onClick={() => setDetail(true)}>
          {title}
        </ProductActionButton>
      )}
    </CommandPressScope>
  );
}

export function buildEditorChromeSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.editor-chrome',
      'toolbar',
      <EditorToolbarLivePreview key={`toolbar-${locale}`} locale={locale} />
    ),
    designSystemPreview(
      'shared.ui.editor-chrome',
      'layer-actions',
      <LayerActionsLivePreview key={`layers-${locale}`} locale={locale} />
    ),
    designSystemPreview('shared.ui.editor-chrome', 'autosave', <AutosavePreview locale={locale} />),
    designSystemPreview('shared.ui.editor-chrome', 'back', <BackButtonPreview locale={locale} />),
  ];
}
