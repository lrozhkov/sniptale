import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { NativeDrawer } from '@sniptale/ui/product-modal/native-drawer';
import { ProductModalHeader } from '@sniptale/ui/product-modal';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { Film, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { translate } from '../../platform/i18n';
import type { EditorStartItem } from '../../ui/editor-start';
import { EditorStartThumbnail } from '../../ui/editor-start/thumbnail';
import { DebouncedMediaLibraryHeader } from '../../ui/media-library-header';
import { MediaLibraryList } from '../../ui/media-library-list';
import type { ReviewStartSource, StartCatalog, StartVideo } from './start-source';
import { reviewPlacementLabel } from './start-source';
import { formatTime } from '../library-preview/time-format';

interface VideoPickerProps {
  anchor: HTMLElement | null;
  groupId?: string;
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
    <span className="block h-full [&>span]:h-full [&>span]:w-full">
      <EditorStartThumbnail item={item} fallback={<Film size={24} />} />
    </span>
  );
}

function PickerHeader(
  props: Pick<VideoPickerProps, 'action' | 'onClose'> & {
    title: string;
    view: string;
    setView(view: string): void;
    setQuery(query: string): void;
  }
) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <DebouncedMediaLibraryHeader
      title={props.title}
      dataUi="video.start.videos"
      searchLabel={translate('gallery.videoReview.presentationSearchVideo')}
      filterLabel={translate('settings.editor.backgrounds.filter')}
      viewId={props.view}
      options={[
        { value: 'all', label: translate('gallery.videoReview.presentationLibraryVideos') },
        { value: 'groups', label: translate('gallery.videoReview.startGroups') },
      ]}
      onViewChange={props.setView}
      onQuery={props.setQuery}
      onClose={props.onClose}
    >
      <input
        type="file"
        hidden
        ref={input}
        accept="video/webm,video/mp4,video/quicktime"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) props.action.importVideo(file);
        }}
      />
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.action.pending}
        onClick={() => input.current?.click()}
      >
        {translate('gallery.videoReview.presentationComputer')}
      </ProductActionButton>
    </DebouncedMediaLibraryHeader>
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
  const [view, setView] = useState('all');
  const [group, setGroup] = useState<string | null>(props.groupId ?? null);
  const [selected, setSelected] = useState<StartVideo | null>(null);
  const active =
    selected &&
    catalog.videos.find((v) => v.id === selected.id && v.revision === selected.revision);
  const title = selected
    ? translate('gallery.videoReview.startOpenProject')
    : group
      ? translate('gallery.videoReview.startMainScreen')
      : translate('gallery.videoReview.startChooseVideo');
  const back = () => {
    action.clear();
    if (selected) setSelected(null);
    else if (props.groupId) props.onClose();
    else setGroup(null);
  };
  const select = (id: string) => {
    const video = catalog.videos.find((item) => item.id === id);
    if (!video) return;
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
  return (
    <NativeDrawer
      anchor={props.anchor}
      title={title}
      onClose={props.onClose}
      dataUi="video.start.picker"
      containKeys
    >
      <div hidden={!!group || !!selected} inert={action.opening}>
        <PickerHeader
          action={action}
          onClose={props.onClose}
          title={translate('gallery.videoReview.startChooseVideo')}
          view={view}
          setView={setView}
          setQuery={setQuery}
        />
      </div>
      {(group || selected) && (
        <ProductModalHeader
          title={title}
          actions={
            <div className="flex items-center gap-3">
              <ProductActionButton
                compact
                tone="secondary"
                disabled={action.pending}
                onClick={back}
              >
                {translate('gallery.videoReview.startBack')}
              </ProductActionButton>
              <ContentToolbarButton
                tone="utility"
                disabled={action.opening}
                onClick={props.onClose}
                title={translate('common.actions.close')}
                aria-label={translate('common.actions.close')}
              >
                <X size={16} aria-hidden="true" />
              </ContentToolbarButton>
            </div>
          }
        />
      )}
      {action.opening && (
        <p role="status" className="px-5 pt-4 text-sm">
          {translate('common.states.loading')}
        </p>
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
          label={title}
          items={visibleVideos(catalog.videos, group, query, view)}
          total={
            group
              ? catalog.videos.filter((v) => v.recordingGroup?.groupId === group).length
              : catalog.videos.length
          }
          status={status === 'error' ? 'failed' : status}
          busy={action.pending}
          onRetry={props.onRefresh}
          onSelect={select}
          emptyLabel={translate('gallery.videoReview.presentationLibraryEmpty')}
          thumbnail={(video) => <VideoThumbnail video={video} load={props.thumbnail} />}
        />
      ) : null}
    </NativeDrawer>
  );
}
