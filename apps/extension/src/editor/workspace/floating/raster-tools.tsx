import editIcon from '@iconify-icons/tabler/edit';
import editOffIcon from '@iconify-icons/tabler/edit-off';
import arrowsTransferIcon from '@iconify-icons/tabler/arrows-transfer-up-down';
import arrowsMaximizeIcon from '@iconify-icons/tabler/arrows-maximize';
import aspectRatioIcon from '@iconify-icons/tabler/aspect-ratio';
import { Icon } from '@iconify/react';
import { CanvasToolButtons } from '@sniptale/ui/canvas-tools';
import { ContentToolbarButton, ContentToolbarDivider } from '@sniptale/ui/content-toolbar';
import {
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Check,
  MousePointer2,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  SlidersHorizontal,
  SquareDashedX,
  SquareDashedMousePointer,
  X,
} from 'lucide-react';
import { translate, useAppLocale } from '../../../platform/i18n';
import type { EditorRasterRuntime } from '../../raster-editing/runtime';
import {
  rasterParameterIcons,
  rasterSelectionIcons,
  rasterToolIcons,
} from '../../raster-editing/tool-icons';
import {
  ParameterControl,
  ParameterSample,
  QuickOptionButton,
} from '../../../ui/drawing-tools/parameter';
import { rasterParameters, type RasterParameter } from '../../../features/editor/raster-parameters';
import { NumericValueField } from '../../chrome/ui';
import { CompactColorSelector } from '../../../ui/color-selector';

type RasterSnapshot = ReturnType<EditorRasterRuntime['getSnapshot']>;
type RasterMessage =
  keyof (typeof import('../../../platform/i18n/catalogs/en.json'))['editor']['raster'];
const message = (key: RasterMessage) => translate(`editor.raster.${key}`);
const BUTTON_CLASS = 'aspect-square !h-7 !min-h-7 !w-7 !min-w-7 shrink-0 !p-0';
const OPTIONS_GROUP_CLASS = 'flex shrink-0 items-center gap-1';

const RasterPropertiesDisclosure = createContext<{
  collapsedTool: RasterSnapshot['tool'];
  setCollapsedTool: (tool: RasterSnapshot['tool']) => void;
} | null>(null);

/** Keep property disclosure separate from the canvas editing mode. */
export function RasterToolPropertiesProvider({ children }: { children: ReactNode }) {
  const [collapsedTool, setCollapsedTool] = useState<RasterSnapshot['tool']>(null);
  return (
    <RasterPropertiesDisclosure.Provider value={{ collapsedTool, setCollapsedTool }}>
      {children}
    </RasterPropertiesDisclosure.Provider>
  );
}

/** Read presentation-only disclosure shared by the primary and property rails. */
export function useRasterToolPropertiesDisclosure() {
  return useContext(RasterPropertiesDisclosure);
}

function RasterButton(props: {
  name: RasterMessage;
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  hint?: string;
  title?: string;
}) {
  return (
    <ContentToolbarButton
      type="button"
      tone="property"
      className={BUTTON_CLASS}
      title={props.title ?? [message(props.name), props.hint].filter(Boolean).join('\n')}
      aria-label={message(props.name)}
      aria-pressed={props.active}
      active={props.active ?? false}
      disabled={props.disabled ?? false}
      onClick={props.onClick}
      dataUi={`editor.raster.${props.name}`}
    >
      {props.children}
    </ContentToolbarButton>
  );
}

function RasterGlyph({
  icon,
  size,
}: {
  icon: (typeof rasterToolIcons)[keyof typeof rasterToolIcons];
  size: number;
}) {
  return (
    <Icon
      icon={icon}
      ssr
      aria-hidden
      width={size}
      height={size}
      className="tabler-icon shrink-0"
      style={{ display: 'block' }}
    />
  );
}

function RasterSample({ name, index }: { name: RasterParameter; index: number }) {
  const size = 4 + 4 * index;
  if (name === 'brushSize')
    return <span className="block rounded-full bg-current" style={{ width: size, height: size }} />;
  if (name === 'hardness')
    return (
      <span
        className="block rounded-full bg-current"
        style={{ width: 10, height: 10, filter: `blur(${2 - index}px)` }}
      />
    );
  if (name === 'grow')
    return (
      <span
        className="grid place-items-center rounded-[2px] border border-current"
        style={{ width: 6 + index * 3, height: 6 + index * 3 }}
      >
        <span className="block h-1 w-1 bg-current" />
      </span>
    );
  return (
    <span className="flex gap-px">
      {[0, 1, 2].map((n) => (
        <span
          key={n}
          className="block h-2.5 w-1 rounded-[1px] bg-current"
          style={{ opacity: n <= index ? 1 : 0.22 }}
        />
      ))}
    </span>
  );
}

function RasterNumberField({
  name,
  runtime,
  snapshot,
}: {
  name: RasterParameter;
  runtime: EditorRasterRuntime;
  snapshot: RasterSnapshot;
}) {
  const { unit, min, max, presets } = rasterParameters[name];
  const value = snapshot.settings[name];
  const manual = !snapshot.quickParameters?.[name];
  const label = message(name);
  const id = 'editor.raster.' + name;
  const apply = (next: number) => runtime.updateSettings({ [name]: next });
  return (
    <ParameterControl
      name={name}
      dataUi={id}
      modeId={id + '.mode'}
      min={min}
      max={max}
      unit={unit}
      value={value}
      icon={<RasterGlyph icon={rasterParameterIcons[name]} size={16} />}
      manual={manual}
      onToggle={() => runtime.setQuickParameter(name, manual)}
      label={label}
      presets={presets}
      stepperLabels={{
        decrease: `${label} ${translate('editor.compact.decreaseAriaSuffix')}`,
        increase: `${label} ${translate('editor.compact.increaseAriaSuffix')}`,
      }}
      onPreview={(next) => runtime.previewSettings({ [name]: next })}
      onChange={apply}
    >
      {presets.map((choice, index) => (
        <QuickOptionButton
          key={choice}
          dataUi={id + '.' + choice}
          label={`${label}: ${choice}${unit}`}
          active={choice === value}
          onClick={() => apply(choice)}
        >
          <ParameterSample value={unit === '%' ? `${choice}%` : choice}>
            <RasterSample name={name} index={index} />
          </ParameterSample>
        </QuickOptionButton>
      ))}
    </ParameterControl>
  );
}

function RasterParameters(props: { runtime: EditorRasterRuntime; snapshot: RasterSnapshot }) {
  const { runtime, snapshot } = props;
  const { tool, settings } = snapshot;
  const boundaryRef = useRef<HTMLDivElement>(null);
  const region =
    tool === 'fill' ||
    tool === 'remove-color' ||
    (tool === 'select' && snapshot.selectionMethod === 'wand');
  const paint = tool === 'brush' || tool === 'erase' || tool === 'restore';
  const colorLabel = tool === 'fill' ? message('color') : translate('editor.compact.color');
  return (
    <div ref={boundaryRef} className="flex flex-wrap items-center gap-2">
      {tool === 'select' ? (
        <div role="group" aria-label={message('select')} className={OPTIONS_GROUP_CLASS}>
          {(['rectangle', 'lasso', 'wand'] as const).map((method) => (
            <RasterButton
              key={method}
              name={method}
              hint={message('selectionModifierHint')}
              active={snapshot.selectionMethod === method}
              onClick={() => runtime.setSelectionMethod(method)}
            >
              <RasterGlyph icon={rasterSelectionIcons[method]} size={16} />
            </RasterButton>
          ))}
        </div>
      ) : null}
      {snapshot.maskEditing ? (
        <div className="flex items-center gap-1">
          <span className="text-xs">{message('opacity')}</span>
          <div className="w-[84px] shrink-0" data-ui="editor.raster.maskOpacity">
            <NumericValueField
              label={message('opacity')}
              value={snapshot.maskOpacity ?? 100}
              min={0}
              max={100}
              density="compact"
              unit="%"
              enterBehavior="blur"
              keyboardStep
              onChange={(value) => runtime.setMaskOpacity(value)}
            />
          </div>
        </div>
      ) : tool === 'fill' || tool === 'brush' ? (
        <CompactColorSelector
          className="editor-raster-color"
          pickerOnly
          triggerVariant="swatch"
          title={colorLabel}
          floatingBoundaryRef={boundaryRef}
          floatingPlacement="auto"
          allowAlpha
          allowTransparent={false}
          label={colorLabel}
          value={settings.color}
          onChange={(color) => runtime.updateSettings({ color })}
        />
      ) : null}
      {region ? (
        <div className={OPTIONS_GROUP_CLASS}>
          <RasterNumberField name="tolerance" runtime={runtime} snapshot={snapshot} />
          <RasterNumberField name="grow" runtime={runtime} snapshot={snapshot} />
          <RasterButton
            name="contiguous"
            active={settings.contiguous}
            title={message(settings.contiguous ? 'onlyContiguous' : 'allMatchingAreas')}
            onClick={() => runtime.updateSettings({ contiguous: !settings.contiguous })}
          >
            <RasterGlyph
              icon={
                settings.contiguous
                  ? rasterParameterIcons.contiguous
                  : rasterParameterIcons.disconnected
              }
              size={16}
            />
          </RasterButton>
        </div>
      ) : null}
      {paint ? (
        <div className={OPTIONS_GROUP_CLASS}>
          <RasterNumberField name="brushSize" runtime={runtime} snapshot={snapshot} />
          <RasterNumberField name="hardness" runtime={runtime} snapshot={snapshot} />
        </div>
      ) : null}
      {tool === 'crop' ? (
        <div className="flex items-center gap-2">
          <div
            data-ui="editor.raster.cropRatio"
            role="group"
            aria-label={message('cropRatio')}
            className={OPTIONS_GROUP_CLASS}
          >
            <RasterButton
              name="freeRatio"
              active={snapshot.cropRatio === 'free'}
              onClick={() => runtime.setCropRatio('free')}
            >
              <RasterGlyph icon={arrowsMaximizeIcon} size={16} />
            </RasterButton>
            <RasterButton
              name="originalRatio"
              active={snapshot.cropRatio === 'original'}
              onClick={() => runtime.setCropRatio('original')}
            >
              <RasterGlyph icon={aspectRatioIcon} size={16} />
            </RasterButton>
          </div>
          <ContentToolbarDivider className="!m-0 !h-5" />
          <div className={OPTIONS_GROUP_CLASS}>
            <RasterButton
              name="applyCrop"
              hint="Enter"
              disabled={!snapshot.cropPending}
              onClick={() => {
                void runtime.applyCrop();
              }}
            >
              <Check size={16} />
            </RasterButton>
            <RasterButton name="cancelCrop" hint="Esc" onClick={() => runtime.cancelCrop()}>
              <X size={16} />
            </RasterButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Render exclusive raster tools in the existing primary toolbar. */
export function EditorRasterTools(props: {
  runtime: EditorRasterRuntime;
  onOpenAdjustments?: (targetId: string) => void;
}) {
  useAppLocale();
  const { runtime } = props;
  const disclosure = useRasterToolPropertiesDisclosure();
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  if (!snapshot.editing) return null;
  const tools = [
    { tool: 'brush', name: 'brush' },
    { tool: 'select', name: 'select' },
    { tool: 'fill', name: 'fill' },
    { tool: 'remove-color', name: 'removeColor' },
    { tool: 'erase', name: 'erase' },
    { tool: 'restore', name: 'restore' },
    { tool: 'crop', name: 'crop' },
  ] as const;
  return (
    <div
      data-ui="editor.raster.toolbar"
      title={snapshot.targetName}
      aria-busy={snapshot.busy}
      className="contents"
    >
      <CanvasToolButtons
        dataUi="editor.raster"
        actions={[
          {
            id: 'cursor',
            label: message('cursor'),
            icon: <MousePointer2 size={18} />,
            active: snapshot.tool === null,
            onSelect: () => runtime.selectTool(null),
          },
        ]}
      />
      <ContentToolbarDivider />
      <CanvasToolButtons
        dataUi="editor.raster"
        actions={tools
          .filter(({ tool }) => !snapshot.filterMaskSelection || tool === 'select')
          .filter(({ tool }) => !snapshot.maskEditing || tool === 'brush' || tool === 'erase')
          .map(({ tool, name }) => ({
            id: name,
            label:
              tool === 'select'
                ? `${message(name)}\n${message('selectionModifierHint')}`
                : message(name),
            icon: <RasterGlyph icon={rasterToolIcons[tool]} size={18} />,
            active: snapshot.tool === tool,
            onSelect: () => {
              if (snapshot.tool === tool) {
                disclosure?.setCollapsedTool(disclosure.collapsedTool === tool ? null : tool);
                return;
              }
              if (runtime.getSnapshot().busy) return;
              disclosure?.setCollapsedTool(null);
              runtime.selectTool(tool);
            },
          }))}
      />
      <ContentToolbarDivider />
      {snapshot.filterMaskSelection ? (
        <span className="text-xs">{translate('editor.layerEffects.filterMask')}</span>
      ) : !snapshot.maskEditing ? (
        <>
          <CanvasToolButtons
            dataUi="editor.raster"
            actions={[
              {
                id: 'flipHorizontal',
                label: message('flipHorizontal'),
                icon: <FlipHorizontal2 size={18} />,
                onSelect: () => {
                  if (!runtime.getSnapshot().busy) void runtime.flipHorizontal();
                },
              },
              {
                id: 'flipVertical',
                label: message('flipVertical'),
                icon: <FlipVertical2 size={18} />,
                onSelect: () => {
                  if (!runtime.getSnapshot().busy) void runtime.flipVertical();
                },
              },
              {
                id: 'adjustments',
                label: message('adjustments'),
                icon: <SlidersHorizontal size={18} />,
                onSelect: () => {
                  if (!runtime.getSnapshot().busy && snapshot.targetId)
                    props.onOpenAdjustments?.(snapshot.targetId);
                },
              },
            ]}
          />
          <ContentToolbarDivider />
        </>
      ) : (
        <span className="text-xs">{translate('editor.toolbar.layerMask')}</span>
      )}
      <ContentToolbarButton
        dataUi="editor.raster.exit"
        title={message('exitEditing')}
        aria-label={message('exitEditing')}
        onClick={() =>
          snapshot.filterMaskSelection ? runtime.exitEditing() : runtime.finishEditing()
        }
      >
        <Icon icon={editOffIcon} ssr aria-hidden width={18} height={18} />
      </ContentToolbarButton>
    </div>
  );
}

/** Commands for the accepted pixel mask have their own contextual strip. */
export function EditorRasterSelectionActions({
  runtime,
  createMask,
}: {
  runtime: EditorRasterRuntime;
  createMask?: (() => boolean) | null;
}) {
  useAppLocale();
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  if (!snapshot.editing || snapshot.selection === 'none') return null;
  const active = snapshot.selection === 'active';
  return (
    <div
      data-ui="editor.raster.selection-actions"
      aria-busy={snapshot.busy}
      className={OPTIONS_GROUP_CLASS}
    >
      <ContentToolbarButton
        dataUi="editor.raster.invertSelection"
        tone="utility"
        className={BUTTON_CLASS}
        title={message('invertSelection')}
        aria-label={message('invertSelection')}
        disabled={!active}
        onClick={() => {
          if (!runtime.getSnapshot().busy) runtime.invertSelection();
        }}
      >
        <Icon icon={arrowsTransferIcon} ssr aria-hidden width={16} height={16} />
      </ContentToolbarButton>
      {snapshot.filterMaskSelection ? (
        <ContentToolbarButton
          dataUi="editor.raster.confirmFilterMask"
          className="!h-7 !min-h-7 !w-auto shrink-0 gap-1 !px-2 text-xs whitespace-nowrap"
          tone="utility"
          title={translate('editor.layerEffects.filterMaskApply')}
          disabled={!active || snapshot.busy || !createMask}
          onClick={createMask ?? undefined}
        >
          <Check size={16} aria-hidden />
          {translate('editor.layerEffects.filterMaskApply')}
        </ContentToolbarButton>
      ) : (
        <ContentToolbarButton
          dataUi="editor.raster.copySelected"
          tone="utility"
          className={BUTTON_CLASS}
          title={message('copySelected')}
          aria-label={message('copySelected')}
          disabled={!active}
          onClick={() => {
            if (!runtime.getSnapshot().busy) void runtime.copySelected();
          }}
        >
          <Copy size={16} />
        </ContentToolbarButton>
      )}
      {!snapshot.filterMaskSelection && active && createMask ? (
        <ContentToolbarButton
          dataUi="editor.raster.createMask"
          tone="utility"
          className={BUTTON_CLASS}
          title={message('createMask')}
          aria-label={message('createMask')}
          disabled={snapshot.busy}
          onClick={createMask}
        >
          <SquareDashedMousePointer size={16} aria-hidden />
        </ContentToolbarButton>
      ) : null}
      <ContentToolbarButton
        dataUi="editor.raster.clearSelection"
        tone="utility"
        className={BUTTON_CLASS}
        title={message('clearSelection')}
        aria-label={message('clearSelection')}
        onClick={() => {
          if (!runtime.getSnapshot().busy) runtime.clearSelection();
        }}
      >
        <SquareDashedX size={16} />
      </ContentToolbarButton>
    </div>
  );
}

/** Show the entry command or the selected raster tool's properties below the primary rail. */
export function EditorRasterProperties(props: { runtime: EditorRasterRuntime }) {
  useAppLocale();
  const { runtime } = props;
  const disclosure = useRasterToolPropertiesDisclosure();
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  if (!snapshot.available) return null;
  const blocked = snapshot.permission !== 'allowed';
  if (!snapshot.editing)
    return (
      <div className="flex w-64 max-w-full flex-wrap items-center gap-2">
        {blocked ? (
          <>
            <span className="max-w-64 px-2 text-xs">{message('contentLocked')}</span>
            <ContentToolbarButton
              dataUi="editor.raster.allowContentEditing"
              data-popup-hint={message('allowContentEditing')}
              tone="utility"
              className="!h-auto !min-h-7 !w-full !px-3 py-1 text-xs whitespace-normal"
              onClick={() => runtime.allowContentEditing()}
            >
              {message('allowContentEditing')}
            </ContentToolbarButton>
          </>
        ) : (
          <ContentToolbarButton
            dataUi="editor.raster.enter"
            data-popup-hint={message('edit')}
            tone="utility"
            className="!h-7 !min-h-7 !w-full !px-3 gap-1.5 text-xs"
            onClick={() => {
              disclosure?.setCollapsedTool(null);
              runtime.enterEditing();
            }}
          >
            <Icon icon={editIcon} ssr aria-hidden width={16} height={16} />
            <span className="min-w-0 truncate">{message('edit')}</span>
          </ContentToolbarButton>
        )}
      </div>
    );
  if ((!snapshot.tool || disclosure?.collapsedTool === snapshot.tool) && !snapshot.error)
    return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-ui="editor.raster.properties">
      <div role="group" aria-busy={snapshot.busy} className="contents">
        <RasterParameters runtime={runtime} snapshot={snapshot} />
      </div>
      {snapshot.busy ? (
        <span role="status" className="sr-only">
          {message('busy')}
        </span>
      ) : null}
      {snapshot.error ? (
        <span role="alert" className="max-w-52 text-xs">
          {message('failed')}
        </span>
      ) : null}
    </div>
  );
}
