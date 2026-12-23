import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ToggleField, SelectField } from '../../ui/compact-inspector-controls';
import { exportReviewSubtitles } from '../../features/video/review/subtitle-export';
import type { ReviewTextDocument } from '../../features/video/review/text-types';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import { ReviewIntervalMap } from './interval-timing';
import { ReviewButton, ReviewDetails } from './controls';
import { translate } from '../../platform/i18n';
import { ReviewDetailDrawerFooter } from './preset-drawer';
import { ReviewTextInspectorForm } from './text-inspector-form';

type SubtitlesProps = {
  document: ReviewTextDocument;
  ids: readonly string[];
  wholeDocument: boolean;
  mainOffset: number | null;
  disabled: boolean;
  onClose(): void;
  embeddedHeader?: boolean | undefined;
};

/** One local file attempt owns projection, options and mounted download feedback. */
function useReviewSubtitleFile(props: SubtitlesProps) {
  const segments = useContext(ReviewIntervalMap);
  const [format, setFormat] = useState<'srt' | 'vtt'>('vtt');
  const [language, setLanguage] = useState<string | null>(null);
  const [onlyShown, setOnlyShown] = useState(false);
  const [normalizeOverlaps, setNormalizeOverlaps] = useState(false);
  const [download, setDownload] = useState<'idle' | 'started' | 'complete' | 'failed'>('idle');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const ids = props.wholeDocument
    ? props.document.fragments.map((fragment) => fragment.id)
    : props.ids;
  const languages = [...new Set(props.document.fragments.map((entry) => entry.language ?? ''))];
  const result = useMemo(() => {
    if (!segments || props.mainOffset === null) return null;
    return exportReviewSubtitles({
      fragments: props.document.fragments,
      segments,
      ids: props.wholeDocument
        ? props.document.fragments.map((fragment) => fragment.id)
        : props.ids,
      format,
      language,
      onlyShown,
      normalizeOverlaps,
      mainOffset: props.mainOffset,
    });
  }, [
    segments,
    props.document,
    props.ids,
    props.wholeDocument,
    props.mainOffset,
    format,
    language,
    onlyShown,
    normalizeOverlaps,
  ]);
  const start = () => {
    if (!result?.ok || !result.count || props.disabled || download === 'started') return;
    setDownload('started');
    try {
      downloadGalleryBlob(
        new Blob([result.text], {
          type: format === 'vtt' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8',
        }),
        `subtitles.${format}`,
        undefined,
        undefined,
        (state) => {
          if (mounted.current)
            setDownload(
              state === 'interrupted' ? 'failed' : state === 'complete' ? 'complete' : 'idle'
            );
        }
      );
    } catch {
      setDownload('failed');
    }
  };
  return {
    ids,
    languages,
    result,
    format,
    setFormat,
    language,
    setLanguage,
    onlyShown,
    setOnlyShown,
    normalizeOverlaps,
    setNormalizeOverlaps,
    download,
    setDownload,
    start,
  };
}

/** Disposable sidecar settings occupy the same exclusive inspector without project or audio writes. */
export function ReviewTextSubtitlesForm(props: SubtitlesProps) {
  const file = useReviewSubtitleFile(props);
  const { ids, result, download } = file;
  return (
    <ReviewTextInspectorForm
      dataUi="gallery.videoReview.textSubtitles"
      title={translate('gallery.videoReview.subtitlesTitle')}
      onBack={props.onClose}
      embeddedHeader={props.embeddedHeader}
    >
      <div className="review-text-form-grid">
        <div className="review-text-form-primary sniptale-parameter-stack min-w-0">
          <ReviewDetails
            initiallyOpen
            preferenceId="text-subtitles-settings"
            label={translate('gallery.videoReview.subtitlesFileTitle')}
          >
            {props.wholeDocument || ids.length > 1 ? (
              <InspectorParameterRow
                stacked
                label={translate('gallery.videoReview.subtitlesScope')}
              >
                <span className="tabular-nums">
                  {translate(
                    props.wholeDocument
                      ? 'gallery.videoReview.textRewriteAllScope'
                      : 'gallery.videoReview.textRewriteSelectedScope'
                  ).replace('{count}', String(ids.length))}
                </span>
              </InspectorParameterRow>
            ) : null}
            <fieldset
              disabled={props.disabled || download === 'started'}
              className="sniptale-parameter-stack min-w-0"
            >
              <SubtitleFileSettings file={file} />
            </fieldset>
          </ReviewDetails>
          {download === 'failed' && (
            <p role="alert" className="review-text-form-alert">
              {translate('gallery.videoReview.subtitlesDownloadFailed')}
            </p>
          )}
          {download === 'started' && (
            <p role="status" className="review-text-form-note">
              {translate('gallery.videoReview.subtitlesDownloadStarted')}
            </p>
          )}
          {download === 'complete' && (
            <p role="status" className="review-text-form-note">
              {translate('gallery.videoReview.subtitlesDownloaded')}
            </p>
          )}
        </div>
        <div className="review-text-form-secondary sniptale-parameter-stack min-w-0">
          <SubtitleFilePreview result={result} format={file.format} />
        </div>
      </div>
      <ReviewDetailDrawerFooter>
        <ReviewButton
          primary
          label={translate('gallery.videoReview.subtitlesDownload')}
          className="review-text-footer-command"
          disabled={props.disabled || !result?.ok || !result.count || download === 'started'}
          onClick={file.start}
        >
          <Download size={14} aria-hidden="true" />{' '}
          {translate('gallery.videoReview.subtitlesDownload')}
        </ReviewButton>
      </ReviewDetailDrawerFooter>
    </ReviewTextInspectorForm>
  );
}

function SubtitleFileSettings({ file }: { file: ReturnType<typeof useReviewSubtitleFile> }) {
  return (
    <>
      <SelectField
        label={translate('gallery.videoReview.subtitlesFormat')}
        value={file.format}
        options={[
          { value: 'vtt', label: translate('gallery.videoReview.subtitlesWebVtt') },
          { value: 'srt', label: translate('gallery.videoReview.subtitlesSrt') },
        ]}
        onChange={(value) => {
          file.setFormat(value);
          file.setDownload('idle');
        }}
      />
      <SelectField
        label={translate('gallery.videoReview.subtitlesLanguage')}
        value={file.language === null ? 'all' : `language:${file.language}`}
        options={[
          { value: 'all', label: translate('gallery.videoReview.subtitlesAllLanguages') },
          ...file.languages.map((value) => ({
            value: `language:${value}`,
            label: value || translate('gallery.videoReview.subtitlesUnspecifiedLanguage'),
          })),
        ]}
        onChange={(value) => {
          file.setLanguage(value === 'all' ? null : value.slice('language:'.length));
          file.setDownload('idle');
        }}
      />
      <ToggleField
        label={translate('gallery.videoReview.subtitlesOnlyShown')}
        value={file.onlyShown}
        onChange={() => {
          file.setOnlyShown((value) => !value);
          file.setDownload('idle');
        }}
      />
      {file.format === 'srt' &&
        (file.normalizeOverlaps || (file.result?.ok && file.result.overlaps)) && (
          <ToggleField
            label={translate('gallery.videoReview.subtitlesNormalize')}
            value={file.normalizeOverlaps}
            onChange={() => {
              file.setNormalizeOverlaps((value) => !value);
              file.setDownload('idle');
            }}
          />
        )}
    </>
  );
}

function SubtitleFilePreview({
  result,
  format,
}: {
  result: ReturnType<typeof useReviewSubtitleFile>['result'];
  format: 'srt' | 'vtt';
}) {
  return (
    <>
      {!result || !result.ok ? (
        <p role="alert" className="review-text-form-alert">
          {translate('gallery.videoReview.subtitlesUnavailable')}
        </p>
      ) : (
        <>
          <p role="status" className="review-text-form-note">
            {translate('gallery.videoReview.subtitlesCount').replace(
              '{count}',
              String(result.count)
            )}
          </p>
          {!!result.approximate && (
            <p className="review-text-form-note">
              {translate('gallery.videoReview.recognitionApproximate')}
            </p>
          )}
          {result.overlaps && (
            <p className="review-text-form-note">
              {translate(
                result.normalized
                  ? 'gallery.videoReview.subtitlesNormalized'
                  : format === 'srt'
                    ? 'gallery.videoReview.subtitlesOverlap'
                    : 'gallery.videoReview.subtitlesSimultaneous'
              )}
            </p>
          )}
          {!!result.excluded && (
            <p className="review-text-form-note">
              {translate('gallery.videoReview.subtitlesExcluded')}
            </p>
          )}
          {result.blankLines && (
            <p className="review-text-form-note">
              {translate('gallery.videoReview.subtitlesBlankLines')}
            </p>
          )}
          <ReviewDetails
            initiallyOpen
            preferenceId="text-subtitles-preview"
            label={translate('gallery.videoReview.subtitlesPreview')}
          >
            <p className="review-text-form-note !px-0">
              {translate('gallery.videoReview.subtitlesClock')}
            </p>
            <pre
              className={[
                'max-h-40 w-full min-w-0 overflow-auto whitespace-pre-wrap break-words',
                'rounded-[var(--sniptale-editor-radius,6px)] border',
                'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
                'p-2 font-mono text-xs leading-4 tabular-nums',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
            >
              {result.text.slice(0, 4000)}
            </pre>
            {result.text.length > 4000 && (
              <p className="review-text-form-note !px-0">
                {translate('gallery.videoReview.subtitlesPreviewLimited')}
              </p>
            )}
          </ReviewDetails>
        </>
      )}
    </>
  );
}
