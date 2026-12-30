import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { createCameraFollowSettings } from '../../project/camera/cursor-policy';
import { defaultMotionBlur, MOTION_BLUR_PHASES } from '../../project/motion/blur';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
  DEFAULT_CURSOR_COMPOSITION,
} from '../../project/motion/spatial';
import { quickEditFocusType } from '../advanced/focus-layout';
import type {
  QuickEditAdvancedContent,
  QuickEditCameraTransform,
  QuickEditZoomRegion,
} from '../advanced/types';
import { parseZoomRegion } from '../advanced/validation';
import {
  createQuickEditZoomRegion,
  spatialFocus,
  updateQuickEditZoomRegion,
} from '../advanced/zoom';
import { sameReviewValue } from '../history-equality';
import {
  templateSettings,
  type TemplateAdapter,
  type TemplateFields,
  type TemplateSnapshot,
  type TemplateTarget,
} from './contract';

const transformFields = {
  scale: 'scale',
  centerX: 'position',
  centerY: 'position',
  spatial: 'projection',
} satisfies TemplateFields<QuickEditCameraTransform, 'scale' | 'position' | 'projection'>;
const settings = {
  cameraFollow: 'follow',
  followCursor: 'follow',
  cursorComposition: 'cursorComposition',
  perspective: 'perspective',
  depthOfField: 'depthOfField',
  spatialMotion: 'spatialMotion',
  motionBlur: 'motionBlur',
  enter: 'enter',
  exit: 'exit',
} as const;
const fields = {
  ...settings,
  transform: 'transform',
  id: 'identity',
  effect: 'family',
  spotlight: 'family',
  border: 'family',
  start: 'placement',
  end: 'placement',
  sourceAnchor: 'placement',
  visualAnchor: 'placement',
  binding: 'placement',
  timeDomain: 'placement',
  linkTo: 'placement',
  linkEasing: 'placement',
  overlapPolicy: 'placement',
  dormant: 'placement',
  keys: 'keyframes',
  cursorFocus: 'projection',
  spatialClock: 'projection',
  phaseClock: 'projection',
  borderClock: 'projection',
} satisfies TemplateFields<
  QuickEditZoomRegion,
  | (typeof settings)[keyof typeof settings]
  | 'transform'
  | 'identity'
  | 'family'
  | 'placement'
  | 'keyframes'
  | 'projection'
>;

function toolFor(region: QuickEditZoomRegion): 'zoom' | 'spatial' | null {
  switch (quickEditFocusType(region)) {
    case 'zoom':
      return 'zoom';
    case '3d':
      return 'spatial';
    case 'border':
    case 'lens':
    case 'spotlight':
      return null;
  }
}

/** A keyed pose belongs to its own clock. Editing a hidden static pose would have no effect. */
function groupsFor(region: QuickEditZoomRegion): TemplateSnapshot['groups'] {
  const { transform } = region;
  const keyed = Boolean(region.keys?.length);
  const spatial = region.effect === '3d';
  return {
    [fields.enter]: region.enter,
    [fields.exit]: region.exit,
    [fields.cursorComposition]: region.cursorComposition ?? null,
    [fields.motionBlur]:
      region.motionBlur && Object.keys(region.motionBlur).length ? region.motionBlur : null,
    ...(!spatial
      ? {
          [fields.followCursor]: {
            followCursor: region.followCursor ?? null,
            cameraFollow: region.cameraFollow ?? null,
          },
        }
      : {}),
    ...(!spatial && !keyed
      ? {
          [transformFields.scale]: transform.scale,
          position: templateSettings(transform, transformFields, 'position'),
        }
      : {}),
    ...(!spatial || !keyed
      ? {
          [fields.perspective]: region.perspective ?? null,
          [fields.depthOfField]: region.depthOfField ?? null,
        }
      : {}),
    ...(spatial && !keyed ? { [fields.spatialMotion]: region.spatialMotion ?? null } : {}),
  };
}

function writeValue(target: Record<string, unknown>, key: string, value: unknown) {
  if (value === null) delete target[key];
  else target[key] = value;
}

/** Validate sparse edits on the resolved group. Missing fields are kept on the recipient. */
function resolveGroup(region: QuickEditZoomRegion, key: string, value: unknown) {
  if (!isPlainRecord(value)) return value;
  switch (key) {
    case 'enter':
    case 'exit':
      return { ...region[key], ...value };
    case 'cursorComposition':
      return { ...(region.cursorComposition ?? DEFAULT_CURSOR_COMPOSITION), ...value };
    case 'depthOfField':
      return { ...(region.depthOfField ?? DEFAULT_CAMERA_DEPTH), ...value };
    case 'perspective':
      return { ...(region.perspective ?? DEFAULT_CAMERA_PERSPECTIVE), ...value };
    case 'motionBlur': {
      const result: Record<string, unknown> = { ...region.motionBlur };
      for (const phase of MOTION_BLUR_PHASES) {
        const setting = value[phase];
        if (isPlainRecord(setting))
          result[phase] = { ...(region.motionBlur?.[phase] ?? defaultMotionBlur), ...setting };
      }
      return result;
    }
    default:
      return value;
  }
}

function matchesSupplied(supplied: unknown, accepted: unknown): boolean {
  if (!isPlainRecord(supplied)) return sameReviewValue(supplied, accepted);
  if (!isPlainRecord(accepted)) return false;
  const entries = Object.entries(supplied);
  return (
    entries.length > 0 &&
    entries.every(
      ([name, value]) => Object.hasOwn(accepted, name) && matchesSupplied(value, accepted[name])
    )
  );
}

function patchCamera(region: QuickEditZoomRegion, input: TemplateSnapshot) {
  if (input.version !== 1 || input.tool !== toolFor(region)) return null;
  const available = groupsFor(region);
  const supplied = Object.entries(input.groups);
  if (!supplied.length) return null;
  const transform: Record<string, unknown> = { ...region.transform };
  const draft: Record<string, unknown> = { ...region, transform };
  for (const [key, value] of supplied) {
    if (!Object.hasOwn(available, key) || value === undefined) return null;
    if (key === 'scale') transform['scale'] = value;
    else if (key === 'position') {
      if (!isPlainRecord(value)) return null;
      if (Object.hasOwn(value, 'centerX')) transform['centerX'] = value['centerX'];
      if (Object.hasOwn(value, 'centerY')) transform['centerY'] = value['centerY'];
    } else if (key === 'follow') {
      if (!isPlainRecord(value) || !Object.keys(value).length) return null;
      for (const [name, setting] of Object.entries(value)) {
        if (name !== 'cameraFollow' && name !== 'followCursor') return null;
        if (name === 'cameraFollow' && isPlainRecord(setting))
          draft[name] = { ...(region.cameraFollow ?? createCameraFollowSettings()), ...setting };
        else writeValue(draft, name, setting);
      }
    } else writeValue(draft, key, resolveGroup(region, key, value));
  }
  const parsed = parseZoomRegion(draft);
  return parsed && matchesSupplied(input.groups, groupsFor(parsed)) ? parsed : null;
}

function isCameraSetting(name: string): name is keyof typeof settings {
  return Object.hasOwn(settings, name);
}

function apply(
  content: QuickEditAdvancedContent,
  id: string,
  input: TemplateSnapshot
): QuickEditAdvancedContent | null {
  const current = content.zoom.regions.find((region) => region.id === id);
  if (!current) return null;
  const approved = patchCamera(current, input);
  if (!approved) return null;
  if (sameReviewValue(groupsFor(current), groupsFor(approved))) return content;
  const next = { ...current };
  for (const key of Object.keys(settings)) {
    if (!isCameraSetting(key) || key === 'enter' || key === 'exit') continue;
    if (!Object.hasOwn(input.groups, settings[key])) continue;
    if (approved[key] === undefined) delete next[key];
    else Object.assign(next, { [key]: approved[key] });
  }
  if ('position' in input.groups || 'scale' in input.groups) next.transform = approved.transform;
  const enter = 'enter' in input.groups;
  const exit = 'exit' in input.groups;
  if (enter || exit) {
    // The existing editor fits both phases proportionally, or reserves the unselected phase.
    const fitted = updateQuickEditZoomRegion([current], id, {
      ...(enter ? { enter: approved.enter } : {}),
      ...(exit ? { exit: approved.exit } : {}),
    })[0]!;
    if (enter) next.enter = fitted.enter;
    if (exit) next.exit = fitted.exit;
  }
  if (sameReviewValue(current, next)) return content;
  const regions = content.zoom.regions.map((region) => (region === current ? next : region));
  return { ...content, zoom: { ...content.zoom, regions } };
}

/** Zoom and independent 3D effects share time fitting, but never exchange poses. */
export const cameraAdapter: TemplateAdapter = {
  tools: ['zoom', 'spatial'],
  targets(content) {
    const targets: TemplateTarget[] = [];
    for (const region of content.zoom.regions) {
      const tool = toolFor(region);
      if (!tool) continue;
      targets.push({
        tool,
        lane: 'zoom',
        selection: { kind: 'zoom', id: region.id },
        optional: ['position'],
        snapshot: { version: 1, tool, groups: structuredClone(groupsFor(region)) },
        apply: (next, input) => apply(next, region.id, input),
      });
    }
    return targets;
  },
  parse(input) {
    const base = createQuickEditZoomRegion({ id: 'template', at: 0 });
    const region = input.tool === 'spatial' ? spatialFocus(base) : base;
    return patchCamera(region, input) ? structuredClone(input) : null;
  },
};
