import {
  isVectorCatalogTrace,
  sanitizeVectorCatalogTracePayload,
  VECTOR_CATALOG_TRACE_FAILURE_CODE,
} from './vector-catalog-payload';
import {
  isQuickActionAppearanceTraceMessageType,
  sanitizeQuickActionAppearanceTracePayload,
  QUICK_ACTION_APPEARANCE_TRACE_FAILURE_CODE,
} from './quick-action-appearance-payload';
import { getActiveTraceObserver } from './runtime';
import type { TraceConfig, TraceContext, TraceEvent, TraceMessageEvent } from './types';
import { sanitizeLlmTracePayload } from './llm-payload';
import { sanitizeRuntimeBlobTracePayload } from './runtime-blob-payload';
import { sanitizeSettingsTransferTracePayload } from './settings-transfer-payload';
import { sanitizeTraceErrorText } from './utils';
import {
  isVoiceInputTraceMessageType,
  sanitizeVoiceInputTracePayload,
  VOICE_INPUT_TRACE_FAILURE_CODE,
} from './voice-input-payload';

const trimStaleTimestamps = (map: Map<string, number>): void => {
  if (map.size <= 100) return;
  const excess = map.size - 50;
  const keys = Array.from(map.keys()).slice(0, excess);
  keys.forEach((key) => map.delete(key));
};

function isObjectLike(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

const createMessageEvent = (
  dir: TraceMessageEvent['dir'],
  payload: unknown,
  params: {
    config: TraceConfig;
    context: TraceContext;
    type: string;
    target: TraceMessageEvent['to'];
    correlationId?: string;
    duration?: number;
    error?: string;
  }
): TraceMessageEvent => {
  return {
    kind: 'msg',
    ts: new Date().toISOString(),
    id: params.correlationId ?? '',
    dir,
    from: params.context,
    to: params.target,
    type: params.type,
    ...(payload === undefined ? {} : { payload }),
    ...(params.duration === undefined ? {} : { duration: params.duration }),
    ...(params.error === undefined ? {} : { error: params.error }),
  };
};

type SendTracker = {
  correlationId: string;
  target: TraceMessageEvent['to'];
  context: TraceContext;
  config: TraceConfig;
  sanitizeValue: (value: unknown, config: TraceConfig) => unknown;
  sendEvent: (event: TraceEvent) => void;
  messageType?: string;
  sendTimestamps: Map<string, number>;
};

export function beginSendTrace(
  message: unknown,
  serializedPayload: unknown,
  target: TraceMessageEvent['to']
): SendTracker | null {
  const observer = getActiveTraceObserver();
  if (!observer) {
    return null;
  }

  const { config, context, sanitizeValue, sendEvent, generateCorrelationId, sendTimestamps } =
    observer;
  if (!config.enabled) return null;

  const messageType = extractMessageType(message);
  if (!messageType) return null;

  const correlationId = generateCorrelationId();
  sendTimestamps.set(correlationId, Date.now());
  trimStaleTimestamps(sendTimestamps);

  const sanitizedPayload = sanitizeValue(
    sanitizeMessageTracePayload(messageType, serializedPayload),
    config
  );

  sendEvent(
    createMessageEvent('send', sanitizedPayload, {
      config,
      context,
      type: messageType,
      target,
      correlationId,
    })
  );

  return {
    correlationId,
    target,
    context,
    config,
    sanitizeValue,
    sendEvent,
    messageType,
    sendTimestamps,
  };
}

export function recordMessageResponse(response: unknown, tracker: SendTracker | null): void {
  if (!tracker || !tracker.messageType) return;

  const { correlationId, config, context, target, sanitizeValue, sendEvent, messageType } = tracker;
  const start = tracker.sendTimestamps.get(correlationId);
  tracker.sendTimestamps.delete(correlationId);

  const sanitizedPayload = sanitizeValue(
    sanitizeMessageTracePayload(messageType, response),
    config
  );

  sendEvent(
    createMessageEvent('recv', sanitizedPayload, {
      config,
      context,
      type: `${messageType}_RESPONSE`,
      target,
      correlationId,
      ...(start ? { duration: Date.now() - start } : {}),
    })
  );
}

export function recordMessageFailure(error: unknown, tracker: SendTracker | null): void {
  if (!tracker || !tracker.messageType) {
    return;
  }

  const { correlationId, config, context, target, sanitizeValue, sendEvent, messageType } = tracker;
  const start = tracker.sendTimestamps.get(correlationId);
  tracker.sendTimestamps.delete(correlationId);
  const isVoiceInputFailure = isVoiceInputTraceMessageType(messageType);
  const failureCode = isVectorCatalogTrace(messageType)
    ? VECTOR_CATALOG_TRACE_FAILURE_CODE
    : isSyncProductTrace(messageType)
      ? 'sync-product-failed'
      : isVoiceInputFailure
        ? VOICE_INPUT_TRACE_FAILURE_CODE
        : isQuickActionAppearanceTraceMessageType(messageType)
          ? QUICK_ACTION_APPEARANCE_TRACE_FAILURE_CODE
          : undefined;
  const traceError = failureCode ?? sanitizeTraceErrorText(error, config);

  const sanitizedPayload = sanitizeValue(
    sanitizeMessageTracePayload(messageType, {
      error: failureCode ?? String(error),
    }),
    config
  );

  sendEvent(
    createMessageEvent('recv', sanitizedPayload, {
      config,
      context,
      type: `${messageType}_RESPONSE`,
      target,
      correlationId,
      ...(start ? { duration: Date.now() - start } : {}),
      error: traceError,
    })
  );
}

function extractMessageType(message: unknown): string | undefined {
  if (isObjectLike(message) && 'type' in message) {
    return String(Object.getOwnPropertyDescriptor(message, 'type')?.value ?? '');
  }
  return undefined;
}

function isSyncProductTrace(messageType: string): boolean {
  return (
    messageType === 'SYNC_PRODUCT_COMMAND' ||
    messageType === 'OFFSCREEN_SYNC_PRODUCT_COMMAND' ||
    messageType === 'OFFSCREEN_SYNC_WORKSPACE_START' ||
    messageType === 'OFFSCREEN_SYNC_START' ||
    messageType === 'OFFSCREEN_SYNC_INSPECT' ||
    messageType === 'OFFSCREEN_SYNC_STOP' ||
    messageType === 'SYNC_WORKSPACE_ORIGIN_PERMISSION' ||
    messageType === 'SYNC_CONNECTION_ORIGIN_PERMISSION' ||
    messageType === 'SYNC_CONNECTION_CREDENTIAL'
  );
}

function sanitizeMessageTracePayload(messageType: string, payload: unknown): unknown {
  if (isVectorCatalogTrace(messageType))
    return sanitizeVectorCatalogTracePayload(messageType, payload);
  if (isSyncProductTrace(messageType)) return { code: 'sync-product-payload-omitted' };
  return sanitizeSettingsTransferTracePayload(
    messageType,
    sanitizeRuntimeBlobTracePayload(
      sanitizeQuickActionAppearanceTracePayload(
        messageType,
        sanitizeLlmTracePayload(messageType, sanitizeVoiceInputTracePayload(messageType, payload))
      )
    )
  );
}

export function serializeMessagePayload(tabId: number, message: unknown): Record<string, unknown> {
  if (!isObjectLike(message)) {
    return { tabId, value: message };
  }

  return Object.assign({ tabId }, message);
}
