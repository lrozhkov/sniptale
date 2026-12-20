import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import {
  resolveQuickEditActiveFocusRegions,
  resolveQuickEditFocusLink,
} from '../../features/video/review/advanced/focus-layout';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import { ReviewButton, ReviewDetails } from './controls';
import { ReviewPresentationBinding } from './presentation-binding';
import { WatermarkInspector } from '../../ui/watermark/inspector';
import { useContext, type ComponentProps } from 'react';
import { SequenceControlsContext } from './sequence-controls';
import { BaseVideoPosition } from './sequence-position-inspector';
import { PanelsTopLeft } from 'lucide-react';
import {
  SlidersHorizontal,
  Crop,
  Palette,
  Stamp,
  AudioLines,
  Clapperboard,
  Captions,
  Navigation,
} from 'lucide-react';
import { ReviewCaptionSceneControls } from './caption-controls';
import { ReviewInspectorSections, type ReviewInspectorSection } from './inspector-sections';
import type { ReactNode } from 'react';
import { translate } from '../../platform/i18n';
import type {
  QuickEditAdvancedState,
  ReviewAudioRole,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { reviewFocusLinkPositions } from '../../features/video/review/focus-edits';
import { resolveQuickEditZoomLink } from '../../features/video/review/advanced/zoom';
import { useReviewZoomPreview, type useReviewZoomEditor } from './zoom-editor';
import { ReviewRoleProcessing, ReviewCanvasSettings, ReviewSceneAudio } from './scene-inspector';
import { useSequenceSounds } from './sequence-audio';
import { SequenceAppearance } from './sequence-appearance';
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
  if (args.advanced.ui.mode !== 'advanced') return null;
  const zoomRegion = args.zoom.selected(args.advanced.zoom);
  const layout =
    zoomRegion || args.zoom.linkSelection
      ? reviewFocusLinkPositions(args.advanced.zoom.regions, args.zoom.linkTimeMap)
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
          speedGraph={args.zoom.speedGraph}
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
  onLaneVolume(lane: ReviewAudioRole, volume: number): void;
  busy: boolean;
  pending: boolean;
  failed: boolean;
  onImportImage(
    file: File,
    originMediaId?: string,
    layer?: import('./project-images').ReviewLayerTarget
  ): void;
  setBackground(
    update: (current: QuickEditAdvancedState['background']) => QuickEditAdvancedState['background']
  ): void;
}) {
  const sounds = useSequenceSounds();
  const video = useContext(SequenceControlsContext);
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
          props.renderSections ? 'm-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0' : 'min-w-0'
        }
      >
        {props.failed ? (
          <p role="alert">{translate('gallery.videoReview.backgroundImportFailed')}</p>
        ) : null}
        {renderSections(
          [
            {
              id: 'canvas',
              label: translate('gallery.videoReview.canvas'),
              icon: Crop,
              content: (
                <ReviewCanvasSettings
                  cropPreview={props.cropPreview}
                  source={props.source}
                  canvas={props.canvas}
                  onChange={props.onCanvas}
                />
              ),
            },
            ...(video?.track && video.cuts?.mode !== 'basic'
              ? [
                  {
                    id: 'video-position',
                    label: translate('gallery.videoReview.sequenceArrangement'),
                    icon: PanelsTopLeft,
                    content: (
                      <BaseVideoPosition
                        key={video.track.id}
                        controls={video}
                        track={video.track}
                      />
                    ),
                  },
                ]
              : []),
            {
              id: 'style',
              label: translate('videoEditor.sidebar.inspectorGroupStyle'),
              icon: Palette,
              content: (
                <SequenceAppearance
                  importLayer={props.onImportImage}
                  time={props.focus?.time}
                  background={props.background}
                  windowHeader={props.windowHeader}
                  headerIdentity={props.headerIdentity}
                  sourceFilters={props.sourceFilters}
                  disabled={props.busy}
                  pending={props.pending}
                  onImportBackgroundImage={props.onImportImage}
                  onBackgroundPreview={(patch) =>
                    props.onPreviewBackground?.(
                      patch ? updateQuickEditBackground(props.background, patch) : null
                    )
                  }
                  onBackgroundChange={(patch) =>
                    props.setBackground((current) => updateQuickEditBackground(current, patch))
                  }
                  onWindowHeaderChange={props.onWindowHeader}
                  onSourceFiltersChange={props.onSourceFilters}
                />
              ),
            },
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
                        onChange={props.onCaptions}
                        disabled={props.busy}
                      />
                    ),
                  },
                ]
              : []),
            ...(props.hasOriginalAudio ||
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
            ...(props.onRoleProcessing && (props.track === 'music' || props.track === 'voiceover')
              ? [
                  {
                    id: 'role-processing',
                    label: translate('audioProcessing.title'),
                    icon: SlidersHorizontal,
                    content: (
                      <ReviewRoleProcessing
                        key={props.track}
                        lane={props.track}
                        audio={props.audio}
                        disabled={props.busy}
                        onChange={props.onRoleProcessing}
                      />
                    ),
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
                    label: translate('videoEditor.sidebar.cursorFocusPathTitle'),
                    icon: Navigation,
                    content: props.cursorPath,
                  },
                ]
              : []),
          ].filter(
            (section) =>
              !props.track ||
              (props.track === 'source'
                ? ['canvas', 'video-position', 'style', 'presentation', 'watermark']
                : props.track === 'cursorMotion'
                  ? ['cursor-appearance', 'cursor-path']
                  : props.track === 'text'
                    ? ['captions']
                    : props.track === 'voiceover' ||
                        props.track === 'music' ||
                        props.track === 'originalAudio'
                      ? ['audio', 'role-processing']
                      : []
              ).includes(section.id)
          )
        )}
      </fieldset>
    </>
  );
}
