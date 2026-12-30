import { equalAdvancedContentValue } from '../../features/video/review/document';
import { useEffect, useRef, useState, useCallback } from 'react';
import type {
  VideoClient,
  ExportRequest,
  ExportStatus,
  ReviewSelectionPreviewOptions,
  ReviewSelectionPreviewResult,
} from './export-contract';

function running(job: ExportStatus) {
  return job.phase === 'exporting' || job.phase === 'publishing';
}
async function fileLink(client: VideoClient, id: string) {
  const grant = await client.call<{ id: string }>({ kind: 'video-file', id });
  return '/download/' + grant.id;
}
async function download(client: VideoClient, id: string) {
  const a = document.createElement('a');
  a.href = await fileLink(client, id);
  a.download = '';
  a.click();
}

function sameReusableDownloadRequest(ready: ExportStatus, next: ExportRequest): boolean {
  if (next.destination !== 'download') return false;
  if ('material' in next) {
    return (
      'material' in ready.request &&
      equalAdvancedContentValue(ready.request.material, next.material)
    );
  }
  return (
    !('material' in ready.request) &&
    !next.selection &&
    !ready.request.selection &&
    equalAdvancedContentValue(ready.request.settings, next.settings) &&
    equalAdvancedContentValue(ready.request.render, next.render)
  );
}

/** Follow the server only while an export is active. Leaving the view detaches the observer. */
export function useConnectedExport(client: VideoClient | undefined) {
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [dismissed, dismiss] = useState('');
  const dismissCompletion = useCallback(() => dismiss(status?.id ?? ''), [status?.id]);
  const automatic = useRef('');
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    if (!client) return;
    let serial = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const token = ++serial;
      clearTimeout(timer);
      void client.call<ExportStatus | null>({ kind: 'video-status' }).then(
        (job) => {
          if (token !== serial) return;
          setStatus(job);
          setFailed(false);
          if (job && running(job)) timer = setTimeout(update, 400);
          if (job && job.id === automatic.current) {
            if (job.phase === 'ready') {
              automatic.current = '';
              void download(client, job.id).catch(() => setFailed(true));
            } else if (job.phase === 'cancelled' || job.phase === 'failed') {
              automatic.current = '';
            }
          }
        },
        () => {
          if (token === serial) setFailed(true);
        }
      );
    };
    refresh.current = update;
    window.addEventListener('sniptale-video-status', update);
    update();
    return () => {
      serial++;
      clearTimeout(timer);
      window.removeEventListener('sniptale-video-status', update);
      refresh.current = () => {};
    };
  }, [client]);
  if (!client) return null;
  const ready =
    status?.phase === 'ready' && status.request.destination !== 'preview' ? status : null;
  async function start(request: ExportRequest) {
    if (!client) return;
    setFailed(false);
    try {
      if (
        ready &&
        ready.version === client.version() &&
        sameReusableDownloadRequest(ready, request)
      ) {
        await download(client, ready.id);
        dismiss('');
        return;
      }
      const job = await client.call<ExportStatus>({ kind: 'video-start', input: request });
      automatic.current = request.destination === 'download' ? job.id : '';
      refresh.current();
    } catch {
      automatic.current = '';
      setFailed(true);
    }
  }
  return {
    start,
    async preview(
      request: ExportRequest,
      options: ReviewSelectionPreviewOptions,
      expectedVersion?: string
    ): Promise<ReviewSelectionPreviewResult> {
      const { signal } = options;
      signal.throwIfAborted();
      const assertVersion = (job?: ExportStatus) => {
        if (
          expectedVersion !== undefined &&
          (client.version() !== expectedVersion || (job && job.version !== expectedVersion))
        )
          throw Error('stale');
      };
      assertVersion();
      let job = await client.call<ExportStatus>({ kind: 'video-start', input: request });
      const abort = () =>
        void client.call({ kind: 'video-cancel', id: job.id }).catch(() => undefined);
      signal.addEventListener('abort', abort, { once: true });
      try {
        if (signal.aborted) abort();
        assertVersion(job);
        while (running(job)) {
          signal.throwIfAborted();
          options.onProgress?.(job.progress);
          options.onTimeEstimate?.(job.estimate);
          await new Promise((resolve) => setTimeout(resolve, 400));
          signal.throwIfAborted();
          const next = await client.call<ExportStatus | null>({ kind: 'video-status' });
          if (!next || next.id !== job.id) throw Error('stale');
          job = next;
          assertVersion(job);
        }
        if (!job.receipt || job.phase !== 'ready') throw Error('unavailable');
        const link = await fileLink(client, job.id);
        assertVersion(job);
        const response = await fetch(link, { signal, redirect: 'error' });
        if (!response.ok) throw Error('download');
        const file = new File([await response.blob()], job.receipt.filename, {
          type: job.receipt.filename.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
        });
        assertVersion(job);
        return {
          file,
          receipt: job.receipt,
          ...(job.dimensions ? { outputDimensions: job.dimensions } : {}),
        };
      } catch (error) {
        if (running(job) && !signal.aborted && expectedVersion !== undefined) abort();
        throw error;
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
    view: {
      retained: status?.retained
        ? {
            filename: status.retained.filename,
            download: () => {
              if (status.retained)
                void download(client, status.retained.id).catch(() => setFailed(true));
            },
          }
        : undefined,
      phase:
        status?.phase === 'exporting' || status?.phase === 'publishing'
          ? status.phase
          : ('idle' as const),
      progress: status?.progress ?? 0,
      timeEstimate: status?.estimate ?? null,
      result:
        ready?.receipt && !('material' in ready.request) && !ready.request.selection
          ? { receipt: ready.receipt }
          : null,
      completion:
        ready && dismissed !== ready.id && ready.request.destination !== 'preview'
          ? { destination: ready.request.destination, mediaId: ready.receipt?.mediaId ?? null }
          : null,
      dismissCompletion,
      failed: failed || status?.phase === 'failed',
      errorCode: status?.phase === 'failed' ? (status.errorCode ?? null) : null,
      cancel: () => {
        automatic.current = '';
        if (status?.phase === 'exporting')
          void client.call({ kind: 'video-cancel', id: status.id }).catch(() => setFailed(true));
      },
    },
  };
}
