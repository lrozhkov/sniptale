import { BlobSource, UrlSource } from 'mediabunny';
import type { Rotation } from 'mediabunny';
import type { ReviewOutputCodec } from './render-codec';
export interface ReviewMediaIndex {
  duration: number;
  boundaries: number[];
  videoCodec: 'avc' | 'hevc' | 'vp8' | 'vp9' | 'av1';
  audioCodec: 'aac' | 'opus' | null;
  container: 'mp4' | 'webm';
  rotation: Rotation;
  processedAudioCodec?: 'aac' | 'opus' | null;
  /** Encoder for a full frame render; null keeps visual exports honestly blocked. */
  processedVideoCodec?: ReviewOutputCodec | null;
  supportedVideoCodecs?: ReviewOutputCodec[];
  outputCodecs?: { mp4: ReviewOutputCodec[]; webm: ReviewOutputCodec[] };
  outputAudioCodecs?: { mp4: 'aac' | 'opus' | null; webm: 'opus' | null };
  /** Verified constant frame rate, or the measured packet average for variable-rate media. */
  frameRate?: number;
  width?: number;
  height?: number;
}

/** The server retains the file. A connected tab only owns a revocable URL and the shared index. */
export interface ConnectedOriginal {
  readonly url: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  /** Group microphones have no video packets. */
  readonly index: ReviewMediaIndex | null;
}

export type ReviewOriginal<T extends Blob = File> = T | ConnectedOriginal;

export function originalSource(original: ReviewOriginal<Blob>) {
  return 'url' in original ? new UrlSource(original.url) : new BlobSource(original);
}
