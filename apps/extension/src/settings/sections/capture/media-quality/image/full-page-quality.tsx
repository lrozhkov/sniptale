import type { CSSProperties } from 'react';
import { FULL_PAGE_QUALITY_ABSOLUTE_LIMITS } from '../../../../../contracts/full-page-capture';
import { translate } from '../../../../../platform/i18n';
import { NumericRow } from '../../../../../ui/compact-inspector-controls';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import {
  SettingsControlRow,
  SettingsGroup,
  SettingsStateChoice,
} from '../../../../section-surface';
import type { useImageSettingsSection } from './controller';
import { ImageSettingsSectionFormat } from './format';
import { ImageSettingsSectionQuality } from './quality';

type State = ReturnType<typeof useImageSettingsSection>;

const PROFILE_OPTIONS = [
  { labelKey: 'imageSettings.section.fullPageProfileSafe', value: 'safe' },
  { labelKey: 'imageSettings.section.fullPageProfileHighQuality', value: 'high-quality' },
  { labelKey: 'imageSettings.section.fullPageProfileMaximum', value: 'maximum' },
  { labelKey: 'imageSettings.section.fullPageProfileCustom', value: 'custom' },
] as const;

function PolicyNumber({
  field,
  labelKey,
  max,
  min,
  state,
  unit,
  unitSuffix,
}: {
  field: 'maxFileSizeMiB' | 'maxMegapixels' | 'minScalePercent';
  labelKey: Parameters<typeof translate>[0];
  max: number;
  min: number;
  state: State;
  unit: '' | '%';
  unitSuffix?: string;
}) {
  const unitStyle = unitSuffix
    ? ({ '--settings-numeric-unit': `"\\00a0${unitSuffix}"` } as CSSProperties)
    : undefined;
  return (
    <div
      data-ui="settings.control-row"
      className={['w-full min-w-0', unitSuffix ? 'settings-numeric-with-unit' : '']
        .filter(Boolean)
        .join(' ')}
      style={unitStyle}
    >
      <NumericRow
        appearance="plain"
        rangePresentation="field"
        className="w-full"
        label={translate(labelKey)}
        min={min}
        max={max}
        step={1}
        unit={unit}
        value={state.fullPage.policy[field]}
        scrub={{ min, max, step: 1 }}
        onPreviewValue={(value) => state.fullPage.handleValuePreview(field, value)}
        onCommitValue={(value) => state.fullPage.handleValueCommit(field, value)}
      />
    </div>
  );
}

export function FullPageQualitySettings({ state }: { state: State }) {
  const limits = FULL_PAGE_QUALITY_ABSOLUTE_LIMITS;
  const imageState = {
    ...state,
    imageFormat: state.fullImage.imageFormat,
    imageQuality: state.fullImage.imageQuality,
    isQualityDisabled: state.fullImage.imageFormat === 'png',
    handleFormatChange: state.fullImage.handleFormatChange,
    handleQualityPreview: state.fullImage.handleQualityPreview,
    handleQualityCommit: state.fullImage.handleQualityCommit,
  };

  return (
    <div data-ui="settings.image.full-page" className="space-y-5">
      <SettingsGroup title={translate('imageSettings.section.fullPageTitle')}>
        <ImageSettingsSectionFormat state={imageState} />
        <ImageSettingsSectionQuality state={imageState} />
      </SettingsGroup>

      <SettingsGroup title={translate('imageSettings.section.fullPageCaptureTitle')}>
        <SettingsStateChoice
          label={translate('imageSettings.section.fullPagePreloadContent')}
          value={state.fullCapture.preferences.preloadLazyContent}
          onChange={(preloadLazyContent) => void state.fullCapture.update({ preloadLazyContent })}
        />
        <SettingsStateChoice
          label={translate('imageSettings.section.fullPagePauseMotion')}
          value={state.fullCapture.preferences.freezeMotion}
          onChange={(freezeMotion) => void state.fullCapture.update({ freezeMotion })}
        />
        <SettingsControlRow label={translate('imageSettings.section.fullPageFloatingLabel')}>
          <CompactSegmentedSelector
            columns={3}
            ariaLabel={translate('imageSettings.section.fullPageFloatingLabel')}
            value={state.fullCapture.preferences.floatingElements}
            options={(
              [
                ['once', 'content.toolbar.fullPageFloatingOnce'],
                ['hide', 'content.toolbar.fullPageFloatingHide'],
                ['repeat', 'content.toolbar.fullPageFloatingRepeat'],
              ] as const
            ).map(([value, label]) => ({ value, label: translate(label) }))}
            onChange={(floatingElements) => void state.fullCapture.update({ floatingElements })}
          />
        </SettingsControlRow>
      </SettingsGroup>

      <SettingsGroup title={translate('imageSettings.section.fullPageLimitsTitle')}>
        <SettingsControlRow label={translate('imageSettings.section.fullPageProfileLabel')}>
          <CompactSegmentedSelector
            ariaLabel={translate('imageSettings.section.fullPageProfileLabel')}
            columns={4}
            value={state.fullPage.policy.profile}
            options={PROFILE_OPTIONS.map((option) => ({
              value: option.value,
              label: translate(option.labelKey),
            }))}
            onChange={(profile) => state.fullPage.handleProfileChange(profile)}
          />
        </SettingsControlRow>
        <PolicyNumber
          field="maxMegapixels"
          labelKey="imageSettings.section.fullPageMaxSize"
          min={limits.minMegapixels}
          max={limits.maxMegapixels}
          state={state}
          unit=""
          unitSuffix={translate('imageSettings.section.fullPageUnitMp')}
        />
        <PolicyNumber
          field="minScalePercent"
          labelKey="imageSettings.section.fullPageMinScale"
          min={limits.minScalePercent}
          max={100}
          state={state}
          unit="%"
        />
        <PolicyNumber
          field="maxFileSizeMiB"
          labelKey="imageSettings.section.fullPageMaxFileSize"
          min={limits.minFileSizeMiB}
          max={limits.maxFileSizeMiB}
          state={state}
          unit=""
          unitSuffix={translate('imageSettings.section.fullPageUnitMib')}
        />
        {state.fullPage.error ? (
          <p role="alert" className="px-2 text-xs text-[var(--sniptale-color-danger)]">
            {translate(state.fullPage.error)}
          </p>
        ) : null}
      </SettingsGroup>
    </div>
  );
}
