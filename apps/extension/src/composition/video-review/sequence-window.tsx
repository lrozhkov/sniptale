import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { prepareTrackClock } from '../../features/video/review/montage/clock';
import type { SequencePosition, SequenceTrack } from '../../features/video/review/montage/model';
import { sharedPositionAt } from '../../features/video/review/montage/placement';
import { translate } from '../../platform/i18n';
import { ReviewFocusArea } from './focus-area';
import type { Controls } from './use-sequence-controls';
import type { WindowPreview } from './sequence-styles';
import { ReviewSequencePaint, useSequenceExecution } from './use-sequence';

type Plane = { host: HTMLDivElement; width: number; height: number };
const WindowPlane = createContext<Plane | null>(null);
const SetPlane = createContext<Dispatch<SetStateAction<Plane | null>> | null>(null);

/** The mounted editor owns its own gesture surface, including fullscreen. */
export function SequenceWindowProvider({ children }: { children: ReactNode }) {
  const [plane, setPlane] = useState<Plane | null>(null);
  return (
    <SetPlane.Provider value={setPlane}>
      <WindowPlane.Provider value={plane}>{children}</WindowPlane.Provider>
    </SetPlane.Provider>
  );
}

export function SequenceWindowPlane({ width, height }: Pick<Plane, 'width' | 'height'>) {
  const set = useContext(SetPlane);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!set || !host || width <= 0 || height <= 0) return;
    set({ host, width, height });
    return () => set((value) => (value?.host === host ? null : value));
  }, [set, width, height]);
  return set ? (
    <div
      className="pointer-events-none absolute inset-0 z-20"
      ref={ref}
      data-review-window-plane=""
    />
  ) : null;
}

export function useWindowPlane() {
  return useContext(WindowPlane);
}

export function SequenceWindowHandles({
  track,
  controls,
  value,
}: {
  track: SequenceTrack;
  controls: Controls;
  value: SequencePosition;
}) {
  const plane = useWindowPlane();
  const execution = useSequenceExecution();
  const paint = useContext(ReviewSequencePaint);
  const draft = useRef<WindowPreview | undefined>(undefined);
  const { time, sequence } = controls;
  const key = track.positions.findLast((point) => point.time <= time);
  if (
    !plane ||
    !paint ||
    track.locked ||
    !track.visible ||
    controls.blocked ||
    value !== (key ?? track.position) ||
    value.layout.kind !== 'window' ||
    sharedPositionAt(sequence, track.id, time) ||
    track.hidden.some((section) => section.start <= time && time < section.end) ||
    !prepareTrackClock(track.clips).sample(time)
  )
    return null;
  // Pointer capture ends before the history command settles. Keep the handle on the
  // same draft as the displayed image, including a failed command's rollback.
  const rendered = execution?.sequence.tracks.find((layer) => layer.id === track.id);
  const displayed = key
    ? rendered?.positions.find((item) => item.id === key.id)
    : rendered?.position;
  const preview = (placement: SequencePosition['placement']): WindowPreview => ({
    track,
    placement,
    ...(key ? { keyId: key.id } : {}),
  });
  return createPortal(
    <ReviewFocusArea
      key={track.id + ':' + (key?.id ?? '')}
      area={displayed?.placement ?? value.placement}
      aspectRatio={
        track.decoration
          ? undefined
          : (value.placement.width * plane.width) / (value.placement.height * plane.height)
      }
      output={plane}
      video={{ x: 0, y: 0, width: plane.width, height: plane.height }}
      label={translate('gallery.videoReview.sequenceLayoutWindow')}
      alwaysVisible
      onPreview={(placement) => {
        if (placement) {
          draft.current = preview(placement);
          paint(draft.current);
        } else {
          const previous = draft.current;
          draft.current = undefined;
          paint((current) => (current === previous ? undefined : current));
        }
      }}
      onChange={(placement) =>
        controls.apply(
          { kind: 'position', trackId: track.id, value: { ...(key ?? value), placement } },
          undefined,
          preview(placement)
        )
      }
    />,
    plane.host
  );
}
