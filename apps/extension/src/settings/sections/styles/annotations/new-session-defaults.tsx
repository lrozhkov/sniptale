import type { AnnotationSessionDefaults } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { SegmentedRow } from '../../../../ui/compact-inspector-controls';
import { SettingsControlRow, SettingsGroup, SettingsStateChoice } from '../../../section-surface';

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
          description={props.copy.enabledDescription}
          value={props.defaults.enabled}
          disabled={props.disabled}
          {...(props.pending ? { className: '[&_button:disabled]:!opacity-100' } : {})}
          onChange={props.onEnabledChange}
        />
        <SettingsControlRow
          label={props.copy.sourceLabel}
          description={props.copy.sourceDescription}
          indented
          {...(props.pending && props.defaults.enabled
            ? { className: '[&_button:disabled]:!opacity-100' }
            : {})}
        >
          <SegmentedRow<AnnotationSessionDefaults['templateSource']>
            ariaLabel={props.copy.sourceLabel}
            columns={2}
            onChange={props.onTemplateSourceChange}
            options={[
              {
                disabled: props.disabled || !props.defaults.enabled,
                label: props.copy.frameTemplate,
                value: 'frame-default',
              },
              {
                disabled: props.disabled || !props.defaults.enabled,
                label: props.copy.primaryTemplate,
                value: 'forced',
              },
            ]}
            value={props.defaults.templateSource}
          />
        </SettingsControlRow>
      </SettingsGroup>
    </div>
  );
}
