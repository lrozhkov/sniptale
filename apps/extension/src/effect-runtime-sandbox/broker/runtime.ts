import {
  closeEffectRuntimeGpuPlanResources,
  EFFECT_RUNTIME_RESOURCE_LIMITS,
} from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { collectEffectRuntimeResultBitmaps } from '../../contracts/effect-runtime/retry-inputs';
import {
  createEffectRuntimeFailure,
  hasExactKeys,
  isRecord,
} from '../../contracts/effect-runtime/identity';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import {
  EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL,
  EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION,
  EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_RUN_MODEL,
  isEffectRuntimeModelRequestKind,
  type EffectRuntimeCommandResult,
} from '../../contracts/effect-runtime/types';
import type { EffectRuntimeBrokerSession } from './session';

interface SandboxMessageEvent {
  data: unknown;
  ports: readonly MessagePort[];
  source: MessageEventSource | null;
}

export interface EffectRuntimeSandboxWindow {
  readonly parent: MessageEventSource | null;
  addEventListener(type: 'message', listener: (event: SandboxMessageEvent) => void): void;
}

export function attachEffectRuntimeSandbox(
  targetWindow: EffectRuntimeSandboxWindow,
  session: EffectRuntimeBrokerSession,
  connectionNonce: string
): void {
  let connected = false;
  targetWindow.addEventListener('message', (event) => {
    const isConnect =
      isRecord(event.data) &&
      hasExactKeys(event.data, ['connectionNonce', 'type']) &&
      event.data['connectionNonce'] === connectionNonce &&
      event.data['type'] === EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE;
    if (!isConnect || connected || event.ports.length !== 1) {
      for (const port of event.ports) port.close();
      return;
    }
    connected = true;
    attachControlPort(event.ports[0]!, session, connectionNonce);
  });
}

function attachControlPort(
  controlPort: MessagePort,
  session: EffectRuntimeBrokerSession,
  connectionNonce: string
): void {
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    controlPort.onmessage = null;
    controlPort.onmessageerror = null;
    controlPort.close();
  };
  controlPort.onmessage = (event) => {
    const valid =
      isRecord(event.data) &&
      hasExactKeys(event.data, ['request', 'type']) &&
      event.data['type'] === EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE &&
      event.ports.length === 1;
    if (!valid) {
      closeEffectRuntimeBitmaps(event.data);
      for (const port of event.ports) port.close();
      return;
    }
    executeRequest(event.ports[0]!, event.data['request'], session);
  };
  controlPort.onmessageerror = close;
  controlPort.start();
  try {
    controlPort.postMessage({
      connectionNonce,
      type: EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
    });
  } catch {
    close();
  }
}

function executeRequest(
  port: MessagePort,
  request: unknown,
  session: EffectRuntimeBrokerSession
): void {
  const model =
    isRecord(request) && isEffectRuntimeModelRequestKind(request['kind'])
      ? bindModelAdmission(port)
      : undefined;
  const settle = (result: EffectRuntimeCommandResult) => {
    model?.dispose();
    postResult(port, result);
    port.close();
  };
  const result = model ? session.execute(request, model) : session.execute(request);
  void result.then(settle, () => settle(createEffectRuntimeFailure(request, 'crashed')));
}

function bindModelAdmission(port: MessagePort) {
  const interest = new AbortController();
  const decision = Promise.withResolvers<boolean>();
  let awaitingDecision = false;
  let asked = false;
  const cancel = () => {
    interest.abort();
    decision.resolve(false);
  };
  port.onmessage = (event: MessageEvent<unknown>) => {
    if (event.ports.length === 0 && event.data === EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL) {
      cancel();
    } else if (
      awaitingDecision &&
      !interest.signal.aborted &&
      event.ports.length === 0 &&
      event.data === EFFECT_RUNTIME_SANDBOX_RUN_MODEL
    ) {
      awaitingDecision = false;
      decision.resolve(true);
    } else {
      closeEffectRuntimeBitmaps(event.data);
      for (const extra of event.ports) extra.close();
    }
  };
  port.start();
  return {
    signal: interest.signal,
    async authorize() {
      if (asked || interest.signal.aborted) return false;
      asked = true;
      awaitingDecision = true;
      const deadline = setTimeout(cancel, EFFECT_RUNTIME_RESOURCE_LIMITS.sandboxRequestTimeoutMs);
      try {
        port.postMessage(EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION);
        return await decision.promise;
      } catch {
        return false;
      } finally {
        awaitingDecision = false;
        clearTimeout(deadline);
      }
    },
    dispose() {
      cancel();
      port.onmessage = null;
    },
  };
}

function postResult(port: MessagePort, result: EffectRuntimeCommandResult): void {
  try {
    port.postMessage(result, collectEffectRuntimeResultBitmaps(result));
  } catch {
    if (result.kind === 'gpu-plan') closeEffectRuntimeGpuPlanResources(result);
    else closeEffectRuntimeBitmaps(result);
  }
}
