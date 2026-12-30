import { expect, it } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { reviewBuiltinTextTemplates } from '../../features/video/review/annotation-effects/text-templates';
import { textSnapshot } from '../../features/video/review/templates/text';
import type { ReviewDocument } from '../../features/video/review/types';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { resolveTemplateSelection } from './tool-template-selection';
import { previewTemplateSequence, templatePreviewState } from './tool-template-preview';

it('projects only a disposable picture and retains the current clocks, controls and saved values', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.focusTimeline = [];
  advanced.cameraTimeline = [];
  const text = createReviewAnnotationTextClip('a', 'Original', 0, 3, 0);
  const basis: ReviewDocument = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], textClips: [text] },
    },
  };
  const { single } = resolveTemplateSelection(
    { active: { kind: 'annotation-effect', id: 'a' } },
    basis
  );
  const after = single!.apply(
    basis.advancedContent,
    textSnapshot(reviewBuiltinTextTemplates.marker)
  )!;
  const preview = templatePreviewState(advanced, { basis, after, tool: 'text' });
  expect(preview.ui).toBe(advanced.ui);
  expect(preview.focusTimeline).toBe(advanced.focusTimeline);
  expect(preview.cameraTimeline).toBe(advanced.cameraTimeline);
  expect(preview.annotationEffects?.textClips?.[0]).toMatchObject({
    text: text.text,
    transform: text.transform,
    entrance: { preset: 'cascade' },
  });
  expect(basis.advancedContent.annotationEffects?.textClips?.[0]?.entrance.preset).toBe('none');
  expect(previewTemplateSequence(undefined, null)).toBeUndefined();
});

it('uses the proposed layer or track while preserving the original media, clocks and canvas', () => {
  const sequence = sequenceFixture();
  const canvas = { width: 640, height: 360 };
  const media = {
    read: async (): Promise<never> => {
      throw Error('Must not acquire a frame');
    },
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const content = createQuickEditAdvancedContent();
  const basis = {
    sequence,
    advancedContent: content,
    annotations: [],
    edits: [],
    canvasComments: [],
  };
  const text = createReviewAnnotationTextClip('a', 'Live', 0, 3, 0);
  const after = {
    ...content,
    annotationEffects: { enabled: true, instances: [], textClips: [text] },
  };
  const draft = { basis, after, tool: 'text' as const };
  const simple = prepareSequenceExecution(sequence, canvas, media);
  expect(previewTemplateSequence(simple, null)).toBe(simple);
  expect(previewTemplateSequence(simple, draft)).toBe(simple);
  const layered = { ...sequence, tracks: [{ ...sequence.tracks[0]!, visible: false }] };
  const base = prepareSequenceExecution(layered, canvas, media, content, [], advanced.ui);
  const live = previewTemplateSequence(base, { ...draft, basis: { ...basis, sequence: layered } });
  expect(live?.layerContext?.content?.annotationEffects?.textClips?.[0]?.text).toBe('Live');
  expect(base.layerContext?.content).toBe(content);
  expect(base.layerContext?.content?.annotationEffects).toBe(content.annotationEffects);
  expect(live?.canvas).toEqual(canvas);
  expect(live?.media).toBe(media);
  expect(live?.layerContext?.snapshots).toBe(base.layerContext?.snapshots);
  const decorated = previewTemplateSequence(simple, {
    ...draft,
    tool: 'source-style',
    sequence: layered,
  });
  expect(decorated?.sequence).toBe(layered);
  expect(decorated?.live).toBe(true);
  expect(simple.sequence).toBe(sequence);
  const restored = previewTemplateSequence(base, {
    ...draft,
    tool: 'source-style',
    sequence: layered,
  });
  expect(restored?.layerContext?.content).toBe(content);
  expect(
    previewTemplateSequence(base, {
      ...draft,
      basis: { advancedContent: content, annotations: [], edits: [], canvasComments: [] },
    })
  ).toBe(base);
});
