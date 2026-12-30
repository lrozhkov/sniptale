import { expect, it, vi } from 'vitest';

import {
  acquireNativeIngestionPermit,
  observeNativeIngestionAuthority,
} from '../../capture/native-app/lifecycle-gate';
import { PrivacyErasureUseCase } from './use-case';
import { createErasureRequest, createPorts, failed } from './use-case.test-support';

it('short-circuits before runtime and storage when native ingestion cannot be quiesced', async () => {
  const ports = createPorts();
  vi.mocked(ports.nativeIngestion.cleanup).mockResolvedValueOnce([
    failed('native-ingestion-runtime-state'),
  ]);

  const result = await new PrivacyErasureUseCase(ports).execute(createErasureRequest());

  expect(result.failedRequiredParticipantIds).toEqual(['native-ingestion-runtime-state']);
  expect(ports.runtime.cleanup).not.toHaveBeenCalled();
  expect(ports.storage.cleanup).not.toHaveBeenCalled();
});

it('uses a fixed failure code when native runtime quiescence throws', async () => {
  const ports = createPorts();
  vi.mocked(ports.nativeIngestion.cleanup).mockRejectedValueOnce(new Error('native secret'));

  const result = await new PrivacyErasureUseCase(ports).execute(createErasureRequest());

  expect(result.participants).toContainEqual(
    expect.objectContaining({
      error: 'native-ingestion-cleanup-failed',
      id: 'native-ingestion-runtime-state',
    })
  );
  expect(JSON.stringify(result)).not.toContain('native secret');
});

it('interrupts active render during erasure and refuses new leases until the reserve drains', async () => {
  const ports = createPorts();
  const signal = observeNativeIngestionAuthority();
  const permit = acquireNativeIngestionPermit();
  if (!signal || !permit) throw new Error('Missing native authority');
  let finishCleanup!: () => void;
  const cleanup = new Promise<void>((resolve) => {
    finishCleanup = resolve;
  });
  const blockedRead = new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const retirement = blockedRead.then(() => cleanup).finally(permit);
  const result = new PrivacyErasureUseCase(ports).execute(createErasureRequest());
  expect(signal.aborted).toBe(true);
  expect(observeNativeIngestionAuthority()).toBeNull();
  await blockedRead;
  expect(ports.nativeIngestion.cleanup).not.toHaveBeenCalled();
  expect(ports.storage.cleanup).not.toHaveBeenCalled();
  finishCleanup();
  await retirement;
  expect((await result).success).toBe(true);
  expect(ports.nativeIngestion.cleanup).toHaveBeenCalledBefore(vi.mocked(ports.storage.cleanup));
  expect(observeNativeIngestionAuthority()?.aborted).toBe(false);
});
