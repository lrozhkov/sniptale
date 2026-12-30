import { expect, it } from 'vitest';
import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import { joinedPrivacySequence } from '../../features/video/review/montage/test-support';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { videoBitrateBudget } from '../../features/video/project/export/size-estimate';
import { projectExportChoice, reviewExportFacts, type ExportIndex } from './export-projection';

const source: ExportIndex = {
  container: 'mp4',
  videoCodec: 'avc',
  audioCodec: 'aac',
  outputCodecs: { mp4: ['avc'], webm: ['vp9', 'av1'] },
  outputAudioCodecs: { mp4: 'aac', webm: 'opus' },
  duration: 12,
  boundaries: [0, 2, 4, 12],
  width: 160,
  height: 90,
  rotation: 0,
};

function input() {
  const { ui, ...advancedContent } = createQuickEditAdvancedState();
  ui.mode = 'advanced';
  return { ui, document: { advancedContent, annotations: [], edits: [], canvasComments: [] } };
}

it('budgets a selected interval separately from the full movie and preserves the source index', () => {
  const { ui, document } = input();
  const full = reviewExportFacts(document, ui, null, 12, source);
  const fragment = reviewExportFacts(document, ui, null, 12, source, {
    kind: 'range',
    start: 2,
    end: 4,
  });
  const intent = { preset: 'size', targetBytes: 60000 } as const;
  const settings = { frameRate: 0 } as const;
  expect(projectExportChoice(full, settings, intent)).toMatchObject({
    budgetTooSmall: true,
    plan: { kind: 'unavailable' },
  });
  expect(fragment.fragmentOffset).toBe(2);
  expect(projectExportChoice(fragment, settings, intent)).toMatchObject({
    budgetTooSmall: false,
    plan: { kind: 'ready', video: 'render' },
    renderSettings: { videoBitrate: videoBitrateBudget(intent.targetBytes, 2, 128000) },
  });
  expect(source.outputCodecs?.webm).toEqual(['vp9', 'av1']);
  expect(settings).toEqual({ frameRate: 0 });
});

it('retains the packet path without an encoder and declines incompatible settings', () => {
  const { ui, document } = input();
  const facts = reviewExportFacts(document, ui, null, 12, {
    ...source,
    outputCodecs: { webm: [], mp4: [] },
  });
  const settings = { frameRate: 0 } as const;
  expect(projectExportChoice(facts, settings, { preset: 'balanced' }).plan).toMatchObject({
    video: 'copy',
  });
  expect(
    projectExportChoice(facts, { ...settings, format: 'webm' }, { preset: 'compatible' }).plan
  ).toMatchObject({ kind: 'unavailable' });
  expect(projectExportChoice(facts, settings, { preset: 'quality' }).plan).toMatchObject({
    kind: 'unavailable',
    reasons: ['video-encoder'],
  });
  expect(
    projectExportChoice({ ...facts, index: null }, settings, { preset: 'compact' }).renderSettings
  ).toBe(settings);
  expect(projectExportChoice(facts, settings).plan).toMatchObject({ video: 'copy' });
});

it('checks borrowed frames on both sides of a split without blocking adjacent intervals', () => {
  const { ui, document } = input();
  const area = createReviewPrivacy(2, 3, 0, 'blur');
  area.enabled = false;
  document.advancedContent.annotationEffects = { enabled: true, instances: [], shapeClips: [area] };
  const edits = [
    {
      id: 'split',
      kind: 'transition' as const,
      start: 1.5,
      end: 2.5,
      split: 2,
      requestedStart: 1.5,
      requestedEnd: 2.5,
      effect: { type: 'dissolve' as const },
    },
  ];
  const fragment = (start: number, end: number) =>
    reviewExportFacts({ ...document, edits }, ui, null, 12, source, { kind: 'range', start, end });
  const project = (start: number, end: number) =>
    projectExportChoice(fragment(start, end), { frameRate: 0 }, { preset: 'balanced' }).plan;
  const disabled = { kind: 'unavailable', reasons: ['privacy-disabled'] };
  expect(fragment(1, 2)).toMatchObject({
    outputRange: { start: 1, end: 2 },
    privacyTimeline: { duration: 12, edits },
  });
  expect(project(1, 1.5).kind).toBe('ready');
  expect(project(1, 2)).toEqual(disabled);
  area.start = 1;
  area.end = 2;
  expect(project(2, 2.5)).toEqual(disabled);
  expect(project(2.5, 3).kind).toBe('ready');
});

it('projects bound privacy before choosing an encoder for a selected sequence transition', () => {
  const { ui, document } = input();
  const region = createReviewPrivacy(2, 3, 0, 'cover');
  document.advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [region],
  };
  const project = (start: number, end: number) => {
    const sequence = joinedPrivacySequence(region);
    const facts = reviewExportFacts(
      { ...document, sequence },
      ui,
      null,
      4,
      { ...source, duration: 4, boundaries: [0, 2, 4] },
      { kind: 'range', start, end }
    );
    expect(facts.advanced.focusTimeline.at(-1)?.resultEnd).toBe(4);
    expect(facts.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor?.length).toBeGreaterThan(
      0
    );
    return projectExportChoice(facts, { frameRate: 0 }, { preset: 'compact' }).plan;
  };
  const disabled = { kind: 'unavailable', reasons: ['privacy-disabled'] };
  expect(project(1.5, 2)).toMatchObject({ kind: 'ready', video: 'render' });
  region.enabled = false;
  expect(project(1.5, 2)).toEqual(disabled);
  expect(project(1, 1.5).kind).toBe('ready');
  region.start = 1;
  region.end = 2;
  expect(project(2, 2.5)).toEqual(disabled);
  expect(project(2.5, 3).kind).toBe('ready');
});
