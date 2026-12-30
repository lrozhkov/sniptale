import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';

type Lane = ReviewAnnotationEffects;
type Preview = (change: { before: Lane; after: Lane; token: object } | null) => boolean;

/** One transient path per editor. The document still owns all accepted changes. */
export function createGraphicMovement() {
  const receivers = new Set<Preview>();
  let last: Lane | undefined;
  let token = {};
  function clear(expected?: Lane) {
    if (!last || (expected && last !== expected)) return;
    token = {};
    last = undefined;
    for (const receive of receivers) receive(null);
  }
  return {
    subscribe(receive: Preview) {
      receivers.add(receive);
      return () => {
        receivers.delete(receive);
      };
    },
    preview(before: Lane, after: Lane) {
      let accepted = false;
      for (const receive of receivers) if (receive({ before, after, token })) accepted = true;
      if (accepted) last = after;
      else clear();
      return accepted;
    },
    submitting(after: Lane) {
      // The submitted picture can stay on screen. New input has a separate cancellation scope.
      if (last === after) token = {};
    },
    clear,
  };
}
