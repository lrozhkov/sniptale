import { useLayoutEffect, useMemo, useRef } from 'react';
import type { OpenGalleryProject } from '../review-target';
import type { GalleryMainContentProps } from './types';

type CardActions = Pick<
  GalleryMainContentProps,
  'onPreviewOpen' | 'onProjectOpen' | 'onRecordingGroupOpen' | 'onToggleSelection'
>;

/** Keeps card actions stable while dispatching through the latest committed render. */
export function useCardActions(props: CardActions): CardActions {
  const committed = useRef(props);
  useLayoutEffect(() => {
    committed.current = props;
  });
  const hasProject = Boolean(props.onProjectOpen);
  const hasGroup = Boolean(props.onRecordingGroupOpen);
  return useMemo(
    () => ({
      onPreviewOpen: (...args) => committed.current.onPreviewOpen(...args),
      onToggleSelection: (...args) => committed.current.onToggleSelection(...args),
      ...(hasProject
        ? {
            onProjectOpen: (...args: Parameters<OpenGalleryProject>) =>
              committed.current.onProjectOpen?.(...args),
          }
        : {}),
      ...(hasGroup
        ? {
            onRecordingGroupOpen: (...args: Parameters<OpenGalleryProject>) =>
              committed.current.onRecordingGroupOpen?.(...args),
          }
        : {}),
    }),
    [hasProject, hasGroup]
  );
}
