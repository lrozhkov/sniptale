import {
  canEditVideo,
  canOpenReview,
  canOpenReviewTab,
  canOpenRemoteVideo,
  videoProjects,
  type ReviewChoice,
} from '../review-target';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import type { GalleryItem } from '../items';
import { formatDate } from '../ui';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { createSyncProductClient } from '../../../platform/runtime-messaging/sync-product-client';
import { loadGalleryLibrarySnapshot } from '../snapshot';
import { isCurrentCatalogSelection } from '../../../workflows/sync-transfer/catalog-view';
import { useLibraryPage } from '../actions/library-page';
import { openInEditor } from '../actions/preview';
import {
  canOpenGalleryProject,
  canPrepareRemoteTrash,
  type GalleryRemoteRootItem,
} from '../items/types';
import { translate, type TranslationKey } from '../../../platform/i18n';
import {
  createRemoteProjectController,
  type RemoteProjectPhase,
} from './remote-project-controller';

const PHASE_MESSAGES: Record<RemoteProjectPhase, TranslationKey | null> = {
  idle: null,
  queued: 'gallery.app.remoteResolutionQueued',
  running: 'gallery.app.remotePreparing',
  opening: 'gallery.app.remotePreparing',
  'open-failed': 'gallery.preview.projectUnavailable',
  failed: 'gallery.app.remoteFailed',
  cancelled: 'gallery.app.remoteCancelled',
  'selection-changed': 'gallery.app.remoteSelectionChanged',
  'cancel-refused': 'gallery.app.remoteCancelRefused',
};

interface RemoteActionsProps {
  item: GalleryRemoteRootItem;
  onVideo?: ((item: GalleryItem, projectId?: string) => void) | undefined;
  onOpened?: () => void;
  menu?: boolean;
  request?: string | undefined;
  onRequested?: ((id: string) => void) | undefined;
}

interface PreparedVideo {
  source: GalleryItem;
  projects: ReviewChoice[];
  tab: boolean;
}

/** Keep the requested destination until the selected replica has been checked locally. */
export function RemoteProjectActions(props: RemoteActionsProps) {
  const { selection, versions, unavailable } = props.item.remote;
  return (
    <RemoteSelectionActions key={JSON.stringify([selection, versions, unavailable])} {...props} />
  );
}

function RemoteSelectionActions(props: RemoteActionsProps) {
  const { item, menu } = props;
  const library = useLibraryPage();
  const [prepared, setPrepared] = useState<PreparedVideo | null>(null);
  const latest = useRef(props);
  const selecting = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    latest.current = props;
  });
  async function checkCurrent(signal: AbortSignal) {
    const current = await isCurrentCatalogSelection(item.remote.selection);
    signal.throwIfAborted();
    if (!current) throw Error('selection-changed');
  }
  async function launch(source: GalleryItem, tab: boolean, signal: AbortSignal, id?: string) {
    await checkCurrent(signal);
    if (tab) {
      await openVideoEditorPage(
        id ? { kind: 'workspace', id } : { kind: 'media', id: source.entityId ?? source.id }
      );
    } else {
      if (!latest.current.onVideo) throw Error('project-unavailable');
      latest.current.onVideo(source, id);
    }
    if (!signal.aborted) latest.current.onOpened?.();
  }
  async function openEditor(source: GalleryItem, tab: boolean, signal: AbortSignal) {
    if (item.remote.auxiliaryRecording) return checkCurrent(signal);
    if (source.type === 'quick-edit-project' && canOpenReview(source))
      return launch(source, tab, signal, source.entityId);
    if (!canEditVideo(source)) {
      if (!library) return openInEditor(source);
      await openInEditor(source, async (target) => {
        await checkCurrent(signal);
        return library.launch(target, tab);
      });
      return;
    }
    const projects = await videoProjects(source.entityId ?? source.id);
    signal.throwIfAborted();
    if (!projects.length) return launch(source, tab, signal);
    await checkCurrent(signal);
    setPrepared({ source, projects, tab });
  }
  const [phase, setPhase] = useState<RemoteProjectPhase>('idle');
  const [controller] = useState(() =>
    createRemoteProjectController(item, {
      client: createSyncProductClient(),
      loadSnapshot: loadGalleryLibrarySnapshot,
      openEditor,
      onPhase: setPhase,
    })
  );
  useLayoutEffect(() => {
    controller.activate();
    return () => {
      controller.dispose();
      selecting.current?.abort();
    };
  }, [controller]);
  const consumed = useRef<string | null>(null);
  const request = props.request;
  useEffect(() => {
    if (!request || consumed.current === request) return;
    let active = true;
    // A discarded mount must not start a replica transfer or consume the palette request.
    void Promise.resolve().then(() => {
      if (!active) return;
      consumed.current = request;
      latest.current.onRequested?.(request);
      if (canOpenRemoteVideo(item)) void controller.start();
    });
    return () => {
      active = false;
    };
  }, [controller, item, request]);
  const running = phase === 'running' || phase === 'cancel-refused';
  const pending = running || phase === 'opening';
  const error = ['failed', 'open-failed', 'cancel-refused', 'selection-changed'].includes(phase);
  const message = PHASE_MESSAGES[phase];
  const role = menu ? 'menuitem' : undefined;
  async function select(id?: string) {
    if (!prepared || selecting.current) return;
    const request = new AbortController();
    selecting.current = request;
    setPhase('opening');
    try {
      await launch(prepared.source, prepared.tab, request.signal, id);
      request.signal.throwIfAborted();
      setPrepared(null);
      setPhase('idle');
    } catch {
      if (!request.signal.aborted) setPhase('open-failed');
    } finally {
      selecting.current = null;
    }
  }
  if (prepared)
    return (
      <div className="space-y-1">
        {prepared.projects.map((project) => (
          <ProductActionButton
            key={project.id}
            type="button"
            compact
            tone="secondary"
            role={role}
            disabled={pending}
            className="gallery-preview-related"
            onClick={() => void select(project.id)}
          >
            {prepared.tab ? <ArrowUpRight size={16} aria-hidden="true" /> : null}
            <span className="min-w-0 flex-1 truncate">{project.name}</span>
            <span className="shrink-0 text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
              {formatDate(project.updatedAt)}
            </span>
          </ProductActionButton>
        ))}
        <ProductActionButton
          type="button"
          compact
          tone="secondary"
          role={role}
          disabled={pending}
          className="gallery-preview-action"
          onClick={() => void select()}
        >
          {translate('videoEditor.app.newProjectAction')}
        </ProductActionButton>
        {error ? (
          <p role="alert" className="px-1 text-xs text-[var(--sniptale-color-danger)]">
            {translate('gallery.videoReview.startFailed')}
          </p>
        ) : null}
      </div>
    );
  const legacy = item.remote.selection.rootKind === 'video-project';
  const inTrash = item.lifecycle?.trashedAt !== undefined;
  const separate =
    !inTrash &&
    canOpenReviewTab() &&
    (canOpenRemoteVideo(item) ||
      (library &&
        !item.remote.auxiliaryRecording &&
        canOpenGalleryProject(item) &&
        (item.remote.selection.rootKind === 'scenario-project' ||
          item.remote.selection.rootKind === 'image-project' ||
          item.kind === 'image' ||
          item.kind === 'screenshot' ||
          item.kind === 'web-archive')));
  return (
    <div className="space-y-2.5">
      {!menu ? (
        <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate(
            inTrash
              ? 'gallery.app.remoteTrashHint'
              : legacy
                ? 'gallery.preview.legacyMontage'
                : 'gallery.app.remoteHint'
          )}
        </p>
      ) : null}
      {item.remote.conflict ? (
        <div className="space-y-1.5">
          <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.app.remoteConflictHint')}
          </p>
          {(item.remote.versions ?? []).map((version, index) => (
            <ProductActionButton
              key={version.selection.operationId}
              compact
              tone="secondary"
              type="button"
              className="gallery-preview-action"
              disabled={pending || phase === 'queued' || item.remote.unavailable}
              onClick={() => void controller.resolve(version.selection)}
            >
              {version.deleted
                ? translate('gallery.app.remoteChooseDeletion')
                : translate('gallery.app.remoteChooseVersion').replace(
                    '{number}',
                    String(index + 1)
                  ) +
                  ': ' +
                  version.label}
            </ProductActionButton>
          ))}
        </div>
      ) : null}
      {inTrash || !legacy ? (
        <div className="flex items-center gap-1">
          <ProductActionButton
            compact
            role={role}
            className="gallery-preview-action min-w-0 flex-1"
            tone="secondary"
            type="button"
            disabled={pending || !(canOpenGalleryProject(item) || canPrepareRemoteTrash(item))}
            onClick={() => void controller.start()}
          >
            {translate(
              inTrash
                ? 'gallery.app.remotePrepareTrash'
                : item.remote.auxiliaryRecording
                  ? 'gallery.preview.saveToLibrary'
                  : 'gallery.app.remoteDownloadOpen'
            )}
          </ProductActionButton>
          {separate ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              role={role}
              className="h-8 w-8 shrink-0 !p-0"
              aria-label={translate('gallery.preview.reviewNewTab')}
              title={translate('gallery.preview.reviewNewTab')}
              disabled={pending}
              onClick={() => void controller.start(true)}
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </ProductActionButton>
          ) : null}
        </div>
      ) : null}
      {running ? (
        <ProductActionButton
          compact
          role={role}
          tone="secondary"
          type="button"
          className="gallery-preview-action"
          onClick={() => void controller.cancel()}
        >
          {translate('gallery.app.remoteCancel')}
        </ProductActionButton>
      ) : null}
      {message ? (
        <p
          role={error ? 'alert' : 'status'}
          className={`px-1 text-xs ${
            error
              ? 'text-[var(--sniptale-color-danger)]'
              : 'text-[var(--sniptale-color-text-secondary)]'
          }`}
        >
          {translate(message)}
        </p>
      ) : null}
    </div>
  );
}
