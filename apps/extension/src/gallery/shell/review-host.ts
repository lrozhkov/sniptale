import { openGalleryPage, openVideoEditorPage } from '../../platform/navigation/extension-pages';
import type { ContextType } from 'react';
import type {
  ReviewHostContext,
  BindReviewAgent,
  OpenMontage,
} from '../../composition/video-review/review-host';
import { EditorSettingsButton, openDeliveryLog } from '../video-review/standalone-settings';

/** A late import must not register the previous session over its replacement. */
const bindAgent: BindReviewAgent = (session, available, current, agent) => {
  let closed = false;
  let unbind: (() => void) | undefined;
  void import('../video-review/agent-session').then(({ bindGalleryAgentSession }) => {
    if (!closed)
      unbind = bindGalleryAgentSession(
        session,
        () => !document.querySelector('iframe[data-editor-settings]') && available(),
        current,
        agent
      );
  });
  return () => {
    closed = true;
    unbind?.();
  };
};

const openMontage: OpenMontage = (source) => openVideoEditorPage(null, null, source);
const openResult = (mediaId: string) => openGalleryPage({ mediaId });

/** The connected browser delegates commands to ServerReview instead of binding a second agent. */
export function galleryReviewHost(
  mode: 'extension' | 'local' | 'managed' | 'connected'
): ContextType<typeof ReviewHostContext> {
  if (mode === 'extension') return { openResult, openMontage };
  const settings = { SettingsButton: EditorSettingsButton, openDeliveryLog, openResult };
  return mode === 'connected' ? settings : { ...settings, managed: mode === 'managed', bindAgent };
}
