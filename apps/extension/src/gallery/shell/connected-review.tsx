import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { observeNavigation } from '../../composition/video-review/standalone-navigation';
import { StandaloneSettings } from '../video-review/standalone-settings';
import { GalleryApp } from './app-shell';
import { translate } from '../../platform/i18n';
import { ReviewIssue } from '../../composition/video-review/feedback';
import { backupConnection, downloadArchive } from '../library/actions/connected-backup';
import {
  ReviewAudioContext,
  ReviewPresentationContext,
  ReviewBackupContext,
  ReviewCatalogContext,
  type ReviewAudioSource,
  type ReviewPresentationSource,
  type DownloadReviewBackup,
} from '../../composition/video-review/review-resources';
import type { connectedResources } from '../video-review/project-resources';
import {
  useMemo,
  useEffect,
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { ReviewStart } from '../../composition/video-review/start';
import { connectedStart } from './connected-start';
import { VideoReview } from '../../composition/video-review';
import type { connectedReview, ConnectedProject } from '../video-review/connected-session';

export interface GalleryConnection extends Pick<
  ReturnType<typeof connectedResources>,
  'catalog' | 'waveform'
> {
  editorOnly?: boolean;
  idleGeneration(): string | null;
  libraryFile(file: File, action: 'inspect' | 'import', signal: AbortSignal): Promise<unknown>;
  read(query: {
    kind: 'presentation-library';
    sequence?: true;
  }): ReturnType<ReviewPresentationSource['list']>;
  read(query: {
    kind: 'presentation-thumbnail';
    sequence?: true;
    id: string;
  }): ReturnType<ReviewPresentationSource['thumbnail']>;
  read(query: { kind: 'audio-assets' }): ReturnType<ReviewAudioSource['assets']>;
  read(query: { kind: 'audio-preview'; id: string }): ReturnType<ReviewAudioSource['preview']>;
  newProject(generation: string, version: string, sourceId?: string): Promise<void>;
  duplicateProject?(generation: string, version: string): Promise<void>;
  create(id: string): Promise<unknown>;
  navigate(id: string | null): Promise<unknown>;
  settingsMessage(message: unknown, frame: Window): Promise<unknown>;
  read(query: unknown): Promise<unknown>;
  subscribe(listener: () => void): () => void;
  install(factory: typeof connectedReview): void;
  current():
    | (Omit<ConnectedProject, 'view'> & {
        view: Pick<ConnectedProject['view'], 'audioAssets'>;
      } & ReturnType<typeof connectedReview>)
    | null;
}

export function ConnectedReview({ connection }: { connection: GalleryConnection }) {
  const current = useSyncExternalStore(connection.subscribe, connection.current);
  const start = useMemo(() => connectedStart(connection), [connection]);
  const importVideo = current?.importVideo;
  const importAudio = current?.importAudio;
  const presentation = useMemo<ReviewPresentationSource>(
    () => ({
      ...(importVideo && { importVideo }),
      ...(importAudio && { importAudio }),
      list: (sequence) =>
        connection.read({ kind: 'presentation-library', ...(sequence ? { sequence } : {}) }),
      thumbnail: (id, sequence) =>
        connection.read({ kind: 'presentation-thumbnail', id, ...(sequence ? { sequence } : {}) }),
    }),
    [connection, importVideo, importAudio]
  );
  const audio = useMemo<ReviewAudioSource | null>(
    () =>
      current && {
        initial: current.view.audioAssets,
        assets: () => connection.read({ kind: 'audio-assets' }),
        preview: (id) => connection.read({ kind: 'audio-preview', id }),
        waveform: () => connection.waveform(),
      },
    [current, connection]
  );
  const catalog = useCallback(() => connection.catalog(), [connection]);
  const downloadReview = useCallback<DownloadReviewBackup>(
    async (options, revision) => {
      const active = backupConnection();
      if (!active || !Object.is(active, connection)) throw Error('closed');
      await downloadArchive(active, options, 'review', undefined, revision);
    },
    [connection]
  );
  const [message, setMessage] = useState<string | null>(null);
  const [backup, setBackup] = useState<{ ticket: string; name: string } | null>(null);
  useEffect(() => {
    let mounted = true;
    setBackup(null);
    void connection
      .read({ kind: 'archive-pending' })
      .then((result) => {
        if (mounted && result) setBackup(result as { ticket: string; name: string });
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [connection, current]);
  const download = async () => {
    if (!backup) return;
    try {
      const { id } = (await connection.read({ kind: 'archive-file', ticket: backup.ticket })) as {
        id: string;
      };
      const anchor = document.createElement('a');
      anchor.download = '';
      anchor.href = '/download/' + id;
      anchor.click();
    } catch {
      if (connection.current() === current) setMessage(translate('common.states.error'));
    }
    setBackup((value) => (value === backup ? null : value));
  };
  const navigate = useCallback(
    (id: string | null, create = false) => {
      setMessage(null);
      const origin = connection.current();
      void (create && id ? connection.create(id) : connection.navigate(id)).catch(
        (error: unknown) => {
          if (connection.current() === origin)
            setMessage(
              translate(
                error instanceof Error && error.message === 'save-required'
                  ? 'gallery.videoReview.saveFailed'
                  : 'common.states.error'
              )
            );
        }
      );
    },
    [connection]
  );
  useLayoutEffect(() => {
    setMessage(null);
    if (current) {
      const stop = observeNavigation(current.navigation);
      const start = (event: PointerEvent) => {
        if (event.isPrimary) current.pointer(true);
      };
      const release = () => current.pointer(false);
      const finish = (event: PointerEvent) => {
        if (event.isPrimary) queueMicrotask(release);
      };
      window.addEventListener('pointerdown', start, true);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', release);
      return () => {
        stop();
        window.removeEventListener('pointerdown', start, true);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', release);
        release();
      };
    }
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      event.preventDefault();
      navigate(event.detail, event.type === 'sniptale-create-project');
    };
    window.addEventListener('sniptale-open-project', open);
    window.addEventListener('sniptale-create-project', open);
    return () => {
      window.removeEventListener('sniptale-open-project', open);
      window.removeEventListener('sniptale-create-project', open);
    };
  }, [navigate, current]);
  const close = useCallback(() => navigate(null), [navigate]);
  const feedback = (
    <>
      {backup && (
        <ReviewIssue
          id="archive"
          tone="warning"
          onDismiss={() => setBackup(null)}
          actions={
            <ProductActionButton
              type="button"
              tone="secondary"
              compact
              onClick={() => void download()}
            >
              {translate('gallery.preview.download')}
            </ProductActionButton>
          }
        >
          {backup.name}
        </ReviewIssue>
      )}
      {message && (
        <ReviewIssue
          id="navigation"
          tone="error"
          priority="save"
          onDismiss={() => setMessage(null)}
        >
          {message}
        </ReviewIssue>
      )}
    </>
  );
  return (
    <>
      <StandaloneSettings />
      {!current && (backup || message) && (
        <div className="fixed inset-x-0 top-2 z-[9999] mx-auto flex w-fit max-w-[90vw] flex-col gap-2">
          {feedback}
        </div>
      )}
      {current ? (
        <ReviewBackupContext value={downloadReview}>
          <ReviewAudioContext value={audio}>
            <ReviewPresentationContext value={presentation}>
              <ReviewCatalogContext value={catalog}>
                <VideoReview
                  key={current.generation}
                  aggregateId={current.projectId}
                  connected={current.resource}
                  feedback={feedback}
                  onNewProject={(sourceId) =>
                    connection.newProject(current.generation, current.version(), sourceId)
                  }
                  onDuplicateProject={
                    connection.duplicateProject
                      ? () => connection.duplicateProject!(current.generation, current.version())
                      : undefined
                  }
                  onBack={close}
                />
              </ReviewCatalogContext>
            </ReviewPresentationContext>
          </ReviewAudioContext>
        </ReviewBackupContext>
      ) : connection.editorOnly ? (
        <ReviewStart source={start} />
      ) : (
        <GalleryApp />
      )}
    </>
  );
}
