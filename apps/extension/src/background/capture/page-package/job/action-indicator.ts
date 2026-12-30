import { browserAction } from '@sniptale/platform/browser/action';
import { DEFAULT_COLOR_ACCENT } from '@sniptale/ui/default-colors/constants';
import { actionIndicator } from '../../../application/action-indicator';
import { translatePopupExportJob, type ActivePopupExportJob } from './runtime-state';

const ACTION_ICON_SIZES = [16, 32] as const;
const ACTION_ICON_FRAME_INTERVAL_MS = 420;
const POPUP_RESTORE_RETRY_DELAY_MS = 120;

type PagePackageActionIndicatorDeps = {
  openPopup: (options?: chrome.action.OpenPopupOptions) => Promise<void>;
  renderFrame: (size: number, frame: number) => ImageData;
  startExport: ReturnType<typeof actionIndicator.getOwner>['startExport'];
};

function renderCaptureIconFrame(size: number, frame: number): ImageData {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Page Package action icon canvas is unavailable.');
  const center = size / 2;
  const radius = size * 0.43;
  context.fillStyle = '#15181d';
  context.beginPath();
  context.arc(center, center, size * 0.48, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = DEFAULT_COLOR_ACCENT;
  context.lineWidth = Math.max(2, size * 0.14);
  context.lineCap = 'round';
  context.beginPath();
  context.arc(
    center,
    center,
    radius,
    frame * (Math.PI / 3),
    frame * (Math.PI / 3) + Math.PI * 1.25
  );
  context.stroke();
  return context.getImageData(0, 0, size, size);
}

const DEFAULT_DEPS: PagePackageActionIndicatorDeps = {
  openPopup: (options) => browserAction.openPopup(options),
  renderFrame: renderCaptureIconFrame,
  startExport: (label) => actionIndicator.getOwner().startExport(label),
};

function waitForPopupBrowserTransition(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, POPUP_RESTORE_RETRY_DELAY_MS));
}

async function openPopupAfterBrowserTransition(
  job: ActivePopupExportJob,
  openPopup: () => Promise<void>
): Promise<void> {
  if (job.cancelled) return;
  await waitForPopupBrowserTransition();
  if (job.cancelled) return;
  try {
    await openPopup();
  } catch {
    await waitForPopupBrowserTransition();
    if (job.cancelled) return;
    await openPopup().catch(() => undefined);
  }
}

function shouldPresentPagePackageProgress(job: ActivePopupExportJob): boolean {
  return job.status.orderedTabs.length >= 2 || (job.temporaryTabIds?.length ?? 0) > 0;
}

export async function restorePagePackageProgressPopup(
  job: ActivePopupExportJob,
  windowId: number
): Promise<void> {
  if (!shouldPresentPagePackageProgress(job)) return;
  // Chrome may resolve openPopup while action UI closed by a tab transition is still dismissing.
  await openPopupAfterBrowserTransition(job, () => browserAction.openPopup({ windowId }));
}

export function startPagePackageActionIndicator(
  job: ActivePopupExportJob,
  deps: PagePackageActionIndicatorDeps = DEFAULT_DEPS
): () => Promise<void> {
  if (!shouldPresentPagePackageProgress(job)) return async () => undefined;
  const indicator = deps.startExport(
    translatePopupExportJob(job, 'popup.export.batchCollectingMessage')
  );
  let frame = 0;
  const paint = () => {
    try {
      const imageData = Object.fromEntries(
        ACTION_ICON_SIZES.map((size) => [size, deps.renderFrame(size, frame)])
      );
      frame = (frame + 1) % 6;
      indicator.update({ imageData });
    } catch {
      // Action presentation must never interrupt the capture authority.
    }
  };
  paint();
  const timer = setInterval(paint, ACTION_ICON_FRAME_INTERVAL_MS);

  return async () => {
    clearInterval(timer);
    await indicator.finish();
    const originalWindowId = job.status.originalActiveTabs?.[0]?.windowId;
    await openPopupAfterBrowserTransition(job, () =>
      deps.openPopup(originalWindowId === undefined ? undefined : { windowId: originalWindowId })
    );
  };
}
