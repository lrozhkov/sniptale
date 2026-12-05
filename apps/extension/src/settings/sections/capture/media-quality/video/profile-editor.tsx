import { useId, useRef, useState, type FormEvent } from 'react';
import {
  getDefaultVideoOutputCodec,
  isVideoOutputCodecCompatible,
  isVideoResolutionFrameRateSupported,
  VideoFrameRate,
  VideoOutputCodec,
  VideoOutputContainer,
  VideoQuality,
  VideoResolutionPreset,
  type VideoOutputProfile,
  type VideoRecordingProfile,
} from '@sniptale/runtime-contracts/video/types/types';
import { ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import { useProfileCodecSupport } from './profile-support';
import { SettingsControlRow, SettingsEditorDialog } from '../../../../section-surface';
import { getCodecLabel, getQualityLabel, getResolutionLabel } from './profile-copy';

function createDraft(profile?: VideoRecordingProfile): VideoRecordingProfile {
  return (
    profile ?? {
      id: '',
      name: '',
      configuration: {
        codec: VideoOutputCodec.VP9,
        container: VideoOutputContainer.WEBM,
        frameRate: VideoFrameRate.FPS30,
        quality: VideoQuality.HIGH,
        resolution: VideoResolutionPreset.P1080,
      },
    }
  );
}

function VideoProfileFormatFields(props: {
  configuration: VideoOutputProfile;
  onChange: (configuration: VideoOutputProfile) => void;
}) {
  const codecOptions = Object.values(VideoOutputCodec)
    .filter((codec) => isVideoOutputCodecCompatible(props.configuration.container, codec))
    .map((value) => ({ value, label: getCodecLabel(value) }));
  return (
    <>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-2 text-sm font-medium">
          {translate('settings.videoQuality.qualityLabel')}
        </legend>
        <CompactSegmentedSelector
          columns={4}
          ariaLabel={translate('settings.videoQuality.qualityLabel')}
          value={props.configuration.quality}
          options={[
            VideoQuality.LOW,
            VideoQuality.MEDIUM,
            VideoQuality.HIGH,
            VideoQuality.ULTRA,
          ].map((value) => ({
            value,
            label: getQualityLabel(value),
          }))}
          onChange={(quality) => props.onChange({ ...props.configuration, quality })}
        />
      </fieldset>
      <div className="mt-3">
        <SettingsControlRow label={translate('settings.videoQuality.containerLabel')}>
          <CompactSegmentedSelector
            columns={2}
            ariaLabel={translate('settings.videoQuality.containerLabel')}
            value={props.configuration.container}
            options={Object.values(VideoOutputContainer).map((container) => ({
              value: container,
              label: container === VideoOutputContainer.MP4 ? 'MP4' : 'WebM',
            }))}
            onChange={(container) =>
              props.onChange({
                ...props.configuration,
                container,
                codec: isVideoOutputCodecCompatible(container, props.configuration.codec)
                  ? props.configuration.codec
                  : getDefaultVideoOutputCodec(container),
              })
            }
          />
        </SettingsControlRow>
      </div>
      <div className="mt-2">
        <SettingsControlRow label={translate('settings.videoQuality.codecLabel')}>
          <ProductSelect
            aria-label={translate('settings.videoQuality.codecLabel')}
            containerClassName="settings-compact-select-shell"
            menuPlacement="auto"
            menuScrollable={false}
            value={props.configuration.codec}
            options={codecOptions}
            onChange={(codec) => props.onChange({ ...props.configuration, codec })}
          />
        </SettingsControlRow>
      </div>
    </>
  );
}

function resolveSelectedFrameRate(value: string): VideoFrameRate {
  if (value === String(VideoFrameRate.FPS24)) return VideoFrameRate.FPS24;
  if (value === String(VideoFrameRate.FPS60)) return VideoFrameRate.FPS60;
  return VideoFrameRate.FPS30;
}

function VideoProfileGeometryFields(props: {
  configuration: VideoOutputProfile;
  onChange: (configuration: VideoOutputProfile) => void;
}) {
  const frameRateOptions = Object.values(VideoFrameRate).map((frameRate) => ({
    value: String(frameRate),
    label: `${frameRate} fps`,
    disabled: !isVideoResolutionFrameRateSupported(props.configuration.resolution, frameRate),
  }));
  return (
    <>
      <SettingsControlRow label={translate('settings.videoQuality.resolutionLabel')}>
        <ProductSelect
          aria-label={translate('settings.videoQuality.resolutionLabel')}
          containerClassName="settings-compact-select-shell"
          menuPlacement="auto"
          menuScrollable={false}
          value={props.configuration.resolution}
          options={Object.values(VideoResolutionPreset).map((value) => ({
            value,
            label:
              value === VideoResolutionPreset.SOURCE
                ? getResolutionLabel(value)
                : `${translate('settings.videoQuality.upTo')} ${getResolutionLabel(value)}`,
            disabled: !isVideoResolutionFrameRateSupported(value, props.configuration.frameRate),
          }))}
          onChange={(resolution) => {
            if (isVideoResolutionFrameRateSupported(resolution, props.configuration.frameRate)) {
              props.onChange({ ...props.configuration, resolution });
            }
          }}
        />
      </SettingsControlRow>
      <SettingsControlRow label={translate('settings.videoQuality.frameRateLabel')}>
        <ProductSelect
          aria-label={translate('settings.videoQuality.frameRateLabel')}
          containerClassName="settings-compact-select-shell"
          menuPlacement="auto"
          menuScrollable={false}
          value={String(props.configuration.frameRate)}
          options={frameRateOptions}
          onChange={(value) => {
            const frameRate = resolveSelectedFrameRate(value);
            if (isVideoResolutionFrameRateSupported(props.configuration.resolution, frameRate)) {
              props.onChange({ ...props.configuration, frameRate });
            }
          }}
        />
      </SettingsControlRow>
    </>
  );
}

export function VideoQualityProfileEditor(props: {
  busy: boolean;
  onClose: () => void;
  onSave: (profile: VideoRecordingProfile) => Promise<void>;
  profile?: VideoRecordingProfile;
}) {
  const titleId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [initialDraft] = useState(() => structuredClone(createDraft(props.profile)));
  const [draft, setDraft] = useState(() => structuredClone(initialDraft));
  const hasUnsavedChanges = JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const codecSupport = useProfileCodecSupport(draft.configuration.codec);
  const cannotSave =
    props.busy ||
    !draft.name.trim() ||
    codecSupport === 'checking' ||
    codecSupport === 'unavailable';
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!cannotSave) void props.onSave(draft);
  };

  return (
    <SettingsEditorDialog
      isOpen
      labelledBy={titleId}
      onClose={props.onClose}
      closeDisabled={props.busy}
      hasUnsavedChanges={hasUnsavedChanges}
      width="560px"
      dialogClassName="[&_.sniptale-modal-header-sm]:shrink-0"
      title={
        <span id={titleId}>
          {translate(
            props.profile ? 'settings.videoQuality.editTitle' : 'settings.videoQuality.createTitle'
          )}
        </span>
      }
      closeTitle={translate('common.actions.close')}
    >
      {({ requestClose }) => (
        <form onSubmit={onSubmit} className="contents">
          <ProductModalBody compact className="sniptale-settings-form space-y-4">
            <SettingsControlRow label={translate('settings.videoQuality.nameLabel')}>
              <div className="sniptale-text-value">
                <ProductInput
                  ref={nameInput}
                  aria-label={translate('settings.videoQuality.nameLabel')}
                  className="sniptale-input-compact"
                  autoFocus
                  maxLength={80}
                  placeholder={translate('settings.videoQuality.namePlaceholder')}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
                />
                {draft.name ? (
                  <InspectorFieldClear
                    label={translate('settings.videoQuality.nameLabel')}
                    target={nameInput}
                  />
                ) : null}
              </div>
            </SettingsControlRow>
            <div className="sniptale-parameter-stack border-b border-[var(--sniptale-color-border-subtle)] pb-3">
              <VideoProfileGeometryFields
                configuration={draft.configuration}
                onChange={(configuration) => setDraft({ ...draft, configuration })}
              />
            </div>
            <div className="grid gap-1">
              <VideoProfileFormatFields
                configuration={draft.configuration}
                onChange={(configuration) => setDraft({ ...draft, configuration })}
              />
            </div>
            <p
              role="status"
              className="min-h-8 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
            >
              {codecSupport === 'available' || codecSupport === 'checking'
                ? ''
                : translate(
                    codecSupport === 'unavailable'
                      ? 'settings.videoQuality.codecUnavailable'
                      : 'settings.videoQuality.codecUnknown'
                  )}
            </p>
          </ProductModalBody>
          <ProductModalFooter compact className="shrink-0">
            <ProductActionButton
              type="button"
              compact
              tone="secondary"
              disabled={props.busy}
              onClick={requestClose}
            >
              {translate('settings.videoQuality.cancel')}
            </ProductActionButton>
            <ProductActionButton type="submit" compact tone="primary" disabled={cannotSave}>
              {translate('settings.videoQuality.save')}
            </ProductActionButton>
          </ProductModalFooter>
        </form>
      )}
    </SettingsEditorDialog>
  );
}
