import { ANIMATION_TEMPLATE_LIMITS } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, expect, it, vi } from 'vitest';

import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { EFFECT_RUNTIME_WORKER_READY } from '../../contracts/effect-runtime/types';
import {
  createAnimationDocument,
  FakeImageBitmap,
  sourceDigest,
} from '../broker/request-boundary.test-support';

const VERIFIER_REQUEST_TYPE = 'sniptale:effect-runtime:verifier-request';
const VERIFIER_RESPONSE_TYPE = 'sniptale:effect-runtime:verifier-response';

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlSAAAAAASUVORK5CYII=';

interface VerifierScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
}

function createVerifierScope(): VerifierScope {
  return {
    onmessage: null,
    postMessage: vi.fn(),
  };
}

async function createResourceSha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0')
  ).join('');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('installs sandbox guards synchronously before announcing readiness', async () => {
  vi.resetModules();
  let fetchDeniedDuringReady = false;
  let xhrDeniedDuringReady = false;
  let wsDeniedDuringReady = false;
  let idbDeniedDuringReady = false;
  const scope: VerifierScope = {
    onmessage: null,
    postMessage: vi.fn(() => {
      const checkDenied = (key: string) => {
        try {
          Reflect.get(scope, key);
          return false;
        } catch (error) {
          return (
            error instanceof Error && error.message.includes('SNIPTALE_EFFECT_RUNTIME_API_DENIED')
          );
        }
      };
      fetchDeniedDuringReady = checkDenied('fetch');
      xhrDeniedDuringReady = checkDenied('XMLHttpRequest');
      wsDeniedDuringReady = checkDenied('WebSocket');
      idbDeniedDuringReady = checkDenied('indexedDB');
    }),
  };
  vi.stubGlobal('self', scope);

  await import('./index');

  expect(scope.onmessage).toBeTypeOf('function');
  expect(scope.postMessage).toHaveBeenCalledOnce();
  expect(scope.postMessage).toHaveBeenCalledWith(
    { type: EFFECT_RUNTIME_WORKER_READY, initialized: true },
    { transfer: [] }
  );
  expect(fetchDeniedDuringReady).toBe(true);
  expect(xhrDeniedDuringReady).toBe(true);
  expect(wsDeniedDuringReady).toBe(true);
  expect(idbDeniedDuringReady).toBe(true);
});

it('verifies a valid package with embedded media and matches verifyRuntimeAnimationSource exactly', async () => {
  vi.resetModules();
  const scope = createVerifierScope();
  vi.stubGlobal('self', scope);
  await import('./index');
  scope.postMessage.mockClear();

  const document = createAnimationDocument(640, 360);
  const pngBytes = Uint8Array.from(atob(VALID_PNG_BASE64), (c) => c.charCodeAt(0));
  document.resources = [
    {
      path: 'images/proof.png',
      mimeType: 'image/png',
      byteLength: pngBytes.length,
      sha256: await createResourceSha256(pngBytes),
      base64: VALID_PNG_BASE64,
    },
  ];
  document.animation['assets'] = [{ id: 'image', u: 'images/', p: 'proof.png', w: 1, h: 1 }];
  const source = JSON.stringify(document);
  const digest = await sourceDigest(source);
  const expected = await verifyRuntimeAnimationSource(source, digest);

  scope.onmessage?.(
    new MessageEvent('message', {
      data: { digest, job: 1, source, type: VERIFIER_REQUEST_TYPE },
    })
  );

  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce());
  expect(scope.postMessage).toHaveBeenCalledWith(
    { digest, document: expected, job: 1, type: VERIFIER_RESPONSE_TYPE },
    { transfer: [] }
  );
});

it('refuses invalid JSON, schema, hash, media, font, and oversized payloads while staying alive', async () => {
  vi.resetModules();
  const scope = createVerifierScope();
  vi.stubGlobal('self', scope);
  await import('./index');
  scope.postMessage.mockClear();

  const validDocument = createAnimationDocument(320, 180);
  const validSource = JSON.stringify(validDocument);
  const validDigest = await sourceDigest(validSource);

  const badSchemaSource = JSON.stringify({ format: 'retired', version: 99 });
  const badSchemaDigest = await sourceDigest(badSchemaSource);

  const badPngDoc = createAnimationDocument(320, 180);
  const badPngBytes = Uint8Array.from(atob(VALID_PNG_BASE64), (c) => c.charCodeAt(0));
  badPngBytes[0] = 0x00;
  badPngDoc.resources = [
    {
      path: 'images/bad.png',
      mimeType: 'image/png',
      byteLength: badPngBytes.length,
      sha256: await createResourceSha256(badPngBytes),
      base64: btoa(String.fromCharCode(...badPngBytes)),
    },
  ];
  badPngDoc.animation['assets'] = [{ id: 'image', u: 'images/', p: 'bad.png', w: 1, h: 1 }];
  const badPngSource = JSON.stringify(badPngDoc);
  const badPngDigest = await sourceDigest(badPngSource);

  const badFontDoc = createAnimationDocument(320, 180);
  const badFontBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
  badFontDoc.resources = [
    {
      path: 'fonts/bad.ttf',
      mimeType: 'font/ttf',
      fontFamily: 'BadFont',
      byteLength: badFontBytes.length,
      sha256: await createResourceSha256(badFontBytes),
      base64: btoa(String.fromCharCode(...badFontBytes)),
    },
  ];
  const badFontSource = JSON.stringify(badFontDoc);
  const badFontDigest = await sourceDigest(badFontSource);

  const badCases = [
    { digest: validDigest, job: 1, source: '{not-json' },
    { digest: badSchemaDigest, job: 2, source: badSchemaSource },
    { digest: 'a'.repeat(64), job: 3, source: validSource },
    { digest: badPngDigest, job: 4, source: badPngSource },
    { digest: badFontDigest, job: 5, source: badFontSource },
    {
      digest: validDigest,
      job: 6,
      source: 'x'.repeat(ANIMATION_TEMPLATE_LIMITS.jsonBytes + 1),
    },
  ];

  for (const item of badCases) {
    scope.onmessage?.(
      new MessageEvent('message', {
        data: { ...item, type: VERIFIER_REQUEST_TYPE },
      })
    );
  }

  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(badCases.length));
  for (const item of badCases) {
    expect(scope.postMessage).toHaveBeenCalledWith(
      { digest: item.digest, document: null, job: item.job, type: VERIFIER_RESPONSE_TYPE },
      { transfer: [] }
    );
  }

  scope.onmessage?.(
    new MessageEvent('message', {
      data: { digest: validDigest, job: 7, source: validSource, type: VERIFIER_REQUEST_TYPE },
    })
  );
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(badCases.length + 1));
  expect(scope.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      digest: validDigest,
      document: expect.objectContaining({ id: validDocument.id }),
      job: 7,
      type: VERIFIER_RESPONSE_TYPE,
    }),
    { transfer: [] }
  );
});

it('drops messages with non-empty origin, ports, or malformed envelopes and closes transferred resources', async () => {
  vi.resetModules();
  const scope = createVerifierScope();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('ImageBitmap', FakeImageBitmap);
  await import('./index');
  scope.postMessage.mockClear();

  const source = JSON.stringify(createAnimationDocument(10, 10));
  const digest = await sourceDigest(source);

  scope.onmessage?.(
    new MessageEvent('message', {
      data: { digest, job: 1, source, type: VERIFIER_REQUEST_TYPE },
      origin: 'https://attacker.invalid',
    })
  );

  const channel = new MessageChannel();
  const closePort = vi.spyOn(channel.port2, 'close');
  const portBitmap = new FakeImageBitmap(4, 4);
  scope.onmessage?.(
    new MessageEvent('message', {
      data: { bitmap: portBitmap, digest, job: 2, source, type: VERIFIER_REQUEST_TYPE },
      ports: [channel.port2],
    })
  );

  const malformedBitmap = new FakeImageBitmap(4, 4);
  scope.onmessage?.(
    new MessageEvent('message', {
      data: { bitmap: malformedBitmap, extra: true, job: 3, type: VERIFIER_REQUEST_TYPE },
    })
  );

  await Promise.resolve();
  expect(closePort).toHaveBeenCalledOnce();
  expect(portBitmap.close).toHaveBeenCalledOnce();
  expect(malformedBitmap.close).toHaveBeenCalledOnce();
  expect(scope.postMessage).not.toHaveBeenCalled();
  channel.port1.close();
});
