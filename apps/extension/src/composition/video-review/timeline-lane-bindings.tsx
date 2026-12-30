import { GraphicsRowContext, useVideoItems } from './sequence-rows';
import { ReviewAnnotationEffectsTrack } from './annotation-effects-track';
import { addReviewShapeKeyAtResultTime } from './annotation-shape-inspector';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { memo, useContext, type ComponentProps } from 'react';
import { ReviewZoomTrack } from './zoom-track';
import { ReviewAudioTrack } from './audio-track';
import { ReviewTrackRow, reviewTrackMetrics } from './track-row';
import { translate, useAppLocale } from '../../platform/i18n';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewTrackProjection } from './track-projection';
import type {
  QuickEditAdvancedState,
  QuickEditAudioState,
} from '../../features/video/review/advanced/types';
import type { ReviewEdit, ReviewAnchor } from '../../features/video/review/types';
import type { useReviewZoomEditor } from './zoom-editor';
import type { useReviewAudio, ReviewAudioLane } from './use-review-audio';
import type { ReviewWaveform } from '../../workflows/video-review/waveform';
const EMPTY_ANNOTATION_SNAPSHOTS: ComponentProps<typeof ReviewAnnotationEffectsTrack>['snapshots'] =
  [];

const EMPTY_ANNOTATION_INSTANCES: ComponentProps<typeof ReviewAnnotationEffectsTrack>['instances'] =
  [];

/** Zoom lane on the result-time scale with shared snap candidates. */
export function ReviewZoomLane(props: {
  graphics?: boolean;
  compact: boolean;
  beforeAction?: ReviewBeforeAction | undefined;
  advanced: QuickEditAdvancedState;
  onToggleActions?: (() => void) | undefined;
  projection?: ReviewTrackProjection;
  resultDuration: number;
  outputTime: number | null;
  edits: readonly ReviewEdit[];
  snapTimes?: readonly number[] | undefined;
  zoom: ReturnType<typeof useReviewZoomEditor>;
  sourceSelection?: ReviewAnchor | undefined;
  toOutputTime(source: number): number | null;
}) {
  return (
    <ReviewZoomTrack
      graphics={props.graphics}
      compact={props.compact}
      beforeAction={props.beforeAction}
      projection={props.projection}
      sourceSelection={props.sourceSelection}
      enabled={
        props.graphics
          ? props.advanced.annotationEffects?.enabled !== false
          : props.advanced.zoom.enabled
      }
      onToggleEnabled={() =>
        (props.beforeAction ?? ((action) => action()))(props.zoom.toggleEnabled)
      }
      duration={props.resultDuration}
      time={props.advanced.zoom.regions.length > 0 ? props.outputTime : null}
      regions={useVideoItems(props.advanced.zoom.regions, 'focus')}
      edits={props.edits}
      snapTimes={props.snapTimes}
      toOutputTime={props.toOutputTime}
      selectedId={props.zoom.selection}
      selectedKeyId={props.zoom.selectedKeyId}
      onSelect={props.zoom.setSelection}
      onSelectKey={(regionId, keyId) => props.zoom.selectKey(regionId, keyId)}
      onMoveKey={props.zoom.moveKey}
      onAddKeyAtResultTime={(regionId, resultTime) =>
        props.zoom.addKeyAtResultTime(regionId, resultTime)
      }
      onLink={(id, linkTo) =>
        (props.beforeAction ?? ((action) => action()))(() => props.zoom.change(id, { linkTo }))
      }
      linkSelectedId={props.zoom.linkSelection}
      onSelectLink={(id) =>
        (props.beforeAction ?? ((action) => action()))(() => props.zoom.setLinkSelection(id))
      }
      onDragCommit={props.zoom.commitDrag}
    />
  );
}

/** Unavailable original audio placeholder stays idle unless density or locale changes. */
const ReviewOriginalAudioPlaceholder = memo(function ReviewOriginalAudioPlaceholder({
  compact,
}: {
  compact?: boolean | undefined;
}) {
  useAppLocale();
  return (
    <div data-ui="gallery.videoReview.audioTrack">
      <ReviewTrackRow
        placeholder
        track="originalAudio"
        label={translate('gallery.videoReview.audioOriginal')}
      >
        <div style={{ height: reviewTrackMetrics(compact).step }} />
      </ReviewTrackRow>
    </div>
  );
});

/** Audio lane on the result-time scale with bounded clip mutations. */
export function ReviewAudioLane(props: {
  lane?: 'originalAudio' | 'voiceover' | 'music';
  compact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  edits: readonly ReviewEdit[];
  selectedEditId: string | undefined;
  onOriginalRange(range: ReviewAnchor): void;
  onSelectSpeed(edit: ReviewEdit): void;
  hasOriginalAudio: boolean;
  showAddedAudio: boolean;
  voiceoverOutputVisible?: boolean | undefined;
  musicOutputVisible?: boolean | undefined;
  onToggleOutput?: ((lane: ReviewAudioLane, visible: boolean) => void) | undefined;
  snapTimes: readonly number[];
  audioState: QuickEditAudioState;
  waveforms?: ReadonlyMap<string, ReviewWaveform> | undefined;
  projection?: ReviewTrackProjection;
  resultDuration: number;
  audio: ReturnType<typeof useReviewAudio>;
  busy: boolean;
  onImportFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
}) {
  if (props.lane === 'originalAudio' && !props.hasOriginalAudio) {
    return <ReviewOriginalAudioPlaceholder compact={props.compact} />;
  }
  const selectedId = props.audio.selectedId;
  const selectedClipId =
    props.lane === 'originalAudio'
      ? null
      : selectedId &&
          (props.lane
            ? props.audioState[props.lane]
            : [...props.audioState.voiceover, ...props.audioState.music]
          ).some((clip) => clip.id === selectedId)
        ? selectedId
        : null;
  const selectedEditId =
    props.selectedEditId &&
    props.edits.some((edit) => edit.id === props.selectedEditId && edit.kind === 'speed')
      ? props.selectedEditId
      : undefined;
  return (
    <ReviewAudioTrack
      lane={props.lane}
      compact={props.compact}
      beforeAction={props.beforeAction}
      originalEditor={props.audio}
      selectedEditId={selectedEditId}
      edits={props.edits}
      onOriginalRange={props.onOriginalRange}
      onSelectSpeed={props.onSelectSpeed}
      hasOriginalAudio={props.hasOriginalAudio}
      showAddedAudio={props.showAddedAudio}
      projection={props.projection}
      waveforms={props.waveforms}
      assets={props.audio.assets}
      voiceoverOutputVisible={props.voiceoverOutputVisible}
      musicOutputVisible={props.musicOutputVisible}
      onToggleOutput={props.onToggleOutput}
      snapTimes={props.snapTimes}
      audio={props.audioState}
      duration={props.resultDuration}
      selectedId={selectedClipId}
      busy={props.busy}
      onSelect={props.audio.setSelectedId}
      onMoveClip={props.audio.moveClip}
      onTrimClip={props.audio.trimClip}
      onFadeClip={(lane, id, field, seconds) =>
        props.audio.patchClip(lane, id, { [field]: seconds })
      }
      onPlaceHeldClip={(lane, clip) => {
        const { id, timelineStart, duration, sourceOffset, fadeIn, fadeOut, freezePlacement } =
          clip;
        if (freezePlacement)
          props.audio.patchClip(lane, id, {
            timelineStart,
            duration,
            sourceOffset,
            fadeIn,
            fadeOut,
            freezePlacement,
          });
      }}
      onOriginal={props.audio.setOriginal}
      onImportFile={props.onImportFile}
    />
  );
}

/** Annotation lane maps the retained editor gestures to the same timeline interval contract. */
export function ReviewAnnotationLane({
  sourceId,
  tool,
  editor,
  advanced,
  onSelect,
  ...lane
}: Omit<
  ComponentProps<typeof ReviewAnnotationEffectsTrack>,
  | 'instances'
  | 'enabled'
  | 'onEnabled'
  | 'onBegin'
  | 'onPreview'
  | 'onCommit'
  | 'onCancel'
  | 'onSelect'
> & {
  sourceId: string | undefined;
  tool: string;
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  advanced: QuickEditAdvancedState;
  onSelect: ((id: string) => void) | undefined;
}) {
  const global = useContext(GraphicsRowContext)?.global;
  const focus = useVideoItems(advanced.zoom.regions, 'focus');
  const shapes = useVideoItems(advanced.annotationEffects?.shapeClips ?? [], 'shape');
  const texts = useVideoItems(advanced.annotationEffects?.textClips ?? [], 'label');
  const instances = useVideoItems(
    advanced.annotationEffects?.instances ?? EMPTY_ANNOTATION_INSTANCES,
    'effect'
  );
  return (
    <ReviewAnnotationEffectsTrack
      {...lane}
      focusRegions={lane.focusRegions ?? (lane.motion ? focus : undefined)}
      snapshots={lane.snapshots.length ? lane.snapshots : EMPTY_ANNOTATION_SNAPSHOTS}
      key={JSON.stringify([sourceId, tool])}
      instances={instances}
      curveSelection={editor.curveSelection}
      layout={lane.layout ?? editor.layout}
      graphicGroups={advanced.annotationEffects?.graphicGroups}
      onAddKeyAtResultTime={(id, resultTime) =>
        addReviewShapeKeyAtResultTime(editor.curveSelection, id, resultTime)
      }
      onSolo={(id) => editor.solo.show({ id })}
      shapeClips={advanced.annotationEffects?.shapeClips ? shapes : undefined}
      textClips={advanced.annotationEffects?.textClips ? texts : undefined}
      enabled={
        global
          ? advanced.annotationEffects?.canvasGraphics?.visible !== false
          : advanced.annotationEffects?.enabled !== false
      }
      onEnabled={global ? (visible) => void editor.updateCanvas({ visible }) : editor.enabled}
      onSelect={(id) => onSelect?.(id)}
      onBegin={editor.beginGesture}
      onPreview={editor.previewGesture}
      onCommit={editor.commitGesture}
      onCancel={editor.cancelGesture}
    />
  );
}
