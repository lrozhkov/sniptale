import { DrawingParameterContext } from '../../ui/drawing-tools/parameter';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { FontField } from '../../ui/font-field';
import { pauseDrawingInputForFontSearch } from './object/text-input';
import {
  DRAWING_ARROW_WIDTHS,
  DRAWING_MARKER_WIDTHS,
  DRAWING_OUTLINE_WIDTHS,
  DRAWING_PENCIL_WIDTHS,
  type DrawingFontFamily,
  type DrawingToolDefaults,
} from '../../features/drawing/public';
import {
  createDefaultDrawingPaletteState,
  loadDrawingPaletteState,
  subscribeToDrawingPaletteState,
} from '../../composition/persistence/drawing-palette';
import {
  ArrowWidthModeOptions,
  ArrowDrawDirectionOption,
  DrawingColorOptions,
  DrawingBlurStrengthOptions,
  DrawingOptionsDivider,
  DrawingShapeFillOptions,
  DrawingShapeOptions,
  DrawingTextOptions,
  DrawingWidthOptions,
  MarkerOpacityOptions,
} from '../../ui/drawing-tools/options';
import { DrawingSimplifyOptions } from '../../ui/drawing-tools/simplify-options';
import { translate } from '../../platform/i18n';
import { getColorAlpha } from '@sniptale/foundation/color';
import {
  markerColorAtOpacity,
  markerColorPatch,
  markerVisibleColor,
} from '../../ui/drawing-tools/marker-color';
import { useEditorStore } from '../state/useEditorStore';

type ConfigurableTool = keyof DrawingToolDefaults;
type DrawingOptionsTool = ConfigurableTool | 'blur' | 'selection';
type DrawingSettingsChange = {
  [Tool in ConfigurableTool]: [tool: Tool, patch: Partial<DrawingToolDefaults[Tool]>];
}[ConfigurableTool];
type DrawingSettingsUpdate = (...change: DrawingSettingsChange) => void;
type DrawingColorContext = {
  colors: readonly string[];
  floatingBoundaryRef: RefObject<HTMLElement | null>;
  floatingPlacement: 'auto';
  vertical: false;
};

const EDITOR_DRAWING_OPTIONS_CLASS_NAME = [
  'flex h-7 flex-row items-center gap-2 overflow-x-auto overflow-y-hidden px-1',
  '[&_button:active]:!transform-none [&_button:active]:!translate-y-0',
].join(' ');

function useDrawingPalette() {
  const [colors, setColors] = useState<readonly string[]>(
    () => createDefaultDrawingPaletteState().colors
  );
  useEffect(() => {
    let active = true;
    let observedChange = false;
    void loadDrawingPaletteState().then((state) => {
      if (active && !observedChange) setColors(state.colors);
    });
    const unsubscribe = subscribeToDrawingPaletteState((state) => {
      observedChange = true;
      if (active) setColors(state.colors);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return colors;
}

function PencilOptions(props: {
  settings: DrawingToolDefaults['pencil'];
  common: DrawingColorContext;
  update: DrawingSettingsUpdate;
  preview: DrawingSettingsUpdate;
}) {
  return (
    <>
      <DrawingWidthOptions
        tool="pencil"
        value={props.settings.width}
        values={DRAWING_PENCIL_WIDTHS}
        onChange={(width) => props.update('pencil', { width })}
      />
      <DrawingOptionsDivider vertical={false} />
      <DrawingColorOptions
        allowAlpha
        {...props.common}
        label={translate('content.toolbar.drawingColor')}
        value={props.settings.color}
        onSelect={(color) => props.update('pencil', { color })}
        onPreview={(color) => props.preview('pencil', { color })}
      />
    </>
  );
}

function MarkerOptions(props: {
  settings: DrawingToolDefaults['marker'];
  common: DrawingColorContext;
  update: DrawingSettingsUpdate;
  preview: DrawingSettingsUpdate;
}) {
  const visibleColor = markerVisibleColor(props.settings.color, props.settings.opacity);
  const previewOriginRef = useRef<{ color: string; opacity: number } | null>(null);
  return (
    <>
      <DrawingWidthOptions
        tool="marker"
        value={props.settings.width}
        values={DRAWING_MARKER_WIDTHS}
        onChange={(width) => props.update('marker', { width })}
      />
      <DrawingOptionsDivider vertical={false} />
      <MarkerOpacityOptions
        value={getColorAlpha(visibleColor) ?? 1}
        onChange={(opacity) => props.update('marker', markerColorAtOpacity(visibleColor, opacity))}
      />
      <DrawingOptionsDivider vertical={false} />
      <DrawingColorOptions
        allowAlpha
        {...props.common}
        label={translate('content.toolbar.drawingColor')}
        value={visibleColor}
        onSelect={(color) => {
          previewOriginRef.current = null;
          props.update('marker', markerColorPatch(color));
        }}
        onPreview={(color) => {
          previewOriginRef.current ??= {
            color: props.settings.color,
            opacity: props.settings.opacity,
          };
          props.preview('marker', markerColorPatch(color));
        }}
        onPreviewReset={() => {
          const origin = previewOriginRef.current;
          previewOriginRef.current = null;
          if (origin) props.preview('marker', origin);
        }}
      />
    </>
  );
}

function ShapeOptions(props: {
  compound: boolean;
  settings: DrawingToolDefaults['shape'];
  common: DrawingColorContext;
  update: DrawingSettingsUpdate;
  preview: DrawingSettingsUpdate;
}) {
  return (
    <>
      {props.compound ? null : (
        <>
          <DrawingShapeOptions
            value={props.settings.kind}
            onChange={(kind) => props.update('shape', { kind })}
          />
          <DrawingOptionsDivider vertical={false} />
        </>
      )}
      <DrawingWidthOptions
        tool="shape"
        value={props.settings.width}
        values={DRAWING_OUTLINE_WIDTHS}
        onChange={(width) => props.update('shape', { width })}
      />
      <DrawingOptionsDivider vertical={false} />
      <DrawingColorOptions
        allowAlpha
        {...props.common}
        label={translate('content.toolbar.drawingColor')}
        value={props.settings.color}
        onSelect={(color) => props.update('shape', { color })}
        onPreview={(color) => props.preview('shape', { color })}
      />
      <DrawingOptionsDivider vertical={false} />
      <DrawingShapeFillOptions
        {...props.common}
        value={props.settings.fillColor}
        onChange={(fillColor) => props.update('shape', { fillColor })}
        onPreview={(fillColor) => props.preview('shape', { fillColor })}
      />
    </>
  );
}

function ArrowOptions(props: {
  settings: DrawingToolDefaults['arrow'];
  drawFromTip: boolean;
  onDirectionChange: (value: boolean) => void;
  common: DrawingColorContext;
  update: DrawingSettingsUpdate;
  preview: DrawingSettingsUpdate;
}) {
  return (
    <>
      <DrawingWidthOptions
        tool="arrow"
        value={props.settings.width}
        values={DRAWING_ARROW_WIDTHS}
        onChange={(width) => props.update('arrow', { width })}
      />
      <DrawingOptionsDivider vertical={false} />
      <ArrowWidthModeOptions
        design={props.settings.design}
        dynamic={props.settings.dynamicWidth}
        onChange={(patch) => props.update('arrow', patch)}
      />
      <DrawingOptionsDivider vertical={false} />
      <ArrowDrawDirectionOption
        active={props.drawFromTip}
        dataUi="editor.drawing.options.arrow.from-tip"
        onChange={props.onDirectionChange}
      />
      <DrawingOptionsDivider vertical={false} />
      <DrawingColorOptions
        allowAlpha
        {...props.common}
        label={translate('content.toolbar.drawingColor')}
        value={props.settings.color}
        onSelect={(color) => props.update('arrow', { color })}
        onPreview={(color) => props.preview('arrow', { color })}
      />
    </>
  );
}

function DrawingFontField(props: {
  children: ReactNode;
  getText: () => string;
  vertical: boolean;
  update: DrawingSettingsUpdate;
  fontFamily: DrawingFontFamily | undefined;
}) {
  const [sample, setSample] = useState('');
  const resume = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => resume.current?.(), []);
  return (
    <div
      className="contents"
      onPointerDownCapture={(event) => {
        if (event.target instanceof Node && event.currentTarget.contains(event.target)) {
          setSample(props.getText());
        }
      }}
    >
      <FontField
        editor="image"
        toolbar
        vertical={props.vertical}
        text={sample || props.getText()}
        value={props.fontFamily}
        label={translate('editor.compact.font')}
        onChange={(fontFamily) => props.update('text', { fontFamily })}
        onOpenChange={(open) => {
          if (open) resume.current = pauseDrawingInputForFontSearch();
          else {
            resume.current?.();
            resume.current = undefined;
            setSample('');
          }
        }}
      >
        {props.children}
      </FontField>
    </div>
  );
}

function ToolOptions(props: {
  compound: boolean;
  getText: () => string;
  fontFamily: DrawingFontFamily | undefined;
  arrowDrawFromTip: boolean;
  onDirectionChange: (value: boolean) => void;
  common: DrawingColorContext;
  settings: DrawingToolDefaults;
  tool: DrawingOptionsTool;
  update: DrawingSettingsUpdate;
  preview: DrawingSettingsUpdate;
  onRebuild?: () => void;
}) {
  switch (props.tool) {
    case 'pencil':
      return (
        <PencilOptions
          common={props.common}
          settings={props.settings.pencil}
          update={props.update}
          preview={props.preview}
        />
      );
    case 'marker':
      return (
        <MarkerOptions
          common={props.common}
          settings={props.settings.marker}
          update={props.update}
          preview={props.preview}
        />
      );
    case 'shape':
      return (
        <ShapeOptions
          compound={props.compound}
          common={props.common}
          settings={props.settings.shape}
          update={props.update}
          preview={props.preview}
        />
      );
    case 'arrow':
      return (
        <ArrowOptions
          common={props.common}
          drawFromTip={props.arrowDrawFromTip}
          onDirectionChange={props.onDirectionChange}
          settings={props.settings.arrow}
          update={props.update}
          preview={props.preview}
        />
      );
    case 'text':
      return (
        <DrawingTextOptions
          {...props.common}
          {...props.settings.text}
          fontFamily={props.fontFamily}
          onBackgroundColorChange={(backgroundColor) => props.update('text', { backgroundColor })}
          onColorChange={(color) => props.update('text', { color })}
          onColorPreview={(color) => props.preview('text', { color })}
          onBackgroundColorPreview={(backgroundColor) => props.preview('text', { backgroundColor })}
          onFontFamilyChange={(fontFamily) => props.update('text', { fontFamily })}
          onFontSizeChange={(fontSize) => props.update('text', { fontSize })}
          renderFontField={(presets) => (
            <DrawingFontField
              fontFamily={props.fontFamily}
              vertical={props.common.vertical}
              getText={props.getText}
              update={props.update}
            >
              {presets}
            </DrawingFontField>
          )}
        />
      );
    case 'simplify':
      return (
        <DrawingSimplifyOptions
          {...props.common}
          settings={props.settings.simplify}
          onChange={(patch) => props.update('simplify', patch)}
          onPreview={(color) => props.preview('simplify', { color })}
          onPreviewReset={(color) => props.preview('simplify', { color })}
          {...(props.onRebuild ? { onRebuild: props.onRebuild } : {})}
        />
      );
    case 'blur':
      return (
        <DrawingBlurStrengthOptions
          value={props.settings.blur.amount}
          clean={props.settings.blur.clean === true}
          onClean={() => props.update('blur', { clean: true })}
          onChange={(amount) => props.update('blur', { amount, clean: false })}
        />
      );
    case 'selection':
      return null;
  }
}

export function EditorDrawingOptions(props: {
  getText?: () => string;
  selectedFontFamily?: DrawingFontFamily | null | undefined;
  onDirectionChange: () => void;
  onApplyToSelection: (textPatch?: Partial<DrawingToolDefaults['text']>) => void;
  onPreviewSelection: (textPatch?: Partial<DrawingToolDefaults['text']>) => void;
  onClearSelection: () => void;
  onDeleteSelection: () => void;
  selectedType: string | null | undefined;
  tool: DrawingOptionsTool;
  onRebuild?: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const colors = useDrawingPalette();
  const toolSettings = useEditorStore((state) => state.toolSettings);
  const selectionToolSettings = useEditorStore((state) => state.selectionToolSettings);
  const selected =
    props.tool === 'selection' ||
    props.selectedType === props.tool ||
    (props.tool === 'shape' && props.selectedType === 'compound-shape');
  const values = selected ? selectionToolSettings : toolSettings;

  const update: DrawingSettingsUpdate = (tool, patch) => {
    const store = useEditorStore.getState();
    store.updateDrawingToolSettings(tool, patch);
    if (selected) {
      store.updateSelectionDrawingToolSettings(tool, patch);
      props.onApplyToSelection(tool === 'text' ? patch : undefined);
    }
  };

  const preview: DrawingSettingsUpdate = (tool, patch) => {
    if (!selected) return;
    useEditorStore.getState().updateSelectionDrawingToolSettings(tool, patch);
    props.onPreviewSelection(tool === 'text' ? patch : undefined);
  };

  const common = {
    colors,
    floatingBoundaryRef: panelRef,
    floatingPlacement: 'auto' as const,
    vertical: false as const,
  };

  return (
    <div
      ref={panelRef}
      data-ui="editor.drawing.options"
      className={EDITOR_DRAWING_OPTIONS_CLASS_NAME}
    >
      <DrawingParameterContext.Provider
        value={{
          defaults: toolSettings,
          vertical: false,
          setMode: (tool, patch) => {
            if ('manualOpacity' in patch)
              useEditorStore.getState().updateDrawingToolSettings('marker', patch);
            else useEditorStore.getState().updateDrawingToolSettings(tool, patch);
          },
        }}
      >
        <ToolOptions
          compound={props.selectedType === 'compound-shape'}
          getText={props.getText ?? (() => '')}
          fontFamily={
            props.tool !== 'text' || props.selectedFontFamily === null
              ? undefined
              : (props.selectedFontFamily ?? values.text.fontFamily)
          }
          arrowDrawFromTip={toolSettings.arrow.drawFromTip}
          common={common}
          onDirectionChange={(drawFromTip) => {
            useEditorStore.getState().updateDrawingToolSettings('arrow', { drawFromTip });
            props.onDirectionChange();
          }}
          settings={values}
          tool={props.tool}
          update={update}
          preview={preview}
          {...(selected && props.onRebuild ? { onRebuild: props.onRebuild } : {})}
        />
      </DrawingParameterContext.Provider>
    </div>
  );
}
