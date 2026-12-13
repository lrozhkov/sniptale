import {
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { getVideoClipSourceTime } from '../../../../features/video/project/timeline';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import { translate } from '../../../../platform/i18n';
import type { TimelineClipPreviewMap } from '../../../contracts/timeline-preview';
import { planRippleTrim, planRollEdit } from '../../../project/state/clip-timeline/edit-point';
import { formatPreciseTime } from '../interaction-state/helpers';

interface TrimProps {
  project: VideoProject;
  clipId: string;
  time: number;
  previews: TimelineClipPreviewMap;
  commit: (next: VideoProject) => void;
}

function edgeFrame(props: TrimProps, clip: VideoProjectClip, edge: 'start' | 'end') {
  const time =
    edge === 'start'
      ? clip.startTime
      : clip.startTime + Math.max(0, clip.duration - 1 / props.project.fps);
  const source =
    clip.type === 'VIDEO' ? getVideoClipSourceTime(clip, time, props.project.fps) : time;
  const preview = props.previews[clip.id];
  const url =
    preview?.kind === 'image'
      ? preview.url
      : preview?.frames.find((frame) => frame.sourceStart <= source && source < frame.sourceEnd)
          ?.url;
  return (
    <span className="flex items-center gap-1 tabular-nums">
      {url ? <img alt="" src={url} className="h-5 w-8 rounded-sm object-cover" /> : null}
      {formatPreciseTime(source)}
    </span>
  );
}

function deltaLabel(delta: number) {
  return `${delta < 0 ? '−' : '+'}${formatPreciseTime(Math.abs(delta))}`;
}

export function TrimCommands(props: TrimProps) {
  const { project, time } = props;
  const clip = project.clips.find((item) => item.id === props.clipId);
  if (!clip || clip.type === 'EFFECT') return null;
  const inside = time > clip.startTime && time < clip.startTime + clip.duration;
  return (['start', 'end'] as const).map((edge) => {
    const start = edge === 'start';
    const roll = planRollEdit(project, clip, edge, time);
    const ripple = planRippleTrim(project, clip, edge, time);
    return (
      <div key={edge} className="contents">
        {roll ? (
          <ProductToolbarMenuItem
            disabled={!roll.next}
            onClick={() => roll.next && props.commit(roll.next)}
          >
            <ProductToolbarMenuItemCopy
              showHintInCompact
              label={translate(
                start ? 'videoEditor.timeline.rollStart' : 'videoEditor.timeline.rollEnd'
              )}
              hint={
                roll.next ? (
                  <span className="flex flex-wrap items-center gap-1">
                    {edgeFrame(props, roll.left, 'end')}
                    {edgeFrame(props, roll.right, 'start')}
                    {deltaLabel(roll.delta)}
                  </span>
                ) : (
                  translate('videoEditor.timeline.trimBlocked')
                )
              }
            />
          </ProductToolbarMenuItem>
        ) : null}
        {inside ? (
          <ProductToolbarMenuItem
            disabled={!ripple}
            onClick={() => ripple && props.commit(ripple.next)}
          >
            <ProductToolbarMenuItemCopy
              showHintInCompact
              label={translate(
                start ? 'videoEditor.timeline.rippleStart' : 'videoEditor.timeline.rippleEnd'
              )}
              hint={
                ripple ? deltaLabel(ripple.delta) : translate('videoEditor.timeline.trimBlocked')
              }
            />
          </ProductToolbarMenuItem>
        ) : null}
      </div>
    );
  });
}
