import type { EditorRasterEffect } from '../../../features/editor/document/effects';
import { translate, type TranslationKey } from '../../../platform/i18n';
import { PreviewNumericRow } from '../../../ui/compact-inspector-controls/numeric-preview';
import { ColorField } from '../../chrome/ui';

export function EditorRasterEffectForm(props: {
  effect: EditorRasterEffect;
  onChange(effect: EditorRasterEffect): void;
  onPreview(effect: EditorRasterEffect | null): void;
  disabled?: boolean;
}) {
  const { effect } = props;
  const range = (
    label: TranslationKey,
    value: number,
    min: number,
    max: number,
    step: number,
    update: (value: number) => EditorRasterEffect,
    presentation: 'field' | 'text' = 'field'
  ) => (
    <PreviewNumericRow
      label={translate(label)}
      rangePresentation={presentation === 'field' ? 'field' : undefined}
      value={value}
      min={min}
      max={max}
      step={step}
      precision={Number.isInteger(step) ? 0 : 2}
      disabled={props.disabled ?? false}
      onPreview={(value) => props.onPreview(value === null ? null : update(value))}
      onChange={(value) => props.onChange(update(value))}
    />
  );

  switch (effect.id) {
    case 'brightness':
    case 'contrast':
    case 'saturation':
    case 'vibrance':
      return range(`editor.layerEffects.${effect.id}`, effect.amount, -1, 1, 0.01, (amount) => ({
        ...effect,
        amount,
      }));
    case 'hue':
      return range('editor.layerEffects.hue', effect.rotation, -1, 1, 0.01, (rotation) => ({
        ...effect,
        rotation,
      }));
    case 'gamma':
      return (
        <>
          {range('editor.toolbar.layerEffectsRed', effect.red, 0.2, 2, 0.05, (red) => ({
            ...effect,
            red,
          }))}
          {range('editor.toolbar.layerEffectsGreen', effect.green, 0.2, 2, 0.05, (green) => ({
            ...effect,
            green,
          }))}
          {range('editor.toolbar.layerEffectsBlue', effect.blue, 0.2, 2, 0.05, (blue) => ({
            ...effect,
            blue,
          }))}
        </>
      );
    case 'colorize':
      return (
        <>
          <ColorField
            title={translate('editor.toolbar.layerEffectsTint')}
            label={translate('editor.toolbar.layerEffectsTint')}
            value={effect.color}
            recentColors={[]}
            palette={[effect.color]}
            onChange={(color) => props.onChange({ ...effect, color })}
          />
          {range('editor.toolbar.layerEffectsOpacity', effect.alpha, 0, 1, 0.01, (alpha) => ({
            ...effect,
            alpha,
          }))}
        </>
      );
    case 'vignette':
      return (
        <>
          {range(
            'videoEditor.sidebar.sourceFiltersAmount',
            effect.amount,
            0,
            1,
            0.01,
            (amount) => ({ ...effect, amount })
          )}
          {range(
            'videoEditor.sidebar.sourceFiltersVignetteRadius',
            effect.radius,
            0,
            2,
            0.01,
            (radius) => ({ ...effect, radius })
          )}
          {range(
            'videoEditor.sidebar.sourceFiltersSoftness',
            effect.softness,
            0,
            2,
            0.01,
            (softness) => ({ ...effect, softness })
          )}
        </>
      );
    case 'grain':
      return (
        <>
          {range(
            'videoEditor.sidebar.sourceFiltersAmount',
            effect.amount,
            0,
            1,
            0.01,
            (amount) => ({ ...effect, amount })
          )}
          {range(
            'videoEditor.sidebar.sourceFiltersSeed',
            effect.seed,
            0,
            0xffffffff,
            1,
            (seed) => ({ ...effect, seed }),
            'text'
          )}
        </>
      );
    case 'bloom':
      return (
        <>
          {range(
            'videoEditor.sidebar.sourceFiltersThreshold',
            effect.threshold,
            0,
            1,
            0.01,
            (threshold) => ({ ...effect, threshold })
          )}
          {range(
            'videoEditor.sidebar.sourceFiltersRadius',
            effect.radius,
            0,
            64,
            0.1,
            (radius) => ({ ...effect, radius })
          )}
          {range('videoEditor.sidebar.sourceFiltersGain', effect.gain, 0, 4, 0.01, (gain) => ({
            ...effect,
            gain,
          }))}
        </>
      );
    case 'blur':
      return range('editor.toolbar.layerEffectsBlur', effect.blur, 0, 1, 0.01, (blur) => ({
        ...effect,
        blur,
      }));
    case 'noise':
      return range('editor.toolbar.layerEffectsNoise', effect.noise, 0, 1000, 10, (noise) => ({
        ...effect,
        noise,
      }));
    case 'pixelate':
      return range(
        'editor.toolbar.layerEffectsPixelSize',
        effect.blocksize,
        2,
        30,
        1,
        (blocksize) => ({ ...effect, blocksize })
      );
    case 'black-white':
    case 'brownie':
    case 'edge-detect':
    case 'emboss':
    case 'grayscale':
    case 'invert':
    case 'kodachrome':
    case 'polaroid':
    case 'sepia':
    case 'sharpen':
    case 'technicolor':
    case 'vintage':
      return null;
  }
}
