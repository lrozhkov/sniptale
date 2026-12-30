import type { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type {
  RenderOffer,
  RenderReceipt,
  SizeMp4Plan,
  SizeProbe,
} from '@sniptale/runtime-contracts/video/render-jobs';

import { renderHttpsOriginSchema } from '@sniptale/runtime-contracts/video/render-server';

export const RENDER_ORIGIN_PERMISSION = 'http://127.0.0.1/*';

/** Chrome grants host access. The paired transport additionally checks the exact port. */
export function renderServerPermission(httpsOrigin?: string) {
  if (httpsOrigin === undefined) return RENDER_ORIGIN_PERMISSION;
  return 'https://' + new URL(renderHttpsOriginSchema.parse(httpsOrigin)).hostname + '/*';
}

/** The background reads the applied revision and derives its own rendering inputs. */
export type DesktopTarget = { aggregateId: string; generation: string; revision: number };

export type NativeRenderAction =
  | { op: 'check' | 'inspect' | 'resume' }
  | { op: 'start'; target: DesktopTarget; sha256: string }
  | { op: 'retry' | 'cancel' | 'forget'; key: string }
  | { op: 'confirm'; key: string; token: string; accepted: boolean };

export type NativeRenderMessage = {
  type: typeof MessageType.NATIVE_APP_RENDER;
  requestId: string;
  action: NativeRenderAction;
};

/** Gallery verifies a staged asset without gaining access to the Desktop transport. */
export type NativeRenderView = {
  phase:
    | 'preparing'
    | 'running'
    | 'verifying'
    | 'cancelled'
    | 'expired'
    | 'failed'
    | 'saved'
    | 'paused';
  key: string;
  progress: number;
  canCancel?: true;
  outputId?: string;
  delivery?: {
    token: string;
    assetId: string;
    receipt: RenderReceipt;
    fps?: number;
    size?: SizeMp4Plan;
    source?: { assetId: string; bytes: number; sha256: string };
  };
};

export type NativeRenderResponse =
  | { success: true; offer?: RenderOffer; view?: NativeRenderView }
  | {
      success: false;
      error:
        | 'denied'
        | 'unsupported'
        | 'stale'
        | 'failed'
        | 'busy'
        | 'integrity'
        | 'offline'
        | 'cancelled'
        | 'expired';
    };

/** A server start must name the exact connection checked in this export dialog. */
export type ServerRenderAction =
  | Exclude<NativeRenderAction, { op: 'start' }>
  | (Extract<NativeRenderAction, { op: 'start' }> & {
      fps: 10 | 30;
      binding: string;
      mp4?: true;
      size?: SizeProbe;
    });

export type ServerAction =
  | { op: 'connection' | 'probe' }
  | { op: 'pair'; port: number }
  | { op: 'pair'; httpsOrigin: string }
  | { op: 'approve' | 'decline' | 'revoke'; binding: string }
  | {
      op: 'render';
      action:
        | ServerRenderAction
        | { op: 'probe-mp4'; binding: string }
        | { op: 'probe-size'; binding: string; target: DesktopTarget; size: SizeProbe };
    };

export type ServerMessage = {
  type: typeof MessageType.RENDER_SERVER;
  requestId: string;
  action: ServerAction;
};

export type ServerConnection =
  | { state: 'unconfigured' }
  | {
      state: 'pairing';
      port: number;
      httpsOrigin?: string;
      binding: string;
      comparison: string;
      expiresAt: number;
    }
  | {
      state: 'configured' | 'connected' | 'offline' | 'denied' | 'unsupported';
      port: number;
      httpsOrigin?: string;
      binding: string;
    };

export type ServerResponse =
  | NativeRenderResponse
  | { success: true; mp4Until: number }
  | { success: true; sizeUntil: number }
  | { success: true; connection: ServerConnection };
