/** One immediate object in a remote namespace. The caller verifies downloaded bytes. */
interface SyncRemoteObject {
  key: string;
  size: number;
}

/** Complete page of immediate objects and child prefixes. */
export interface SyncRemotePage {
  objects: SyncRemoteObject[];
  prefixes: string[];
  nextCursor: string | null;
}

/** A retry can reuse a physical upload only for one immutable source in one operation. */
export interface SyncUploadSource {
  /** Maintenance cannot inherit an outgoing queue cancellation. */
  repair?: true;
  operationId: string;
  preparedSha256: string;
  objectId: string;
  size: number;
  sha256: string;
}

/** A cancelled operation can release its own upload if the connection still permits requests. */
export type SyncWriteRecheck = (purpose?: 'abort') => Promise<void>;

/** Provider-neutral object IO. Keys are relative; writes do not imply integrity or settlement. */
export interface SyncRemoteStore {
  /** Bind a local check to each request of a signed transfer, including reads of its workspace. */
  withRequestCheck?(check: () => Promise<void>): SyncRemoteStore;
  list(prefix: string, options: { signal: AbortSignal; cursor?: string }): Promise<SyncRemotePage>;
  /** Observe existence and size only. This does not verify bytes or authorize settlement. */
  stat(key: string, signal: AbortSignal): Promise<{ size: number }>;
  read(key: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  /** The browser can replay a PUT. Keep the attempt key and its frozen bytes identical. */
  write(
    key: string,
    body: Blob,
    signal: AbortSignal,
    source?: SyncUploadSource,
    /** Recheck a long-running operation before each signed request. */
    recheck?: SyncWriteRecheck,
    /** Reuse the caller's bounded read if completion is uncertain. */
    verify?: () => Promise<void>
  ): Promise<void>;
  /** Only the authorized maintenance executor can service stopped transfers. */
  releaseCancelledUploads?(signal: AbortSignal): Promise<void>;
  /** Return a previous attempt key only when the same upload has durable progress. */
  resumeUploadKey?(key: string, source: SyncUploadSource, signal: AbortSignal): Promise<string>;
}

type SyncRemoteErrorCode =
  | 'secrets-locked'
  | 'invalid-configuration'
  | 'invalid-key'
  | 'invalid-response'
  | 'unsupported-cursor'
  | 'metadata-limit'
  | 'cancelled'
  | 'authentication'
  | 'access-denied'
  | 'missing'
  | 'collision'
  | 'storage-full'
  | 'temporary'
  | 'transport';

/** Fixed diagnostic surface. It never retains a provider message, URL, body, or cause. */
export class SyncRemoteError extends Error {
  constructor(
    readonly code: SyncRemoteErrorCode,
    readonly status: number | null = null
  ) {
    super(code);
    this.name = 'SyncRemoteError';
  }
}

/** A confirmed terminal queue command, separate from a pause or the loss of network authority. */
export class SyncUploadCancelled extends SyncRemoteError {
  constructor() {
    super('cancelled');
  }
}
