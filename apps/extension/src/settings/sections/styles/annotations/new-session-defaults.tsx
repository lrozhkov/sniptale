import type { AnnotationSessionDefaults } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { SettingsControlRow, SettingsGroup, SettingsStateChoice } from '../../../section-surface';
import { settingsPendingControlClassName } from '../../../section-surface/classes';

export function AnnotationNewSessionDefaults(props: {
  copy: {
    enabledDescription: string;
    enabledLabel: string;
    frameTemplate: string;
    primaryTemplate: string;
    sourceDescription: string;
    sourceLabel: string;
    sectionDescription: string;
    sectionTitle: string;
  };
  defaults: AnnotationSessionDefaults;
  disabled: boolean;
  pending?: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onTemplateSourceChange: (source: AnnotationSessionDefaults['templateSource']) => void;
}) {
  return (
    <div aria-busy={props.pending || undefined}>
      <SettingsGroup title={props.copy.sectionTitle} description={props.copy.sectionDescription}>
        <SettingsStateChoice
          label={props.copy.enabledLabel}
          value={props.defaults.enabled}
          disabled={props.disabled}
          {...(props.pending ? { className: '[&_button:disabled]:!opacity-100' } : {})}
          onChange={props.onEnabledChange}
        />
        <SettingsControlRow label={props.copy.sourceLabel}>
          <ProductSelect<AnnotationSessionDefaults['templateSource']>
            aria-label={props.copy.sourceLabel}
            disabled={props.disabled}
            className={props.pending ? settingsPendingControlClassName : undefined}
            onChange={props.onTemplateSourceChange}
            options={[
              { label: props.copy.frameTemplate, value: 'frame-default' },
              { label: props.copy.primaryTemplate, value: 'forced' },
            ]}
            value={props.defaults.templateSource}
          />
        </SettingsControlRow>
      </SettingsGroup>
    </div>
  );
}
