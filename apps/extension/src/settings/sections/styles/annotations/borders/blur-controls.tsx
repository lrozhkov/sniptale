import { Droplet, Square, Waves } from 'lucide-react';
import type { BlurType } from '../../../../../features/highlighter/contracts';
import { translate } from '../../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import {
  SettingsControlRow,
  SettingsRangeField,
  SettingsStateChoice,
} from '../../../../section-surface';
import { useRangeDraftValue } from './range-draft';
import type { HighlighterEffectsProps } from './types';

const blurTypeOptions = [
  {
    value: 'gaussian' as const,
    get label() {
      return translate('highlighter.section.blurTypeGaussian');
    },
    icon: <Droplet size={14} aria-hidden="true" />,
  },
  {
    value: 'distortion' as const,
    get label() {
      return translate('highlighter.section.blurTypeDistortion');
    },
    icon: <Waves size={14} aria-hidden="true" />,
  },
  {
    value: 'solid' as const,
    get label() {
      return translate('highlighter.section.blurTypeSolid');
    },
    icon: <Square size={14} aria-hidden="true" />,
  },
] as const;

export function HighlighterBlurControls({ effects, settings }: HighlighterEffectsProps) {
  const [blurAmountDraft, setBlurAmountDraft] = useRangeDraftValue(
    settings.defaultBlurSettings.amount
  );

  return (
    <div className="space-y-3">
      <SettingsRangeField
        min="1"
        max="25"
        value={blurAmountDraft}
        onChange={(event) => setBlurAmountDraft(parseInt(event.target.value))}
        onValueCommit={(value) =>
          effects.handleUpdateBlurSettings({
            ...settings.defaultBlurSettings,
            amount: value,
          })
        }
        label={translate('highlighter.section.blurAmountLabel')}
        displayValue={blurAmountDraft}
      />

      <SettingsControlRow label={translate('highlighter.section.blurTypeLabel')}>
        <CompactSegmentedSelector<BlurType>
          ariaLabel={translate('highlighter.section.blurTypeLabel')}
          columns={3}
          showOptionLabels
          value={settings.defaultBlurSettings.blurType}
          options={blurTypeOptions.map((option) => ({
            value: option.value,
            label: option.label,
            icon: option.icon,
          }))}
          onChange={(blurType) =>
            effects.handleUpdateBlurSettings({
              ...settings.defaultBlurSettings,
              blurType,
            })
          }
        />
      </SettingsControlRow>

      <SettingsStateChoice
        label={translate('highlighter.section.showBorderLabel')}
        value={settings.defaultBlurSettings.showBorder ?? false}
        onChange={(showBorder) =>
          effects.handleUpdateBlurSettings({
            ...settings.defaultBlurSettings,
            showBorder,
          })
        }
      />
    </div>
  );
}
