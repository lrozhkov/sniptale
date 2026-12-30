import { ApplicationMark } from '../../ui/application-mark';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDateTime, translate, useAppLocale } from '../../platform/i18n';
import {
  EditorStart,
  getEditorStartCommonLabels,
  useEditorStartItems,
} from '../../ui/editor-start';
import { formatTime } from '../library-preview/time-format';
import { usePickerFolders } from '../library-preview/folders';
import { ReviewHostContext } from './review-host';
import { ReviewStartVideos } from './start-videos';
import type {
  OpenSavedVideo,
  ReviewStartSource,
  StartCatalog,
  StartOperation,
  StartVideo,
} from './start-source';

function useStartCatalog(source: ReviewStartSource) {
  const locale = useAppLocale();
  const [catalog, setCatalog] = useState<StartCatalog>({ projects: [], videos: [] });
  const sequence = useRef(0);
  const list = useCallback(async () => {
    const turn = ++sequence.current;
    const next = await source.list();
    if (turn === sequence.current) setCatalog(next);
    return next.projects.map((project) => ({
      id: project.aggregateId,
      ...(project.folderItem && { folderItem: project.folderItem }),
      ...(project.prepare && { prepare: project.prepare }),
      title: project.name,
      detail: [
        formatDateTime(project.updatedAt, { dateStyle: 'medium', timeStyle: 'short' }, locale),
        project.source && formatTime(project.source.duration),
        project.unavailableReason === 'unsupported-version' &&
          translate('gallery.preview.unavailableUnsupportedProject'),
      ]
        .filter(Boolean)
        .join(' · '),
      unavailable: !!project.unavailableReason,
      updatedAt: project.updatedAt,
      loadThumbnail: async (signal: AbortSignal) => {
        const cover = await source.thumbnail(project.thumbnailId, signal);
        const original = project.placements
          ? project.placements[0]?.mediaId
          : (project.sourceMediaId ?? project.aggregateId);
        if (cover || signal.aborted || !original || original === project.thumbnailId) return cover;
        return source.thumbnail(original, signal);
      },
    }));
  }, [source, locale]);
  const { items, status, refresh } = useEditorStartItems(list);
  useEffect(() => source.subscribe(() => void refresh()), [source, refresh]);
  return { catalog, items, status, refresh };
}

/** A selection can outlive an idle session when another viewer opens a project. */
function useStartAction(
  source: ReviewStartSource,
  refresh: () => Promise<void>,
  catalog: StartCatalog
) {
  const active = useRef<{ controller: AbortController; opening: boolean } | null>(null);
  const [phase, setPhase] = useState<'idle' | 'reading' | 'opening'>('idle');
  const [failure, setFailure] = useState<'saved' | 'open' | null>(null);
  const saved = useRef<OpenSavedVideo | null>(null);
  const [duplicate, setDuplicate] = useState<File | null>(null);
  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = null;
    },
    [source]
  );
  const clear = () => {
    saved.current = null;
    setFailure(null);
    setDuplicate(null);
  };
  const run = async (action: (operation: StartOperation) => Promise<unknown>) => {
    if (active.current) return;
    const controller = new AbortController();
    const request = { controller, opening: false };
    active.current = request;
    setPhase('reading');
    clear();
    try {
      await action({
        signal: controller.signal,
        opening() {
          controller.signal.throwIfAborted();
          request.opening = true;
          setPhase('opening');
        },
      });
    } catch {
      if (!controller.signal.aborted) {
        setFailure(saved.current ? 'saved' : 'open');
        void refresh();
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setPhase('idle');
      }
    }
  };
  const openSaved = (open: OpenSavedVideo, operation: StartOperation) => {
    operation.signal.throwIfAborted();
    saved.current = open;
    return open(operation);
  };
  return {
    recover() {
      const open = saved.current;
      if (open) void run((operation) => openSaved(open, operation));
      else {
        clear();
        void refresh();
      }
    },
    pending: phase !== 'idle',
    opening: phase === 'opening',
    error:
      failure === 'saved'
        ? translate('gallery.videoReview.startSaved')
        : failure === 'open'
          ? translate('gallery.videoReview.startFailed')
          : null,
    retryLabel:
      failure === 'saved'
        ? translate('gallery.videoReview.startRetryOpen')
        : translate('shared.editorStart.retry'),
    duplicate,
    clear,
    cancel() {
      if (active.current?.opening) return false;
      active.current?.controller.abort();
      active.current = null;
      setPhase('idle');
      clear();
      return true;
    },
    open: (id: string) =>
      void run(async (operation) => {
        const project = catalog.projects.find((item) => item.aggregateId === id);
        const target = project?.prepare ? await project.prepare(operation.signal) : id;
        operation.opening();
        return source.open(target);
      }),
    create: (video: StartVideo) => void run((operation) => source.create(video, operation)),
    importVideo: (file: File, asCopy = false) =>
      void run(async (operation) => {
        const result = await source.importVideo(file, operation.signal, asCopy);
        if (result !== 'duplicate') return openSaved(result, operation);
        if (!operation.signal.aborted) {
          setDuplicate(file);
          void refresh();
        }
      }),
  };
}

export function ReviewStart({
  source,
  group,
}: {
  source: ReviewStartSource;
  group?: { id: string; close(): void };
}) {
  const { SettingsButton } = useContext(ReviewHostContext);
  const { items, status, catalog, refresh } = useStartCatalog(source);
  const action = useStartAction(source, refresh, catalog);
  const folders = usePickerFolders('video-project');
  const [picker, setPicker] = useState<{ anchor: HTMLElement | null } | null>(null);
  const choose = () => {
    action.clear();
    setPicker({
      anchor: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  };
  const reload = () => void refresh();
  const unavailable = items.some((item) => item.unavailable);
  const chooser = (group || picker) && (
    <ReviewStartVideos
      anchor={picker?.anchor ?? null}
      {...(group && { groupId: group.id })}
      catalog={catalog}
      projects={items}
      status={status}
      local={!!source.local}
      thumbnail={source.thumbnail}
      action={action}
      onRefresh={reload}
      onClose={() => {
        if (!action.cancel()) return;
        if (group) group.close();
        else setPicker(null);
      }}
    />
  );
  if (group) return chooser;
  return (
    <div className="h-full [&>main]:!min-h-0">
      <EditorStart
        {...getEditorStartCommonLabels(translate)}
        emptyLabel={translate('gallery.videoReview.startEmpty')}
        searchLabel={translate('gallery.videoReview.startSearch')}
        title={translate('gallery.videoReview.editorTitle')}
        description={translate('gallery.videoReview.startDescription')}
        createLabel={translate('gallery.videoReview.startChooseVideo')}
        openLabel={translate('gallery.videoReview.startOpenProject')}
        recentLabel={translate('videoEditor.app.startRecent')}
        icon={<ApplicationMark name="video-editor" />}
        extraActions={SettingsButton && <SettingsButton />}
        items={items}
        folders={folders}
        folderKind="video-review"
        status={status}
        browseOnOpen
        pending={action.pending}
        onCreate={choose}
        onOpen={reload}
        onSelect={action.open}
        onRetry={reload}
        actionError={
          picker
            ? null
            : (action.error ??
              (status === 'ready' && unavailable
                ? translate('gallery.videoReview.startUnavailable')
                : null))
        }
        onRecover={action.recover}
      />
      {chooser}
    </div>
  );
}
