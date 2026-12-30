import { reviewSegmentSourceTime } from '../../features/video/review/time-segment';
import { useEffect, useMemo, useState } from 'react';
import { sequenceSpeechClocks } from '../../features/video/review/montage/audio';
import { originalSpeechRanges } from '../../features/video/review/montage/material-time';
import type { SequenceRange } from '../../features/video/review/montage/model';
import type { ReviewTextDocument } from '../../features/video/review/text-types';
import { translate } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';
import { reviewTimeLabel } from './controls';
import { useSequenceExecution } from './use-sequence';

/** The recognition panel chooses an insertion, even when two insertions share the same bytes. */
export function useSequenceSpeech() {
  const execution = useSequenceExecution();
  const sequence = execution?.sequence;
  const clocks = useMemo(() => sequence && sequenceSpeechClocks(sequence), [sequence]);
  const [selected, select] = useState<string>();
  const active = selected && clocks?.has(selected) ? selected : clocks?.keys().next().value;
  const choice = active ? clocks?.get(active) : undefined;
  const media = execution?.media;
  const source = choice?.source;
  const [sample, ready] = useState<{ file: Blob; sourceAssetId: string }>();
  useEffect(() => {
    if (!media || !source) return;
    const controller = new AbortController();
    void media.read(source.id, controller.signal).then(
      (result) => {
        if (controller.signal.aborted || 'url' in result.file) return;
        ready({ file: result.file, sourceAssetId: source.assetId });
      },
      () => {
        if (!controller.signal.aborted) ready(undefined);
      }
    );
    return () => controller.abort();
  }, [media, source]);
  if (!sequence || !clocks) return;
  const options = Array.from(clocks, ([value, { trackId, segments }]) => {
    const index = sequence.tracks.findIndex((item) => item.id === trackId) + 1;
    const name =
      sequence.tracks[index - 1]?.name ??
      translate('gallery.videoReview.sequenceTrack').replace('{number}', String(index));
    const range =
      reviewTimeLabel(segments[0]!.resultStart) + '–' + reviewTimeLabel(segments.at(-1)!.resultEnd);
    return { value, label: name + ' · ' + range };
  });
  return {
    choice,
    active,
    original: sample?.sourceAssetId === source?.assetId ? sample : undefined,
    selector:
      options.length > 1 && active ? (
        <SelectField
          label={translate('gallery.videoReview.sourceVideo')}
          value={active}
          options={options}
          onChange={select}
        />
      ) : null,
  };
}

type SpeechSource = ReturnType<typeof useSequenceSpeech>;

export function originalAudition(
  speech: SpeechSource,
  selection: SequenceRange | undefined,
  at: () => number
) {
  if (!speech)
    return { start: () => selection?.start ?? at(), ...(selection ? { end: selection.end } : {}) };
  if (!speech.choice) return;
  const segments = speech.choice.segments;
  const selected = selection ? originalSpeechRanges(segments, selection)[0] : undefined;
  if (selection && !selected) return;
  if (selected) return { start: () => selected.start, end: selected.end };
  return {
    start: () => {
      const time = at();
      const part = segments.find((item) => time >= item.resultStart && time < item.resultEnd);
      return part
        ? part.kind === 'freeze'
          ? part.sourceStart
          : reviewSegmentSourceTime(part, time)
        : segments[0]!.sourceStart;
    },
  };
}

export function previewRecognition(document: ReviewTextDocument | undefined, speech: SpeechSource) {
  if (!document || !speech) return document;
  return {
    ...document,
    fragments: document.fragments.map((fragment) =>
      fragment.timeDomain === 'source' && fragment.origin?.occurrenceId === speech.active
        ? { ...fragment, materialTime: speech.choice?.segments ?? [] }
        : fragment
    ),
  };
}
