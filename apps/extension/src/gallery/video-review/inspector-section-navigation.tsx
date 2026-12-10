import type { ComponentProps } from 'react';
import { InspectorSectionTabs } from '../../ui/inspector-section-tabs';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';

export {
  ReviewInspectorSectionNavigationVariantContext,
  ReviewTrackWorkspaceVisibleContext,
} from '../../ui/inspector-section-tabs';

/** Gallery commands supply their own button behavior to the shared section tabs. */
export function ReviewInspectorSectionNavigation({
  label = translate('gallery.videoReview.trackSections'),
  ...props
}: Omit<ComponentProps<typeof InspectorSectionTabs>, 'Button' | 'dataUi' | 'label'> & {
  label?: string;
}) {
  return (
    <InspectorSectionTabs
      {...props}
      Button={ReviewButton}
      label={label}
      dataUi="gallery.videoReview.inspectorSectionNavigation"
    />
  );
}
