import { SourceImageFilterFields } from '../../ui/source-image-filter-fields';
import { ReviewPresetField } from './preset-drawer';
import { ReviewMediaPresetPreview } from './preset-preview';
import { resolveQuickEditActiveFocusRegions } from '../../features/video/review/advanced/focus-layout';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import { ReviewButton, ReviewDetails } from './controls';
import { ReviewPresentationBinding } from './presentation-binding';
import { WatermarkInspector } from '../../ui/watermark/inspector';
import type { ComponentProps } from 'react';
import {
  Crop,
  SlidersHorizontal,
  Wallpaper,
  Stamp,
  AudioLines,
  PanelTop,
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
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { resolveQuickEditZoomLink } from '../../features/video/review/advanced/zoom';
import { useReviewZoomPreview, type useReviewZoomEditor } from './zoom-editor';
import {
  ReviewCanvasSettings,
  ReviewSceneAudio,
  ReviewWindowHeaderSettings,
} from './scene-inspector';
import { ReviewBackgroundInspector } from './background-inspector';
import { ReviewZoomInspector, ReviewZoomLinkInspector } from './zoom-inspector';

const sourceFilterGroups = {
  color: 'Color',
  monochrome: 'Mono',
  sepia: 'Mono',
  blur: 'Texture',
  sharpen: 'Texture',
  pixelate: 'Texture',
  vignette: 'Light',
  grain: 'Texture',
  bloom: 'Light',
} as const;

type ReviewAdvancedPanelsProps = {
  advanced: QuickEditAdvancedState;
  cursorPath?: CursorFocusPath;
  cursorAvailable?: boolean | undefined;
  cursorPending?: boolean | undefined;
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
  const zoom = useReviewZoomPreview(input.zoom);
  const args = { ...input, zoom };
  if (args.advanced.ui.mode !== 'advanced') return null;
  const zoomRegion = args.zoom.selected(args.advanced.zoom);
  const link =
    args.zoom.linkSelection === null
      ? null
      : resolveQuickEditZoomLink(args.advanced.zoom.regions, args.zoom.linkSelection);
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
          conflictSuppressed={
            !zoomRegion.dormant &&
            !resolveQuickEditActiveFocusRegions(args.advanced.zoom.regions).some(
              (region) => region.id === zoomRegion.id
            )
          }
          cameraFollowDefaults={args.advanced.cameraFollowDefaults}
          cursorPath={args.cursorPath}
          cursorAvailable={args.cursorAvailable}
          cursorPending={args.cursorPending}
          spatialPreview={args.zoom.previewRegion(zoomRegion)}
          onPreview={(patch) => args.zoom.preview(zoomRegion.id, patch)}
          cutSuppressed={
            !!zoomRegion.sourceAnchor &&
            !!args.advanced.audio.voiceoverSegments?.some(
              (part) =>
                part.kind === 'cut' &&
                part.sourceStart < zoomRegion.sourceAnchor!.end &&
                part.sourceEnd > zoomRegion.sourceAnchor!.start
            )
          }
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
  cropPreview?: { file: File; time: number } | undefined;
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
  onLaneVolume(lane: 'voiceover' | 'music', volume: number): void;
  busy: boolean;
  pending: boolean;
  failed: boolean;
  onImportImage(file: File, originMediaId?: string): void;
  setBackground(
    update: (current: QuickEditAdvancedState['background']) => QuickEditAdvancedState['background']
  ): void;
}) {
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
            ...(props.onSourceFilters
              ? [
                  {
                    id: 'source-filters',
                    label: translate('videoEditor.sidebar.sourceFiltersTitle'),
                    icon: SlidersHorizontal,
                    content: (
                      <SourceImageFilterFields
                        value={props.sourceFilters}
                        disabled={props.busy}
                        onChange={props.onSourceFilters}
                        renderAdd={({ options, disabled, add }) => (
                          <ReviewPresetField
                            action
                            layout="list"
                            label={translate('videoEditor.sidebar.sourceFiltersAdd')}
                            value={null}
                            disabled={disabled}
                            options={options.map((option) => ({
                              ...option,
                              categories: [
                                translate(
                                  `gallery.videoReview.presetDrawerGroup${sourceFilterGroups[option.value]}`
                                ),
                              ],
                            }))}
                            onChange={(option) => add(option.value)}
                            renderPreview={(option, playing) => (
                              <ReviewMediaPresetPreview
                                sample={`review-filter-${option.value}`}
                                playing={playing}
                              />
                            )}
                          />
                        )}
                      />
                    ),
                  },
                ]
              : []),
            {
              id: 'window-header',
              label: translate('gallery.videoReview.windowHeader'),
              icon: PanelTop,
              content: (
                <ReviewWindowHeaderSettings
                  identity={props.headerIdentity}
                  header={props.windowHeader}
                  onChange={props.onWindowHeader}
                />
              ),
            },
            {
              id: 'background',
              label: translate('gallery.videoReview.background'),
              icon: Wallpaper,
              content: (
                <ReviewBackgroundInspector
                  background={props.background}
                  pending={props.pending}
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
            ...(props.hasOriginalAudio || props.audio.voiceover.length || props.audio.music.length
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
                      />
                    ),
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
                ? [
                    'source-filters',
                    'canvas',
                    'window-header',
                    'background',
                    'presentation',
                    'watermark',
                  ]
                : props.track === 'cursorMotion'
                  ? ['cursor-path']
                  : props.track === 'text'
                    ? ['captions']
                    : props.track === 'voiceover' ||
                        props.track === 'music' ||
                        props.track === 'originalAudio'
                      ? ['audio']
                      : []
              ).includes(section.id)
          )
        )}
      </fieldset>
    </>
  );
}
