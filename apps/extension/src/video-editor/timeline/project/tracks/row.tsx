import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useEffectDocumentDrag } from '../../../chrome/effect-document-drag';
import { useState } from 'react';
import { createTrackEffectDropHandlers } from '../canvas/parts/effect-drop';
import type { ProjectTimelineProps } from '../types';
import { VideoTrackKind } from '../../../../features/video/project/types';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Volume2,
  VolumeX,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { translate } from '../../../../platform/i18n';
import type { VideoProject } from '../../../../features/video/project/types';
import { getTrackKindLabel } from '../interaction-state/helpers';
import { TimelineIconButton } from '../controls/icon-button';
import { getTrackIcon, TimelineLaneIdentity, TIMELINE_LANE_HEADER_CLASS_NAME } from './lane-icons';
import type { TimelineTrackLayout } from './layout';

const TRACK_SELECT_FOCUS_CLASS_NAME = [
  'rounded-[9px] focus-visible:outline-none focus-visible:ring-2',
  'focus-visible:ring-[var(--sniptale-color-focus-ring)]',
].join(' ');

interface ProjectTimelineTrackRowProps {
  onToggleFx?: () => void;
  project?: VideoProject;
  onDropEffectDocument?: ProjectTimelineProps['onDropEffectDocument'];
  compactRows: boolean;
  isSelected: boolean;
  track: VideoProject['tracks'][number];
  trackLabel: string;
  trackLayout: TimelineTrackLayout | undefined;
  onSelectTrack: (trackId: string) => void;
  onToggleTrackLock: (trackId: string) => void;
  onToggleTrackVisibility: (trackId: string) => void;
}

export function ProjectTimelineTrackRow({
  onToggleFx,
  project,
  onDropEffectDocument,
  compactRows,
  isSelected,
  track,
  trackLabel,
  trackLayout,
  onSelectTrack,
  onToggleTrackLock,
  onToggleTrackVisibility,
}: ProjectTimelineTrackRowProps) {
  const { drag } = useEffectDocumentDrag();
  const [dropActive, setDropActive] = useState(false);
  const drop = project
    ? createTrackEffectDropHandlers({
        project,
        track,
        header: true,
        dragKind: drag?.kind,
        pixelsPerSecond: 1,
        onDrop: onDropEffectDocument,
        onHighlight: (id) => setDropActive(id !== null),
      })
    : null;
  return (
    <div
      style={{ height: trackLayout?.rowHeight }}
      onDragOver={(event) => drop?.onDragOver(event)}
      onDrop={(event) => drop?.onDrop(event)}
      onDragLeave={() => setDropActive(false)}
      className={
        dropActive ? 'outline outline-1 outline-[var(--sniptale-color-accent)]' : undefined
      }
    >
      <div
        className={[
          TIMELINE_LANE_HEADER_CLASS_NAME,
          trackLayout?.fxHeight ? '!border-b-0' : '',
        ].join(' ')}
        data-selected={isSelected}
        data-track-header={track.id}
        style={{ height: trackLayout?.clipRowHeight }}
      >
        <ProjectTimelineTrackMeta
          compactRows={compactRows}
          isSelected={isSelected}
          track={track}
          trackLabel={trackLabel}
          onSelectTrack={onSelectTrack}
        />
        <ProjectTimelineTrackStateControls
          track={track}
          onToggleTrackLock={onToggleTrackLock}
          onToggleTrackVisibility={onToggleTrackVisibility}
        />
      </div>
      {Boolean(trackLayout?.fxHeight) && (
        <div
          style={{ height: trackLayout?.fxHeight }}
          className="border-b border-[var(--sniptale-color-border-soft)]"
        >
          <ContentToolbarButton
            dataUi="video-editor.timeline.track-fx"
            className={[
              '!h-5 !min-h-0 !w-full !justify-between !rounded-none !border-0 !px-3 !py-0 !shadow-none',
              '!text-[10px] !font-normal !text-[var(--sniptale-color-text-muted)]',
              'hover:!bg-[var(--sniptale-color-surface-hover)] focus-visible:!outline-2',
              'focus-visible:!outline-[var(--sniptale-color-accent)]',
            ].join(' ')}
            onClick={onToggleFx}
            aria-expanded={!trackLayout?.fxCollapsed}
            title={translate(
              trackLayout?.fxCollapsed
                ? 'videoEditor.effectsLibrary.showTimelineEffects'
                : 'videoEditor.effectsLibrary.collapseTimelineEffects'
            )}
          >
            <span>{translate('videoEditor.effectsLibrary.title')}</span>
            {trackLayout?.fxCollapsed ? (
              <ChevronRight aria-hidden="true" size={12} />
            ) : (
              <ChevronDown aria-hidden="true" size={12} />
            )}
          </ContentToolbarButton>
        </div>
      )}
    </div>
  );
}

function ProjectTimelineTrackMeta({
  isSelected,
  track,
  trackLabel,
  onSelectTrack,
}: Pick<
  ProjectTimelineTrackRowProps,
  'compactRows' | 'isSelected' | 'onSelectTrack' | 'track' | 'trackLabel'
>) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      data-ui="video-editor.timeline.track-select"
      className={[
        'flex min-w-0 items-center',
        'flex-1 gap-2 text-left',
        TRACK_SELECT_FOCUS_CLASS_NAME,
      ].join(' ')}
      onClick={() => onSelectTrack(track.id)}
    >
      <TimelineLaneIdentity
        selected={isSelected}
        icon={getTrackIcon(track)}
        prefix={trackLabel}
        name={track.name || getTrackKindLabel(track.kind)}
      />
    </button>
  );
}

function ProjectTimelineTrackStateControls({
  track,
  onToggleTrackLock,
  onToggleTrackVisibility,
}: Pick<ProjectTimelineTrackRowProps, 'track' | 'onToggleTrackLock' | 'onToggleTrackVisibility'>) {
  const isAudio = track.kind === VideoTrackKind.AUDIO;
  const EnabledIcon = isAudio ? Volume2 : Eye;
  const DisabledIcon = isAudio ? VolumeX : EyeOff;
  return (
    <div className="flex gap-1">
      <TimelineIconButton
        frameless
        active={!track.visible}
        icon={
          track.visible ? (
            <EnabledIcon size={13} strokeWidth={2} />
          ) : (
            <DisabledIcon size={13} strokeWidth={2} />
          )
        }
        onClick={() => onToggleTrackVisibility(track.id)}
        stopPropagation
        title={
          track.visible
            ? translate(
                isAudio
                  ? 'videoEditor.timeline.trackAudioEnabled'
                  : 'videoEditor.timeline.trackVisible'
              )
            : translate(
                isAudio
                  ? 'videoEditor.timeline.trackAudioMuted'
                  : 'videoEditor.timeline.trackHidden'
              )
        }
      />
      <TimelineIconButton
        frameless
        active={track.locked}
        icon={
          track.locked ? <Lock size={13} strokeWidth={2} /> : <Unlock size={13} strokeWidth={2} />
        }
        onClick={() => onToggleTrackLock(track.id)}
        stopPropagation
        title={
          track.locked
            ? translate('videoEditor.timeline.trackLocked')
            : translate('videoEditor.timeline.trackEditable')
        }
      />
    </div>
  );
}
