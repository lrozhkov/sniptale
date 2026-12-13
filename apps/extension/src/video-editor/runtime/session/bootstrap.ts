import { replaceVideoEditorUrl } from '../browser-driver';
import { useEffect } from 'react';
import type { VideoEditorLibrariesState } from '../app-model/types';
import {
  loadInitialProjectFromLocation,
  ReviewProjectTransferError,
} from '../../project/operations/ops';
import { translate } from '../../../platform/i18n';
import type { TranslationKey } from '../../../platform/i18n/types';
import type { ApplyLoadedProject } from './types';
import type { VideoEditorSessionActions } from '../../contracts/commands/session';
import { createUserFacingErrorMessage } from '../../../platform/i18n/user-facing-error';

type InitialWorkspace = Awaited<ReturnType<typeof loadInitialProjectFromLocation>>;

// A Gallery URL starts a write. Remounts in this document share it until publication.
// Separate tabs have separate module instances and can intentionally create separate copies.
let pendingCopy: { url: string; result: Promise<InitialWorkspace | null> } | undefined;
function loadBootstrapWorkspace() {
  const url = window.location.href;
  const params = new URL(url).searchParams;
  if (!params.has('review') || params.get('project')) return loadInitialProjectFromLocation();
  if (pendingCopy?.url === url) return pendingCopy.result;
  const result = loadInitialProjectFromLocation()
    .then(
      (workspace) => {
        if (window.location.href !== url) return null;
        // A session can fail or unmount after the storage transaction completed.
        if (workspace.project) replaceVideoEditorUrl(workspace.project.id, workspace.recordingId);
        return workspace;
      },
      (error: unknown) => {
        if (window.location.href !== url) return null;
        throw error;
      }
    )
    .finally(() => {
      if (pendingCopy?.result === result) pendingCopy = undefined;
    });
  pendingCopy = { url, result };
  return result;
}

/**
 * Resolves the initial workspace from the location and warms sidebar libraries.
 */
export function useVideoEditorBootstrap(
  applyLoadedProject: ApplyLoadedProject,
  setError: VideoEditorSessionActions['setError'],
  setReady: VideoEditorSessionActions['setReady'],
  refreshRecordings: VideoEditorLibrariesState['refreshRecordings'],
  refreshProjects: VideoEditorLibrariesState['refreshProjects'],
  refreshProjectExports: VideoEditorLibrariesState['refreshProjectExports']
): void {
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const resolved = await loadBootstrapWorkspace();
        if (cancelled || !resolved) {
          return;
        }

        if (resolved.project)
          applyLoadedProject(
            resolved.project,
            resolved.recordingId,
            resolved.workspace ?? undefined
          );

        setReady(true);
        if (resolved.project) {
          await Promise.allSettled([
            refreshRecordings(),
            refreshProjects(),
            refreshProjectExports(resolved.project.id),
          ]);
        } else {
          await Promise.allSettled([refreshRecordings(), refreshProjects()]);
        }
      } catch (bootstrapError) {
        if (!cancelled) {
          setError(
            bootstrapError instanceof ReviewProjectTransferError
              ? translate(transferRefusalKeys[bootstrapError.reason])
              : createUserFacingErrorMessage({
                  cause: bootstrapError,
                  detail: 'storage',
                  summaryKey: 'videoEditor.app.openFailed',
                })
          );
          setReady(true);
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [
    applyLoadedProject,
    refreshProjectExports,
    refreshProjects,
    refreshRecordings,
    setError,
    setReady,
  ]);
}

/** Only operation-owned categories can select specific UI copy. */
const transferRefusalKeys: Record<ReviewProjectTransferError['reason'], TranslationKey> = {
  changed: 'videoEditor.app.transferSourceChanged',
  invalid: 'videoEditor.app.transferInvalid',
  video: 'videoEditor.app.transferVideoMissing',
  audio: 'videoEditor.app.transferAudioMissing',
  image: 'videoEditor.app.transferImageMissing',
  camera: 'videoEditor.app.transferCameraMissing',
  motion: 'videoEditor.app.transferMotionUnsupported',
  annotations: 'videoEditor.app.transferAnnotationsUnsupported',
  interactions: 'videoEditor.app.transferInteractionsUnsupported',
  timing: 'videoEditor.app.transferTimingUnsupported',
  joins: 'videoEditor.app.transferJoinsUnsupported',
  overlays: 'videoEditor.app.transferOverlaysUnsupported',
  resources: 'videoEditor.app.transferResourcesUnavailable',
  settings: 'videoEditor.app.transferSettingsUnsupported',
};
