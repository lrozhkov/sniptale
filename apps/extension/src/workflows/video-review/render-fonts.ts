import {
  isLibraryFont,
  libraryFontFamily,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import { prepareReviewAnnotationTextFonts } from '../../features/video/composition/draw/annotation-text-fonts';
import type { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { projectReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/timing';
import { previousInstant } from '../../features/video/review/montage/clock';
import { projectReviewTextFragment } from '../../features/video/review/text-projection';
import type { ReviewTextFragment } from '../../features/video/review/text-types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { getPreparedFont, LibraryFontUnavailable, prepareLibraryFonts } from '../fonts/prepare';
import { QuickEditExportUnavailable } from './export-unavailable';
import type { PreviewScene } from './preview-scene';
import type { ReviewSequenceExecution } from './sequence-frame-types';

type TitleClips = Parameters<typeof prepareReviewAnnotationTextFonts>[0];
type CaptionInput = NonNullable<PreviewScene['captions']> & {
  project?(fragment: ReviewTextFragment): ReturnType<typeof projectReviewTextFragment>;
};
type Span = { start: number; end: number };
type ExportRange = Span | { time: number } | 'bookend';
type LayerSchedule = {
  montage: ReviewSequenceExecution;
  positions: Iterable<{ resultTime: number }>;
};

function intersects(range: ExportRange, span: Span) {
  if (range === 'bookend') return false;
  return 'time' in range
    ? span.start <= range.time && range.time < span.end
    : span.start < range.end && range.start < span.end;
}

/** CSS specimens and canvas layout use the same fallback stack. */
export function reviewCaptionFontFamily(font: LibraryFont | undefined) {
  const fallback = '"Sniptale Text", ui-sans-serif, system-ui, sans-serif';
  return font ? `${libraryFontFamily(font)}, ${fallback}` : fallback;
}

/** Keep the document's global clock while admitting only visible, contributing fragments. */
export function reviewCaptionFonts(input: CaptionInput, range?: ExportRange) {
  const usage = new Map<LibraryFont | undefined, string>();
  const { document, settings, segments, project } = input;
  if (!settings?.enabled || !document) return usage;
  for (const fragment of document.fragments) {
    if (!fragment.showInVideo || !fragment.text.trim()) continue;
    const { ranges } = project?.(fragment) ?? projectReviewTextFragment(fragment, segments);
    if (!ranges.length || (range && !ranges.some((span) => intersects(range, span)))) continue;
    const { font } = fragment.style ?? settings.style;
    usage.set(font, (usage.get(font) ?? '') + fragment.text);
  }
  return usage;
}

/** Initial, retained and inline title layouts wait for this document's registered face. */
export async function prepareReviewTitleFonts(clips: TitleClips, signal: AbortSignal) {
  const ids = new Set<LibraryFont>();
  for (const clip of clips ?? []) {
    const id = clip.appearance?.family;
    if (clip.enabled && clip.text.trim() && isLibraryFont(id)) ids.add(id);
  }
  if (ids.size) await prepareLibraryFonts([...ids], { signal });
  return prepareReviewAnnotationTextFonts(clips, signal, (id) => !!getPreparedFont(id));
}

function watermarkFont(settings: PreviewScene['watermark']) {
  return settings?.mode === 'text' && settings.text.value ? settings.text.font : undefined;
}

/** Resolve the face before either cache measurement or direct overlay painting. */
export function prepareReviewWatermarkFont(
  settings: PreviewScene['watermark'],
  signal: AbortSignal
) {
  const font = watermarkFont(settings);
  return isLibraryFont(font) ? prepareLibraryFonts([font], { signal }) : undefined;
}

/** A material binding can target another layer and can survive on just one side of a join. */
function addLayerFonts(
  ids: Set<LibraryFont>,
  { montage, positions }: LayerSchedule,
  range: Exclude<ExportRange, 'bookend'>,
  signal: AbortSignal
) {
  const { layerContext, projection, boundaries } = montage;
  const titles = layerContext?.content?.annotationEffects?.textClips;
  if (!titles?.length || layerContext?.eventsOnly) return;
  const fonts = new Map<string, LibraryFont>();
  for (const title of titles) {
    const family = title.appearance?.family;
    if (title.enabled && title.text.trim() && isLibraryFont(family) && !ids.has(family))
      fonts.set(title.id, family);
  }
  if (!fonts.size) return;
  // Avoid walking the output schedule for canvas-only titles and disabled graphics lanes.
  const { tracks } = montage.sequence;
  const visible = new Set(
    tracks
      .filter((track) => track.visible && !track.hiddenLanes?.includes('annotationEffects'))
      .map((track) => track.id)
  );
  const pending = new Set<string>();
  for (const track of tracks)
    for (const owner of [track, ...track.clips])
      for (const link of owner.bindings ?? [])
        if (
          link.kind === 'label' &&
          link.position === 'layer' &&
          fonts.has(link.itemId) &&
          visible.has(link.positionTrackId ?? track.id)
        )
          pending.add(link.itemId);
  if (!pending.size) return;
  // Use the same incoming microsecond boundary and retained endpoints as planSequenceFrame.
  const samples = 'time' in range ? [{ resultTime: range.time }] : positions;
  for (const { resultTime } of samples) {
    signal.throwIfAborted();
    if ('start' in range && (resultTime < range.start || resultTime >= range.end)) continue;
    const instant = boundaries.get(Math.round(resultTime * 1e6)) ?? resultTime;
    const at = instant >= projection.duration ? previousInstant(projection.duration) : instant;
    for (const layer of projection.frameAt(at).layers) {
      if (layer.opacity <= 0 || !visible.has(layer.trackId)) continue;
      for (const sample of layer.join ? [layer.join.left, layer.join.right] : [layer]) {
        for (const { binding } of sample.bindings) {
          if (binding.kind !== 'label' || !pending.delete(binding.itemId)) continue;
          ids.add(fonts.get(binding.itemId)!);
          if (!pending.size) return;
        }
      }
    }
  }
}

/** Strict admission precedes encoding. Missing, unrelated faces never block a separate range. */
export async function prepareReviewExportFonts(
  effective: Pick<
    ReturnType<typeof resolveQuickEditEffectiveState>,
    'annotationEffects' | 'captions' | 'text' | 'watermark'
  >,
  segments: readonly ReviewTimeSegment[],
  range: ExportRange,
  signal: AbortSignal,
  layers?: LayerSchedule
) {
  signal.throwIfAborted();
  const ids = new Set<LibraryFont>();
  const watermark = watermarkFont(effective.watermark);
  if (isLibraryFont(watermark)) ids.add(watermark);
  if (range !== 'bookend') {
    const captions = reviewCaptionFonts(
      { document: effective.text, settings: effective.captions, segments },
      range
    );
    for (const font of captions.keys()) if (font) ids.add(font);
    for (const clip of effective.annotationEffects?.textClips ?? []) {
      const family = clip.appearance?.family;
      if (!clip.enabled || !clip.text.trim() || !isLibraryFont(family)) continue;
      if (
        projectReviewAnnotationTextClip(clip, segments).slices.some((span) =>
          intersects(range, span)
        )
      )
        ids.add(family);
    }
    if (layers) addLayerFonts(ids, layers, range, signal);
  }
  try {
    if (ids.size) await prepareLibraryFonts([...ids], { strict: true, signal });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof LibraryFontUnavailable)
      throw new QuickEditExportUnavailable(['font-unavailable']);
    throw error;
  }
  const titles = layers?.montage.layerContext?.content?.annotationEffects?.textClips;
  if (range !== 'bookend' && titles?.length)
    await prepareReviewAnnotationTextFonts(titles, signal, (id) => !!getPreparedFont(id));
}
