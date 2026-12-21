import { expect, it, vi } from 'vitest';
import { translate, type TranslationKey } from '../../platform/i18n';
import type { SequenceAction } from '../../features/video/review/montage/model';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createDefaultQuickEditCursorAppearance } from '../../features/video/review/advanced/cursor-appearance';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import type { ReviewEdit, ReviewOperation } from '../../features/video/review/types';
import { createCameraFollowSettings } from '../../features/video/project/camera/cursor-policy';
import { deriveRecordedCursorFocusPath } from '../../features/video/project/cursor-focus-path/recorded';
import { createVideoProjectCursorTrack } from '../../features/video/project/defaults';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { reviewEditHistoryTitle } from './edit-history-labels';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { sequenceFixture } from '../../features/video/review/montage/test-support';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

it('labels clip operations separately from notes', () => {
  const sequence = sequenceFixture();
  const { change } = planSequenceEdit(
    sequence,
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 4 },
    () => crypto.randomUUID()
  )!;
  const entry = { id: 's', at: 1, target: 'sequence', action: 'split', change } as const;
  expect(reviewEditHistoryTitle(entry, 'ru')).toBe('Разрезать');
  expect(reviewEditHistoryTitle({ ...entry, action: 'insert' }, 'en')).toBe('Insert media');
  expect(reviewEditHistoryTitle({ ...entry, action: 'replace-source' }, 'ru')).toBe(
    'Заменить исходник'
  );
});

it('describes actual advanced changes and ignores identical snapshots of other fields', () => {
  const before = createQuickEditAdvancedContent();
  const after = structuredClone(before);
  after.zoom.enabled = true;
  after.background = {
    enabled: true,
    type: 'solid',
    color: '#000000',
    layout: { padding: 0, cornerRadius: 0 },
  };
  after.audio.original.volume = 0.7;
  const operation: ReviewOperation = { id: 'op', at: 0, target: 'advancedContent', before, after };
  expect(reviewEditHistoryTitle(operation, 'en')).toBe(
    'View enabled · Background enabled · Video audio updated'
  );
  expect(reviewEditHistoryTitle(operation, 'ru')).not.toBe(reviewEditHistoryTitle(operation, 'en'));
});

it('names the focus region and reports the actual scale and timing change', () => {
  const before = createQuickEditAdvancedContent();
  before.zoom.regions.push(createQuickEditZoomRegion({ id: 'focus', at: 2, duration: 2 }));
  before.zoom.regions[0]!.transform.scale = 1.5;
  const after = structuredClone(before);
  after.zoom.regions[0]!.transform.scale = 2;
  after.zoom.regions[0]!.end = 5;
  const operation: ReviewOperation = { id: 'op', at: 1, target: 'advancedContent', before, after };
  expect(reviewEditHistoryTitle(operation, 'en')).toBe(
    'Focus region (0:02.000) · Timing 0:02.000–0:04.000 → 0:02.000–0:05.000 · Scale 1.5× → 2×'
  );
});

it('reports cursor visibility and specific appearance values from a retained clip', () => {
  const before = createQuickEditAdvancedContent();
  before.cursorMotions = [
    {
      id: 'cursor',
      start: 1,
      end: 3,
      enabled: true,
      shape: 'arrow',
      size: 20,
      color: '#000000',
      outline: '#FFFFFF',
      shadow: false,
      easing: 'linear',
      points: [{ id: 'point', at: 0.4, x: 0.25, y: 0.25 }],
    },
  ];
  const after = structuredClone(before);
  after.cursorMotionEnabled = false;
  after.cursorMotions![0]!.size = 30;
  after.cursorMotions![0]!.shape = 'pointer';
  after.cursorMotions![0]!.points[0] = { id: 'point', at: 0.8, x: 0.5, y: 0.25 };
  after.cursorMotions![0]!.points.push({ id: 'new', at: 1.1, x: 0.6, y: 0.25 });
  const operation: ReviewOperation = { id: 'op', at: 1, target: 'advancedContent', before, after };
  expect(reviewEditHistoryTitle(operation, 'en')).toBe(
    [
      'Cursor visibility disabled',
      'Cursor clip (0:01.000)',
      'Cursor size 20 → 30',
      'Cursor shape Arrow → Pointer',
      'Cursor point (0:00.800)',
      'Time 0:00.400 → 0:00.800',
      'Position 25% / 25% → 50% / 25%',
      'Cursor point (0:01.100) added',
    ].join(' · ')
  );
});

it('labels cursor track appearance changes alongside detailed cursor edits', () => {
  const before = createQuickEditAdvancedContent();
  const after = structuredClone(before);
  after.cursorAppearance = {
    ...createDefaultQuickEditCursorAppearance(true),
    mode: 'fixed',
    size: 64,
  };
  const operation: ReviewOperation = { id: 'op', at: 1, target: 'advancedContent', before, after };
  expect(reviewEditHistoryTitle(operation, 'en')).toBe('Cursor updated');
  expect(reviewEditHistoryTitle(operation, 'ru')).not.toBe(reviewEditHistoryTitle(operation, 'en'));

  const withVisibility = structuredClone(after);
  withVisibility.cursorMotionEnabled = false;
  expect(reviewEditHistoryTitle({ ...operation, before, after: withVisibility }, 'en')).toBe(
    'Cursor visibility disabled · Cursor updated'
  );
});

it('identifies the action and fragment type on both sides of a deletion', () => {
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const operation = { id: 'op', at: 1, target: 'edit' } as const;
  expect(reviewEditHistoryTitle({ ...operation, before: null, after: cut }, 'en')).toBe(
    'Cut added'
  );
  expect(reviewEditHistoryTitle({ ...operation, before: cut, after: null }, 'en')).toBe(
    'Cut removed'
  );
  const before = createQuickEditAdvancedContent();
  expect(
    reviewEditHistoryTitle(
      {
        ...operation,
        target: 'timelineInsertBatch',
        before,
        after: before,
        edits: [{ kind: 'replace', before: cut, after: null }],
      },
      'en'
    )
  ).toBe('Cut removed');
});

it('names both the camera follow mode and path smoothing values', () => {
  const before = createQuickEditAdvancedContent();
  before.cursorFocusPath = {
    version: 1,
    smoothing: 0.2,
    sensitivity: 0.5,
    mode: 'fixed',
    gapPolicy: 'hold',
    segments: [],
  };
  const after = structuredClone(before);
  after.cursorFocusPath!.mode = 'follow';
  after.cursorFocusPath!.smoothing = 0.4;
  expect(
    reviewEditHistoryTitle({ id: 'op', at: 1, target: 'advancedContent', before, after }, 'en')
  ).toBe('Default camera Manual → Follow cursor · Path smoothing 20% → 40%');
});

it('reports exact focus key timing, coordinates, and curve and identifies added and removed keys', () => {
  const before = createQuickEditAdvancedContent();
  before.cursorFocusPath = {
    version: 1,
    smoothing: 0.2,
    sensitivity: 0.5,
    mode: 'fixed',
    gapPolicy: 'hold',
    segments: [
      {
        id: 'segment',
        binding: { kind: 'project' },
        start: 0,
        end: 4,
        keys: [
          { id: 'key', x: 0.25, y: 0.5, time: 1, anchor: 'manual', interpolation: 'linear' },
          { id: 'removed', x: 0.5, y: 0.5, time: 2, anchor: 'manual', interpolation: 'linear' },
        ],
      },
    ],
  };
  const after = structuredClone(before);
  after.cursorFocusPath!.segments[0]!.keys = [
    { id: 'key', x: 0.5, y: 0.75, time: 1.5, anchor: 'manual', interpolation: 'hold' },
    { id: 'added', x: 0.5, y: 0.5, time: 3, anchor: 'manual', interpolation: 'linear' },
  ];
  const title = reviewEditHistoryTitle(
    { id: 'op', at: 1, target: 'advancedContent', before, after },
    'en'
  );
  expect(title).toBe(
    [
      'Focus key (0:01.500)',
      'Time 0:01.000 → 0:01.500',
      'Position 25% / 50% → 50% / 75%',
      'Curve Linear → Hold',
      'Focus key (0:03.000, 50% / 50%, Linear) added',
      'Focus key (0:02.000, 50% / 50%, Linear) removed',
    ].join(' · ')
  );
});

it('compares the first sparse path edit to the same defaults shown in the inspector', () => {
  const before = createQuickEditAdvancedContent();
  const after = structuredClone(before);
  after.cursorFocusPath = {
    version: 1,
    mode: 'follow',
    smoothing: 0.75,
    sensitivity: 0.5,
    gapPolicy: 'hold',
    segments: [],
  };
  expect(
    reviewEditHistoryTitle({ id: 'op', at: 1, target: 'advancedContent', before, after }, 'en')
  ).toBe('Default camera Manual → Follow cursor · Path smoothing 50% → 75%');
});

it('shows the retained new values of a first override for a recorded key', () => {
  const before = createQuickEditAdvancedContent();
  const after = structuredClone(before);
  const cursorTrack = createVideoProjectCursorTrack();
  cursorTrack.samples = [
    { id: 'raw', time: 0, x: 70, y: 40, visible: true, recordingPoint: { x: 0.7, y: 0.4 } },
    { id: 'end', time: 4, x: 70, y: 40, visible: true, recordingPoint: { x: 0.7, y: 0.4 } },
  ];
  const derived = deriveRecordedCursorFocusPath(
    {
      cursorTrack,
      actionEvents: [
        {
          id: 'click',
          kind: 'CLICK',
          time: 0.5,
          recordingPoint: { x: 0.7, y: 0.4 },
          data: { completion: 'released', upTime: 1, recordingUpX: 0.7, recordingUpY: 0.4 },
        },
      ],
      signals: [],
    },
    { width: 100, height: 100, duration: 4 }
  );
  expect(derived.segments[0]!.keys.find((key) => key.id === 'release:click')).toMatchObject({
    time: 1,
    x: 0.7,
    y: 0.4,
  });
  after.cursorFocusPath = {
    ...derived,
    segments: [
      {
        id: 'segment',
        binding: { kind: 'project' },
        start: 0,
        end: 4,
        keys: [
          {
            id: 'focus-override:raw',
            x: 0.8,
            y: 0.6,
            time: 1,
            anchor: 'manual',
            interpolation: 'smooth',
            incoming: { x: 0.75, y: 0.55 },
          },
        ],
      },
    ],
  };
  expect(
    reviewEditHistoryTitle({ id: 'op', at: 1, target: 'advancedContent', before, after }, 'en')
  ).toBe('Focus key (0:01.000, 80% / 60%, Smooth, Incoming 75% / 55%) added');
});

it('shows follow timing for a regional override against its inherited policy', () => {
  const before = createQuickEditAdvancedContent();
  before.cameraFollowDefaults = { ...createCameraFollowSettings(), transitionDuration: 0.7 };
  before.zoom.regions = [createQuickEditZoomRegion({ id: 'focus', at: 2, duration: 2 })];
  const after = structuredClone(before);
  after.zoom.regions[0]!.cameraFollow = {
    ...before.cameraFollowDefaults,
    transitionDuration: 0.35,
  };
  const caption = reviewEditHistoryTitle(
    { id: 'op', at: 1, target: 'advancedContent', before, after },
    'en'
  );
  expect(caption).toBe('Focus region (0:02.000) · Transition duration 0:00.700 → 0:00.350');
});

it('shows previous and new local follow mode and the edited focus transition timing', () => {
  const before = createQuickEditAdvancedContent();
  const focus = createQuickEditZoomRegion({ id: 'focus', at: 2, duration: 2 });
  focus.exit = { type: 'none', duration: 0 };
  focus.enter = { type: 'ease-in-out', duration: 0.8 };
  before.zoom.regions = [focus];
  const after = structuredClone(before);
  after.zoom.regions[0]!.followCursor = true;
  after.zoom.regions[0]!.enter = { type: 'linear', duration: 0.4 };
  after.zoom.regions[0]!.exit = { type: 'ease-in-out', duration: 0.25 };
  const title = reviewEditHistoryTitle(
    { id: 'op', at: 1, target: 'advancedContent', before, after },
    'en'
  );
  expect(title).toBe(
    [
      'Focus region (0:02.000)',
      'Camera follow Inherited camera settings → Follow cursor',
      'Effect entrance Smooth (0:00.800) → Constant speed (0:00.400)',
      'Effect exit None → Smooth (0:00.250)',
    ].join(' · ')
  );
});

it('states which focus region was added or removed and whether focus was switched off', () => {
  const before = createQuickEditAdvancedContent();
  const after = structuredClone(before);
  after.zoom.enabled = true;
  after.zoom.regions = [createQuickEditZoomRegion({ id: 'focus', at: 4, duration: 2 })];
  const operation = { id: 'op', at: 1, target: 'advancedContent' } as const;
  expect(reviewEditHistoryTitle({ ...operation, before, after }, 'en')).toBe(
    'View enabled · Focus region (0:04.000) added'
  );
  expect(reviewEditHistoryTitle({ ...operation, before: after, after: before }, 'en')).toBe(
    'View disabled · Focus region (0:04.000) removed'
  );
});

it('shows changed background color and padding separately from disabling the background', () => {
  const before = createQuickEditAdvancedContent();
  before.background = {
    enabled: true,
    type: 'solid',
    color: '#112233',
    layout: { padding: 12, cornerRadius: 0 },
  };
  const after = structuredClone(before);
  after.background = {
    ...before.background,
    color: '#556677',
    layout: { padding: 24, cornerRadius: 0 },
  };
  const operation = { id: 'op', at: 1, target: 'advancedContent' } as const;
  expect(reviewEditHistoryTitle({ ...operation, before, after }, 'en')).toBe(
    'Background · Color #112233 → #556677 · Padding 12 → 24'
  );
  expect(
    reviewEditHistoryTitle(
      { ...operation, before: after, after: createQuickEditAdvancedContent() },
      'en'
    )
  ).toBe('Background disabled');
});

it('labels a compact source gain operation and distinguishes an edit to an existing annotation', () => {
  expect(
    reviewEditHistoryTitle(
      {
        id: 'audio',
        at: 1,
        target: 'sourceAudio',
        before: { muted: false, volume: 1 },
        after: { muted: false, volume: 0.4 },
      },
      'en'
    )
  ).toBe('Video audio');
  const before = { id: 'note', text: 'Original', anchor: { kind: 'point' as const, time: 1 } };
  expect(
    reviewEditHistoryTitle(
      { id: 'edit', at: 1, target: 'annotation', before, after: { ...before, text: 'Edited' } },
      'en'
    )
  ).toBe('Annotation updated');
});

function createCustomSourceStyle(): QuickEditSourceStyle {
  return {
    id: 'style-1',
    start: 1,
    end: 3,
    visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
    background: {
      enabled: true,
      type: 'solid',
      color: '#112233',
      layout: { padding: 12, cornerRadius: 0 },
    },
  };
}

it('preserves style timing and custom local appearance labels', () => {
  const before = createQuickEditAdvancedContent();
  before.sourceStyles = [createCustomSourceStyle()];
  const after = structuredClone(before);
  after.sourceStyles![0]!.end = 4.5;
  after.sourceStyles![0]!.background = {
    enabled: true,
    type: 'solid',
    color: '#556677',
    layout: { padding: 24, cornerRadius: 0 },
  };
  after.sourceStyles![0]!.windowHeader = { ...DEFAULT_WINDOW_HEADER };
  const operation = { id: 'op', at: 1, target: 'advancedContent' } as const;
  expect(reviewEditHistoryTitle({ ...operation, before, after }, 'en')).toBe(
    [
      'Style (0:01.000)',
      'Timing 0:01.000–0:03.000 → 0:01.000–0:04.500',
      'Background',
      'Color #112233 → #556677',
      'Padding 12 → 24',
      'Window header enabled',
    ].join(' · ')
  );
  const disabledHeader = structuredClone(after);
  delete disabledHeader.sourceStyles![0]!.windowHeader;
  expect(reviewEditHistoryTitle({ ...operation, before: after, after: disabledHeader }, 'en')).toBe(
    'Style (0:01.000) · Window header disabled'
  );
});

it('labels inheritance mode changes without presenting inherit as explicit off', () => {
  const operation = { id: 'op', at: 1, target: 'advancedContent' } as const;

  // Same effective absence: Custom Off (windowHeader omitted) vs Track default (inherit.windowHeader)
  const customOff = createQuickEditAdvancedContent();
  customOff.sourceStyles = [createCustomSourceStyle()];
  const inheritedHeader = structuredClone(customOff);
  inheritedHeader.sourceStyles![0]!.inherit = { windowHeader: true };

  expect(
    reviewEditHistoryTitle({ ...operation, before: customOff, after: inheritedHeader }, 'en')
  ).toBe('Style (0:01.000) · Window header Custom → Track default');
  expect(
    reviewEditHistoryTitle({ ...operation, before: inheritedHeader, after: customOff }, 'en')
  ).toBe('Style (0:01.000) · Window header Track default → Custom');

  // Optional background omitted when inheriting, and sourceFilters switching from Custom Off to inherited
  const inheritedBgAndFilters = structuredClone(customOff);
  inheritedBgAndFilters.sourceStyles![0]!.inherit = { background: true, sourceFilters: true };
  delete inheritedBgAndFilters.sourceStyles![0]!.background;

  expect(
    reviewEditHistoryTitle({ ...operation, before: customOff, after: inheritedBgAndFilters }, 'en')
  ).toBe(
    'Style (0:01.000) · Background Custom → Track default · Source image filters Custom → Track default'
  );
  expect(
    reviewEditHistoryTitle({ ...operation, before: inheritedBgAndFilters, after: customOff }, 'en')
  ).toBe(
    'Style (0:01.000) · Background Track default → Custom · Source image filters Track default → Custom'
  );
  expect(
    reviewEditHistoryTitle({ ...operation, before: customOff, after: inheritedHeader }, 'ru')
  ).not.toBe(
    reviewEditHistoryTitle({ ...operation, before: customOff, after: inheritedHeader }, 'en')
  );
});

it('labels Entry and Exit style transition selection, duration, and parameters distinctly', () => {
  const operation = { id: 'op', at: 1, target: 'advancedContent' } as const;
  const base = createQuickEditAdvancedContent();
  base.sourceStyles = [
    {
      ...createCustomSourceStyle(),
      exit: { type: 'dissolve', duration: 0.5 },
    },
  ];

  const selectionChange = structuredClone(base);
  selectionChange.sourceStyles![0]!.enter = { type: 'dissolve', duration: 0.5 };
  delete selectionChange.sourceStyles![0]!.exit;
  expect(reviewEditHistoryTitle({ ...operation, before: base, after: selectionChange }, 'en')).toBe(
    'Style (0:01.000) · Entry None → Dissolve (0:00.500) · Exit Dissolve (0:00.500) → None'
  );

  const fadeBefore = createQuickEditAdvancedContent();
  fadeBefore.sourceStyles = [
    {
      ...createCustomSourceStyle(),
      enter: { type: 'fade-black', duration: 0.5, color: '#000000' },
      exit: { type: 'dissolve', duration: 0.4 },
    },
  ];
  const fadeAfter = structuredClone(fadeBefore);
  fadeAfter.sourceStyles![0]!.enter = { type: 'fade-black', duration: 0.75, color: '#112233' };
  fadeAfter.sourceStyles![0]!.exit = { type: 'dissolve', duration: 0.2 };
  expect(reviewEditHistoryTitle({ ...operation, before: fadeBefore, after: fadeAfter }, 'en')).toBe(
    [
      'Style (0:01.000)',
      'Entry',
      'Duration 0:00.500 → 0:00.750',
      'Transition color #000000 → #112233',
      'Exit',
      'Duration 0:00.400 → 0:00.200',
    ].join(' · ')
  );

  const accordion = createGlTransitionSelection('Accordion');
  expect(accordion).not.toBeNull();
  const glBefore = createQuickEditAdvancedContent();
  glBefore.sourceStyles = [
    {
      ...createCustomSourceStyle(),
      enter: { type: 'dissolve', duration: 0.5 },
      exit: { type: 'gl', duration: 0.5, selection: accordion!, easing: 'LINEAR' },
    },
  ];
  const glAfter = structuredClone(glBefore);
  glAfter.sourceStyles![0]!.enter = {
    type: 'gl',
    duration: 0.6,
    selection: structuredClone(accordion!),
    easing: 'LINEAR',
  };
  glAfter.sourceStyles![0]!.exit = {
    type: 'gl',
    duration: 0.5,
    selection: {
      ...structuredClone(accordion!),
      values: { ...accordion!.values, pleats: 6, shading: 0.5 },
    },
    easing: 'EASE_IN_OUT',
  };
  expect(reviewEditHistoryTitle({ ...operation, before: glBefore, after: glAfter }, 'en')).toBe(
    [
      'Style (0:01.000)',
      'Entry Dissolve (0:00.500) → Accordion fold (0:00.600)',
      'Exit',
      'Easing Linear → Ease in-out',
      'Pleat count 4 → 6',
      'Shading 0.7 → 0.5',
    ].join(' · ')
  );
});

it('formats homogeneous and mixed editBatch removal titles in EN and RU', () => {
  const cutA: ReviewEdit = {
    id: 'cut-a',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const cutB: ReviewEdit = {
    id: 'cut-b',
    kind: 'cut',
    start: 3,
    end: 4,
    requestedStart: 3,
    requestedEnd: 4,
  };
  const speed: ReviewEdit = {
    id: 'speed-a',
    kind: 'speed',
    start: 5,
    end: 6,
    requestedStart: 5,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const sameKindBatch: ReviewOperation = {
    id: 'batch-cuts',
    at: 1,
    target: 'editBatch',
    operations: [
      { before: cutA, after: null },
      { before: cutB, after: null },
    ],
  };
  expect(reviewEditHistoryTitle(sameKindBatch, 'en')).toBe('Cut removed');
  expect(reviewEditHistoryTitle(sameKindBatch, 'ru')).not.toBe('Cut removed');

  const mixedBatch: ReviewOperation = {
    id: 'batch-mixed',
    at: 2,
    target: 'editBatch',
    operations: [
      { before: speed, after: null },
      { before: cutA, after: null },
      { before: cutB, after: null },
    ],
  };
  expect(reviewEditHistoryTitle(mixedBatch, 'en')).toBe('Speed removed · Cut removed');
  expect(reviewEditHistoryTitle(mixedBatch, 'ru')).not.toBe('Speed removed · Cut removed');
  expect(reviewEditHistoryTitle(mixedBatch, 'ru').split(' · ')).toHaveLength(2);
});

it('formats timelineDeleteBatch mixed removal titles in EN and RU', () => {
  const cut: ReviewEdit = {
    id: 'cut-a',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const before = createQuickEditAdvancedContent();
  before.zoom.regions = [createQuickEditZoomRegion({ id: 'focus', at: 4, duration: 2 })];
  const after = structuredClone(before);
  after.zoom.regions = [];
  const mixed: ReviewOperation = {
    id: 'mixed-delete',
    at: 3,
    target: 'timelineDeleteBatch',
    edits: [{ before: cut, after: null }],
    before,
    after,
  };
  expect(reviewEditHistoryTitle(mixed, 'en')).toBe('Cut removed · Focus region (0:04.000) removed');
  expect(reviewEditHistoryTitle(mixed, 'ru')).not.toBe(
    'Cut removed · Focus region (0:04.000) removed'
  );
  expect(reviewEditHistoryTitle(mixed, 'ru').split(' · ')).toHaveLength(2);
});
it('keeps editing history aligned with the tool names in both locales', () => {
  const sequence = sequenceFixture();
  const { change } = planSequenceEdit(
    sequence,
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 4 },
    () => crypto.randomUUID()
  )!;
  const cases: readonly (readonly [SequenceAction, TranslationKey])[] = [
    ['appearance', 'videoEditor.sidebar.inspectorGroupStyle'],
    ['style', 'videoEditor.sidebar.inspectorGroupStyle'],
    ['split-style', 'videoEditor.sidebar.inspectorGroupStyle'],
    ['remove-style', 'videoEditor.sidebar.inspectorGroupStyle'],
    ['target', 'gallery.videoReview.sequenceTarget'],
    ['trim', 'gallery.videoReview.sequenceTrim'],
    ['position', 'gallery.videoReview.webcamPosition'],
    ['remove-position', 'gallery.videoReview.webcamPosition'],
    ['sync', 'gallery.videoReview.sequenceSync'],
    ['shift', 'gallery.videoReview.sequenceShiftTrack'],
    ['hidden', 'gallery.videoReview.webcamHideRange'],
    ['decoration', 'gallery.videoReview.webcamAppearance'],
    ['add-track', 'gallery.videoReview.sequenceAddTrack'],
    ['rename-track', 'gallery.videoReview.sequenceRenameTrack'],
    ['delete-track', 'gallery.videoReview.sequenceDeleteTrack'],
    ['move', 'gallery.videoReview.sequenceMoved'],
    ['duplicate', 'gallery.videoReview.sequenceDuplicate'],
    ['remove', 'gallery.videoReview.deleteSelected'],
    ['cut', 'gallery.videoReview.cutMode'],
    ['speed', 'gallery.videoReview.speedMode'],
    ['restore', 'gallery.videoReview.sequenceRestoreCut'],
    ['hold', 'gallery.videoReview.freezeFrame'],
    ['update-hold', 'gallery.videoReview.freezeFrame'],
    ['join', 'gallery.videoReview.sequenceEdit'],
  ];
  for (const [action, key] of cases) {
    const entry: ReviewOperation = { id: action, at: 1, target: 'sequence', action, change };
    const en = reviewEditHistoryTitle(entry, 'en');
    const ru = reviewEditHistoryTitle(entry, 'ru');
    expect(en).toBe(translate(key, 'en'));
    expect(ru).toBe(translate(key, 'ru'));
    expect(ru).not.toBe(en);
  }
});
