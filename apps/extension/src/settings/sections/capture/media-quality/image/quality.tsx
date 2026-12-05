import { translate } from '../../../../../platform/i18n';
import { NumericRow } from '../../../../../ui/compact-inspector-controls';
import type { useImageSettingsSection } from './controller';

export function ImageSettingsSectionQuality({
  state,
}: {
  state: ReturnType<typeof useImageSettingsSection>;
}) {
  const qualityValue = state.isQualityDisabled ? 100 : state.imageQuality;

  return (
    <div data-ui="settings.control-row" className="w-full min-w-0">
      <NumericRow
        appearance="plain"
        rangePresentation="field"
        className="w-full"
        label={translate('imageSettings.section.qualityLabel')}
        min={1}
        max={100}
        step={1}
        unit="%"
        value={qualityValue}
        scrub={{ min: 1, max: 100, step: 1 }}
        disabled={state.isQualityDisabled}
        onPreviewValue={state.handleQualityPreview}
        onCommitValue={(quality) => void state.handleQualityCommit(quality)}
      />
    </div>
  );
}
