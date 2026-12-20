import {
  cameraPresets,
  cameraFields,
  cameraPositionFields,
  perspectiveFields,
  depthFields,
  depthModes,
} from './spatial.ts';
import { backgroundFields, backgroundTransitions, isBackgroundChannel } from './background.ts';
import {
  graphicKinds,
  connectorWidth,
  liveFields,
  rectangleFields,
  rectangleColor,
  rectangleTransitions,
  keySpeedLimits,
  validKeySpeed,
} from './rectangle.ts';
import { VideoQuality } from './types/quality.ts';
import { VideoResolutionPreset } from './types/output-profile.ts';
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
  position: z.enum(['top', 'bottom']),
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
const lockableTrack = z.enum([
  ...editorTrackSwitches.filter((track) => track !== 'audio' && track !== 'actions'),
  'source',
] as const);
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
  z.strictObject({
    kind: z.literal('speed'),
    clipId,
    ...bounds,
    rate: z.number().positive(),
    audio: z.enum(['speed', 'mute']),
  }),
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
      'Add a shape or a live source region. Use values for the output box. ' +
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
    focus: z.array(z.strictObject({ id: z.string(), family: z.string() })),
    layers: z
      .array(
        z.strictObject({
          id: z.string(),
          kind: z.enum(['title', 'annotation', ...graphicKinds]),
          strokeWidth: z.number().optional(),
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

const renderOverrides = z
  .strictObject({
    frameRate: z.literal([0, 24, 30, 60]).optional(),
    frameRateMode: z.enum(['constant', 'adaptive']).optional(),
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
export const editingTools = [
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
    'List available Gallery video projects and the active session.',
    {},
    z.strictObject({
      ...selection,
      version: z.uuid(),
      projects: z.array(z.strictObject({ id: z.string(), name: z.string() })),
    })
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
      locked: z.record(z.string(), z.boolean()),
      value: z.json(),
    })
  ),
  tool(
    'tracks.switch',
    'Use tracks.read version to enable or lock tracks. Respect locks. Source video stays enabled. ' +
      'For mouse, keyboard and cursorMotion examples see editor.guide action click or tools click.',
    {
      ...write,
      enabled: z.partialRecord(z.enum(editorTrackSwitches), z.boolean()).optional(),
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
  tool(
    'voice.generate',
    'Generate and attach one saved narration cue using its configured Gallery speech model. ' +
      'Requires explicit permission for paid text transfer to the named provider and model. ' +
      'For retry-attachment, repeat the identical request while the take ' +
      'is available. Never retry with a new UUID after an uncertain result.',
    {
      ...write,
      textId: id,
      selection: voiceSelection.describe(
        'Use ai list to verify the approved model, provider and destinationBinding.'
      ),
      muteSource: z.boolean().optional(),
      volume: z.number().min(0).max(2).optional(),
    },
    receipt.extend({ ids: z.array(id), warning: z.literal('source-silent').optional() })
  ),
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
      'For intro or outro, also accept MP4, MOV or WebM (512 MiB). ' +
      'On presentation-media:audio-decoder retry with muted:true and a new requestId if silent video is suitable. ' +
      'Use the basename granted by serve, call or mcp --media. Returns the attached project asset ID.',
    {
      ...write,
      target: z.enum(editingImageTargets),
      muted: z.boolean().optional(),
      file: z
        .string()
        .max(255)
        .regex(/^[^/\\:\p{Cc}]+\.(png|jpe?g|webp|mp4|mov|webm)$/iu),
    },
    receipt.extend({ assetId: id })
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
    receipt.extend({ id: z.string().min(1).max(8192) })
  ),
  tool(
    'frames.render',
    'Render up to eight times in seconds. Default result includes intro and outro. ' +
      'Add frameTimeline main start to edit times when present. Source decodes ' +
      'the original, including removed intervals. Use sheet for labeled frames. ' +
      'On protected-source, use result times and omit timeDomain. Keep protective edits in place.',
    {
      version,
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
  tool(
    'export.start',
    'Export saved video or a portable archive to the profile directory. Poll export.status for completion.',
    {
      ...write,
      format: z.enum(['video', 'archive']),
      settings: renderOverrides.describe('Advanced video only. Overrides apply to one export.'),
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
    'Read export state and confirmed filename.',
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

function batchTool() {
  const base = tool(
    'edit.batch',
    'One undo step. On dryRun, fix all issues and preview again before writing. ' +
      'Supply operations or recipe, never both. See editor.guide action rows for title layouts. ' +
      'Operation indexes start at zero. Chapters are editable title cards. Omit ids to style all titles.',
    {
      ...write,
      dryRun: z.boolean().optional(),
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

export function parseEditingRequest(raw: unknown): EditingRequest {
  if (typeof raw === 'object' && raw !== null && 'type' in raw) {
    const definition = editingTools.find((tool) => tool.name === raw.type);
    const parsed = definition?.request.safeParse(raw);
    if (parsed?.success) {
      const request = parsed.data;
      if (
        (request.type === 'project.inspect' || request.type === 'tracks.read') &&
        (request.limit !== undefined || request.cursor !== undefined)
      ) {
        if (
          request.type === 'project.inspect'
            ? request.scenes || request.rhythm !== undefined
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
      if (request.type === 'media.import') {
        const video = presentationVideoName.test(request.file);
        if (video ? !['intro', 'outro'].includes(request.target) : request.muted !== undefined)
          throw Error('invalid-request');
      }
      if (request.type === 'frames.render' && request.timeDomain === 'source' && request.settings)
        throw Error('invalid-request');
      if (
        request.type === 'edit.batch' &&
        ((!request.operations.length && !request.follow && !request.timeline) ||
          (request.follow && request.timeline))
      )
        throw Error('invalid-request');
      if (request.type === 'edit.batch' && request.inspectAt && !request.dryRun)
        throw Error('dry-run-required');
      if (
        request.type === 'project.inspect' &&
        request.at !== undefined &&
        (request.scenes || request.rhythm !== undefined || request.media !== undefined)
      )
        throw new Error('invalid-request');
      return request;
    }
    const path = parsed?.error.issues[0]?.path;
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
    'Check the local service, Gallery, project and task delivery without claiming work.',
    {},
    z.strictObject({ server: z.boolean(), browser: z.boolean(), session: editorHealth.nullable() })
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
    'Pass action for one schema or a recipe (rows, group, return, budget). ' +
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
