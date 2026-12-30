import { useContext, type ComponentProps } from 'react';
import type { AppearanceOverride } from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { SequenceControlsContext } from './sequence-controls';
import { ReviewSourceAppearance } from './source-style-inspector';
import { useAllInspectorSections } from './inspector-sections';

export function SequenceAppearance(
  canvas: ComponentProps<typeof ReviewSourceAppearance> & { pending: boolean }
) {
  const controls = useContext(SequenceControlsContext);
  const all = useAllInspectorSections();
  if (!controls) return <ReviewSourceAppearance {...canvas} />;
  const track = controls.track;
  if (!track) return null;
  const notices = !all || canvas.section === 'header';
  const disabled = !!canvas.disabled || !!canvas.pending || track.locked || controls.blocked;
  const { background, windowHeader, sourceFilters } = track.appearance;
  const change = (patch: AppearanceOverride) => {
    if (disabled) return;
    controls.apply({
      kind: 'appearance',
      trackId: track.id,
      value: {
        background,
        ...(windowHeader ? { windowHeader } : {}),
        ...(sourceFilters ? { sourceFilters } : {}),
        ...patch,
      },
    });
  };
  return (
    <div data-ui="gallery.videoReview.sequenceAppearance" className="sniptale-parameter-stack">
      {notices && controls.failed && (
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.sequenceFailed')}
        </p>
      )}
      {notices && track.locked && (
        <p role="status" className="review-inspector-notice">
          {translate('gallery.videoReview.trackEditBlocked')}
        </p>
      )}
      <ReviewSourceAppearance
        key={track.id}
        section={canvas.section}
        disabled={disabled}
        windowHeader={windowHeader}
        sourceFilters={sourceFilters}
        headerIdentity={JSON.stringify([canvas.headerIdentity, track.id])}
        onWindowHeaderChange={(header) => change({ windowHeader: header ?? null })}
        onSourceFiltersChange={(filters) => change({ sourceFilters: filters ?? null })}
      />
    </div>
  );
}
