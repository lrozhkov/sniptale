import { useMediaPreview } from './media-preview';
import { useMediaBrowser } from './media-browser';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { matchesLibraryFilters } from '../../features/media-hub/library-filters';
import { MediaDuration, ReviewSequenceLibrary, useLibraryFileDrop } from './sequence-library';
import { Film } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { translate } from '../../platform/i18n';
import type { EditorStartItem } from '../../ui/editor-start';
import { EditorStartThumbnail } from '../../ui/editor-start/thumbnail';
import { MediaLibraryList } from '../../ui/media-library-list';
import { useFolderNavigation } from '../../ui/library-folders';
import { usePickerFolders } from '../library-preview/folders';
import type { ReviewStartSource, StartCatalog, StartVideo } from './start-source';
import { reviewPlacementLabel } from './start-source';
import { formatTime } from '../library-preview/time-format';
import { partitionStartFiles, setPendingStartBatchFiles } from './batch-import';

interface VideoPickerProps {
  anchor: HTMLElement | null;
  groupId?: string;
  local?: boolean;
  catalog: StartCatalog;
  projects: EditorStartItem[];
  status: 'loading' | 'ready' | 'error';
  thumbnail: ReviewStartSource['thumbnail'];
  action: {
    pending: boolean;
    opening: boolean;
    duplicate: File | null;
    error: string | null;
    retryLabel: string;
    recover(): void;
    clear(): void;
    open(id: string): void;
    create(video: StartVideo): void;
    importVideo(file: File, asCopy?: boolean): void;
  };
  onRefresh(): void;
  onClose(): void;
}

function VideoThumbnail({
  video,
  load,
}: {
  video: StartVideo;
  load: ReviewStartSource['thumbnail'];
}) {
  const item = useMemo(
    () => ({
      id: video.id,
      title: video.filename,
      detail: '',
      loadThumbnail: (signal: AbortSignal) => load(video.id, signal),
    }),
    [video.id, video.filename, load]
  );
  return (
    <span className="relative block h-full [&>span:first-child]:h-full [&>span:first-child]:w-full">
      <EditorStartThumbnail item={item} fallback={<Film size={24} />} />
      <MediaDuration seconds={video.duration} />
    </span>
  );
}

function ProjectChoices(props: {
  video: StartVideo;
  projects: EditorStartItem[];
  action: VideoPickerProps['action'];
}) {
  return (
    <div className="flex min-h-0 flex-col items-start gap-3 overflow-y-auto p-5">
      <h3 className="max-w-full truncate text-sm font-medium">{props.video.filename}</h3>
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.action.pending}
        onClick={() => props.action.create(props.video)}
      >
        {translate('videoEditor.app.newProjectAction')}
      </ProductActionButton>
      {props.projects.map((project) => (
        <button
          key={project.id}
          type="button"
          disabled={props.action.pending}
          className="flex w-full items-center justify-between gap-3 rounded border
            border-[var(--sniptale-color-border-soft)] p-3 text-left text-sm
            hover:bg-[var(--sniptale-color-surface-hover)]"
          onClick={() => props.action.open(project.id)}
        >
          <span className="truncate">{project.title}</span>
          <span className="shrink-0 text-[var(--sniptale-color-text-secondary)]">
            {project.detail}
          </span>
        </button>
      ))}
    </div>
  );
}

function screenLabel(video: StartVideo) {
  const group = video.recordingGroup;
  if (!group) return video.filename;
  const { width, height } = group.dimensions ?? video;
  const label = group.sourceLabel || video.filename;
  return [
    String(group.order + 1),
    label,
    width && height && `${width} × ${height}`,
    video.duration && formatTime(video.duration),
  ]
    .filter(Boolean)
    .join(' · ');
}

function visibleVideos(videos: StartVideo[], groupId: string | null, query: string, view: string) {
  if (groupId)
    return videos
      .filter((v) => v.recordingGroup?.groupId === groupId)
      .sort((a, b) => (a.recordingGroup?.order ?? 0) - (b.recordingGroup?.order ?? 0))
      .map((video) => ({ ...video, filename: screenLabel(video) }));
  const shown = new Set<string>();
  const search = query.trim().toLocaleLowerCase();
  return videos.filter((video) => {
    const group = video.recordingGroup;
    if (!group && view === 'groups') return false;
    if (
      ![video.filename, group?.sourceLabel].some((name) =>
        name?.toLocaleLowerCase().includes(search)
      )
    )
      return false;
    if (!group) return true;
    if (shown.has(group.groupId)) return false;
    shown.add(group.groupId);
    return true;
  });
}

function linkedProjects(props: VideoPickerProps, video: StartVideo) {
  const linked = new Map<string, string>();
  for (const project of props.catalog.projects) {
    if (project.unavailableReason) continue;
    const placement = project.placements?.find((item) => item.mediaId === video.id);
    if (placement) linked.set(project.aggregateId, reviewPlacementLabel(placement));
    else if (!project.placements && (project.sourceMediaId ?? project.aggregateId) === video.id)
      linked.set(project.aggregateId, '');
  }
  return props.projects.flatMap((project) => {
    const detail = linked.get(project.id);
    return detail === undefined
      ? []
      : [detail ? { ...project, detail: [detail, project.detail].join(' · ') } : project];
  });
}

export function ReviewStartVideos(props: VideoPickerProps) {
  const { action, catalog, status } = props;
  const [query, setQuery] = useState('');
  const folders = useFolderNavigation(usePickerFolders('video-start'), catalog.videos, query, () =>
    setQuery('')
  );
  const [view, setView] = useState('all');
  const [group, setGroup] = useState<string | null>(props.groupId ?? null);
  const [selected, setSelected] = useState<StartVideo | null>(null);
  const [stagedStartFiles, setStagedStartFiles] = useState<File[]>([]);
  const [startBatchNotice, setStartBatchNotice] = useState<string | null>(null);

  const handleStartFiles = (files: File[]) => {
    if (!files.length || action.pending) return;
    setStartBatchNotice(null);
    const combined = [...stagedStartFiles, ...files];
    const { primaryVideo, remainingFiles } = partitionStartFiles(combined);
    if (!primaryVideo) {
      setStagedStartFiles(combined);
      setStartBatchNotice(
        translate('gallery.videoReview.batchStartVideoRequired').replace(
          '{count}',
          String(combined.length)
        )
      );
      return;
    }
    setStagedStartFiles([]);
    setPendingStartBatchFiles(remainingFiles);
    if (remainingFiles.length > 0) {
      setStartBatchNotice(
        translate('gallery.videoReview.batchStartQueuedNotice')
          .replace('{name}', primaryVideo.name)
          .replace('{count}', String(remainingFiles.length))
      );
    }
    action.importVideo(primaryVideo);
  };

  const fileDrop = useLibraryFileDrop(action.pending, handleStartFiles);
  const active =
    selected &&
    catalog.videos.find((v) => v.id === selected.id && v.revision === selected.revision);
  const title = selected
    ? translate('gallery.videoReview.startOpenProject')
    : group
      ? translate('gallery.videoReview.startMainScreen')
      : translate('gallery.videoReview.startChooseVideo');
  const back = () => {
    setPendingStartBatchFiles([]);
    action.clear();
    if (selected) setSelected(null);
    else if (props.groupId) props.onClose();
    else setGroup(null);
  };
  const select = (id: string) => {
    const video = catalog.videos.find((item) => item.id === id);
    if (!video || video.remote?.conflict) return;
    setPendingStartBatchFiles([]);
    action.clear();
    const groupId = video.recordingGroup?.groupId;
    if (
      !group &&
      groupId &&
      (video.incompleteGroup ||
        catalog.videos.filter((v) => v.recordingGroup?.groupId === groupId).length > 1)
    )
      setGroup(groupId);
    else if (linkedProjects(props, video).length) setSelected(video);
    else action.create(video);
  };
  const incomplete =
    group &&
    catalog.videos.some(
      (video) => video.recordingGroup?.groupId === group && video.incompleteGroup
    );
  const error =
    action.error ??
    (selected && !active ? translate('gallery.videoReview.startUnavailable') : null);
  const input = useRef<HTMLInputElement>(null);
  const views = (catalog.views ?? []).filter(
    (entry) => entry.folderFilter === 'all' || entry.folderFilter === 'recording'
  );
  const filter = views.find((entry) => view === 'view:' + entry.id);
  const videos =
    folders.enabled && !group
      ? catalog.videos.filter(folders.accepts)
      : filter && !group
        ? catalog.videos.filter(
            (video) =>
              video.filters && matchesLibraryFilters(video.filters, filter.filters, Date.now())
          )
        : catalog.videos;
  const browser = useMediaBrowser(videos, (item) => item.filters, true);
  const shown = visibleVideos(
    group ? videos : browser.rows,
    group,
    query,
    folders.enabled ? 'all' : view
  );
  const preview = useMediaPreview(shown, (item) => item.filters, !!props.local);
  const thumbnail = (video: StartVideo) => <VideoThumbnail video={video} load={props.thumbnail} />;
  const content = (
    <>
      {action.opening && (
        <p role="status" className="px-5 pt-4 text-sm">
          {translate('common.states.loading')}
        </p>
      )}
      {startBatchNotice && (
        <div
          role={stagedStartFiles.length > 0 ? 'alert' : 'status'}
          data-ui="gallery.videoReview.startBatchNotice"
          className="flex flex-wrap items-center justify-between gap-2 px-5 pt-3 text-sm"
        >
          <span>{startBatchNotice}</span>
          {stagedStartFiles.length > 0 && (
            <ProductActionButton
              compact
              tone="secondary"
              onClick={() => {
                setStagedStartFiles([]);
                setStartBatchNotice(null);
                setPendingStartBatchFiles([]);
              }}
            >
              {translate('gallery.videoReview.batchClearSelection')}
            </ProductActionButton>
          )}
        </div>
      )}
      {action.duplicate && (
        <div role="alert" className="flex items-center gap-3 px-5 pt-4 text-sm">
          {translate('gallery.videoReview.startDuplicate')}
          <ProductActionButton
            compact
            tone="secondary"
            onClick={() => {
              if (action.duplicate) action.importVideo(action.duplicate, true);
            }}
          >
            {translate('gallery.videoReview.startImportCopy')}
          </ProductActionButton>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-center gap-3 px-5 py-3 text-sm text-[var(--sniptale-color-text-danger)]"
        >
          {error}
          <button type="button" className="underline" onClick={action.recover}>
            {action.retryLabel}
          </button>
        </div>
      )}
      {incomplete && !selected && (
        <p role="status" className="px-5 pt-4 text-sm">
          {translate('gallery.videoReview.startIncomplete')}
        </p>
      )}
      {group && !selected && (
        <p className="px-5 pt-4 text-sm">{translate('gallery.videoReview.startMainHint')}</p>
      )}
      {active && status === 'ready' ? (
        <ProjectChoices video={active} action={action} projects={linkedProjects(props, active)} />
      ) : !selected || status !== 'ready' ? (
        <MediaLibraryList
          navigation={group ? undefined : folders}
          unavailable={(item) => !!item.remote?.conflict}
          label={title}
          items={shown}
          renderCard={preview.card}
          details={preview.details}
          total={
            group
              ? catalog.videos.filter((v) => v.recordingGroup?.groupId === group).length
              : catalog.videos.length
          }
          status={status === 'error' ? 'failed' : status}
          busy={action.pending}
          onRetry={props.onRefresh}
          onSelect={select}
          emptyLabel={translate('gallery.videoReview.noVideos')}
          thumbnail={(video) => <VideoThumbnail video={video} load={props.thumbnail} />}
        />
      ) : null}
    </>
  );
  return (
    <ReviewSequenceLibrary
      navigation={folders}
      controls={browser.controls}
      standalone="video.start.picker"
      anchor={props.anchor}
      title={title}
      onClose={() => {
        setPendingStartBatchFiles([]);
        props.onClose();
      }}
      choosePreview={
        preview.item
          ? () => {
              if (!preview.item) return;
              preview.close();
              select(preview.item.id);
            }
          : undefined
      }
      onBack={preview.item ? preview.close : back}
      confirming={action.opening || (!!(group || selected) && action.pending)}
      query={query}
      onQuery={setQuery}
      searchLabel={translate('gallery.videoReview.presentationSearchVideo')}
      viewId={filter || view === 'groups' ? view : 'all'}
      options={[
        { value: 'all', label: translate('gallery.videoReview.presentationLibraryVideos') },
        { value: 'groups', label: translate('gallery.videoReview.startGroups') },
        ...views.map((entry) => ({ value: 'view:' + entry.id, label: entry.name })),
      ]}
      onViewChange={setView}
      busy={action.pending}
      onUpload={() => input.current?.click()}
      {...fileDrop}
      step={
        group || selected || preview.item ? (
          <>
            {(group || selected) && (
              <div
                className={preview.item ? 'hidden' : 'review-media-results flex-col'}
                inert={!!preview.item}
                data-size="medium"
              >
                {content}
              </div>
            )}
            {preview.render(thumbnail)}
          </>
        ) : null
      }
    >
      <input
        type="file"
        hidden
        multiple
        ref={input}
        accept="video/webm,video/mp4,video/quicktime,image/*,audio/*"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          handleStartFiles(files);
        }}
      />
      {!group && !selected && <div className="flex min-h-0 flex-1 flex-col">{content}</div>}
    </ReviewSequenceLibrary>
  );
}
