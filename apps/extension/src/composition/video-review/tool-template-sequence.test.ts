import { expect, it } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import {
  applySequenceChange,
  differenceOfSequence,
} from '../../features/video/review/montage/history';
import {
  listBuiltInAudioPresets,
  materializeAudioProcessingPreset,
} from '../../features/video/audio/effects/presets';
import { audioSnapshot } from '../../features/video/review/templates/audio';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewDocument } from '../../features/video/review/types';
import { planTemplate } from '../../features/video/review/templates/plan';
import type { ReviewOperation } from '../../features/video/review/types';
import { commitTemplate } from './tool-template-commit';
import { resolveTemplateSelection } from './tool-template-selection';

function project(): ReviewDocument {
  const basis = sequenceFixture();
  const track = basis.tracks[0]!;
  return {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
    sequence: {
      ...basis,
      tracks: [
        {
          ...track,
          styles: [
            { id: 'a', start: 0, end: 2, appearance: {}, binding: 'timeline' },
            { id: 'b', start: 3, end: 5, appearance: {}, binding: 'recording' },
          ],
        },
      ],
    },
  };
}

it('plans two style intervals as one reversible sequence change and retains bindings', () => {
  const basis = project();
  const ui = createQuickEditAdvancedState().ui;
  const { content, selected, projection } = resolveTemplateSelection(
    {
      active: { kind: 'source-style', id: 'a' },
      styleTrack: 'screen',
      timeline: ['source-style:a', 'source-style:b'],
    },
    basis
  );
  const plan = planTemplate(
    content,
    ui,
    selected,
    {
      tool: 'source-style',
      version: 1,
      groups: { enter: { type: 'dissolve', duration: 0.25 } },
    },
    new Set()
  );
  expect(plan.changes).toBe(2);
  const proposed = projection!.propose(plan.after)!;
  const next = proposed.tracks[0]!.styles;
  expect(next.map((style) => style.enter?.duration)).toEqual([0.25, 0.25]);
  expect(next.map((style) => style.binding)).toEqual(['timeline', 'recording']);
  expect(basis.advancedContent.sourceStyles).toBeUndefined();
  const change = differenceOfSequence(basis.sequence!, proposed);
  expect(applySequenceChange(proposed, change, 'undo')).toEqual(basis.sequence);
  expect(applySequenceChange(basis.sequence!, change, 'redo')).toEqual(proposed);
});

it('applies compatible clip overrides without importing IDs, timings or a style range', () => {
  const basis = project();
  const { content, selected, projection } = resolveTemplateSelection(
    {
      active: { kind: 'none' },
      clips: ['a1'],
    },
    basis
  );
  const header = DEFAULT_WINDOW_HEADER;
  const snapshot = {
    tool: 'source-style' as const,
    version: 1 as const,
    groups: { windowHeader: { kind: header.kind, theme: header.theme, style: header.style } },
  };
  const ui = createQuickEditAdvancedState().ui;
  const plan = planTemplate(content, ui, selected, snapshot, new Set());
  expect(plan.changes).toBe(1);
  const track = projection!.propose(plan.after)!.tracks[0]!;
  expect(track.clips[0]).toMatchObject({
    ...basis.sequence!.tracks[0]!.clips[0],
    appearance: { windowHeader: snapshot.groups.windowHeader },
  });
  expect(track.styles).toEqual(basis.sequence!.tracks[0]!.styles);
  expect(
    planTemplate(
      content,
      ui,
      selected,
      {
        ...snapshot,
        groups: { ...snapshot.groups, exit: null },
      },
      new Set()
    ).changes
  ).toBe(0);
});

it('commits a track header to the sequence and refuses to inherit from the same track', async () => {
  const basis = project();
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const selection = {
    active: { kind: 'none' as const },
    styleTrack: 'screen',
    trackTool: 'source-style' as const,
    clips: ['a1'], // A clip retains focus when opening the track inspector.
  };
  const { content, selected, projection } = resolveTemplateSelection(selection, basis);
  const snapshot = {
    version: 1 as const,
    tool: 'source-style' as const,
    groups: {
      windowHeader: {
        kind: DEFAULT_WINDOW_HEADER.kind,
        theme: DEFAULT_WINDOW_HEADER.theme,
        style: DEFAULT_WINDOW_HEADER.style,
      },
    },
  };
  const excluded = new Set<string>();
  const forecast = planTemplate(content, advanced.ui, selected, snapshot, excluded);
  expect(forecast.changes).toBe(1);
  expect(
    planTemplate(
      content,
      advanced.ui,
      selected,
      {
        ...snapshot,
        groups: { windowHeader: 'inherit' },
      },
      excluded
    ).rows[0]?.outcome
  ).toBe('incompatible');
  const history: ReviewOperation[] = [];
  const result = await commitTemplate(
    {
      session: {
        getSnapshot: () => ({ document: basis, snapshot: { workspace: { advanced } } }),
        commit: async (operation) => history.push(operation),
      },
      flush: async () => {},
      canStart: () => true,
      run: (action) => action(),
    },
    { basis, selection, ui: advanced.ui, snapshot, forecast, excluded, others: false },
    () => true
  );
  expect(result).toBe('changed');
  expect(history).toHaveLength(1);
  const operation = history[0]!;
  if (operation.target !== 'sequence') throw Error('Unexpected advanced projection');
  const edited = applySequenceChange(basis.sequence!, operation.change, 'redo');
  expect(edited).toEqual(projection!.propose(forecast.after));
  expect(edited?.tracks[0]?.appearance.windowHeader).toMatchObject(snapshot.groups.windowHeader);
  expect(basis.advancedContent.sourceStyles).toBeUndefined();
  expect(resolveTemplateSelection({ ...selection, styleTrack: 'missing' }, basis).selected).toEqual(
    []
  );
});

it('reads and edits just the chosen video track chain and respects both audio locks', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const sequence = sequenceFixture(6);
  const primary = sequence.tracks[0]!;
  const presets = listBuiltInAudioPresets();
  const first = presets[0]!.preset;
  const second = presets[1]!.preset;
  const a = {
    ...primary,
    audio: { ...primary.audio, audioProcessing: materializeAudioProcessingPreset(first)! },
  };
  const b = {
    ...primary,
    id: 'B',
    clips: [{ ...primary.clips[0]!, id: 'b1', occurrenceId: 'second' }],
    audio: {
      ...primary.audio,
      volume: 0.6,
      audioProcessing: materializeAudioProcessingPreset(second)!,
    },
  };
  const basis: ReviewDocument = { ...project(), sequence: { ...sequence, tracks: [a, b] } };
  const master = structuredClone(basis.advancedContent.audio.original);
  const selection = {
    active: { kind: 'none' as const },
    trackTool: 'audio' as const,
    audioTrack: 'B',
  };
  const { content, selected, single } = resolveTemplateSelection(selection, basis);
  expect(single?.snapshot).toEqual(audioSnapshot(second));
  expect(resolveTemplateSelection({ ...selection, audioTrack: 'gone' }, basis).selected).toEqual(
    []
  );
  const snapshot = audioSnapshot(first);
  const excluded = new Set<string>();
  const forecast = planTemplate(content, advanced.ui, selected, snapshot, excluded);
  expect(forecast.changes).toBe(1);
  const locked = resolveTemplateSelection(selection, {
    ...basis,
    sequence: { ...sequence, tracks: [a, { ...b, locked: true }] },
  });
  const lockedUi = { ...advanced.ui, lockedTracks: { originalAudio: true } };
  expect(
    planTemplate(locked.content, advanced.ui, locked.selected, snapshot, excluded).rows[0]?.outcome
  ).toBe('locked');
  expect(planTemplate(content, lockedUi, selected, snapshot, excluded).rows[0]?.outcome).toBe(
    'locked'
  );
  const history: ReviewOperation[] = [];
  const result = await commitTemplate(
    {
      session: {
        getSnapshot: () => ({ document: basis, snapshot: { workspace: { advanced } } }),
        commit: async (operation) => history.push(operation),
      },
      flush: async () => {},
      canStart: () => true,
      run: (action) => action(),
    },
    { basis, selection, ui: advanced.ui, snapshot, forecast, excluded, others: false },
    () => true
  );
  expect(result).toBe('changed');
  expect(history).toHaveLength(1);
  const operation = history[0]!;
  if (operation.target !== 'sequence') throw Error('Wrong audio owner');
  expect(operation.action).toBe('track-audio');
  const edited = applySequenceChange(basis.sequence!, operation.change, 'redo')!;
  expect(edited.tracks[0]).toEqual(a);
  expect(edited.tracks[1]!.audio.volume).toBe(0.6);
  expect(
    resolveTemplateSelection(selection, { ...basis, sequence: edited }).single?.snapshot
  ).toEqual(snapshot);
  expect(basis.advancedContent.audio.original).toEqual(master);
  expect(applySequenceChange(edited, operation.change, 'undo')).toEqual(basis.sequence);
});
