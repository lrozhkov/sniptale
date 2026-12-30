import { normalizeColor, setColorAlpha } from '@sniptale/foundation/color';
import { RotateCcw } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { usePickerPreferences } from '../../composition/picker-preferences/use-picker-preferences';
import { createPortal } from 'react-dom';
import { useAppLocale } from '../../platform/i18n';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import {
  ColorSelectorFloatingLayer,
  useColorSelectorLayerStyle,
} from '@sniptale/ui/color-selector/floating-layer';
import { ColorSelectorPickerPopover } from './picker-popover';
import { useColorSelectorState } from '@sniptale/ui/color-selector/state';
import { ColorSelectorTrigger } from './trigger';
import { useInspectorLayout } from '../compact-inspector-controls/layout';
import type { CompactColorSelectorProps } from '@sniptale/ui/color-selector/types';
import { FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE } from '@sniptale/ui/floating-interactions/ownership';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../../composition/frame-annotation-controls/popover/hooks';

export type {
  ColorSelectorFloatingPlacement,
  CompactColorSelectorProps,
} from '@sniptale/ui/color-selector/types';

interface PickerLayerProps {
  state: ReturnType<typeof useColorSelectorState>;
  options: CompactColorSelectorProps;
  ownerId: string;
}

function StoredPickerLayer(props: PickerLayerProps) {
  const preferences = usePickerPreferences(props.options.density);
  return <PickerLayer {...props} preferences={preferences} />;
}

function LocalPickerLayer(props: PickerLayerProps) {
  const [compact, setCompact] = useState(props.options.density === 'compact');
  const [catalogMode, setCatalogMode] = useState(false);
  return (
    <PickerLayer
      {...props}
      preferences={{
        compact,
        setCompact,
        catalogMode,
        setCatalogMode,
        recentColors: [],
        paletteNames: {},
      }}
    />
  );
}

type PickerPreferences = Omit<ReturnType<typeof usePickerPreferences>, 'rememberColor'> & {
  rememberColor?: (color: string) => void;
};

function PickerLayer(props: PickerLayerProps & { preferences: PickerPreferences }) {
  const { state, options, preferences } = props;
  const framed = useInspectorLayout();
  const focusOwner = useFloatingFocusOwner();
  const rootNode = state.rootRef.current;
  const editorOwned = Boolean(
    rootNode?.closest('.sniptale-image-workspace, .sniptale-image-dialog')
  );
  const layerClassName = [editorOwned && 'sniptale-image-picker-layer', options.layerClassName]
    .filter(Boolean)
    .join(' ');
  const portalTarget =
    typeof document === 'undefined' ? null : resolveThemeSafePortalTarget(rootNode);
  const portalTheme = useResolvedPortalTheme(rootNode);
  const layerStyle = useColorSelectorLayerStyle(
    rootNode,
    state.pickerOpen,
    options.floatingPlacement ?? (framed ? 'anchor' : 'auto'),
    options.floatingBoundaryRef?.current ?? null,
    state.layerRef,
    'picker',
    preferences.compact ? 320 : 520
  );
  if (!state.pickerOpen || !portalTarget) return null;
  const finish = (apply: boolean) => {
    if (apply) {
      preferences.rememberColor?.(state.draftColor);
      state.handlePickerApply();
    } else state.handlePickerCancel();
    const trigger = state.rootRef.current?.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.color-selector.picker-trigger"]'
    );
    restoreFloatingFocus(trigger ?? null, focusOwner);
  };
  return createPortal(
    <ColorSelectorFloatingLayer
      className={layerClassName || undefined}
      layerRef={state.layerRef}
      ownerId={props.ownerId}
      portalTheme={portalTheme}
      style={layerStyle}
      ui="shared.ui.color-selector.picker-layer"
    >
      <ColorSelectorPickerPopover
        localOnly={options.localOnly === true}
        onLocalInputChange={options.onLocalInputChange}
        allowAlpha={options.allowAlpha !== false}
        allowTransparent={options.allowTransparent !== false}
        color={state.draftColor}
        originalColor={options.value}
        catalogMode={preferences.catalogMode}
        onCatalogModeChange={preferences.setCatalogMode}
        compact={preferences.compact}
        onToggleCompact={() => preferences.setCompact(!preferences.compact)}
        formatMode={state.formatMode}
        eyedropper={state.eyedropper}
        paletteNames={preferences.paletteNames}
        palette={state.normalizedPalette}
        recentColors={
          options.recentColors ? state.normalizedRecentColors : preferences.recentColors
        }
        title={options.title}
        onApply={() => finish(true)}
        onCancel={() => finish(false)}
        onColorChange={(color) =>
          state.handleDraftColorChange(
            options.allowAlpha === false && color !== 'transparent'
              ? (setColorAlpha(color, 1) ?? color)
              : color
          )
        }
        onCycleFormatMode={state.cycleFormatMode}
        onSelectTransparent={state.handleSelectTransparent}
        utilities={
          options.resetColor ? (
            <button
              type="button"
              data-ui="shared.ui.color-selector.reset"
              aria-label={options.resetLabel ?? options.title}
              title={options.resetLabel ?? options.title}
              disabled={normalizeColor(state.draftColor) === normalizeColor(options.resetColor)}
              onClick={() => state.handleDraftColorChange(options.resetColor!)}
              className={[
                'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[4px]',
                'text-[var(--sniptale-color-text-secondary)] hover:bg-[var(--sniptale-color-surface-hover)]',
                'focus-visible:outline-1 focus-visible:outline-[var(--sniptale-color-text-secondary)]',
                'disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent',
              ].join(' ')}
            >
              <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : undefined
        }
      />
    </ColorSelectorFloatingLayer>,
    portalTarget
  );
}

/** Color swatch opens a transactional picker; the value offers independent text editing. */
export function CompactColorSelector(options: CompactColorSelectorProps) {
  useAppLocale();
  const props = options.localOnly
    ? { ...options, allowAlpha: false, allowTransparent: false, recentColors: [] }
    : options;
  const Layer = props.localOnly ? LocalPickerLayer : StoredPickerLayer;
  const floatingOwnerId = useId();
  const state = useColorSelectorState({
    onChange: props.onChange,
    onPreviewChange: props.onPreviewChange,
    onPreviewReset: props.onPreviewReset,
    palette: props.palette,
    recentColors: props.recentColors,
    value: props.value,
  });
  const { pickerOpen, handlePickerCancel } = state;
  const { onOpenChange } = props;
  useEffect(() => {
    if (props.disabled && pickerOpen) handlePickerCancel();
  }, [props.disabled, pickerOpen, handlePickerCancel]);
  useEffect(() => {
    onOpenChange?.(pickerOpen);
  }, [onOpenChange, pickerOpen]);
  const compactSwatch = props.pickerOnly === true && props.triggerVariant === 'swatch';
  return (
    <div
      ref={state.rootRef}
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: floatingOwnerId }}
      data-ui="shared.ui.color-selector"
      data-open={pickerOpen ? 'true' : 'false'}
      data-picker-only={props.pickerOnly ? 'true' : undefined}
      data-trigger-variant={props.triggerVariant ?? 'value'}
      className={
        compactSwatch
          ? ['relative flex-none', props.className].filter(Boolean).join(' ')
          : `relative w-full min-w-0 max-w-full ${props.className ?? ''}`
      }
    >
      <ColorSelectorTrigger
        variant={props.triggerVariant ?? 'value'}
        active={pickerOpen}
        localOnly={props.localOnly === true}
        initialLocalInput={props.initialLocalInput}
        onLocalInputChange={props.onLocalInputChange}
        disabled={props.disabled === true}
        formatMode={state.formatMode}
        label={props.label}
        pickerOnly={props.pickerOnly === true}
        nativeValuePointerEditing={props.nativeValuePointerEditing === true}
        value={state.draftColor}
        onCommit={state.handleRecentSelect}
        onOpenPicker={state.handleOpenPicker}
        allowAlpha={props.allowAlpha !== false}
        allowTransparent={props.allowTransparent !== false}
      />
      <Layer state={state} options={props} ownerId={floatingOwnerId} />
    </div>
  );
}
