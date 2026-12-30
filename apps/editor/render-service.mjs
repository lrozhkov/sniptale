import { createRenderPairing } from './render-pairing.mjs';
import { createRenderState } from './render-state.mjs';
import {
  renderServerLimits as limits,
  sealedRenderSchema,
  serverHelloSchema,
} from '@sniptale/runtime-contracts/video/render-server';

async function read(request, max, signal) {
  const size = request.headers['content-length'];
  if (!size || !/^[1-9][0-9]{0,5}$/.test(size) || Number(size) > max) throw new Error('invalid');
  const data = Buffer.alloc(Number(size));
  let pos = 0;
  for await (const chunk of request) {
    signal.throwIfAborted();
    if (chunk.length > data.length - pos) throw new Error('invalid');
    chunk.copy(data, pos);
    pos += chunk.length;
  }
  if (pos !== data.length) throw new Error('invalid');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}

/** The host has authenticated the exact endpoint before dispatching the request. */
export async function createRenderService({ storage, engine, confirmPairing, httpsOrigin }) {
  if (typeof confirmPairing !== 'function' || !(await engine.ready()))
    throw new Error('invalid-service');
  const state = createRenderState({ storage, engine });
  const pairing = createRenderPairing({ state, confirmPairing });
  return {
    async handleJobRequest(request, response) {
      const { headers, headersDistinct: fields, url } = request;
      const origin = /^chrome-extension:\/\/([a-p]{32})$/.exec(headers.origin ?? '');
      const port = request.socket.localPort;
      const pair = url === limits.pair;
      const controller = new AbortController();
      const { signal } = controller;
      response.once('close', () => {
        if (!response.writableFinished) controller.abort();
      });
      function deny() {
        response.writeHead(403, { connection: 'close' }).end();
      }
      if (
        !origin ||
        request.method !== 'POST' ||
        (!pair && url !== limits.exchange) ||
        fields.origin?.length !== 1 ||
        fields['content-type']?.length !== 1 ||
        headers['content-type'] !== 'application/json' ||
        fields['content-length']?.length !== 1 ||
        fields.authorization ||
        fields.cookie ||
        fields['transfer-encoding'] ||
        fields['content-encoding'] ||
        fields.range ||
        request.socket.remoteAddress !== '127.0.0.1'
      )
        return deny();
      try {
        const value = await read(request, pair ? limits.maxHandshake : limits.maxEnvelope, signal);
        signal.throwIfAborted();
        let reply;
        if (pair) {
          const hello = serverHelloSchema.parse(value);
          if (hello.extensionId !== origin[1] || hello.httpsOrigin !== httpsOrigin) return deny();
          if (httpsOrigin === undefined && hello.port !== port) return deny();
          reply = await pairing.begin({ ...hello, port }, signal);
        } else {
          const sealed = sealedRenderSchema.parse(value);
          reply = await pairing.exchange(sealed, origin[1], signal);
        }
        signal.throwIfAborted();
        const body = JSON.stringify(reply);
        response
          .writeHead(200, {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            'x-content-type-options': 'nosniff',
            'cache-control': 'no-store',
          })
          .end(body);
      } catch {
        if (!response.destroyed) deny();
      }
    },
    close() {
      pairing.close();
      return state.close();
    },
  };
}
