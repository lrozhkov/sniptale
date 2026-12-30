import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

import type { TranslationKey } from '../../../../platform/i18n';
import { createNativeAppRuntimeClient } from '../../../runtime/native-app-client';
import { settingsRuntimeMessagingTransport } from '../../../runtime/messaging';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import type {
  NativeAppRuntimeResponse,
  NativeAppRuntimeStatus,
} from '../../../../contracts/native-app/runtime';
import type { NativeRuntimeOperation } from './types';
import { normalizeNativeAppError } from './connection/error-copy';

type NativeAppSectionState = {
  error: string | null;
  observationError?: string | null;
  loading: boolean;
  permissionGranted: boolean | null;
  status: NativeAppRuntimeStatus | null;
};
type SetNativeAppSectionState = Dispatch<SetStateAction<NativeAppSectionState>>;
type RequestGuard = {
  isCurrent(): boolean;
};

const nativeAppRuntimeClient = createNativeAppRuntimeClient(settingsRuntimeMessagingTransport);

function createInitialState(): NativeAppSectionState {
  return {
    error: null,
    loading: true,
    permissionGranted: null,
    status: null,
  };
}

function getErrorMessage(error: unknown, fallbackKey: TranslationKey): string {
  return normalizeNativeAppError(error instanceof Error ? error.message : null, fallbackKey);
}

function applyRuntimeResponse(
  state: NativeAppSectionState,
  response: NativeAppRuntimeResponse
): NativeAppSectionState {
  return {
    ...state,
    error: response.success
      ? null
      : normalizeNativeAppError(response.error ?? null, 'settings.nativeApp.actionError'),
    loading: false,
    status: response.status ?? state.status,
  };
}

async function loadSectionState(): Promise<NativeAppSectionState> {
  const permissionGranted = await browserPermissions.contains({ permissions: ['nativeMessaging'] });
  if (!permissionGranted) {
    return {
      error: null,
      loading: false,
      permissionGranted: false,
      status: null,
    };
  }
  const runtime = await nativeAppRuntimeClient.query().catch(() => ({ success: false }) as const);
  return observeStatus(
    { ...createInitialState(), loading: false, permissionGranted: true },
    runtime
  );
}

function observeStatus(
  state: NativeAppSectionState,
  runtime: NativeAppRuntimeResponse
): NativeAppSectionState {
  return {
    ...state,
    observationError: runtime.success
      ? null
      : normalizeNativeAppError(runtime.error ?? null, 'settings.nativeApp.loadError'),
    status: runtime.status ?? state.status,
  };
}

async function requestNativeAppPermission(args: {
  guard: RequestGuard;
  setState: SetNativeAppSectionState;
}): Promise<void> {
  args.setState((current) => ({ ...current, error: null, loading: true }));
  let granted = false;
  try {
    granted = await browserPermissions.request({ permissions: ['nativeMessaging'] });
    if (!args.guard.isCurrent()) return;
    if (!granted) {
      args.setState((current) => ({
        ...current,
        error: translatePermissionError(),
        loading: false,
        permissionGranted: false,
      }));
      return;
    }
    const response = await nativeAppRuntimeClient.mutate('reconnect');
    if (!args.guard.isCurrent()) return;
    args.setState((current) =>
      applyRuntimeResponse({ ...current, permissionGranted: true }, response)
    );
  } catch (error) {
    if (!args.guard.isCurrent()) return;
    args.setState((current) => ({
      ...current,
      error: getErrorMessage(
        error,
        granted ? 'settings.nativeApp.actionError' : 'settings.nativeApp.permissionRequestError'
      ),
      loading: false,
      permissionGranted: granted,
    }));
  }
}

function translatePermissionError(): string {
  return getErrorMessage(null, 'settings.nativeApp.permissionDenied');
}

async function refreshSectionState(args: {
  guard: RequestGuard;
  setState: SetNativeAppSectionState;
}): Promise<void> {
  args.setState(createInitialState());
  try {
    const next = await loadSectionState();
    if (!args.guard.isCurrent()) {
      return;
    }
    args.setState(next);
  } catch (error) {
    if (!args.guard.isCurrent()) {
      return;
    }
    args.setState((current) => ({
      ...current,
      error: getErrorMessage(error, 'settings.nativeApp.loadError'),
      loading: false,
    }));
  }
}

async function runRuntimeAction(args: {
  guard: RequestGuard;
  operation: NativeRuntimeOperation;
  clientId?: string;
  setState: SetNativeAppSectionState;
}): Promise<void> {
  args.setState((current) => ({ ...current, loading: true, error: null, observationError: null }));
  try {
    const response = await nativeAppRuntimeClient.mutate(args.operation, args.clientId);
    if (!args.guard.isCurrent()) {
      return;
    }
    args.setState((current) => applyRuntimeResponse(current, response));
  } catch (error) {
    if (!args.guard.isCurrent()) {
      return;
    }
    args.setState((current) => ({
      ...current,
      loading: false,
      error: getErrorMessage(error, 'settings.nativeApp.actionError'),
    }));
  }
}

export function useNativeAppSectionController() {
  const [state, setState] = useState<NativeAppSectionState>(createInitialState);
  const requestGenerationRef = useRef(0);

  const createRequestGuard = useCallback((): RequestGuard => {
    requestGenerationRef.current += 1;
    const generation = requestGenerationRef.current;
    return {
      isCurrent: () => requestGenerationRef.current === generation,
    };
  }, []);

  useEffect(() => {
    void refreshSectionState({ guard: createRequestGuard(), setState });
  }, [createRequestGuard]);

  useEffect(() => {
    const refreshOnNativePermissionChange = (permissions: chrome.permissions.Permissions) => {
      if (permissions.permissions?.includes('nativeMessaging')) {
        void refreshSectionState({ guard: createRequestGuard(), setState });
      }
    };
    const unsubscribeAdded = browserPermissions.subscribeToAdded(refreshOnNativePermissionChange);
    const unsubscribeRemoved = browserPermissions.subscribeToRemoved(
      refreshOnNativePermissionChange
    );
    return () => {
      unsubscribeAdded();
      unsubscribeRemoved();
    };
  }, [createRequestGuard]);

  // A slow status query must not extend the selected profile's visible lifetime.
  const expiresAt = state.status?.controllerLease?.expiresAtEpochMs;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(
      () => setState((current) => ({ ...current })),
      Math.min(2_147_483_647, Math.max(0, expiresAt - Date.now()))
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);

  useEffect(() => {
    if (state.permissionGranted !== true || state.loading) return;
    let disposed = false;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      const generation = requestGenerationRef.current;
      try {
        const response = await nativeAppRuntimeClient.query();
        if (!disposed && generation === requestGenerationRef.current) {
          setState((current) => observeStatus(current, response));
        }
      } catch {
        // The next status request can recover from a transient runtime disconnect.
      } finally {
        polling = false;
      }
    }, 1000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [state.permissionGranted, state.loading]);

  return {
    error: state.error ?? state.observationError ?? null,
    retryLoad: () => refreshSectionState({ guard: createRequestGuard(), setState }),
    handleRuntimeAction: (operation: NativeRuntimeOperation, clientId?: string) =>
      runRuntimeAction({
        guard: createRequestGuard(),
        operation,
        setState,
        ...(clientId ? { clientId } : {}),
      }),
    loading: state.loading,
    permissionGranted: state.permissionGranted,
    requestPermission: () => requestNativeAppPermission({ guard: createRequestGuard(), setState }),
    status: state.status,
  };
}
