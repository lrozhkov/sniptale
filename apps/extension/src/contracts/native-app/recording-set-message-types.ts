import type {
  NativeHistoryInboundMessage,
  NativeHistoryOutboundMessage,
} from './attachment-message-types';
import type { NativeRejectReason } from '@sniptale/runtime-contracts/native-app/status-types';

interface SetIdentity {
  protocolVersion: 2;
  controllerLeaseId: string;
  deliveryId: string;
  revision: 1;
  manifestSha256: string;
}

interface SetMemberReceipt {
  key: string;
  totalBytes: number;
  sha256: string;
}

type AcceptedSet = SetIdentity & { acceptId: string };
type PendingSet = SetIdentity & { acceptId: string | null };

export type NativeRecordingSetInboundMessage =
  | (PendingSet & { type: 'app.recording.set.offer'; manifestJson: string })
  | (PendingSet & { type: 'app.recording.set.withdraw' })
  | (AcceptedSet & {
      type: 'app.recording.set.chunk';
      key: string;
      requestId: string;
      chunkIndex: number;
      chunkByteOffset: number;
      chunkRawBytes: number;
      chunkSha256: string;
      base64: string;
    })
  | (AcceptedSet & {
      type: 'app.recording.set.history';
      key: string;
      message: NativeHistoryInboundMessage;
    });

export type NativeRecordingSetOutboundMessage =
  | (AcceptedSet & {
      type: 'extension.recording.set.chunkRequest';
      requestId: string;
      key: string;
      chunkIndex: number;
    })
  | (AcceptedSet & {
      type: 'extension.recording.set.ack';
      receipt: {
        version: 1;
        durable: true;
        totalBytes: number;
        members: SetMemberReceipt[];
      };
    })
  | (PendingSet & {
      type: 'extension.recording.set.reject';
      reason: Extract<
        NativeRejectReason,
        | 'unsupported-capability'
        | 'malformed-message'
        | 'oversized-payload'
        | 'duplicate-or-replay'
        | 'hash-mismatch'
        | 'quota-exceeded'
        | 'storage-failed'
        | 'user-cancelled'
      >;
    })
  | (AcceptedSet & {
      type: 'extension.recording.set.history';
      key: string;
      message: NativeHistoryOutboundMessage;
    });
