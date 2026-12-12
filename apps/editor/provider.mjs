import { isAllowedAIProviderBaseUrl } from '@sniptale/runtime-contracts/ai/provider-base-url-policy';

const forwarded = new Set([
  'authorization',
  'accept',
  'content-type',
  'x-api-key',
  'x-goog-api-key',
  'xi-api-key',
  'anthropic-version',
]);

export async function forwardProvider(grant, request, signal) {
  if (!grant || !isAllowedAIProviderBaseUrl(grant.baseUrl)) throw new Error('invalid-provider');
  const base = new URL(grant.baseUrl);
  const target = new URL(grant.url);
  const path = base.pathname.replace(/\/+$/u, '');
  if (
    target.origin !== base.origin ||
    target.username ||
    target.password ||
    (target.pathname !== path && !target.pathname.startsWith(path + '/')) ||
    !Number.isSafeInteger(grant.limit) ||
    grant.limit <= 0 ||
    grant.limit > 48 * 2 ** 20 ||
    !['GET', 'POST'].includes(request.method())
  )
    throw new Error('invalid-provider');
  const response = await fetch(target, {
    signal,
    redirect: 'error',
    method: request.method(),
    headers: Object.fromEntries(
      Object.entries(request.headers()).filter(([name]) => forwarded.has(name))
    ),
    body: request.postDataBuffer(),
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > grant.limit) throw new Error('provider-response-too-large');
    chunks.push(chunk);
  }
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    body: Buffer.concat(chunks),
  };
}

// The SDK creates a one-use grant after credential admission. No destination comes from a route header.
export function providerRequests(take) {
  const running = new Map();
  function close() {
    for (const task of running.values()) task.abort();
  }
  async function handle(route, path) {
    const [, id, cancel] = /^\/provider\/([a-f0-9-]{36})(\/cancel)?$/.exec(path) ?? [];
    const req = route.request();
    if (!id) return route.abort();
    if (cancel) {
      running.get(id)?.abort();
      return route.fulfill({ status: 204 });
    }
    if (running.has(id)) return route.abort();
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const grant = await take(id);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
      await route.fulfill(await forwardProvider(grant, req, signal));
    } catch {
      await route.abort().catch(() => undefined);
    } finally {
      running.delete(id);
    }
  }
  return { handle, close };
}

export function providerRelay(page) {
  const relay = providerRequests((id) =>
    page.evaluate((key) => globalThis.sniptaleTakeProviderRequest?.(key), id)
  );
  page.once('close', relay.close);
  return (route, path) => {
    const req = route.request();
    if (req.frame() !== page.mainFrame() || req.resourceType() !== 'fetch') return route.abort();
    return relay.handle(route, path);
  };
}
