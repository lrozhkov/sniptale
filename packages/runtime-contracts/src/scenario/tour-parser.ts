import { parseWindowHeader } from '../window-header';
import { tourPaintSchema } from './tour-paint-schema';
import { z } from 'zod';
import { isPlainRecord } from '../validation/primitives';
import { isPortableLibraryFont, portableFont } from '../validation/text';
import { isBoundedScenarioInput } from './input-bounds';
import { scenarioImageSourceSchema } from './image-source-schema';
import { GUIDE_LIMITS } from './limits';
import { TOUR_LIMITS, type TourDocument, type TourAction } from './types/tour';

const id = z
  .string()
  .min(1)
  .max(GUIDE_LIMITS.maxIdLength)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);
const label = z.string().max(GUIDE_LIMITS.maxLabelLength);
const text = z.string().max(TOUR_LIMITS.maxTextLength);
const fraction = z.number().finite().min(0).max(1);
const color = z.string().regex(/^#[a-fA-F0-9]{6}$/);
const duration = z.number().finite().positive().max(TOUR_LIMITS.maxDurationSeconds);
const highlightPhase = z
  .object({
    kind: z.enum(['none', 'fade']),
    durationMs: z.number().finite().min(100).max(1000),
  })
  .strict();
const highlightAnimation = z.object({ enter: highlightPhase, exit: highlightPhase }).strict();
const point = z.object({ x: fraction, y: fraction }).strict();
const rect = point
  .extend({ width: fraction.gt(0), height: fraction.gt(0) })
  .strict()
  .refine((value) => value.x + value.width <= 1 && value.y + value.height <= 1);
const url = text.min(1).refine((value) => {
  if (
    /\s/u.test(value) ||
    [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  )
    return false;
  try {
    const parsed = new URL(value);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
});

/** Closed navigation schema reused by authored controls and generated AI operations. */
export const tourActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('next') }).strict(),
  z.object({ kind: z.literal('previous') }).strict(),
  z.object({ kind: z.literal('end') }).strict(),
  z.object({ kind: z.literal('restart') }).strict(),
  z.object({ kind: z.literal('slide'), slideId: id }).strict(),
  z.object({ kind: z.literal('action'), actionId: id }).strict(),
  z.object({ kind: z.literal('url'), url }).strict(),
]);
const markerAppearance = z
  .object({
    color: color.nullable(),
    pulseColor: color.nullable(),
    size: z.number().finite().min(16).max(64),
  })
  .strict();
const textAppearance = z
  .object({
    font: z
      .union([
        z.literal('sans'),
        z.string().refine(isPortableLibraryFont).meta({ pattern: portableFont.source }),
      ])
      .optional(),
    surface: z
      .object({
        fillPaint: tourPaintSchema,
        surfaceCss: z.string().max(4000),
        textColor: color,
        width: z.number().finite().min(200).max(640),
        padding: z.number().finite().min(8).max(24),
        radius: z.number().finite().min(0).max(32),
      })
      .strict()
      .optional(),
    calloutGap: z.number().finite().min(0).max(120).optional(),
    presentation: z.enum(['callout', 'caption-top', 'caption-bottom']),
    alignment: z.enum(['start', 'center', 'end']),
    placement: z.enum(['auto', 'top', 'bottom', 'left', 'right']),
  })
  .strict();
const narration = z
  .object({
    assetId: id,
    duration,
    trimStart: z.number().finite().min(0),
    trimEnd: duration,
    gain: z.number().finite().min(0).max(2),
    transcript: text,
  })
  .strict()
  .refine((value) => value.trimStart < value.trimEnd && value.trimEnd <= value.duration);
const objectNarration = narration
  .safeExtend({ trigger: z.enum(['activation', 'enter']) })
  .nullable()
  .optional();
const timing = z
  .object({
    mode: z.enum(['inherit', 'manual', 'auto']),
    holdSeconds: duration,
    truncateNarration: z.boolean(),
  })
  .strict();
const image = z
  .object({
    assetId: id,
    galleryAssetId: id.nullable(),
    editDocumentId: id.nullable(),
    width: z.number().int().positive().max(GUIDE_LIMITS.maxDimension),
    height: z.number().int().positive().max(GUIDE_LIMITS.maxDimension),
    alt: text,
    source: scenarioImageSourceSchema,
  })
  .strict();

const camera = z
  .object({
    mode: z.enum(['inherit', 'off', 'auto', 'manual']),
    targetZoom: z.number().finite().min(1).max(TOUR_LIMITS.maxZoom).optional(),
    delayMs: z.number().finite().min(0).max(5000).optional(),
    durationMs: z.number().finite().min(100).max(5000).optional(),
    center: point,
    zoom: z.number().finite().min(1).max(TOUR_LIMITS.maxZoom),
  })
  .strict();

/** Per-object schemas are also the editor and AI parameter vocabulary. */
export const tourObjectSchemas = {
  hotspot: z
    .object({
      markerAppearance: markerAppearance.nullable().optional(),
      id,
      point,
      targetRect: rect.nullable(),
      label,
      text,
      visual: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('point'), pulse: z.boolean() }).strict(),
        ...(['frame', 'highlight', 'spotlight'] as const).map((kind) =>
          z
            .object({
              kind: z.literal(kind),
              rect,
              color,
              opacity: fraction,
              animation: highlightAnimation,
              strokeWidth: z.number().finite().min(1).max(12).optional(),
              radius: z.number().finite().min(0).max(32).optional(),
            })
            .strict()
        ),
      ]),
      timing: timing.optional(),
      camera: camera.optional(),
      appearance: textAppearance.nullable(),
      narration: objectNarration,
    })
    .strict(),
  annotation: z
    .object({
      id,
      text,
      anchor: point.nullable(),
      timing: timing.optional(),
      camera: camera.optional(),
      appearance: textAppearance.nullable(),
      narration: objectNarration,
    })
    .strict(),
  mask: z
    .object({
      id,
      rect,
      kind: z.enum(['blur', 'redact']),
      inheritStyle: z.boolean().optional(),
      highlightAnimation: highlightAnimation.nullable().optional(),
      paint: tourPaintSchema.optional(),
      spotlightColor: color.optional(),
      spotlightOpacity: fraction.optional(),
      blurRadius: z.number().finite().min(1).max(80).optional(),
      color,
      opacity: fraction,
      narration: objectNarration,
    })
    .strict(),
  button: z.object({ id, label, action: tourActionSchema, narration: objectNarration }).strict(),
};
const imageSlide = z
  .object({
    kind: z.literal('image'),
    id,
    title: label,
    image: image.nullable(),
    origin: z.object({ stepId: id, blockId: id }).strict().nullable(),
    requiresTargetReview: z.boolean().optional(),
    fit: z.enum(['contain', 'cover']),
    imagePlacement: z
      .object({ center: point, zoom: z.number().finite().min(1).max(TOUR_LIMITS.maxZoom) })
      .strict()
      .optional(),
    camera,
    actions: z
      .array(
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('hotspot'), object: tourObjectSchemas.hotspot }).strict(),
          z
            .object({ type: z.literal('annotation'), object: tourObjectSchemas.annotation })
            .strict(),
        ])
      )
      .max(TOUR_LIMITS.maxHotspots + TOUR_LIMITS.maxAnnotations),
    masks: z.array(tourObjectSchemas.mask).max(TOUR_LIMITS.maxMasks),
    narration: z.null(),
    timing,
  })
  .strict();
const navigationSlide = z
  .object({
    kind: z.literal('navigation'),
    id,
    title: label,
    description: text,
    background: z
      .object({ color, image: image.nullable(), paint: tourPaintSchema.optional() })
      .strict(),
    layout: z
      .object({
        width: z.number().finite().min(30).max(100),
        align: z.enum(['start', 'center', 'end']),
        vertical: z.enum(['start', 'center', 'end']),
        padding: z.number().finite().min(0).max(12),
        gap: z.number().finite().min(0).max(32),
        columns: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      })
      .strict()
      .optional(),
    buttons: z.array(tourObjectSchemas.button).max(TOUR_LIMITS.maxButtons),
    narration: narration.nullable(),
    timing,
  })
  .strict();

/** Structural schema; document admission additionally validates identity and navigation references. */
export const tourDocumentSchema = z
  .object({
    version: z.literal(2),
    backgroundMusic: z
      .object({
        assetId: id,
        duration,
        volume: fraction,
        loop: z.boolean(),
        ducking: z.object({ enabled: z.boolean(), level: fraction }).strict(),
      })
      .strict()
      .nullable()
      .optional(),
    audioResources: z
      .array(z.object({ assetId: id, duration, name: label }).strict())
      .max(TOUR_LIMITS.maxAudioResources)
      .optional(),
    id,
    stage: z
      .object({
        windowHeader: z
          .object({
            kind: z.enum(['browser', 'application']),
            style: z.enum(['windows', 'macos', 'linux']),
            theme: z.enum(['light', 'dark']),
            title: z.string().max(512),
            url: z.string().max(2048),
            faviconEnabled: z.boolean(),
            faviconSource: z.enum(['site', 'file']).optional(),
            faviconDataUrl: z.string().max(90_000).optional(),
          })
          .strict()
          .refine((value) => parseWindowHeader(value) !== null)
          .optional(),
        aspect: z.enum(['16:9', '4:3', '9:16']),
        background: color,
        paint: tourPaintSchema.optional(),
        image: image.nullable().optional(),
        imageFit: z.enum(['contain', 'cover']).optional(),
      })
      .strict(),
    style: z
      .object({
        accent: color,
        text: color,
        surface: color,
        textAppearance,
        hotspotAppearance: textAppearance.optional(),
        markerAppearance: markerAppearance.optional(),
        maskDefaults: z
          .object({
            highlight: z
              .object({
                paint: tourPaintSchema,
                opacity: fraction,
                animation: highlightAnimation.optional(),
              })
              .strict(),
            spotlight: z.object({ color, opacity: fraction }).strict(),
            blur: z.object({ radius: z.number().finite().min(1).max(80) }).strict(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    playback: z
      .object({
        autoplay: z.boolean(),
        loop: z.boolean(),
        minimumHoldSeconds: duration,
        autoZoom: z.boolean(),
      })
      .strict(),
    transition: z
      .object({
        kind: z.enum(['none', 'fade', 'slide']),
        durationMs: z.number().int().min(0).max(2000),
        hotspotTravelMs: z.number().int().min(0).max(2000),
      })
      .strict(),
    slides: z
      .array(z.discriminatedUnion('kind', [imageSlide, navigationSlide]))
      .max(TOUR_LIMITS.maxSlides),
    endScreen: z
      .object({
        enabled: z.boolean(),
        title: label,
        description: text,
        button: z.object({ label, url }).strict().nullable(),
        restart: z.boolean(),
      })
      .strict(),
  })
  .strict();

/** Unsupported documents are never silently replaced with an empty tour. */
export type TourParseResult =
  | { status: 'ok'; document: TourDocument }
  | { status: 'invalid' }
  | { status: 'unsupported'; version: number };

/** Validates a detached tour with no storage, migration, media acquisition or navigation effects. */
export function parseTourDocument(value: unknown): TourParseResult {
  if (!isBoundedScenarioInput(value) || !isPlainRecord(value)) return { status: 'invalid' };
  const version = value['version'];
  if (typeof version === 'number' && Number.isSafeInteger(version) && version > 0 && version !== 2)
    return { status: 'unsupported', version };
  const result = tourDocumentSchema.safeParse(value);
  if (!result.success || !validReferences(result.data)) return { status: 'invalid' };
  return { status: 'ok', document: result.data };
}

function validReferences(document: TourDocument): boolean {
  const audio = new Map<string, number>();
  for (const resource of document.audioResources ?? []) {
    if (audio.has(resource.assetId)) return false;
    audio.set(resource.assetId, resource.duration);
  }
  const music = document.backgroundMusic;
  if (music) {
    if (audio.has(music.assetId) && audio.get(music.assetId) !== music.duration) return false;
    audio.set(music.assetId, music.duration);
  }
  for (const slide of document.slides) {
    const objects =
      slide.kind === 'image'
        ? [...slide.actions.map((entry) => entry.object), ...slide.masks]
        : slide.buttons;
    for (const target of [slide, ...objects]) {
      const voice = target.narration;
      if (!voice) continue;
      if (audio.has(voice.assetId) && audio.get(voice.assetId) !== voice.duration) return false;
      audio.set(voice.assetId, voice.duration);
    }
  }
  for (const slide of document.slides) {
    const image = slide.kind === 'image' ? slide.image : slide.background.image;
    if (image && audio.has(image.assetId)) return false;
  }
  if (document.stage.image && audio.has(document.stage.image.assetId)) return false;
  const ids = new Set([document.id]);
  const slides = new Set(document.slides.map((slide) => slide.id));
  const claim = (value: string) => {
    if (ids.has(value)) return false;
    ids.add(value);
    return true;
  };
  const actionExists = (action: TourAction) =>
    action.kind !== 'slide' || slides.has(action.slideId);
  for (const slide of document.slides) {
    if (!claim(slide.id)) return false;
    if (slide.kind === 'navigation') {
      if (!slide.buttons.every((button) => claim(button.id) && actionExists(button.action)))
        return false;
    } else {
      if (
        ![...slide.actions.map((entry) => entry.object), ...slide.masks].every((item) =>
          claim(item.id)
        )
      )
        return false;
      if (
        slide.actions.filter((entry) => entry.type === 'hotspot').length >
          TOUR_LIMITS.maxHotspots ||
        slide.actions.filter((entry) => entry.type === 'annotation').length >
          TOUR_LIMITS.maxAnnotations
      )
        return false;
    }
  }
  return true;
}
