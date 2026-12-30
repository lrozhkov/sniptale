// policyStateId: native-render-capabilities
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import {
  renderBlockFits,
  type RenderCommand,
  type RenderOffer,
  type RenderReceipt,
  type RenderReply,
} from '@sniptale/runtime-contracts/video/render-jobs';
import {
  RENDER_ORIGIN_PERMISSION,
  renderServerPermission,
} from '../../../contracts/native-app/render';
import {
  assertAssetWriteAdmission,
  createAssetObjectWriter,
  discardPreparedAsset,
} from '../../../composition/persistence/assets';
import type { NativeRenderChannel } from './render-session';

export const DESKTOP_MAX_BYTES = 16 * 1024 * 1024;
const maxChunk = 1024 * 1024;
const ticketLifetime = 30_000;

type Block = Extract<RenderCommand, { op: 'grant' }>;
type Prepared = Extract<RenderReply['reply'], { op: 'prepared' }>;
type Transfer = {
  channel: NativeRenderChannel;
  offer: RenderOffer;
  signal: AbortSignal;
};

export async function allowedRenderTransfer(server = false, httpsOrigin?: string) {
  if (server)
    return browserPermissions.contains({ origins: [renderServerPermission(httpsOrigin)] });
  return browserPermissions.contains({
    permissions: ['nativeMessaging'],
    origins: [RENDER_ORIGIN_PERMISSION],
  });
}

function requireBlock(ok: unknown): asserts ok {
  if (!ok) throw new Error('Desktop transfer refused');
}

function digest(bytes: Uint8Array) {
  return 'sha-256=:' + btoa(String.fromCharCode(...sha256(bytes))) + ':';
}

async function body(response: Response, length: number) {
  requireBlock(
    response.status === 200 &&
      response.body &&
      response.headers.get('Content-Type') === 'application/octet-stream' &&
      (!response.headers.has('Content-Length') ||
        response.headers.get('Content-Length') === String(length))
  );
  const reader = response.body.getReader();
  const bytes = new Uint8Array(length);
  let offset = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      requireBlock(chunk.value.length <= length - offset);
      bytes.set(chunk.value, offset);
      offset += chunk.value.length;
    }
  } finally {
    await reader.cancel();
  }
  requireBlock(offset === length && digest(bytes) === response.headers.get('Content-Digest'));
  return bytes;
}

// One exact grant, used once. Never expose a port, bearer or network exception to Gallery.
async function exchange(
  transfer: Transfer,
  object: { sha256: string; bytes: number },
  block: Block,
  upload?: Uint8Array<ArrayBuffer>
) {
  const { signal, channel, offer } = transfer;
  requireBlock(renderBlockFits(block, object, offer));
  signal.throwIfAborted();
  channel.assertLive();
  const grant = await channel.request(block);
  requireBlock(
    grant.op === 'granted' &&
      (await allowedRenderTransfer(!!channel.server, channel.server?.httpsOrigin))
  );
  const ttl = grant.expiresAtEpochMs - Date.now();
  requireBlock(ttl > 0 && ttl <= ticketLifetime);
  if (channel.server) {
    signal.throwIfAborted();
    channel.assertLive();
    requireBlock(!upload || upload.length === block.length);
    return channel.server.exchangeBlock(grant, upload, signal);
  }
  const headers = new Headers({ Authorization: 'Bearer ' + grant.ticket });
  if (upload) {
    requireBlock(upload.length === block.length && block.direction === 'upload');
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('Content-Digest', digest(upload));
  }
  signal.throwIfAborted();
  channel.assertLive();
  const response = await fetch('http://127.0.0.1:' + grant.port + '/render-jobs-v1/block', {
    method: upload ? 'PUT' : 'GET',
    headers,
    ...(upload ? { body: upload } : {}),
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    mode: 'cors',
    signal: AbortSignal.any([signal, AbortSignal.timeout(ttl)]),
  });
  try {
    requireBlock(
      !response.redirected &&
        !response.headers.has('Content-Encoding') &&
        !response.headers.has('Content-Range')
    );
    if (!upload) return await body(response, block.length);
    requireBlock(
      response.status === 204 &&
        (!response.headers.has('Content-Length') || response.headers.get('Content-Length') === '0')
    );
    // Chromium can expose an empty stream for a 204. Check EOF without buffering a response.
    if (response.body) {
      const reader = response.body.getReader();
      try {
        requireBlock((await reader.read()).done);
      } finally {
        await reader.cancel();
      }
    }
    return null;
  } finally {
    if (!response.bodyUsed && !response.body?.locked) await response.body?.cancel();
  }
}

function chunkLength(offer: RenderOffer, remaining: number) {
  return Math.min(offer.maxChunkBytes, maxChunk, remaining);
}

export async function uploadRenderInputs(
  transfer: Transfer,
  prepared: Prepared,
  sources: ReadonlyMap<string, Blob>
) {
  for (const { sha256, offset } of prepared.missing) {
    const source = sources.get(sha256);
    requireBlock(source && source.size <= DESKTOP_MAX_BYTES && offset < source.size);
    for (let position = offset; position < source.size;) {
      const length = chunkLength(transfer.offer, source.size - position);
      const data = await source.slice(position, position + length).arrayBuffer();
      await exchange(
        transfer,
        { sha256, bytes: source.size },
        {
          op: 'grant',
          jobId: prepared.jobId,
          direction: 'upload',
          sha256,
          offset: position,
          length,
        },
        new Uint8Array(data)
      );
      position += length;
    }
  }
}

export async function downloadRenderResult(
  transfer: Transfer,
  jobId: string,
  receipt: RenderReceipt
) {
  requireBlock(receipt.bytes <= DESKTOP_MAX_BYTES);
  await assertAssetWriteAdmission(receipt.bytes);
  const writer = await createAssetObjectWriter({
    mimeType: receipt.container === 'webm' ? 'video/webm' : 'video/mp4',
  });
  const hash = sha256.create();
  let finalized = false;
  try {
    for (let offset = 0; offset < receipt.bytes;) {
      const length = chunkLength(transfer.offer, receipt.bytes - offset);
      const block = await exchange(transfer, receipt, {
        op: 'grant',
        direction: 'download',
        jobId,
        sha256: receipt.sha256,
        offset,
        length,
      });
      requireBlock(block);
      transfer.signal.throwIfAborted();
      transfer.channel.assertLive();
      hash.update(block);
      await writer.append(new Blob([block]));
      offset += length;
    }
    requireBlock(bytesToHex(hash.digest()) === receipt.sha256);
    const prepared = await writer.finalize();
    finalized = true;
    transfer.signal.throwIfAborted();
    transfer.channel.assertLive();
    requireBlock(prepared.ref.size === receipt.bytes);
    return prepared;
  } catch (error) {
    if (finalized) await discardPreparedAsset(writer.assetId);
    else await writer.abort();
    throw error;
  }
}
