import type { ToolDrag } from '../../../../chrome/effect-document-drag';
import type React from 'react';
import type { VideoProject, VideoProjectTrack } from '../../../../../features/video/project/types';
import {
  hasVideoEditorEffectDocumentDragType,
  readVideoEditorEffectDocumentDragPayload,
} from '../../../../contracts/effect-document-drag';
import type { ProjectTimelineProps } from '../../types';
import {
  timelineViewportXToTime,
  type TimelineProjection,
} from '../../interaction-state/projection';

export function createTrackEffectDropHandlers(args: {
  tool?: ToolDrag | undefined;
  onToolPreview?: (
    event: React.DragEvent<HTMLDivElement>,
    name: string,
    interval?: { startTime: number; duration: number }
  ) => void;
  dragKind?: string | undefined;
  header?: boolean;
  project: VideoProject;
  track: VideoProjectTrack;
  projection?: TimelineProjection | undefined;
  pixelsPerSecond: number;
  onDrop: ProjectTimelineProps['onDropEffectDocument'];
  resolveTimelineLaneId?: (event: React.DragEvent<HTMLDivElement>) => string | null;
  onHighlight(trackId: string | null, clipId?: string | null): void;
}) {
  const videoTrack = args.track.kind === 'PRIMARY' && !args.track.locked;
  const editable = videoTrack && args.track.role !== 'CAMERA';
  const resolveClip = (event: React.DragEvent<HTMLDivElement>) => {
    if (args.header) return undefined;
    const element =
      event.target instanceof Element ? event.target.closest('[data-project-timeline-clip]') : null;
    return args.project.clips.find(
      (clip) =>
        clip.id === element?.getAttribute('data-project-timeline-clip') &&
        clip.trackId === args.track.id &&
        clip.type !== 'AUDIO'
    );
  };
  const timeAt = (event: React.DragEvent<HTMLDivElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    return Math.max(
      0,
      args.projection ? timelineViewportXToTime(args.projection, x) : x / args.pixelsPerSecond
    );
  };
  const handleTool = (event: React.DragEvent<HTMLDivElement>, commit: boolean) => {
    if (!args.tool) return false;
    event.stopPropagation();
    const clip = resolveClip(event);
    const target = clip ? { kind: 'clip' as const, clipId: clip.id } : null;
    const time = timeAt(event);
    const action =
      target && videoTrack && args.track.visible ? args.tool.resolve(target, time) : null;
    if (!commit) args.onToolPreview?.(event, clip?.name ?? args.track.name, action?.interval);
    if (!target || !action) {
      event.dataTransfer.dropEffect = 'none';
      args.onHighlight(null);
      return true;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (commit) {
      args.onHighlight(null);
      args.tool.drop(event, target, time);
    } else args.onHighlight(args.track.id, target.clipId);
    return true;
  };
  return {
    onDragOver(event: React.DragEvent<HTMLDivElement>): boolean {
      if (handleTool(event, false)) return true;
      if (!hasVideoEditorEffectDocumentDragType(event.dataTransfer)) return false;
      event.stopPropagation();
      if (
        !editable ||
        !args.onDrop ||
        args.dragKind === 'transition' ||
        (args.header && args.dragKind !== 'targetEffect')
      ) {
        event.dataTransfer.dropEffect = 'none';
        args.onHighlight(null);
        return true;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      args.onHighlight(
        args.track.id,
        args.dragKind === 'targetEffect' ? (resolveClip(event)?.id ?? null) : null
      );
      return true;
    },
    onDrop(event: React.DragEvent<HTMLDivElement>): boolean {
      if (handleTool(event, true)) return true;
      if (!hasVideoEditorEffectDocumentDragType(event.dataTransfer)) return false;
      event.preventDefault();
      event.stopPropagation();
      args.onHighlight(null);
      const payload = readVideoEditorEffectDocumentDragPayload(event.dataTransfer);
      if (!editable || !payload || !args.onDrop || (args.header && payload.kind !== 'targetEffect'))
        return true;
      const time = timeAt(event);
      if (payload.kind === 'standalone') {
        args.onDrop(
          payload,
          { kind: 'scene' },
          time,
          args.track.id,
          args.resolveTimelineLaneId?.(event) ?? null
        );
      } else if (payload.kind === 'targetEffect') {
        const clip = resolveClip(event);
        if (clip) args.onDrop(payload, { kind: 'clip', clipId: clip.id }, clip.startTime);
        else args.onDrop(payload, { kind: 'track', trackId: args.track.id }, time);
      }
      return true;
    },
  };
}
