import { useMemo, useRef } from 'react';
import { sameReviewValue } from '../../features/video/review/history-value';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import type { useReviewAdvanced } from './use-advanced';
import type { LoadedReview } from './use-session';
import { styleCommand, styleItems } from './sequence-styles';

type Advanced = ReturnType<typeof useReviewAdvanced>;

/** Only the existing style controls see a projected list. The session, advanced-content
 * ledger and output renderer must never store or apply this list a second time. */
export function useSequenceStyles(
  session: LoadedReview['session'],
  base: Advanced,
  track: SequenceTrack | undefined,
  onFailure: () => void
) {
  const fail = useRef(onFailure);
  fail.current = onFailure;
  const items = useMemo(() => track && styleItems(track), [track]);
  const advanced = useMemo(
    () => (items ? { ...base.advanced, sourceStyles: items } : base.advanced),
    [base.advanced, items]
  );
  const readBase = base.readCurrent;
  const readCurrent = useMemo(() => {
    if (!track) return readBase;
    return () => {
      const current = session
        .getSnapshot()
        .document.sequence?.tracks.find((t) => t.id === track.id);
      return { ...readBase(), sourceStyles: current ? styleItems(current) : [] };
    };
  }, [readBase, session, track]);
  const setSourceStyles = async (update: Parameters<Advanced['setSourceStyles']>[0]) => {
    if (!track || !items || track.locked) return false;
    const latest = session.getSnapshot().document.sequence?.tracks.find((t) => t.id === track.id);
    if (!sameReviewValue(latest, track)) {
      fail.current();
      return false;
    }
    try {
      const command = styleCommand(track, update(items));
      if (!command) return false;
      await session.commitSequence(command);
      return true;
    } catch {
      fail.current();
      return false;
    }
  };
  if (!track || !items) return { advancedState: base, styleState: base };
  const advancedState = { ...base, advanced, readCurrent, setSourceStyles };
  const styleState = {
    ...advancedState,
    readCurrentContent: () => {
      const {
        background: _background,
        sourceFilters: _filters,
        windowHeader: _header,
        ...rest
      } = base.readCurrentContent();
      const { windowHeader, sourceFilters } = track.appearance;
      return {
        ...rest,
        background: { enabled: false as const },
        ...(windowHeader ? { windowHeader } : {}),
        ...(sourceFilters ? { sourceFilters } : {}),
        sourceStyles: items,
      };
    },
  };
  return { advancedState, styleState };
}
