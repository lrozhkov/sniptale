import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewDocument } from '../../features/video/review/types';
import { resolveTemplateSelection } from './tool-template-selection';

function document(): ReviewDocument {
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: ['a', 'b', 'c'].map((id, i) => createReviewAnnotationTextClip(id, id, i, i + 1, i)),
    shapeClips: [{ ...createReviewRectangle(0, 3, 4), id: 'arrow' }],
  };
  return { advancedContent, edits: [], annotations: [], canvasComments: [] };
}

it('routes mixed timeline and canvas selections to the same groups without inventing a source', () => {
  const basis = document();
  const ids = ['a', 'b', 'arrow'];
  const active = { kind: 'annotation-effect' as const, id: 'a' };
  const canvas = resolveTemplateSelection({ active, graphics: ids }, basis);
  const timeline = resolveTemplateSelection(
    { active, timeline: ids.map((id) => 'annotation:' + id) },
    basis
  );
  for (const resolved of [canvas, timeline]) {
    expect(resolved.byTool.get('text')?.map((t) => t.name)).toEqual(['a', 'b']);
    expect(resolved.byTool.get('shape')).toHaveLength(1);
    expect(resolved.single).toBeUndefined();
    expect(resolved.others).toEqual([]);
  }
  const single = resolveTemplateSelection({ active }, basis);
  expect(single.others.map((row) => row.target?.name)).toEqual(['b', 'c']);
  const mixed = resolveTemplateSelection(
    { active, timeline: ['annotation:a', 'edit:unsupported'] },
    basis
  );
  expect(mixed.single).toBeUndefined();
  expect(mixed.byTool.size).toBe(1);
  expect(mixed.selected[1]?.target).toBeUndefined();
});

it('uses the owner of the actual material for track scopes and locks', () => {
  const basis = document();
  const sequence = sequenceFixture();
  const first = sequence.tracks[0]!;
  basis.sequence = { ...sequence, tracks: [{ ...first, locked: true }] };
  const resolved = resolveTemplateSelection(
    { active: { kind: 'annotation-effect', id: 'a' } },
    basis
  );
  expect(resolved.single).toMatchObject({ locked: true, lane: 'track:' + first.id });
});

it('keeps processing roles and the original mix out of clip recipients', () => {
  const basis = document();
  for (const lane of ['voiceover', 'music'] as const) {
    basis.advancedContent.audio[lane].push(
      createQuickEditAudioClip({
        id: lane,
        assetId: lane,
        duration: 3,
        endMax: 10,
        timelineStart: 1,
      })
    );
  }
  const active = { kind: 'audio' as const, lane: 'music' as const, id: 'music' };
  const clip = resolveTemplateSelection({ active }, basis);
  expect(clip.others.map((row) => row.target?.lane)).toEqual(['voiceover']);
  expect(resolveTemplateSelection({ active, trackTool: 'audio' }, basis).single?.lane).toBe(
    'originalAudio'
  );
  expect(
    resolveTemplateSelection({ active, trackTool: 'audio', audioRole: 'sfx' }, basis).single?.lane
  ).toBe('role:sfx');
});
