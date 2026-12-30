import { expect, it } from 'vitest';
import { createQuickEditWatermark } from '../../project/scene/watermark';
import { DEFAULT_QUICK_EDIT_CURSOR_STYLE } from '../advanced/cursor-appearance';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import type { QuickEditCursorMotion } from '../advanced/types';
import { loadQuickEditAdvancedContentState } from '../advanced/validation';
import { createQuickEditWebcam } from '../advanced/webcam';
import { createReviewCaptionSettings } from '../text-document';
import type { TemplateSnapshot } from './contract';
import { overlayAdapter } from './overlay';

function cursor(id: string, start: number): QuickEditCursorMotion {
  return {
    ...DEFAULT_QUICK_EDIT_CURSOR_STYLE,
    id,
    start,
    end: start + 1,
    binding: 'recording',
    visualAnchor: [{ start, end: start + 1, offset: 0, rate: 1 }],
    enabled: true,
    easing: 'smooth',
    points: [
      { id: id + '-start', at: 0, x: 0.1, y: 0.4 },
      { id: id + '-end', at: 1, x: 0.7, y: 0.2 },
    ],
  };
}

it('transfers cursor appearance independently of inherited paths and recorded anchors', () => {
  const content = createQuickEditAdvancedContent();
  const original = cursor('private-path', 0);
  original.shape = 'pointer';
  original.shadow = false;
  const recipient = cursor('recipient', 1);
  recipient.inherit = { appearance: true, path: true };
  content.cursorMotions = [original, recipient];
  const targets = overlayAdapter.targets(content).filter((item) => item.tool === 'cursor');
  const snapshot = targets[0]!.snapshot;
  expect(JSON.stringify(snapshot)).not.toContain('private');
  expect(overlayAdapter.parse(snapshot)).toEqual(snapshot);
  const target = targets[1]!;
  const updated = target.apply(content, snapshot)!;
  const motion = updated.cursorMotions![1]!;
  expect(motion.points).toBe(recipient.points);
  expect(motion.visualAnchor).toBe(recipient.visualAnchor);
  expect(motion).toMatchObject({ shape: 'pointer', shadow: false });
  expect(motion.inherit).toEqual({ path: true });
  expect(target.apply(updated, snapshot)).toBe(updated);
  const restored = target.apply(updated, target.snapshot)!;
  expect(restored.cursorMotions![1]!.inherit).toEqual(recipient.inherit);
  expect(restored.cursorMotions![1]!.shape).toBe('pointer');
  expect(loadQuickEditAdvancedContentState(restored)).toEqual(restored);
  expect(target.apply(createQuickEditAdvancedContent(), snapshot)).toBeNull();
});

it('does not activate the recorded cursor or change its playback policy when styling a track', () => {
  const content = createQuickEditAdvancedContent();
  const track = overlayAdapter.targets(content).find((item) => item.tool === 'cursor')!;
  expect(track.selection).toEqual({ kind: 'none' });
  expect(track.apply(content, track.snapshot)).toBe(content);
  const input = { ...track.snapshot, groups: { appearance: { size: 30, shadow: false } } };
  const updated = track.apply(content, input)!;
  expect(updated.cursorAppearance).toMatchObject({ mode: 'inherit', size: 30, shadow: false });
  updated.cursorAppearance!.mode = 'dynamic';
  expect(track.apply(updated, track.snapshot)!.cursorAppearance!.mode).toBe('dynamic');
  expect(track.apply(updated, { ...input, groups: { appearance: 'inherit' } })).toBeNull();
  expect(loadQuickEditAdvancedContentState(updated)).toEqual(updated);
});

it('preserves webcam media, positioning and visibility across appearance and shadow edits', () => {
  const content = createQuickEditAdvancedContent();
  const size = { width: 640, height: 480 };
  const webcam = createQuickEditWebcam('project-asset:private-camera', size, size);
  webcam.appearance.panX = 0.2;
  webcam.appearance.zoom = 2;
  webcam.offsetSeconds = 1.5;
  webcam.enabled = false;
  webcam.hiddenRanges = [{ id: 'hide', start: 5, end: 7 }];
  webcam.shadow = { intensity: 30, color: '#000000ff' };
  webcam.positions.push({
    id: 'position',
    time: 4,
    placement: { x: 0, y: 0, width: 0.2, height: 0.1 },
    transition: { type: 'none', duration: 0 },
  });
  content.webcam = webcam;
  const target = overlayAdapter.targets(content).find((item) => item.tool === 'webcam')!;
  expect(JSON.stringify(target.snapshot)).not.toContain('private-camera');
  expect(target.optional).toContain('position');
  expect(overlayAdapter.parse(target.snapshot)).toEqual(target.snapshot);
  const input = {
    ...target.snapshot,
    groups: { appearance: { shape: 'ellipse', mirrored: true }, shadow: { shadow: null } },
  };
  const updated = target.apply(content, input)!;
  expect(updated.webcam).toMatchObject({
    assetId: webcam.assetId,
    enabled: false,
    mirrored: true,
    offsetSeconds: 1.5,
    appearance: { ...webcam.appearance, shape: 'ellipse' },
    placement: webcam.placement,
  });
  expect(updated.webcam!.shadow).toBeUndefined();
  expect(updated.webcam!.positions).toBe(webcam.positions);
  expect(updated.webcam!.hiddenRanges).toBe(webcam.hiddenRanges);
  expect(target.apply(updated, input)).toBe(updated);
  expect(loadQuickEditAdvancedContentState(updated)).toEqual(updated);
});

it('keeps caption text, provenance, inherited values and each unselected style field', () => {
  const content = createQuickEditAdvancedContent();
  content.captions = createReviewCaptionSettings();
  content.captions.style.font = 'face-literata';
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'one',
        text: 'Private caption',
        originalText: 'Private words',
        revision: 3,
        timingRevision: 4,
        start: 0,
        end: 2,
        alignment: 'manual',
        showInVideo: false,
        timeDomain: 'result',
        origin: { kind: 'original', start: 1, end: 3 },
      },
    ],
  };
  const items = overlayAdapter.targets(content).filter((item) => item.tool === 'captions');
  const fragment = items.find((item) => item.selection.kind === 'text')!;
  const base = items.find((item) => item.selection.kind === 'none')!;
  expect(JSON.stringify(fragment.snapshot)).not.toContain('Private');
  expect(overlayAdapter.parse(fragment.snapshot)).toEqual(fragment.snapshot);
  expect(fragment.apply(content, base.snapshot)).toBe(content);
  const input = { ...base.snapshot, groups: { style: { background: '#11223300' } } };
  const updated = fragment.apply(content, input)!;
  expect(updated.text!.fragments[0]).toEqual({
    ...content.text.fragments[0],
    style: { ...content.captions.style, background: '#11223300' },
  });
  expect(updated.captions).toBe(content.captions);
  expect(fragment.apply(updated, input)).toBe(updated);
  const offset = fragment.apply(updated, { ...input, groups: { position: { margin: 0.22 } } })!;
  expect(offset.text!.fragments[0]!.style?.margin).toBe(0.22);
  const restored = fragment.apply(offset, {
    ...input,
    groups: { position: base.snapshot.groups['position'] },
  })!;
  expect(restored.text!.fragments).toEqual(updated.text!.fragments);
  expect(restored.captions).toBe(content.captions);
  const withoutFont = base.apply(updated, { ...input, groups: { style: { font: null } } })!;
  expect(withoutFont.captions!.enabled).toBe(false);
  expect(withoutFont.captions!.style.font).toBeUndefined();
  expect(withoutFont.text!.fragments[0]!.style!.font).toBe('face-literata');
  expect(loadQuickEditAdvancedContentState(withoutFont)).toEqual(withoutFont);
});

it('restores the default caption margin only when a new template includes position', () => {
  const source = createQuickEditAdvancedContent();
  const target = overlayAdapter.targets(source).find((item) => item.tool === 'captions')!;
  const snapshot = overlayAdapter.parse(target.snapshot)!;
  const other = createQuickEditAdvancedContent();
  other.captions = createReviewCaptionSettings();
  other.captions.style.margin = 0.22;
  const styleOnly = { ...snapshot, groups: { style: snapshot.groups['style'] } };
  expect(target.apply(other, styleOnly)).toBe(other);
  const positionOnly = { ...snapshot, groups: { position: snapshot.groups['position'] } };
  const reset = target.apply(other, positionOnly)!;
  expect(reset.captions?.style).toEqual(createReviewCaptionSettings().style);
  expect(reset.captions?.style).not.toHaveProperty('margin');
  expect(other.captions.style.margin).toBe(0.22);
  expect(target.apply(reset, positionOnly)).toBe(reset);
  expect(loadQuickEditAdvancedContentState(reset)).toEqual(reset);
});

it('transfers caption margins only with position and accepts legacy edge-only templates', () => {
  const content = createQuickEditAdvancedContent();
  content.captions = createReviewCaptionSettings();
  content.captions.style.margin = 0;
  const target = overlayAdapter.targets(content).find((item) => item.tool === 'captions')!;
  const snapshot = target.snapshot;
  expect(target.optional).toContain('position');
  expect(snapshot.groups['style']).not.toHaveProperty('margin');
  expect(overlayAdapter.parse(snapshot)).toEqual(snapshot);
  const other = createQuickEditAdvancedContent();
  other.captions = createReviewCaptionSettings();
  other.captions.style.margin = 0.22;
  const changed = target.apply(other, snapshot)!;
  expect(changed.captions?.style.margin).toBe(0);
  const legacy = { ...snapshot, groups: { position: 'top' } };
  expect(overlayAdapter.parse(legacy)).toEqual(legacy);
  expect(target.apply(other, legacy)?.captions?.style).toEqual({
    ...other.captions.style,
    position: 'top',
  });
  expect(overlayAdapter.parse({ ...snapshot, groups: { position: { margin: 0.51 } } })).toBeNull();
});

it('refuses image-only watermark settings without artwork and keeps existing text and pixels', () => {
  const source = createQuickEditAdvancedContent();
  const mark = createQuickEditWatermark('Private watermark');
  mark.mode = 'image';
  mark.image = { assetId: 'project-asset:private', width: 200, height: 100, size: 0.2, opacity: 0 };
  mark.text.font = 'face-oswald';
  mark.text.italic = false;
  source.watermark = mark;
  const snapshot = overlayAdapter
    .targets(source)
    .find((item) => item.tool === 'watermark')!.snapshot;
  expect(JSON.stringify(snapshot)).not.toMatch(/private/i);
  expect(overlayAdapter.parse(snapshot)).toEqual(snapshot);
  const content = createQuickEditAdvancedContent();
  const local = createQuickEditWatermark('Local text');
  local.mode = 'text';
  local.text.italic = true;
  local.text.strike = true;
  content.watermark = local;
  const target = overlayAdapter.targets(content).find((item) => item.tool === 'watermark')!;
  expect(target.apply(content, snapshot)).toBeNull();
  const style = { ...snapshot, groups: { style: snapshot.groups['style'] } };
  const updated = target.apply(content, style)!;
  expect(updated.watermark!.text).toMatchObject({
    font: 'face-oswald',
    value: 'Local text',
    italic: false,
    strike: true,
  });
  local.image = { assetId: 'project-asset:local', width: 16, height: 24, size: 0.7, opacity: 1 };
  const result = target.apply(content, snapshot)!;
  expect(result.watermark!.mode).toBe('text');
  expect(result.watermark!.image).toEqual({ ...local.image, size: 0.2, opacity: 0 });
  expect(target.apply(result, snapshot)).toBe(result);
  expect(loadQuickEditAdvancedContentState(result)).toEqual(result);
});

it('rejects unknown groups, nested content, unvalidated font references and invalid geometry', () => {
  const invalid: TemplateSnapshot[] = [
    { version: 1, tool: 'cursor', groups: { appearance: { shape: 'arrow', points: [] } } },
    { version: 1, tool: 'captions', groups: { style: { font: 'url(private)' } } },
    { version: 1, tool: 'captions', groups: { style: { fontSize: 1 } } },
    { version: 1, tool: 'watermark', groups: { style: { value: 'Do not copy' } } },
    { version: 1, tool: 'watermark', groups: { image: { assetId: 'project-asset:other' } } },
    { version: 1, tool: 'webcam', groups: { appearance: { mirrored: 0 } } },
    { version: 1, tool: 'webcam', groups: { position: { panY: Infinity } } },
    { version: 1, tool: 'webcam', groups: { positions: [] } },
  ];
  for (const snapshot of invalid) expect(overlayAdapter.parse(snapshot)).toBeNull();
});
