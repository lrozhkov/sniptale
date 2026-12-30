import { z } from 'zod';
import { parseMediaSourceCrop } from '../../project/media-crop';
import type { ClipFraming, ReviewSequence, SequenceSource } from './model';

const bounds = z
  .strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
  .refine((value) => parseMediaSourceCrop(value) !== null);
const unit = z.number().min(0).max(1);
const offset = z.number().min(-20).max(20);

export const clipFramingSchema = z.strictObject({
  fit: z.enum(['contain', 'cover']).exactOptional(),
  crop: bounds.exactOptional(),
  basis: bounds.exactOptional(),
  scale: z.number().min(0.01).max(20).exactOptional(),
  offsetX: offset.exactOptional(),
  offsetY: offset.exactOptional(),
  anchor: z.strictObject({ x: unit, y: unit, atX: unit, atY: unit }).exactOptional(),
});

/** Edge subtraction in normalized coordinates can lose a fraction of a source pixel. */
export function hasFramingPixels(
  framing: ClipFraming,
  { width, height }: Pick<SequenceSource, 'width' | 'height'>
): boolean {
  const minimum = 1 - 1e-9;
  return [framing.crop, framing.basis].every(
    (rect) => !rect || (rect.width * width >= minimum && rect.height * height >= minimum)
  );
}

export type FramingCommand =
  | { kind: 'framing-default'; fit: 'auto' | 'contain' | 'cover' }
  | { kind: 'canvas-layout'; enabled: boolean }
  | {
      kind: 'clip-framing';
      changes: readonly { clipId: string; value: ClipFraming | null }[];
    };

function replacement(value: ClipFraming | null) {
  if (value === null) return null;
  const parsed = clipFramingSchema.safeParse(value);
  if (!parsed.success) throw new RangeError('invalid-clip-framing');
  const framing = parsed.data;
  if (framing.scale === 1) delete framing.scale;
  if (framing.offsetX === 0) delete framing.offsetX;
  if (framing.offsetY === 0) delete framing.offsetY;
  return Object.keys(framing).length ? framing : null;
}

/** Replace all selected instances in one pass. A missing or unavailable target aborts the edit. */
export function editFraming(sequence: ReviewSequence, command: FramingCommand): ReviewSequence {
  if (command.kind === 'framing-default') {
    const next = { ...sequence };
    if (command.fit === 'auto') delete next.defaultFit;
    else next.defaultFit = command.fit;
    return next;
  }
  if (command.kind === 'canvas-layout') {
    const next = { ...sequence };
    if (command.enabled) next.canvasLayout = true;
    else delete next.canvasLayout;
    return next;
  }
  const pending = new Map(command.changes.map(({ clipId, value }) => [clipId, value] as const));
  if (pending.size !== command.changes.length) throw new RangeError('duplicate-identity');
  if (!pending.size) return sequence;
  const tracks = sequence.tracks.map((track) => {
    if (!track.clips.some((clip) => pending.has(clip.id))) return track;
    if (track.locked) throw new RangeError('track-locked');
    const clips = track.clips.map((clip) => {
      const value = pending.get(clip.id);
      if (value === undefined) return clip;
      if (clip.cut) throw new RangeError('missing-clip');
      pending.delete(clip.id);
      const framing = replacement(value);
      const next = { ...clip };
      if (framing) next.framing = framing;
      else delete next.framing;
      return next;
    });
    return { ...track, clips };
  });
  if (pending.size) throw new RangeError('missing-clip');
  return { ...sequence, tracks };
}
