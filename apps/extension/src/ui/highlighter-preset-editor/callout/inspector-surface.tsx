import type { CalloutShadowColorSource } from '@sniptale/runtime-contracts/highlighter/callout';
import { translate } from '../../../platform/i18n';
import { BoundColorSourceField } from '../bound-color-source-field';
import { CompactMetricPair } from '../compact-metric-pair';
import { CALLOUT_TEXT_PRESETS } from './inspector-palettes';
import {
  CompactNumericControl,
  NumericProperty,
  SettingsStack,
  type ManualContentProps,
} from './inspector-fields';
import { resolveCalloutColorBindings } from '../../../features/highlighter/callout-color-bindings';
import { CalloutBackgroundSettings as SharedCalloutBackgroundSettings } from '../../callout-background-settings';

const SHADOW_COLOR_SOURCES: readonly CalloutShadowColorSource[] = [
  'custom',
  'surface-background',
  'surface-border',
];

function ShadowColorField(props: ManualContentProps) {
  const source = props.settings.style.colorBindings.shadow;
  const label = translate('content.callout.shadowColorLabel');
  const resolvedColor = resolveCalloutColorBindings(props.settings.style, props.frameColors ?? {})
    .surface.shadowColor;
  const options = SHADOW_COLOR_SOURCES.map((value) => ({
    label: translate(`content.callout.shadowColorSource.${value}`),
    value,
  }));
  return (
    <BoundColorSourceField<CalloutShadowColorSource>
      customColor={props.settings.style.surface.shadowColor}
      dataRole="shadow"
      label={label}
      onColorChange={(shadowColor) => props.onChange({ style: { surface: { shadowColor } } })}
      {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
      onSourceChange={(shadow) => props.onChange({ style: { colorBindings: { shadow } } })}
      options={options}
      palette={CALLOUT_TEXT_PRESETS}
      resolvedColor={resolvedColor}
      source={source}
      sourceAriaLabel={`${label} — ${translate('content.callout.colorSourceLabel')}`}
    />
  );
}

export function CalloutSizeSettings(props: ManualContentProps) {
  const typography = props.settings.style.typography;
  const surface = props.settings.style.surface;
  return (
    <SettingsStack>
      <NumericProperty
        label={translate('content.callout.defaultWidthLabel')}
        min={100}
        step={10}
        value={typography.maxWidth}
        onChange={(maxWidth) => props.onChange({ style: { typography: { maxWidth } } })}
      />
      <CompactMetricPair
        ariaLabel={translate('content.callout.manualSpacing')}
        dataUi="shared.callout-inspector.padding-pair"
        first={{
          control: (
            <CompactNumericControl
              ariaLabel={translate('content.callout.paddingXLabel')}
              max={48}
              min={0}
              value={surface.paddingX}
              onChange={(paddingX) => props.onChange({ style: { surface: { paddingX } } })}
            />
          ),
          label: 'X',
        }}
        second={{
          control: (
            <CompactNumericControl
              ariaLabel={translate('content.callout.paddingYLabel')}
              max={48}
              min={0}
              value={surface.paddingY}
              onChange={(paddingY) => props.onChange({ style: { surface: { paddingY } } })}
            />
          ),
          label: 'Y',
        }}
      />
    </SettingsStack>
  );
}

export function CalloutSurfaceField(props: ManualContentProps) {
  return (
    <SharedCalloutBackgroundSettings
      manageStyles={props.manageSurfaceStyles === true}
      style={props.settings.style}
      onChange={(style) => props.onChange({ style })}
      {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
    />
  );
}

export function CalloutShadowSettings(props: ManualContentProps) {
  const surface = props.settings.style.surface;
  return (
    <SettingsStack>
      <NumericProperty
        label={translate('content.callout.shadowLabel')}
        scale
        min={0}
        max={32}
        value={surface.shadow}
        onChange={(shadow) => props.onChange({ style: { surface: { shadow } } })}
      />
      <ShadowColorField {...props} />
    </SettingsStack>
  );
}
