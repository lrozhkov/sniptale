import { useEffect, useState } from 'react';
import { translate } from '../../platform/i18n';
import {
  DIRECT_VOICE_LINE_LIMIT,
  DIRECT_VOICE_TAKE_LIMIT,
  reviewDirectLines,
  type DirectVoiceLine,
} from '../../workflows/video-review/direct-voice';
import { assertReviewTakeCapacity } from '../../workflows/video-review/text-take-batch';
import { useReviewToast } from './feedback';
import { useReviewTextVoiceOperation, type ReviewTextVoiceAccess } from './use-text-voice';

type Placement = { at: number; end: number; subtitles: boolean };

/** A row keeps its paid preview through reordering. Identical rows still have distinct takes. */
function updateLines(text: string, previous: readonly DirectVoiceLine[]) {
  const values = reviewDirectLines(text);
  const remaining = [...previous];
  const lines = values.slice(0, DIRECT_VOICE_TAKE_LIMIT).map((value) => {
    const index = remaining.findIndex((row) => row.text === value);
    return index < 0 ? { id: crypto.randomUUID(), text: value } : remaining.splice(index, 1)[0]!;
  });
  return { text, count: values.length, lines };
}

export function useDirectVoice(access: ReviewTextVoiceAccess, placement: Placement) {
  const [draft, setDraft] = useState(() => updateLines('', []));
  const { lines, count } = draft;
  const ids = lines.map((row) => row.id);
  const operation = useReviewTextVoiceOperation({ access, ids, direct: { lines, placement } });
  const pending = operation.pendingApplyIds.length > 0;
  const toast = useReviewToast();
  const ordered = lines.flatMap(({ id, text }) =>
    operation.previews.filter(
      (take) => take.textSnapshot.textId === id && take.textSnapshot.text === text
    )
  );
  const total = ordered.reduce((value, take) => value + take.duration, 0);
  // Each line without a preview still requires the minimum interval used by the batch validator.
  const minimum = total + Math.max(0, count - ordered.length) * 0.05;
  const overrun = minimum - (placement.end - placement.at);
  const long = lines.findIndex((row) => row.text.length > DIRECT_VOICE_LINE_LIMIT);
  let capacity = true;
  if (count && !pending) {
    try {
      assertReviewTakeCapacity(
        access.session,
        count,
        {
          direct: placement,
          muteSource: operation.muteSource,
          sourceAudioAvailable: access.sourceAudioAvailable,
        },
        lines.reduce((sum, row) => sum + row.text.length, 0)
      );
    } catch {
      capacity = false;
    }
  }
  useEffect(() => {
    if (pending || operation.running || operation.accepted.length || !ordered.length) return;
    const expiry = Math.min(...ordered.map((take) => take.expiresAt ?? Infinity));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => {
        const expired = ordered.filter((take) => (take.expiresAt ?? Infinity) <= Date.now());
        if (!expired.length) return;
        operation.discard(expired);
        toast('warning', translate('gallery.videoReview.aiVoiceoverExpired'));
      },
      Math.max(1, expiry - Date.now() + 1)
    );
    return () => clearTimeout(timer);
  }, [operation, ordered, pending, toast]);
  const change = (text: string) => {
    const next = updateLines(text, lines);
    const stale = operation.previews.filter(
      (take) => !next.lines.some((row) => row.id === take.textSnapshot.textId)
    );
    if (stale.length) operation.discard(stale);
    operation.clearError();
    setDraft(next);
  };
  return {
    ...draft,
    change,
    ordered,
    pending,
    operation,
    total,
    long,
    overrun,
    capacity,
    disabled: pending || operation.running,
    complete: count > 0 && ordered.length === count,
    canGenerate: count > 0 && long === -1 && capacity && overrun <= 1e-9,
  };
}
