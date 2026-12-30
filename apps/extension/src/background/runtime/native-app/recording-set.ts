import type {
  AppControllerLeaseMessage,
  AppHelloMessage,
  NativeControllerIdentity,
} from '../../../contracts/native-app';
import type {
  NativeRecordingSetInboundMessage,
  NativeRecordingSetOutboundMessage,
} from '../../../contracts/native-app/recording-set-message-types';
import {
  acquireNativeIngestionPermit,
  observeNativeIngestionAuthority,
} from '../../capture/native-app/lifecycle-gate';
import { createSetReceiver } from '../../capture/native-app/recording-set';
import {
  NATIVE_CURSOR_TRAJECTORY_ENABLED,
  NATIVE_RECORDING_EVENTS_ENABLED,
  supportsNativeRecordingHistory,
} from './outbound';
import { hasNativeMessagingPermission } from './permission-lifecycle';

interface Session {
  hello: AppHelloMessage;
  hostName: string;
  acquired: NativeControllerIdentity;
  lease(): AppControllerLeaseMessage | null;
  trusted(): Promise<boolean>;
  post(message: NativeRecordingSetOutboundMessage): void;
}

/** A session belongs to one advertising port and the controller acquired on that port. */
export function createRecordingSetSession(options: Session) {
  const { hello, acquired, hostName } = options;
  const initial = options.lease();
  const authority = observeNativeIngestionAuthority();
  if (
    !initial ||
    !authority ||
    !hello.capabilities.recordingSets ||
    hello.platform.kind !== 'windows' ||
    hello.install.platform.kind !== 'windows'
  )
    return null;
  const { controllerLeaseId } = initial;
  const { extensionId, browserFamily, profileKey, connectionId } = acquired;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, authority]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiresAt = 0;
  const close = () => controller.abort();
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  function refresh() {
    const current = options.lease();
    const target = current?.controller;
    if (
      signal.aborted ||
      current?.controllerLeaseId !== controllerLeaseId ||
      current.status !== 'granted' ||
      current.selectionStatus !== 'selected' ||
      current.expiresAtEpochMs <= Date.now() ||
      target?.extensionId !== extensionId ||
      target.browserFamily !== browserFamily ||
      target.profileKey !== profileKey ||
      target.connectionId !== connectionId
    ) {
      close();
      return false;
    }
    if (expiresAt !== current.expiresAtEpochMs) {
      expiresAt = current.expiresAtEpochMs;
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          expiresAt = 0;
          refresh();
        },
        Math.min(2_147_483_647, expiresAt - Date.now())
      );
    }
    return true;
  }
  if (!refresh()) return null;

  const assertCurrent = () => {
    if (!refresh()) throw new Error('Inactive recording set recipient.');
  };
  async function verify() {
    assertCurrent();
    if (!(await hasNativeMessagingPermission()) || !(await options.trusted())) close();
    assertCurrent();
  }
  const receiver = createSetReceiver({
    recipient: {
      hostName,
      clientId: hello.appIdentity.clientId,
      extensionId,
      browserFamily,
      profileKey,
    },
    limits: hello.capabilities.limits,
    historyEnabled: (kind) =>
      (kind === 'cursor' ? NATIVE_CURSOR_TRAJECTORY_ENABLED : NATIVE_RECORDING_EVENTS_ENABLED) &&
      supportsNativeRecordingHistory(hello.capabilities, kind),
    permit: { signal, assertCurrent, verify },
    post: options.post,
  });
  function receive(message: NativeRecordingSetInboundMessage) {
    if (message.controllerLeaseId !== controllerLeaseId || !refresh()) return;
    const release = acquireNativeIngestionPermit();
    if (!release) return;
    void receiver(message).catch(close).finally(release);
  }
  return { receive, refresh, close };
}
