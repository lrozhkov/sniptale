import type { VideoSourceStyle } from '../project/scene/source-styles';
import { projectQuickEditSourceStyles } from './advanced/source-style';
import type { ReviewTimeSegment } from './time-segment';
import type { ReviewProjectTimelinePlan } from './project-timeline';
import type {
  VideoProject,
  VideoProjectAsset,
  VideoProjectVideoClip,
} from '../project/types/model';
import { isVideoProjectAsset } from '../project/validation/assets';
import { VideoMediaFitMode } from '../project/types';
import { fitQuickEditSourceCrop } from './advanced/canvas';
import { computeQuickEditSceneLayout, computeQuickEditSceneSize } from './advanced/scene';
import type { QuickEditAdvancedContent, QuickEditUiState } from './advanced/types';
import type { ReviewSource } from './types';

type SceneField = 'background' | 'canvas' | 'windowHeader' | 'watermark' | 'scene-assets';

/** Admitted material supplied by the existing resource-acquisition workflow. */
export interface ReviewProjectSceneImageResource {
  reviewAssetId: string;
  asset: VideoProjectAsset;
}

/** Include retained images independently of their current display mode. */
export function reviewProjectSceneImageReferences(content: QuickEditAdvancedContent): string[] {
  const background = content.background;
  return [
    ...new Set([
      ...(background.enabled && background.type === 'image' ? [background.assetId] : []),
      ...(background.rememberedImage ? [background.rememberedImage.assetId] : []),
      ...(content.sourceStyles ?? []).flatMap(({ background: fill }) => [
        ...(fill?.enabled && fill.type === 'image' ? [fill.assetId] : []),
        ...(fill?.rememberedImage ? [fill.rememberedImage.assetId] : []),
      ]),
      ...(content.watermark?.image ? [content.watermark.image.assetId] : []),
    ]),
  ];
}

function planSceneImages(
  content: QuickEditAdvancedContent,
  supplied: readonly ReviewProjectSceneImageResource[]
): Map<string, VideoProjectAsset> | null {
  const references = new Set(reviewProjectSceneImageReferences(content));
  if (supplied.length !== references.size) return null;
  const images = new Map<string, VideoProjectAsset>();
  const ids = new Set<string>();
  for (const { reviewAssetId, asset } of supplied) {
    if (
      !references.has(reviewAssetId) ||
      images.has(reviewAssetId) ||
      !isVideoProjectAsset(asset) ||
      ids.has(asset.id) ||
      asset.type !== 'IMAGE' ||
      !asset.id ||
      asset.source.kind !== 'project-asset' ||
      !/^project-asset:\S{1,242}$/u.test(reviewAssetId) ||
      asset.source.projectAssetId !== reviewAssetId.slice('project-asset:'.length) ||
      !Number.isInteger(asset.metadata.width) ||
      asset.metadata.width <= 0 ||
      !Number.isInteger(asset.metadata.height) ||
      asset.metadata.height <= 0 ||
      asset.metadata.duration !== null ||
      asset.metadata.hasAudio ||
      !asset.metadata.mimeType.startsWith('image/')
    )
      return null;
    images.set(reviewAssetId, structuredClone(asset));
    ids.add(asset.id);
  }
  const watermark = content.watermark?.image;
  if (watermark) {
    const image = images.get(watermark.assetId);
    if (
      !image ||
      image.metadata.width !== watermark.width ||
      image.metadata.height !== watermark.height
    )
      return null;
  }
  return images;
}

/** Preserve shared motion, zoom and blur settings independently of the selected fill. */
function convertedBackgroundSettings(
  background: QuickEditAdvancedContent['background'],
  enabled: boolean,
  inactiveLayout: QuickEditAdvancedContent['background']['rememberedLayout']
) {
  return {
    ...(background.motion ? { motion: structuredClone(background.motion) } : {}),
    ...(background.zoomBehavior !== 'window'
      ? { zoomBehavior: background.zoomBehavior ?? 'fixed' }
      : {}),
    ...(!enabled ? { enabled: false as const } : {}),
    ...(background.enabled && background.layout.blur !== undefined
      ? { blur: background.layout.blur }
      : inactiveLayout?.blur !== undefined
        ? { blur: inactiveLayout.blur }
        : {}),
    ...(background.enabled && background.rememberedLayout?.blur !== undefined
      ? { rememberedBlur: background.rememberedLayout.blur }
      : {}),
  };
}

function convertedBackground(
  background: QuickEditAdvancedContent['background'],
  images: ReadonlyMap<string, VideoProjectAsset>,
  enabled: boolean,
  inactiveLayout: QuickEditAdvancedContent['background']['rememberedLayout']
): NonNullable<VideoProject['sceneBackground']> {
  const paint = background.rememberedPaint;
  const remembered = {
    ...(paint ? { [paint.kind]: structuredClone(paint) } : {}),
    ...(background.rememberedImage
      ? {
          image: {
            kind: 'image' as const,
            assetId: images.get(background.rememberedImage.assetId)!.id,
            imageFit: background.rememberedImage.imageFit,
          },
        }
      : {}),
  };
  const fill =
    background.enabled && background.type === 'image'
      ? {
          kind: 'image' as const,
          assetId: images.get(background.assetId)!.id,
          imageFit: background.imageFit,
        }
      : background.enabled && background.type === 'gradient'
        ? { kind: 'gradient' as const, gradient: structuredClone(background.gradient) }
        : {
            kind: 'solid' as const,
            color:
              background.enabled && background.type === 'solid' ? background.color : '#000000ff',
          };
  const retainedFill =
    !background.enabled && background.rememberedPaint
      ? structuredClone(background.rememberedPaint)
      : fill;
  return {
    ...retainedFill,
    ...convertedBackgroundSettings(background, enabled, inactiveLayout),
    ...(Object.keys(remembered).length ? { remembered } : {}),
  };
}

/** Map supported authored scene fields into the existing editable Native scene and media fields. */
export function planReviewProjectScene(args: {
  content: QuickEditAdvancedContent;
  ui: QuickEditUiState;
  source: ReviewSource;
  imageAssets?: readonly ReviewProjectSceneImageResource[];
}):
  | { status: 'blocked'; fields: SceneField[] }
  | {
      status: 'prepared';
      assets: VideoProjectAsset[];
      scene: Pick<VideoProject, 'width' | 'height' | 'sceneBackground'> &
        Partial<Pick<VideoProject, 'watermark' | 'watermarkEnabled' | 'rememberedCanvas'>>;
      video: Pick<VideoProjectVideoClip, 'transform' | 'fitMode'> &
        Partial<
          Pick<
            VideoProjectVideoClip,
            | 'sourceFilters'
            | 'sourceCrop'
            | 'rememberedSourceCrop'
            | 'windowHeader'
            | 'rememberedWindowHeader'
            | 'rememberedWindowLayout'
            | 'windowCornerRadius'
            | 'shadowIntensity'
            | 'shadowColor'
            | 'shadowMode'
          >
        >;
    } {
  const { content, ui, source } = args;
  const background = content.background;
  const enabled = ui.mode === 'advanced' && background.enabled;
  const inactiveLayout =
    ui.mode === 'basic' && background.enabled ? background.layout : background.rememberedLayout;
  const images = planSceneImages(content, args.imageAssets ?? []);
  if (!images) return { status: 'blocked', fields: ['scene-assets'] };
  const input = {
    source,
    background: enabled ? background : { enabled: false as const },
    ...(ui.mode === 'advanced' && content.canvas ? { canvas: content.canvas } : {}),
    ...(ui.mode === 'advanced' && content.windowHeader
      ? { windowHeader: content.windowHeader }
      : {}),
  };
  const size = computeQuickEditSceneSize(input);
  const layout = computeQuickEditSceneLayout({
    ...input,
    output: size,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });
  return {
    status: 'prepared',
    assets: [...images.values()],
    scene: {
      width: size.width,
      height: size.height,
      ...(ui.mode === 'basic' && content.canvas
        ? { rememberedCanvas: { width: content.canvas.width, height: content.canvas.height } }
        : {}),
      ...(ui.mode === 'basic' && content.watermark && content.watermark.mode !== 'none'
        ? { watermarkEnabled: false as const }
        : {}),
      ...(content.watermark
        ? {
            watermark: {
              ...structuredClone(content.watermark),
              ...(content.watermark.image
                ? {
                    image: {
                      ...structuredClone(content.watermark.image),
                      assetId: `project-asset:${images.get(content.watermark.image.assetId)!.id}`,
                    },
                  }
                : {}),
            },
          }
        : {}),
      sceneBackground: convertedBackground(background, images, enabled, inactiveLayout),
    },
    video: {
      transform: { ...layout.windowRect, rotation: 0, opacity: 1 },
      fitMode: VideoMediaFitMode.CONTAIN,
      ...(inactiveLayout
        ? {
            rememberedWindowLayout: {
              padding: inactiveLayout.padding,
              windowCornerRadius: inactiveLayout.cornerRadius,
              ...(inactiveLayout.shadow
                ? {
                    shadowIntensity: inactiveLayout.shadow.intensity,
                    shadowColor: inactiveLayout.shadow.color,
                    shadowMode: 'BACKDROP' as const,
                  }
                : {}),
            },
          }
        : {}),
      ...(content.sourceFilters ? { sourceFilters: structuredClone(content.sourceFilters) } : {}),
      ...(layout.sourceCrop ? { sourceCrop: layout.sourceCrop } : {}),
      ...(ui.mode === 'basic' && content.canvas?.crop
        ? {
            rememberedSourceCrop: fitQuickEditSourceCrop(
              source,
              content.canvas,
              content.canvas.crop
            ),
          }
        : {}),
      ...(content.windowHeader
        ? ui.mode === 'advanced'
          ? { windowHeader: structuredClone(content.windowHeader) }
          : { rememberedWindowHeader: structuredClone(content.windowHeader) }
        : {}),
      ...(enabled && background.enabled
        ? {
            windowCornerRadius: background.layout.cornerRadius,
            ...(background.layout.shadow
              ? {
                  shadowIntensity: background.layout.shadow.intensity,
                  shadowColor: background.layout.shadow.color,
                  shadowMode: 'BACKDROP' as const,
                }
              : {}),
          }
        : {}),
    },
  };
}

/** Project Gallery spans once. Native playback derives the run boundaries from current clips. */
export function bindReviewSourceStyles(
  timeline: ReviewProjectTimelinePlan,
  content: QuickEditAdvancedContent,
  segments: readonly ReviewTimeSegment[],
  resources: readonly ReviewProjectSceneImageResource[],
  hidden: boolean
) {
  if (!content.sourceStyles?.length) return;
  const images = new Map(resources.map(({ reviewAssetId, asset }) => [reviewAssetId, asset]));
  const windows = projectQuickEditSourceStyles(content.sourceStyles, segments);
  const holds = new Map(
    segments.filter((part) => part.freezeId).map((part) => [part.freezeId, part])
  );
  const recipes = new Map<string, Omit<VideoSourceStyle, 'start' | 'end'>>();
  for (const window of windows) {
    const { style } = window;
    let recipe = recipes.get(style.id);
    if (!recipe) {
      const fill = style.background;
      const layout = fill?.enabled ? fill.layout : fill?.rememberedLayout;
      recipe = {
        id: style.id,
        ...(hidden ? { disabled: true } : {}),
        ...(style.inherit?.windowHeader
          ? {}
          : { windowHeader: structuredClone(style.windowHeader ?? null) }),
        ...(style.inherit?.sourceFilters
          ? {}
          : { sourceFilters: structuredClone(style.sourceFilters ?? null) }),
        ...(fill
          ? {
              background: {
                fill: convertedBackground(fill, images, fill.enabled, fill.rememberedLayout),
                layout: {
                  padding: layout?.padding ?? 0,
                  windowCornerRadius: layout?.cornerRadius ?? 0,
                  ...(layout?.shadow
                    ? {
                        shadowIntensity: layout.shadow.intensity,
                        shadowColor: layout.shadow.color,
                        shadowMode: 'BACKDROP' as const,
                      }
                    : {}),
                },
              },
            }
          : {}),
        ...(style.enter ? { enter: structuredClone(style.enter) } : {}),
        ...(style.exit ? { exit: structuredClone(style.exit) } : {}),
      };
      recipes.set(style.id, recipe);
    }
    const hold = holds.get(window.freezeId);
    if (hold) {
      const owner =
        timeline.videoClips[
          timeline.slices.findIndex((slice) => slice.segment.freezeId === hold.freezeId)
        ] ??
        timeline.videoClips
          .flatMap((clip) => clip.disabledFreezes ?? [])
          .find((item) => item.id === hold.freezeId);
      if (owner) {
        owner.sourceStyles ??= [];
        owner.sourceStyles.push({
          ...recipe,
          start: window.start - hold.resultStart,
          end: window.end - hold.resultStart,
        });
      }
      continue;
    }
    const moving = timeline.videoClips.filter((clip) => !clip.playbackWindow);
    const targets = moving.filter(
      (clip) =>
        window.sourceStart < clip.sourceStart + clip.sourceDuration &&
        clip.sourceStart < window.sourceEnd
    );
    if (!targets.length) {
      const dormant = moving.find((clip) => clip.sourceStart >= window.sourceEnd) ?? moving.at(-1);
      if (dormant) targets.push(dormant);
    }
    for (const clip of targets) {
      clip.sourceStyles ??= [];
      clip.sourceStyles.push({
        ...recipe,
        start: window.sourceStart,
        end: window.sourceEnd,
      });
    }
  }
}
