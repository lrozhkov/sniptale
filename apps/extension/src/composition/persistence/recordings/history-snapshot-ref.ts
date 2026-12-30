import type { AssetRef } from '../assets/contracts';

export interface FramedHistoryTotals {
  streamSha256: string;
  totalBytes: number;
  totalBlocks: number;
}

/** Checks the immutable reference against the exact framed history bytes. */
export function isHistorySnapshotRef(
  ref: AssetRef | null,
  totals: FramedHistoryTotals
): ref is AssetRef {
  return (
    ref !== null &&
    ref.mimeType === 'application/octet-stream' &&
    ref.sha256 === totals.streamSha256 &&
    ref.size === totals.totalBytes + totals.totalBlocks * 4
  );
}

/** Bind a checked stream to its source independently of file IDs and descriptor key order. */
export function recordingHistoryBinding(
  recordingId: string,
  descriptor: FramedHistoryTotals | undefined,
  snapshot: { sourceRecordingId: string; width?: number; height?: number } | undefined
) {
  if (!descriptor?.totalBlocks) return null;
  return {
    recordingId,
    sourceRecordingId: snapshot?.sourceRecordingId,
    ...(snapshot?.width !== undefined ? { width: snapshot.width, height: snapshot.height } : {}),
    descriptor: Object.entries(descriptor).sort(([left], [right]) =>
      left < right ? -1 : left === right ? 0 : 1
    ),
  };
}
