import {
  activeLayerStyle,
  layerStyleSchema,
  type LayerStyle,
} from '../annotation-effects/layer-style';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseWindowHeaderPresentation } from '@sniptale/runtime-contracts/window-header';
import { z } from 'zod';
import { parseSourceImageFilterStack } from '../../../image-filters/contract';
import { MAX_AUDIO_FADE_SECONDS } from '../../audio/fades';
import { isCameraAppearance, isCameraCrop } from '../../project/camera/appearance';
import { isCameraShadowDirection } from '../../project/camera/shadow-direction';
import { CAMERA_SPLIT_RATIOS } from '../../project/camera/split';
import { parseQuickEditShadow } from '../advanced/shadow-validation';
import { MAX_QUICK_EDIT_SOURCE_STYLES } from '../advanced/source-style';
import { parseQuickEditSourceStyleTransition } from '../advanced/source-style-transitions';
import { audioClipFields } from '../advanced/types';
import {
  loadQuickEditAdvancedContentState,
  parseBackgroundSettings,
  parseOriginalAudio,
} from '../advanced/validation';
import { sameReviewValue } from '../history-value';
import { parseSequenceSourceFacts } from '../source-identity';
import { readSpeedRamps, storedSpeedRamp, type RampFormat } from '../speed-ramp-storage';
import { isSequenceRate } from '../speed';
import { parseReviewTransitionSettings } from '../transition-edit';
import { spanDuration } from './clock';
import { isCanonicalReviewVisualAnchor, parseReviewVisualAnchor } from '../visual-anchor';
import { validateSequence, type SequenceCommand } from './commands';
import { clipFramingSchema } from './framing';
import type { SequenceChange } from './history';
import {
  sequenceActions,
  videoOutputLanes,
  type ReviewSequence,
  type SequenceClip,
  type SequenceTrack,
  type SequenceMediaSpan,
  type SequenceRange,
} from './model';

/** Paint accepts equivalent spellings. Preserve the authored text for exact history comparison. */
function keepPaintColors(input: unknown, parsed: unknown) {
  if (Array.isArray(parsed) && Array.isArray(input)) {
    parsed.forEach((value, i) => keepPaintColors(input[i], value));
  } else if (isRecord(parsed) && isRecord(input)) {
    for (const [key, value] of Object.entries(parsed)) {
      const original = input[key];
      if (
        key === 'color' &&
        typeof original === 'string' &&
        normalizePaintColor(original) === value
      )
        parsed[key] = original;
      else keepPaintColors(original, value);
    }
  }
}

/** Existing owners can drop legacy fields or clamp values. Both are invalid for this format. */
function stored<T>(parse: (value: unknown) => T | null, paint = false) {
  return z.unknown().transform((value, context) => {
    const parsed = parse(value);
    if (paint) keepPaintColors(value, parsed);
    if (parsed !== null && sameReviewValue(value, parsed)) return parsed;
    context.addIssue({ code: 'custom', message: 'invalid-stored-value' });
    return z.NEVER;
  });
}

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value === value.trim());
const time = z.number().nonnegative();
const unit = z.number().min(0).max(1);
const offset = z
  .number()
  .min(-audioClipFields.sourceOffset.max)
  .max(audioClipFields.sourceOffset.max);
const volume = z.number().min(audioClipFields.volume.min).max(audioClipFields.volume.max);
const speedMode = z.enum(['speed', 'mute']).exactOptional();
const phase = { phaseIn: time.exactOptional(), phaseOut: time.exactOptional() };
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const distinct = (items: readonly { id: string }[]) => unique(items.map((item) => item.id));
const positive = (item: SequenceRange) => item.start < item.end;
const disjoint = (items: readonly SequenceRange[]) =>
  items.every((item, index) => !index || items[index - 1]!.end <= item.start);

const sources = z
  .array(
    z
      .strictObject({
        id,
        assetId: id,
        mediaId: id.exactOptional(),
        hasAudio: z.boolean(),
        duration: z.number(),
        width: z.number(),
        height: z.number(),
        mimeType: z.string(),
        size: z.number(),
        recording: z
          .strictObject({
            id,
            groupId: id,
            role: z.enum(['display', 'camera', 'microphone', 'system']),
            startedAt: time.exactOptional(),
            sharedAudioId: id.exactOptional(),
          })
          .exactOptional(),
      })
      .refine((value) => parseSequenceSourceFacts(value) !== null)
  )
  .refine(distinct);

const background = stored(parseBackgroundSettings, true);
const header = stored(parseWindowHeaderPresentation);
const filters = stored(parseSourceImageFilterStack);
const appearance = z.strictObject({
  background,
  windowHeader: header.exactOptional(),
  sourceFilters: filters.exactOptional(),
});
const override = z.strictObject({
  background: background.exactOptional(),
  windowHeader: header.nullable().exactOptional(),
  sourceFilters: filters.nullable().exactOptional(),
});
const edge = stored(parseQuickEditSourceStyleTransition).exactOptional();
const fade = time.max(MAX_AUDIO_FADE_SECONDS);

/** A cut stores intervals relative to its start. A crossing interval can begin before zero. */
function intervals(start: z.ZodNumber) {
  const range = { start, end: time.positive() };
  const style = z.strictObject({
    binding: z.enum(['timeline', 'recording']).exactOptional(),
    ...range,
    id,
    ...phase,
    appearance: override,
    enter: edge,
    exit: edge,
  });
  const gain = z.strictObject({ ...range, id, ...phase, volume, fadeIn: fade, fadeOut: fade });
  return {
    styles: z
      .array(style.refine(positive))
      .max(MAX_QUICK_EDIT_SOURCE_STYLES)
      .refine(distinct)
      .refine(disjoint),
    gains: z.array(gain.refine(positive)).refine(distinct).refine(disjoint),
    hidden: z.array(z.strictObject(range).refine(positive)).refine(disjoint),
  };
}
const live = intervals(time);

export function isSequenceAppearance(
  value: unknown
): value is import('./model').AppearanceOverride {
  return override.safeParse(value).success;
}

export function isSequenceStyle(value: unknown): value is import('./model').SequenceStyle {
  return live.styles.safeParse([value]).success;
}

export function isSequenceGain(value: unknown): value is import('./model').SequenceGain {
  return live.gains.safeParse([value]).success;
}

export function isSequenceAudioSettings(
  value: unknown
): value is import('./audio').SequenceAudioSettings {
  return (
    isRecord(value) &&
    !('mutes' in value || 'ranges' in value) &&
    sameReviewValue(value, parseOriginalAudio(value))
  );
}
const backgrounds = z
  .array(z.strictObject({ id, start: time, end: time }).refine(positive))
  .refine(distinct);

const crop = { zoom: z.number(), panX: z.number(), panY: z.number() };
const decoration = z.strictObject({
  appearance: z
    .strictObject({
      ...crop,
      shape: z.enum(['rounded', 'soft', 'ellipse', 'circle']),
      roundness: z.number(),
    })
    .refine(isCameraAppearance),
  mirrored: z.boolean(),
  shadow: stored(parseQuickEditShadow, true).exactOptional(),
  shadowDirection: z
    .strictObject({
      mode: z.enum(['classic', 'angle', 'center', 'nearest-edge']),
      angle: z.number(),
    })
    .refine(isCameraShadowDirection)
    .exactOptional(),
});
const placement = z
  .strictObject({
    x: unit,
    y: unit,
    width: unit.min(Number.EPSILON),
    height: unit.min(Number.EPSILON),
  })
  .refine((box) => box.x + box.width <= 1 + 1e-9 && box.y + box.height <= 1 + 1e-9);
const position = {
  cameraHidden: z.boolean().exactOptional(),
  layout: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.enum(['window', 'full']) }),
    z.strictObject({ kind: z.literal('pair'), partnerId: id }),
    z
      .strictObject({
        kind: z.enum(['grid', 'column']),
        partnerIds: z.array(id).min(1).refine(unique),
        ownerIndex: z.number().int().nonnegative().exactOptional(),
      })
      .refine((layout) => (layout.ownerIndex ?? 0) <= layout.partnerIds.length),
  ]),
  placement,
  crop: z.strictObject(crop).refine(isCameraCrop).exactOptional(),
  gridColumns: z.number().int().nonnegative().exactOptional(),
  lastRow: z.enum(['start', 'center', 'end']).exactOptional(),
  columnLimit: z.number().int().positive().exactOptional(),
  gridFlow: z.enum(['auto', 'rows', 'columns']).exactOptional(),
  stripSide: z.enum(['left', 'right', 'top', 'bottom']).exactOptional(),
  split: z.enum(['left', 'right', 'top', 'bottom']).nullable().exactOptional(),
  screenBehavior: z.enum(['shrink', 'shift', 'overlay']).exactOptional(),
  splitFraming: z
    .strictObject({
      ratio: z.enum(CAMERA_SPLIT_RATIOS),
      screenPan: z.strictObject({ x: z.number().min(-1).max(1), y: z.number().min(-1).max(1) }),
    })
    .exactOptional(),
};
const positionKey = z.strictObject({
  ...position,
  id,
  time,
  transition: z.strictObject({
    type: z.enum(['none', 'ease-in-out', 'shrink']),
    duration: time.max(60),
  }),
});
const positions = z
  .array(positionKey)
  .refine(distinct)
  .refine((items) => items.every((item, i) => !i || items[i - 1]!.time < item.time));
const basePosition = z.strictObject(position);

export function isSequencePosition(value: unknown) {
  return basePosition.safeParse(value).success || positionKey.safeParse(value).success;
}

export function isSequenceDecoration(value: unknown) {
  return decoration.safeParse(value).success;
}

const span = {
  id,
  sourceId: id,
  start: time,
  sourceStart: time,
  sourceEnd: time,
  rate: z.number().refine(isSequenceRate),
  ramp: storedSpeedRamp.exactOptional(),
  holds: z
    .array(
      z.strictObject({
        id,
        at: time,
        frameTime: time,
        frameDuration: time.positive().max(172800),
        origin: z.strictObject({ id, offset: time.max(600) }).exactOptional(),
        duration: time.positive().max(600),
        shiftAudio: z.boolean(),
        shiftCamera: z.boolean(),
      })
    )
    .refine(distinct),
};
function validSpan(value: SequenceMediaSpan) {
  if (value.sourceStart > value.sourceEnd || (value.ramp && 'still' in value)) return false;
  try {
    const duration = spanDuration(value);
    return (
      duration > 0 &&
      Number.isFinite(value.start + duration) &&
      value.holds.every(
        (hold, index) =>
          hold.at >= (value.holds[index - 1]?.at ?? value.sourceStart) && hold.at <= value.sourceEnd
      )
    );
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

const requested = z.strictObject({ start: time, end: time }).refine(positive).exactOptional();
const cut = z.discriminatedUnion('mode', [
  z.strictObject({ id, mode: z.literal('background'), requested }),
  z.strictObject({
    id,
    mode: z.literal('ripple'),
    requested,
    saved: z.strictObject({ positions, ...intervals(z.number()) }).exactOptional(),
  }),
]);
const target = {
  itemId: id,
  kind: z.enum(['focus', 'effect', 'label', 'shape', 'cursor', 'press', 'caption']),
};
const unplaced = z.array(z.strictObject(target));
const bindings = z
  .array(
    z.strictObject({
      id,
      ...target,
      anchor: stored((value) => {
        const spans = parseReviewVisualAnchor(value, 172800, { format: readSpeedRamps });
        return spans && isCanonicalReviewVisualAnchor(spans) ? spans : null;
      }).exactOptional(),
      time: z.enum(['material', 'project']),
      position: z.enum(['layer', 'canvas']),
      positionTrackId: id.exactOptional(),
      timingOffset: z.number().min(-172800).max(172800).exactOptional(),
    })
  )
  .min(1)
  .refine(distinct)
  .exactOptional();
const clips = z
  .array(
    z
      .strictObject({
        ...span,
        occurrenceId: id,
        framing: clipFramingSchema.exactOptional(),
        followers: z
          .array(
            z.strictObject({
              kind: z.enum(['music', 'voiceover', 'sound', 'caption']),
              itemId: id,
              at: time,
            })
          )
          .min(1)
          .exactOptional(),
        still: z.literal(true).exactOptional(),
        fadeIn: time.positive().max(172800).exactOptional(),
        fadeOut: time.positive().max(172800).exactOptional(),
        cut: cut.exactOptional(),
        appearance: override.exactOptional(),
        bindings,
        syncOffset: z.number().min(-86400).max(86400).exactOptional(),
        audio: z
          .strictObject({
            offset: offset.exactOptional(),
            volume: volume.exactOptional(),
            fadeIn: fade.exactOptional(),
            fadeOut: fade.exactOptional(),
            speedMode,
            muted: z.boolean().exactOptional(),
            detached: z.boolean().exactOptional(),
          })
          .exactOptional(),
      })
      .refine(validSpan)
  )
  .refine(distinct);
const audio = stored(parseOriginalAudio).refine((value) =>
  distinct([...(value.ranges ?? []), ...(value.mutes ?? [])])
);
const sounds = z
  .array(
    z
      .strictObject({
        ...span,
        lane: z.enum(['voiceover', 'music']),
        fadeIn: fade.exactOptional(),
        fadeOut: fade.exactOptional(),
        speedMode,
        offset,
        audioAdvance: time.exactOptional(),
        audioEnd: time.exactOptional(),
        audio,
        gains: live.gains,
      })
      .refine(validSpan)
      .refine((value) => value.audioEnd === undefined || value.audioEnd >= value.sourceEnd)
  )
  .refine(distinct);
const joins = z.array(
  z
    .strictObject({
      leftId: id,
      rightId: id,
      settings: stored(parseReviewTransitionSettings),
    })
    .refine((value) => value.leftId !== value.rightId)
);
const webcamLayout = z
  .strictObject({ enabled: z.boolean(), position: basePosition, positions, decoration })
  .refine((value) =>
    [value.position, ...value.positions].every(
      (p) => p.layout.kind === 'full' || p.layout.kind === 'window'
    )
  );
export function isWebcamLayout(value: unknown) {
  return webcamLayout.safeParse(value).success;
}

/** Video layers support blends and masks. Only graphic shapes support combine. */
export const sequenceLayerStyleSchema = layerStyleSchema.refine((style) => !style.combine);
const properties = {
  webcam: webcamLayout.exactOptional(),
  name: id.refine((value) => !/[\r\n]/.test(value)).exactOptional(),
  id,
  locked: z.boolean(),
  gaps: live.hidden.min(1).exactOptional(),
  visible: z.boolean(),
  layerStyle: sequenceLayerStyleSchema.exactOptional(),
  styleHidden: z.literal(true).exactOptional(),
  hiddenLanes: z
    .array(z.enum(videoOutputLanes))
    .min(1)
    .max(videoOutputLanes.length)
    .refine((lanes) => new Set(lanes).size === lanes.length)
    .exactOptional(),
  appearance,
  audio,
  bindings,
  position: basePosition,
  decoration: decoration.exactOptional(),
};
function canonicalTrack<T extends { layerStyle?: LayerStyle }>(track: T) {
  if (track.layerStyle && !activeLayerStyle(track.layerStyle)) delete track.layerStyle;
  return track;
}
const tracks = z
  .array(
    z.strictObject({ ...properties, clips, joins, positions, ...live }).transform(canonicalTrack)
  )
  .refine(distinct);
const percent = z.number().min(0).max(100);
const scene = {
  automatic: z.boolean().exactOptional(),
  carousel: z
    .strictObject({
      mode: z.enum(['strip', 'fan', 'orbit']),
      ids: z.array(id).min(1).refine(unique),
      visible: z.union([z.literal(3), z.literal(5), z.literal(7)]).exactOptional(),
      centerId: id,
      direction: z.enum(['auto', 'forward', 'backward']),
      vertical: z.boolean(),
      loop: z.boolean(),
      size: percent.min(25),
      spacing: z.number().min(0).max(200),
      depth: percent,
      angle: z.number().min(0).max(70),
      scale: percent.min(30),
      dim: percent,
      blur: z.number().min(0).max(24),
      tilt: z.number().min(-30).max(30),
    })
    .refine((c) => c.ids.includes(c.centerId))
    .exactOptional(),
  soloId: id.nullable().exactOptional(),
  items: z
    .array(
      z.strictObject({
        id,
        fragment: z
          .strictObject({
            sourceId: id,
            start: time,
            end: time,
            mode: z.enum(['still', 'hold', 'repeat', 'fit', 'hide']),
            montage: z
              .strictObject({
                clips: z
                  .array(
                    z
                      .strictObject({
                        ...span,
                        occurrenceId: id,
                        framing: clipFramingSchema.exactOptional(),
                        syncOffset: z.number().min(-86400).max(86400).exactOptional(),
                      })
                      .refine(validSpan)
                  )
                  .min(1)
                  .refine(distinct),
                joins,
              })
              .exactOptional(),
          })
          .refine((f) => f.start < f.end)
          .nullable()
          .exactOptional(),
        position: basePosition.exactOptional(),
        decoration: decoration.nullable().exactOptional(),
        hidden: z.boolean().exactOptional(),
        fit: z.enum(['contain', 'cover']).exactOptional(),
        border: z
          .strictObject({
            width: z.number().min(0).max(64),
            color: z.string().regex(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i),
          })
          .exactOptional(),
      })
    )
    .refine(distinct),
  padding: unit.max(0.45).exactOptional(),
  edges: z
    .strictObject({
      left: unit.max(0.45),
      right: unit.max(0.45),
      top: unit.max(0.45),
      bottom: unit.max(0.45),
    })
    .exactOptional(),
  gap: unit.max(0.25).exactOptional(),
  rowGap: unit.max(0.25).exactOptional(),
  order: z.array(id).refine(unique).exactOptional(),
  background: background.exactOptional(),
};
const composition = z.strictObject({
  slots: z.array(id).refine(unique).exactOptional(),
  initial: z.strictObject(scene),
  points: z
    .array(
      z.strictObject({
        ...scene,
        id,
        time,
        transition: positionKey.shape.transition,
        backgroundTransition: z
          .strictObject({
            type: z.enum(['none', 'ease-in-out']),
            duration: time.max(60),
          })
          .exactOptional(),
      })
    )
    .refine(distinct)
    .refine((items) => items.every((item, i) => !i || items[i - 1]!.time < item.time)),
});
export function isSequenceComposition(value: unknown, format?: RampFormat) {
  const result = composition.safeParse(value);
  return result.success && (format === readSpeedRamps || !hasFragmentRamp(result.data));
}

/** Scene and marker edits use the same bounds and identities as stored sequences. */
export const sequenceStructureSchema = z.strictObject({
  scenes: z
    .array(
      z.strictObject({
        id,
        start: time,
        end: time,
        title: z.string().max(160),
        excluded: z.boolean(),
        chapter: z.boolean(),
      })
    )
    .max(5000)
    .refine(distinct)
    .refine((items) =>
      items.every((item, i) => item.end > item.start && (!i || items[i - 1]!.end <= item.start))
    ),
  markers: z
    .array(
      z.strictObject({
        id,
        time,
        title: z.string().max(160),
        color: z.enum(['blue', 'teal', 'gold', 'rose', 'violet']),
        chapter: z.boolean(),
        clipId: id.exactOptional(),
      })
    )
    .max(20000)
    .refine(distinct),
});
const framingSettings = {
  defaultFit: z.enum(['contain', 'cover']).exactOptional(),
  canvasLayout: z.literal(true).exactOptional(),
};
const sequence = z.strictObject({
  ...framingSettings,
  structure: sequenceStructureSchema.exactOptional(),
  composition: composition.exactOptional(),
  sources,
  tracks,
  sounds,
  backgrounds,
  unplaced: unplaced.min(1).exactOptional(),
});

function hasBoundRamp(value: Pick<SequenceTrack, 'bindings'>) {
  return !!value.bindings?.some((binding) => binding.anchor?.some((span) => span.ramp));
}

function hasClipRamp(value: SequenceClip) {
  return !!value.ramp || hasBoundRamp(value);
}

function hasTrackRamp(value: SequenceTrack) {
  return hasBoundRamp(value) || value.clips.some(hasClipRamp);
}

function hasFragmentRamp(value: NonNullable<ReviewSequence['composition']>) {
  return [value.initial, ...value.points].some((scene) =>
    scene.items.some((item) => item.fragment?.montage?.clips.some((clip) => clip.ramp))
  );
}

/** A format decision covers both sides, including detached audio and snapshot-only edits. */
function hasChangeRamp(value: SequenceChange) {
  if (value.removed.some(hasTrackRamp) || value.added.some(hasTrackRamp)) return true;
  return (['before', 'after'] as const).some(
    (side) =>
      value.composition?.[side].some(hasFragmentRamp) ||
      value.sounds?.[side].some((sound) => sound.ramp) ||
      value.updates.some(
        (entry) =>
          entry.properties?.[side].some(hasBoundRamp) || entry.clips?.[side].some(hasClipRamp)
      )
  );
}

/** Validate the complete graph only after every retained field has been admitted. */
export function parseReviewSequence(value: unknown, format?: RampFormat): ReviewSequence | null {
  const result = sequence.safeParse(value);
  if (!result.success) return null;
  const data = result.data;
  if (
    format !== readSpeedRamps &&
    (data.tracks.some(hasTrackRamp) ||
      data.sounds.some((sound) => sound.ramp) ||
      (data.composition && hasFragmentRamp(data.composition)))
  )
    return null;
  try {
    validateSequence(data);
    return data;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function hasChange(value: unknown) {
  return isRecord(value) && !sameReviewValue(value['before'], value['after']);
}

function replacement<T extends z.ZodType>(items: T) {
  return z
    .strictObject({ index: z.int().nonnegative(), before: items, after: items })
    .refine(hasChange)
    .nullable();
}

const update = z
  .strictObject({
    id,
    properties: replacement(
      z.array(z.strictObject(properties).transform(canonicalTrack)).length(1)
    ),
    clips: replacement(clips),
    joins: replacement(joins),
    positions: replacement(positions),
    styles: replacement(live.styles),
    gains: replacement(live.gains),
    hidden: replacement(live.hidden),
  })
  .refine(({ id, properties, ...rest }) =>
    properties
      ? properties.index === 0 && properties.before[0]?.id === id && properties.after[0]?.id === id
      : Object.values(rest).some((item) => item !== null)
  );

const change = z
  .strictObject({
    framing: replacement(z.array(z.strictObject(framingSettings)).length(1)).exactOptional(),
    structure: replacement(z.array(sequenceStructureSchema).max(1)).exactOptional(),
    composition: replacement(z.array(composition).max(1)).exactOptional(),
    unplaced: replacement(unplaced).exactOptional(),
    sources: replacement(sources),
    sounds: replacement(sounds),
    backgrounds: replacement(backgrounds),
    order: replacement(z.array(id).refine(unique)),
    removed: tracks,
    added: tracks,
    updates: z.array(update),
  })
  .refine((entry) => {
    if (entry.framing && entry.framing.index !== 0) return false;
    if (!distinct([...entry.removed, ...entry.added, ...entry.updates])) return false;
    if (!entry.order)
      return (
        !entry.removed.length &&
        !entry.added.length &&
        !!(
          entry.framing ||
          entry.structure ||
          entry.composition ||
          entry.sources ||
          entry.sounds ||
          entry.backgrounds ||
          entry.updates.length
        )
      );
    const before = new Set(entry.order.before);
    const after = new Set(entry.order.after);
    const removed = entry.order.before.filter((key) => !after.has(key));
    const added = entry.order.after.filter((key) => !before.has(key));
    return (
      sameReviewValue(
        removed,
        entry.removed.map((item) => item.id)
      ) &&
      sameReviewValue(
        added,
        entry.added.map((item) => item.id)
      )
    );
  });

/** A replacement can be a partial run. Validate its references against the full state on replay. */
export function parseSequenceChange(value: unknown, format?: RampFormat): SequenceChange | null {
  const result = change.safeParse(value);
  return result.success && (format === readSpeedRamps || !hasChangeRamp(result.data))
    ? result.data
    : null;
}

const sequenceAction = z.enum(sequenceActions satisfies readonly SequenceCommand['kind'][]);

function operationSchema(format?: RampFormat) {
  const contentState = stored((raw) => loadQuickEditAdvancedContentState(raw, format), true);
  return z.strictObject({
    id,
    at: time,
    target: z.literal('sequence'),
    action: sequenceAction,
    change,
    content: z
      .strictObject({ before: contentState, after: contentState })
      .refine(({ before, after }) => !sameReviewValue(before, after))
      .exactOptional(),
  });
}
const operation = operationSchema();
const rampOperation = operationSchema(readSpeedRamps);

/** Keep the action for history labels. Only the admitted difference is applied on replay. */
export function parseSequenceOperation(value: unknown, format?: RampFormat) {
  const allow = format === readSpeedRamps;
  const parsed = (allow ? rampOperation : operation).safeParse(value);
  return parsed.success && (allow || !hasChangeRamp(parsed.data.change)) ? parsed.data : null;
}
