import { ANIMATION_TEMPLATE_LIMITS } from '@sniptale/runtime-contracts/animation-template';

import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import { hasExactKeys, isRecord } from '../../contracts/effect-runtime/identity';
import { isEffectRuntimeImmutableId } from '../../contracts/effect-runtime/immutable-refs';
import { EFFECT_RUNTIME_WORKER_READY } from '../../contracts/effect-runtime/types';
import { installEffectRuntimeSandboxGuards } from '../policy/guards';

const VERIFIER_REQUEST_TYPE = 'sniptale:effect-runtime:verifier-request';
const VERIFIER_RESPONSE_TYPE = 'sniptale:effect-runtime:verifier-response';
const VERIFIER_REQUEST_KEYS = ['digest', 'job', 'source', 'type'] as const;

interface VerifierRequest {
  digest: string;
  job: number;
  source: string;
}

function parseVerifierRequest(value: unknown): VerifierRequest | null {
  if (!isRecord(value) || !hasExactKeys(value, VERIFIER_REQUEST_KEYS)) return null;
  const type = value['type'];
  const job = value['job'];
  const digest = value['digest'];
  const source = value['source'];
  if (
    type !== VERIFIER_REQUEST_TYPE ||
    typeof job !== 'number' ||
    !Number.isSafeInteger(job) ||
    job <= 0 ||
    typeof source !== 'string' ||
    !isEffectRuntimeImmutableId(digest)
  ) {
    return null;
  }
  return { digest, job, source };
}

function postVerificationResult(job: number, digest: string, document: unknown): void {
  try {
    self.postMessage({ digest, document, job, type: VERIFIER_RESPONSE_TYPE }, { transfer: [] });
  } catch {
    // Ignore postMessage failures after worker teardown; broker deadline handles retirement.
  }
}

// Install sandbox guards synchronously before registering message handlers or announcing readiness.
installEffectRuntimeSandboxGuards(self);
self.onmessage = (event: MessageEvent<unknown>) => {
  if (event.origin !== '' || event.ports.length > 0) {
    for (const port of event.ports) port.close();
    closeEffectRuntimeBitmaps(event.data);
    return;
  }
  const request = parseVerifierRequest(event.data);
  if (!request) {
    closeEffectRuntimeBitmaps(event.data);
    return;
  }
  if (request.source.length > ANIMATION_TEMPLATE_LIMITS.jsonBytes) {
    postVerificationResult(request.job, request.digest, null);
    return;
  }
  void verifyRuntimeAnimationSource(request.source, request.digest).then(
    (document) => {
      postVerificationResult(request.job, request.digest, document);
    },
    () => {
      postVerificationResult(request.job, request.digest, null);
    }
  );
};
self.postMessage({ type: EFFECT_RUNTIME_WORKER_READY, initialized: true }, { transfer: [] });
