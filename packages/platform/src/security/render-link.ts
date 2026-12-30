import type { SealedRender, ServerPair } from '@sniptale/runtime-contracts/video/render-server';

const utf8 = new TextEncoder();

/** Unpadded, canonical base64url works in both the worker and Node. */
export function encodeRenderBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeRenderBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (encodeRenderBytes(bytes) !== value) throw new Error('Invalid render data');
  return bytes;
}

/** The private key remains non-extractable, including across IndexedDB structured clones. */
export async function createRenderIdentity() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ]);
  const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
  return { privateKey: keys.privateKey, publicKey: encodeRenderBytes(new Uint8Array(raw)) };
}

/** Bind both directions and the human comparison to the exact public pairing transcript. */
export async function openRenderLink(
  pair: ServerPair,
  local: CryptoKey,
  role: 'client' | 'server'
) {
  const { connectionId } = pair;
  const peer = role === 'client' ? pair.serverPublic : pair.clientPublic;
  const publicKey = await crypto.subtle.importKey(
    'raw',
    decodeRenderBytes(peer),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const context = utf8.encode(
    JSON.stringify([
      pair.protocol,
      pair.httpsOrigin ?? '127.0.0.1',
      pair.port,
      pair.serverId,
      pair.extensionId,
      pair.challenge,
      connectionId,
      pair.clientPublic,
      pair.serverPublic,
      pair.expiresAt,
    ])
  );
  const salt = await crypto.subtle.digest('SHA-256', context);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, local, 256);
  const material = await crypto.subtle
    .importKey('raw', shared, 'HKDF', false, ['deriveKey', 'deriveBits'])
    .finally(() => new Uint8Array(shared).fill(0));
  const params = (purpose: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt,
    info: utf8.encode('Sniptale render v1 ' + purpose),
  });
  const direction = (from: string, usage: KeyUsage) =>
    crypto.subtle.deriveKey(params(from), material, { name: 'AES-GCM', length: 256 }, false, [
      usage,
    ]);
  const [send, receive, check] = await Promise.all([
    direction(role, 'encrypt'),
    direction(role === 'client' ? 'server' : 'client', 'decrypt'),
    crypto.subtle.deriveBits(params('comparison'), material, 64),
  ]);
  const comparison = Array.from(new Uint8Array(check), (value) =>
    value.toString(16).padStart(2, '0')
  )
    .join('')
    .toUpperCase();
  return {
    comparison,
    async seal(value: unknown): Promise<SealedRender> {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: context },
        send,
        utf8.encode(JSON.stringify(value))
      );
      return {
        connectionId,
        iv: encodeRenderBytes(iv),
        data: encodeRenderBytes(new Uint8Array(data)),
      };
    },
    async open(message: SealedRender): Promise<unknown> {
      const iv = decodeRenderBytes(message.iv);
      if (message.connectionId !== connectionId || iv.length !== 12)
        throw new Error('Invalid session');
      const data = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: context },
        receive,
        decodeRenderBytes(message.data)
      );
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    },
  };
}
