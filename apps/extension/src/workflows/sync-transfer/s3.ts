import { SYNC_WORKSPACE_MARKER_KEY } from '../../contracts/sync-workspace';
import { encodeS3Path, sameS3Location } from '../../contracts/sync-s3';
import type { SyncConnectionMetadata } from '../../composition/persistence/remote-connection/model';
import { createMultipartJournal } from '../../composition/persistence/remote-connection/multipart';
import { SyncRemoteError, type SyncRemotePage, type SyncRemoteStore } from './remote-store';
import { createS3Transport, type S3Transport, type S3TransportOptions } from './s3-transport';
import { decimal, field, s3Result, truncated, type S3Xml } from './s3-xml';
import { MULTIPART_BYTES, uploadS3Parts, releaseCancelledQueueUploads } from './s3-multipart';
import { verifyRemoteObject } from './remote-object-integrity';

function invalid(): never {
  throw new SyncRemoteError('invalid-response');
}

function continuation(xml: S3Xml, cursor?: string) {
  const echoed = field(xml, 'ContinuationToken');
  const next = field(xml, 'NextContinuationToken');
  if (echoed && echoed !== cursor) invalid();
  if (!truncated(xml)) {
    if (next) invalid();
    return null;
  }
  if (!next || next === cursor || next.length > 1024) return invalid();
  return next;
}

function containsNestedEntry(xml: S3Xml): boolean {
  return xml.children.some(
    (child) =>
      child.name === 'Contents' || child.name === 'CommonPrefixes' || containsNestedEntry(child)
  );
}

function readPage(
  xml: S3Xml,
  transport: S3Transport,
  full: string,
  cursor?: string
): SyncRemotePage {
  if (
    field(xml, 'Name') !== transport.bucket ||
    (field(xml, 'Prefix') ?? '') !== full ||
    field(xml, 'Delimiter') !== '/' ||
    field(xml, 'EncodingType') ||
    decimal(field(xml, 'MaxKeys')) !== 1000
  )
    invalid();
  const count = decimal(field(xml, 'KeyCount'));
  const nextCursor = continuation(xml, cursor);
  if (count > 1000 || (nextCursor && !count)) invalid();
  const seen = new Set<string>();
  const result: SyncRemotePage = { objects: [], prefixes: [], nextCursor };
  for (const child of xml.children) {
    const directory = child.name === 'CommonPrefixes';
    if (!directory && child.name !== 'Contents') {
      if (child.children.length) invalid();
      continue;
    }
    if (containsNestedEntry(child) || (directory && child.children.length !== 1)) invalid();
    const raw = field(child, directory ? 'Prefix' : 'Key');
    if (
      !raw ||
      !raw.startsWith(full) ||
      raw.endsWith('/') !== directory ||
      new TextEncoder().encode(raw).byteLength > 1024 ||
      seen.has(raw)
    )
      return invalid();
    const name = raw.slice(full.length, directory ? -1 : undefined);
    if (!encodeS3Path(name) || name.includes('/')) invalid();
    seen.add(raw);
    const key = raw.slice(transport.root.length);
    if (directory) result.prefixes.push(key);
    else result.objects.push({ key, size: decimal(field(child, 'Size')) });
  }
  if (seen.size !== count) invalid();
  return result;
}

/** All keys are relative to the selected root. A bootstrap client can only publish a marker. */
export function createS3RemoteStore(
  options: S3TransportOptions,
  active?: SyncConnectionMetadata
): SyncRemoteStore {
  const transport = createS3Transport(options);
  const connection = active && structuredClone(active);
  if (
    connection &&
    (connection.phase !== 'active' ||
      !connection.workspace ||
      connection.binding.provider !== 's3' ||
      !sameS3Location(connection.binding.s3, options.s3) ||
      connection.binding.rootUrl !== options.rootUrl)
  )
    throw new SyncRemoteError('invalid-configuration');

  const remote = storeForTransport(transport, connection);
  if (connection) {
    remote.withRequestCheck = (check) =>
      storeForTransport(
        {
          ...transport,
          // Multipart writes have a dedicated check that also handles abort after cancellation.
          send: (command, signal, recheck) => transport.send(command, signal, recheck ?? check),
        },
        connection
      );
  }
  return remote;
}

function storeForTransport(
  transport: S3Transport,
  connection?: SyncConnectionMetadata
): SyncRemoteStore {
  const remote: SyncRemoteStore = {
    async list(prefix, { signal, cursor }) {
      const { response, full } = await transport.send(
        {
          kind: 'list',
          prefix,
          ...(cursor === undefined ? {} : { cursor }),
        },
        signal
      );
      try {
        return readPage(
          await s3Result(response, 'ListBucketResult', signal),
          transport,
          full,
          cursor
        );
      } catch (error) {
        // A missing S3 list must never activate the DAV missing-collection fallback.
        if (error instanceof SyncRemoteError && error.code === 'missing') return invalid();
        throw error;
      }
    },
    async stat(key, signal) {
      const { response } = await transport.send({ kind: 'head', key }, signal);
      await response.body?.cancel();
      return { size: decimal(response.headers.get('content-length')) };
    },
    async read(key, signal) {
      const { response } = await transport.send({ kind: 'get', key }, signal);
      if (!response.body) return invalid();
      return response.body;
    },
    async write(key, body, signal, source, recheck, verifyFile) {
      if (
        (!connection && key !== SYNC_WORKSPACE_MARKER_KEY) ||
        (source && source.size !== body.size)
      )
        throw new SyncRemoteError('invalid-key');
      if (body.size >= MULTIPART_BYTES && key.startsWith('Files/')) {
        if (!connection || !source) throw new SyncRemoteError('invalid-configuration');
        const journal = createMultipartJournal(connection, source, key);
        const verify = async () => {
          await recheck?.();
          if (verifyFile) await verifyFile();
          else await verifyRemoteObject(remote, key, source.size, source.sha256, signal);
        };
        const upload: S3Transport = {
          ...transport,
          send: (command, abort) => transport.send(command, abort, recheck),
        };
        await uploadS3Parts(upload, journal, key, body, signal, verify);
        return;
      }
      const { response } = await transport.send({ kind: 'put', key, body }, signal, recheck);
      await response.body?.cancel();
    },
  };
  if (connection) {
    remote.releaseCancelledUploads = (signal) =>
      releaseCancelledQueueUploads(connection, transport, signal);
    remote.resumeUploadKey = async (key, source, signal) => {
      if (source.size < MULTIPART_BYTES) return key;
      const saved = await createMultipartJournal(connection, source, key).read(signal);
      return saved?.remoteKey ?? key;
    };
  }
  return remote;
}
