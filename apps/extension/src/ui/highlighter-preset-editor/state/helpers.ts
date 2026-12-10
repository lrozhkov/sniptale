import { validateCssString } from '../../../features/highlighter/css-sanitizer/css';
import { DEFAULT_BORDER_PRESET } from '../../../features/highlighter/style/defaults';
import {
  projectFrameDecorationCssStyles,
  resolveBorderShadowVisual,
} from '../../../features/highlighter/style';
import type { BorderPreset } from '../../../features/highlighter/contracts';
import { getBorderPresetDisplayName } from '../../../features/highlighter/presets/display-name';
import type { AppLocale } from '../../../platform/i18n';
import type { BorderPresetDraftSetters } from '../useBorderPresetEditorState/types';
import { cloneBorderPresetEffects } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { clonePaint, serializePaintToCss, type Paint } from '@sniptale/foundation/paint';

export function createBorderPresetDraftSnapshot(draft: {
  color: string;
  customCss: string;
  effects: BorderPreset['effects'];
  fillPaint: Paint;
  inheritCustomCss: boolean;
  name: string;
  padding: BorderPreset['padding'];
  radius: number;
  shadow: number;
  style: BorderPreset['style'];
  width: number;
}): string {
  return JSON.stringify({
    color: draft.color,
    customCss: draft.customCss,
    effects: draft.effects,
    fillPaint: draft.fillPaint,
    inheritCustomCss: draft.inheritCustomCss,
    name: draft.name,
    padding: draft.padding,
    radius: draft.radius,
    shadow: draft.shadow,
    style: draft.style,
    width: draft.width,
  });
}

export function getInitialBorderPresetDraftSnapshot(
  preset: BorderPreset | undefined,
  locale?: AppLocale
): string {
  if (preset) {
    return createBorderPresetDraftSnapshot({
      color: preset.color,
      customCss: preset.customCss,
      effects: cloneBorderPresetEffects(preset.effects),
      fillPaint: clonePaint(preset.fillPaint),
      inheritCustomCss: Boolean(preset.customCss.trim()),
      name: getBorderPresetDisplayName(preset, locale),
      padding: { ...preset.padding },
      radius: preset.radius,
      shadow: preset.shadow,
      style: preset.style,
      width: preset.width,
    });
  }
  return createBorderPresetDraftSnapshot({
    color: DEFAULT_BORDER_PRESET.color,
    customCss: '',
    effects: cloneBorderPresetEffects(DEFAULT_BORDER_PRESET.effects),
    fillPaint: clonePaint(DEFAULT_BORDER_PRESET.fillPaint),
    inheritCustomCss: DEFAULT_BORDER_PRESET.inheritCustomCss,
    name: '',
    padding: { ...DEFAULT_BORDER_PRESET.padding },
    radius: DEFAULT_BORDER_PRESET.radius,
    shadow: DEFAULT_BORDER_PRESET.shadow,
    style: DEFAULT_BORDER_PRESET.style,
    width: DEFAULT_BORDER_PRESET.width,
  });
}

export function applyBorderPresetDraftState(
  nextPreset: BorderPreset,
  setters: BorderPresetDraftSetters,
  locale?: AppLocale
) {
  setters.setName(getBorderPresetDisplayName(nextPreset, locale));
  setters.setWidth(nextPreset.width);
  setters.setColor(nextPreset.color);
  setters.setStyle(nextPreset.style);
  setters.setRadius(nextPreset.radius);
  setters.setPadding({ ...nextPreset.padding });
  setters.setShadow(nextPreset.shadow);
  setters.setFillPaint(clonePaint(nextPreset.fillPaint));
  setters.setEffects(cloneBorderPresetEffects(nextPreset.effects));
  setters.setInheritCustomCss(Boolean(nextPreset.customCss.trim()));
  setters.setCustomCss(nextPreset.customCss);
}

export function resetBorderPresetDraftState(setters: BorderPresetDraftSetters) {
  setters.setName('');
  setters.setWidth(DEFAULT_BORDER_PRESET.width);
  setters.setColor(DEFAULT_BORDER_PRESET.color);
  setters.setStyle(DEFAULT_BORDER_PRESET.style);
  setters.setRadius(DEFAULT_BORDER_PRESET.radius);
  setters.setPadding({ ...DEFAULT_BORDER_PRESET.padding });
  setters.setShadow(DEFAULT_BORDER_PRESET.shadow);
  setters.setFillPaint(clonePaint(DEFAULT_BORDER_PRESET.fillPaint));
  setters.setEffects(cloneBorderPresetEffects(DEFAULT_BORDER_PRESET.effects));
  setters.setInheritCustomCss(DEFAULT_BORDER_PRESET.inheritCustomCss);
  setters.setCustomCss('');
}

export function buildBorderPresetPreviewStyle({
  color,
  customCss,
  fillPaint,
  inheritCustomCss,
  radius,
  shadow,
  style,
  width,
}: {
  color: string;
  customCss: string;
  fillPaint: Paint;
  inheritCustomCss: boolean;
  radius: number;
  shadow: number;
  style: 'solid' | 'dashed' | 'dotted';
  width: number;
}) {
  const customCssStyles = inheritCustomCss
    ? projectFrameDecorationCssStyles(validateCssString(customCss).styles)
    : {};
  const shadowVisual = resolveBorderShadowVisual(shadow, color);

  return {
    background: serializePaintToCss(fillPaint),
    boxShadow: shadowVisual.settingsPreviewBoxShadow,
    opacity: 1,
    ...customCssStyles,
    width: '80px',
    height: '80px',
    borderWidth: `${width}px`,
    borderStyle: style,
    borderColor: color,
    borderRadius: `${radius}px`,
  } satisfies React.CSSProperties;
}
