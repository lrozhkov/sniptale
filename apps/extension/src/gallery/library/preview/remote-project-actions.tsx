import { useEffect, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { createSyncProductClient } from '../../../platform/runtime-messaging/sync-product-client';
import { loadGalleryLibrarySnapshot } from '../snapshot';
import { openInEditor } from '../actions/preview';
import { canOpenGalleryProject, type GalleryRemoteRootItem } from '../items/types';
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

/** Preparation completion is checked against the selected version before native navigation. */
export function RemoteProjectActions({ item }: { item: GalleryRemoteRootItem }) {
  const [phase, setPhase] = useState<RemoteProjectPhase>('idle');
  const [controller] = useState(() =>
    createRemoteProjectController(item, {
      client: createSyncProductClient(),
      loadSnapshot: loadGalleryLibrarySnapshot,
      openEditor: openInEditor,
      onPhase: setPhase,
    })
  );
  useEffect(() => {
    controller.activate();
    return () => controller.dispose();
  }, [controller]);
  const running = phase === 'running' || phase === 'cancel-refused';
  const pending = running || phase === 'opening';
  const error = ['failed', 'open-failed', 'cancel-refused', 'selection-changed'].includes(phase);
  const message = PHASE_MESSAGES[phase];
  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.app.remoteHint')}
      </p>
      {item.remote.conflict ? (
        <div className="space-y-2">
          <p className="text-xs">{translate('gallery.app.remoteConflictHint')}</p>
          {(item.remote.versions ?? []).map((version, index) => (
            <ProductActionButton
              key={version.selection.operationId}
              compact
              tone="secondary"
              type="button"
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
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        disabled={pending || !canOpenGalleryProject(item)}
        onClick={() => void controller.start()}
      >
        {translate('gallery.app.remoteDownloadOpen')}
      </ProductActionButton>
      {running ? (
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          onClick={() => void controller.cancel()}
        >
          {translate('gallery.app.remoteCancel')}
        </ProductActionButton>
      ) : null}
      {message ? (
        <p role={error ? 'alert' : 'status'} className="text-xs">
          {translate(message)}
        </p>
      ) : null}
    </div>
  );
}
