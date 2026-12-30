import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  createQuickEditWatermark,
  parseQuickEditWatermark,
  type QuickEditWatermarkSettings,
} from '../../project/scene/watermark';
import {
  createDefaultQuickEditCursorAppearance,
  DEFAULT_QUICK_EDIT_CURSOR_STYLE,
  parseQuickEditCursorAppearance,
  type ResolvedReviewCursorStyle,
} from '../advanced/cursor-appearance';
import type {
  QuickEditAdvancedContent,
  QuickEditCursorAppearance,
  QuickEditCursorMotion,
  QuickEditCursorMotionInherit,
  QuickEditWebcam,
} from '../advanced/types';
import { createQuickEditWebcam, parseQuickEditWebcam } from '../advanced/webcam';
import { sameReviewValue } from '../history-equality';
import { createReviewCaptionSettings } from '../text-document';
import type { ReviewCaptionSettings, ReviewCaptionStyle, ReviewTextFragment } from '../text-types';
import { parseReviewCaptionSettings } from '../text-validation';
import {
  templateSettings,
  type TemplateAdapter,
  type TemplateFields,
  type TemplateSnapshot,
  type TemplateTarget,
} from './contract';

type Groups = TemplateSnapshot['groups'];

/** Project parsers can normalize or omit fields. Only admitted, supplied values may travel. */
function matches(input: TemplateSnapshot, tool: TemplateSnapshot['tool'], accepted: Groups) {
  if (input.version !== 1 || input.tool !== tool) return false;
  const groups = Object.entries(input.groups);
  return (
    groups.length > 0 &&
    groups.every(([group, value]) => {
      if (!Object.hasOwn(accepted, group)) return false;
      const actual = accepted[group];
      if (!isPlainRecord(value)) return sameReviewValue(value, actual);
      if (!isPlainRecord(actual)) return false;
      const fields = Object.entries(value);
      return (
        fields.length > 0 &&
        fields.every(
          ([key, setting]) => Object.hasOwn(actual, key) && sameReviewValue(setting, actual[key])
        )
      );
    })
  );
}

const cursorAppearanceFields = {
  shape: 'appearance',
  size: 'appearance',
  color: 'appearance',
  outline: 'appearance',
  shadow: 'appearance',
} satisfies TemplateFields<ResolvedReviewCursorStyle, 'appearance'>;

const cursorTrackFields = {
  ...cursorAppearanceFields,
  mode: 'recording',
  set: 'recording',
} satisfies TemplateFields<QuickEditCursorAppearance, 'appearance' | 'recording'>;

const cursorFields = {
  ...cursorAppearanceFields,
  id: 'identity',
  timeDomain: 'placement',
  phaseClock: 'placement',
  binding: 'placement',
  visualAnchor: 'placement',
  start: 'placement',
  end: 'placement',
  enabled: 'visibility',
  inherit: 'inherit',
  points: 'path',
  easing: 'path',
} satisfies TemplateFields<
  QuickEditCursorMotion,
  'identity' | 'placement' | 'visibility' | 'appearance' | 'inherit' | 'path'
>;
const cursorFlags = {
  appearance: 'appearance',
  path: 'path',
} satisfies TemplateFields<QuickEditCursorMotionInherit, 'appearance' | 'path'>;

function cursorValues(
  input: TemplateSnapshot,
  base: ResolvedReviewCursorStyle = DEFAULT_QUICK_EDIT_CURSOR_STYLE
): ResolvedReviewCursorStyle | 'inherit' | null {
  const appearance = input.groups[cursorFields.shape];
  if (appearance === 'inherit') return matches(input, 'cursor', { appearance }) ? appearance : null;
  if (!isPlainRecord(appearance)) return null;
  const parsed = parseQuickEditCursorAppearance({
    ...templateSettings(base, cursorAppearanceFields, 'appearance'),
    ...appearance,
    mode: 'fixed',
    set: 'apple',
  });
  if (!parsed) return null;
  const { mode: _mode, set: _set, ...values } = parsed;
  return matches(input, 'cursor', { appearance: values }) ? values : null;
}

function applyCursor(content: QuickEditAdvancedContent, id: string, input: TemplateSnapshot) {
  const current = content.cursorMotions?.find((motion) => motion.id === id);
  if (!current || !content.cursorMotions) return null;
  const appearance = cursorValues(input, current);
  if (!appearance) return null;
  const next = { ...current };
  const inherit = { ...current.inherit };
  if (appearance === 'inherit') inherit[cursorFlags.appearance] = true;
  else {
    delete inherit.appearance;
    Object.assign(next, appearance);
  }
  if (Object.keys(inherit).length) next.inherit = inherit;
  else delete next.inherit;
  if (sameReviewValue(current, next)) return content;
  const cursorMotions = content.cursorMotions.map((motion) => (motion === current ? next : motion));
  return { ...content, cursorMotions };
}

function cursorTrack(content: QuickEditAdvancedContent): TemplateTarget {
  const values = content.cursorAppearance ?? DEFAULT_QUICK_EDIT_CURSOR_STYLE;
  return {
    selection: { kind: 'none' },
    tool: 'cursor',
    lane: 'cursorMotion',
    snapshot: {
      tool: 'cursor',
      version: 1,
      groups: { appearance: templateSettings(values, cursorTrackFields, 'appearance') },
    },
    apply(next, input) {
      // Legacy workspaces have no recorded overlay. Editing the palette must not activate it.
      const current = next.cursorAppearance ?? createDefaultQuickEditCursorAppearance(true);
      const appearance = cursorValues(input, current);
      if (!appearance || appearance === 'inherit') return null;
      const cursorAppearance = { ...current, ...appearance };
      return sameReviewValue(current, cursorAppearance) ? next : { ...next, cursorAppearance };
    },
  };
}

const webcamFields = {
  assetId: 'media',
  timeDomain: 'placement',
  offsetSeconds: 'placement',
  enabled: 'visibility',
  positions: 'placement',
  hiddenRanges: 'visibility',
  mirrored: 'appearance',
  appearance: 'framing',
  placement: 'position',
  shadow: 'shadow',
  shadowDirection: 'shadow',
  split: 'composition',
  splitFraming: 'composition',
  screenBehavior: 'composition',
} satisfies TemplateFields<
  QuickEditWebcam,
  | 'media'
  | 'placement'
  | 'visibility'
  | 'appearance'
  | 'position'
  | 'shadow'
  | 'composition'
  | 'framing'
>;
const webcamAppearance = {
  shape: 'appearance',
  roundness: 'appearance',
  panX: 'position',
  panY: 'position',
  zoom: 'position',
} satisfies TemplateFields<QuickEditWebcam['appearance'], 'appearance' | 'position'>;

function webcamGroups(webcam: QuickEditWebcam) {
  return {
    appearance: {
      ...templateSettings(webcam, webcamFields, 'appearance'),
      ...templateSettings(webcam.appearance, webcamAppearance, 'appearance'),
    },
    position: {
      ...templateSettings(webcam, webcamFields, 'position'),
      ...templateSettings(webcam.appearance, webcamAppearance, 'position'),
    },
    shadow: { shadow: webcam.shadow ?? null, shadowDirection: webcam.shadowDirection ?? null },
  };
}

function webcamValues(input: TemplateSnapshot, webcam: QuickEditWebcam) {
  const { appearance, position, shadow } = input.groups;
  const style: Groups = isPlainRecord(appearance) ? appearance : {};
  const frame: Groups = isPlainRecord(position) ? position : {};
  const shade: Groups = isPlainRecord(shadow) ? shadow : {};
  const draft: Record<string, unknown> = {
    ...webcam,
    mirrored: style['mirrored'] ?? webcam.mirrored,
    placement: frame['placement'] ?? webcam.placement,
    appearance: {
      shape: style['shape'] ?? webcam.appearance.shape,
      roundness: style['roundness'] ?? webcam.appearance.roundness,
      zoom: frame['zoom'] ?? webcam.appearance.zoom,
      panX: frame['panX'] ?? webcam.appearance.panX,
      panY: frame['panY'] ?? webcam.appearance.panY,
    },
  };
  for (const key of ['shadow', 'shadowDirection'] as const) {
    if (shade[key] === null) delete draft[key];
    else if (shade[key] !== undefined) draft[key] = shade[key];
  }
  const parsed = parseQuickEditWebcam(draft, { allowAnchors: true });
  if (!parsed || !matches(input, 'webcam', webcamGroups(parsed))) return null;
  const next = { ...webcam };
  if (appearance) next.mirrored = parsed.mirrored;
  if (appearance || position) next.appearance = parsed.appearance;
  if (position) next.placement = parsed.placement;
  if (Object.hasOwn(shade, 'shadow')) {
    if (parsed.shadow) next.shadow = parsed.shadow;
    else delete next.shadow;
  }
  if (Object.hasOwn(shade, 'shadowDirection')) {
    if (parsed.shadowDirection) next.shadowDirection = parsed.shadowDirection;
    else delete next.shadowDirection;
  }
  return next;
}

const fragmentFields = {
  id: 'identity',
  text: 'content',
  originalText: 'content',
  start: 'placement',
  end: 'placement',
  revision: 'identity',
  alignment: 'content',
  words: 'content',
  timeDomain: 'placement',
  sourceAnchor: 'placement',
  materialTime: 'placement',
  timingRevision: 'identity',
  showInVideo: 'visibility',
  style: 'style',
  origin: 'content',
  origins: 'content',
  language: 'content',
  variantId: 'identity',
  derivedFrom: 'identity',
} satisfies TemplateFields<
  ReviewTextFragment,
  'identity' | 'content' | 'placement' | 'visibility' | 'style'
>;
const captionTrack = {
  enabled: 'visibility',
  style: 'style',
} satisfies TemplateFields<ReviewCaptionSettings, 'visibility' | 'style'>;
const captionFields = {
  font: 'style',
  color: 'style',
  fontSize: 'style',
  background: 'style',
  position: 'position',
  margin: 'position',
} satisfies TemplateFields<ReviewCaptionStyle, 'style' | 'position'>;

function captionGroups(style: ReviewCaptionStyle) {
  return {
    [captionTrack.style]: {
      ...templateSettings(style, captionFields, 'style'),
      font: style.font ?? null,
    },
    [captionFields.position]: {
      position: style.position,
      // A selected position also restores the default inset on a custom target.
      margin: style.margin ?? null,
    },
  };
}

function captionValues(input: TemplateSnapshot, base: ReviewCaptionStyle) {
  const { style, position } = input.groups;
  const draft: Record<string, unknown> = {
    ...base,
    ...(isPlainRecord(style) ? style : {}),
    ...(isPlainRecord(position) ? position : { position: position ?? base.position }),
  };
  if (draft['font'] === null) delete draft['font'];
  if (draft['margin'] === null) delete draft['margin'];
  const parsed = parseReviewCaptionSettings({ enabled: false, style: draft });
  if (!parsed) return null;
  const groups: Record<string, unknown> = captionGroups(parsed.style);
  // Legacy templates specify only the edge and preserve the target's margin.
  if (typeof position === 'string') groups['position'] = parsed.style.position;
  return matches(input, 'captions', groups) ? parsed.style : null;
}

function applyCaptions(
  content: QuickEditAdvancedContent,
  id: string | undefined,
  input: TemplateSnapshot
) {
  const captions = content.captions ?? createReviewCaptionSettings();
  const current = id ? content.text?.fragments.find((item) => item.id === id) : undefined;
  if (id && !current) return null;
  const base = current?.[fragmentFields.style] ?? captions.style;
  const style = captionValues(input, base);
  if (!style) return null;
  if (sameReviewValue(base, style)) return content;
  if (!current || !content.text) return { ...content, captions: { ...captions, style } };
  const fragments = content.text.fragments.map((item) =>
    item === current ? { ...item, style } : item
  );
  return { ...content, text: { ...content.text, fragments } };
}

const watermarkFields = {
  mode: 'content',
  layout: 'layout',
  tile: 'layout',
  text: 'style',
  image: 'image',
  placement: 'position',
} satisfies TemplateFields<
  QuickEditWatermarkSettings,
  'content' | 'layout' | 'style' | 'image' | 'position'
>;
const watermarkText = {
  value: 'content',
  font: 'style',
  weight: 'style',
  strike: 'style',
  italic: 'style',
  size: 'style',
  color: 'style',
  align: 'style',
  shadow: 'style',
  wrapWidth: 'style',
} satisfies TemplateFields<QuickEditWatermarkSettings['text'], 'content' | 'style'>;
const watermarkImage = {
  assetId: 'media',
  width: 'media',
  height: 'media',
  size: 'image',
  opacity: 'image',
} satisfies TemplateFields<NonNullable<QuickEditWatermarkSettings['image']>, 'media' | 'image'>;

function watermarkGroups(watermark: QuickEditWatermarkSettings) {
  const { image } = watermark;
  return {
    [watermarkFields.text]: templateSettings(watermark.text, watermarkText, 'style'),
    layout: templateSettings(watermark, watermarkFields, 'layout'),
    [watermarkFields.placement]: watermark.placement,
    ...(image ? { image: templateSettings(image, watermarkImage, 'image') } : {}),
  };
}

function watermarkValues(input: TemplateSnapshot, watermark: QuickEditWatermarkSettings) {
  const { style, image, layout, position } = input.groups;
  if (image && !watermark.image) return null;
  const parsed = parseQuickEditWatermark({
    ...watermark,
    ...(isPlainRecord(layout) ? layout : {}),
    ...(isPlainRecord(position) ? { placement: position } : {}),
    ...(isPlainRecord(style) ? { text: { ...watermark.text, ...style } } : {}),
    ...(isPlainRecord(image) ? { image: { ...watermark.image, ...image } } : {}),
  });
  if (!parsed || !matches(input, 'watermark', watermarkGroups(parsed))) return null;
  return {
    ...watermark,
    ...(style ? { text: parsed.text } : {}),
    ...(image && parsed.image ? { image: parsed.image } : {}),
    ...(layout ? { layout: parsed.layout, tile: parsed.tile } : {}),
    ...(position ? { placement: parsed.placement } : {}),
  };
}

function captionTarget(style: ReviewCaptionStyle, fragment?: ReviewTextFragment): TemplateTarget {
  const id = fragment?.id;
  const name = fragment?.text.trim();
  return {
    tool: 'captions',
    lane: 'text',
    ...(name ? { name } : {}),
    selection: id ? { kind: 'text', id } : { kind: 'none' },
    optional: ['position'],
    snapshot: { tool: 'captions', version: 1, groups: structuredClone(captionGroups(style)) },
    apply: (next, input) => applyCaptions(next, id, input),
  };
}

function targets(content: QuickEditAdvancedContent) {
  const items: TemplateTarget[] = [];
  for (const motion of content.cursorMotions ?? []) {
    const appearance = motion.inherit?.appearance
      ? 'inherit'
      : templateSettings(motion, cursorFields, 'appearance');
    items.push({
      tool: 'cursor',
      lane: 'cursorMotion',
      selection: { kind: 'cursor-motion', id: motion.id },
      snapshot: { tool: 'cursor', version: 1, groups: { appearance } },
      apply: (next, input) => applyCursor(next, motion.id, input),
    });
  }
  items.push(cursorTrack(content));
  const captions = content.captions ?? createReviewCaptionSettings();
  for (const item of content.text?.fragments ?? [])
    items.push(captionTarget(item.style ?? captions.style, item));
  items.push(captionTarget(captions.style));
  if (content.webcam) {
    items.push({
      tool: 'webcam',
      lane: 'webcam',
      selection: { kind: 'webcam' },
      optional: ['position'],
      snapshot: {
        tool: 'webcam',
        version: 1,
        groups: structuredClone(webcamGroups(content.webcam)),
      },
      apply(next, input) {
        const webcam = next.webcam && webcamValues(input, next.webcam);
        if (!webcam) return null;
        return sameReviewValue(webcam, next.webcam) ? next : { ...next, webcam };
      },
    });
  }
  if (content.watermark) {
    items.push({
      tool: 'watermark',
      lane: 'source',
      selection: { kind: 'none' },
      optional: ['position'],
      snapshot: {
        tool: 'watermark',
        version: 1,
        groups: structuredClone(watermarkGroups(content.watermark)),
      },
      apply(next, input) {
        const watermark = next.watermark && watermarkValues(input, next.watermark);
        if (!watermark) return null;
        return sameReviewValue(watermark, next.watermark) ? next : { ...next, watermark };
      },
    });
  }
  return items;
}

/** Validate portable groups against their existing owners without any project media. */
function parse(input: TemplateSnapshot): TemplateSnapshot | null {
  const unit = { width: 1, height: 1 };
  switch (input.tool) {
    case 'cursor':
      if (!cursorValues(input)) return null;
      break;
    case 'webcam':
      if (!webcamValues(input, createQuickEditWebcam('project-asset:template', unit, unit)))
        return null;
      break;
    case 'captions':
      if (!captionValues(input, createReviewCaptionSettings().style)) return null;
      break;
    case 'watermark':
      if (
        !watermarkValues(input, {
          ...createQuickEditWatermark(''),
          image: { assetId: 'project-asset:template', ...unit, size: 1, opacity: 1 },
        })
      )
        return null;
      break;
    case 'audio':
    case 'background':
    case 'graphic':
    case 'shape':
    case 'source-style':
    case 'spatial':
    case 'text':
    case 'zoom':
      return null;
  }
  return structuredClone(input);
}

/** Overlay templates edit presentation while preserving media, text, paths and timing. */
export const overlayAdapter: TemplateAdapter = {
  tools: ['cursor', 'webcam', 'captions', 'watermark'],
  targets,
  parse,
};
