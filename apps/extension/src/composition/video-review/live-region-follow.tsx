import { useMemo, useState, useRef, useEffect } from 'react';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import { trackRegion, trackingRestriction } from '../../workflows/video-review/track-region';
import {
  sequenceTrackingRestriction,
  trackSequenceRegion,
} from '../../workflows/video-review/sequence-tracking';
import { sameReviewValue } from '../../features/video/review/history-value';
import { translate } from '../../platform/i18n';
import type { LoadedReview } from './use-session';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { ReviewButton, reviewTextButtonClassName } from './controls';

function reason(message: string) {
  if (message.startsWith('protected-source:crop:'))
    return translate('gallery.videoReview.liveCrop');
  if (message.startsWith('protected-source:filter:'))
    return translate('gallery.videoReview.followFilter');
  if (message.startsWith('protected-source:mask:'))
    return translate('gallery.videoReview.followMask');
  if (message.startsWith('protected-source:overlay:'))
    return translate('gallery.videoReview.followProtected');
  if (message === 'tracking-freeze') return translate('gallery.videoReview.followFreeze');
  if (message === 'tracking-key') return translate('gallery.videoReview.followKey');
  if (message === 'tracking-end') return translate('gallery.videoReview.followEnd');
  if (message === 'tracking-boundary' || message === 'choose-source')
    return translate('gallery.videoReview.followBoundary');
  return translate('gallery.videoReview.followFailed');
}

export function FollowRegion({
  clip,
  editor,
  busy,
  time,
  segments,
  seek,
  resource,
}: {
  resource: Pick<LoadedReview, 'file' | 'session' | 'sequenceMedia'>;
  editor: Pick<ReturnType<typeof useReviewAnnotationEffects>, 'changeShape'>;
  clip: ReviewShapeClip;
  time: number;
  segments: readonly ReviewTimeSegment[];
  busy: boolean;
  seek(time: number): void;
}) {
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<{ label: string; manualAt?: number }>({ label: '' });
  const { session, file } = resource;
  const view = session.getSnapshot();
  const content = view.document.advancedContent;
  const sequence = view.document.sequence;
  const source = view.snapshot.workspace.source;
  const restriction = useMemo(
    () =>
      busy || !clip.enabled
        ? null
        : sequence
          ? sequenceTrackingRestriction({ sequence, content, id: clip.id, at: time })
          : trackingRestriction({ source, content, segments, id: clip.id, at: time }),
    [busy, clip.enabled, source, content, sequence, segments, clip.id, time]
  );
  useEffect(() => {
    setProgress(null);
    setStatus({ label: '' });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [file, session, time, busy, clip.id, resource.sequenceMedia]);
  function sourceClock(at: number) {
    const segment = reviewSegmentAtResult(segments, at);
    const value = segment ? reviewSegmentSourceTime(segment, at) : at;
    return formatPreciseTime(Math.round(value * 10) / 10).slice(0, -2);
  }
  async function follow() {
    if (active.current) {
      active.current.abort();
      active.current = null;
      setProgress(null);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const before = session.getSnapshot();
    const current = () => {
      const state = session.getSnapshot();
      return (
        !signal.aborted &&
        state.document === before.document &&
        state.snapshot.workspace.advanced.ui.tracks.annotationEffects !== false &&
        state.document.advancedContent.annotationEffects?.enabled
      );
    };
    setStatus({ label: '' });
    setProgress(0);
    try {
      const request = {
        content: before.document.advancedContent,
        id: clip.id,
        at: time,
        signal,
        progress: (value: number) => {
          if (!signal.aborted) setProgress(Math.round(value * 100));
        },
      };
      const proposal = before.document.sequence
        ? await trackSequenceRegion({
            ...request,
            media: resource.sequenceMedia,
            sequence: before.document.sequence,
          })
        : await trackRegion({
            ...request,
            file,
            source: before.snapshot.workspace.source,
            segments,
          });
      if (!current()) throw Error('stale');
      const { keys, manualAt, through } = proposal.report;
      if (keys)
        await editor.changeShape(clip.id, (item) =>
          current() && sameReviewValue(item, clip) && proposal.clip.keys
            ? { ...item, keys: proposal.clip.keys }
            : item
        );
      setStatus(
        manualAt !== undefined
          ? { label: translate('gallery.videoReview.followManual'), manualAt }
          : { label: translate('gallery.videoReview.followThrough') + ' ' + sourceClock(through) }
      );
    } catch (error) {
      if (!signal.aborted)
        setStatus({
          label: reason(error instanceof Error ? error.message : ''),
        });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress(null);
      }
    }
  }
  return (
    <>
      <ReviewButton
        className={reviewTextButtonClassName}
        disabled={busy || !clip.enabled || (!!restriction && progress === null)}
        label={
          progress === null
            ? translate('gallery.videoReview.followRegion')
            : translate('gallery.videoReview.followCancel') + ' · ' + progress + '%'
        }
        onClick={() => void follow()}
      />
      {restriction && progress === null && status.label !== reason(restriction) && (
        <div className="text-xs">{reason(restriction)}</div>
      )}
      {status.label && (
        <div role="status" className="text-xs">
          {status.manualAt === undefined ? (
            status.label
          ) : (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={status.label + ' · ' + sourceClock(status.manualAt)}
              onClick={() => seek(status.manualAt!)}
            />
          )}
        </div>
      )}
    </>
  );
}
