import { useEffect, useState } from 'react';
import { translate } from '../../platform/i18n';
import { formatBytes } from '../../platform/i18n/format-bytes';
import type { ReviewSource } from '../../features/video/review/types';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { ReviewSourceHeading, useSourceNames } from './project-sources';
import type { QuickEditWebcam } from '../../features/video/review/advanced/webcam';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import { readReviewWebcamInformation } from '../../workflows/video-review/webcam-source';
import { ReviewProjectTitle } from './project-controls';
import { reviewTimeLabel } from './controls';
import type { LoadedReview } from './use-session';

/** Project information reuses the session rename command and reads camera metadata on demand. */
export function ReviewProjectInfo(props: {
  resource: Pick<LoadedReview, 'file' | 'source' | 'sequenceSource'>;
  sequence?: ReviewSequence | undefined;
  name: string;
  busy: boolean;
  onRename: ((name: string) => Promise<void>) | undefined;
  index: ReviewMediaIndex | null;
  camera: QuickEditWebcam | undefined;
  cameraPending: boolean;
  cameraAttempt: number;
  active: boolean;
}) {
  const [cameraSource, setCameraSource] = useState<ReviewSource | null>(null);
  const [cameraFilename, setCameraFilename] = useState<string | null>(null);
  const [cameraFailed, setCameraFailed] = useState(false);
  const assetId = props.camera?.assetId;
  useEffect(() => {
    setCameraSource(null);
    setCameraFilename(null);
    setCameraFailed(false);
    if (!props.active || !assetId || props.cameraPending) return;
    const controller = new AbortController();
    void readReviewWebcamInformation(assetId, controller.signal)
      .then(({ source, filename }) => {
        if (!controller.signal.aborted) {
          setCameraSource(source);
          setCameraFilename(filename);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setCameraFailed(true);
      });
    return () => controller.abort();
  }, [assetId, props.active, props.cameraPending, props.cameraAttempt]);
  return (
    <section className="review-project-info" data-ui="gallery.videoReview.projectInfo">
      <div className="space-y-1">
        <h3>{translate('videoEditor.app.projectNameLabel')}</h3>
        {props.onRename ? (
          <ReviewProjectTitle name={props.name} busy={props.busy} onRename={props.onRename} />
        ) : (
          <p className="break-words text-sm">{props.name}</p>
        )}
      </div>
      <div className="space-y-1">
        <h3>{translate('gallery.preview.source')}</h3>
        {props.sequence ? (
          <SequenceProperties
            sequence={props.sequence}
            resource={props.resource}
            index={props.index}
          />
        ) : (
          <dl className="sniptale-parameter-stack text-[13px] leading-[18px]">
            <ProjectProperty
              label={translate('gallery.preview.filename')}
              value={props.resource.file.name}
            />
            <SourceProperties source={props.resource.source} />
            {props.index && <CodecProperties index={props.index} />}
          </dl>
        )}
      </div>
      {assetId ? (
        <div className="space-y-1" data-ui="gallery.videoReview.projectCameraInfo">
          <h3>{translate('gallery.videoReview.webcam')}</h3>
          {cameraSource ? (
            <dl className="sniptale-parameter-stack text-[13px] leading-[18px]">
              {cameraFilename ? (
                <ProjectProperty
                  label={translate('gallery.preview.filename')}
                  value={cameraFilename}
                />
              ) : null}
              <SourceProperties source={cameraSource} />
            </dl>
          ) : (
            <p className="text-xs text-[var(--sniptale-color-text-muted)]">
              {translate(cameraFailed ? 'gallery.preview.sourceMissing' : 'common.states.loading')}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function SequenceProperties({
  sequence,
  resource,
  index,
}: {
  sequence: ReviewSequence;
  resource: Pick<LoadedReview, 'file' | 'sequenceSource'>;
  index: ReviewMediaIndex | null;
}) {
  const name = useSourceNames(sequence.sources);
  return sequence.sources.map((source, i) => {
    const loaded = source.assetId === resource.sequenceSource?.assetId;
    return (
      <div key={source.id} className="min-w-0 space-y-1">
        <ReviewSourceHeading
          source={source}
          name={name(source, i, loaded ? resource.file.name : undefined)}
        />
        <dl className="sniptale-parameter-stack text-[13px] leading-[18px]">
          <SourceProperties source={source} />
          {loaded && index && <CodecProperties index={index} />}
        </dl>
      </div>
    );
  });
}

function CodecProperties({ index }: { index: ReviewMediaIndex }) {
  return (
    <>
      <ProjectProperty
        label={translate('gallery.videoReview.sourceVideoCodec')}
        value={index.videoCodec.toUpperCase()}
      />
      <ProjectProperty
        label={translate('gallery.videoReview.sourceAudioCodec')}
        value={index.audioCodec?.toUpperCase() ?? '—'}
      />
    </>
  );
}

function SourceProperties({ source }: { source: ReviewSource }) {
  return (
    <>
      <ProjectProperty label={translate('gallery.preview.type')} value={source.mimeType} />
      <ProjectProperty label={translate('gallery.preview.size')} value={formatBytes(source.size)} />
      {source.width > 0 && (
        <ProjectProperty
          label={translate('gallery.preview.resolution')}
          value={`${source.width} × ${source.height}`}
        />
      )}
      <ProjectProperty
        label={translate('gallery.preview.duration')}
        value={reviewTimeLabel(source.duration)}
      />
    </>
  );
}

function ProjectProperty({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-h-7 grid-cols-[minmax(6.5rem,1fr)_minmax(0,2fr)] items-baseline gap-2">
      <dt className="text-[var(--sniptale-color-text-secondary)]">{label}</dt>
      <dd
        className={[
          'min-w-0 break-words text-right tabular-nums [overflow-wrap:anywhere]',
          'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        {value}
      </dd>
    </div>
  );
}
