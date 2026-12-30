import type { ReviewOriginal } from '../../workflows/video-review/original-source';

type Direction = -1 | 1;
type Packet = { timestamp: number; duration: number };

/** Look up adjacent presentation timestamps, including reordered and variable-rate video. */
export async function adjacentFrame(
  read: (at: number) => Promise<Packet | null>,
  time: number,
  direction: Direction,
  duration: number,
  tick: number
) {
  const current = await read(time);
  if (!current) return direction < 0 ? 0 : firstAfter(read, time, duration, tick);
  if (direction < 0) {
    if (time >= duration) return Math.max(0, current.timestamp);
    const previous = await read(current.timestamp - tick * 0.75);
    return Math.max(0, previous?.timestamp ?? 0);
  }
  const boundary = current.timestamp + current.duration;
  if (boundary > current.timestamp && boundary <= duration) {
    const next = await read(boundary);
    if (next && next.timestamp > current.timestamp) {
      // A packet duration can span another frame in presentation order.
      const before = await read(next.timestamp - tick * 0.75);
      if (before?.timestamp === current.timestamp) return next.timestamp;
    }
  }
  return firstAfter(read, current.timestamp, duration, tick);
}

async function firstAfter(
  read: (at: number) => Promise<Packet | null>,
  start: number,
  duration: number,
  tick: number
) {
  let left = start;
  let right = duration;
  while (right - left > tick / 2) {
    const middle = (left + right) / 2;
    if (middle === left || middle === right) break;
    const packet = await read(middle);
    if (packet && packet.timestamp > start) right = Math.min(middle, packet.timestamp);
    else left = middle;
  }
  return right;
}

/** Read packet metadata only on the first arrow press. Keep the source local to the preview. */
export async function openInsertFrames(blob: ReviewOriginal<Blob>, signal: AbortSignal) {
  const { Input, EncodedPacketSink, ALL_FORMATS } = await import('mediabunny');
  const { originalSource } = await import('../../workflows/video-review/original-source');
  signal.throwIfAborted();
  const input = new Input({ source: originalSource(blob), formats: ALL_FORMATS });
  signal.addEventListener('abort', () => input.dispose(), { once: true });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('missing-video');
  const resolution = await track.getTimeResolution();
  const sink = new EncodedPacketSink(track);
  const read = (at: number) => {
    signal.throwIfAborted();
    return sink.getPacket(at, { metadataOnly: true });
  };
  const tick = resolution > 0 ? 1 / resolution : 1e-6;
  return async (time: number, direction: Direction, duration: number, start?: number) => {
    // At an edit boundary the packet starting at the exclusive end belongs to the next clip.
    if (start !== undefined && direction < 0 && time >= duration) {
      const last = await read(Math.max(start, duration - Math.min(tick / 2, 0.5e-6)));
      return last?.timestamp ?? start;
    }
    return adjacentFrame(read, time, direction, duration, tick);
  };
}
