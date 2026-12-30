import type { ArchiveTransferProgress } from '../../../composition/archive-transfer';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
  MediaHubBackupSummary,
  MediaHubImportConflictStrategy,
  MediaHubImportResult,
} from '../../../workflows/media-hub-backup';

type Inspection = {
  ticket: string;
  summary: MediaHubBackupSummary;
  resumeOperationId?: string;
  resumeStrategy?: MediaHubImportConflictStrategy;
};
type Connection = {
  archive(change: {
    kind: 'archive';
    ticket: string;
    mode: 'selection' | 'library' | 'review';
    options: MediaHubBackupExportOptions;
    revision?: number;
  }): Promise<{ id: string; omitted: number }>;
  read(
    query:
      | {
          kind: 'library-download';
          ticket: string;
          target: { id: string; revision: string };
          original: boolean;
        }
      | {
          kind: 'library-zip';
          ticket: string;
          targets: { id: string; revision: string }[];
          preserve: boolean;
          relativeTo: string | null;
          revision: string | null;
        }
  ): Promise<{ id: string }>;
  read(query: {
    kind: 'archive-summary';
    options: MediaHubBackupExportOptions;
  }): Promise<MediaHubLocalBackupSummary>;
  libraryFile(file: File, action: 'inspect-archive', signal: AbortSignal): Promise<Inspection>;
  restore(
    ticket: string,
    strategy: MediaHubImportConflictStrategy
  ): Promise<{
    failed: boolean;
    result?: MediaHubImportResult;
    progress?: ArchiveTransferProgress;
  }>;
  read(query: {
    kind: 'restore-status';
    ticket: string;
    cancel: boolean;
  }): Promise<ArchiveTransferProgress | null>;
};
export function backupConnection(): Connection | undefined {
  return Reflect.get(globalThis, 'sniptaleConnectedGallery') as Connection | undefined;
}
const receipts = new WeakMap<File, string>();

export async function inspectConnectedArchive(connection: Connection, file: File) {
  const { ticket, ...inspection } = await connection.libraryFile(
    file,
    'inspect-archive',
    new AbortController().signal
  );
  receipts.set(file, ticket);
  return { file, ...inspection };
}

export function discardConnectedArchive(file: File) {
  const ticket = receipts.get(file);
  receipts.delete(file);
  if (ticket)
    void backupConnection()
      ?.read({ kind: 'restore-status', ticket, cancel: true })
      .catch(() => undefined);
}

export async function restoreConnectedArchive(
  connection: Connection,
  file: File,
  strategy: MediaHubImportConflictStrategy,
  signal: AbortSignal,
  onProgress: (value: ArchiveTransferProgress) => void
) {
  const ticket = receipts.get(file);
  if (!ticket) throw Error('stale');
  receipts.delete(file);
  const cancel = () =>
    void connection.read({ kind: 'restore-status', ticket, cancel: true }).catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const status = async () => {
    try {
      const progress = await connection.read({
        kind: 'restore-status',
        ticket,
        cancel: signal.aborted,
      });
      if (!finished && progress) onProgress(progress);
    } catch {
      /* The final response is authoritative after reconnect. */
    } finally {
      if (!finished) timer = setTimeout(status, 500);
    }
  };
  try {
    signal.throwIfAborted();
    timer = setTimeout(status, 250);
    const result = await connection.restore(ticket, strategy);
    if (result.progress) onProgress(result.progress);
    return result;
  } finally {
    finished = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function downloadArchive(
  connection: Connection,
  options: MediaHubBackupExportOptions,
  mode: 'selection' | 'library' | 'review',
  signal?: AbortSignal,
  revision?: number
) {
  const ticket = crypto.randomUUID();
  const cancel = () =>
    void connection.read({ kind: 'restore-status', ticket, cancel: true }).catch(() => undefined);
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const { id, omitted } = await connection.archive({
      kind: 'archive',
      mode,
      options,
      ticket,
      ...(revision !== undefined ? { revision } : {}),
    });
    signal?.throwIfAborted();
    const anchor = document.createElement('a');
    anchor.href = '/download/' + id;
    anchor.download = '';
    anchor.click();
    return omitted;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
