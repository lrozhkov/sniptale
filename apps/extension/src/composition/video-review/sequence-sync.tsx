import { useContext } from 'react';
import { trackName } from './sequence-position';
import { ArrowRightLeft } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewCompactTrackButtonClassName } from './controls';
import { syncImpact, type RippleStep } from '../../features/video/review/montage/sequence-sync';
import { SequenceControlsContext, type Controls } from './use-sequence-controls';

export function RippleSyncButton({ lane }: { lane: string }) {
  const controls = useContext(SequenceControlsContext);
  if (!controls || controls.cuts?.mode === 'basic') return null;
  const active = controls.focus.sync.includes(lane);
  const label = translate(active ? 'gallery.videoReview.syncOn' : 'gallery.videoReview.syncOff');
  return (
    <ReviewButton
      label={label}
      title={label}
      className={reviewCompactTrackButtonClassName}
      aria-pressed={active}
      disabled={controls.blocked}
      onClick={() => controls.focus.toggleSync(lane)}
    >
      <ArrowRightLeft
        size={14}
        aria-hidden
        className={active ? 'text-[var(--sniptale-color-field-focus)]' : undefined}
      />
    </ReviewButton>
  );
}

export function previewSync(
  controls: Controls,
  exclude: ReadonlySet<string>,
  steps: readonly RippleStep[]
) {
  if (!controls.focus.sync.length || !steps.some((s) => s.shift)) return;
  const snapshot = controls.resource.session.getSnapshot();
  return syncImpact(
    controls.sequence,
    snapshot.document.advancedContent,
    controls.focus.sync,
    exclude,
    steps.filter((s) => s.shift),
    snapshot.snapshot?.workspace.advanced.ui.lockedTracks
  );
}

export function syncMessage(controls: Controls, blocked: string) {
  const name =
    blocked === 'text'
      ? translate('gallery.videoReview.timingText')
      : blocked === 'voiceover'
        ? translate('gallery.videoReview.audioVoiceover')
        : blocked === 'music'
          ? translate('gallery.videoReview.audioMusic')
          : trackName(controls, blocked);
  return name + ' · ' + translate('gallery.videoReview.syncBlocked');
}
