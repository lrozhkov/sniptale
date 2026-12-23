import { useId } from 'react';
import { translate } from '../../../platform/i18n';
import { CompactStateButton } from '../../../ui/compact-inspector-controls';

/** Capture-only setting; preview sound stays silent while the microphone is live. */
export function RecordingPlaybackChoice(props: {
  checked: boolean;
  disabled: boolean;
  onChange(checked: boolean): void;
}) {
  const labelId = useId();
  return (
    <span className="inline-flex min-h-10 items-center gap-2 self-start text-xs">
      <CompactStateButton
        data-ui="audio-recording.play-video"
        value={props.checked}
        aria-labelledby={labelId}
        disabled={props.disabled}
        onChange={props.onChange}
      />
      <span id={labelId}>{translate('videoEditor.app.recordAudioPlayVideo')}</span>
    </span>
  );
}
