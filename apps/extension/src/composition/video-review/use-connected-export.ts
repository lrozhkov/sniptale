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
          if (job && job.id === automatic.current && job.phase === 'ready') {
            automatic.current = '';
            void download(client, job.id).catch(() => setFailed(true));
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
        request.destination === 'download' &&
        !request.selection &&
        !ready.request.selection &&
        ready.version === client.version() &&
        equalAdvancedContentValue(ready.request.settings, request.settings)
      ) {
        await download(client, ready.id);
        dismiss('');
        return;
      }
      const job = await client.call<ExportStatus>({ kind: 'video-start', input: request });
      automatic.current = request.destination === 'download' ? job.id : '';
      refresh.current();
    } catch {
      setFailed(true);
    }
  }
  return {
    start,
    async preview(
      request: ExportRequest,
      options: ReviewSelectionPreviewOptions
    ): Promise<ReviewSelectionPreviewResult> {
      const { signal } = options;
      signal.throwIfAborted();
      let job = await client.call<ExportStatus>({ kind: 'video-start', input: request });
      const abort = () =>
        void client.call({ kind: 'video-cancel', id: job.id }).catch(() => undefined);
      signal.addEventListener('abort', abort, { once: true });
      try {
        if (signal.aborted) abort();
        while (running(job)) {
          signal.throwIfAborted();
          options.onProgress?.(job.progress);
          options.onTimeEstimate?.(job.estimate);
          await new Promise((resolve) => setTimeout(resolve, 400));
          signal.throwIfAborted();
          const next = await client.call<ExportStatus | null>({ kind: 'video-status' });
          if (!next || next.id !== job.id) throw Error('stale');
          job = next;
        }
        if (!job.receipt || job.phase !== 'ready') throw Error('unavailable');
        const response = await fetch(await fileLink(client, job.id), { signal, redirect: 'error' });
        if (!response.ok) throw Error('download');
        const file = new File([await response.blob()], job.receipt.filename, {
          type: job.receipt.filename.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
        });
        return {
          file,
          receipt: job.receipt,
          ...(job.dimensions ? { outputDimensions: job.dimensions } : {}),
        };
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
      result: ready?.receipt && !ready.request.selection ? { receipt: ready.receipt } : null,
      completion:
        ready && dismissed !== ready.id && ready.request.destination !== 'preview'
          ? { destination: ready.request.destination, mediaId: ready.receipt?.mediaId ?? null }
          : null,
      dismissCompletion,
      failed: failed || status?.phase === 'failed',
      cancel: () => {
        if (status?.phase === 'exporting')
          void client.call({ kind: 'video-cancel', id: status.id }).catch(() => setFailed(true));
      },
    },
  };
}
