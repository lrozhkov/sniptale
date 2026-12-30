import type { ReactNode } from 'react';
import { Volume2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewInspectorSection } from './inspector-sections';

const audioSectionId = 'action-audio';

/** One remembered inspector section for both single and bulk presentation modes. */
export function reviewActionAudioSection(content: ReactNode) {
  return {
    id: audioSectionId,
    label: translate('gallery.videoReview.actionAudio'),
    icon: Volume2,
    content,
  };
}

/** Keep sound beside the effect selector when the effect has no dependent controls. */
export function reviewActionColumns(sections: readonly ReviewInspectorSection[]) {
  return sections[1]?.id === audioSectionId
    ? { sections, secondColumnFrom: audioSectionId }
    : { sections };
}
