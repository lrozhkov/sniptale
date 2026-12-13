import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { observeNavigation } from '../video-review/standalone-navigation';
import { StandaloneSettings } from '../video-review/standalone-settings';
import { GalleryApp } from './app-shell';
import { translate } from '../../platform/i18n';
import { ReviewFeedback } from '../video-review/feedback';
import { useEffect, useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { VideoReview } from '../video-review';
import type { connectedReview, ConnectedProject } from '../video-review/connected-session';

export interface GalleryConnection {
  newProject(generation: string, version: string): Promise<void>;
  create(id: string): Promise<unknown>;
  navigate(id: string | null): Promise<unknown>;
  settingsMessage(message: unknown, frame: Window): Promise<unknown>;
  read(query: unknown): Promise<unknown>;
  subscribe(listener: () => void): () => void;
  install(factory: typeof connectedReview): void;
  current(): (Omit<ConnectedProject, 'view'> & ReturnType<typeof connectedReview>) | null;
}

export function ConnectedReview({ connection }: { connection: GalleryConnection }) {
  const current = useSyncExternalStore(connection.subscribe, connection.current);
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
      setMessage(translate('common.states.error'));
    }
    setBackup(null);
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
  return (
    <>
      <StandaloneSettings />
      {backup && (
        <div
          role="status"
          className="fixed left-1/2 top-2 z-[9998] flex max-w-[90vw]
            -translate-x-1/2 items-center gap-2 rounded-md border
            border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)] p-2 text-sm
            text-[var(--sniptale-color-text-primary)] shadow-md"
        >
          <span className="truncate">{backup.name}</span>
          <ProductActionButton
            type="button"
            tone="secondary"
            compact
            onClick={() => void download()}
          >
            {translate('gallery.preview.download')}
          </ProductActionButton>
          <ProductActionButton
            type="button"
            tone="secondary"
            compact
            onClick={() => setBackup(null)}
          >
            {translate('common.actions.close')}
          </ProductActionButton>
        </div>
      )}
      {current ? (
        <VideoReview
          key={current.generation}
          aggregateId={current.projectId}
          connected={current.resource}
          onNewProject={() => connection.newProject(current.generation, current.version())}
          onBack={close}
        />
      ) : (
        <GalleryApp />
      )}
      {message && (
        <div className="fixed inset-x-0 top-0 z-[9999]">
          <ReviewFeedback
            message={message}
            originalFeedback={null}
            onDismiss={() => setMessage(null)}
          />
        </div>
      )}
    </>
  );
}
