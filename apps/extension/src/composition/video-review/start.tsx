import { Clapperboard } from 'lucide-react';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDateTime, translate, useAppLocale } from '../../platform/i18n';
import {
  EditorStart,
  getEditorStartCommonLabels,
  useEditorStartItems,
} from '../../ui/editor-start';
import type { RecordingGroupMember } from '../../features/media-hub/recording-groups';
import { formatTime } from '../library-preview/time-format';
import type { VideoWorkspaceSummary } from '../persistence/review-workspaces/summaries';
import { ReviewHostContext } from './review-host';
import { ReviewStartVideos } from './start-videos';

export type StartProject = Pick<
  VideoWorkspaceSummary,
  'aggregateId' | 'sourceMediaId' | 'name' | 'updatedAt' | 'source' | 'unavailableReason'
> & { thumbnailId: string };

export interface StartVideo {
  id: string;
  filename: string;
  width: number | null;
  height: number | null;
  recordingGroup?: RecordingGroupMember;
  revision: string;
  incompleteGroup?: boolean;
}

export interface StartCatalog {
  projects: StartProject[];
  videos: StartVideo[];
}

export interface StartOperation {
  signal: AbortSignal;
  /** Call immediately before handing navigation to the host. */
  opening(): void;
}

type OpenSavedVideo = (operation: StartOperation) => Promise<void>;

export interface ReviewStartSource {
  list(): Promise<StartCatalog>;
  subscribe(refresh: () => void): () => void;
  thumbnail(id: string, signal: AbortSignal): Promise<Blob | undefined>;
  open(id: string): Promise<unknown>;
  create(video: StartVideo, operation: StartOperation): Promise<unknown>;
  importVideo(
    file: File,
    signal: AbortSignal,
    asCopy: boolean
  ): Promise<'duplicate' | OpenSavedVideo>;
}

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
      title: project.name,
      detail: [
        formatDateTime(project.updatedAt, { dateStyle: 'medium', timeStyle: 'short' }, locale),
        project.source && formatTime(project.source.duration),
      ]
        .filter(Boolean)
        .join(' · '),
      unavailable: !!project.unavailableReason,
      updatedAt: project.updatedAt,
      loadThumbnail: async (signal: AbortSignal) => {
        const cover = await source.thumbnail(project.thumbnailId, signal);
        const original = project.sourceMediaId ?? project.aggregateId;
        if (cover || signal.aborted || original === project.thumbnailId) return cover;
        return source.thumbnail(original, signal);
      },
    }));
  }, [source, locale]);
  const { items, status, refresh } = useEditorStartItems(list);
  useEffect(() => source.subscribe(() => void refresh()), [source, refresh]);
  return { catalog, items, status, refresh };
}

/** A selection can outlive an idle session when another viewer opens a project. */
function useStartAction(source: ReviewStartSource, refresh: () => Promise<void>) {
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
      void run((operation) => {
        operation.opening();
        return source.open(id);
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

export function ReviewStart({ source }: { source: ReviewStartSource }) {
  const { SettingsButton } = useContext(ReviewHostContext);
  const { items, status, catalog, refresh } = useStartCatalog(source);
  const action = useStartAction(source, refresh);
  const [picker, setPicker] = useState<{ anchor: HTMLElement | null } | null>(null);
  const choose = () => {
    action.clear();
    setPicker({
      anchor: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  };
  const reload = () => void refresh();
  const unavailable = items.some((item) => item.unavailable);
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
        icon={<Clapperboard size={24} aria-hidden="true" />}
        extraActions={SettingsButton && <SettingsButton />}
        items={items}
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
      {picker && (
        <ReviewStartVideos
          anchor={picker.anchor}
          catalog={catalog}
          projects={items}
          status={status}
          thumbnail={source.thumbnail}
          action={action}
          onRefresh={reload}
          onClose={() => {
            if (action.cancel()) setPicker(null);
          }}
        />
      )}
    </div>
  );
}
