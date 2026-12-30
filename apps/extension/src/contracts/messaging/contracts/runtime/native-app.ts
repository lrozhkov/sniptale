import type {
  NativeRenderMessage,
  NativeRenderResponse,
  ServerMessage,
  ServerResponse,
} from '../../../native-app/render';
import { z } from 'zod';
import { renderHttpsOriginSchema } from '@sniptale/runtime-contracts/video/render-server';
import {
  renderOfferSchema,
  renderReceiptSchema,
  sizeProbeSchema,
  sizeMp4PlanSchema,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { isNativeAppIdentity, isRecordingSetOffer } from '../../../native-app/parser-platform';
import { isControllerLease } from '../../../native-app/parser-status';
// policyStateIds: [] - runtime native-app contract guards use static enum tables only.
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  createGuardParser,
  type MessageContractRegistry,
} from '@sniptale/runtime-contracts/messaging/parsers/utils';
import type { RuntimeRequestByType, RuntimeResponseByType } from '../runtime-message/index';
import {
  isBoolean,
  createMessageGuard,
  createRuntimeResponseGuard,
  isNumber,
  isRecord,
  isString,
} from '../../validators/index';
import {
  isNativeEffectiveSettings,
  isNativeSettingsWarnings,
} from '../../../native-app/parser-settings';

type PartialRuntimeRegistry = Partial<
  MessageContractRegistry<RuntimeRequestByType, RuntimeResponseByType>
>;

const nativeAppOperations = new Set(['reconnect', 'trust-client', 'forget-client']);
const connectionStates = new Set([
  'reconnecting',
  'trust-required',
  'selection-required',
  'not-connected',
  'connecting',
  'connected',
  'policy-denied',
  'missing-host',
  'incompatible-protocol',
  'incompatible-settings',
  'app-upgrade-required',
  'extension-upgrade-required',
  'controlled-by-other-profile',
  'repair-required',
  'error',
]);

function isNativeAppOperation(value: unknown): boolean {
  return isString(value) && nativeAppOperations.has(value);
}

function isNativePlatform(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['kind']) &&
    isString(value['version']) &&
    isString(value['arch'])
  );
}

function isNativeInstall(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNativePlatform(value['platform']) &&
    isString(value['appVersion']) &&
    isNumber(value['appCacheSchemaVersion']) &&
    isString(value['installerVersion']) &&
    isString(value['nativeHostManifestVersion']) &&
    isString(value['updateChannel']) &&
    isBoolean(value['signedBinary']) &&
    isBoolean(value['rollbackProtected']) &&
    isRecord(value['autostart']) &&
    isBoolean(value['autostart']['supported']) &&
    isBoolean(value['autostart']['enabled']) &&
    isString(value['autostart']['method']) &&
    isString(value['packageIntegrity'])
  );
}

function isNativeAppError(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['code']) &&
    (value['message'] === undefined || isString(value['message'])) &&
    isBoolean(value['recoverable'])
  );
}

function isNativeRecordingStatus(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['recordingId']) &&
    isString(value['status']) &&
    isNumber(value['durationMs'])
  );
}

function isNativeAppStatus(value: unknown): boolean {
  return (
    isRecord(value) &&
    isBoolean(value['connectedBrowser']) &&
    (value['recording'] === null || isNativeRecordingStatus(value['recording'])) &&
    (value['lastError'] === null || isNativeAppError(value['lastError'])) &&
    (value['settingsRevision'] === null || isString(value['settingsRevision'])) &&
    isNativeInstall(value['install'])
  );
}

function isNativeCapabilities(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['recordingSets'] === undefined || isRecordingSetOffer(value['recordingSets'])) &&
    (value['renderJobs'] === undefined ||
      renderOfferSchema.safeParse(value['renderJobs']).success) &&
    isRecord(value['capture']) &&
    Array.isArray(value['capture']['screenshotModes']) &&
    Array.isArray(value['capture']['videoModes']) &&
    isBoolean(value['capture']['supportsFreezeRegionSelection']) &&
    isRecord(value['codecs']) &&
    Array.isArray(value['codecs']['containers']) &&
    Array.isArray(value['codecs']['video']) &&
    Array.isArray(value['codecs']['audio']) &&
    isBoolean(value['codecs']['hardwareEncoderAvailable']) &&
    Array.isArray(value['codecs']['unavailableReasons']) &&
    isRecord(value['audio']) &&
    Array.isArray(value['audio']['microphoneDevices']) &&
    isBoolean(value['audio']['supportsMicrophone']) &&
    isBoolean(value['audio']['supportsSystemAudio']) &&
    isBoolean(value['audio']['supportsMixedAudio']) &&
    Array.isArray(value['audio']['unavailableReasons']) &&
    isRecord(value['limits']) &&
    isNumber(value['limits']['maxChunkBytes']) &&
    isNumber(value['limits']['maxRecordingBytes']) &&
    isNumber(value['limits']['maxScreenshotBytes']) &&
    isNumber(value['limits']['maxFps']) &&
    isNumber(value['limits']['maxWidth']) &&
    isNumber(value['limits']['maxHeight'])
  );
}

function isNativeTrayActions(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['revision']) &&
    Array.isArray(value['actions']) &&
    (value['shortcutPriority'] === undefined ||
      isNativeTrayShortcutPriority(value['shortcutPriority'])) &&
    value['actions'].every(
      (action) =>
        isRecord(action) &&
        isBoolean(action['enabled']) &&
        isString(action['id']) &&
        isString(action['kind']) &&
        isString(action['label'])
    )
  );
}

function isNativeTrayShortcutPriority(value: unknown): boolean {
  return (
    isRecord(value) &&
    value['when'] === 'browser-active' &&
    value['winner'] === 'extension' &&
    Array.isArray(value['shortcutLabels']) &&
    value['shortcutLabels'].every((item) => isString(item) && item.length <= 40)
  );
}

function isNativeRuntimeStatus(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['appIdentity'] === null || isNativeAppIdentity(value['appIdentity'])) &&
    (value['appStatus'] === null || isNativeAppStatus(value['appStatus'])) &&
    (value['capabilities'] === null || isNativeCapabilities(value['capabilities'])) &&
    isString(value['connectionState']) &&
    connectionStates.has(value['connectionState']) &&
    (value['controllerLease'] === null ||
      (isRecord(value['controllerLease']) && isControllerLease(value['controllerLease']))) &&
    (value['effectiveSettings'] === null ||
      isNativeEffectiveSettings(value['effectiveSettings'])) &&
    (value['error'] === null || isNativeAppError(value['error'])) &&
    isString(value['hostName']) &&
    (value['install'] === null || isNativeInstall(value['install'])) &&
    (value['lastHeartbeatAt'] === null || isNumber(value['lastHeartbeatAt'])) &&
    (value['platform'] === null || isNativePlatform(value['platform'])) &&
    (value['settingsRevision'] === null || isString(value['settingsRevision'])) &&
    (value['trayActions'] === null || isNativeTrayActions(value['trayActions'])) &&
    isNativeSettingsWarnings(value['warnings'])
  );
}

const uuid = z.uuidv4().lowercase();
const inspect = z.strictObject({ op: z.enum(['check', 'inspect', 'resume']) });
const start = z.strictObject({
  op: z.literal('start'),
  target: z.strictObject({
    aggregateId: z.string().min(1).max(256),
    generation: uuid,
    revision: z.int().nonnegative(),
  }),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const manage = z.strictObject({ op: z.enum(['retry', 'cancel', 'forget']), key: uuid });
const confirm = z.strictObject({
  op: z.literal('confirm'),
  key: uuid,
  token: uuid,
  accepted: z.boolean(),
});
const renderRequest: z.ZodType<NativeRenderMessage> = z.strictObject({
  type: z.literal(MessageType.NATIVE_APP_RENDER),
  requestId: uuid,
  action: z.discriminatedUnion('op', [inspect, start, manage, confirm]),
});

const port = z.int().min(1024).max(65535);
const serverRequest: z.ZodType<ServerMessage> = z.strictObject({
  type: z.literal(MessageType.RENDER_SERVER),
  requestId: uuid,
  action: z.union([
    z.strictObject({ op: z.enum(['connection', 'probe']) }),
    z.strictObject({ op: z.literal('pair'), port }),
    z.strictObject({ op: z.literal('pair'), httpsOrigin: renderHttpsOriginSchema }),
    z.strictObject({ op: z.enum(['approve', 'decline', 'revoke']), binding: uuid }),
    z.strictObject({
      op: z.literal('render'),
      action: z.discriminatedUnion('op', [
        inspect,
        z.strictObject({ op: z.literal('probe-mp4'), binding: uuid }),
        z.strictObject({
          op: z.literal('probe-size'),
          binding: uuid,
          target: start.shape.target,
          size: sizeProbeSchema,
        }),
        start
          .extend({
            fps: z.literal([10, 30]),
            binding: uuid,
            mp4: z.literal(true).exactOptional(),
            size: sizeProbeSchema.exactOptional(),
          })
          .refine((value) => !value.size || value.fps === 30)
          .refine((value) => !value.mp4 || value.fps === 10),
        manage,
        confirm,
      ]),
    }),
  ]),
});

const renderView = z
  .strictObject({
    phase: z.enum([
      'preparing',
      'running',
      'verifying',
      'cancelled',
      'expired',
      'failed',
      'saved',
      'paused',
    ]),
    key: uuid,
    progress: z.int().min(0).max(1000),
    canCancel: z.literal(true).exactOptional(),
    outputId: uuid.exactOptional(),
    delivery: z
      .strictObject({
        token: uuid,
        assetId: uuid,
        receipt: renderReceiptSchema,
        fps: z.literal([10, 30]).exactOptional(),
        size: sizeMp4PlanSchema.exactOptional(),
        source: z
          .strictObject({
            assetId: uuid,
            bytes: z
              .int()
              .positive()
              .max(16 * 1024 * 1024),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .exactOptional(),
      })
      .exactOptional(),
  })
  .refine((value) => !value.canCancel || value.phase === 'paused')
  .refine((value) => !value.delivery || value.phase === 'verifying')
  .refine((value) => (value.phase === 'saved') === (value.outputId !== undefined));

const renderResponse: z.ZodType<NativeRenderResponse> = z.discriminatedUnion('success', [
  z.strictObject({
    success: z.literal(true),
    offer: renderOfferSchema.exactOptional(),
    view: renderView.exactOptional(),
  }),
  z.strictObject({
    success: z.literal(false),
    error: z.enum([
      'denied',
      'unsupported',
      'stale',
      'failed',
      'busy',
      'integrity',
      'offline',
      'cancelled',
      'expired',
    ]),
  }),
]);

export function isNativeRenderMessage(value: unknown): value is NativeRenderMessage {
  return (
    isRecord(value) &&
    value['type'] === MessageType.NATIVE_APP_RENDER &&
    renderRequest.safeParse(value).success
  );
}

const serverResponse: z.ZodType<ServerResponse> = z.union([
  renderResponse.refine(
    (value) =>
      !value.success ||
      !value.view?.delivery ||
      (value.view.delivery.receipt.container === 'webm' &&
        !!value.view.delivery.fps &&
        !value.view.delivery.size &&
        !value.view.delivery.source) ||
      (value.view.delivery.receipt.container === 'mp4' &&
        !!value.view.delivery.source &&
        !value.view.delivery.receipt.audioReencoded &&
        (value.view.delivery.size
          ? value.view.delivery.fps === value.view.delivery.size.fps.numerator &&
            value.view.delivery.receipt.width === value.view.delivery.size.width &&
            value.view.delivery.receipt.height === value.view.delivery.size.height &&
            value.view.delivery.receipt.durationUs === value.view.delivery.size.durationUs &&
            value.view.delivery.receipt.video === 'avc' &&
            value.view.delivery.receipt.audio === 'aac' &&
            value.view.delivery.receipt.videoReencoded
          : value.view.delivery.fps === 10))
  ),
  z.strictObject({ success: z.literal(true), sizeUntil: z.int().positive() }),
  z.strictObject({ success: z.literal(true), mp4Until: z.int().positive() }),
  z.strictObject({
    success: z.literal(true),
    connection: z.discriminatedUnion('state', [
      z.strictObject({ state: z.literal('unconfigured') }),
      z.strictObject({
        state: z.literal('pairing'),
        port,
        httpsOrigin: renderHttpsOriginSchema.exactOptional(),
        binding: uuid,
        comparison: z.string().regex(/^[A-F0-9]{16}$/),
        expiresAt: z.int().positive(),
      }),
      z.strictObject({
        state: z.enum(['configured', 'connected', 'offline', 'denied', 'unsupported']),
        port,
        httpsOrigin: renderHttpsOriginSchema.exactOptional(),
        binding: uuid,
      }),
    ]),
  }),
]);

export function isServerMessage(value: unknown): value is ServerMessage {
  return (
    isRecord(value) &&
    value['type'] === MessageType.RENDER_SERVER &&
    serverRequest.safeParse(value).success
  );
}

export const runtimeNativeAppMessageContracts = {
  [MessageType.RENDER_SERVER]: {
    parseRequest: createGuardParser('runtime RENDER_SERVER message', isServerMessage),
    parseResponse: createGuardParser(
      'runtime RENDER_SERVER response',
      (value): value is ServerResponse => serverResponse.safeParse(value).success
    ),
  },
  [MessageType.NATIVE_APP_RENDER]: {
    parseRequest: createGuardParser('runtime NATIVE_APP_RENDER message', isNativeRenderMessage),
    parseResponse: createGuardParser(
      'runtime NATIVE_APP_RENDER response',
      (value): value is NativeRenderResponse => {
        const result = renderResponse.safeParse(value);
        return (
          result.success &&
          (!result.data.success ||
            !result.data.view?.delivery ||
            (result.data.view.delivery.receipt.container === 'mp4' &&
              !result.data.view.delivery.size &&
              !result.data.view.delivery.fps &&
              !result.data.view.delivery.source))
        );
      }
    ),
  },
  [MessageType.NATIVE_APP_QUERY]: {
    parseRequest: createGuardParser(
      'runtime NATIVE_APP_QUERY message',
      createMessageGuard({
        type: MessageType.NATIVE_APP_QUERY,
        required: { requestId: isString },
      })
    ),
    parseResponse: createGuardParser(
      'runtime NATIVE_APP_QUERY response',
      createRuntimeResponseGuard({
        optional: { status: isNativeRuntimeStatus },
      })
    ),
  },
  [MessageType.NATIVE_APP_MUTATION]: {
    parseRequest: createGuardParser(
      'runtime NATIVE_APP_MUTATION message',
      createMessageGuard({
        type: MessageType.NATIVE_APP_MUTATION,
        required: { operation: isNativeAppOperation, requestId: isString },
        optional: { clientId: (value) => isString(value) && /^[a-f0-9]{64}$/.test(value) },
      })
    ),
    parseResponse: createGuardParser(
      'runtime NATIVE_APP_MUTATION response',
      createRuntimeResponseGuard({
        optional: { status: isNativeRuntimeStatus },
      })
    ),
  },
} satisfies PartialRuntimeRegistry;
