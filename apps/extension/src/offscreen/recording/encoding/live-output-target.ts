import { StreamTarget, type StreamTargetChunk } from 'mediabunny';
import type { RecordingStagingArtifactWriter } from '../../../composition/persistence/recordings/staging';

const BLOCK_BYTES = 64 * 1024;
// Four MiB of encoded output covers about two seconds at 16 Mbit/s.
// WritableStream serializes appends and still awaits the last acknowledgement on close.
const ENCODED_BACKLOG_BYTES = 4 * 1024 * 1024;

/** Groups encoded packets before the existing durable, append-only staging boundary. */
export function createLiveOutputTarget(
  writer: Pick<RecordingStagingArtifactWriter, 'append'>
): StreamTarget {
  let nextPosition = 0;
  return new StreamTarget(
    new WritableStream<StreamTargetChunk>(
      {
        async write(chunk) {
          if (chunk.position !== nextPosition) {
            throw new Error('Live recording output must append contiguous bytes.');
          }
          await writer.append(
            new Blob([new Uint8Array(chunk.data).buffer], { type: 'application/octet-stream' })
          );
          nextPosition += chunk.data.byteLength;
        },
      },
      {
        highWaterMark: ENCODED_BACKLOG_BYTES,
        // Drain on partial writes so the muxer observes the final append or seek failure.
        size: (chunk) =>
          chunk.data.byteLength === BLOCK_BYTES ? BLOCK_BYTES : ENCODED_BACKLOG_BYTES,
      }
    ),
    { chunked: true, chunkSize: BLOCK_BYTES }
  );
}
