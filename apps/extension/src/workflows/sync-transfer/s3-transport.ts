import { AwsV4Signer } from 'aws4fetch';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  parseS3Location,
  s3Prefix,
  s3RootUrl,
  encodeS3Path,
  S3_ACCOUNT_ID,
  type S3Location,
} from '../../contracts/sync-s3';
import { parseConnectionAuthentication } from '../../composition/persistence/remote-connection/model';
import { digestBackupObject } from '../media-hub-backup/v6/shared-objects';
import { SyncRemoteError, type SyncWriteRecheck } from './remote-store';
import { field, readS3Xml, s3Failure } from './s3-xml';

/** Only the execution owner can grant a request after the asynchronous signature. */
export interface S3TransportOptions {
  s3: S3Location;
  rootUrl: string;
  authentication: () => Promise<unknown>;
  request: (
    signal: AbortSignal,
    issue: (signal: AbortSignal) => Promise<Response>,
    beforeIssue?: () => Promise<void>
  ) => Promise<Response>;
}

type Command =
  | { kind: 'list'; prefix: string; cursor?: string }
  | { kind: 'head' | 'get' | 'initiate'; key: string }
  | { kind: 'put'; key: string; body: Blob }
  | { kind: 'parts'; key: string; uploadId: string; after: number }
  | { kind: 'part'; key: string; uploadId: string; partNumber: number; body: Blob }
  | { kind: 'complete'; key: string; uploadId: string; body: Blob }
  | { kind: 'abort'; key: string; uploadId: string };

const METHODS = {
  list: 'GET',
  head: 'HEAD',
  get: 'GET',
  initiate: 'POST',
  put: 'PUT',
  parts: 'GET',
  part: 'PUT',
  complete: 'POST',
  abort: 'DELETE',
} as const;

function invalid(): never {
  throw new SyncRemoteError('invalid-key');
}

function utf8Size(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

/** Logical keys in manifests keep the original name. Only physical file paths can use this alias. */
function physicalKey(prefix: string, key: string) {
  if (!key || key.length > 2048) return invalid();
  const physical = prefix + key;
  if (utf8Size(physical) <= 1024 && encodeS3Path(key)) return physical;
  // A literal percent in a wire filename can resemble an encoded traversal. Never decode it.
  const segments = key.split('/');
  const [files, scope, attempt, object, filename] = segments;
  if (
    files !== 'Files' ||
    !scope ||
    !/^[a-f0-9]{64}$/u.test(scope) ||
    segments.length !== 5 ||
    !attempt ||
    !object ||
    !filename ||
    !encodeS3Path(attempt + '/' + object) ||
    !encodeS3Path(filename.replaceAll('%', '_')) ||
    /[?#:]/u.test(filename)
  )
    return invalid();
  return prefix + 'Files/' + scope + '/v1-' + bytesToHex(sha256(new TextEncoder().encode(key)));
}

function locationFor(base: string, prefix: string, command: Command) {
  const full = command.kind === 'list' ? prefix + command.prefix : physicalKey(prefix, command.key);
  const url = new URL(base);
  if (command.kind === 'list') {
    if (
      (command.prefix &&
        (!command.prefix.endsWith('/') || !encodeS3Path(command.prefix.slice(0, -1)))) ||
      utf8Size(full) > 1024
    )
      return invalid();
    url.searchParams.set('list-type', '2');
    url.searchParams.set('prefix', full);
    url.searchParams.set('delimiter', '/');
    url.searchParams.set('max-keys', '1000');
    if (command.cursor !== undefined) {
      if (!command.cursor || command.cursor.length > 1024)
        throw new SyncRemoteError('unsupported-cursor');
      url.searchParams.set('continuation-token', command.cursor);
    }
  } else {
    const encoded = encodeS3Path(full);
    if (!encoded) return invalid();
    url.pathname += encoded;
    if (decodeURIComponent(url.href.slice(base.length)) !== full) return invalid();
    if (command.kind === 'initiate') url.searchParams.set('uploads', '');
    if ('uploadId' in command) {
      if (!command.uploadId || command.uploadId.length > 2048) return invalid();
      url.searchParams.set('uploadId', command.uploadId);
    }
    if (command.kind === 'parts' && command.after)
      url.searchParams.set('part-number-marker', String(command.after));
    if (command.kind === 'part') url.searchParams.set('partNumber', String(command.partNumber));
  }
  // S3 uses RFC 3986 query encoding, including spaces in continuation tokens and prefixes.
  if (url.search) url.search = url.search.replace(/\+/gu, '%20');
  return { url: url.href, full };
}

async function classify(response: Response, signal: AbortSignal) {
  let code: string | undefined;
  if (response.body) {
    try {
      const xml = await readS3Xml(response, signal);
      if (xml.name === 'Error') code = field(xml, 'Code');
    } catch (error) {
      if (signal.aborted || (error instanceof SyncRemoteError && error.code === 'cancelled'))
        throw new SyncRemoteError('cancelled');
    }
  }
  return s3Failure(response.status, code);
}

/** Build only fixed S3 operations. No signed URL, transport retry or ambient access. */
export function createS3Transport(options: S3TransportOptions) {
  const location = parseS3Location(options.s3);
  if (!location) throw new SyncRemoteError('invalid-configuration');
  const root = s3Prefix(location, options.rootUrl);
  const base = s3RootUrl(location, '');
  if (root === null || !base) throw new SyncRemoteError('invalid-configuration');
  const { authentication, request } = options;
  async function send(command: Command, signal: AbortSignal, recheck?: SyncWriteRecheck) {
    try {
      signal.throwIfAborted();
      const { url, full } = locationFor(base!, root!, command);
      const method = METHODS[command.kind];
      const body = 'body' in command ? command.body : undefined;
      const headers = new Headers();
      if (command.kind === 'put' || command.kind === 'complete') headers.set('if-none-match', '*');
      if (command.kind === 'complete') headers.set('content-type', 'application/xml');
      else if (command.kind === 'initiate') headers.set('content-type', 'application/octet-stream');
      const digest = body
        ? await digestBackupObject(
            {
              size: body.size,
              pipeTo: (sink, abort) => body.stream().pipeTo(sink, abort ? { signal: abort } : {}),
            },
            signal
          )
        : bytesToHex(sha256(new Uint8Array()));
      headers.set('x-amz-content-sha256', digest);
      signal.throwIfAborted();
      const auth = parseConnectionAuthentication(await authentication(), S3_ACCOUNT_ID, 's3');
      if (!auth) throw new SyncRemoteError('authentication');
      signal.throwIfAborted();
      const signed = await new AwsV4Signer({
        ...auth,
        service: 's3',
        region: location!.region,
        method,
        url,
        headers,
      }).sign();
      signal.throwIfAborted();
      const signature = signed.headers.get('authorization');
      if (!signature || signed.url.href !== url || signed.method !== method)
        throw new SyncRemoteError('invalid-configuration');
      const outgoing = new Headers({ Authorization: signature });
      for (const [name, value] of signed.headers)
        if (name !== 'authorization') outgoing.set(name, value);
      const checkOperation = recheck
        ? async () => {
            try {
              await recheck(command.kind === 'abort' ? 'abort' : undefined);
            } catch (error) {
              if (error instanceof SyncRemoteError) throw error;
              throw new SyncRemoteError('cancelled');
            }
          }
        : undefined;
      await checkOperation?.();
      signal.throwIfAborted();
      const response = await request(
        signal,
        (admitted) => {
          admitted.throwIfAborted();
          return fetch(url, {
            method,
            headers: outgoing,
            ...(body ? { body } : {}),
            credentials: 'omit',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            signal: admitted,
          });
        },
        checkOperation
      );
      if (signal.aborted || response.redirected || (response.url && response.url !== url)) {
        await response.body?.cancel().catch(() => undefined);
        throw new SyncRemoteError(signal.aborted ? 'cancelled' : 'invalid-response');
      }
      if (response.status !== (command.kind === 'abort' ? 204 : 200)) {
        const error = await classify(response, signal);
        if (command.kind === 'list' && error.code === 'missing')
          throw new SyncRemoteError('invalid-configuration', response.status);
        throw error;
      }
      return { response, full };
    } catch (error) {
      if (signal.aborted) throw new SyncRemoteError('cancelled');
      if (error instanceof SyncRemoteError) throw error;
      throw new SyncRemoteError('transport');
    }
  }
  return { send, bucket: location.bucket, root };
}

export type S3Transport = ReturnType<typeof createS3Transport>;
