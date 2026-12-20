import { useContext, useEffect, useState, type ComponentProps } from 'react';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { overrideAppearance } from '../../features/video/review/montage/appearance';
import { clipEnd } from '../../features/video/review/montage/clock';
import type {
  AppearanceOverride,
  SequenceClip,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import type { ReviewLayerTarget } from './project-images';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { clipFamily } from './sequence-styles';
import { ReviewSourceStyleInspector } from './source-style-inspector';
import { ReviewSequencePaint } from './use-sequence';

type StyleProps = ComponentProps<typeof ReviewSourceStyleInspector>;
type Props = StyleProps & {
  importLayer(file: File, originMediaId: string | undefined, target: ReviewLayerTarget): void;
};

/** Keep the established palette and controls. The scope is local to this inspector. */
export function SequenceAppearance({ importLayer, ...canvas }: Props) {
  const controls = useContext(SequenceControlsContext);
  const [scope, setScope] = useState('canvas');
  const track = controls?.track;
  if (!track || !controls) return <ReviewSourceStyleInspector {...canvas} />;
  const selected = controls.focus.group ? undefined : controls.clip;
  const clip =
    selected ??
    track.clips.find(
      (item) => !item.cut && item.start <= controls.time && controls.time < clipEnd(item)
    );
  const current = scope === 'clip' && (!clip || clip.cut || controls.focus.group) ? 'track' : scope;
  const trackName = translate('gallery.videoReview.sequenceTrack').replace(
    '{number}',
    String(controls.sequence.tracks.indexOf(track) + 1)
  );
  const target = current === 'clip' ? clip : undefined;
  return (
    <div data-ui="gallery.videoReview.sequenceAppearance" className="sniptale-parameter-stack">
      <fieldset disabled={!!canvas.disabled || canvas.pending} className="min-w-0">
        <SegmentedRow
          ariaLabel={translate('gallery.videoReview.sequenceStyleScope')}
          columns={clip && !clip.cut && !controls.focus.group ? 3 : 2}
          value={current}
          onChange={setScope}
          options={[
            { value: 'canvas', label: translate('gallery.videoReview.sequenceCanvas') },
            {
              value: 'track',
              label:
                controls.sequence.tracks.length === 1
                  ? translate('gallery.videoReview.sourceVideo')
                  : trackName,
            },
            ...(clip && !clip.cut && !controls.focus.group
              ? [
                  {
                    value: 'clip',
                    label: translate('gallery.videoReview.sequenceClip').replace(
                      '{number}',
                      String(track.clips.indexOf(clip) + 1)
                    ),
                  },
                ]
              : []),
          ]}
        />
      </fieldset>
      {current === 'canvas' ? (
        <ReviewSourceStyleInspector {...canvas} />
      ) : (
        <LocalAppearance
          key={JSON.stringify([track.id, target?.id])}
          controls={controls}
          track={track}
          clip={target}
          canvas={canvas}
          importLayer={importLayer}
        />
      )}
    </div>
  );
}

function LocalAppearance({
  controls,
  track,
  clip,
  canvas,
  importLayer,
}: {
  controls: Controls;
  track: SequenceTrack;
  clip: SequenceClip | undefined;
  canvas: StyleProps;
  importLayer: Props['importLayer'];
}) {
  const publish = useContext(ReviewSequencePaint);
  useEffect(() => () => publish?.(undefined), [publish]);
  const current = overrideAppearance(track.appearance, clip?.appearance);
  const target = { trackId: track.id, ...(clip ? { clipId: clip.id } : {}) };
  const disabled = !!canvas.disabled || !!canvas.pending || track.locked || controls.blocked;
  const value: AppearanceOverride = clip
    ? (clip.appearance ?? {})
    : {
        background: track.appearance.background,
        ...(track.appearance.windowHeader ? { windowHeader: track.appearance.windowHeader } : {}),
        ...(track.appearance.sourceFilters
          ? { sourceFilters: track.appearance.sourceFilters }
          : {}),
      };
  function change(appearance: AppearanceOverride) {
    publish?.(undefined);
    if (!disabled) controls.apply({ kind: 'appearance', ...target, value: appearance });
  }
  return (
    <>
      {controls.failed ? (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.sequenceFailed')}
        </p>
      ) : null}
      <ReviewSourceStyleInspector
        time={controls.time}
        disabled={disabled}
        pending={canvas.pending}
        background={current.background}
        windowHeader={current.windowHeader}
        sourceFilters={current.sourceFilters}
        headerIdentity={JSON.stringify([canvas.headerIdentity, track.id, clip?.id])}
        inheritance={
          clip
            ? {
                background: value.background === undefined,
                windowHeader: value.windowHeader === undefined,
                sourceFilters: value.sourceFilters === undefined,
                onChange: (family, inherit) => change(clipFamily(track, clip, family, inherit)),
              }
            : undefined
        }
        onImportBackgroundImage={(file, origin) => importLayer(file, origin, target)}
        onBackgroundPreview={(patch) =>
          publish?.(
            patch
              ? {
                  track,
                  ...(clip ? { clipId: clip.id } : {}),
                  background: updateQuickEditBackground(current.background, patch),
                }
              : undefined
          )
        }
        onBackgroundChange={(patch) =>
          change({ ...value, background: updateQuickEditBackground(current.background, patch) })
        }
        onWindowHeaderChange={(header) => change({ ...value, windowHeader: header ?? null })}
        onSourceFiltersChange={(filters) => change({ ...value, sourceFilters: filters ?? null })}
      />
    </>
  );
}
