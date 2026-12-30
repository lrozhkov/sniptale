import {
  cameraPresets,
  cameraFields,
  cameraPositionFields,
  perspectiveFields,
  depthFields,
  depthModes,
} from './spatial.ts';
import {
  isolatedRenderProfile,
  managedMp4Profile,
  sizeMp4Profile,
  renderIntentSchema,
  renderReceiptSchema,
} from './render-jobs/index.ts';
import { backgroundFields, backgroundTransitions, isBackgroundChannel } from './background.ts';
import {
  graphicKinds,
  connectorWidth,
  privacyBlurRadius,
  privacyBox,
  liveFields,
  rectangleFields,
  rectangleColor,
  rectangleTransitions,
  keySpeedLimits,
  validKeySpeed,
} from './rectangle.ts';
import { VideoQuality } from './types/quality.ts';
import { VideoResolutionPreset } from './types/output-profile.ts';
import { portableFont } from '../validation/text.ts';
import { z } from 'zod';

export const editingProtocolVersion = 1;
const version = z
  .uuid()
  .describe('Document version returned by project.inspect. Refresh after manual edits.');
const assignment = z.strictObject({
  connectionId: z.uuid(),
  noteId: z.string().min(1).max(256),
  revision: z.int().positive(),
});
export const videoPartBytes = 1024 * 1024;
export const presentationVideoBytes = 512 * videoPartBytes;
export const presentationVideoName = /\.(mp4|mov|webm)$/i;
export const editingFontName = /\.(ttf|otf|woff2?)$/i;
export const editingImageTargets = ['background', 'watermark', 'intro', 'outro'] as const;
const write = {
  review: assignment
    .optional()
    .describe(
      'Required for a review edit. Use the current assignment from review.next or review.read.'
    ),
  version,
  requestId: z.uuid().describe('Unique operation UUID. Reuse only for the identical request.'),
};
const bounds = { start: z.number().nonnegative(), end: z.number().positive() };
const interval = {
  ...bounds,
  timeDomain: z.enum(['source', 'result']).describe('Seconds on the original or edited timeline.'),
};
const transform = {
  centerX: z.number().min(0).max(1).describe('Fraction of width from the left.'),
  centerY: z.number().min(0).max(1).describe('Fraction of height from the top.'),
  scale: z.number().min(1).max(4),
};
const text = z.string().trim().min(1).max(100000);
const keyframes = z
  .array(
    z.strictObject({
      at: z
        .number()
        .min(0)
        .max(1)
        .describe('Normalized time inside the focus, in increasing order.'),
      ...transform,
    })
  )
  .min(1)
  .max(256);
const template = z.enum(['clean', 'block', 'marker', 'editorial', 'terminal', 'poster']);
const titleBox = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
});
const titleStyle = {
  parent: z
    .strictObject({
      id: z.string().min(1).max(1024).nullable(),
      at: z.number().nonnegative(),
    })
    .optional()
    .describe(
      'Follow a shape ID or $ref. Null detaches. Preserve pose at result seconds while both are active.'
    ),
  box: titleBox
    .optional()
    .describe('Normalized top-left and size on the canvas after applying the template.'),
  template: template.optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  fontSize: z
    .number()
    .min(0.005)
    .max(0.5)
    .optional()
    .describe('Fraction of canvas height. Use 0.05 for 54 px at 1080p.'),
};
const cue = { ...interval, text };
const focus = { ...interval, ...transform, keyframes: keyframes.optional() };
const captionStyle = z.strictObject({
  font: z
    .string()
    .regex(portableFont)
    .optional()
    .describe('Font ID from the font catalog. Omit to keep the current font.'),
  position: z.enum(['top', 'bottom']),
  margin: z
    .number()
    .min(0)
    .max(0.5)
    .optional()
    .describe('Distance from the selected edge as a fraction of frame height. Defaults to 0.05.'),
  fontSize: z.number().min(0.015).max(0.15),
  color: z.string(),
  background: z.string(),
});
const id = z.string().min(1).max(256);
const paintColor = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
const background = z.strictObject({
  type: z.literal('background.style'),
  mode: z.enum(['none', 'solid', 'gradient', 'current']),
  keys: z
    .array(
      z
        .strictObject({
          property: z.enum(Object.keys(backgroundFields).filter(isBackgroundChannel)),
          at: z.number().min(0).max(86400).describe('Result seconds. Same time updates the key.'),
          value: z.union([paintColor, z.number(), z.null()]).describe(
            'Null removes this key. ' +
              Object.entries(backgroundFields)
                .map(
                  ([name, spec]) =>
                    name +
                    ' ' +
                    ('min' in spec ? spec.min + '..' + spec.max + spec.unit : spec.format)
                )
                .join(', ')
          ),
          transition: z.enum(backgroundTransitions).optional(),
        })
        .refine(({ property, value }) => {
          if (value === null) return true;
          const field = backgroundFields[property];
          return 'min' in field
            ? typeof value === 'number' && value >= field.min && value <= field.max
            : typeof value === 'string';
        })
    )
    .min(1)
    .max(256)
    .optional(),
  color: paintColor.optional(),
  endColor: paintColor.optional(),
  angle: z.number().min(0).max(360).optional(),
  padding: z.number().min(0).max(4096).optional(),
  cornerRadius: z.number().min(0).max(4096).optional(),
  blur: z.number().min(0).max(25).optional(),
  zoomBehavior: z.enum(['window', 'content']).optional(),
});
const watermark = z.strictObject({
  type: z.literal('watermark.style'),
  mode: z
    .enum(['none', 'text', 'image'])
    .describe('Image uses the watermark asset already imported in this project.'),
  text: z.string().trim().min(1).max(400).optional(),
  color: paintColor.optional(),
  size: z
    .number()
    .min(1 / 1080)
    .max(0.25)
    .optional()
    .describe('Text size relative to the short canvas side.'),
  anchor: z
    .enum([
      'top-left',
      'top',
      'top-right',
      'left',
      'center',
      'right',
      'bottom-left',
      'bottom',
      'bottom-right',
    ])
    .optional(),
  margin: z.number().min(0).max(0.25).optional(),
  layout: z.enum(['single', 'tiled']).optional(),
});
export const editorTrackSwitches = [
  'zoom',
  'actions',
  'keyboard',
  'mouse',
  'cursorMotion',
  'text',
  'annotationEffects',
  'webcam',
  'originalAudio',
  'audio',
  'voiceover',
  'music',
] as const;
export const editorOutputSwitches = editorTrackSwitches.filter((track) => track !== 'audio');
export const editorLockableTracks = [
  ...editorTrackSwitches.filter((track) => track !== 'audio' && track !== 'actions'),
  'source',
  'style',
  'composition',
] as const;
const lockableTrack = z.enum(editorLockableTracks);
const trackPath = z
  .array(z.union([id, z.number().int().nonnegative()]))
  .max(32)
  .describe(
    'Field names, array indices or @ID selectors. Use the actual track names from tracks.read.'
  );
const trackValues = z.record(z.string(), z.json());
const change = z.strictObject({
  path: trackPath.min(1),
  action: z
    .enum(['set', 'merge', 'insert', 'remove'])
    .describe('Merge updates fields. Insert appends to an array or inserts before an index.'),
  value: z.json().optional(),
});
const trackChanges = z.array(change).min(1).max(256);

const objectEdit = {
  id: z.string().min(1).max(8192),
  action: z.enum(['update', 'duplicate', 'delete']),
  changes: trackChanges.optional(),
  group: z
    .strictObject({
      at: z.number().nonnegative(),
      titles: z
        .array(
          z.strictObject({
            id: z.string().min(1).max(8192),
            text: z.string().trim().min(1).max(4096),
          })
        )
        .max(512)
        .optional(),
    })
    .optional()
    .describe(
      'Duplicate a shape with its attached titles at result seconds. ' +
        'Optionally replace text by title address or batch reference. Omit changes and keys.'
    ),
  onDependents: z
    .literal('unlink')
    .optional()
    .describe(
      'Inspect titles or dependents first. Keep linked titles or shots when deleting a shape or focus.'
    ),
};
const numberField = ({ min, max, unit, initial }: typeof rectangleFields.x) =>
  z
    .number()
    .min(min)
    .max(max)
    .describe(unit + ', default ' + initial);
const rectangleValues = z.strictObject({
  x: numberField(rectangleFields.x),
  y: numberField(rectangleFields.y),
  width: numberField(rectangleFields.width),
  height: numberField(rectangleFields.height),
  rotation: numberField(rectangleFields.rotation),
  radius: numberField(rectangleFields.radius),
  opacity: numberField(rectangleFields.opacity),
  fill: z.string().regex(rectangleColor).describe(rectangleFields.fill.format),
});
const privacy = z.strictObject({
  mode: z
    .enum(['cover', 'blur'])
    .describe('Use cover for sensitive text. Blur can leave text readable.'),
  blurRadius: z
    .int()
    .min(privacyBlurRadius.min)
    .max(privacyBlurRadius.max)
    .describe('Logical pixels, default ' + privacyBlurRadius.initial),
});
const regionValues = z.strictObject({
  sourceX: numberField(liveFields.sourceX),
  sourceY: numberField(liveFields.sourceY),
  sourceWidth: numberField(liveFields.sourceWidth),
  sourceHeight: numberField(liveFields.sourceHeight),
  shadow: numberField(liveFields.shadow),
});
const relativeSpeed = z.number().min(keySpeedLimits.min).max(keySpeedLimits.max);
const shapeKeys = z
  .array(
    z
      .strictObject({
        property: rectangleValues.extend(regionValues.shape).keyof(),
        at: z.number().nonnegative().describe('Local seconds from the start of the shape.'),
        value: z.union([z.number(), rectangleValues.shape.fill]),
        transition: z
          .enum(rectangleTransitions)
          .optional()
          .describe('Outgoing interpolation. Default linear.'),
        speed: z
          .strictObject({ start: relativeSpeed, end: relativeSpeed })
          .optional()
          .describe(
            'Cubic Bézier speeds relative to average. Sum up to 2. Omit transition. Use 0 and 1 to start gently.'
          ),
      })
      .refine((k) => !k.speed || (k.transition === undefined && validKeySpeed(k.speed)))
  )
  .min(1)
  .max(256);
const ref = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,62}$/)
  .optional()
  .describe('Batch-local name. Refer to this object as $name in a later operation.');
const timelineId = z
  .string()
  .min(1)
  .max(8192)
  .describe('Raw edit ID or edits/@ID from tracks.read.');
const clipId = id
  .refine((value) => value === value.trim())
  .optional()
  .describe(
    'Use the id from tracks.read path ["clips"] to select one video clip. ' +
      'Use source seconds inside that clip. Repeat the same clipId on each timeline item in a batch.'
  );
const speedEdges = {
  inSeconds: z
    .number()
    .nonnegative()
    .describe('Result seconds from 1× to the middle speed. Zero gives an instant change.'),
  outSeconds: z.number().nonnegative().describe('Result seconds from the middle speed to 1×.'),
  curve: z.enum(['smooth', 'linear']),
};
export const editingSpeedRamp = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('speed'), ...speedEdges }),
  z.strictObject({
    mode: z.literal('duration'),
    duration: z.number().positive().describe('Result seconds including holds. Omit rate.'),
    ...speedEdges,
  }),
]);
const rampField = editingSpeedRamp
  .optional()
  .describe('Use mode speed with rate, or mode duration with duration. Both edges exclude holds.');
const continuousRate = z.number().min(0.0625).max(16);
function validSpeedGoal(edit: {
  rate?: unknown;
  ramp?: z.infer<typeof editingSpeedRamp> | undefined;
}) {
  if (edit.ramp?.mode === 'duration') return edit.rate === undefined;
  return edit.ramp ? continuousRate.safeParse(edit.rate).success : edit.rate !== undefined;
}
// A refinement alone would leave generated MCP schemas with two independent optional goals.
const speedGoal = {
  if: { required: ['ramp'], properties: { ramp: { properties: { mode: { const: 'duration' } } } } },
  then: { not: { required: ['rate'] } },
  else: { required: ['rate'] },
  allOf: [
    {
      if: { required: ['ramp'] },
      then: { properties: { rate: { minimum: 0.0625, maximum: 16 } } },
    },
  ],
};
const confirmSpeed = z
  .uuid()
  .optional()
  .describe(
    'For a destructive speed change, copy speed.confirmation from dryRun. Keep the same version and edit.'
  );
const revisions = [
  z.strictObject({ kind: z.literal('update'), clipId, id: timelineId, changes: trackChanges }),
  z.strictObject({ kind: z.literal('delete'), clipId, id: timelineId }),
  z.strictObject({ kind: z.literal('duplicate'), clipId, id: timelineId, changes: trackChanges }),
] as const;
const insertions = [
  z.strictObject({
    kind: z.literal('transition'),
    clipId,
    ...bounds,
    split: z.number().optional(),
    effect: trackValues,
    freezeStart: z.strictObject({ freezeId: id, offset: z.number().nonnegative() }).optional(),
    displaySourceStart: z.number().optional(),
  }),
  z.strictObject({
    kind: z.literal('cut'),
    clipId,
    ...bounds,
    transition: trackValues.optional(),
    dissolve: z
      .strictObject({ before: z.number().positive(), after: z.number().positive() })
      .optional(),
  }),
  z
    .strictObject({
      kind: z.literal('speed'),
      clipId,
      ...bounds,
      rate: z
        .number()
        .positive()
        .optional()
        .describe('Use a preset without ramp. With ramp.mode speed, use 0.0625 to 16.'),
      ramp: rampField,
      audio: z.enum(['speed', 'mute']),
    })
    .refine(validSpeedGoal)
    .meta(speedGoal),
  z.strictObject({
    kind: z.literal('freeze'),
    clipId,
    shiftAudio: z.boolean().optional(),
    shiftCamera: z.boolean().optional(),
    at: z.number().nonnegative(),
    duration: z.number().positive().max(600),
  }),
] as const;
const connect = z
  .strictObject({
    from: objectEdit.id.describe(
      'Previous object address in the same focus family or $ref in this batch.'
    ),
    easing: z.enum(['linear', 'ease-in-out']).optional(),
  })
  .optional()
  .describe('Link adjacent targets across a positive gap. Default ease-in-out.');
const operation = z.discriminatedUnion('type', [
  z
    .strictObject({ type: z.literal('track.patch'), changes: trackChanges })
    .describe(
      'Apply ordered changes to track settings and clips. Use tracks.read first. No new asset references. ' +
        'For taps, keys and pointer motion use editor.guide action click or tools click. ' +
        'Set audio.roleModes.<role> to mix, mute or solo. ' +
        'Solo isolates selected roles from the source and automatic clicks. ' +
        'Set audio.roleProcessing.<role> or clip audioProcessing with effects [{kind, parameters?, wet?}], ' +
        'denoise (boolean) and pitch (semitones). See tracks.read catalog audio-effects.'
    ),
  z
    .strictObject({
      type: z.literal('highlight.create'),
      ref,
      ...interval,
      kind: z.enum(['border', 'dim', 'blur', 'magnify']),
      area: titleBox,
      properties: trackValues.optional(),
    })
    .describe('Highlight a normalized rectangle without moving the camera.'),

  z
    .strictObject({
      type: z.literal('shape.create'),
      kind: z
        .enum(graphicKinds)
        .optional()
        .describe('Default rectangle. Only rectangles support source or fullFrame.'),
      strokeWidth: numberField(connectorWidth)
        .optional()
        .describe('Line or arrow thickness in canvas pixels. Use values.fill for the ink.'),
      ...interval,
      ref,
      privacy: privacy
        .partial({ blurRadius: true })
        .optional()
        .describe(
          'Hide a rectangle in original video fractions. Use opaque values.fill (#RRGGBBff). ' +
            'Animate only position, size or rotation. Omit source and fullFrame. See tools privacy. ' +
            'The default box is ' +
            JSON.stringify(privacyBox)
        ),
      graphicTrack: id
        .optional()
        .describe(
          'Video track ID for privacy. Required when the project has multiple video tracks.'
        ),
      source: titleBox
        .optional()
        .describe(
          'Sample this normalized rectangle of the current original video. Follows the source clock. No extra audio.'
        ),
      shadow: numberField(liveFields.shadow)
        .optional()
        .describe('Shadow opacity for a source region only, 0 to 1.'),
      values: rectangleValues.partial().optional(),
      fullFrame: z.boolean().optional(),
      keys: shapeKeys.optional(),
    })
    .describe(
      'Add a shape, a privacy area or a live source region. Use values for the box. ' +
        'Lines run left to right through its center before rotation. ' +
        'Animate sourceX, sourceY, sourceWidth and sourceHeight separately. ' +
        'Coordinates start at the upper left.'
    ),
  z
    .strictObject({
      type: z.literal('object.split'),
      id: objectEdit.id,
      ref,
      at: z.number().positive(),
    })
    .describe(
      'Split a shape at a result time in seconds. The returned id and ref address the right piece.'
    ),
  z
    .strictObject({
      type: z.literal('object.edit'),
      ...objectEdit,
      ref,
      keys: shapeKeys.optional(),
    })
    .describe(
      'Edit an advanced track object by address or $name. Upsert shape keys by property and local time.'
    ),
  background,
  watermark,
  z.strictObject({ type: z.literal('text.create'), ref, ...cue }),
  z.strictObject({
    type: z.literal('text.update'),
    id,
    text: text.optional(),
    range: z.strictObject(interval).optional(),
  }),
  z.strictObject({ type: z.literal('text.delete'), id }),
  z.strictObject({ type: z.literal('captions.style'), enabled: z.boolean(), style: captionStyle }),
  z.strictObject({
    type: z.literal('focus.create'),
    ref,
    ...focus,
    connect,
  }),
  z
    .strictObject({
      type: z.literal('spatial.create'),
      preset: z
        .enum(cameraPresets)
        .optional()
        .describe('Create two editable camera keys at 20% and 80% of the interval.'),
      ref,
      ...interval,
      connect,
      camera: z
        .strictObject({
          x: numberField(cameraPositionFields.x),
          y: numberField(cameraPositionFields.y),
          z: numberField(cameraPositionFields.z),
          distance: numberField(cameraFields.distance),
          targetX: numberField(cameraFields.targetX),
          targetY: numberField(cameraFields.targetY),
          fov: numberField(cameraFields.fov),
          focusDistance: numberField(cameraFields.focusDistance),
          focusRange: numberField(cameraFields.focusRange),
          blur: numberField(cameraFields.blur),
        })
        .partial()
        .optional()
        .describe(
          'Target XY are window fractions. XYZ are offsets from the target in diagonals. ' +
            'Set XYZ or tilt and distance. Roll, FOV (degrees) and focus can accompany either.'
        ),
      perspective: z
        .strictObject({
          rotateX: numberField(perspectiveFields.rotateX),
          rotateY: numberField(perspectiveFields.rotateY),
          rotateZ: numberField(perspectiveFields.rotateZ),
          strength: numberField(perspectiveFields.strength),
        })
        .partial()
        .optional()
        .describe('Tilt in degrees. Set both X and Y to zero for a front view.'),
      depthOfField: z
        .strictObject({
          mode: z.enum(depthModes),
          x: numberField(depthFields.x),
          y: numberField(depthFields.y),
          width: numberField(depthFields.width),
          softness: numberField(depthFields.softness),
          strength: numberField(depthFields.strength),
        })
        .partial()
        .optional()
        .describe(
          'Optional focus on the decorated window. Default mode depth. Omit for a sharp image.'
        ),
    })
    .describe(
      'Independent 3D focus. Can overlap a zoom. Keep other 3D targets and their transitions clear.'
    ),
  z.strictObject({
    type: z.literal('focus.update'),
    id,
    ...transform,
    keyframes: keyframes.nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('title.create'),
    ref,
    ...cue,
    ...titleStyle,
    clipToBox: z.literal(true).optional(),
  }),
  z.strictObject({ type: z.literal('chapter.create'), ref, ...cue, ...titleStyle }),
  z.strictObject({
    type: z.literal('titles.style'),
    ids: z.array(id).min(1).max(512).optional(),
    ...titleStyle,
  }),
]);
export type EditingOperation = z.infer<typeof operation>;
// A layout is a one-time input. Only ordinary operations cross the editing boundary.
const layoutBox = titleBox.refine((b) => b.x + b.width <= 1 && b.y + b.height <= 1);
const layoutStyle = {
  color: titleStyle.color,
  fontSize: titleStyle.fontSize,
  template: titleStyle.template,
};
const titleRows = z.strictObject({
  at: bounds.start,
  duration: bounds.end,
  area: layoutBox,
  gap: z.number().min(0).max(1).default(0),
  style: z.strictObject(layoutStyle).optional(),
  rows: z
    .array(
      z.strictObject({
        ...layoutStyle,
        ref: ref.unwrap(),
        text: text.max(4096),
        delay: bounds.start.default(0),
      })
    )
    .min(1)
    .max(16),
  detail: z
    .strictObject({
      ref: ref.unwrap(),
      source: layoutBox,
      box: layoutBox.safeExtend({
        width: titleBox.shape.width.min(rectangleFields.width.min),
        height: titleBox.shape.height.min(rectangleFields.height.min),
      }),
      shadow: numberField(liveFields.shadow).optional(),
      keys: shapeKeys.optional(),
    })
    .optional(),
});
const layoutRecipe = z
  .strictObject({
    kind: z.literal('titleRows'),
    groups: z.array(titleRows).min(1).max(32),
  })
  .describe(
    'Independent result-time rows. Each delay moves only the start. Use tools rows for an example.'
  );

type LayoutPath = (string | number)[];
function expandLayout(recipe: z.infer<typeof layoutRecipe>, ctx: z.RefinementCtx) {
  const operations: EditingOperation[] = [];
  const paths: LayoutPath[] = [];
  const names = new Set<string>();
  const fail = (path: LayoutPath, message: string): never => {
    ctx.addIssue({ code: 'custom', path, message });
    return z.NEVER;
  };
  if (recipe.groups.reduce((n, g) => n + g.rows.length + (g.detail ? 1 : 0), 0) > 512)
    return fail(['groups'], 'too-many-operations');
  for (const [index, group] of recipe.groups.entries()) {
    const root = ['groups', index];
    const { at, duration, area, gap, rows, detail } = group;
    const end = at + duration;
    const height = (area.height - gap * (rows.length - 1)) / rows.length;
    if (!Number.isFinite(end) || end <= at) return fail([...root, 'duration'], 'invalid-interval');
    if (height <= 0) return fail([...root, 'gap'], 'invalid-box');
    for (const [line, { delay, ...row }] of rows.entries()) {
      const path = [...root, 'rows', line];
      if (names.has(row.ref)) return fail([...path, 'ref'], 'duplicate-ref');
      names.add(row.ref);
      const start = at + delay;
      if (start >= end) return fail([...path, 'delay'], 'invalid-interval');
      const y = area.y + line * (height + gap);
      if (y >= 1 || y + height <= y) return fail([...root, 'area'], 'invalid-box');
      operations.push({
        type: 'title.create',
        timeDomain: 'result',
        start,
        end,
        box: { ...area, y, height: Math.min(height, 1 - y) },
        clipToBox: true,
        ...group.style,
        ...row,
      });
      paths.push(path);
    }
    if (detail) {
      const path = [...root, 'detail'];
      if (names.has(detail.ref)) return fail([...path, 'ref'], 'duplicate-ref');
      names.add(detail.ref);
      const { box, ...shape } = detail;
      operations.push({
        type: 'shape.create',
        timeDomain: 'result',
        start: at,
        end,
        values: box,
        ...shape,
      });
      paths.push(path);
    }
  }
  if (new TextEncoder().encode(JSON.stringify(operations)).length > 2 ** 20)
    return fail(['groups'], 'too-large');
  return { operations, paths };
}
const compiledLayout = layoutRecipe.transform(expandLayout);

/** Resolve output diagnostics against the same ordered expansion used for validation. */
export function layoutIssuePaths(raw: unknown) {
  const layout = compiledLayout.safeParse(raw);
  if (layout.success) return layout.data.paths;
  return [];
}

const receipt = z.strictObject({ version, dirty: z.boolean() });
const timingRange = z.strictObject(bounds);
const speedEffects = z
  .strictObject({
    profiles: z.array(
      z.strictObject({
        id: z.string(),
        trackId: z.string().optional(),
        source: timingRange,
        result: timingRange,
        rate: z.number(),
        duration: z.number(),
        movingSeconds: z.number(),
        holdSeconds: z.number(),
        ramp: editingSpeedRamp.optional(),
        requested: z.strictObject({ inSeconds: z.number(), outSeconds: z.number() }).optional(),
        window: timingRange.optional(),
      })
    ),
    moved: z.array(
      z.strictObject({
        id: z.string(),
        trackId: z.string().optional(),
        before: timingRange,
        after: timingRange,
      })
    ),
    removed: z.array(z.strictObject({ id: z.string(), trackId: z.string(), ...bounds })),
    lostTransitions: z.array(
      z.strictObject({ trackId: z.string(), leftId: z.string(), rightId: z.string() })
    ),
    linked: z.array(z.string()),
    resultDuration: z.number(),
    confirmation: z.uuid().optional(),
  })
  .optional()
  .describe(
    'Source and result seconds. Confirm only after you check lost transitions and removed intervals.'
  );
export type EditingSpeedEffects = NonNullable<z.infer<typeof speedEffects>>;
const inserted = receipt.extend({ id: z.string(), ...bounds });
const resultSlices = z
  .array(z.strictObject(bounds))
  .describe('Visible result intervals in seconds. Empty when hidden.');
const voiceClip = z.strictObject({
  resultSlices,
  binding: z.enum(['recording', 'timeline']).optional(),
  tempo: z.number().optional(),
  id,
  start: z.number(),
  duration: z.number(),
  volume: z.number(),
  muted: z.boolean(),
  textId: z.string().optional(),
  muteSource: z.boolean(),
});
const scene = z.strictObject({
  source: z.array(z.strictObject(bounds)).max(32),
  seconds: z.number().positive(),
});
const rhythm = z.strictObject({
  budget: z
    .strictObject({
      deficitSeconds: z.number(),
      scenes: z.array(
        z.strictObject({
          sourceSeconds: z.number(),
          seconds: z.number(),
          deficitSeconds: z.number(),
        })
      ),
    })
    .optional(),
  resultDuration: z.number(),
  holdSeconds: z.number(),
  nonHoldSeconds: z.number(),
  zoomSeconds: z.number(),
  emphasisSeconds: z.number(),
  titleSeconds: z.number(),
  narrationSeconds: z.number(),
  holds: z.array(z.strictObject({ ...bounds, sourceTime: z.number() })),
  focus: z.array(
    z.strictObject({
      ...bounds,
      id,
      family: z.string(),
      from: z.object(transform),
      to: z.object(transform),
    })
  ),
  warnings: z.array(z.string()),
});
const pageCursor = z.string().min(1).max(128);
const pageFields = {
  limit: z
    .int()
    .min(1)
    .max(128)
    .optional()
    .describe('Maximum total entries across lists. Omit limit and cursor for the full response.'),
  cursor: pageCursor
    .optional()
    .describe('Pass nextCursor from the same query. Refresh after a version change.'),
};
const pageResult = { nextCursor: pageCursor.optional() };

const project = receipt.extend({
  ...pageResult,
  locked: z.record(z.string(), z.boolean()),
  rhythm: rhythm.optional(),
  width: z.number(),
  height: z.number(),
  sourceAudio: z.enum(['indexing', 'silent', 'present']).optional(),
  projectId: z.string(),
  pending: z.number(),
  error: z.string().nullable(),
  duration: z.number(),
  mode: z.enum(['basic', 'advanced']),
  autosave: z.boolean(),
  name: z.string().optional(),
  history: z
    .array(z.strictObject({ id: z.string(), target: z.string(), applied: z.boolean() }))
    .optional(),
  resultDuration: z.number().describe('Main edit duration in seconds, without presentation cards.'),
  frameTimeline: z
    .union([
      z.strictObject({
        duration: z.number().positive(),
        segments: z
          .array(z.strictObject({ name: z.enum(['intro', 'main', 'outro']), ...bounds }))
          .min(1)
          .max(3),
      }),
      z.strictObject({
        error: z.enum(['indexing', 'invalid-presentation', 'invalid-output-profile']),
      }),
    ])
    .optional()
    .describe(
      'Full frame times in seconds at the current export rate when media cards are active.'
    ),
  background: z.record(z.string(), z.json()),
  watermark: z.record(z.string(), z.json()).nullable(),
  voiceover: z.array(voiceClip),
  edits: z.array(z.record(z.string(), z.json())),
  text: z.array(z.strictObject({ id: z.string(), ...interval, resultSlices, text: z.string() })),
  focus: z.array(
    z.strictObject({
      id: z.string(),
      resultSlices,
      track: z.enum(['zoom', 'annotationEffects']),
      family: z.enum(['3d', 'border', 'spotlight', 'lens', 'zoom']),
      transform: z.object(transform),
      keyframes: keyframes.optional(),
      pose: z.record(z.string(), z.json()).optional(),
      poseKeys: z
        .array(z.strictObject({ id, at: z.number(), transition: z.string().optional() }))
        .optional(),
    })
  ),
  titles: z.array(
    z.strictObject({
      id,
      resultSlices,
      box: z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
      text: z.string(),
      color: z.string(),
      fontSize: z.number(),
    })
  ),
  captions: z.strictObject({ enabled: z.boolean(), style: captionStyle }).nullable(),
  undo: z.number(),
  redo: z.number(),
});

const fractions = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
const pointInspection = receipt.extend({
  ...pageResult,
  projectId: z.string(),
  resultDuration: z.number(),
  scene: z.strictObject({
    at: z.number(),
    sourceTime: z.number(),
    rate: z.number().nonnegative().describe('Local playback speed. A held frame has speed zero.'),
    segment: z.string(),
    width: z.number(),
    height: z.number(),
    styleId: z.string().optional(),
    background: z
      .strictObject({
        solidColor: paintColor.optional(),
        firstColor: paintColor.optional(),
        lastColor: paintColor.optional(),
        angle: z.number().optional(),
        offsetX: z.number().optional(),
        offsetY: z.number().optional(),
        windowScale: z.number().optional(),
        padding: z.number().optional(),
        cornerRadius: z.number().optional(),
        shadowIntensity: z.number().optional(),
        shadowColor: paintColor.optional(),
      })
      .optional(),
    camera: z.strictObject({
      centerX: z.number(),
      centerY: z.number(),
      scale: z.number(),
      spatial: z.record(z.string(), z.json()).optional(),
    }),
    window: fractions.describe('Viewport fractions before 3D projection.'),
    visibleSource: fractions.describe('Source fractions after 2D clipping, before 3D projection.'),
    videos: z
      .array(
        z.strictObject({
          trackId: z.string(),
          clipId: z.string(),
          sourceId: z.string(),
          sourceTime: z.number(),
          rate: z.number().nonnegative(),
          fit: z.enum(['contain', 'cover']),
          side: z.enum(['left', 'right']).optional(),
          cell: fractions,
          visibleSource: fractions,
          window: fractions,
        })
      )
      .optional()
      .describe(
        'Cell and window use montage fractions before scene effects. Each visibleSource uses original source fractions.'
      ),
    focus: z.array(z.strictObject({ id: z.string(), family: z.string() })),
    layers: z
      .array(
        z.strictObject({
          id: z.string(),
          kind: z.enum(['title', 'annotation', ...graphicKinds]),
          strokeWidth: z.number().optional(),
          privacy: privacy.optional(),
          graphicTrack: id.optional(),
          source: fractions.optional(),
          shadow: z.number().optional(),
          unavailable: z.enum(['protected', 'outside-crop']).optional(),
          fill: z.string().optional(),
          radius: z.number().optional(),
          opacity: z.number().optional(),
          order: z.number(),
          space: z.enum(['content', 'viewport']),
          box: fractions.extend({ rotation: z.number() }),
          viewportBox: fractions
            .nullable()
            .describe(
              'Projected box in viewport fractions before masking. Null if the projection is unavailable.'
            ),
          text: z.string().optional(),
        })
      )
      .describe('Active overlays in paint order. Boxes use plane fractions and clockwise radians.'),
    captions: z.array(z.strictObject({ id: z.string(), text: z.string() })),
    audio: z
      .array(
        z.strictObject({
          id: z.string(),
          lane: z.enum(['voiceover', 'music']),
          role: z.enum(['voiceover', 'music', 'sfx', 'ambience']),
          gain: z.number(),
        })
      )
      .describe('Scheduled gains before audio processing. These values do not measure loudness.'),
    sourceGain: z.number(),
  }),
});

function tool<Name extends string, Fields extends z.ZodRawShape, Output extends z.ZodType<object>>(
  name: Name,
  description: string,
  fields: Fields,
  output: Output
) {
  const input = z.strictObject(fields);
  return {
    name,
    description,
    input,
    output,
    request: z.strictObject({ ...fields, type: z.literal(name) }),
  };
}

const exportProfile = z.strictObject({
  container: renderReceiptSchema.shape.container,
  codec: renderReceiptSchema.shape.video,
  audio: renderReceiptSchema.shape.audio,
});
// Desktop requires an explicit Gallery action. The command clients cannot launch it.
const exportProvider = renderIntentSchema.shape.provider.unwrap().exclude(['auto', 'desktop']);
const providerStatus = z.discriminatedUnion('status', [
  z.strictObject({
    provider: exportProvider,
    status: z.literal('available'),
    profiles: z
      .array(exportProfile)
      .min(1)
      .max(32)
      .refine(
        (items) =>
          new Set(items.map(({ container, codec, audio }) => [container, codec, audio].join('/')))
            .size === items.length
      ),
  }),
  z.strictObject({
    provider: exportProvider,
    status: z.literal('unavailable'),
    reason: z.enum([
      'not-configured',
      'permission-required',
      'offline',
      'incompatible',
      'unsupported',
    ]),
  }),
]);

const sizeIntent = renderIntentSchema.safeExtend({
  provider: z.literal('server'),
  preset: z.literal('size'),
  codec: z.literal('avc'),
  targetBytes: renderIntentSchema.shape.targetBytes.unwrap(),
});

/** This advisory read grants no permission to export or send the project. */
const capabilities = tool(
  'export.capabilities',
  'Check video formats for a saved Advanced project. Use the version from project.inspect. ' +
    'Send only version for default settings. ' +
    'To check a local MP4 size target, include container and render together. ' +
    'The file size can differ from the target. Each export checks its settings again.',
  { version, container: z.literal('mp4').optional(), render: sizeIntent.optional() },
  z.strictObject({
    version,
    providers: z
      .array(providerStatus)
      .min(1)
      .max(exportProvider.options.length)
      .refine((items) => new Set(items.map((item) => item.provider)).size === items.length),
  })
);
function pairedFilter(value: z.infer<typeof capabilities.input>) {
  return (value.container !== undefined) === (value.render !== undefined);
}

export const exportCapabilitiesTool = {
  ...capabilities,
  input: capabilities.input.refine(pairedFilter),
  request: capabilities.request.refine(pairedFilter),
};
export type ExportCapabilities = z.infer<typeof exportCapabilitiesTool.output>;

const exportRange = z
  .strictObject(bounds)
  .refine(({ start, end }) => end > start)
  .describe('Start and end in seconds on the main result timeline. Excludes intro and outro.');
const exportMaterial = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('frame'),
      time: bounds.start,
      resolution: z.enum(VideoResolutionPreset).optional(),
    })
    .describe('One PNG at a result time in seconds.'),
  z
    .strictObject({
      kind: z.literal('audio'),
      scope: z.enum(['full', 'selection']),
      selection: exportRange.optional(),
    })
    .refine((item) => (item.scope === 'selection') === !!item.selection)
    .describe('WAV mix. Include selection only for scope selection.'),
  z
    .strictObject({
      kind: z.literal('animation'),
      format: z.enum(['gif', 'webp']),
      fps: z.literal([10, 15, 20]),
      resolution: z.enum([
        VideoResolutionPreset.P360,
        VideoResolutionPreset.P480,
        VideoResolutionPreset.P720,
      ]),
      selection: exportRange.refine(({ start, end }) => end - start <= 10),
    })
    .describe('A result range of up to 10 seconds, up to 1280 by 720 pixels.'),
  z
    .strictObject({
      kind: z.literal('subtitles'),
      format: z.enum(['srt', 'vtt']),
      ids: z.array(id).min(1).max(20000).optional(),
      language: z.string().max(128).optional(),
      onlyShown: z.boolean().optional(),
      normalizeOverlaps: z.boolean().optional(),
    })
    .refine((item) => !item.normalizeOverlaps || item.format === 'srt')
    .describe(
      'Omit ids for all text. Set onlyShown for visible cues. Normalize overlaps in SRT only.'
    ),
  z.strictObject({
    kind: z.literal('chapters'),
    format: z.enum(['txt', 'csv']),
    source: z.enum(['all', 'scenes', 'markers']),
  }),
  z.strictObject({ kind: z.literal('markers'), format: z.enum(['txt', 'csv']) }),
  z
    .strictObject({ kind: z.literal('report') })
    .describe('Markdown review report with project details, comments and event data.'),
]);

export function editingMaterialExtension(material: z.infer<typeof exportMaterial>) {
  switch (material.kind) {
    case 'report':
      return 'md';
    case 'frame':
      return 'png';
    case 'audio':
      return 'wav';
    case 'animation':
    case 'chapters':
    case 'markers':
    case 'subtitles':
      return material.format;
  }
}

const renderOverrides = z
  .strictObject({
    frameRate: z
      .literal([0, 24, 30, 60])
      .optional()
      .describe('Use 0 for source timing or 24, 30, or 60 for a fixed rate in FPS.'),
    frameRateMode: z
      .literal('constant')
      .optional()
      .describe('For compatibility. Leave this field out of new requests.'),
    quality: z.enum(VideoQuality).optional(),
    resolution: z.enum(VideoResolutionPreset).optional(),
    detailEnhancement: z.enum(['off', 'bicubic-sharpen', 'clark-x2']).optional(),
  })
  .optional();

const renderedFrames = z.strictObject({
  version,
  fps: z.number(),
  sourceId: id.optional(),
  timeDomain: z.enum(['source', 'result']).optional(),
  frames: z.array(
    z.strictObject({
      time: z.number(),
      width: z.number(),
      height: z.number(),
      png: z.string(),
      times: z.array(z.number()).optional(),
      mapping: z
        .array(z.strictObject({ requested: z.number(), sourceTime: z.number(), resultSlices }))
        .optional(),
    })
  ),
});
const mcpFrames = renderedFrames.extend({
  frames: z.array(renderedFrames.shape.frames.element.omit({ png: true })),
});
const batchIssue = z.strictObject({
  section: z.enum(['timeline', 'operations']),
  index: z.int().nonnegative(),
  code: z.string().max(100),
  change: z.int().nonnegative().optional(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
  expected: z.string().max(512).optional(),
});
export type EditingBatchIssue = z.infer<typeof batchIssue>;

const previewResource = z.strictObject({
  timeDomain: z.enum(['source', 'result']).optional(),
  uri: z.string().startsWith('sniptale://preview/'),
  mimeType: z.enum(['video/mp4', 'video/webm', 'audio/wav', 'image/png']),
  expiresAt: z.number().describe('Unix time in milliseconds.'),
  bytes: z.int().positive(),
  start: z.number(),
  end: z.number(),
  times: z.array(z.number()).describe('Sample times on the result clock.'),
  mix: z
    .union([
      z.enum(['absent', 'unavailable', 'unchecked']),
      z.strictObject({
        peak: z.number(),
        rms: z.number(),
        levels: z
          .strictObject({
            step: z
              .number()
              .positive()
              .describe('Window length in seconds. The last window can be shorter.'),
            peakAt: z
              .number()
              .nonnegative()
              .nullable()
              .describe('First maximum on the selected clock, or null for silence.'),
            windows: z
              .array(
                z.strictObject({
                  peak: z.number().min(0).max(1),
                  rms: z.number().min(0).max(1),
                })
              )
              .min(1)
              .max(40)
              .describe('Consecutive linear levels from preview.start.'),
          })
          .optional(),
      }),
    ])
    .describe('Linear levels of the decoded 16 kHz mono preview. A sheet has no sound.'),
});
export type EditingPreviewResource = z.infer<typeof previewResource>;
const job = z.strictObject({
  preview: previewResource.optional(),
  version,
  jobId: z.uuid(),
  progress: z.number(),
  state: z.enum(['running', 'ready', 'failed', 'cancelled']),
  verification: z
    .union([
      z.literal('unavailable'),
      z.strictObject({ duration: z.number(), audio: z.boolean(), samples: z.array(z.number()) }),
    ])
    .optional(),
  file: z.string().optional(),
  audioRequirement: z
    .literal('presentation-aac')
    .optional()
    .describe(
      'MP4 presentation effects need AAC. Keep effects and sound. Use WebM only if permitted.'
    ),
  mediaId: z
    .string()
    .optional()
    .describe('Published Gallery recording. No profile file for this destination.'),
  error: z.string().optional(),
});
const selection = { active: z.string().nullable() };
const navigation = {
  requestId: write.requestId,
  version: z
    .uuid()
    .describe('Current version from project.list. Refresh after navigation or edits.'),
};

const taskFields = {
  text: z.string(),
  context: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('project') }),
    z.strictObject({
      kind: z.literal('point'),
      time: z.number(),
      timeDomain: z.enum(['source', 'result']),
    }),
    z.strictObject({
      kind: z.literal('range'),
      ...bounds,
      timeDomain: z.enum(['source', 'result']),
    }),
    z.strictObject({
      kind: z.literal('element'),
      type: z.string(),
      id: z.string(),
      timeDomain: z.literal('result'),
    }),
  ]),
  resultSlices: z.array(z.strictObject({ start: z.number(), end: z.number() })),
  messages: z.array(z.strictObject({ role: z.string(), text: z.string() })),
};
const reviewStatus = z.strictObject({
  version,
  connectionId: z.uuid(),
  wakeIdle: z.boolean(),
  steerBusy: z.boolean(),
  waitOnly: z.boolean(),
  paused: z.boolean(),
  retry: z.int().nonnegative(),
  signal: z.int().nonnegative(),
  assignment: assignment
    .extend({
      ...taskFields,
      applied: z.array(z.uuid()),
    })
    .nullable(),
});
const connected = { connectionId: z.uuid() };
const voiceSelection = z.strictObject({
  modelId: z.uuid(),
  approvedProviderId: z.uuid(),
  approvedModelCode: z.string().min(1),
  approvedDestination: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
const speechProfile = z
  .strictObject({
    selection: voiceSelection,
    voiceId: z.string(),
    responseFormat: z.string(),
  })
  .nullable();
/** Local host capability. The transport binds the granted file outside the request. */
export const newProjectTool = tool(
  'project.new',
  'Import the video granted at MCP startup into a fresh Gallery project. ' +
    'Use the current version from project.list. Save manual edits first.',
  { version: navigation.version },
  z.strictObject({
    projectId: id,
    version,
    duration: z.number(),
    width: z.number(),
    height: z.number(),
    sourceAudio: project.shape.sourceAudio,
    profile: speechProfile,
  })
);
/** The viewer and the agent share command shapes. The editor supplies its domain parsers. */
export function montageEditSchema(fields: {
  framing: z.ZodType;
  layerStyle: z.ZodType;
  structure: z.ZodType;
  lane: z.ZodType;
  rate: z.ZodType;
  maxFade: number;
  maxOffset: number;
  minVolume: number;
  maxVolume: number;
  appearance: z.ZodType;
  style: z.ZodType;
  composition: z.ZodType;
  position: z.ZodType;
  decoration: z.ZodType;
  webcamLayout: z.ZodType;
  gain: z.ZodType;
  audio: z.ZodType;
  settings: z.ZodType;
}) {
  const id = z.string().min(1).max(512);
  const instant = z.number().nonnegative();
  const audioFade = instant.max(fields.maxFade);
  const range = z.strictObject({ start: instant, end: z.number().positive() });
  const selection = { trackId: id, clipId: id };
  const sync = z.array(id).exactOptional();
  const clipSelection = { ...selection, sync, group: z.array(id).min(2).exactOptional() };
  const libraryInsert = z.strictObject({
    kind: z.literal('insert'),
    sync,
    overwrite: z.literal(true).exactOptional(),
    still: z.literal(true).exactOptional(),
    insertRange: range.exactOptional(),
    trackId: id,
    mediaId: id,
    mute: z.boolean().describe('Set false on an existing track. Only a new track can start muted.'),
    camera: z.boolean().exactOptional(),
    expected: z.strictObject({ id, duration: z.number().positive() }),
    time: instant,
    newTrack: z.boolean(),
    ripple: z.boolean(),
  });
  return z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('copy-clips'),
      token: z.uuid(),
      ...selection,
      group: z.array(id).min(2).exactOptional(),
    }),
    z.strictObject({
      kind: z.literal('paste-clips'),
      token: z.uuid(),
      time: instant,
      toTrackId: id,
      ripple: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal('insert-batch'),
      items: z.array(libraryInsert),
      audio: z.array(
        z.strictObject({
          mediaId: id,
          lane: z.enum(['music', 'voiceover']),
          time: instant,
          duration: z.number().positive(),
        })
      ),
    }),
    z.strictObject({
      kind: z.literal('clip-timing'),
      destination: id.exactOptional(),
      clips: z.array(id).min(1),
      follow: z.boolean(),
      items: z
        .array(
          z.strictObject({
            kind: z.enum([
              'shape',
              'effect',
              'label',
              'focus',
              'cursor',
              'press',
              'music',
              'voiceover',
              'sound',
              'caption',
            ]),
            itemId: id,
          })
        )
        .min(1),
    }),
    z.strictObject({
      kind: z.literal('replace-source'),
      sourceId: id,
      mediaId: id,
      expected: z.strictObject({ id, duration: z.number().positive() }),
    }),
    z
      .strictObject({
        kind: z.literal('structure'),
        value: fields.structure.exactOptional(),
        operation: z
          .strictObject({
            mode: z.enum(['duplicate', 'move', 'delete']),
            start: instant,
            end: z.number().positive(),
            at: instant,
            music: z.boolean(),
            graphics: z.boolean(),
          })
          .refine(({ start, end }) => end > start)
          .exactOptional(),
      })
      .refine(({ value, operation }) => Boolean(value) !== Boolean(operation)),
    z.strictObject({ kind: z.literal('layer-style'), trackId: id, value: fields.layerStyle }),
    z.strictObject({ kind: z.literal('style-visibility'), trackId: id, visible: z.boolean() }),
    z.strictObject({
      kind: z.literal('appearance'),
      trackId: id,
      clipId: id.exactOptional(),
      value: fields.appearance,
    }),
    z.strictObject({
      kind: z.literal('style'),
      trackId: id,
      style: fields.style,
      replace: z.boolean(),
    }),
    z.strictObject({ kind: z.literal('remove-style'), trackId: id, styleId: id }),
    z.strictObject({
      kind: z.literal('target'),
      family: z.enum(['focus', 'shape', 'label', 'effect']),
      itemId: id,
      toTrackId: id.nullable(),
    }),
    z.strictObject({ kind: z.literal('split-style'), trackId: id, styleId: id, time: instant }),
    z.strictObject({
      kind: z.literal('join'),
      trackId: id,
      leftId: id,
      rightId: id,
      settings: fields.settings.nullable(),
    }),
    z.strictObject({ kind: z.literal('split'), ...selection, time: instant }),
    libraryInsert,
    z.strictObject({
      kind: z.literal('trim'),
      partnerId: id.exactOptional(),
      ...selection,
      edge: z.enum(['start', 'end']),
      sourceTime: instant,
    }),
    z.strictObject({ kind: z.literal('remove'), ...clipSelection, ripple: z.boolean() }),
    z.strictObject({
      kind: z.enum(['move', 'duplicate']),
      solo: z.literal(true).exactOptional(),
      ...clipSelection,
      toTrackId: id,
      time: instant,
      ripple: z.boolean(),
      closeGap: z.boolean().optional(),
      overwrite: z.literal(true).exactOptional(),
    }),
    z.strictObject({ kind: z.literal('lock'), trackId: id, locked: z.boolean() }),
    z.strictObject({
      kind: z.literal('visibility'),
      trackId: id,
      visible: z.boolean(),
      lane: fields.lane.exactOptional(),
    }),
    z.strictObject({ kind: z.literal('order'), trackId: id, index: z.int().nonnegative() }),
    z.strictObject({ kind: z.literal('shift'), trackId: id, seconds: z.number() }),
    z.strictObject({ kind: z.literal('composition'), value: fields.composition }),
    z.strictObject({ kind: z.literal('position'), trackId: id, value: fields.position }),
    z.strictObject({ kind: z.literal('remove-position'), trackId: id, keyId: id }),
    z.strictObject({
      kind: z.literal('framing-default'),
      fit: z.enum(['auto', 'contain', 'cover']).describe('Apply this rule only to new clips.'),
    }),
    z.strictObject({
      kind: z.literal('canvas-layout'),
      enabled: z
        .boolean()
        .describe('Use canvas dimensions for the montage. Remove the full frame crop first.'),
    }),
    z.strictObject({
      kind: z.literal('clip-framing'),
      changes: z
        .array(
          z.strictObject({
            clipId: id,
            value: fields.framing
              .nullable()
              .describe('Replace the placement. Use null to reset the clip.'),
          })
        )
        .min(1)
        .describe('Use each clip ID once. The editor applies all changes together.'),
    }),
    z.strictObject({
      kind: z.literal('clip-fade'),
      ...selection,
      edge: z.enum(['start', 'end']),
      seconds: z.number().min(0).max(172800),
    }),
    z.strictObject({
      kind: z.literal('sync'),
      ...selection,
      seconds: z.number().min(-86400).max(86400),
    }),
    z.strictObject({
      kind: z.literal('decoration'),
      trackId: id,
      value: fields.decoration.nullable(),
    }),
    z.strictObject({
      kind: z.literal('hidden'),
      trackId: id,
      before: range.nullable(),
      after: range.nullable(),
    }),
    z.strictObject({ kind: z.literal('add-track'), trackId: id }),
    z.strictObject({
      kind: z.literal('webcam-layout'),
      trackId: id,
      value: fields.webcamLayout,
    }),
    z.strictObject({ kind: z.literal('rename-track'), trackId: id, name: z.string().max(256) }),
    z.strictObject({ kind: z.literal('delete-track'), trackId: id }),
    z.strictObject({
      kind: z.literal('clip-audio'),
      ...selection,
      patch: z
        .strictObject({
          muted: z.boolean().exactOptional(),
          offset: z.number().min(-fields.maxOffset).max(fields.maxOffset).exactOptional(),
          volume: z.number().min(fields.minVolume).max(fields.maxVolume).nullable().exactOptional(),
          fadeIn: audioFade.exactOptional(),
          fadeOut: audioFade.exactOptional(),
          speedMode: z.enum(['speed', 'mute']).exactOptional(),
        })
        .refine((value) => Object.keys(value).length > 0),
    }),
    z.strictObject({
      kind: z.literal('track-audio'),
      trackId: id,
      audio: fields.audio,
    }),
    z.strictObject({ kind: z.literal('gain'), trackId: id, gain: fields.gain }),
    z.strictObject({ kind: z.literal('remove-gain'), trackId: id, gainId: id }),
    z.strictObject({
      kind: z.literal('detach'),
      ...selection,
      lane: z.enum(['voiceover', 'music']),
    }),
    z.strictObject({
      kind: z.literal('sound'),
      soundId: id,
      edit: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('remove') }),
        z.strictObject({
          kind: z.literal('fade'),
          edge: z.enum(['fadeIn', 'fadeOut']),
          seconds: audioFade,
        }),
        z.strictObject({
          kind: z.enum(['move', 'split', 'trim-start', 'trim-end']),
          time: instant,
        }),
        z.strictObject({ kind: z.literal('settings'), audio: fields.audio }),
      ]),
    }),
    z.strictObject({
      kind: z.literal('cut'),
      sync,
      discard: z.boolean().exactOptional(),
      trackId: id,
      range,
      mode: z.enum(['ripple', 'background']),
      requested: range.optional(),
      cutId: id.optional(),
    }),
    z.strictObject({ kind: z.literal('restore'), trackId: id, cutId: id }),
    z
      .strictObject({
        kind: z.literal('speed'),
        anchorEnd: z.literal(true).exactOptional(),
        spacing: z
          .enum(['ripple', 'free', 'shift', 'overwrite'])
          .exactOptional()
          .describe(
            'Ripple moves all later clips. Shift moves collisions. Free needs space. Overwrite trims neighbors.'
          ),
        trackIds: z
          .array(id)
          .nonempty()
          .describe('Primary video first. Add the linked camera track to retime it.'),
        microphoneSoundIds: z
          .array(id)
          .nonempty()
          .exactOptional()
          .describe('One sound ID per linked microphone. Read sequence.sounds first.'),
        range,
        rate: fields.rate.optional(),
        ramp: rampField,
        audio: z.enum(['speed', 'mute']).optional(),
      })
      .refine(validSpeedGoal)
      .meta(speedGoal),
    z.strictObject({
      kind: z.literal('hold'),
      ...selection,
      hold: z.strictObject({
        id,
        at: instant,
        frameTime: instant,
        frameDuration: z.number().positive(),
        duration: z.number().positive(),
        shiftCamera: z.boolean(),
        shiftAudio: z.boolean(),
      }),
    }),
    z.strictObject({
      kind: z.literal('update-hold'),
      ...selection,
      holdId: id,
      patch: z
        .strictObject({
          at: instant.optional(),
          duration: z.number().positive().optional(),
          shiftCamera: z.boolean().optional(),
          shiftAudio: z.boolean().optional(),
        })
        .nullable(),
    }),
  ]);
}

const montageValue = (path: string) =>
  z
    .record(z.string(), z.unknown())
    .describe('Use fields ' + path + ' and preserve the other properties.');
const montageId = z.string().min(1).max(512);
export const projectControlSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('rename'), name: z.string().trim().min(1).max(256) }),
  z.strictObject({ kind: z.literal('autosave'), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('mode'), mode: z.enum(['basic', 'advanced']) }),
  z.strictObject({ kind: z.literal('reset'), sourceId: montageId.optional() }),
  z.strictObject({
    kind: z.literal('history'),
    direction: z.union([z.literal('start'), z.strictObject({ entryId: montageId })]),
  }),
  z.strictObject({
    kind: z.literal('project-cover'),
    url: z
      .string()
      .max(512 * 1024)
      .regex(/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*$/),
  }),
]);

const clipCoordinate = z.number().min(0).max(1);
const clipBounds = z
  .strictObject({
    x: clipCoordinate,
    y: clipCoordinate,
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .refine((rect) => rect.x + rect.width <= 1 && rect.y + rect.height <= 1);
const clipOffset = z.number().min(-20).max(20).describe('Offset in fractions of the cell.');

const montageEdit = montageEditSchema({
  framing: z.strictObject({
    fit: z.enum(['contain', 'cover']).optional().describe('Omit to use the composition.'),
    crop: clipBounds
      .optional()
      .describe('Visible source fractions. Preserve the basis to trim in place.'),
    basis: clipBounds
      .optional()
      .describe('Source fractions at the last fit. Omit for the entire source.'),
    scale: z.number().min(0.01).max(20).optional(),
    offsetX: clipOffset.optional(),
    offsetY: clipOffset.optional(),
    anchor: z
      .strictObject({
        x: clipCoordinate,
        y: clipCoordinate,
        atX: clipCoordinate,
        atY: clipCoordinate,
      })
      .optional()
      .describe('Align source point x,y with cell point atX,atY.'),
  }),
  appearance: montageValue('sequence.tracks.appearance'),
  style: montageValue('sequence.tracks.styles'),
  layerStyle: montageValue('sequence.tracks.layerStyle'),
  composition: montageValue('sequence.composition'),
  position: montageValue('sequence.tracks.position'),
  decoration: montageValue('sequence.tracks.decoration'),
  webcamLayout: montageValue('sequence.tracks.webcam'),
  audio: z
    .strictObject({
      muted: z.boolean(),
      volume: z.number().min(0).max(2),
      audioProcessing: z.record(z.string(), z.unknown()).exactOptional(),
    })
    .describe(
      'Use muted and volume from the selected track or sound. Keep audioProcessing to retain effects. ' +
        'The editor preserves ranges and mutes.'
    ),
  gain: montageValue('sequence.tracks.gains'),
  settings: montageValue('sequence.tracks.joins.settings'),
  structure: z.strictObject({
    scenes: z
      .array(
        z.strictObject({
          id: montageId,
          ...bounds,
          title: z.string().max(160),
          excluded: z.boolean(),
          chapter: z.boolean(),
        })
      )
      .max(5000),
    markers: z
      .array(
        z.strictObject({
          id: montageId,
          title: z.string().max(160),
          time: z.number().nonnegative(),
          color: z.enum(['blue', 'teal', 'gold', 'rose', 'violet']),
          chapter: z.boolean(),
          clipId: montageId.optional(),
        })
      )
      .max(20000),
  }),
  lane: z.enum(['zoom', 'annotationEffects', 'cursorMotion', 'mouse', 'keyboard']),
  rate: continuousRate,
  maxFade: 60,
  maxOffset: 86400,
  minVolume: 0,
  maxVolume: 2,
});

const templateTool = z.enum([
  'text',
  'shape',
  'graphic',
  'audio',
  'source-style',
  'zoom',
  'spatial',
  'cursor',
  'webcam',
  'captions',
  'background',
  'watermark',
]);
const templateTarget = z.string().min(1).max(8192);
const templateGroup = z.string().min(1).max(64);

export const editingTools = [
  tool(
    'templates.read',
    'Read the templates and targets for one inspector tool. Use key, groups, id and revision with templates.apply.',
    { version, tool: templateTool },
    z.strictObject({
      version,
      profile: z.enum(['ready', 'unavailable']),
      templates: z.array(
        z.strictObject({
          id: montageId,
          revision: montageId,
          groups: z.array(templateGroup),
          builtin: z.boolean(),
        })
      ),
      targets: z.array(
        z.strictObject({
          key: templateTarget,
          lane: z.string(),
          id: z.string().optional(),
          groups: z.array(templateGroup),
          optional: z.array(templateGroup),
          locked: z.boolean(),
        })
      ),
    })
  ),
  tool(
    'templates.apply',
    'Apply selected groups from a saved template or another target. Use templates.read for keys and revisions.',
    {
      version,
      requestId: write.requestId,
      tool: templateTool,
      target: templateTarget,
      source: z.union([
        z.strictObject({ target: templateTarget }),
        z.strictObject({ templateId: montageId, revision: montageId }),
      ]),
      groups: z
        .array(templateGroup)
        .min(1)
        .max(32)
        .refine((keys) => new Set(keys).size === keys.length),
      dryRun: z.boolean().optional(),
    },
    receipt.extend({ changed: z.boolean(), applied: z.boolean() })
  ),
  tool(
    'voice.profile',
    'Read the current Gallery speech profile and its provider binding without generating audio. Null if unavailable.',
    {},
    z.strictObject({
      version,
      profile: speechProfile,
    })
  ),
  tool(
    'review.list',
    'Read project tasks including drafts and completed work. This never authorizes or claims work.',
    {
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(50).optional(),
    },
    z.strictObject({
      version,
      total: z.int().nonnegative(),
      tasks: z.array(
        z.strictObject({
          ...taskFields,
          noteId: z.string(),
          state: z.enum(['draft', 'queued', 'working', 'question', 'check', 'done']),
          missing: z.boolean(),
        })
      ),
    })
  ),
  tool(
    'review.attach',
    'Attach only on explicit request. Reuse the same request ID for this connection. Confirm resume for saved work.',
    {
      version,
      requestId: z.uuid(),
      client: z.enum(['codex', 'claude', 'opencode', 'other']),
      resume: z.boolean().optional(),
    },
    reviewStatus
  ),
  tool(
    'review.read',
    'Refresh a claim or check for clarification. No new claim.',
    connected,
    reviewStatus
  ),
  tool(
    'review.next',
    'Claim oldest saved note or return current work. Wait only without automatic delivery.',
    { ...connected, waitMs: z.int().min(0).max(30000).optional() },
    reviewStatus
  ),
  tool(
    'review.resolve',
    'Save a summary, ask a question or stop for review. Then call review.next.',
    {
      version,
      requestId: z.uuid(),
      review: assignment,
      outcome: z
        .enum(['summary', 'question', 'problem', 'uncertain'])
        .describe(
          'Use uncertain for an unknown write result. Use problem only for a confirmed failure.'
        ),
      text: z.string().trim().min(1).max(4000),
    },
    reviewStatus
  ),
  tool(
    'review.detach',
    'Revoke this connection and cancel outstanding waits.',
    connected,
    z.strictObject({ version, detached: z.boolean() })
  ),
  tool(
    'project.list',
    'List Gallery projects and the active session. In Gallery, request materials for project.fromLibrary.',
    { materials: z.boolean().optional() },
    z.strictObject({
      ...selection,
      version: z.uuid(),
      projects: z.array(z.strictObject({ id: z.string(), name: z.string() })),
      materials: z.array(z.strictObject({ id: z.string(), name: z.string() })).optional(),
    })
  ),
  tool(
    'project.copy',
    'Duplicate the saved active project. Wait for the new active project ID, then inspect the copy.',
    navigation,
    z.strictObject({ active: z.string().min(1) })
  ),
  tool(
    'project.fromLibrary',
    'Create a project from a listed local video. Close the saved project first and list materials in Gallery.',
    { ...navigation, mediaId: montageId },
    z.strictObject({ active: z.string().min(1) })
  ),
  tool(
    'project.open',
    'Open or switch to a listed project. Save unsaved work first.',
    { ...navigation, projectId: z.string().min(1) },
    z.strictObject(selection)
  ),
  tool(
    'project.close',
    'Close the saved project and return to Gallery.',
    navigation,
    z.strictObject(selection)
  ),
  tool(
    'project.inspect',
    'Read the project and version. Use resultSlices for edits. Set at for a compact scene. ' +
      'Use frameTimeline for full renders with presentation cards.' +
      ' Page the project or a scene without rhythm or scenes.',
    {
      ...pageFields,
      at: z
        .number()
        .nonnegative()
        .optional()
        .describe(
          'Result seconds before resultDuration. Omit media, scenes and rhythm for this query.'
        ),
      scenes: z
        .array(scene)
        .min(1)
        .max(512)
        .optional()
        .describe(
          'Before narration, compare required seconds with the union of source intervals ' +
            'at 1x for each scene. Use an empty source list for a still. Includes rhythm.'
        ),
      media: z.boolean().optional(),
      history: z
        .boolean()
        .optional()
        .describe('Read history IDs for project.manage. Omit at and paging.'),
      rhythm: z
        .boolean()
        .optional()
        .describe(
          'Report authored intervals and pacing warnings, including overlaps. Actual motion requires inspecting frames.'
        ),
    },
    project.or(pointInspection).meta({ type: 'object' })
  ),
  tool(
    'tracks.read',
    'Read track data and switches. Omit path for all fields or select a path like ["zoom","regions"].' +
      ' Read ["sequence"] for tracks, sources and joins. Read ["canvasComments"] for overlay IDs.' +
      ' Read ["clips"] for exact video clip IDs, source bounds and timeline edits.' +
      ' Page objects without id or at, or captured event references. Use no path with pages.',
    {
      ...pageFields,
      path: trackPath.optional(),
      catalog: z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('transitions'), name: id.optional() }),
          z.strictObject({ kind: z.literal('animations') }),
          z
            .strictObject({
              kind: z.literal('captured'),
              sourceId: id.optional(),
              start: z.number().min(0).max(86400).optional(),
            })
            .describe(
              'Read captured click, keyboard and typing references starting in a 16-second source window. ' +
                'Default start is 0. Pages default to 32. Use interactionTimeline for edits.'
            ),
          z
            .strictObject({
              kind: z.literal('beats'),
              id: z
                .string()
                .min(1)
                .max(8192)
                .describe('Music clip address from audio.import or tracks objects.'),
              start: z
                .number()
                .min(0)
                .max(86400)
                .optional()
                .describe('File seconds inside the clip. Default is the trim start.'),
            })
            .describe(
              'Read up to 16 seconds of saved music. Returns file start, end, ' +
                'estimated BPM, first beat, confidence and suggested beatMarkers for this window. ' +
                'A null estimate means no stable pulse.'
            ),
          z
            .strictObject({ kind: z.literal('fonts'), portable: z.boolean().optional() })
            .describe(
              'List bundled and imported fonts. Set portable to require embedding permission.'
            ),
          z
            .strictObject({ kind: z.literal('audio-effects') })
            .describe(
              'Read audio effect kinds, parameters, defaults and limits for clip and role processing.'
            ),
          z
            .strictObject({
              kind: z.literal('objects'),
              at: z
                .number()
                .nonnegative()
                .optional()
                .describe(
                  'Sample shape, focus and background properties at this result time in seconds.'
                ),
              id: z.string().min(1).max(8192).optional(),
            })
            .describe(
              'List stable object addresses. Pass one address for values, supported ' +
                'actions and property constraints. Animation modes are none, keys, focus-key and phase. ' +
                'Use keyPath on keyOwner or the current object to find a background curve. ' +
                'Title motion fields include initial values and active status ' +
                'for the current preset.'
            ),
          z.strictObject({ kind: z.literal('animation'), packId: id, documentId: id }),
        ])
        .optional(),
    },
    z.strictObject({
      ...pageResult,
      version,
      projectId: id,
      enabled: z.record(z.string(), z.boolean()),
      outputVisible: z.record(z.string(), z.boolean()),
      locked: z.record(z.string(), z.boolean()),
      value: z.json(),
    })
  ),
  tool(
    'graphics.transform',
    'Move, rotate or scale all members of a graphic group. Use the group ID from annotationEffects.graphicGroups. ' +
      'Give the result time at which the group is visible. Coordinates are fractions of the plane.',
    {
      version,
      requestId: write.requestId,
      groupId: z.string().min(1).max(8192),
      at: z.number().nonnegative(),
      x: z.number().optional(),
      y: z.number().optional(),
      rotation: z.number().describe('Absolute angle in degrees.').optional(),
      scale: z.number().positive().describe('Absolute uniform scale.').optional(),
      dryRun: z.boolean().optional(),
    },
    receipt.extend({ applied: z.boolean() })
  ),
  tool(
    'project.manage',
    'Change the active project. Use project.inspect with history for entry IDs. Reset replaces edits. ' +
      'Save first and ask the user before a reset. The cover must be 320 by 180 pixels.',
    {
      version,
      requestId: write.requestId,
      edit: projectControlSchema,
    },
    receipt
  ),
  tool(
    'audio.measure',
    'Measure the accepted mix. Omit range for the whole project. Report loudness in LUFS and true peak in dBTP.',
    {
      version,
      range: z
        .strictObject(bounds)
        .refine(({ start, end }) => end > start)
        .optional(),
    },
    z.strictObject({
      version,
      report: z.strictObject({
        status: z.enum(['measured', 'no-audio', 'silent', 'too-short']),
        loudness: z.number().nullable(),
        truePeak: z.number().nullable(),
        peakTime: z.number().nullable(),
        peakChannel: z.number().nullable(),
        overloadTime: z.number().nullable(),
        gainDb: z.number(),
        limited: z.boolean(),
        normalizedLoudness: z.number().nullable(),
        normalizedTruePeak: z.number().nullable(),
        mainStart: z.number(),
        mainDuration: z.number(),
        choices: z
          .array(
            z.strictObject({ time: z.number(), db: z.number(), window: z.strictObject(bounds) })
          )
          .optional(),
        peakOverflow: z.literal(true).optional(),
        peakCount: z.number().int().nonnegative().optional(),
        peakActive: z.boolean().optional(),
        fragmentOffset: z.number().optional(),
        presentationStereo: z.literal(true).optional(),
      }),
    })
  ),
  tool(
    'audio.peaks',
    'Use a full audio.measure on this version. Select zero-based indices from report.choices to reduce peaks. ' +
      'Use remove to clear the previous correction. Measure again after a mix change.',
    {
      version,
      requestId: write.requestId,
      action: z.enum(['apply', 'remove']),
      indices: z
        .array(z.number().int().nonnegative())
        .min(1)
        .refine((values) => new Set(values).size === values.length)
        .optional(),
      dryRun: z.boolean().optional(),
    },
    receipt.extend({ applied: z.boolean() })
  ),
  tool(
    'frames.step',
    'Find the previous (-1) or next (1) frame time on the main result timeline. Render that time to check the frame.',
    { version, time: z.number().nonnegative(), direction: z.literal([-1, 1]) },
    z.strictObject({ version, time: z.number().nonnegative() })
  ),
  tool(
    'montage.source',
    'List available local video and audio. For insert-batch.audio use the listed audio mediaId directly. ' +
      'Supply a video mediaId for insert or replace-source. For microphone replacement, select microphone:true. ' +
      'Read the source id and duration. ' +
      'Pass only those two fields as expected. Check the version before each operation.',
    { version, mediaId: montageId.optional() },
    z.strictObject({
      version,
      materials: z
        .array(
          z.strictObject({
            mediaId: montageId,
            name: z.string(),
            mimeType: z.string(),
            kind: z.string(),
            duration: z.number().positive().optional(),
            microphone: z.literal(true).optional(),
          })
        )
        .optional(),
      source: z
        .strictObject({
          id: montageId,
          duration: z.number().positive(),
          width: z.number().nonnegative(),
          height: z.number().nonnegative(),
          hasAudio: z.boolean(),
          role: z.enum(['display', 'camera', 'microphone', 'system']).optional(),
          version: z.string().optional(),
        })
        .optional(),
    })
  ),
  tool(
    'montage.edit',
    'Edit one project sequence. Read tracks.read path ["sequence"] first. Use result seconds for time and ranges. ' +
      'Use sourceTime for trim. For copy-clips and paste-clips, supply the same new UUID token. ' +
      'Use clip-framing for placement and crop. Use framing-default for future inserts. ' +
      'Dry runs skip the clipboard and reject batches with audio. Read the sequence after each write.',
    {
      version,
      requestId: write.requestId,
      edit: montageEdit,
      dryRun: z.boolean().optional(),
      confirmSpeed,
    },
    receipt.extend({ applied: z.boolean(), speed: speedEffects })
  ),
  tool(
    'tracks.switch',
    'Use the tracks.read version. Set enabled for inclusion, outputVisible for output, locked for editing. ' +
      'For mouse, keyboard and cursorMotion examples see editor.guide action click or tools click.',
    {
      ...write,
      enabled: z.partialRecord(z.enum(editorTrackSwitches), z.boolean()).optional(),
      outputVisible: z.partialRecord(z.enum(editorOutputSwitches), z.boolean()).optional(),
      locked: z.partialRecord(lockableTrack, z.boolean()).optional(),
    },
    receipt
  ),
  tool(
    'project.save',
    'Flush edits and return the persisted revision.',
    write,
    receipt.extend({ revision: z.number() })
  ),
  tool('history.undo', 'Undo one editor change.', write, receipt),
  tool('history.redo', 'Redo one editor change.', write, receipt),
  tool(
    'text.create',
    'Add a narration cue. Returns edited timeline seconds.',
    { ...write, ...cue },
    inserted
  ),
  tool(
    'focus.create',
    'Add a camera focus. Returns edited timeline seconds.',
    { ...write, ...focus },
    inserted
  ),
  voiceGenerateTool(),
  tool(
    'audio.import',
    'Import a granted --audio basename without a text cue. Place at result seconds. ' +
      'Music, SFX and ambience share the music lane with independent role gains. Save first.',
    {
      ...write,
      file: z
        .string()
        .max(255)
        .regex(/^[^/\\:\p{Cc}]+\.(wav|mp3|ogg|webm|flac|m4a)$/iu),
      target: z.enum(['music', 'sfx', 'ambience', 'voiceover']),
      binding: z
        .enum(['timeline', 'recording'])
        .optional()
        .describe(
          'Timeline keeps the full clip in place by default. Recording follows source frames through cuts.'
        ),
      at: z.number().nonnegative(),
      end: z.number().positive().optional(),
      volume: z.number().min(0).max(2).optional(),
      fadeIn: z.number().min(0).max(60).optional(),
      fadeOut: z.number().min(0).max(60).optional(),
    },
    receipt.extend({ id, objectId: z.string() })
  ),
  tool(
    'media.import',
    'Import an authorized PNG, JPEG or WebP (16 MiB). ' +
      'For intro, outro or clip, also accept MP4, MOV or WebM (512 MiB). ' +
      'For font, use a granted TTF, OTF, WOFF or WOFF2 file (12 MiB) and read the fonts catalog after import. ' +
      'For clip, save first. Use the returned mediaId with montage.source, then montage.edit insert. ' +
      'On presentation-media:audio-decoder retry with muted:true and a new requestId if silent video is suitable. ' +
      'Use the basename granted by serve, call or mcp --media.',
    {
      ...write,
      target: z.enum([...editingImageTargets, 'clip', 'font']),
      muted: z.boolean().optional(),
      file: z
        .string()
        .max(255)
        .regex(/^[^/\\:\p{Cc}]+\.(png|jpe?g|webp|mp4|mov|webm|ttf|otf|woff2?)$/iu),
    },
    receipt
      .extend({
        assetId: id.optional(),
        mediaId: montageId.optional(),
        font: z.enum(['added', 'duplicate', 'restored']).optional(),
      })
      .refine(({ assetId, mediaId, font }) => [assetId, mediaId, font].filter(Boolean).length === 1)
  ),
  tool(
    'voice.attach',
    'Attach files from serve, call or mcp --audio to cues. Offset is in seconds from the cue. ' +
      'Volume is linear, 1 is unchanged. Mute applies only during takes. ' +
      'On voice-commit-unknown call project.inspect first. For this error or retry-publication, ' +
      'repeat the identical request including version and requestId.',
    {
      ...write,
      muteSource: z.boolean().optional(),
      volume: z.number().min(0).max(2).optional(),
      takes: z
        .array(
          z.strictObject({
            textId: id,
            file: z
              .string()
              .min(1)
              .max(255)
              .regex(/^[^/\\]+$/),
            offset: z.number().nonnegative().optional(),
          })
        )
        .min(1)
        .max(128),
    },
    receipt.extend({ ids: z.array(id), warning: z.literal('source-silent').optional() })
  ),
  tool(
    'timeline.edit',
    'Apply a timeline edit in seconds, including an inline Lottie annotation or a catalog animation. ' +
      'Read project.inspect after timeline changes.',
    {
      ...write,
      dryRun: z.boolean().optional(),
      confirmSpeed,
      edit: z.discriminatedUnion('kind', [
        z
          .strictObject({
            kind: z.literal('lottie'),
            ...interval,
            json: z
              .string()
              .min(2)
              .max(524288)
              .describe(
                'Raw self-contained Lottie JSON text. No URLs, executable expressions or paths.'
              ),
            attachment: z.enum(['content', 'viewport']).optional(),
          })
          .describe('Import and place one Lottie annotation in this project. No dryRun.'),
        z.strictObject({
          kind: z.literal('animation'),
          ...interval,
          packId: id,
          documentId: id,
          sha256: id,
          presetId: id.optional(),
          attachment: z.enum(['content', 'viewport']).optional(),
        }),
        ...revisions,
        z
          .strictObject({
            kind: z.literal('object'),
            ...objectEdit,
          })
          .describe(
            'Use an ID from tracks.read catalog objects. Changes use paths ' +
              'relative to that object. Set new timing on duplicate when required.'
          ),
        z.strictObject({
          kind: z.literal('overlay'),
          lane: z.literal('canvasComment'),
          id: id.optional(),
          value: trackValues.nullable(),
        }),

        ...insertions,
      ]),
    },
    receipt.extend({ id: z.string().min(1).max(8192), speed: speedEffects })
  ),
  tool(
    'frames.render',
    'Render up to eight times in seconds. Default result includes intro and outro. ' +
      'Add frameTimeline main start to edit times when present. Source decodes ' +
      'the original, including removed intervals. Use sheet for labeled frames. ' +
      'On protected-source, use result times and omit timeDomain. Keep protective edits in place.',
    {
      version,
      sourceId: id
        .optional()
        .describe('Select an original from tracks.read sequence.sources. Use timeDomain source.'),
      timeDomain: z.enum(['source', 'result']).optional(),
      settings: renderOverrides.describe(
        'Copy settings from export.start for result frames. Check each returned frame time.'
      ),
      sheet: z.boolean().optional(),
      times: z.array(z.number().nonnegative()).min(1).max(8),
    },
    renderedFrames
  ),
  tool(
    'preview.range',
    'Preview up to 10 seconds. Set waitMs:30000 for ready media. If running, use export.status with jobId. ' +
      'Read the resource within five minutes. Use sheet for clients without video support.',
    {
      version,
      requestId: write.requestId,
      sourceId: id.optional().describe('Select the original for a source audio preview.'),
      waitMs: z
        .int()
        .min(0)
        .max(30000)
        .optional()
        .describe('Wait for a ready preview. Omit for an asynchronous job.'),
      timeDomain: z
        .enum(['source', 'result'])
        .optional()
        .describe(
          'Default result. Use source with audio only for the original recording, including muted audio.'
        ),
      start: z.number().nonnegative(),
      end: z
        .number()
        .positive()
        .describe('Exclusive time in seconds on the selected clock. Maximum interval 10 seconds.'),
      levels: z
        .boolean()
        .optional()
        .describe(
          'Include peak time and 250 ms peak and RMS windows for decoded audio or video in preview.mix.levels.'
        ),
      mode: z
        .enum(['video', 'audio', 'sheet'])
        .describe('Video with mix up to 720p at 30 fps, mono WAV, or a PNG contact sheet.'),
    },
    job
  ),
  exportCapabilitiesTool,
  tool(
    'export.start',
    'Export saved video, archive or material. Use waitMs. Poll export.status only while running.',
    {
      ...write,
      format: z.enum(['video', 'archive', 'material']),
      waitMs: z
        .int()
        .min(0)
        .max(30000)
        .optional()
        .describe('Wait up to 30000 ms in the CLI or MCP client. Omit for an immediate job ID.'),
      material: exportMaterial
        .optional()
        .describe(
          'Required for material only. Writes a profile file. Use advanced mode for subtitles, chapters and markers.'
        ),
      selection: exportRange
        .optional()
        .describe(
          'Video only. Main result seconds before intro and outro. Basic mode can align the range to keyframes.'
        ),
      destination: z
        .enum(['download', 'gallery', 'preview'])
        .optional()
        .describe(
          'Video only. Download writes a profile file. Preview requires a selection. Gallery saves the full video only.'
        ),

      settings: renderOverrides.describe('Advanced video only. Overrides apply to one export.'),
      render: renderIntentSchema
        .optional()
        .describe(
          'Advanced video only. Use codec with a compatible container. The size preset requires targetBytes. ' +
            'The file size can differ from the target. Do not set quality with size. Unavailable providers fail. ' +
            'Use server only for an available local profile in a managed editor. It writes the full video to a file.'
        ),
      container: z
        .enum(['mp4', 'webm'])
        .optional()
        .describe(
          'Advanced video only. One job. Try webm for audio-encoder failures if the brief permits it.'
        ),
      verify: z
        .boolean()
        .optional()
        .describe(
          'Video only. Probe the encoded duration in seconds, audio track presence ' +
            'and three decoded frame timestamps. An unavailable probe preserves the output.'
        ),
    },
    job
  ),
  tool(
    'export.status',
    'Read the export state. A ready job returns a file, Gallery mediaId or preview resource.',
    {
      jobId: z.uuid(),
      waitMs: z
        .int()
        .min(0)
        .max(30000)
        .optional()
        .describe(
          'Wait up to 30000 ms for a terminal state. MCP defaults to 20000. Use 0 for an immediate snapshot.'
        ),
    },
    job
  ),
  tool('export.cancel', 'Cancel the current export or preview.', { jobId: z.uuid() }, job),
  batchTool(),
] as const;

function voiceGenerateTool() {
  const draft = z
    .strictObject({
      text: z
        .string()
        .max(2 ** 20)
        .regex(/\S/u)
        .describe('Up to 128 nonblank lines. Each trimmed line can have 4096 UTF-16 code units.'),
      at: bounds.start.describe('Start in result seconds.'),
      end: bounds.end
        .optional()
        .describe('Exclusive limit in result seconds. Defaults to video end.'),
      subtitles: z
        .boolean()
        .optional()
        .describe('Create matching editable cues. Defaults to false.'),
      voiceId: z.string().max(200).regex(/\S/u).optional(),
      speed: z.number().min(0.25).max(4).optional(),
      responseFormat: z.enum(['mp3', 'wav', 'pcm']).optional(),
      instructions: z.string().max(10_000).optional(),
      reuseRequestId: z
        .uuid()
        .optional()
        .describe(
          'Reuse the retained takes from this request. No synthesis without generateRemaining.'
        ),
      generateRemaining: z
        .int()
        .min(1)
        .max(127)
        .optional()
        .describe(
          'Explicitly approve this exact number of missing paid requests after speech-incomplete.'
        ),
    })
    .refine(({ at, end }) => end === undefined || end > at)
    .refine(
      ({ reuseRequestId, generateRemaining }) =>
        generateRemaining === undefined || reuseRequestId !== undefined
    );
  const base = tool(
    'voice.generate',
    'Save first. Use textId for one saved cue or draft for new speech. ' +
      'Each nonblank line costs one request to the approved provider and model. ' +
      'Get explicit permission for text transfer and cost. Use voice.profile for selection and defaults. ' +
      'Check the returned clip IDs in project.inspect. For retry-attachment, repeat the identical request ' +
      'or use a new UUID with draft.reuseRequestId and change only at or end. ' +
      'For speech-incomplete:ready:remaining, inspect first. With new approval use a new UUID, ' +
      'draft.reuseRequestId and draft.generateRemaining. Never repeat uncertain paid work.',
    {
      ...write,
      textId: id.optional(),
      draft: draft.optional(),
      selection: voiceSelection.describe(
        'Use ai list to verify the approved model, provider and destinationBinding.'
      ),
      muteSource: z
        .boolean()
        .optional()
        .describe('Mute the source during each take. Defaults to false.'),
      volume: z.number().min(0).max(2).optional().describe('Clip gain. Defaults to 1.'),
    },
    receipt.extend({ ids: z.array(id), warning: z.literal('source-silent').optional() })
  );
  const validSource = ({ textId, draft, requestId }: z.infer<typeof base.input>) =>
    (textId === undefined) !== (draft === undefined) && draft?.reuseRequestId !== requestId;
  return {
    ...base,
    input: base.input.refine(validSource).meta({
      oneOf: [{ required: ['textId'] }, { required: ['draft'] }],
    }),
    request: base.request.refine(validSource),
  };
}

function batchTool() {
  const base = tool(
    'edit.batch',
    'One undo step. On dryRun, fix all issues and preview again before writing. ' +
      'Supply operations or recipe, never both. See editor.guide action rows for title layouts. ' +
      'Use editor.guide action privacy to cover or blur an area. ' +
      'Operation indexes start at zero. Chapters are editable title cards. Omit ids to style all titles.',
    {
      ...write,
      dryRun: z.boolean().optional(),
      confirmSpeed,
      inspectAt: z
        .array(z.number().nonnegative())
        .min(1)
        .max(8)
        .optional()
        .describe(
          'Use only with dryRun. Compare candidates at the same result seconds after the edits.'
        ),
      timeline: z
        .array(z.discriminatedUnion('kind', [...insertions, ...revisions]))
        .min(1)
        .max(512)
        .optional()
        .describe(
          'Update, delete or duplicate existing intervals by ID. Insert source intervals. Result times ' +
            'in operations refer to the new timeline. One undo for the complete batch.'
        ),
      operations: z.array(operation).max(512).describe('Use [] with timeline or follow only.'),
      follow: z
        .strictObject({
          id: z
            .string()
            .min(1)
            .max(8192)
            .describe('A live rectangle address or $ref in this batch.'),
          at: z.number().nonnegative().describe('Result seconds at the manual starting position.'),
          end: z.number().positive().optional(),
        })
        .optional()
        .describe(
          'Track the region locally for up to 10 seconds after the edits. ' +
            'Stops at the next source key or cut. Zero keys leaves the whole batch unapplied. ' +
            'Use a separate batch for timeline edits.'
        ),
    },
    receipt.extend({
      applied: z.boolean(),
      follow: z
        .strictObject({
          keys: z.number().int().nonnegative(),
          through: z.number(),
          manualAt: z.number().optional(),
        })
        .optional()
        .describe(
          'Count of source keys and last matched result time. Place a manual point at manualAt if present.'
        ),
      issues: z.array(batchIssue).optional(),
      speed: speedEffects,
      resultDuration: z.number().optional(),
      affected: z.array(z.string()).optional(),
      rhythm: rhythm.optional(),
      checks: z
        .array(
          z.strictObject({
            at: z.number(),
            sourceTime: z.number(),
            scale: z.number(),
            visibleSource: fractions,
            layers: z.array(
              z.strictObject({
                id: z.string(),
                space: z.string(),
                box: fractions.extend({ rotation: z.number() }),
                viewportBox: fractions
                  .nullable()
                  .describe(
                    'Projected box in viewport fractions before masking. Null if the projection is unavailable.'
                  ),
              })
            ),
            warnings: z.array(
              z.strictObject({
                code: z.enum([
                  'cropped',
                  'outside',
                  'protected',
                  'outside-crop',
                  'hidden',
                  'transparent',
                  'title-overlap',
                  'uncovered-edge',
                  'abrupt-return',
                  'gain-risk',
                ]),
                ids: z.array(z.string()),
              })
            ),
          })
        )
        .optional()
        .describe(
          'Sampled visibility, geometry and gain risks. Warnings do not block edits or prove audio clipping.'
        ),
      timeline: z
        .array(
          z.strictObject({
            id,
            start: z.number(),
            end: z.number(),
            kind: z.string(),
            deleted: z.literal(true).optional(),
          })
        )
        .optional(),
      results: z.array(
        z.strictObject({
          id: z.string().min(1).max(8192).optional(),
          ref: z.string().optional(),
          objectId: z
            .string()
            .min(1)
            .max(8192)
            .optional()
            .describe('Stable address for tracks.read and object.edit.'),
          start: bounds.start.optional(),
          end: bounds.end.optional(),
          count: z.number().optional(),
        })
      ),
    })
  );
  const fields = {
    ...base.input.shape,
    operations: base.input.shape.operations.optional(),
    recipe: layoutRecipe.optional(),
  };
  const exactlyOne = (value: { operations?: unknown; recipe?: unknown }) =>
    (value.operations === undefined) !== (value.recipe === undefined);
  const input = z
    .strictObject(fields)
    .refine(exactlyOne)
    .meta({
      oneOf: [{ required: ['operations'] }, { required: ['recipe'] }],
    });
  const request = z
    .strictObject({ ...fields, type: z.literal('edit.batch'), recipe: compiledLayout.optional() })
    .refine(exactlyOne)
    .transform(({ recipe, operations, ...rest }) => ({
      ...rest,
      operations: recipe?.operations ?? operations ?? [],
    }));
  return { ...base, input, request };
}

export type EditingRequest = z.infer<(typeof editingTools)[number]['request']>;

/** The host and the managed page must agree before the first upload. */
export function localRenderProfile(request: Extract<EditingRequest, { type: 'export.start' }>) {
  const { render, settings, container, format, destination, selection } = request;
  const size = render?.preset === 'size';
  if (
    size &&
    (container !== 'mp4' ||
      render.codec !== 'avc' ||
      !render.targetBytes ||
      render.targetBytes > sizeMp4Profile.maxBytes)
  )
    return null;
  const profile = size
    ? sizeMp4Profile
    : container === 'mp4' && render?.codec === 'avc'
      ? managedMp4Profile
      : isolatedRenderProfile;
  if (
    render?.provider !== 'server' ||
    format !== 'video' ||
    selection ||
    request.material ||
    (destination ?? 'download') !== 'download' ||
    (container ?? profile.container) !== profile.container ||
    (!size && (render.preset ?? 'balanced') !== 'balanced') ||
    (render.codec ?? profile.video) !== profile.video ||
    (!size && render.targetBytes !== undefined) ||
    settings?.quality !== undefined ||
    (settings?.resolution ?? 'SOURCE') !== 'SOURCE' ||
    (settings?.detailEnhancement ?? 'off') !== 'off' ||
    (settings?.frameRateMode ?? 'constant') !== 'constant'
  )
    return null;
  if (!settings?.frameRate) return { profile, fps: profile.sourceFps };
  return profile !== managedMp4Profile && settings.frameRate === profile.fps
    ? { profile, fps: profile.fps }
    : null;
}

/** Preserve the rate query for callers that do not need the container. */
export function localRenderRate(request: Extract<EditingRequest, { type: 'export.start' }>) {
  return localRenderProfile(request)?.fps ?? null;
}

export function parseEditingRequest(raw: unknown): EditingRequest {
  if (typeof raw === 'object' && raw !== null && 'type' in raw) {
    const definition = editingTools.find((tool) => tool.name === raw.type);
    const parsed = definition?.request.safeParse(raw);
    if (parsed?.success) {
      const request = parsed.data;
      if (request.type === 'export.start') {
        if ((request.format === 'material') !== !!request.material) throw Error('invalid-request');
        if (
          (request.destination === 'gallery' && request.selection) ||
          (request.destination === 'preview' && !request.selection)
        )
          throw Error('invalid-request');
        if (
          request.format !== 'video' &&
          (request.container ||
            request.render !== undefined ||
            request.settings ||
            (request.format === 'archive' ? request.verify : request.verify !== undefined) ||
            request.selection ||
            request.destination)
        )
          throw Error('invalid-request');
      }
      if (
        (request.type === 'project.inspect' || request.type === 'tracks.read') &&
        (request.limit !== undefined || request.cursor !== undefined)
      ) {
        if (
          request.type === 'project.inspect'
            ? request.scenes || request.history || request.rhythm !== undefined
            : request.path ||
              (request.catalog?.kind !== 'captured' &&
                (request.catalog?.kind !== 'objects' ||
                  request.catalog.id !== undefined ||
                  request.catalog.at !== undefined))
        )
          throw Error('invalid-request');
      }
      if (request.type === 'tracks.read' && request.catalog?.kind === 'captured' && request.path)
        throw Error('invalid-request');
      if (
        request.type === 'graphics.transform' &&
        request.x === undefined &&
        request.y === undefined &&
        request.rotation === undefined &&
        request.scale === undefined
      )
        throw Error('empty-patch');
      if (request.type === 'media.import') {
        const video = presentationVideoName.test(request.file);
        const presentation = request.target === 'intro' || request.target === 'outro';
        if (
          (request.target === 'font') !== editingFontName.test(request.file) ||
          (video && !presentation && request.target !== 'clip') ||
          (request.muted !== undefined && (!video || !presentation))
        )
          throw Error('invalid-request');
      }
      if (
        (request.type === 'frames.render' || request.type === 'preview.range') &&
        request.sourceId !== undefined &&
        (request.timeDomain !== 'source' ||
          (request.type === 'preview.range' && request.mode !== 'audio'))
      )
        throw Error('invalid-request');
      if (request.type === 'frames.render' && request.timeDomain === 'source' && request.settings)
        throw Error('invalid-request');
      if (
        request.type === 'edit.batch' &&
        ((!request.operations.length && !request.follow && !request.timeline) ||
          (request.follow && request.timeline))
      )
        throw Error('invalid-request');
      if ('confirmSpeed' in request && request.confirmSpeed && request.dryRun)
        throw Error('invalid-request');
      if (request.type === 'edit.batch' && request.inspectAt && !request.dryRun)
        throw Error('dry-run-required');
      if (
        request.type === 'project.inspect' &&
        request.at !== undefined &&
        (request.scenes ||
          request.history ||
          request.rhythm !== undefined ||
          request.media !== undefined)
      )
        throw new Error('invalid-request');
      return request;
    }
    const path = parsed?.error.issues[0]?.path;
    if (
      (raw.type === 'frames.render' || raw.type === 'export.start') &&
      path?.[0] === 'settings' &&
      path[1] === 'frameRateMode'
    )
      throw new Error('unsupported-frame-rate-mode');
    if (path?.[0] === 'recipe') throw Error('invalid-request:' + path.join('.'));
    if (path?.[0] === 'timeline' && typeof path[1] === 'number')
      throw new Error('timeline:' + path[1] + ':invalid-request');
    if (path?.[0] === 'operations' && typeof path[1] === 'number' && path[2] === 'fontSize')
      throw new Error('operation:' + path[1] + ':font-size-fraction');
    if (path?.[0] === 'operations' && typeof path[1] === 'number')
      throw new Error('operation:' + path[1] + ':invalid-request');
  }
  throw new Error('invalid-request');
}

const diagnosticSource = z.enum(['server', 'editor', 'agent', 'delivery', 'tasks', 'mcp', 'ai']);
const diagnosticLevel = z.enum(['info', 'warn', 'error']);
const delivery = z.enum(['wait', 'automatic', 'offline', 'denied', 'unknown', 'expired']);
export const editorSignal = z.enum([
  'accepted',
  'uncertain',
  'refused',
  'unavailable',
  'queue-denied',
  'queue-unavailable',
]);
export const editorLogEntry = z.strictObject({
  time: z.iso.datetime(),
  source: diagnosticSource,
  level: diagnosticLevel,
  context: z.string().regex(/^(?:editor|[0-9]{1,8} ms)$/),
  message: z.union([
    z.enum(editingTools.map((tool) => tool.name)),
    delivery,
    editorSignal,
    z.enum([
      'started',
      'connected',
      'disconnected',
      'attached',
      'detached',
      'queued',
      'withdrawn',
      'changed',
      'retry',
      'saved',
      'configuration',
      'provider',
      'provider-http-401',
      'provider-http-402',
      'provider-http-403',
      'provider-http-429',
      'provider-relay-failed',
      'failed',
      'invalid-request',
    ]),
  ]),
});
export const editorHealth = z.strictObject({
  project: z.boolean(),
  client: z.enum(['codex', 'opencode', 'claude', 'other']).nullable(),
  delivery: delivery.nullable(),
  paused: z.boolean(),
  queued: z.int().nonnegative(),
  working: z.boolean(),
});
export const diagnosticTools = [
  tool(
    'diagnostics.logs',
    'Read recent editor events, oldest first. No project content or session credentials.',
    {
      source: diagnosticSource.optional(),
      level: diagnosticLevel.optional(),
      limit: z.int().min(1).max(512).optional(),
    },
    z.strictObject({ entries: z.array(editorLogEntry).max(512) })
  ),
  tool(
    'diagnostics.doctor',
    'Check the service, Gallery and task delivery. ' +
      'Compare packageVersion, editorApiVersion and buildId with the installed package.',
    {},
    z.strictObject({
      server: z.boolean(),
      browser: z.boolean(),
      session: editorHealth.nullable(),
      packageVersion: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/)
        .optional(),
      editorApiVersion: z.int().positive().optional(),
      buildId: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
  ),
] as const;
export const showSessionTool = tool(
  'session.show',
  'Show Gallery or reopen a disconnected tab. Check diagnostics.doctor and project.list before editing.',
  {},
  z.strictObject({ requested: z.literal(true) })
);
export const guideTool = tool(
  'editor.guide',
  'Discover available actions, granted audio basenames and examples. ' +
    'Use a tool name or a tool and action such as montage.edit insert. ' +
    'Pass action for one schema or a recipe (quick, rows, group, return, budget, narration, render, privacy). ' +
    'Find tasks by action such as tap, key, cursor, follow, filter, split screen, mute or comment. ' +
    'Pass field for track properties, e.g. zoom.regions.perspective.',
  { action: z.string().min(1).max(80).optional(), field: z.string().max(200).optional() },
  z.strictObject({ guide: z.string(), audio: z.array(z.string()) })
);
export function automaticRequestId(name: string) {
  return (
    !['voice.generate', 'voice.attach', 'review.attach'].includes(name) &&
    editingTools.some((tool) => tool.name === name && 'requestId' in tool.input.shape)
  );
}
export const editorTools = [
  guideTool,
  ...editingTools,
  ...diagnosticTools,
  showSessionTool,
] as const;

/** Only a trusted Desktop MCP host can supply the thread identity for these tools. */
export const desktopTools = [
  tool(
    'session.open',
    'Get a single-use viewer URL for the active project. Open it directly in the embedded browser. Never share it.',
    {},
    z.strictObject({ url: z.string().url() })
  ),
  tool(
    'session.attach',
    'Connect the current Codex thread when the user requests it. Reuse an existing connection.',
    {},
    reviewStatus
  ),
  tool(
    'session.resume',
    'Resume saved tasks only after explicit user confirmation.',
    {},
    reviewStatus
  ),
  tool(
    'session.detach',
    'Disconnect the current thread at the user’s request.',
    {},
    z.strictObject({ version, detached: z.boolean() })
  ),
  tool(
    'review.read',
    'Read the current assignment for this thread without a new claim.',
    {},
    reviewStatus
  ),
  tool(
    'review.next',
    'Claim the next task for this thread. Copy the tag from a wake notification when present.',
    { tag: z.uuid().optional() },
    reviewStatus
  ),
] as const;

export function editingToolSchemas(video = false, mcp = false, desktop = false) {
  const catalog =
    mcp && desktop
      ? [
          ...editorTools.filter(
            ({ name }) =>
              !['review.attach', 'review.detach', 'review.next', 'review.read'].includes(name)
          ),
          ...desktopTools,
        ]
      : editorTools;
  return (video ? [...catalog, newProjectTool] : catalog).map(
    ({ name, description, input, output }) => ({
      name,
      description,
      inputSchema: (() => {
        const schema = z.toJSONSchema(input, { io: 'input' });
        if (automaticRequestId(name) && schema.required)
          schema.required = schema.required.filter((key) => key !== 'requestId');
        return schema;
      })(),
      outputSchema: z.toJSONSchema(mcp && name === 'frames.render' ? mcpFrames : output),
    })
  );
}
