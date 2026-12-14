import { isLiveField } from '@sniptale/runtime-contracts/video/rectangle';
import { useMemo, useState } from 'react';
import { canSnapKey, nearestBeat } from '../../../../../features/video/audio/rhythm';
import { projectSourceVoiceoverViews } from '../../../../../features/video/project/source-voiceover-views';
import {
  getMediaClipSourceTime,
  normalizeClipPlaybackRate,
} from '../../../../../features/video/project/timeline/rate';
import { Diamond } from 'lucide-react';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { CurveFields } from '../../../../../ui/curve-fields';
import { InspectorDisclosureView } from '../../../../../ui/compact-inspector-controls/disclosure';
import { animationElapsed } from '../../../../../features/video/project/effect-instance/timing';
import {
  nativeRectangleValues,
  rectangleProperties,
  isRectangleProperty,
  type NativeRectangleMotion,
} from '../../../../../features/video/project/motion/rectangle';
import type { VideoProjectShapeClip } from '../../../../../features/video/project/types/model';
import { translate } from '../../../../../platform/i18n';
import { isShapeClip } from '../../../../../features/video/project/timeline';
import { VideoProjectShapeType } from '../../../../../features/video/project/types';
import type { WorkspaceSidebarProps } from '../../contracts/props';
import { ColorField } from '../shared/controls';
import { NumberInput } from './number';

export function renderShapeStyleFields(
  selectedClip: WorkspaceSidebarProps['selectedClip'],
  selectedTrackLocked: boolean,
  onUpdateShapeStyle: WorkspaceSidebarProps['onUpdateShapeStyle'],
  recentColors?: WorkspaceSidebarProps['recentColors'],
  onRememberRecentColor?: WorkspaceSidebarProps['onRememberRecentColor'],
  clock?: {
    project?: WorkspaceSidebarProps['project'];
    plane: { width: number; height: number };
    time: number;
  }
) {
  if (!selectedClip || !isShapeClip(selectedClip)) return null;
  const connector = isConnectorShapeType(selectedClip.shapeType);
  const keyedColor = !!(
    clock &&
    selectedClip.rectangle?.enabled &&
    !selectedClip.rectangle.dormant &&
    selectedClip.rectangle.keys?.fill?.length
  );
  return (
    <div className="sniptale-parameter-stack space-y-3">
      {clock && selectedClip.rectangle?.enabled && !selectedClip.rectangle.dormant && (
        <RectangleKeys
          key={selectedClip.id}
          clip={selectedClip}
          motion={selectedClip.rectangle}
          {...clock}
          locked={selectedTrackLocked}
          update={onUpdateShapeStyle}
        />
      )}
      {!selectedClip.rectangle?.live && (
        <>
          {connector || keyedColor ? null : (
            <ColorField
              label={translate('videoEditor.sidebar.fillLabel')}
              disabled={selectedTrackLocked}
              recentColors={recentColors}
              onRememberRecentColor={onRememberRecentColor}
              value={selectedClip.style.fillColor}
              onChange={(value) => onUpdateShapeStyle(selectedClip.id, { fillColor: value })}
            />
          )}
          {(!connector || !keyedColor) && (
            <ColorField
              label={translate('videoEditor.sidebar.strokeLabel')}
              disabled={selectedTrackLocked}
              recentColors={recentColors}
              onRememberRecentColor={onRememberRecentColor}
              value={selectedClip.style.strokeColor}
              onChange={(value) => onUpdateShapeStyle(selectedClip.id, { strokeColor: value })}
            />
          )}
          <ShapeStyleStrokeWidthField
            clipId={selectedClip.id}
            disabled={selectedTrackLocked}
            strokeWidth={selectedClip.style.strokeWidth}
            onUpdateShapeStyle={onUpdateShapeStyle}
          />
        </>
      )}{' '}
      {selectedClip.shapeType !== VideoProjectShapeType.RECTANGLE ? null : (
        <NumberInput
          label={translate('videoEditor.sidebar.radiusLabel')}
          disabled={selectedTrackLocked}
          value={selectedClip.style.borderRadius}
          min={0}
          max={100}
          step={1}
          unit="px"
          onChange={(value) => onUpdateShapeStyle(selectedClip.id, { borderRadius: value })}
        />
      )}
    </div>
  );
}

function ShapeStyleStrokeWidthField(props: {
  clipId: string;
  disabled: boolean;
  onUpdateShapeStyle: WorkspaceSidebarProps['onUpdateShapeStyle'];
  strokeWidth: number;
}) {
  return (
    <NumberInput
      label={translate('videoEditor.sidebar.strokeWidthLabel')}
      disabled={props.disabled}
      value={props.strokeWidth}
      min={0}
      max={32}
      step={1}
      unit="px"
      onChange={(value) => props.onUpdateShapeStyle(props.clipId, { strokeWidth: value })}
    />
  );
}

function isConnectorShapeType(shapeType: VideoProjectShapeType) {
  return shapeType === VideoProjectShapeType.LINE || shapeType === VideoProjectShapeType.ARROW;
}

function names() {
  return {
    sourceX: translate('gallery.videoReview.sourceX'),
    sourceY: translate('gallery.videoReview.sourceY'),
    sourceWidth: translate('gallery.videoReview.sourceWidth'),
    sourceHeight: translate('gallery.videoReview.sourceHeight'),
    shadow: translate('gallery.videoReview.shadow'),
    x: translate('gallery.videoReview.annotationX'),
    y: translate('gallery.videoReview.annotationY'),
    width: translate('gallery.videoReview.annotationWidth'),
    height: translate('gallery.videoReview.annotationHeight'),
    opacity: translate('gallery.videoReview.shapeOpacity'),
    fill: translate('gallery.videoReview.shapeFill'),
    rotation: translate('gallery.videoReview.annotationRotation'),
    radius: translate('gallery.videoReview.key_cornerRadius'),
  };
}

function RectangleKeys({
  clip,
  motion,
  plane,
  project,
  time,
  locked,
  update,
}: {
  clip: VideoProjectShapeClip;
  motion: NativeRectangleMotion;
  plane: { width: number; height: number };
  project?: WorkspaceSidebarProps['project'];
  time: number;
  locked: boolean;
  update: WorkspaceSidebarProps['onUpdateShapeStyle'];
}) {
  const [open, setOpen] = useState(false);
  const elapsed = animationElapsed(clip, time);
  const channels = Object.keys(rectangleProperties)
    .filter(isRectangleProperty)
    .filter((k) => k !== 'radius' || clip.shapeType === VideoProjectShapeType.RECTANGLE)
    .filter((k) =>
      isLiveField(k)
        ? !!motion.live
        : (!motion.live || k !== 'fill') && (!motion.fullFrame || k === 'fill' || k === 'opacity')
    );
  const guides = useMemo(() => {
    if (!open || !project) return [];
    const retained = (project.sourceVoiceoverDocuments ?? []).flatMap((d) =>
      d.take.beatMarkers?.length ? projectSourceVoiceoverViews(project, d).map((v) => v.clip) : []
    );
    return [
      ...retained,
      ...project.clips.flatMap((c) =>
        c.type === 'AUDIO' && c.beatMarkers?.length
          ? [
              {
                timelineStart: c.startTime,
                sourceOffset: getMediaClipSourceTime(c, c.startTime),
                duration: c.duration,
                playbackRate: normalizeClipPlaybackRate(c.playbackRate ?? 1),
                beatMarkers: c.beatMarkers,
              },
            ]
          : []
      ),
    ];
  }, [project, open]);
  const count = channels.reduce((n, k) => n + (motion.keys?.[k]?.length ?? 0), 0);
  return (
    <InspectorDisclosureView
      dataUi="rectangle.keys"
      summaryLayout="inline"
      label={translate('gallery.videoReview.focusPoints')}
      icon={Diamond}
      variant="structural"
      open={open}
      onOpenChange={setOpen}
      bodyClassName="sniptale-parameter-stack"
      {...(count ? { summary: ' · ' + count } : {})}
    >
      {open && (
        <fieldset
          className="sniptale-parameter-stack min-w-0"
          disabled={locked || elapsed === null}
        >
          <CurveFields
            channels={channels}
            labels={
              isConnectorShapeType(clip.shapeType)
                ? { ...names(), fill: translate('gallery.videoReview.shapeInk') }
                : names()
            }
            fields={rectangleProperties}
            curves={motion.keys}
            time={Math.min(motion.duration, Math.max(0, elapsed ?? 0))}
            sample={(property, at) => nativeRectangleValues(clip, plane, at)[property]!}
            snapTarget={(property, key) => {
              const curve = motion.keys?.[property];
              if (!curve || !guides.length || locked || elapsed === null) return null;
              const offset = clip.playbackWindow?.offset ?? 0;
              const slices = clip.animationClock?.slices ?? [
                { start: 0, end: offset + clip.duration, offset: 0, rate: 1 },
              ];
              for (const slice of slices) {
                const local = slice.start + (key.at - slice.offset) / (slice.rate ?? 1);
                const start = clip.startTime - offset;
                const end = Math.min(
                  offset + clip.duration,
                  clip.playbackWindow?.holdAt ?? Infinity
                );
                if (local < Math.max(slice.start, offset) || local >= Math.min(slice.end, end))
                  continue;
                const result = nearestBeat(guides, start + local);
                if (result === undefined || result < clip.startTime || result >= start + end)
                  return null;
                const moveTo = animationElapsed(clip, result);
                if (
                  moveTo === null ||
                  !canSnapKey(
                    curve,
                    curve.findIndex((k) => k.id === key.id),
                    motion.duration,
                    moveTo
                  )
                )
                  return null;
                return {
                  result,
                  move: () =>
                    update(clip.id, {
                      rectanglePoint: {
                        property,
                        at: key.at,
                        value: key.value,
                        previous: motion,
                        moveTo,
                      },
                    }),
                };
              }
              return null;
            }}
            speedControl
            onChange={(property, at, input, transition, speed) => {
              const value = typeof input === 'string' ? normalizePaintColor(input) : input;
              if (locked || elapsed === null || (input !== null && value == null)) return;
              update(clip.id, {
                rectanglePoint: {
                  property,
                  at,
                  value: value ?? null,
                  transition,
                  speed,
                  previous: motion,
                },
              });
            }}
          />
        </fieldset>
      )}
    </InspectorDisclosureView>
  );
}
