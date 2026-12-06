import {
  ANIMATION_TEMPLATE_FORMAT,
  ANIMATION_TEMPLATE_LIMITS,
  ANIMATION_TEMPLATE_VERSION,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';

import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import { hasExactKeys, isRecord } from '../../contracts/effect-runtime/identity';
import { isEffectRuntimeImmutableId } from '../../contracts/effect-runtime/immutable-refs';
import type {
  EffectRuntimeErrorCode,
  EffectRuntimeStartupFailureCode,
} from '../../contracts/effect-runtime/types';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import {
  watchEffectRuntimeWorkerStartup,
  type EffectRuntimeWorkerLike,
  type EffectRuntimeWorkerStartup,
} from './worker-startup';

const VERIFIER_REQUEST_TYPE = 'sniptale:effect-runtime:verifier-request';
const VERIFIER_RESPONSE_TYPE = 'sniptale:effect-runtime:verifier-response';
const VERIFIER_RESPONSE_KEYS = ['digest', 'document', 'job', 'type'] as const;
const RESOURCE_MIME_TYPES: readonly string[] = [
  'font/otf',
  'font/ttf',
  'image/jpeg',
  'image/png',
  'image/webp',
];

export type EffectRuntimeDocumentVerificationResult =
  | { document: AnimationTemplate; ok: true }
  | {
      code: Exclude<EffectRuntimeErrorCode, 'cacheMiss'>;
      ok: false;
      startupFailureCode?: EffectRuntimeStartupFailureCode;
    };

export interface EffectRuntimeDocumentVerifier {
  preload(): void;
  reset(): void;
  verify(source: string, digest: string): Promise<EffectRuntimeDocumentVerificationResult>;
}

interface EffectRuntimeDocumentVerifierOptions {
  timeoutMs?: number;
  workerFactory(): EffectRuntimeWorkerLike;
}

interface PendingVerificationJob {
  deadline: number;
  readonly digest: string;
  dispatched: boolean;
  readonly job: number;
  readonly result: Promise<EffectRuntimeDocumentVerificationResult>;
  resolve(result: EffectRuntimeDocumentVerificationResult): void;
  readonly source: string;
  timer: ReturnType<typeof setTimeout> | undefined;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isVerifiedResource(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const mimeType = value['mimeType'];
  return (
    typeof value['path'] === 'string' &&
    typeof mimeType === 'string' &&
    RESOURCE_MIME_TYPES.includes(mimeType) &&
    isFiniteNumber(value['byteLength']) &&
    typeof value['sha256'] === 'string' &&
    typeof value['base64'] === 'string'
  );
}

/** The private worker owns full schema validation, including optional package metadata. */
function isVerifiedAnimationTemplate(value: unknown): value is AnimationTemplate {
  if (!isRecord(value)) return false;
  const label = value['label'];
  const animation = value['animation'];
  const resources = value['resources'];
  if (
    value['format'] !== ANIMATION_TEMPLATE_FORMAT ||
    value['version'] !== ANIMATION_TEMPLATE_VERSION ||
    typeof value['id'] !== 'string' ||
    value['id'].length === 0 ||
    !isRecord(label) ||
    typeof label['en'] !== 'string' ||
    !Array.isArray(value['controls']) ||
    !Array.isArray(value['bindings']) ||
    !Array.isArray(resources) ||
    !resources.every(isVerifiedResource) ||
    !isRecord(animation) ||
    !isFiniteNumber(animation['w']) ||
    !isFiniteNumber(animation['h']) ||
    !isFiniteNumber(animation['fr']) ||
    !isFiniteNumber(animation['ip']) ||
    !isFiniteNumber(animation['op']) ||
    !Array.isArray(animation['layers'])
  ) {
    return false;
  }
  if (value['tags'] !== undefined && !Array.isArray(value['tags'])) return false;
  if (value['description'] !== undefined && !isRecord(value['description'])) return false;
  if (value['objectLayout'] !== undefined && !isRecord(value['objectLayout'])) return false;
  return true;
}

function freezeVerifiedDocument(value: unknown): void {
  if (Array.isArray(value)) {
    if (Object.isFrozen(value)) return;
    for (const child of value) freezeVerifiedDocument(child);
    Object.freeze(value);
    return;
  }
  if (!isRecord(value) || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeVerifiedDocument(child);
  Object.freeze(value);
}

/** One guarded inline worker verifies cold immutable animation packages off the broker thread. */
export function createEffectRuntimeDocumentVerifier(
  options: EffectRuntimeDocumentVerifierOptions
): EffectRuntimeDocumentVerifier {
  const timeoutMs = Math.min(
    EFFECT_RUNTIME_RESOURCE_LIMITS.mediaDecodeTimeoutMs,
    Math.max(1, options.timeoutMs ?? EFFECT_RUNTIME_RESOURCE_LIMITS.mediaDecodeTimeoutMs)
  );
  const pending = new Map<number, PendingVerificationJob>();
  let startup: EffectRuntimeWorkerStartup | null = null;
  let worker: EffectRuntimeWorkerLike | null = null;
  let unavailable = false;
  let startupFailure: EffectRuntimeStartupFailureCode | undefined;
  let nextJob = 0;

  function consumeStartupFailure(): EffectRuntimeStartupFailureCode | undefined {
    const code = startupFailure;
    startupFailure = undefined;
    return code;
  }

  function createUnavailableResult(): EffectRuntimeDocumentVerificationResult {
    const startupFailureCode = consumeStartupFailure();
    return startupFailureCode
      ? { code: 'circuitOpen', ok: false, startupFailureCode }
      : { code: 'circuitOpen', ok: false };
  }

  function clearPending(
    resolveEntry: (entry: PendingVerificationJob) => EffectRuntimeDocumentVerificationResult
  ): void {
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) {
      clearTimeout(entry.timer);
      entry.resolve(resolveEntry(entry));
    }
  }

  function detachAndTerminateWorker(target: EffectRuntimeWorkerLike | null): void {
    if (!target) return;
    target.onmessage = null;
    target.onmessageerror = null;
    target.onerror = null;
    target.terminate();
  }

  function retireWorker(code: Exclude<EffectRuntimeErrorCode, 'cacheMiss'>): void {
    const active = worker ?? startup?.worker ?? null;
    startup = null;
    worker = null;
    detachAndTerminateWorker(active);
    clearPending(() => ({ code, ok: false }));
  }

  function onWorkerMessage(event: MessageEvent<unknown>): void {
    const data: unknown = event.data;
    if (event.origin !== '' || event.ports.length > 0) {
      for (const port of event.ports) port.close();
      closeEffectRuntimeBitmaps(data);
      retireWorker('malformed');
      return;
    }
    if (
      !isRecord(data) ||
      !hasExactKeys(data, VERIFIER_RESPONSE_KEYS) ||
      data['type'] !== VERIFIER_RESPONSE_TYPE ||
      typeof data['job'] !== 'number' ||
      !Number.isSafeInteger(data['job']) ||
      data['job'] <= 0 ||
      typeof data['digest'] !== 'string'
    ) {
      closeEffectRuntimeBitmaps(data);
      retireWorker('malformed');
      return;
    }
    const entry = pending.get(data['job']);
    if (!entry || !entry.dispatched || data['digest'] !== entry.digest) {
      closeEffectRuntimeBitmaps(data);
      retireWorker('malformed');
      return;
    }
    if (performance.now() >= entry.deadline) {
      closeEffectRuntimeBitmaps(data);
      retireWorker('timeout');
      return;
    }
    const document = data['document'];
    if (document === null) {
      clearTimeout(entry.timer);
      pending.delete(entry.job);
      entry.resolve({ code: 'inputRejected', ok: false });
      return;
    }
    if (!isVerifiedAnimationTemplate(document)) {
      closeEffectRuntimeBitmaps(data);
      retireWorker('malformed');
      return;
    }
    try {
      freezeVerifiedDocument(document);
    } catch {
      closeEffectRuntimeBitmaps(data);
      retireWorker('malformed');
      return;
    }
    clearTimeout(entry.timer);
    pending.delete(entry.job);
    entry.resolve({ document, ok: true });
  }

  function dispatchJob(
    readyWorker: EffectRuntimeWorkerLike,
    entry: PendingVerificationJob
  ): boolean {
    if (entry.dispatched || !pending.has(entry.job)) return true;
    entry.dispatched = true;
    entry.deadline = performance.now() + timeoutMs;
    entry.timer = setTimeout(() => retireWorker('timeout'), timeoutMs);
    try {
      readyWorker.postMessage(
        {
          digest: entry.digest,
          job: entry.job,
          source: entry.source,
          type: VERIFIER_REQUEST_TYPE,
        },
        []
      );
      return true;
    } catch {
      retireWorker('crashed');
      return false;
    }
  }

  function attachReadyWorker(activeStartup: EffectRuntimeWorkerStartup): void {
    if (startup !== activeStartup) return;
    if (worker !== activeStartup.worker) {
      worker = activeStartup.worker;
      worker.onerror = () => retireWorker('crashed');
      worker.onmessageerror = () => retireWorker('malformed');
      worker.onmessage = onWorkerMessage;
    }
    for (const entry of [...pending.values()]) {
      if (!dispatchJob(worker, entry)) break;
    }
  }

  function ensureStartup(): EffectRuntimeWorkerStartup | null {
    if (startup) return startup;
    let created: EffectRuntimeWorkerLike;
    try {
      created = options.workerFactory();
    } catch {
      unavailable = true;
      startupFailure ??= 'crashed';
      return null;
    }
    let activeStartup: EffectRuntimeWorkerStartup | null = null;
    let retired = false;
    const createdStartup = watchEffectRuntimeWorkerStartup(created, (failure) => {
      if (retired || (activeStartup !== null && startup !== activeStartup)) return;
      retired = true;
      startup = null;
      worker = null;
      detachAndTerminateWorker(created);
      if (failure === 'crashed' || failure === 'malformed') {
        unavailable = true;
        startupFailure ??= failure;
        clearPending(() => createUnavailableResult());
        return;
      }
      clearPending(() => ({
        code: failure === 'timeout' ? 'timeout' : 'crashed',
        ok: false,
      }));
    });
    if (retired) return null;
    activeStartup = createdStartup;
    startup = createdStartup;
    void createdStartup.result.then((result) => {
      if (result === 'ready') attachReadyWorker(createdStartup);
    });
    return createdStartup;
  }

  return {
    preload() {
      if (startup || unavailable) return;
      ensureStartup();
    },
    reset() {
      retireWorker('stale');
    },
    verify(source, digest) {
      if (unavailable) return Promise.resolve(createUnavailableResult());
      if (
        !isEffectRuntimeImmutableId(digest) ||
        source.length > ANIMATION_TEMPLATE_LIMITS.jsonBytes
      ) {
        return Promise.resolve({ code: 'inputRejected', ok: false });
      }
      for (const entry of pending.values()) {
        if (entry.digest !== digest || entry.source !== source) continue;
        // A shared check has one deadline and one caller that reports startup failure.
        return entry.result.then((result) =>
          !result.ok && result.startupFailureCode ? { code: result.code, ok: false } : result
        );
      }
      if (pending.size >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth) {
        return Promise.resolve({ code: 'queueDepthExceeded', ok: false });
      }
      const activeStartup = ensureStartup();
      if (!activeStartup) return Promise.resolve(createUnavailableResult());
      const { promise, resolve } = Promise.withResolvers<EffectRuntimeDocumentVerificationResult>();
      const job = ++nextJob;
      pending.set(job, {
        deadline: 0,
        digest,
        dispatched: false,
        job,
        result: promise,
        resolve,
        source,
        timer: undefined,
      });
      if (activeStartup.ready) attachReadyWorker(activeStartup);
      return promise;
    },
  };
}
