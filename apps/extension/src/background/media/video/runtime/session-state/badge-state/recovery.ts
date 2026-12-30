import { browserAction } from '@sniptale/platform/browser/action';
import { getActiveVideoRecordingLeaseSnapshot } from '../../../recording-control-lease';
import { translate } from '../../../../../../platform/i18n';
import { recordingBadge } from './apply-badge-state';
import { durationCaption } from './duration';

function savedCaption(title: string) {
  const match = /^(.+) (\d{1,10}):([0-5]\d):([0-5]\d)$/.exec(title);
  if (!match) return null;
  const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4]);
  const phase =
    match[1] === translate('background.runtime.actionPausedPrefix') ? 'paused' : 'recording';
  const warning = match[1] === translate('background.runtime.actionMicrophoneQuiet');
  const caption = durationCaption(seconds, phase, warning);
  if (caption.title !== title) return null;
  return { phase, caption } as const;
}

async function previousTitle() {
  try {
    return await browserAction.getTitle({});
  } catch {
    return '';
  }
}

/** A surviving action title may restore the display only, never recording state or controls. */
export function beginActionRecovery() {
  const restore = recordingBadge.getOwner().beginRecovery();
  const prior = previousTitle();
  return async (translations: Promise<unknown>, surface: Promise<unknown>) => {
    try {
      const [title] = await Promise.all([prior, translations, surface]);
      const lease = getActiveVideoRecordingLeaseSnapshot();
      if (lease?.phase !== 'active') return restore(null);
      restore(
        savedCaption(title) ?? {
          phase: 'recording',
          caption: { text: '', title: translate('background.runtime.actionRecordingPrefix') },
        }
      );
    } catch {
      restore(null);
    }
  };
}
