import { useState, useRef, useEffect } from 'react';
import { trackRegion } from '../../workflows/video-review/track-region';
import { translate } from '../../platform/i18n';
import type { LoadedReview } from './use-session';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { ReviewButton, reviewTextButtonClassName } from './controls';

export function FollowRegion({
  clip,
  editor,
  busy,
  time,
  segments,
  seek,
  resource,
}: {
  resource: Pick<LoadedReview, 'file' | 'session'>;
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
  const cropped = !!session.getSnapshot().document.advancedContent.canvas?.crop;
  useEffect(() => {
    setProgress(null);
    setStatus({ label: '' });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [file, session, time, busy, clip.id]);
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
        state.snapshot.workspace.advanced.ui.tracks.zoom !== false &&
        state.document.advancedContent.zoom.enabled
      );
    };
    setStatus({ label: '' });
    setProgress(0);
    try {
      const proposal = await trackRegion({
        file,
        segments,
        content: before.document.advancedContent,
        id: clip.id,
        at: time,
        signal,
        progress: (value) => {
          if (!signal.aborted) setProgress(Math.round(value * 100));
        },
      });
      if (!current()) throw Error('stale');
      const { keys, manualAt, through } = proposal.report;
      if (keys)
        editor.changeShape(clip.id, (item) =>
          current() && JSON.stringify(item) === JSON.stringify(clip) ? proposal.clip : item
        );
      setStatus(
        manualAt !== undefined
          ? { label: translate('gallery.videoReview.followManual'), manualAt }
          : { label: translate('gallery.videoReview.followThrough') + ' ' + through.toFixed(1) }
      );
    } catch (error) {
      if (!signal.aborted)
        setStatus({
          label:
            error instanceof Error && error.message.startsWith('protected-source')
              ? translate('gallery.videoReview.followProtected')
              : translate('gallery.videoReview.followFailed'),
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
        disabled={busy || !clip.enabled || cropped}
        label={
          progress === null
            ? translate('gallery.videoReview.followRegion')
            : translate('gallery.videoReview.followCancel') + ' · ' + progress + '%'
        }
        onClick={() => void follow()}
      />
      {cropped && <div className="text-xs">{translate('gallery.videoReview.liveCrop')}</div>}
      {status.label && (
        <div role="status" className="text-xs">
          {status.manualAt === undefined ? (
            status.label
          ) : (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={status.label + ' · ' + status.manualAt.toFixed(1)}
              onClick={() => seek(status.manualAt!)}
            />
          )}
        </div>
      )}
    </>
  );
}
