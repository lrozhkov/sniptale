import type { BackgroundImageSource } from '../background-resources/picker';
import { PendingFocusOwners, videoItemOwner } from './sequence-rows';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import {
  resolveQuickEditActiveFocusRegions,
  resolveQuickEditFocusLink,
  reviewFocusTrack,
} from '../../features/video/review/advanced/focus-layout';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import {
  ReviewAddButton,
  ReviewButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
} from './controls';
import { ReviewPresentationBinding } from './presentation-binding';
import { useWatermarkTextDraft } from '../../ui/watermark/controls';
import { WatermarkInspector } from '../../ui/watermark/inspector';
import { useContext, useId, useState, type ComponentProps } from 'react';
import { formatPreciseTime } from '../library-preview/time-format';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { RemoveVideoTrack, VideoTrackName } from './sequence-clip';
import { ReviewBackgroundInspector } from './background-inspector';
import {
  SlidersHorizontal,
  Eye,
  EyeOff,
  Crop,
  FunnelX,
  Palette,
  Stamp,
  AudioLines,
  Waves,
  Clapperboard,
  Captions,
  Camera,
  FileAudio,
} from 'lucide-react';
import { ReviewCaptionSceneControls } from './caption-controls';
import { ReviewInspectorSections, type ReviewInspectorSection } from './inspector-sections';
import type { ReactNode } from 'react';
import { translate } from '../../platform/i18n';
import type {
  QuickEditAdvancedState,
  ReviewAudioRole,
  ReviewMusicRole,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { reviewFocusLinkPositions } from '../../features/video/review/focus-edits';
import { resolveQuickEditZoomLink } from '../../features/video/review/advanced/zoom';
import { useReviewZoomPreview, type useReviewZoomEditor } from './zoom-editor';
import { ReviewRoleProcessing, ReviewCanvasSettings, ReviewSceneAudio } from './scene-inspector';
import {
  LaneFadeFields,
  laneFadeItems,
  SequenceSoundInspector,
  SequenceSoundSelection,
  useSequenceSounds,
} from './sequence-audio';
import { PanelHeader } from '../../ui/compact-inspector-controls/layout';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { SequenceAppearance } from './sequence-appearance';
import { reviewSourceAppearanceSections } from './source-style-inspector';
import { ReviewZoomInspector, ReviewZoomLinkInspector } from './zoom-inspector';

type ReviewAdvancedPanelsProps = {
  advanced: QuickEditAdvancedState;
  cursorPath?: CursorFocusPath;
  cursorAvailable?: boolean | undefined;
  cursorPending?: boolean | undefined;
  focusTime?: number | undefined;
  busy?: boolean | undefined;
  zoom: ReturnType<typeof useReviewZoomEditor>;
  /** Optional framing preview mounted inside the selected region inspector. */
  zoomPreview?(region: QuickEditZoomRegion, previewing?: boolean): ReactNode;
};

function applyZoomRegionPatch(
  args: ReviewAdvancedPanelsProps,
  regionId: string,
  patch: QuickEditZoomRegionPatch
): void {
  args.zoom.change(regionId, patch);
}

function resetZoomRegion(args: ReviewAdvancedPanelsProps, regionId: string): void {
  args.zoom.resetPosition(regionId);
}

function removeZoomRegion(args: ReviewAdvancedPanelsProps, regionId: string): void {
  args.zoom.remove(regionId);
}

/** Advanced-mode inspector panels: the canvas background, a zoom region, or a zoom link. */
export function ReviewAdvancedPanels(input: ReviewAdvancedPanelsProps) {
  const zoom = useReviewZoomPreview(input.zoom, 'inspector');
  const args = { ...input, zoom };
  const pendingOwners = useContext(PendingFocusOwners);
  const sequenceControls = useContext(SequenceControlsContext);
  const sequence = sequenceControls?.sequence;
  if (args.advanced.ui.mode !== 'advanced') return null;
  const zoomRegion = args.zoom.selected(args.advanced.zoom);
  const trackId =
    sequence && zoomRegion
      ? videoItemOwner(sequence, 'focus', zoomRegion.id, pendingOwners)
      : undefined;
  const ownerTrack =
    sequence && trackId ? sequence.tracks.find((item) => item.id === trackId) : undefined;
  const regions =
    sequence && trackId
      ? args.advanced.zoom.regions.filter(
          (item) => videoItemOwner(sequence, 'focus', item.id, pendingOwners) === trackId
        )
      : args.advanced.zoom.regions;
  const layout =
    zoomRegion || args.zoom.linkSelection
      ? reviewFocusLinkPositions(regions, args.zoom.linkTimeMap)
      : [];
  const active = zoomRegion ? resolveQuickEditActiveFocusRegions(layout) : [];
  const boundary = (id: string | undefined) => {
    if (!id) return;
    const pair = resolveQuickEditFocusLink(active, id);
    if (!pair) return;
    return {
      duration: pair.target.start - pair.source.end,
      open: () => args.zoom.setLinkSelection(id, { kind: 'preserve' }),
    };
  };
  const link =
    args.zoom.linkSelection === null
      ? null
      : resolveQuickEditZoomLink(layout, args.zoom.linkSelection);
  return (
    <>
      {link ? (
        <ReviewZoomLinkInspector
          link={link}
          onChange={applyZoomRegionPatch.bind(null, args, link.source.id)}
          onRemove={() => {
            applyZoomRegionPatch(args, link.source.id, { linkTo: null });
            args.zoom.setLinkSelection(null);
          }}
        />
      ) : zoomRegion ? (
        <ReviewZoomInspector
          region={zoomRegion}
          connections={{
            enter: boundary(
              active.find(
                (item) =>
                  item.linkTo === zoomRegion.id && resolveQuickEditFocusLink(active, item.id)
              )?.id
            ),
            exit: boundary(zoomRegion.linkTo ? zoomRegion.id : undefined),
          }}
          selectedKeyId={args.zoom.selectedKeyId}
          busy={args.busy}
          canAddKey={args.zoom.canAddKeyAtResultTime(zoomRegion.id, args.focusTime ?? null)}
          onSelectKey={(keyId) => args.zoom.selectKey(zoomRegion.id, keyId)}
          onClearKey={() =>
            args.zoom.selectKey(zoomRegion.id, undefined, undefined, { kind: 'preserve' })
          }
          onAddKey={() => {
            if (args.focusTime !== undefined)
              args.zoom.addKeyAtResultTime(zoomRegion.id, args.focusTime);
            else args.zoom.addKeyAtPlayhead();
          }}
          onAddKeyAtPhase={(phase) => args.zoom.addKeyAtPhase(zoomRegion.id, phase)}
          onDeleteKey={(keyId) => args.zoom.deleteKey(zoomRegion.id, keyId)}
          onRecoverKey={(keyId) => {
            args.zoom.recoverKey(zoomRegion.id, keyId);
          }}
          onChangeKeySpeed={(keyId, speed) =>
            args.zoom.updateKeyAnimation(zoomRegion.id, keyId, { speed })
          }
          onChangeKeyTransition={(keyId, transition) =>
            args.zoom.updateKeyAnimation(zoomRegion.id, keyId, { transition })
          }
          onChangeKeyMotionBlur={(keyId, motionBlur) =>
            args.zoom.updateKeyAnimation(zoomRegion.id, keyId, { motionBlur })
          }
          spatialTool={args.zoom.spatialTool}
          onSpatialToolChange={args.zoom.setSpatialTool}
          conflictSuppressed={
            !zoomRegion.dormant && !active.some((region) => region.id === zoomRegion.id)
          }
          cameraFollowDefaults={args.advanced.cameraFollowDefaults}
          cursorPath={args.cursorPath}
          cursorAvailable={args.cursorAvailable}
          cursorPending={args.cursorPending}
          spatialPreview={args.zoom.previewRegion(zoomRegion)}
          onPreview={(patch) => args.zoom.preview(zoomRegion.id, patch)}
          preview={args.zoomPreview?.(zoomRegion, zoom.previewing)}
          onChange={applyZoomRegionPatch.bind(null, args, zoomRegion.id)}
          onReset={resetZoomRegion.bind(null, args, zoomRegion.id)}
          onDuplicate={() => args.zoom.duplicate(zoomRegion.id)}
          onDelete={removeZoomRegion.bind(null, args, zoomRegion.id)}
          timingLocked={Boolean(
            args.busy ||
            args.advanced.ui.lockedTracks?.[reviewFocusTrack(zoomRegion)] ||
            ownerTrack?.locked ||
            sequenceControls?.blocked
          )}
          timingDuration={sequenceControls?.duration}
          timingGaps={ownerTrack?.gaps}
          timingMap={args.zoom.linkTimeMap}
          onCommitTiming={(range, edge) => args.zoom.commitTiming(zoomRegion, range, edge)}
        />
      ) : null}
    </>
  );
}

/** Scene controls are independent of the selected zoom and its property panel. */
export function ReviewSceneProperties(props: {
  renderSections?: ((sections: readonly ReviewInspectorSection[]) => ReactNode) | undefined;
  track?: import('../../features/video/review/advanced/types').QuickEditTrack;
  cropPreview?: { file: ReviewOriginal; time: number } | undefined;
  cursorAppearance?: ReactNode;
  cursorPath?: ReactNode;
  focus?: { advanced: QuickEditAdvancedState; time: number } | undefined;
  background: QuickEditAdvancedState['background'];
  onPreviewBackground?(background: QuickEditAdvancedState['background'] | null): void;
  canvas: QuickEditAdvancedState['canvas'];
  captions?: QuickEditAdvancedState['captions'];
  onCaptions?(settings: NonNullable<QuickEditAdvancedState['captions']>): void;
  presentation?: ComponentProps<typeof ReviewPresentationBinding>;
  watermark?: Omit<ComponentProps<typeof WatermarkInspector>, 'Disclosure' | 'dataUi'>;
  sourceFilters?: QuickEditAdvancedState['sourceFilters'];
  onSourceFilters?(value: QuickEditAdvancedState['sourceFilters']): void;
  windowHeader?: QuickEditAdvancedState['windowHeader'];
  headerIdentity?: string | undefined;
  onWindowHeader?(header: QuickEditAdvancedState['windowHeader']): void;
  source: { width: number; height: number };
  audio: QuickEditAdvancedState['audio'];
  hasOriginalAudio: boolean;
  onCanvas(canvas: QuickEditAdvancedState['canvas']): void;
  onOriginalVolume(volume: number): void;
  onRoleProcessing?: ComponentProps<typeof ReviewRoleProcessing>['onChange'];
  onRoleMode?:
    | ((
        role: ReviewAudioRole,
        mode: import('../../features/video/project/types/layout').AudioMixMode
      ) => void)
    | undefined;
  onFadeClip?: ReturnType<typeof import('./use-review-audio').useReviewAudio>['patchClip'];
  onLaneVolume(lane: ReviewAudioRole, volume: number): void;
  busy: boolean;
  pending: boolean;
  failed: boolean;
  onImportImage(file: BackgroundImageSource, originMediaId?: string): void;
  setBackground(
    update: (current: QuickEditAdvancedState['background']) => QuickEditAdvancedState['background']
  ): void;
}) {
  const sounds = useSequenceSounds();
  const textDraft = useWatermarkTextDraft(
    props.headerIdentity,
    props.watermark?.settings?.text.value
  );
  const [musicRole, setMusicRole] = useState<ReviewMusicRole>(
    () => props.audio.music[0]?.role ?? 'music'
  );
  const soundId = useContext(SequenceSoundSelection)?.id;
  const selectedSound = soundId
    ? sounds.find((sound) => sound.id === soundId && sound.lane === props.track)
    : undefined;
  const sequence = useContext(SequenceControlsContext);
  const track = sequence?.track;
  const fadeItems = laneFadeItems(sequence, props.track, props.audio, sounds, props.onFadeClip);
  const renderSections =
    props.renderSections ??
    ((sections: readonly ReviewInspectorSection[]) => (
      <ReviewInspectorSections sections={sections} />
    ));
  return (
    <>
      {props.presentation?.editor.pending &&
      props.presentation.editor.picker?.source === 'computer' ? (
        <ReviewButton
          label={translate('common.actions.cancel')}
          onClick={props.presentation.editor.cancel}
        />
      ) : null}
      <fieldset
        disabled={props.busy}
        className={
          props.renderSections
            ? 'm-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0'
            : 'm-0 min-w-0 border-0 p-0'
        }
      >
        {props.failed ? (
          <p role="alert" className="review-inspector-notice">
            {translate('gallery.videoReview.backgroundImportFailed')}
          </p>
        ) : null}
        {renderSections(
          [
            {
              id: 'canvas',
              label: translate('gallery.videoReview.canvas'),
              icon: Crop,
              content: (
                <>
                  <ReviewCanvasSettings
                    cropPreview={props.cropPreview}
                    source={props.source}
                    canvas={props.canvas}
                    onChange={props.onCanvas}
                  />
                  {sequence &&
                    props.sourceFilters &&
                    hasSourceImageFilters(props.sourceFilters) &&
                    props.onSourceFilters && (
                      <ReviewAddButton
                        icon={<FunnelX size={16} aria-hidden="true" />}
                        label={translate('gallery.videoReview.sequenceClearCanvasFilters')}
                        disabled={props.busy || props.pending || sequence.blocked}
                        onClick={() => props.onSourceFilters?.(undefined)}
                      />
                    )}
                  {!sequence && (
                    <ReviewBackgroundInspector
                      time={props.focus?.time}
                      pending={props.pending}
                      background={props.background}
                      onImportImage={props.onImportImage}
                      onPreview={(patch) =>
                        props.onPreviewBackground?.(
                          patch ? updateQuickEditBackground(props.background, patch) : null
                        )
                      }
                      onChange={(patch) =>
                        props.setBackground((current) => updateQuickEditBackground(current, patch))
                      }
                    />
                  )}
                </>
              ),
            },
            ...reviewSourceAppearanceSections().map((section) => {
              const content = (
                <SequenceAppearance
                  section={section.id}
                  windowHeader={sequence ? undefined : props.windowHeader}
                  headerIdentity={props.headerIdentity}
                  sourceFilters={props.sourceFilters}
                  disabled={props.busy}
                  pending={props.pending}
                  onWindowHeaderChange={sequence ? undefined : props.onWindowHeader}
                  onSourceFiltersChange={props.onSourceFilters}
                />
              );
              return { ...section, content, allContent: content };
            }),
            ...(props.track === 'source' && sequence && track && sequence.cuts?.mode !== 'basic'
              ? [
                  {
                    id: 'track-timing',
                    label: translate('gallery.videoReview.trackTab'),
                    icon: SlidersHorizontal,
                    content: (
                      <div className="sniptale-parameter-stack">
                        {sequence.failed && (
                          <p role="alert" className="review-inspector-notice">
                            {translate('gallery.videoReview.sequenceFailed')}
                          </p>
                        )}
                        {track.locked && (
                          <p role="status" className="review-inspector-notice">
                            {translate('gallery.videoReview.trackEditBlocked')}
                          </p>
                        )}
                        <fieldset
                          disabled={sequence.blocked || track.locked}
                          className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
                        >
                          <VideoTrackName
                            key={JSON.stringify([track.id, track.name])}
                            controls={sequence}
                            track={track}
                          />
                          <DraftNumericRow
                            key={track.id}
                            label={translate('gallery.videoReview.sequenceShiftTrack')}
                            relative
                            value={0}
                            min={-sequence.duration}
                            max={86400}
                            step={0.01}
                            stepperPlacement="sides"
                            unit="s"
                            precision={3}
                            onChange={(seconds) =>
                              sequence.apply({ kind: 'shift', trackId: track.id, seconds })
                            }
                          />
                          <TrackVisibility
                            key={track.id + '-visibility'}
                            controls={sequence}
                            track={track}
                          />
                        </fieldset>
                        <div className="mt-2 border-t border-[var(--sniptale-color-border-soft)] pt-2">
                          <RemoveVideoTrack
                            key={track.id}
                            controls={sequence}
                            track={track}
                            variant="row"
                          />
                        </div>
                      </div>
                    ),
                  },
                ]
              : []),
            ...(props.presentation
              ? [
                  {
                    id: 'presentation',
                    label: translate('gallery.videoReview.presentation'),
                    icon: Clapperboard,
                    content: <ReviewPresentationBinding {...props.presentation} />,
                  },
                ]
              : []),
            ...(props.watermark
              ? [
                  {
                    id: 'watermark',
                    label: translate('gallery.videoReview.watermark'),
                    icon: Stamp,
                    content: (
                      <WatermarkInspector
                        {...props.watermark}
                        textDraft={textDraft}
                        Disclosure={ReviewDetails}
                        dataUi="gallery.videoReview.watermarkInspector"
                      />
                    ),
                  },
                ]
              : []),
            ...(props.onCaptions
              ? [
                  {
                    id: 'captions',
                    label: translate('gallery.videoReview.captions'),
                    icon: Captions,
                    content: (
                      <ReviewCaptionSceneControls
                        settings={props.captions}
                        sampleText={
                          props.focus?.advanced.text?.fragments.find(
                            (fragment) => fragment.showInVideo && fragment.text.trim()
                          )?.text
                        }
                        onChange={props.onCaptions}
                        disabled={props.busy}
                      />
                    ),
                  },
                ]
              : []),
            ...(props.track === 'voiceover' ||
            props.track === 'music' ||
            props.hasOriginalAudio ||
            props.audio.voiceover.length ||
            props.audio.music.length ||
            sounds.length
              ? [
                  {
                    id: 'audio',
                    label: translate('gallery.videoReview.volume'),
                    icon: AudioLines,
                    content: (
                      <ReviewSceneAudio
                        audio={props.audio}
                        lane={
                          props.track === 'voiceover' || props.track === 'music'
                            ? props.track
                            : props.track === 'originalAudio'
                              ? 'original'
                              : undefined
                        }
                        hasOriginalAudio={props.hasOriginalAudio}
                        onOriginal={props.onOriginalVolume}
                        onLaneVolume={props.onLaneVolume}
                        onRoleMode={props.onRoleMode}
                        disabled={props.busy}
                      />
                    ),
                  },
                ]
              : []),
            ...((props.track === 'originalAudio' ||
              props.track === 'music' ||
              props.track === 'voiceover') &&
            fadeItems.length
              ? [
                  {
                    id: 'audio-fades',
                    label: translate('gallery.videoReview.audioFades'),
                    icon: Waves,
                    content: (
                      <LaneFadeFields
                        key={JSON.stringify([props.track, selectedSound?.id])}
                        items={fadeItems}
                        disabled={props.busy}
                      />
                    ),
                  },
                ]
              : []),
            ...(props.onRoleProcessing && (props.track === 'music' || props.track === 'voiceover')
              ? [
                  {
                    id: 'role-processing',
                    label: translate('audioProcessing.title'),
                    icon: SlidersHorizontal,
                    content: (
                      <ReviewRoleProcessing
                        key={props.track}
                        role={props.track === 'voiceover' ? 'voiceover' : musicRole}
                        onSelectMusicRole={setMusicRole}
                        audio={props.audio}
                        disabled={props.busy}
                        onChange={props.onRoleProcessing}
                      />
                    ),
                  },
                ]
              : []),
            ...(selectedSound && sequence
              ? [
                  {
                    id: 'sound-clip',
                    label: translate('videoEditor.sidebar.audioClipLabel'),
                    icon: FileAudio,
                    content: <SequenceSoundInspector lane={selectedSound.lane} />,
                  },
                ]
              : []),
            ...(props.cursorAppearance
              ? [
                  {
                    id: 'cursor-appearance',
                    label: translate('gallery.videoReview.cursorAppearanceTitle'),
                    icon: Palette,
                    content: props.cursorAppearance,
                  },
                ]
              : []),
            ...(props.cursorPath
              ? [
                  {
                    id: 'cursor-path',
                    label: translate('gallery.videoReview.cameraMotionGroup'),
                    icon: Camera,
                    content: props.cursorPath,
                  },
                ]
              : []),
          ].filter(
            (section) =>
              !props.track ||
              (props.track === 'source'
                ? ['canvas', 'header', 'filter', 'track-timing', 'presentation', 'watermark']
                : props.track === 'cursorMotion'
                  ? ['cursor-appearance', 'cursor-path']
                  : props.track === 'text'
                    ? ['captions']
                    : props.track === 'voiceover' ||
                        props.track === 'music' ||
                        props.track === 'originalAudio'
                      ? ['audio', 'audio-fades', 'role-processing', 'sound-clip']
                      : []
              ).includes(section.id)
          )
        )}
      </fieldset>
    </>
  );
}

export function TrackVisibility({
  controls,
  track,
}: {
  controls: Controls;
  track: NonNullable<Controls['track']>;
}) {
  const [failed, setFailed] = useState(false);
  const intervalId = useId();
  const trackId = track.id;
  const range = controls.range;
  const hide = translate('gallery.videoReview.webcamHideRange');
  const validRange =
    !!range && range.start >= 0 && range.end <= controls.duration && range.start < range.end;
  const blocked =
    validRange &&
    track.hidden.some((section) => range.end > section.start && range.start < section.end);
  if (!validRange && track.hidden.length === 0) return null;
  return (
    <div className="sniptale-parameter-stack">
      {validRange && (
        <ReviewButton
          label={hide}
          title={blocked ? translate('gallery.videoReview.sequenceHiddenOverlap') : undefined}
          className={
            reviewTextButtonClassName + ' review-inspector-parameter-command justify-start'
          }
          onClick={() => {
            setFailed(blocked);
            if (!blocked && range)
              controls.apply({
                kind: 'hidden',
                trackId,
                before: null,
                after: { start: range.start, end: range.end },
              });
          }}
        >
          <EyeOff size={16} aria-hidden />
          {hide}
        </ReviewButton>
      )}
      {failed && blocked && (
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.sequenceHiddenOverlap')}
        </p>
      )}
      {track.hidden.length > 0 && (
        <PanelHeader>{translate('gallery.videoReview.sequenceHiddenVideo')}</PanelHeader>
      )}
      {track.hidden.map((hidden) => (
        <div
          key={hidden.start}
          className={[
            'flex min-h-8 items-center justify-between gap-2',
            'rounded-[var(--sniptale-editor-radius,6px)] px-2',
            'hover:bg-[var(--sniptale-color-surface-hover)]',
          ].join(' ')}
        >
          <button
            type="button"
            id={`${intervalId}-${hidden.start}`}
            title={`${translate('gallery.videoReview.mixJump')} · ${formatPreciseTime(hidden.start)}`}
            className={[
              'min-w-0 truncate rounded-[var(--sniptale-radius-sm)] text-xs tabular-nums',
              'text-[var(--sniptale-color-text-secondary)]',
              'hover:text-[var(--sniptale-color-text-primary)]',
            ].join(' ')}
            onClick={() => controls.seek(hidden.start)}
          >
            {formatPreciseTime(hidden.start)}–{formatPreciseTime(hidden.end)}
          </button>
          <ReviewButton
            label={translate('gallery.videoReview.sequenceShowVideo')}
            aria-describedby={`${intervalId}-${hidden.start}`}
            className={reviewIconButtonClassName}
            onClick={() => controls.apply({ kind: 'hidden', trackId, before: hidden, after: null })}
          >
            <Eye size={16} aria-hidden />
          </ReviewButton>
        </div>
      ))}
    </div>
  );
}
