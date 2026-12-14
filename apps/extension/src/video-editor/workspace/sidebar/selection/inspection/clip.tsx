import { FreezeControls } from '../inputs/freeze';
import { ListFilter } from 'lucide-react';
import { CameraVisibilityControls } from '../inputs/camera-visibility';
import { InspectProjectRecognition } from './recognition';
import { CameraAppearanceControls } from '../inputs/camera-appearance';
import { activeCameraPosition } from '../../../../../features/video/project/camera/animation';
import type React from 'react';
import { useState } from 'react';
import { InspectorActionButton } from '../shared/actions';
import { useVideoEditorTimelineEditingPort } from '../../../../runtime/controller/store';
import type { VideoProjectVideoClip } from '../../../../../features/video/project/types/model';
import { formatNumber, translate, useAppLocale } from '../../../../../platform/i18n';
import {
  isAnnotationClip,
  isSubtitleClip,
  isTextClip,
  isVideoClip,
} from '../../../../../features/video/project/timeline';
import type { VideoProjectAnnotationClip } from '../../../../../features/video/project/types/index';
import {
  VideoProjectClipType,
  VideoProjectTrackRole,
} from '../../../../../features/video/project/types';
import { resolveAnnotationTemplateControls } from '../../../../../features/video/project/annotation/template-controls';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { createAnnotationGroups } from '../annotation/fields';
import { ClipTimingControls, ClipFadeFields } from '../inputs/clip-timing';
import { InspectorGroupedPanel } from '../grouped-inspector';
import { createSelectionRuntime, SelectionEmptyState } from './helpers';
import { renderAudioFields, renderClipLinkFields } from '../inputs/audio-fields';
import {
  MediaFrameControls,
  MediaFilterControls,
  MediaShadowControls,
  MediaApplyVisualsButton,
} from '../inputs/media-frame';
import { PANEL_SECTION_CLASS_NAME } from '../shared/panel';
import {
  renderShapeStyleFields,
  renderTextContentFields,
  renderTextStyleFields,
} from '../inputs/text-shape';
import { renderTransformFields } from '../inputs/transform-fields';
import { createEffectInstanceGroups, EffectAttachmentControls } from '../effect-instance/groups';
import { TextTemplateUpgradeFields } from '../inputs/text-upgrade';
import { ClipInfo, resolveClipAsset } from './clip-info';
import { isVideoEditorPresentedClip } from '../../../../project/operations/presented-tracks';
import {
  CameraLayoutControls,
  CameraFitControls,
  CameraTimingOffsetControl,
} from '../inputs/camera-layout';

export function InspectClipPanel(props: WorkspaceSidebarSelectionPanelProps) {
  const clip = props.selectedClip;
  if (!clip || !isVideoEditorPresentedClip(props.project, clip)) {
    return <SelectionEmptyState />;
  }

  const runtime = createSelectionRuntime(props);
  const cameraRoleClip = isCameraRoleVideoClip(props.project, clip);

  return (
    <section className={PANEL_SECTION_CLASS_NAME}>
      <InspectorGroupedPanel
        key={cameraRoleClip ? 'camera' : clip.type}
        groups={createClipGroups(props, clip, runtime)}
      />
    </section>
  );
}

function createClipGroups(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  runtime: ReturnType<typeof createSelectionRuntime>
) {
  const asset = resolveClipAsset(props.project, clip);
  const infoGroup = {
    id: 'info',
    semantic: 'info' as const,
    label: translate('videoEditor.sidebar.inspectorGroupSummary'),
    defaultActive: false,
    content: (
      <>
        <ClipInfo asset={asset} clip={clip} locked={runtime.selectedTrackLocked} />
        {renderClipLinkFields(props)}
      </>
    ),
  } as const;

  if (
    isAnnotationClip(clip) &&
    props.onUpdateAnnotationClipContent &&
    props.onUpdateAnnotationClipStyle &&
    props.onUpdateAnnotationClipTemplate
  ) {
    return [
      infoGroup,
      createTimingGroup(props, clip, runtime.selectedTrackLocked),
      ...createAnnotationClipGroups(props, clip, runtime, {
        onUpdateAnnotationClipContent: props.onUpdateAnnotationClipContent,
        onUpdateAnnotationClipStyle: props.onUpdateAnnotationClipStyle,
        onUpdateAnnotationClipTemplate: props.onUpdateAnnotationClipTemplate,
      }),
      ...createClipEffectGroup(props, clip, runtime.selectedTrackLocked),
    ] as const;
  }

  return [infoGroup, ...createStandardClipGroups(props, clip, runtime)] as const;
}

function createAnnotationClipGroups(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: VideoProjectAnnotationClip,
  runtime: ReturnType<typeof createSelectionRuntime>,
  handlers: AnnotationClipUpdateHandlers
) {
  const controls = resolveAnnotationTemplateControls(clip.templateKind);

  return createAnnotationGroups(
    {
      clip,
      disabled: runtime.selectedTrackLocked,
      recentColors: props.recentColors,
      onRememberRecentColor: props.onRememberRecentColor,
      onUpdateAnnotationClipContent: handlers.onUpdateAnnotationClipContent,
      onUpdateAnnotationClipStyle: handlers.onUpdateAnnotationClipStyle,
      onUpdateAnnotationClipTemplate: handlers.onUpdateAnnotationClipTemplate,
    },
    controls.supportsTarget
  );
}

interface AnnotationClipUpdateHandlers {
  onUpdateAnnotationClipContent: NonNullable<
    WorkspaceSidebarSelectionPanelProps['onUpdateAnnotationClipContent']
  >;
  onUpdateAnnotationClipStyle: NonNullable<
    WorkspaceSidebarSelectionPanelProps['onUpdateAnnotationClipStyle']
  >;
  onUpdateAnnotationClipTemplate: NonNullable<
    WorkspaceSidebarSelectionPanelProps['onUpdateAnnotationClipTemplate']
  >;
}

function createStandardClipGroups(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  runtime: ReturnType<typeof createSelectionRuntime>
) {
  const cameraPosition = isCameraRoleVideoClip(props.project, clip)
    ? activeCameraPosition(clip, props.currentTime ?? clip.startTime)
    : undefined;
  const transformFields = renderTransformFields(
    cameraPosition ? { ...clip, transform: cameraPosition.transform } : clip,
    runtime.selectedTrackLocked,
    props.onUpdateClipTransform,
    isCameraRoleVideoClip(props.project, clip)
  );
  const transformContent =
    clip.type === 'EFFECT' && clip.attachment ? (
      <>
        <EffectAttachmentControls
          project={props.project}
          host={clip}
          disabled={runtime.selectedTrackLocked}
        />
        {transformFields}
      </>
    ) : (
      transformFields
    );
  const audioContent = renderAudioFields(props);
  const contentFields = renderClipContentFields(props, clip, runtime);
  const styleFields = renderClipStyleFields(props, clip, runtime);

  return [
    createGeneralGroup(contentFields),
    createCameraPlacementGroup(props, clip, runtime.selectedTrackLocked, transformContent),
    createCameraAppearanceGroup(props, clip, runtime.selectedTrackLocked),
    createFramingGroup(props, clip, runtime.selectedTrackLocked),
    {
      id: 'filters',
      icon: ListFilter,
      semantic: 'processing' as const,
      label: translate('videoEditor.sidebar.sourceFiltersTitle'),
      visible: clip.type === VideoProjectClipType.VIDEO,
      content:
        clip.type === VideoProjectClipType.VIDEO ? (
          <MediaFilterControls {...props} clip={clip} locked={runtime.selectedTrackLocked} />
        ) : null,
    },
    createTransformGroup(
      clip,
      isCameraRoleVideoClip(props.project, clip) ? null : transformContent
    ),
    createTimingGroup(props, clip, runtime.selectedTrackLocked),
    {
      id: 'audio',
      semantic: 'audio' as const,
      label: translate('videoEditor.sidebar.inspectorGroupAudio'),
      defaultActive: clip.type === VideoProjectClipType.AUDIO,
      content: (
        <>
          {audioContent}
          {clip.type === VideoProjectClipType.AUDIO ? (
            <ClipFadeFields
              audio
              clipId={clip.id}
              duration={clip.duration}
              fadeInMs={clip.fadeInMs}
              fadeOutMs={clip.fadeOutMs}
              locked={runtime.selectedTrackLocked}
              onUpdateClipFades={props.onUpdateClipFades}
            />
          ) : null}
        </>
      ),
      visible: audioContent !== null,
    },
    {
      id: 'style',
      semantic: 'appearance' as const,
      label: getClipStyleGroupLabel(clip),
      content: styleFields,
      visible: styleFields !== null,
    },
    {
      id: 'animation',
      semantic: 'animation',
      label: translate('videoEditor.sidebar.inspectorGroupAnimation'),
      visible: clip.type !== VideoProjectClipType.AUDIO,
      content: (
        <ClipFadeFields
          clipId={clip.id}
          duration={clip.duration}
          fadeInMs={clip.fadeInMs}
          fadeOutMs={clip.fadeOutMs}
          locked={runtime.selectedTrackLocked}
          onUpdateClipFades={props.onUpdateClipFades}
        />
      ),
    },
    {
      id: 'recognition',
      semantic: 'processing' as const,
      label: translate('gallery.videoReview.recognitionTitle'),
      visible: !!props.recognition && (clip.type === 'VIDEO' || clip.type === 'AUDIO'),
      content: props.recognition ? (
        <InspectProjectRecognition
          key={`${props.project.id}:${clip.id}`}
          project={props.project}
          clipId={clip.id}
          controller={props.recognition}
        />
      ) : null,
    },
    ...createClipEffectGroup(props, clip, runtime.selectedTrackLocked),
    {
      id: 'conversion',
      semantic: 'processing' as const,
      label: translate('videoEditor.sidebar.textTemplateUpgradeLabel'),
      visible: isTextClip(clip) && !clip.title && !!props.onConvertTextClipToAnnotation,
      content:
        isTextClip(clip) && !clip.title && props.onConvertTextClipToAnnotation ? (
          <TextTemplateUpgradeFields
            key={clip.id}
            clipId={clip.id}
            disabled={runtime.selectedTrackLocked}
            onConvertTextClipToAnnotation={props.onConvertTextClipToAnnotation}
          />
        ) : null,
    },
  ] as const;
}

function createCameraPlacementGroup(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  locked: boolean,
  transformContent: React.ReactNode
) {
  const isCameraClip = isCameraRoleVideoClip(props.project, clip);

  return {
    id: 'camera',
    semantic: 'camera' as const,
    label: translate('videoEditor.sidebar.inspectorGroupCamera'),
    defaultActive: isCameraClip,
    content: isCameraClip ? (
      <>
        <CameraLayoutControls
          key={`${clip.id}:${activeCameraPosition(clip, props.currentTime ?? clip.startTime)?.id ?? 'initial'}`}
          customControls={<CameraFitControls {...props} clip={clip} disabled={locked} />}
          currentTime={props.currentTime ?? clip.startTime}
          clip={clip}
          disabled={locked}
          project={props.project}
          {...(props.onApplyCameraLayout ? { onApplyCameraLayout: props.onApplyCameraLayout } : {})}
          {...(props.onEditCameraPosition
            ? { onEditCameraPosition: props.onEditCameraPosition }
            : {})}
          {...(props.canAddCameraPosition === undefined
            ? {}
            : { canAddCameraPosition: props.canAddCameraPosition })}
        />
        {transformContent}
        <CameraVisibilityControls
          key={clip.id}
          clip={clip}
          currentTime={props.currentTime ?? clip.startTime}
          timelineDuration={props.project.duration}
          sourceDuration={
            props.project.assets.find((asset) => asset.id === clip.assetId)?.metadata.duration ??
            clip.sourceStart + clip.sourceDuration
          }
          disabled={locked}
          {...(props.onEditCameraPosition ? { onEdit: props.onEditCameraPosition } : {})}
        />
      </>
    ) : null,
    visible: isCameraClip,
  } as const;
}

function createCameraAppearanceGroup(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  locked: boolean
) {
  const camera = isCameraRoleVideoClip(props.project, clip);
  return {
    id: 'camera-appearance',
    semantic: 'appearance' as const,
    label: translate('videoEditor.sidebar.inspectorGroupStyle'),
    visible: camera,
    content: camera ? (
      <>
        <CameraAppearanceControls
          clip={clip}
          project={props.project}
          onUpdateClipTransform={props.onUpdateClipTransform}
          currentTime={props.currentTime ?? clip.startTime}
          disabled={locked}
          {...(props.onEditCameraPosition ? { onEdit: props.onEditCameraPosition } : {})}
        />
        <MediaShadowControls
          clipId={clip.id}
          disabled={locked}
          shadowIntensity={clip.shadowIntensity ?? 0}
          shadowMode={clip.shadowMode ?? 'BACKDROP'}
          recentColors={props.recentColors}
          onRememberRecentColor={props.onRememberRecentColor}
          {...(clip.shadowColor === undefined ? {} : { shadowColor: clip.shadowColor })}
          {...(props.onUpdateMediaClipShadowColor
            ? { onUpdateMediaClipShadowColor: props.onUpdateMediaClipShadowColor }
            : {})}
          {...(props.onUpdateMediaClipShadowIntensity
            ? { onUpdateMediaClipShadowIntensity: props.onUpdateMediaClipShadowIntensity }
            : {})}
          {...(props.onUpdateMediaClipShadowMode
            ? { onUpdateMediaClipShadowMode: props.onUpdateMediaClipShadowMode }
            : {})}
        />
        <MediaApplyVisualsButton
          clip={clip}
          disabled={locked}
          onApplyMediaClipVisualsToTrack={props.onApplyMediaClipVisualsToTrack}
        />
      </>
    ) : null,
  };
}

function isCameraRoleVideoClip(
  project: WorkspaceSidebarSelectionPanelProps['project'],
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>
): clip is Extract<
  WorkspaceSidebarSelectionPanelProps['project']['clips'][number],
  { type: 'VIDEO' }
> {
  const track = project.tracks.find((item) => item.id === clip.trackId);
  return clip.type === VideoProjectClipType.VIDEO && track?.role === VideoProjectTrackRole.CAMERA;
}

function createFramingGroup(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  locked: boolean
) {
  const visible = isMediaFrameClip(clip) && !isCameraRoleVideoClip(props.project, clip);
  return {
    id: 'framing',
    semantic: 'framing' as const,
    label: translate('videoEditor.sidebar.inspectorGroupFraming'),
    defaultActive: visible && !isCameraRoleVideoClip(props.project, clip),
    visible,
    content: visible ? <MediaFrameControls {...props} clip={clip} locked={locked} /> : null,
  } as const;
}

function isMediaFrameClip(clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>) {
  return isVideoClip(clip) || clip.type === VideoProjectClipType.IMAGE;
}

function SavedFreezeControls({
  clip,
  project,
  locked,
}: {
  clip: VideoProjectVideoClip;
  project: WorkspaceSidebarSelectionPanelProps['project'];
  locked: boolean;
}) {
  const restore = useVideoEditorTimelineEditingPort((port) => port.restoreFreeze);
  const [refused, setRefused] = useState(false);
  const locale = useAppLocale();
  const seconds = (value: number) =>
    [
      formatNumber(value, { maximumFractionDigits: 3 }, locale),
      translate('videoEditor.sidebar.typingSeconds'),
    ].join(' ');
  return (
    <div className="sniptale-parameter-stack">
      {clip.disabledFreezes?.map((point) => (
        <InspectorActionButton
          key={point.id}
          type="button"
          className="w-full justify-between gap-1 tabular-nums"
          disabled={locked}
          onClick={() => setRefused(restore(clip.id, point.id, project).status === 'rejected')}
        >
          <span>{translate('videoEditor.sidebar.restoreFreeze')}</span>
          <span>
            {seconds(point.sourceTime)} · +{seconds(point.duration)}
          </span>
        </InspectorActionButton>
      ))}
      {refused && (
        <p role="alert" className="text-xs">
          {translate('videoEditor.sidebar.restoreFreezeFailed')}
        </p>
      )}
    </div>
  );
}

function createTimingGroup(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  locked: boolean
) {
  return {
    id: 'timing',
    semantic: 'timing' as const,
    label: translate('videoEditor.sidebar.inspectorGroupTiming'),
    content: (
      <>
        {isCameraRoleVideoClip(props.project, clip) ? (
          <CameraTimingOffsetControl
            clip={clip}
            project={props.project}
            disabled={locked}
            {...(props.onEditCameraPosition
              ? { onEditCameraPosition: props.onEditCameraPosition }
              : {})}
          />
        ) : null}
        {clip.type === 'VIDEO' &&
        !props.project.tracks.some(
          (track) => track.id === clip.trackId && track.role === 'CAMERA'
        ) &&
        clip.playbackWindow?.holdAt === undefined ? (
          <FreezeControls
            key={`freeze-${clip.id}`}
            clip={clip}
            project={props.project}
            locked={locked}
          />
        ) : null}
        {clip.type === 'VIDEO' && clip.disabledFreezes?.length ? (
          <SavedFreezeControls key={clip.id} clip={clip} project={props.project} locked={locked} />
        ) : null}
        <ClipTimingControls {...props} clip={clip} locked={locked} />
      </>
    ),
  } as const;
}

function createClipEffectGroup(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  locked: boolean
) {
  const hostedInstanceId =
    clip.type === VideoProjectClipType.EFFECT ? clip.effectInstanceId : undefined;
  return createEffectInstanceGroups({
    disabled: locked,
    includeHostControls: false,
    onDeleteEffectInstance: props.onDeleteEffectInstance ?? (() => undefined),
    onDuplicateEffectInstance: props.onDuplicateEffectInstance ?? (() => null),
    onMoveEffectInstance: props.onMoveEffectInstance ?? (() => undefined),
    onUpdateEffectInstance: props.onUpdateEffectInstance ?? (() => undefined),
    project: props.project,
    ...(hostedInstanceId
      ? { instanceId: hostedInstanceId, target: { kind: 'scene' as const } }
      : { target: { clipId: clip.id, kind: 'clip' as const } }),
  });
}

function createGeneralGroup(contentFields: React.ReactNode) {
  return {
    id: 'general',
    semantic: 'content' as const,
    label: translate('videoEditor.sidebar.inspectorGroupContent'),
    content: contentFields,
    visible: contentFields !== null,
  } as const;
}

function getClipStyleGroupLabel(
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>
) {
  return isVideoClip(clip)
    ? translate('videoEditor.sidebar.inspectorGroupMedia')
    : translate('videoEditor.sidebar.inspectorGroupStyle');
}

function createTransformGroup(
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  content: React.ReactNode
) {
  return {
    id: 'transform',
    semantic: 'placement' as const,
    label: translate('videoEditor.sidebar.inspectorGroupTransform'),
    content,
    visible: content !== null && !isSubtitleClip(clip),
  } as const;
}

function renderClipContentFields(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  runtime: ReturnType<typeof createSelectionRuntime>
) {
  return renderTextContentFields(clip, runtime.selectedTrackLocked, props.onUpdateTextContent);
}

function renderClipStyleFields(
  props: WorkspaceSidebarSelectionPanelProps,
  clip: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedClip']>,
  runtime: ReturnType<typeof createSelectionRuntime>
) {
  return (
    renderTextStyleFields(
      clip,
      runtime.selectedTrackLocked,
      props.onUpdateTextStyle,
      props.recentColors,
      props.onRememberRecentColor,
      { project: props.project, time: props.currentTime ?? clip.startTime }
    ) ??
    renderShapeStyleFields(
      clip,
      runtime.selectedTrackLocked,
      props.onUpdateShapeStyle,
      props.recentColors,
      props.onRememberRecentColor,
      { plane: props.project, project: props.project, time: props.currentTime ?? clip.startTime }
    )
  );
}
