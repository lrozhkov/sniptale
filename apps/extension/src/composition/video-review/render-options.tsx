import { useState, useEffect, type ReactNode } from 'react';
import {
  type VideoQuality,
  VideoResolutionPreset,
} from '@sniptale/runtime-contracts/video/types/types';
import { NumericRow, SelectField } from '../../ui/compact-inspector-controls';
import { RotateCcw } from 'lucide-react';
import { DetailEnhancementField } from '../../ui/video-export/detail-enhancement-field';
import { VideoExportSizeHint } from '../../ui/video-export/size-estimate';
import { reviewOutputCodecs } from '../../workflows/video-review/render-settings';
import { translate } from '../../platform/i18n';
import { formatBytes } from '../../platform/i18n/format-bytes';
import {
  ReviewButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTimeLabel,
} from './controls';
import type { useReviewExport } from './use-export';
import type { ReviewPreset } from './use-review-export-settings';
import { RenderPresetLibrary } from './render-preset-library';

type Exporter = ReturnType<typeof useReviewExport>;
type Profile = NonNullable<Exporter['profile']>;
const presets: readonly ReviewPreset[] = [
  'balanced',
  'fast',
  'compact',
  'quality',
  'compatible',
  'size',
];

function SizeTarget({ profile, busy }: { profile: Profile; busy: boolean }) {
  const [draft, setDraft] = useState<number | null>(null);
  const bytesPerMiB = 1024 ** 2;
  return (
    <div data-ui="gallery.videoReview.sizeTarget" className="min-w-0 space-y-1">
      <NumericRow
        appearance="plain"
        label={translate('gallery.videoReview.renderProfile.target')}
        value={draft ?? profile.targetBytes / bytesPerMiB}
        min={0.01}
        max={8192}
        step={0.01}
        precision={2}
        disabled={busy}
        onPreviewValue={setDraft}
        onCancelValue={() => setDraft(null)}
        onCommitValue={(value) => {
          setDraft(null);
          profile.setTargetBytes(Math.round(value * bytesPerMiB));
        }}
      />
      <p
        role="status"
        className={
          profile.budgetTooSmall
            ? 'text-[var(--sniptale-color-danger)]'
            : 'text-[var(--sniptale-color-text-secondary)]'
        }
      >
        {translate(
          profile.budgetTooSmall
            ? 'gallery.videoReview.renderProfile.budget'
            : 'gallery.videoReview.renderProfile.approximate'
        )}
      </p>
    </div>
  );
}

function ProfileActions({ profile, busy }: { profile: Profile; busy: boolean }) {
  if (!profile.modified && !profile.library) return null;
  return (
    <span className="inline-flex items-center">
      {profile.modified && (
        <ReviewButton
          label={translate('gallery.videoReview.renderProfile.reset')}
          title={
            translate('gallery.videoReview.renderProfile.modified') +
            ' · ' +
            translate('gallery.videoReview.renderProfile.reset')
          }
          className={reviewIconButtonClassName}
          disabled={busy}
          onClick={profile.reset}
        >
          <RotateCcw size={16} aria-hidden="true" />
        </ReviewButton>
      )}
      {profile.library && <RenderPresetLibrary actions={profile.library} busy={busy} />}
    </span>
  );
}

function SizeForecast({ exporter }: { exporter: Exporter }) {
  const status = exporter.sizeEstimate;
  const range =
    status?.kind === 'ready'
      ? translate('gallery.videoReview.renderProfile.range')
          .replace('{min}', formatBytes(status.estimate.lowerBytes))
          .replace('{max}', formatBytes(status.estimate.upperBytes))
      : undefined;
  return <VideoExportSizeHint status={status ?? null} range={range} />;
}

/** Output choices remain reachable when a selected encoder is unavailable. */
export function ReviewRenderOptions({
  exporter,
  busy,
  mix,
}: {
  exporter: Exporter;
  busy: boolean;
  mix?: ReactNode;
}) {
  const { setSizeEstimateVisible } = exporter;
  useEffect(() => {
    setSizeEstimateVisible?.(!busy);
    return () => setSizeEstimateVisible?.(false);
  }, [setSizeEstimateVisible, busy]);
  if (!exporter.index || !exporter.renderSettings) return null;
  const settings = exporter.renderSettings;
  const { profile } = exporter;
  const effective = profile?.effective ?? settings;
  const compatible = profile?.preset === 'compatible';
  const format = effective.format ?? exporter.index.container;
  const encodedCodecs = reviewOutputCodecs(exporter.index, format);
  const sourceCodec = exporter.index.videoCodec;
  const codecs =
    exporter.sourceVideoAvailable &&
    settings.quality === undefined &&
    format === exporter.index.container &&
    !encodedCodecs.some((codec) => codec === sourceCodec)
      ? [sourceCodec, ...encodedCodecs]
      : encodedCodecs;
  const currentPlan = exporter.plan();
  const copying = currentPlan.kind === 'ready' && currentPlan.video === 'copy';
  const selectedCodec = effective.codec ?? (copying ? sourceCodec : codecs[0]);
  const options =
    selectedCodec && !codecs.includes(selectedCodec) ? [selectedCodec, ...codecs] : codecs;
  const basic = (
    <fieldset className="review-inspector-columns">
      <div className="min-w-0 sniptale-parameter-stack">
        {profile && (
          <SelectField<ReviewPreset>
            labelAccessory={<ProfileActions profile={profile} busy={busy} />}
            className={reviewSelectFieldClassName}
            label={translate('gallery.videoReview.renderProfile.label')}
            disabled={busy}
            value={profile.preset}
            options={presets.map((value) => ({
              value,
              label: translate(`gallery.videoReview.renderProfile.${value}`),
            }))}
            onChange={profile.setPreset}
          />
        )}
        {profile?.preset === 'size' && <SizeTarget profile={profile} busy={busy} />}
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('videoEditor.exportDialog.formatLabel')}
          disabled={busy || compatible}
          value={format}
          options={(['mp4', 'webm'] as const).map((value) => ({
            value,
            label: value === 'mp4' ? 'MP4' : 'WebM',
            disabled:
              value !== exporter.index!.container &&
              reviewOutputCodecs(exporter.index!, value).length === 0,
          }))}
          onChange={(format) => {
            if (
              (profile && profile.preset !== 'balanced') ||
              (format === exporter.index!.container && settings.quality === undefined)
            ) {
              const { codec: _previous, ...sourceSettings } = settings;
              exporter.setRenderSettings({ ...sourceSettings, format });
              return;
            }
            const codec = reviewOutputCodecs(exporter.index!, format)[0];
            if (codec) exporter.setRenderSettings({ ...settings, format, codec });
            else if (format === exporter.index!.container) {
              const { codec: _previous, ...sourceSettings } = settings;
              exporter.setRenderSettings({ ...sourceSettings, format });
            }
          }}
        />
        {mix}
      </div>
      <div className="min-w-0 sniptale-parameter-stack">
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('videoEditor.exportDialog.resolutionLabel')}
          disabled={busy}
          value={settings.resolution ?? VideoResolutionPreset.SOURCE}
          options={Object.values(VideoResolutionPreset).map((value) => ({
            value,
            label:
              value === VideoResolutionPreset.SOURCE
                ? translate('gallery.videoReview.exportSceneSize')
                : value.toLowerCase(),
          }))}
          onChange={(resolution) => exporter.setRenderSettings({ ...settings, resolution })}
        />
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.exportFrameRate')}
          disabled={busy}
          value={String(settings.frameRate)}
          options={[
            { value: '0', label: translate('gallery.videoReview.exportSourceRate') },
            ...[24, 30, 60].map((fps) => ({ value: String(fps), label: String(fps) })),
          ]}
          onChange={(value) => {
            const frameRate = Number(value);
            if (frameRate === 0 || frameRate === 24 || frameRate === 30 || frameRate === 60)
              exporter.setRenderSettings({ ...settings, frameRate, frameRateMode: 'constant' });
          }}
        />
        {profile?.preset !== 'size' && (
          <SelectField<VideoQuality | 'source'>
            className={reviewSelectFieldClassName}
            label={translate('gallery.videoReview.exportQuality')}
            disabled={busy}
            value={effective.quality ?? (copying ? 'source' : 'HIGH')}
            options={[
              {
                value: 'source',
                label: translate('gallery.videoReview.exportSourceVideo'),
                disabled: !exporter.sourceVideoAvailable,
              },
              { value: 'LOW', label: translate('videoEditor.exportDialog.qualityLow') },
              { value: 'MEDIUM', label: translate('videoEditor.exportDialog.qualityMedium') },
              { value: 'HIGH', label: translate('videoEditor.exportDialog.qualityHigh') },
              { value: 'ULTRA', label: translate('videoEditor.exportDialog.qualityUltra') },
            ]}
            onChange={(quality) => {
              if (quality === 'source') {
                const { quality: _previous, ...sourceSettings } = settings;
                exporter.setRenderSettings(sourceSettings);
              } else exporter.setRenderSettings({ ...settings, quality });
            }}
          />
        )}
      </div>
    </fieldset>
  );
  const encoding = (
    <div className="review-inspector-columns">
      <div className="min-w-0 sniptale-parameter-stack">
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.exportCodec')}
          disabled={busy || compatible}
          value={selectedCodec ?? ''}
          options={options.map((codec) => ({
            disabled: !codecs.includes(codec),
            value: codec,
            label:
              codec === 'avc' ? 'H.264' : codec === 'hevc' ? 'H.265 / HEVC' : codec.toUpperCase(),
          }))}
          onChange={(codec) => {
            if (codec === 'av1' && !encodedCodecs.includes(codec)) {
              const { codec: _previous, ...sourceSettings } = settings;
              exporter.setRenderSettings(sourceSettings);
            } else exporter.setRenderSettings({ ...settings, codec });
          }}
        />
      </div>
      <div className="min-w-0 sniptale-parameter-stack">
        <DetailEnhancementField
          hintPresentation="tooltip"
          value={settings.detailEnhancement}
          disabled={busy}
          onChange={(detailEnhancement) =>
            exporter.setRenderSettings({ ...settings, detailEnhancement })
          }
        />
      </div>
    </div>
  );
  const advancedLabel = translate('gallery.videoReview.renderProfile.advanced');
  return (
    <div
      className="grid min-w-0 max-w-full gap-1.5 text-xs"
      data-ui="gallery.videoReview.exportSettings"
    >
      {basic}
      <div className="review-export-extras">
        <div data-ui="gallery.videoReview.profileDetails" className="sniptale-parameter-stack">
          <ReviewDetails preferenceId="export:encoding" label={advancedLabel}>
            {encoding}
          </ReviewDetails>
        </div>
        <SizeForecast exporter={exporter} />
      </div>
      {copying && (
        <p className="pb-1 text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.renderProfile.copy')}
        </p>
      )}
      {exporter.presentationDuration && exporter.hasBookends && (
        <ReviewPresentationDuration plan={exporter.presentationDuration} />
      )}
    </div>
  );
}

/** Read-only sequence timing is separate from codec and export-option edits. */
function ReviewPresentationDuration({
  plan,
}: {
  plan: NonNullable<Exporter['presentationDuration']>;
}) {
  return (
    <div
      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pb-2"
      data-ui="gallery.videoReview.exportDuration"
    >
      <span className="text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.presentationTotal')}
      </span>
      <span className="tabular-nums">{reviewTimeLabel(plan.totalDurationUs / 1_000_000)}</span>
      <div className="flex w-full flex-wrap gap-x-2 gap-y-1 text-[var(--sniptale-color-text-secondary)]">
        {plan.segments.map((segment) => (
          <span key={segment.name}>
            {translate(
              segment.name === 'intro'
                ? 'gallery.videoReview.presentationIntro'
                : segment.name === 'outro'
                  ? 'gallery.videoReview.presentationOutro'
                  : 'gallery.videoReview.presentationMain'
            )}{' '}
            {reviewTimeLabel((segment.endUs - segment.startUs) / 1_000_000)}
          </span>
        ))}
      </div>
    </div>
  );
}
