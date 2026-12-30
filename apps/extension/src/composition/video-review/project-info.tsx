import { createCurrentFrameThumbnail } from '../../platform/media-utils/video-thumbnails';
import { ImagePlus } from 'lucide-react';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { useEffect, useState } from 'react';
import { translate } from '../../platform/i18n';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { formatBytes } from '../../platform/i18n/format-bytes';
import type { ReviewSource } from '../../features/video/review/types';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { ReviewSourceHeading, useSourceNames } from './project-sources';
import type { QuickEditWebcam } from '../../features/video/review/advanced/webcam';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import { readReviewWebcamInformation } from '../../workflows/video-review/webcam-source';
import { ReviewProjectTitle } from './project-controls';
import { formatPreciseTime } from '../library-preview/time-format';
import type { LoadedReview } from './use-session';

/** Project information reuses the session rename command and reads camera metadata on demand. */
export function ReviewProjectInfo(props: {
  resource: Pick<LoadedReview, 'file' | 'source' | 'sequenceSource'>;
  sequence?: ReviewSequence | undefined;
  name: string;
  busy: boolean;
  projectId?: string;
  readCover?: (() => Promise<Blob | undefined>) | undefined;
  onSetCover?: (() => Promise<Blob>) | undefined;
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
    <section className="sniptale-inspector-columns" data-ui="gallery.videoReview.projectInfo">
      <div className="sniptale-parameter-stack">
        <InspectorParameterRow label={translate('videoEditor.app.projectNameLabel')}>
          {props.onRename ? (
            <ReviewProjectTitle name={props.name} busy={props.busy} onRename={props.onRename} />
          ) : (
            <p className="text-right text-[13px] [overflow-wrap:anywhere]">{props.name}</p>
          )}
        </InspectorParameterRow>
        {props.active && props.readCover && props.onSetCover && (
          <ProjectCover
            key={props.projectId}
            read={props.readCover}
            save={props.onSetCover}
            busy={props.busy}
          />
        )}
      </div>
      <div className="sniptale-parameter-stack">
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
              <p
                role={cameraFailed ? 'alert' : 'status'}
                className={
                  cameraFailed
                    ? 'text-xs text-[var(--sniptale-color-danger)]'
                    : 'text-xs text-[var(--sniptale-color-text-muted)]'
                }
              >
                {translate(
                  cameraFailed ? 'gallery.preview.sourceMissing' : 'common.states.loading'
                )}
              </p>
            )}
          </div>
        ) : null}
      </div>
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
        value={formatPreciseTime(source.duration)}
      />
    </>
  );
}

function ProjectProperty({ label, value }: { label: string; value: string }) {
  return (
    <div className="sniptale-parameter-row" data-layout="inline">
      <dt className="sniptale-parameter-name">{label}</dt>
      <dd
        className="sniptale-parameter-value text-right tabular-nums [overflow-wrap:anywhere]
        text-[var(--sniptale-color-text-primary)]"
      >
        {value}
      </dd>
    </div>
  );
}

/** Capture the published image, before editor-only handles and overlays. */
export function captureProjectCover(video: HTMLVideoElement | null) {
  const stage = video?.closest('[data-ui="gallery.videoReview.stage"]');
  const output = stage?.querySelector<HTMLElement>('[data-ui="gallery.videoReview.manualPreview"]');
  if (output && output.style.display !== 'none') {
    const ready = output.querySelector('video');
    const frame =
      ready?.style.opacity === '1'
        ? ready
        : output.querySelector<HTMLCanvasElement>('canvas[data-preview-front="true"]');
    if (!frame) throw Error('frame-unavailable');
    return createCurrentFrameThumbnail(frame);
  }
  if (!video || video.parentElement?.style.opacity === '0') throw Error('frame-unavailable');
  return createCurrentFrameThumbnail(video);
}

function ProjectCover({
  read,
  save,
  busy,
}: {
  read(): Promise<Blob | undefined>;
  save(): Promise<Blob>;
  busy: boolean;
}) {
  const [cover, setCover] = useState<Blob | null>();
  const [url, setUrl] = useState<string>();
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    let current = true;
    void read().then(
      (blob) => {
        if (current) setCover((previous) => previous ?? blob ?? null);
      },
      () => {
        if (current) setCover((previous) => previous ?? null);
      }
    );
    return () => {
      current = false;
    };
  }, [read]);
  useEffect(() => {
    if (!cover) return;
    const link = URL.createObjectURL(cover);
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [cover]);
  const replace = async () => {
    if (busy || status === 'saving') return;
    setStatus('saving');
    try {
      setCover(await save());
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  };
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.projectCover">
      <h3>{translate('videoEditor.app.projectCover')}</h3>
      <div
        className="grid aspect-video w-full place-items-center overflow-hidden
        rounded-[var(--sniptale-radius-sm)] bg-[var(--sniptale-color-surface-canvas)] text-xs
        text-[var(--sniptale-color-text-secondary)]"
      >
        {url ? (
          <img
            src={url}
            alt={translate('videoEditor.app.projectCover')}
            className="h-full w-full object-contain"
          />
        ) : (
          translate(cover === null ? 'videoEditor.app.projectCoverEmpty' : 'common.states.loading')
        )}
      </div>
      <ReviewButton
        leadingIcon={ImagePlus}
        className={
          reviewTextButtonClassName + ' review-inspector-parameter-command justify-self-start'
        }
        disabled={busy || status === 'saving'}
        onClick={replace}
        label={translate(
          status === 'saving' ? 'common.states.loading' : 'videoEditor.app.projectCoverAction'
        )}
      />
      {status === 'failed' || status === 'saved' ? (
        <p
          role={status === 'failed' ? 'alert' : 'status'}
          className={
            status === 'failed'
              ? 'text-xs text-[var(--sniptale-color-danger)]'
              : 'text-xs text-[var(--sniptale-color-success)]'
          }
        >
          {translate(
            status === 'failed'
              ? 'videoEditor.app.projectCoverFailed'
              : 'videoEditor.app.projectCoverSaved'
          )}
        </p>
      ) : null}
    </div>
  );
}
