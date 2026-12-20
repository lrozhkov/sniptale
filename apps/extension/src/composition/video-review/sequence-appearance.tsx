import { useContext, type ComponentProps } from 'react';
import type { AppearanceOverride } from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { SequenceControlsContext } from './sequence-controls';
import { ReviewSourceStyleInspector } from './source-style-inspector';

export function SequenceAppearance(canvas: ComponentProps<typeof ReviewSourceStyleInspector>) {
  const controls = useContext(SequenceControlsContext);
  if (!controls) return <ReviewSourceStyleInspector {...canvas} videoOnly />;
  const track = controls.track;
  if (!track) return null;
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
      {controls.failed && (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.sequenceFailed')}
        </p>
      )}
      <ReviewSourceStyleInspector
        key={track.id}
        videoOnly
        time={controls.time}
        disabled={disabled}
        pending={canvas.pending}
        background={background}
        windowHeader={windowHeader}
        sourceFilters={sourceFilters}
        headerIdentity={JSON.stringify([canvas.headerIdentity, track.id])}
        onWindowHeaderChange={(header) => change({ windowHeader: header ?? null })}
        onSourceFiltersChange={(filters) => change({ sourceFilters: filters ?? null })}
      />
    </div>
  );
}
