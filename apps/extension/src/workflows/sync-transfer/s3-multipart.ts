import type {
  MultipartJournal,
  MultipartProgress,
} from '../../composition/persistence/remote-connection/multipart';
import { readQueueUploadPage } from '../../composition/persistence/remote-connection/multipart';
import type { SyncConnectionMetadata } from '../../composition/persistence/remote-connection/model';
import { loadSyncQueueOperation } from '../../composition/persistence/sync-capture/queue';
import { SyncRemoteError, SyncUploadCancelled, type SyncWriteRecheck } from './remote-store';
import { RemoteContentMismatch } from './remote-object-integrity';
import type { S3Transport } from './s3-transport';
import { decimal, field, s3Result, truncated, type S3Xml } from './s3-xml';

export const MULTIPART_BYTES = 16 * 1024 * 1024;
const MAX_PARTS = 10000;
const MIN_WIDTH = 8 * 1024 * 1024;

function invalid(): never {
  throw new SyncRemoteError('invalid-response');
}

function checkTarget(xml: S3Xml, bucket: string, full: string) {
  if (field(xml, 'Bucket') !== bucket || field(xml, 'Key') !== full) invalid();
}

function tag(value: string | null | undefined) {
  if (!value || value.length > 256 || !/^[!-~]+$/u.test(value)) return invalid();
  return value;
}

function completionBody(parts: string[]) {
  const elements = parts.map((value, index) => {
    const escaped = tag(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    return '<Part><PartNumber>' + (index + 1) + '</PartNumber><ETag>' + escaped + '</ETag></Part>';
  });
  return new Blob(['<CompleteMultipartUpload>', ...elements, '</CompleteMultipartUpload>']);
}

async function start(transport: S3Transport, key: string, signal: AbortSignal) {
  const { response, full } = await transport.send({ kind: 'initiate', key }, signal);
  const xml = await s3Result(response, 'InitiateMultipartUploadResult', signal);
  checkTarget(xml, transport.bucket, full);
  const uploadId = field(xml, 'UploadId');
  if (!uploadId || uploadId.length > 2048 || !/^[!-~]+$/u.test(uploadId)) return invalid();
  return { remoteKey: key, uploadId, parts: [] };
}

async function confirmParts(
  transport: S3Transport,
  saved: MultipartProgress,
  signal: AbortSignal,
  width: number,
  size: number
) {
  const { remoteKey: key, uploadId, parts } = saved;
  let after = 0;
  for (;;) {
    const { response, full } = await transport.send(
      { kind: 'parts', key, uploadId, after },
      signal
    );
    const xml = await s3Result(response, 'ListPartsResult', signal);
    checkTarget(xml, transport.bucket, full);
    if (
      field(xml, 'UploadId') !== uploadId ||
      decimal(field(xml, 'PartNumberMarker') ?? '0') !== after
    )
      invalid();
    const page = xml.children.filter((item) => item.name === 'Part');
    if (page.length > 1000) invalid();
    for (const part of page) {
      const number = decimal(field(part, 'PartNumber'));
      const offset = (number - 1) * width;
      // The server can have the next part if the client lost its acknowledgement. Resend it.
      if (
        number !== after + 1 ||
        offset >= size ||
        number > parts.length + 1 ||
        decimal(field(part, 'Size')) !== Math.min(width, size - offset) ||
        (number <= parts.length && tag(field(part, 'ETag')) !== parts[number - 1])
      )
        invalid();
      after = number;
    }
    if (!truncated(xml)) break;
    if (!page.length || decimal(field(xml, 'NextPartNumberMarker')) !== after) invalid();
  }
  if (after < parts.length) invalid();
}

async function cancelOwnUpload(
  transport: S3Transport,
  saved: MultipartProgress,
  signal: AbortSignal,
  recheck?: SyncWriteRecheck
) {
  if (signal.aborted) return false;
  try {
    const { response } = await transport.send(
      { kind: 'abort', key: saved.remoteKey, uploadId: saved.uploadId },
      signal,
      recheck
    );
    await response.body?.cancel();
    return true;
  } catch (error) {
    return error instanceof SyncRemoteError && error.code === 'missing';
  }
}

async function complete(transport: S3Transport, saved: MultipartProgress, signal: AbortSignal) {
  const { response, full } = await transport.send(
    {
      kind: 'complete',
      key: saved.remoteKey,
      uploadId: saved.uploadId,
      body: completionBody(saved.parts),
    },
    signal
  );
  // S3 can report a failed completion in a 200 response.
  const xml = await s3Result(response, 'CompleteMultipartUploadResult', signal);
  checkTarget(xml, transport.bucket, full);
  tag(field(xml, 'ETag'));
}

/** Only an independent, bounded read can confirm completion after an ambiguous response. */
async function recover(
  transport: S3Transport,
  journal: MultipartJournal,
  saved: MultipartProgress,
  signal: AbortSignal,
  error: unknown,
  completing: boolean,
  verify: () => Promise<void>
) {
  if (signal.aborted || !(error instanceof SyncRemoteError)) throw error;
  const gone = error.code === 'missing';
  const collision = error.code === 'collision';
  const damaged = error.code === 'invalid-response' || error.code === 'metadata-limit';
  if (
    gone ||
    (completing &&
      (collision || damaged || error.code === 'transport' || error.code === 'temporary'))
  ) {
    try {
      await verify();
      await journal.commit(saved, null, signal);
      return;
    } catch (readError) {
      if (
        !(readError instanceof RemoteContentMismatch) &&
        !(readError instanceof SyncRemoteError && readError.code === 'missing')
      )
        throw readError;
    }
  }
  const abort = damaged || collision || error instanceof SyncUploadCancelled;
  if (gone || (abort && (await cancelOwnUpload(transport, saved, signal)))) {
    await journal.commit(saved, null, signal);
  }
  throw error;
}

/** One sequential Blob slice per request. Never promote remote-only parts into the native journal. */
export async function uploadS3Parts(
  transport: S3Transport,
  journal: MultipartJournal,
  key: string,
  body: Blob,
  signal: AbortSignal,
  verify: () => Promise<void>
): Promise<void> {
  const width = Math.max(MIN_WIDTH, Math.ceil(body.size / MAX_PARTS));
  if (width > 5 * 1024 ** 3) throw new SyncRemoteError('metadata-limit');
  const previous = await journal.read(signal);
  let saved: MultipartProgress = previous ?? (await start(transport, key, signal));
  if (saved.remoteKey !== key) throw new SyncRemoteError('collision');
  if (!previous) {
    try {
      await journal.commit(null, saved, signal);
    } catch (error) {
      // Only this fresh, uncommitted upload is ours to release.
      await cancelOwnUpload(transport, saved, signal);
      throw error;
    }
  }
  let completing = false;
  try {
    if (previous) await confirmParts(transport, previous, signal, width, body.size);
    while (saved.parts.length * width < body.size) {
      const offset = saved.parts.length * width;
      const { response } = await transport.send(
        {
          kind: 'part',
          key,
          uploadId: saved.uploadId,
          partNumber: saved.parts.length + 1,
          body: body.slice(offset, offset + width),
        },
        signal
      );
      await response.body?.cancel();
      const next = { ...saved, parts: [...saved.parts, tag(response.headers.get('etag'))] };
      await journal.commit(saved, next, signal);
      saved = next;
    }
    completing = true;
    await complete(transport, saved, signal);
  } catch (error) {
    return recover(transport, journal, saved, signal, error, completing, verify);
  }
  await journal.commit(saved, null, signal);
}

/** A stopped transfer has no running writer to service its terminal cancellation. */
export async function releaseCancelledQueueUploads(
  connection: SyncConnectionMetadata,
  transport: S3Transport,
  signal: AbortSignal
) {
  for (const { operationId, saved, journal } of await readQueueUploadPage(connection, signal)) {
    signal.throwIfAborted();
    const check = async () => {
      const row = await loadSyncQueueOperation(connection.binding, operationId, {
        requireUnpaused: true,
      });
      if (
        row.status !== 'cancelled' ||
        row.authorization?.incarnation !== connection.identity.incarnation ||
        JSON.stringify(await journal.read(signal)) !== JSON.stringify(saved)
      )
        throw new SyncRemoteError('cancelled');
    };
    try {
      await check();
      if (await cancelOwnUpload(transport, saved, signal, check))
        await journal.commit(saved, null, signal);
    } catch {
      // Keep progress after a failed check or commit. Neither authorizes another upload.
      signal.throwIfAborted();
    }
  }
}
