import type { CompositionJoinSettings } from '../project/scene/composition-join';

/** Immutable facts of one source. File times use seconds on the original video. */
export interface ReviewSource {
  duration: number;
  width: number;
  height: number;
  mimeType: string;
  size: number;
}

/** Gallery joins default to the scene; an explicit override limits the effect to source pixels. */
export type ReviewTransitionSettings = CompositionJoinSettings & { scope?: 'video' };
