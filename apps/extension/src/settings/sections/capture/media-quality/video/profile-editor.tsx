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
import { settingsErrorClassName } from '../../../../section-surface/classes';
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
  busy: boolean;
  configuration: VideoOutputProfile;
  onChange: (configuration: VideoOutputProfile) => void;
}) {
  const codecOptions = Object.values(VideoOutputCodec)
    .filter((codec) => isVideoOutputCodecCompatible(props.configuration.container, codec))
    .map((value) => ({ value, label: getCodecLabel(value) }));
  return (
    <div className="sniptale-parameter-stack">
      <SettingsControlRow label={translate('settings.videoQuality.qualityLabel')}>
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
            disabled: props.busy,
          }))}
          onChange={(quality) => props.onChange({ ...props.configuration, quality })}
        />
      </SettingsControlRow>
      <SettingsControlRow label={translate('settings.videoQuality.containerLabel')}>
        <CompactSegmentedSelector
          columns={2}
          ariaLabel={translate('settings.videoQuality.containerLabel')}
          value={props.configuration.container}
          options={Object.values(VideoOutputContainer).map((container) => ({
            value: container,
            label: container === VideoOutputContainer.MP4 ? 'MP4' : 'WebM',
            disabled: props.busy,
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
      <SettingsControlRow label={translate('settings.videoQuality.codecLabel')}>
        <ProductSelect
          aria-label={translate('settings.videoQuality.codecLabel')}
          containerClassName="settings-compact-select-shell"
          disabled={props.busy}
          menuPlacement="auto"
          menuScrollable={false}
          value={props.configuration.codec}
          options={codecOptions}
          onChange={(codec) => props.onChange({ ...props.configuration, codec })}
        />
      </SettingsControlRow>
    </div>
  );
}

function resolveSelectedFrameRate(value: string): VideoFrameRate {
  if (value === String(VideoFrameRate.FPS24)) return VideoFrameRate.FPS24;
  if (value === String(VideoFrameRate.FPS60)) return VideoFrameRate.FPS60;
  return VideoFrameRate.FPS30;
}

function VideoProfileGeometryFields(props: {
  busy: boolean;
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
          disabled={props.busy}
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
      <SettingsControlRow
        label={translate('settings.videoQuality.frameRateLabel')}
        description={translate('settings.videoQuality.geometryHelp')}
      >
        <ProductSelect
          aria-label={translate('settings.videoQuality.frameRateLabel')}
          containerClassName="settings-compact-select-shell"
          disabled={props.busy}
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
  error?: string | null;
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
      footerPlacement="content"
      hasUnsavedChanges={hasUnsavedChanges}
      width="560px"
      title={
        <span id={titleId}>
          {translate(
            props.profile ? 'settings.videoQuality.editTitle' : 'settings.videoQuality.createTitle'
          )}
        </span>
      }
    >
      {({ requestClose }) => (
        <form onSubmit={onSubmit} className="contents">
          <ProductModalBody compact className="sniptale-settings-form space-y-3">
            <SettingsControlRow label={translate('settings.videoQuality.nameLabel')}>
              <div className="sniptale-text-value">
                <ProductInput
                  ref={nameInput}
                  aria-label={translate('settings.videoQuality.nameLabel')}
                  className="sniptale-input-compact"
                  autoFocus
                  disabled={props.busy}
                  maxLength={80}
                  placeholder={translate('settings.videoQuality.namePlaceholder')}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
                />
                {draft.name && !props.busy ? (
                  <InspectorFieldClear
                    label={translate('settings.videoQuality.nameLabel')}
                    target={nameInput}
                  />
                ) : null}
              </div>
            </SettingsControlRow>
            <div className="sniptale-parameter-stack">
              <VideoProfileGeometryFields
                busy={props.busy}
                configuration={draft.configuration}
                onChange={(configuration) => setDraft({ ...draft, configuration })}
              />
            </div>
            <VideoProfileFormatFields
              busy={props.busy}
              configuration={draft.configuration}
              onChange={(configuration) => setDraft({ ...draft, configuration })}
            />
            <p
              role="status"
              className={[
                'min-h-8 px-2 text-xs leading-4',
                codecSupport === 'unavailable'
                  ? 'text-[var(--sniptale-color-danger)]'
                  : 'text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              {codecSupport === 'available' || codecSupport === 'checking'
                ? ''
                : translate(
                    codecSupport === 'unavailable'
                      ? 'settings.videoQuality.codecUnavailable'
                      : 'settings.videoQuality.codecUnknown'
                  )}
            </p>
            {props.error ? (
              <p role="alert" className={settingsErrorClassName}>
                {props.error}
              </p>
            ) : null}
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
