import { describe, expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { buildReviewTimeMap, createReviewDisplayMap } from '../timeline';
import type { ReviewSpeedRate } from '../speed';
import type { ReviewTimeSegment } from '../time-segment';
import type { ReviewEdit } from '../types';
import { anchorReviewVisualDisplay, projectReviewVisualAnchor } from '../visual-anchor';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from './defaults';
import {
  admitQuickEditSourceStyle,
  createQuickEditSourceStyle,
  hasInternalSourceStyleSpanOverlap,
  hasSourceStyleCollectionOverlap,
  isQuickEditSourceStyleFamilyInherited,
  MAX_QUICK_EDIT_SOURCE_STYLES,
  projectQuickEditSourceStyles,
  quickEditSourceStyleConflicts,
  quickEditSourceStyleInheritsFreeze,
  quickEditSourceStylesOverlap,
  resolveQuickEditSourceAppearanceAtTime,
  resolveQuickEditSourceStyleAppearance,
  resolveQuickEditSourceStyleSliceAtTime,
  snapshotQuickEditSourceAppearance,
  SOURCE_STYLE_EDGE_EPSILON,
} from './source-style';
import type {
  QuickEditBackgroundSettings,
  QuickEditSourceStyle,
  QuickEditWindowHeader,
} from './types';
import { loadQuickEditAdvancedContentState, loadQuickEditAdvancedState } from './validation';

const solid = (color: string): QuickEditBackgroundSettings => ({
  enabled: true,
  type: 'solid',
  color,
  layout: { padding: 32, cornerRadius: 16 },
});

const macHeader: QuickEditWindowHeader = {
  kind: 'application',
  style: 'macos',
  theme: 'dark',
  title: 'Demo',
  url: '',
  faviconEnabled: false,
};

const blurFilters = () => ({
  version: 1 as const,
  filters: [createSourceImageFilter('blur', 'blur')],
});

const cut = (id: string, start: number, end: number): ReviewEdit => ({
  id,
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});

const speed = (id: string, start: number, end: number, rate: ReviewSpeedRate): ReviewEdit => ({
  id,
  kind: 'speed',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
  rate,
  audio: 'speed',
});

const freeze = (id: string, at: number, duration: number): ReviewEdit => ({
  id,
  kind: 'freeze',
  start: at,
  end: at,
  requestedStart: at,
  requestedEnd: at,
  duration,
  frameTime: Math.max(0, at - 0.05),
  frameDuration: 0.05,
});

describe('source-style snapshots and override semantics', () => {
  it('deep-copies base appearance and disables omitted header/filters when active', () => {
    const base = {
      ...createQuickEditAdvancedContent(),
      background: solid('#112233ff'),
      windowHeader: macHeader,
      sourceFilters: blurFilters(),
    };
    const snapshot = snapshotQuickEditSourceAppearance(base);
    expect(snapshot).toEqual({
      background: base.background,
      windowHeader: base.windowHeader,
      sourceFilters: base.sourceFilters,
    });
    expect(snapshot.background).not.toBe(base.background);
    expect(snapshot.windowHeader).not.toBe(base.windowHeader);
    expect(snapshot.sourceFilters).not.toBe(base.sourceFilters);

    const display = createReviewDisplayMap(10, []);
    const strippedStyle = createQuickEditSourceStyle({
      id: 'clean-override',
      placement: anchorReviewVisualDisplay({ start: 2, end: 5 }, display),
      appearance: {
        background: { enabled: false },
        windowHeader: undefined,
        sourceFilters: undefined,
      },
    })!;
    expect(strippedStyle).not.toBeNull();
    expect('windowHeader' in strippedStyle).toBe(false);
    expect('sourceFilters' in strippedStyle).toBe(false);
    expect(strippedStyle.windowHeader).toBeUndefined();
    expect(strippedStyle.sourceFilters).toBeUndefined();

    const segments = buildReviewTimeMap(10, []);
    const slices = projectQuickEditSourceStyles([strippedStyle], segments);

    // Inside [2, 5): disabled background and absent header/filters override base.
    const active = resolveQuickEditSourceAppearanceAtTime(base, slices, 2);
    expect(active).toEqual({ background: { enabled: false } });
    expect(active.windowHeader).toBeUndefined();
    expect(active.sourceFilters).toBeUndefined();

    // At exact end (half-open): reverts to base appearance.
    const after = resolveQuickEditSourceAppearanceAtTime(base, slices, 5);
    expect(after.background).toEqual(base.background);
    expect(after.windowHeader).toEqual(base.windowHeader);
    expect(after.sourceFilters).toEqual(base.sourceFilters);

    // Repeated calls preserve object identities without per-frame copying.
    expect(projectQuickEditSourceStyles([strippedStyle], segments)).not.toBe(slices);
    const styles = [strippedStyle];
    const projectedA = projectQuickEditSourceStyles(styles, segments);
    const projectedB = projectQuickEditSourceStyles(styles, segments);
    expect(projectedB).toBe(projectedA);
    expect(resolveQuickEditSourceAppearanceAtTime(base, projectedA, 2.5)).toBe(
      resolveQuickEditSourceAppearanceAtTime(base, projectedA, 4.9)
    );
    expect(resolveQuickEditSourceAppearanceAtTime(base, projectedA, 0.5)).toBe(
      resolveQuickEditSourceAppearanceAtTime(base, projectedA, 7.5)
    );
  });
});

describe('source-style overlap admission', () => {
  it('admits adjacent edges and rejects overlaps on source, under cut, or within one freeze', () => {
    const edits = [cut('c1', 3, 5), freeze('f1', 7, 2), freeze('f2', 9, 2)];
    const display = createReviewDisplayMap(12, edits);

    const left = createQuickEditSourceStyle({
      id: 'left',
      placement: anchorReviewVisualDisplay({ start: 1, end: 4 }, display),
      appearance: { background: solid('#aa0000ff') },
    })!;
    const adjacent = createQuickEditSourceStyle({
      id: 'adjacent',
      placement: anchorReviewVisualDisplay({ start: 4, end: 6 }, display),
      appearance: { background: solid('#00aa00ff') },
    })!;
    expect(quickEditSourceStylesOverlap(left, adjacent)).toBe(false);
    expect(admitQuickEditSourceStyle([left], adjacent)).toHaveLength(2);

    // Adjacent edge with sub-epsilon float jitter is admitted.
    const jittered = {
      ...adjacent,
      visualAnchor: [
        {
          ...adjacent.visualAnchor[0]!,
          start: adjacent.visualAnchor[0]!.start - SOURCE_STYLE_EDGE_EPSILON / 2,
        },
        ...adjacent.visualAnchor.slice(1),
      ],
    };
    expect(quickEditSourceStylesOverlap(left, jittered)).toBe(false);

    // Overlap wholly hidden inside cut [3, 5) is still rejected.
    const hiddenConflict = createQuickEditSourceStyle({
      id: 'hidden-conflict',
      placement: anchorReviewVisualDisplay({ start: 3.25, end: 4.5 }, display),
      appearance: { background: solid('#0000aaff') },
    })!;
    expect(quickEditSourceStyleConflicts([left], hiddenConflict)).toBe(true);
    expect(admitQuickEditSourceStyle([left], hiddenConflict)).toBeNull();

    // Self-update excludes own id.
    const trimmedLeft = createQuickEditSourceStyle({
      id: 'left',
      placement: anchorReviewVisualDisplay({ start: 1, end: 3.5 }, display),
      appearance: { background: solid('#aa0000ff') },
    })!;
    expect(quickEditSourceStyleConflicts([left, adjacent], trimmedLeft)).toBe(false);
    expect(admitQuickEditSourceStyle([left, adjacent], trimmedLeft)?.[0]?.end).toBe(
      trimmedLeft.end
    );

    // Inside freeze f1 (display [7, 9)): adjacent offsets admitted, overlapping offsets rejected.
    const freezeA = createQuickEditSourceStyle({
      id: 'freeze-a',
      placement: anchorReviewVisualDisplay({ start: 7, end: 8 }, display),
      appearance: { background: solid('#111111ff') },
    })!;
    const freezeB = createQuickEditSourceStyle({
      id: 'freeze-b',
      placement: anchorReviewVisualDisplay({ start: 8, end: 9 }, display),
      appearance: { background: solid('#222222ff') },
    })!;
    const freezeConflict = createQuickEditSourceStyle({
      id: 'freeze-conflict',
      placement: anchorReviewVisualDisplay({ start: 7.5, end: 8.5 }, display),
      appearance: { background: solid('#333333ff') },
    })!;
    // Same offsets [0, 1) inside a different freeze f2 (display [11, 13)) do not conflict.
    const otherFreeze = createQuickEditSourceStyle({
      id: 'other-freeze',
      placement: anchorReviewVisualDisplay({ start: 11, end: 12 }, display),
      appearance: { background: solid('#444444ff') },
    })!;

    expect(quickEditSourceStylesOverlap(freezeA, freezeB)).toBe(false);
    expect(quickEditSourceStylesOverlap(freezeA, freezeConflict)).toBe(true);
    expect(quickEditSourceStylesOverlap(freezeA, otherFreeze)).toBe(false);
    expect(admitQuickEditSourceStyle([freezeA], freezeConflict)).toBeNull();
    expect(admitQuickEditSourceStyle([freezeA, freezeB], otherFreeze)).toHaveLength(3);
  });

  it('prevents tiny sub-epsilon intervals from hiding a longer overlap on source or freeze axes', () => {
    const tiny = SOURCE_STYLE_EDGE_EPSILON / 2;
    const internalBridged = [
      { start: 0, end: 10, offset: 0, rate: 1 },
      { start: 5, end: 5 + tiny, offset: 10, rate: 1 },
      { start: 5 + tiny, end: 8, offset: 10 + tiny, rate: 1 },
    ];
    expect(hasInternalSourceStyleSpanOverlap(internalBridged)).toBe(true);
    expect(
      createQuickEditSourceStyle({
        id: 'bridged-internal',
        placement: { start: 0, end: 13, visualAnchor: internalBridged },
        appearance: { background: { enabled: false } },
      })
    ).toBeNull();

    const wide: QuickEditSourceStyle = {
      id: 'wide',
      start: 0,
      end: 10,
      visualAnchor: [{ start: 0, end: 10, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    const sliver: QuickEditSourceStyle = {
      id: 'sliver',
      start: 5,
      end: 5 + tiny,
      visualAnchor: [{ start: 5, end: 5 + tiny, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    const late: QuickEditSourceStyle = {
      id: 'late',
      start: 5 + tiny,
      end: 8,
      visualAnchor: [{ start: 5 + tiny, end: 8, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    expect(hasSourceStyleCollectionOverlap([wide, sliver, late])).toBe(true);
    expect(quickEditSourceStyleConflicts([wide, sliver], late)).toBe(true);
    expect(admitQuickEditSourceStyle([wide, sliver], late)).toBeNull();

    const freezeWide: QuickEditSourceStyle = {
      id: 'freeze-wide',
      start: 4,
      end: 14,
      visualAnchor: [{ start: 0, end: 10, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 }],
      background: { enabled: false },
    };
    const freezeSliver: QuickEditSourceStyle = {
      id: 'freeze-sliver',
      start: 9,
      end: 9 + tiny,
      visualAnchor: [
        { start: 5, end: 5 + tiny, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 },
      ],
      background: { enabled: false },
    };
    const freezeLate: QuickEditSourceStyle = {
      id: 'freeze-late',
      start: 9 + tiny,
      end: 12,
      visualAnchor: [
        { start: 5 + tiny, end: 8, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 },
      ],
      background: { enabled: false },
    };
    expect(hasSourceStyleCollectionOverlap([freezeWide, freezeSliver, freezeLate])).toBe(true);
    expect(quickEditSourceStyleConflicts([freezeWide, freezeSliver], freezeLate)).toBe(true);
    expect(admitQuickEditSourceStyle([freezeWide, freezeSliver], freezeLate)).toBeNull();
  });

  it('handles dense valid collections, 4096-span anchors, collection cap, and late conflicts', () => {
    const jitter = SOURCE_STYLE_EDGE_EPSILON / 2;
    const spansPerStyle = 8;
    const dense: QuickEditSourceStyle[] = [];
    for (let i = 0; i < MAX_QUICK_EDIT_SOURCE_STYLES; i += 1) {
      const visualAnchor: QuickEditSourceStyle['visualAnchor'] = [];
      let offset = 0;
      for (let k = 0; k < spansPerStyle; k += 1) {
        const slot = k * MAX_QUICK_EDIT_SOURCE_STYLES + i;
        const start = slot > 0 && k % 2 === 1 ? slot - jitter : slot;
        const end = slot + 1;
        if (k % 4 === 3) {
          const freezeId = `f-${k}`;
          visualAnchor.push({ start, end, offset, rate: 1, freezeId, sourceTime: 10 });
        } else {
          visualAnchor.push({ start, end, offset, rate: 1 });
        }
        offset += end - start;
      }
      dense.push({
        id: `style-${i}`,
        start: 0,
        end: offset,
        visualAnchor,
        background: { enabled: false },
      });
    }

    expect(hasSourceStyleCollectionOverlap(dense)).toBe(false);

    // Updating an existing style at the 512-style cap is allowed; adding a 513th is rejected.
    const updatedLast: QuickEditSourceStyle = {
      ...dense[MAX_QUICK_EDIT_SOURCE_STYLES - 1]!,
      background: solid('#334455ff'),
    };
    expect(admitQuickEditSourceStyle(dense, updatedLast)).toHaveLength(
      MAX_QUICK_EDIT_SOURCE_STYLES
    );
    const overflowStyle: QuickEditSourceStyle = {
      id: 'style-overflow',
      start: 50_000,
      end: 50_001,
      visualAnchor: [{ start: 50_000, end: 50_001, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    expect(admitQuickEditSourceStyle(dense, overflowStyle)).toBeNull();

    // Late conflict: the final style's last span overlaps the first style's first span.
    const conflictingLast: QuickEditSourceStyle = {
      ...dense[MAX_QUICK_EDIT_SOURCE_STYLES - 1]!,
      visualAnchor: [
        ...dense[MAX_QUICK_EDIT_SOURCE_STYLES - 1]!.visualAnchor.slice(0, -1),
        {
          start: 0.25,
          end: 0.75,
          offset: dense[MAX_QUICK_EDIT_SOURCE_STYLES - 1]!.visualAnchor.at(-1)!.offset,
          rate: 1,
        },
      ],
    };
    expect(hasSourceStyleCollectionOverlap([...dense.slice(0, -1), conflictingLast])).toBe(true);
    expect(quickEditSourceStyleConflicts(dense, conflictingLast)).toBe(true);
    expect(admitQuickEditSourceStyle(dense, conflictingLast)).toBeNull();

    // Dense single-style anchor at the 4096-span limit: valid passes, late internal conflict fails.
    const maxSpans = Array.from({ length: 4096 }, (_, index) => ({
      start: index * 2,
      end: index * 2 + 1,
      offset: index,
      rate: 1,
    }));
    expect(hasInternalSourceStyleSpanOverlap(maxSpans)).toBe(false);
    expect(
      createQuickEditSourceStyle({
        id: 'max-spans',
        placement: { start: 0, end: 4096, visualAnchor: maxSpans },
        appearance: { background: { enabled: false } },
      })
    ).not.toBeNull();
    const lateInternalConflict = [
      ...maxSpans.slice(0, -1),
      { start: 0.25, end: 0.75, offset: 4095, rate: 1 },
    ];
    expect(hasInternalSourceStyleSpanOverlap(lateInternalConflict)).toBe(true);
  });

  it('enforces parser-matching id, bounds, anchor, and uniqueness rules on authoring admission', () => {
    const valid: QuickEditSourceStyle = {
      id: 'valid',
      start: 1,
      end: 3,
      visualAnchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
      background: { enabled: false },
    };

    for (const badCandidate of [
      { ...valid, id: '' },
      { ...valid, id: ' padded ' },
      { ...valid, id: 'x'.repeat(257) },
      { ...valid, start: -1 },
      { ...valid, start: 3, end: 3 },
      { ...valid, start: 4, end: 3 },
      { ...valid, start: 0, end: 86_401 },
      { ...valid, start: Number.NaN },
      { ...valid, visualAnchor: [] },
      { ...valid, visualAnchor: [{ start: 2, end: 2, offset: 0, rate: 1 }] },
      { ...valid, visualAnchor: [{ start: 1, end: 5, offset: 0, rate: 1 }] },
      {
        ...valid,
        visualAnchor: [{ start: 0, end: 1, offset: 0, rate: 2, freezeId: 'f1', sourceTime: 1 }],
      },
    ]) {
      expect(admitQuickEditSourceStyle([], badCandidate)).toBeNull();
    }

    // Duplicate IDs already present in an invalid existing list are rejected.
    const otherValid: QuickEditSourceStyle = {
      id: 'other',
      start: 4,
      end: 6,
      visualAnchor: [{ start: 4, end: 6, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    expect(admitQuickEditSourceStyle([valid, valid], otherValid)).toBeNull();
  });

  it('bounds simultaneous sub-epsilon overlaps to multiplicity 2 independently per source and freeze axis', () => {
    const eps = SOURCE_STYLE_EDGE_EPSILON;
    const withPersistedStyles = (sourceStyles: QuickEditSourceStyle[]) => ({
      ...createQuickEditAdvancedState(),
      sourceStyles,
    });
    const withPersistedContentStyles = (sourceStyles: QuickEditSourceStyle[]) => ({
      ...createQuickEditAdvancedContent(),
      sourceStyles,
    });

    // 1. Within-one-style 3-way sub-epsilon overlap on source axis is rejected everywhere.
    const internalTripleSource = [
      { start: 1, end: 1 + eps, offset: 0, rate: 1 },
      { start: 1 + eps / 4, end: 1 + eps, offset: eps, rate: 1 },
      { start: 1 + eps / 2, end: 1 + eps, offset: eps * 2, rate: 1 },
    ];
    const malformedSingle: QuickEditSourceStyle = {
      id: 'triple-internal',
      start: 0,
      end: eps * 3,
      visualAnchor: internalTripleSource,
      background: { enabled: false },
    };
    expect(hasInternalSourceStyleSpanOverlap(internalTripleSource)).toBe(true);
    expect(
      createQuickEditSourceStyle({
        id: 'triple-internal',
        placement: { start: 0, end: eps * 3, visualAnchor: internalTripleSource },
        appearance: { background: { enabled: false } },
      })
    ).toBeNull();
    expect(quickEditSourceStyleConflicts([], malformedSingle)).toBe(true);
    expect(admitQuickEditSourceStyle([], malformedSingle)).toBeNull();
    expect(hasSourceStyleCollectionOverlap([malformedSingle])).toBe(true);
    expect(loadQuickEditAdvancedState(withPersistedStyles([malformedSingle]))).toBeNull();
    expect(
      loadQuickEditAdvancedContentState(withPersistedContentStyles([malformedSingle]))
    ).toBeNull();

    // 2. Cross-style: 2 adjacent boundaries with sub-epsilon jitter pass, a 3rd overlapping span fails.
    const leftEdge: QuickEditSourceStyle = {
      id: 'left-edge',
      start: 0,
      end: 1 + eps / 2,
      visualAnchor: [{ start: 0, end: 1 + eps / 2, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    const rightEdge: QuickEditSourceStyle = {
      id: 'right-edge',
      start: 1,
      end: 2,
      visualAnchor: [{ start: 1, end: 2, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    const thirdOverlap: QuickEditSourceStyle = {
      id: 'third-overlap',
      start: 1 + eps / 8,
      end: 1 + eps / 4,
      visualAnchor: [{ start: 1 + eps / 8, end: 1 + eps / 4, offset: 0, rate: 1 }],
      background: { enabled: false },
    };
    expect(hasSourceStyleCollectionOverlap([leftEdge, rightEdge])).toBe(false);
    expect(admitQuickEditSourceStyle([leftEdge], rightEdge)).toHaveLength(2);
    expect(loadQuickEditAdvancedState(withPersistedStyles([leftEdge, rightEdge]))).not.toBeNull();
    expect(quickEditSourceStyleConflicts([leftEdge, rightEdge], thirdOverlap)).toBe(true);
    expect(admitQuickEditSourceStyle([leftEdge, rightEdge], thirdOverlap)).toBeNull();
    expect(hasSourceStyleCollectionOverlap([leftEdge, rightEdge, thirdOverlap])).toBe(true);
    expect(
      loadQuickEditAdvancedState(withPersistedStyles([leftEdge, rightEdge, thirdOverlap]))
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState(
        withPersistedContentStyles([leftEdge, rightEdge, thirdOverlap])
      )
    ).toBeNull();

    // 3. One style with a legal 2-way internal jitter + a second style entering that micro-overlap.
    const twoSpanJitter: QuickEditSourceStyle = {
      id: 'two-span-jitter',
      start: 0,
      end: 2 + eps / 2,
      visualAnchor: [
        { start: 0, end: 1 + eps / 2, offset: 0, rate: 1 },
        { start: 1, end: 2, offset: 1 + eps / 2, rate: 1 },
      ],
      background: { enabled: false },
    };
    expect(hasInternalSourceStyleSpanOverlap(twoSpanJitter.visualAnchor)).toBe(false);
    expect(quickEditSourceStylesOverlap(twoSpanJitter, thirdOverlap)).toBe(true);
    expect(quickEditSourceStylesOverlap(thirdOverlap, twoSpanJitter)).toBe(true);
    expect(admitQuickEditSourceStyle([twoSpanJitter], thirdOverlap)).toBeNull();
    expect(admitQuickEditSourceStyle([thirdOverlap], twoSpanJitter)).toBeNull();
    expect(
      loadQuickEditAdvancedState(withPersistedStyles([twoSpanJitter, thirdOverlap]))
    ).toBeNull();

    // 4. Independent per-freeze-ID multiplicity: 2 simultaneous spans on f1 + 2 on f2 pass; 3rd on f1 fails.
    const makeFreezeStyle = (
      id: string,
      freezeId: string,
      start: number,
      end: number
    ): QuickEditSourceStyle => ({
      id,
      start: 4,
      end: 4 + (end - start),
      visualAnchor: [{ start, end, offset: 0, rate: 1, freezeId, sourceTime: 4 }],
      background: { enabled: false },
    });
    const f1A = makeFreezeStyle('f1-a', 'f1', 0, eps / 2);
    const f1B = makeFreezeStyle('f1-b', 'f1', eps / 4, 1);
    const f2A = makeFreezeStyle('f2-a', 'f2', 0, eps / 2);
    const f2B = makeFreezeStyle('f2-b', 'f2', eps / 4, 1);
    const f1Third = makeFreezeStyle('f1-third', 'f1', eps / 4, eps / 2);
    const f1Disjoint = makeFreezeStyle('f1-disjoint', 'f1', 1, 1 + eps / 2);

    const validFreezes = [f1A, f1B, f2A, f2B];
    expect(hasSourceStyleCollectionOverlap(validFreezes)).toBe(false);
    expect(loadQuickEditAdvancedState(withPersistedStyles(validFreezes))).not.toBeNull();
    expect(admitQuickEditSourceStyle(validFreezes, f1Disjoint)).toHaveLength(5);
    expect(quickEditSourceStyleConflicts(validFreezes, f1Third)).toBe(true);
    expect(admitQuickEditSourceStyle(validFreezes, f1Third)).toBeNull();
    expect(hasSourceStyleCollectionOverlap([...validFreezes, f1Third])).toBe(true);
    expect(loadQuickEditAdvancedState(withPersistedStyles([...validFreezes, f1Third]))).toBeNull();

    // Internal 3-way overlap on a freeze axis inside one style is rejected even against source-only styles.
    const malformedFreezeInternal: QuickEditSourceStyle = {
      id: 'malformed-freeze-internal',
      start: 4,
      end: 4 + eps * 3,
      visualAnchor: [
        { start: 0, end: eps, offset: 0, rate: 1, freezeId: 'f-only', sourceTime: 4 },
        { start: eps / 4, end: eps, offset: eps, rate: 1, freezeId: 'f-only', sourceTime: 4 },
        { start: eps / 2, end: eps, offset: eps * 2, rate: 1, freezeId: 'f-only', sourceTime: 4 },
      ],
      background: { enabled: false },
    };
    expect(hasInternalSourceStyleSpanOverlap(malformedFreezeInternal.visualAnchor)).toBe(true);
    expect(quickEditSourceStyleConflicts([leftEdge], malformedFreezeInternal)).toBe(true);
    expect(admitQuickEditSourceStyle([leftEdge], malformedFreezeInternal)).toBeNull();
    expect(
      loadQuickEditAdvancedState(withPersistedStyles([leftEdge, malformedFreezeInternal]))
    ).toBeNull();
  });
});

describe('source-style projection across cut, speed, and freeze', () => {
  it('hides cut portions without mutating anchors and restores appearance when cut is removed', () => {
    const uncut = buildReviewTimeMap(10, []);
    const display = createReviewDisplayMap(10, []);
    const style = createQuickEditSourceStyle({
      id: 'across-cut',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, display),
      appearance: { background: solid('#224466ff'), windowHeader: macHeader },
    })!;
    const snapshot = structuredClone(style);

    const cutSegments = buildReviewTimeMap(10, [cut('c1', 3, 5)]);
    const cutSlices = projectQuickEditSourceStyles([style], cutSegments);
    expect(
      cutSlices.map(({ start, end, sourceStart, sourceEnd }) => ({
        start,
        end,
        sourceStart,
        sourceEnd,
      }))
    ).toEqual([
      { start: 2, end: 3, sourceStart: 2, sourceEnd: 3 },
      { start: 3, end: 4, sourceStart: 5, sourceEnd: 6 },
    ]);
    // Style wholly hidden by cut projects to empty, then returns when cut is removed.
    const hiddenOnly = createQuickEditSourceStyle({
      id: 'under-cut',
      placement: anchorReviewVisualDisplay({ start: 3.25, end: 4.75 }, display),
      appearance: { background: solid('#990000ff') },
    })!;
    expect(projectQuickEditSourceStyles([hiddenOnly], cutSegments)).toEqual([]);
    expect(projectQuickEditSourceStyles([hiddenOnly], uncut)).toMatchObject([
      { styleId: 'under-cut', start: 3.25, end: 4.75, sourceStart: 3.25, sourceEnd: 4.75 },
    ]);

    expect(projectQuickEditSourceStyles([style], uncut)).toMatchObject([
      { styleId: 'across-cut', start: 2, end: 6, sourceStart: 2, sourceEnd: 6 },
    ]);
    expect(style).toEqual(snapshot);
  });

  it('projects exact source and result edges across speed edits without changing the time map', () => {
    const display = createReviewDisplayMap(10, []);
    const left = createQuickEditSourceStyle({
      id: 'left',
      placement: anchorReviewVisualDisplay({ start: 1, end: 4 }, display),
      appearance: { background: solid('#101010ff') },
    })!;
    const right = createQuickEditSourceStyle({
      id: 'right',
      placement: anchorReviewVisualDisplay({ start: 4, end: 7 }, display),
      appearance: { background: solid('#202020ff') },
    })!;
    const segments = buildReviewTimeMap(10, [speed('s1', 2, 6, 2)]);
    const segmentsBefore = structuredClone(segments);
    const slices = projectQuickEditSourceStyles([left, right], segments);

    // [1,2) -> [1,2), [2,4) @ 2x -> [2,3), [4,6) @ 2x -> [3,4), [6,7) -> [4,5)
    expect(slices.map(({ styleId, start, end }) => ({ styleId, start, end }))).toEqual([
      { styleId: 'left', start: 1, end: 2 },
      { styleId: 'left', start: 2, end: 3 },
      { styleId: 'right', start: 3, end: 4 },
      { styleId: 'right', start: 4, end: 5 },
    ]);
    expect(resolveQuickEditSourceStyleSliceAtTime(slices, 1)?.styleId).toBe('left');
    expect(resolveQuickEditSourceStyleSliceAtTime(slices, 3)?.styleId).toBe('right');
    expect(resolveQuickEditSourceStyleSliceAtTime(slices, 5)).toBeNull();
    expect(segments).toEqual(segmentsBefore);
  });

  it('continues covering spans into new freezes; explicit freeze anchors take priority', () => {
    const baseDisplay = createReviewDisplayMap(10, []);
    const spanning = createQuickEditSourceStyle({
      id: 'spanning',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, baseDisplay),
      appearance: { background: solid('#1111ffff') },
    })!;

    // Insert a freeze at source 4 (duration 2) after the style was authored.
    const freezeEdit = freeze('f1', 4, 2);
    const withFreeze = buildReviewTimeMap(10, [freezeEdit]);
    const continuous = projectQuickEditSourceStyles([spanning], withFreeze);
    expect(
      continuous.map(({ styleId, start, end, freezeId, continuity }) => ({
        styleId,
        start,
        end,
        freezeId,
        continuity,
      }))
    ).toEqual([
      { styleId: 'spanning', start: 2, end: 4, freezeId: undefined, continuity: false },
      { styleId: 'spanning', start: 4, end: 6, freezeId: 'f1', continuity: true },
      { styleId: 'spanning', start: 6, end: 8, freezeId: undefined, continuity: false },
    ]);

    // Add an explicit style anchored inside freeze f1 at offsets [0.5, 1.5) (display [4.5, 5.5)).
    const freezeDisplay = createReviewDisplayMap(10, [freezeEdit]);
    const targeted = createQuickEditSourceStyle({
      id: 'targeted-freeze',
      placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, freezeDisplay),
      appearance: { background: solid('#ff1111ff') },
    })!;
    expect(quickEditSourceStylesOverlap(spanning, targeted)).toBe(false);

    const combined = projectQuickEditSourceStyles([spanning, targeted], withFreeze);
    expect(
      combined.map(({ styleId, start, end, freezeId, continuity }) => ({
        styleId,
        start,
        end,
        freezeId,
        continuity,
      }))
    ).toEqual([
      { styleId: 'spanning', start: 2, end: 4, freezeId: undefined, continuity: false },
      { styleId: 'spanning', start: 4, end: 4.5, freezeId: 'f1', continuity: true },
      { styleId: 'targeted-freeze', start: 4.5, end: 5.5, freezeId: 'f1', continuity: false },
      { styleId: 'spanning', start: 5.5, end: 6, freezeId: 'f1', continuity: true },
      { styleId: 'spanning', start: 6, end: 8, freezeId: undefined, continuity: false },
    ]);
    expect(resolveQuickEditSourceStyleSliceAtTime(combined, 4.25)?.styleId).toBe('spanning');
    expect(resolveQuickEditSourceStyleSliceAtTime(combined, 4.5)?.styleId).toBe('targeted-freeze');
    expect(resolveQuickEditSourceStyleSliceAtTime(combined, 5.5)?.styleId).toBe('spanning');

    // Boundary determinism: exact start/end at freeze 4 leaves the hold unstyled; [4, 6) resumes at 6.
    const baseAppearance = { background: solid('#000000ff') };
    const beforeBoundary = createQuickEditSourceStyle({
      id: 'before',
      placement: anchorReviewVisualDisplay({ start: 2, end: 4 }, baseDisplay),
      appearance: { background: solid('#111111ff') },
    })!;
    const afterBoundary = createQuickEditSourceStyle({
      id: 'after',
      placement: anchorReviewVisualDisplay({ start: 4, end: 6 }, baseDisplay),
      appearance: { background: solid('#222222ff') },
    })!;
    expect(quickEditSourceStyleInheritsFreeze(beforeBoundary, 'f1', 4)).toBe(false);
    expect(quickEditSourceStyleInheritsFreeze(afterBoundary, 'f1', 4)).toBe(false);
    const boundarySlices = projectQuickEditSourceStyles(
      [beforeBoundary, afterBoundary],
      withFreeze
    );
    expect(resolveQuickEditSourceStyleSliceAtTime(boundarySlices, 4)).toBeNull();
    expect(resolveQuickEditSourceStyleSliceAtTime(boundarySlices, 5.5)).toBeNull();
    expect(resolveQuickEditSourceAppearanceAtTime(baseAppearance, boundarySlices, 4)).toEqual(
      baseAppearance
    );
    expect(resolveQuickEditSourceStyleSliceAtTime(boundarySlices, 6)).toMatchObject({
      styleId: 'after',
      start: 6,
      end: 8,
      sourceStart: 4,
      sourceEnd: 6,
      continuity: false,
    });
    expect(resolveQuickEditSourceAppearanceAtTime(baseAppearance, boundarySlices, 6)).toEqual({
      background: afterBoundary.background,
    });

    // Split anchors adjacent at freeze source 4 due to speed preserve continuity across f1.
    const speedEdit = speed('s1', 0, 4, 2);
    const speedDisplay = createReviewDisplayMap(10, [speedEdit]);
    const splitAtRate = createQuickEditSourceStyle({
      id: 'split-rate',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, speedDisplay),
      appearance: { background: solid('#334455ff') },
    })!;
    expect(splitAtRate.visualAnchor).toHaveLength(2);
    expect(quickEditSourceStyleInheritsFreeze(splitAtRate, 'f1', 4)).toBe(true);
    const splitSlices = projectQuickEditSourceStyles(
      [splitAtRate],
      buildReviewTimeMap(10, [speedEdit, freezeEdit])
    );
    expect(
      splitSlices.map(({ styleId, start, end, freezeId, continuity }) => ({
        styleId,
        start,
        end,
        freezeId,
        continuity,
      }))
    ).toEqual([
      { styleId: 'split-rate', start: 1, end: 2, freezeId: undefined, continuity: false },
      { styleId: 'split-rate', start: 2, end: 4, freezeId: 'f1', continuity: true },
      { styleId: 'split-rate', start: 4, end: 6, freezeId: undefined, continuity: false },
    ]);
    expect(resolveQuickEditSourceStyleSliceAtTime(splitSlices, 2)).toMatchObject({
      styleId: 'split-rate',
      freezeId: 'f1',
      continuity: true,
    });
    expect(resolveQuickEditSourceStyleSliceAtTime(splitSlices, 4)).toMatchObject({
      styleId: 'split-rate',
      start: 4,
      sourceStart: 4,
      continuity: false,
    });

    // Removing the freeze-only style restores the spanning style across the whole freeze.
    const restored = projectQuickEditSourceStyles([spanning], withFreeze);
    expect(resolveQuickEditSourceStyleSliceAtTime(restored, 5)?.styleId).toBe('spanning');
    expect(resolveQuickEditSourceStyleSliceAtTime(restored, 5)?.continuity).toBe(true);

    // Style intentionally starting inside an existing freeze does not backfill its missing offsets.
    const startsMidFreeze = createQuickEditSourceStyle({
      id: 'starts-mid-freeze',
      placement: anchorReviewVisualDisplay({ start: 4.5, end: 7 }, freezeDisplay),
      appearance: { background: solid('#00ff88ff') },
    })!;
    const midFreezeSlices = projectQuickEditSourceStyles([startsMidFreeze], withFreeze);
    expect(resolveQuickEditSourceStyleSliceAtTime(midFreezeSlices, 4.25)).toBeNull();
    expect(resolveQuickEditSourceStyleSliceAtTime(midFreezeSlices, 4.5)).toMatchObject({
      styleId: 'starts-mid-freeze',
      freezeId: 'f1',
      continuity: false,
    });
    expect(
      midFreezeSlices.map(({ start, end, sourceStart, sourceEnd }) => ({
        start,
        end,
        sourceStart,
        sourceEnd,
      }))
    ).toEqual(
      projectReviewVisualAnchor(startsMidFreeze.visualAnchor, withFreeze).map(
        ({ start, end, sourceStart, sourceEnd }) => ({ start, end, sourceStart, sourceEnd })
      )
    );
  });

  it('resolves admitted sub-epsilon micro-overlaps deterministically regardless of input order', () => {
    const jitter = SOURCE_STYLE_EDGE_EPSILON / 2;
    const styleA: QuickEditSourceStyle = {
      id: 'style-a',
      start: 1,
      end: 4,
      visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
      background: solid('#111111ff'),
    };
    const styleB: QuickEditSourceStyle = {
      id: 'style-b',
      start: 4 - jitter,
      end: 6,
      visualAnchor: [{ start: 4 - jitter, end: 6, offset: 0, rate: 1 }],
      background: solid('#222222ff'),
    };
    expect(quickEditSourceStylesOverlap(styleA, styleB)).toBe(false);

    const segments = buildReviewTimeMap(10, []);
    const forward = projectQuickEditSourceStyles([styleA, styleB], segments);
    const reversed = projectQuickEditSourceStyles([styleB, styleA], segments);
    expect(reversed.map(({ styleId, start, end }) => ({ styleId, start, end }))).toEqual(
      forward.map(({ styleId, start, end }) => ({ styleId, start, end }))
    );

    const probe = 4 - jitter / 2;
    expect(resolveQuickEditSourceStyleSliceAtTime(forward, probe)?.styleId).toBe('style-a');
    expect(resolveQuickEditSourceStyleSliceAtTime(reversed, probe)?.styleId).toBe('style-a');
    expect(resolveQuickEditSourceStyleSliceAtTime(forward, 4)?.styleId).toBe('style-b');
    expect(resolveQuickEditSourceStyleSliceAtTime(reversed, 4)?.styleId).toBe('style-b');
  });

  it('matches reference all-pairs projection on mixed cuts, rates, tiny intervals, and repeated freezes', () => {
    const eps = SOURCE_STYLE_EDGE_EPSILON;
    const compareIds = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

    const projectReference = (
      styles: readonly QuickEditSourceStyle[],
      segments: readonly ReviewTimeSegment[]
    ) => {
      const raw: {
        styleId: string;
        start: number;
        end: number;
        sourceStart: number;
        sourceEnd: number;
        freezeId?: string;
        continuity: boolean;
      }[] = [];

      for (const segment of segments) {
        if (segment.kind === 'cut') continue;
        if (segment.kind === 'freeze') {
          if (!segment.freezeId || segment.resultEnd <= segment.resultStart) continue;
          const duration = segment.resultEnd - segment.resultStart;
          const covered: { start: number; end: number }[] = [];
          for (const style of styles) {
            for (const slice of projectReviewVisualAnchor(style.visualAnchor, [segment])) {
              covered.push({
                start: slice.start - segment.resultStart,
                end: slice.end - segment.resultStart,
              });
              raw.push({
                styleId: style.id,
                start: slice.start,
                end: slice.end,
                sourceStart: slice.sourceStart,
                sourceEnd: slice.sourceEnd,
                freezeId: segment.freezeId,
                continuity: false,
              });
            }
          }
          let continuityStyle: QuickEditSourceStyle | undefined;
          for (const style of styles) {
            if (!quickEditSourceStyleInheritsFreeze(style, segment.freezeId, segment.sourceStart)) {
              continue;
            }
            if (!continuityStyle || compareIds(style.id, continuityStyle.id) < 0) {
              continuityStyle = style;
            }
          }
          if (continuityStyle) {
            const sorted = [...covered].sort((a, b) => a.start - b.start || a.end - b.end);
            let cursor = 0;
            for (const interval of sorted) {
              if (interval.start - cursor > eps) {
                raw.push({
                  styleId: continuityStyle.id,
                  start: segment.resultStart + cursor,
                  end: segment.resultStart + interval.start,
                  sourceStart: segment.sourceStart,
                  sourceEnd: segment.sourceEnd,
                  freezeId: segment.freezeId,
                  continuity: true,
                });
              }
              if (interval.end > cursor) cursor = interval.end;
            }
            if (duration - cursor > eps) {
              raw.push({
                styleId: continuityStyle.id,
                start: segment.resultStart + cursor,
                end: segment.resultStart + duration,
                sourceStart: segment.sourceStart,
                sourceEnd: segment.sourceEnd,
                freezeId: segment.freezeId,
                continuity: true,
              });
            }
          }
        } else {
          for (const style of styles) {
            for (const slice of projectReviewVisualAnchor(style.visualAnchor, [segment])) {
              raw.push({
                styleId: style.id,
                start: slice.start,
                end: slice.end,
                sourceStart: slice.sourceStart,
                sourceEnd: slice.sourceEnd,
                continuity: false,
              });
            }
          }
        }
      }

      raw.sort((a, b) => a.start - b.start || a.end - b.end || compareIds(a.styleId, b.styleId));
      const counts = new Map<string, number>();
      return raw.map((slice) => {
        const index = counts.get(slice.styleId) ?? 0;
        counts.set(slice.styleId, index + 1);
        return {
          ...slice,
          id: index === 0 ? slice.styleId : `${slice.styleId}:slice:${index}`,
        };
      });
    };

    const styles: QuickEditSourceStyle[] = [
      {
        id: 'span-across',
        start: 1,
        end: 7,
        visualAnchor: [
          { start: 1, end: 4, offset: 0, rate: 1 },
          { start: 4, end: 7, offset: 3, rate: 1 },
        ],
        background: solid('#112233ff'),
      },
      {
        id: 'explicit-f1',
        start: 3.5,
        end: 4.5,
        visualAnchor: [{ start: 0.5, end: 1.5, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 4 }],
        background: solid('#223344ff'),
      },
      {
        id: 'explicit-and-source',
        start: 8,
        end: 12.5,
        visualAnchor: [
          { start: 8, end: 10, offset: 0, rate: 1 },
          { start: 0.25, end: 0.75, offset: 2, rate: 1, freezeId: 'f3', sourceTime: 10 },
          { start: 10, end: 12, offset: 2.5, rate: 1 },
        ],
        background: solid('#334455ff'),
      },
      {
        id: 'tiny-left',
        start: 13,
        end: 13 + eps / 2,
        visualAnchor: [{ start: 13, end: 13 + eps / 2, offset: 0, rate: 1 }],
        background: solid('#445566ff'),
      },
      {
        id: 'micro-overlap-right',
        start: 13 + eps / 4,
        end: 15,
        visualAnchor: [{ start: 13 + eps / 4, end: 15, offset: 0, rate: 1 }],
        background: solid('#556677ff'),
      },
      {
        id: 'boundary-start',
        start: 15,
        end: 17,
        visualAnchor: [{ start: 15, end: 17, offset: 0, rate: 1 }],
        background: solid('#667788ff'),
      },
    ];
    expect(hasSourceStyleCollectionOverlap(styles)).toBe(false);

    const segments: ReviewTimeSegment[] = [
      { kind: 'keep', sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2, rate: 1 },
      { kind: 'speed', sourceStart: 2, sourceEnd: 4, resultStart: 2, resultEnd: 3, rate: 2 },
      {
        kind: 'freeze',
        freezeId: 'f1',
        sourceStart: 4,
        sourceEnd: 4,
        resultStart: 3,
        resultEnd: 5,
        rate: 0,
      },
      {
        kind: 'freeze',
        freezeId: 'f2',
        sourceStart: 4,
        sourceEnd: 4,
        resultStart: 5,
        resultEnd: 6,
        rate: 0,
      },
      { kind: 'keep', sourceStart: 4, sourceEnd: 6, resultStart: 6, resultEnd: 8, rate: 1 },
      { kind: 'cut', sourceStart: 6, sourceEnd: 8, resultStart: 8, resultEnd: 8, rate: 1 },
      {
        kind: 'freeze',
        freezeId: 'f1',
        sourceStart: 4,
        sourceEnd: 4,
        resultStart: 8,
        resultEnd: 9,
        rate: 0,
      },
      { kind: 'speed', sourceStart: 8, sourceEnd: 10, resultStart: 9, resultEnd: 13, rate: 0.5 },
      {
        kind: 'freeze',
        freezeId: 'f3',
        sourceStart: 10,
        sourceEnd: 10,
        resultStart: 13,
        resultEnd: 15,
        rate: 0,
      },
      { kind: 'keep', sourceStart: 10, sourceEnd: 15, resultStart: 15, resultEnd: 20, rate: 1 },
      {
        kind: 'freeze',
        freezeId: 'f4',
        sourceStart: 15,
        sourceEnd: 15,
        resultStart: 20,
        resultEnd: 21,
        rate: 0,
      },
      { kind: 'keep', sourceStart: 15, sourceEnd: 18, resultStart: 21, resultEnd: 24, rate: 1 },
    ];

    const stylesSnapshot = structuredClone(styles);
    const segmentsSnapshot = structuredClone(segments);
    const expected = projectReference(styles, segments);

    const normalize = (slices: ReturnType<typeof projectQuickEditSourceStyles>) =>
      slices.map(({ id, styleId, start, end, sourceStart, sourceEnd, freezeId, continuity }) => ({
        id,
        styleId,
        start,
        end,
        sourceStart,
        sourceEnd,
        ...(freezeId !== undefined ? { freezeId } : {}),
        continuity,
      }));

    expect(normalize(projectQuickEditSourceStyles(styles, segments))).toEqual(expected);
    expect(normalize(projectQuickEditSourceStyles([...styles].reverse(), segments))).toEqual(
      expected
    );

    // Repeated f1 at result [8, 9) clips explicit-f1 to [8.5, 9) and keeps continuity on [8, 8.5).
    const projected = projectQuickEditSourceStyles(styles, segments);
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 8.25)).toMatchObject({
      styleId: 'span-across',
      freezeId: 'f1',
      continuity: true,
      start: 8,
      end: 8.5,
    });
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 8.75)).toMatchObject({
      styleId: 'explicit-f1',
      freezeId: 'f1',
      continuity: false,
      start: 8.5,
      end: 9,
    });
    // f2 shares sourceTime 4 with f1 without explicit overrides, so span-across covers [5, 6).
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 5.5)).toMatchObject({
      styleId: 'span-across',
      freezeId: 'f2',
      continuity: true,
      start: 5,
      end: 6,
    });
    // f3 has an explicit anchor on explicit-and-source, so uncovered offsets remain base.
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 13.1)).toBeNull();
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 13.5)).toMatchObject({
      styleId: 'explicit-and-source',
      freezeId: 'f3',
      continuity: false,
    });
    // f4 sits on an exact boundary between micro-overlap-right and boundary-start.
    expect(resolveQuickEditSourceStyleSliceAtTime(projected, 20.5)).toBeNull();

    // Durable inputs remain unmutated.
    expect(styles).toEqual(stylesSnapshot);
    expect(segments).toEqual(segmentsSnapshot);
  });

  it('bounds projection work to linear/log-linear accesses on large disjoint spans and repeated freezes', () => {
    const createCountedProxy = <T extends object>(target: T, onRead: () => void): T =>
      new Proxy(target, {
        get(obj, prop, receiver) {
          onRead();
          return Reflect.get(obj, prop, receiver);
        },
      });

    // Case 1: Large disjoint source spans + disjoint and repeated freezes.
    const styleCount = 256;
    const sourceSpansPerStyle = 6;
    const rawStyles: QuickEditSourceStyle[] = [];
    for (let i = 0; i < styleCount; i += 1) {
      const visualAnchor: QuickEditSourceStyle['visualAnchor'] = [];
      let offset = 0;
      for (let k = 0; k < sourceSpansPerStyle; k += 1) {
        const slot = (k * styleCount + i) * 4;
        visualAnchor.push({ start: slot, end: slot + 2, offset, rate: 1 });
        offset += 2;
      }
      // Explicit anchor on one disjoint freeze and one shared repeated freeze.
      visualAnchor.push({
        start: 0.25,
        end: 0.75,
        offset,
        rate: 1,
        freezeId: `f-disjoint-${i}`,
        sourceTime: i * 4 + 1,
      });
      offset += 0.5;
      visualAnchor.push({
        start: 10 + i * 2,
        end: 11 + i * 2,
        offset,
        rate: 1,
        freezeId: 'f-shared',
        sourceTime: 1,
      });
      offset += 1;
      rawStyles.push({
        id: `style-${String(i).padStart(3, '0')}`,
        start: 0,
        end: offset,
        visualAnchor,
        background: { enabled: false },
      });
    }
    expect(hasSourceStyleCollectionOverlap(rawStyles)).toBe(false);

    const rawSegments: ReviewTimeSegment[] = [];
    let resultCursor = 0;
    // 1024 disjoint source segments (keep/speed/cut) covering [0, 4096).
    for (let s = 0; s < 1024; s += 1) {
      const sourceStart = s * 4;
      const sourceEnd = sourceStart + 4;
      if (s % 8 === 7) {
        rawSegments.push({
          kind: 'cut',
          sourceStart,
          sourceEnd,
          resultStart: resultCursor,
          resultEnd: resultCursor,
          rate: 1,
        });
      } else {
        const rate = s % 4 === 1 ? 2 : 1;
        const duration = (sourceEnd - sourceStart) / rate;
        rawSegments.push({
          kind: rate === 1 ? 'keep' : 'speed',
          sourceStart,
          sourceEnd,
          resultStart: resultCursor,
          resultEnd: resultCursor + duration,
          rate,
        });
        resultCursor += duration;
      }
    }
    // 256 disjoint freeze segments at interior source coordinates of styles 0..255.
    for (let f = 0; f < styleCount; f += 1) {
      const duration = 1;
      rawSegments.push({
        kind: 'freeze',
        freezeId: `f-disjoint-${f}`,
        sourceStart: f * 4 + 1,
        sourceEnd: f * 4 + 1,
        resultStart: resultCursor,
        resultEnd: resultCursor + duration,
        rate: 0,
      });
      resultCursor += duration;
    }
    // 256 repeated freeze segments with duration 1 on f-shared (out-of-range of explicit offsets >= 10).
    for (let r = 0; r < 256; r += 1) {
      const duration = 1;
      rawSegments.push({
        kind: 'freeze',
        freezeId: 'f-shared',
        sourceStart: 1,
        sourceEnd: 1,
        resultStart: resultCursor,
        resultEnd: resultCursor + duration,
        rate: 0,
      });
      resultCursor += duration;
    }

    let styleAccesses = 0;
    let spanAccesses = 0;
    let segmentAccesses = 0;
    let totalSpans = 0;

    const proxiedStyles = rawStyles.map((style) => {
      const proxiedAnchor = style.visualAnchor.map((span) => {
        totalSpans += 1;
        return createCountedProxy(span, () => {
          spanAccesses += 1;
        });
      });
      return createCountedProxy({ ...style, visualAnchor: proxiedAnchor }, () => {
        styleAccesses += 1;
      });
    });
    const proxiedSegments = rawSegments.map((segment) =>
      createCountedProxy(segment, () => {
        segmentAccesses += 1;
      })
    );

    const slices = projectQuickEditSourceStyles(proxiedStyles, proxiedSegments);

    // Every non-cut segment in [0, 4096) contains at most one source span (7/8 of 1024 = 896 slices),
    // each disjoint freeze emits 1 explicit slice (256 slices; owner has explicit anchor so no continuity),
    // and each repeated f-shared freeze (256) has no continuity because style-000 explicitly anchors f-shared.
    expect(slices.length).toBe(896 + 256);
    for (let i = 1; i < slices.length; i += 1) {
      expect(slices[i]!.start).toBeGreaterThanOrEqual(slices[i - 1]!.start);
    }

    // All-pairs projection would perform > 3,000,000 span-segment checks plus > 1,000,000 continuity checks.
    expect(spanAccesses).toBeLessThanOrEqual(totalSpans * 6);
    expect(segmentAccesses).toBeLessThanOrEqual(rawSegments.length * 10);
    expect(styleAccesses).toBeLessThanOrEqual(rawStyles.length * 8);

    // Case 2: Repeated freezes with continuity inheritance and many out-of-range explicit spans.
    const spanningStyle: QuickEditSourceStyle = {
      id: 'spanning-continuity',
      start: 0,
      end: 100,
      visualAnchor: [{ start: 0, end: 100, offset: 0, rate: 1 }],
      background: solid('#112233ff'),
    };
    const outOfRangeExplicitStyles: QuickEditSourceStyle[] = Array.from(
      { length: 256 },
      (_, i) => ({
        id: `explicit-far-${String(i).padStart(3, '0')}`,
        start: 0,
        end: 2,
        visualAnchor: [
          {
            start: 10 + i * 2,
            end: 11 + i * 2,
            offset: 0,
            rate: 1,
            freezeId: 'f-rep',
            sourceTime: 50,
          },
          {
            start: 600 + i * 2,
            end: 601 + i * 2,
            offset: 1,
            rate: 1,
            freezeId: 'f-rep',
            sourceTime: 50,
          },
        ],
        background: { enabled: false },
      })
    );
    const repeatStyles = [spanningStyle, ...outOfRangeExplicitStyles];
    expect(hasSourceStyleCollectionOverlap(repeatStyles)).toBe(false);

    const repeatSegments: ReviewTimeSegment[] = Array.from({ length: 500 }, (_, i) => ({
      kind: 'freeze',
      freezeId: 'f-rep',
      sourceStart: 50,
      sourceEnd: 50,
      resultStart: i,
      resultEnd: i + 1,
      rate: 0,
    }));

    let repeatSpanAccesses = 0;
    let repeatSegmentAccesses = 0;
    let repeatTotalSpans = 0;
    const proxiedRepeatStyles = repeatStyles.map((style) => ({
      ...style,
      visualAnchor: style.visualAnchor.map((span) => {
        repeatTotalSpans += 1;
        return createCountedProxy(span, () => {
          repeatSpanAccesses += 1;
        });
      }),
    }));
    const proxiedRepeatSegments = repeatSegments.map((segment) =>
      createCountedProxy(segment, () => {
        repeatSegmentAccesses += 1;
      })
    );

    const repeatSlices = projectQuickEditSourceStyles(proxiedRepeatStyles, proxiedRepeatSegments);
    expect(repeatSlices).toHaveLength(500);
    expect(repeatSlices[0]).toMatchObject({
      styleId: 'spanning-continuity',
      freezeId: 'f-rep',
      continuity: true,
      start: 0,
      end: 1,
    });
    expect(repeatSlices[499]).toMatchObject({
      styleId: 'spanning-continuity',
      freezeId: 'f-rep',
      continuity: true,
      start: 499,
      end: 500,
    });
    expect(repeatSpanAccesses).toBeLessThanOrEqual(repeatTotalSpans * 6);
    expect(repeatSegmentAccesses).toBeLessThanOrEqual(repeatSegments.length * 10);
  });

  it('bounds Style slices on dense edits and refuses stacked archive spans', () => {
    const eps = SOURCE_STYLE_EDGE_EPSILON / 2;
    const speedEditCount = 60;
    const step = eps / (speedEditCount * 2);
    const denseEdits: ReviewEdit[] = Array.from({ length: speedEditCount }, (_, index) => {
      const start = 1 + index * 2 * step;
      const end = 1 + (index * 2 + 1) * step;
      return speed(`dense-s-${index}`, start, end, 2);
    });
    const segments = buildReviewTimeMap(10, denseEdits);
    const sourceSegmentCount = segments.filter((segment) => segment.kind !== 'cut').length;
    expect(sourceSegmentCount).toBe(speedEditCount * 2 + 1);

    // 1. Adversarial stack of 64 coincident sub-epsilon styles inside [1, 1 + eps) is refused.
    const stackedStyles: QuickEditSourceStyle[] = Array.from({ length: 64 }, (_, index) => ({
      id: `stacked-${String(index).padStart(3, '0')}`,
      start: 1,
      end: 1 + eps,
      visualAnchor: [{ start: 1, end: 1 + eps, offset: 0, rate: 1 }],
      background: { enabled: false },
    }));
    expect(
      loadQuickEditAdvancedState({
        ...createQuickEditAdvancedState(),
        sourceStyles: stackedStyles,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...createQuickEditAdvancedContent(),
        sourceStyles: stackedStyles,
      })
    ).toBeNull();
    expect(admitQuickEditSourceStyle(stackedStyles.slice(0, 2), stackedStyles[2]!)).toBeNull();

    // 2. Legal 2-span micro-overlap around a shared boundary is admitted and produces bounded output.
    const twoSpanStyles: QuickEditSourceStyle[] = [
      {
        id: 'style-a',
        start: 0.5,
        end: 1 + eps,
        visualAnchor: [{ start: 0.5, end: 1 + eps, offset: 0, rate: 1 }],
        background: solid('#111111ff'),
      },
      {
        id: 'style-b',
        start: 1,
        end: 2,
        visualAnchor: [{ start: 1, end: 2, offset: 0, rate: 1 }],
        background: solid('#222222ff'),
      },
    ];
    const parsedTwoSpan = loadQuickEditAdvancedState({
      ...createQuickEditAdvancedState(),
      sourceStyles: twoSpanStyles,
    });
    expect(parsedTwoSpan?.sourceStyles).toHaveLength(2);
    expect(admitQuickEditSourceStyle([twoSpanStyles[0]!], twoSpanStyles[1]!)).toHaveLength(2);

    const projectedForward = projectQuickEditSourceStyles(parsedTwoSpan!.sourceStyles, segments);
    const projectedReversed = projectQuickEditSourceStyles(
      [...parsedTwoSpan!.sourceStyles!].reverse(),
      segments
    );
    expect(projectedForward.length).toBeLessThanOrEqual(2 + 2 * sourceSegmentCount);
    expect(projectedReversed.map(({ styleId, start, end }) => ({ styleId, start, end }))).toEqual(
      projectedForward.map(({ styleId, start, end }) => ({ styleId, start, end }))
    );
    // Deterministic tie selection inside the micro-overlap and right after style-a ends.
    const overlapProbe =
      segments[1]!.resultStart + (segments[1]!.resultEnd - segments[1]!.resultStart) / 2;
    expect(resolveQuickEditSourceStyleSliceAtTime(projectedForward, overlapProbe)?.styleId).toBe(
      'style-a'
    );
    expect(resolveQuickEditSourceStyleSliceAtTime(projectedReversed, overlapProbe)?.styleId).toBe(
      'style-a'
    );
    const afterMicroOverlap = segments.at(-1)!.resultStart + 0.25;
    expect(
      resolveQuickEditSourceStyleSliceAtTime(projectedForward, afterMicroOverlap)?.styleId
    ).toBe('style-b');

    // 3. Many disjoint exact-adjacent tiny sub-epsilon styles remain admitted with bounded output.
    const disjointTinyCount = 64;
    const tinyStep = eps / disjointTinyCount;
    const disjointTinyStyles: QuickEditSourceStyle[] = Array.from(
      { length: disjointTinyCount },
      (_, index) => {
        const start = 1 + index * tinyStep;
        const end = 1 + (index + 1) * tinyStep;
        return {
          id: `tiny-disjoint-${String(index).padStart(3, '0')}`,
          start,
          end,
          visualAnchor: [{ start, end, offset: 0, rate: 1 }],
          background: { enabled: false },
        };
      }
    );
    const parsedDisjointTiny = loadQuickEditAdvancedState({
      ...createQuickEditAdvancedState(),
      sourceStyles: disjointTinyStyles,
    });
    expect(parsedDisjointTiny?.sourceStyles).toHaveLength(disjointTinyCount);

    const projectedTiny = projectQuickEditSourceStyles(parsedDisjointTiny!.sourceStyles, segments);
    expect(projectedTiny.length).toBeGreaterThanOrEqual(disjointTinyCount);
    expect(projectedTiny.length).toBeLessThanOrEqual(disjointTinyCount + sourceSegmentCount);
  });
});

describe('source-style independent inheritance, live base projection, and template preservation', () => {
  it('tracks live base edits independently per family while keeping custom Off and legacy overrides isolated', () => {
    const display = createReviewDisplayMap(12, []);
    const segments = buildReviewTimeMap(12, []);
    const initialBg = solid('#112233ff');
    const updatedBg = solid('#445566ff');
    const customBg = solid('#aa1122ff');
    const initialHeader: QuickEditWindowHeader = macHeader;
    const updatedHeader: QuickEditWindowHeader = { ...macHeader, title: 'Updated' };
    const initialFilters = blurFilters();
    const updatedFilters = {
      version: 1 as const,
      filters: [createSourceImageFilter('sepia', 'sepia')],
    };

    const allInherit = createQuickEditSourceStyle({
      id: 'all-inherit',
      placement: anchorReviewVisualDisplay({ start: 0, end: 2 }, display),
      inherit: { background: true, windowHeader: true, sourceFilters: true },
    })!;
    const bgInheritOnly = createQuickEditSourceStyle({
      id: 'bg-inherit-custom-off',
      placement: anchorReviewVisualDisplay({ start: 2, end: 4 }, display),
      inherit: { background: true },
    })!;
    const headerInheritOnly = createQuickEditSourceStyle({
      id: 'header-inherit-only',
      placement: anchorReviewVisualDisplay({ start: 4, end: 6 }, display),
      inherit: { windowHeader: true },
      appearance: { background: customBg },
    })!;
    const filtersInheritOnly = createQuickEditSourceStyle({
      id: 'filters-inherit-only',
      placement: anchorReviewVisualDisplay({ start: 6, end: 8 }, display),
      inherit: { sourceFilters: true },
      appearance: { background: { enabled: false } },
    })!;
    const legacyFullOverride = createQuickEditSourceStyle({
      id: 'legacy-override',
      placement: anchorReviewVisualDisplay({ start: 8, end: 10 }, display),
      appearance: { background: { enabled: false } },
    })!;

    expect(allInherit).not.toBeNull();
    expect('background' in allInherit).toBe(false);
    expect('windowHeader' in allInherit).toBe(false);
    expect('sourceFilters' in allInherit).toBe(false);
    expect(isQuickEditSourceStyleFamilyInherited(allInherit, 'background')).toBe(true);
    expect(isQuickEditSourceStyleFamilyInherited(bgInheritOnly, 'windowHeader')).toBe(false);
    expect(isQuickEditSourceStyleFamilyInherited(legacyFullOverride, 'background')).toBe(false);

    const styles = [
      allInherit,
      bgInheritOnly,
      headerInheritOnly,
      filtersInheritOnly,
      legacyFullOverride,
    ];
    const baseA = {
      background: initialBg,
      windowHeader: initialHeader,
      sourceFilters: initialFilters,
    };

    const slicesA = projectQuickEditSourceStyles(styles, segments, baseA);
    // Fresh wrapper object with identical 3 base field pointers reuses the exact cached array.
    const slicesACached = projectQuickEditSourceStyles(styles, segments, {
      background: initialBg,
      windowHeader: initialHeader,
      sourceFilters: initialFilters,
    });
    expect(slicesACached).toBe(slicesA);

    // Omitting base keeps geometry-only consumers valid without crashing on inherited background.
    const geometryOnly = projectQuickEditSourceStyles(styles, segments);
    expect(geometryOnly).toHaveLength(5);
    expect(geometryOnly[0]?.appearance).toEqual({ background: { enabled: false } });
    expect(projectQuickEditSourceStyles(styles, segments)).toBe(geometryOnly);

    // Live edit 1: background changes.
    const baseBgEdited = { ...baseA, background: updatedBg };
    const slicesBgEdited = projectQuickEditSourceStyles(styles, segments, baseBgEdited);
    expect(slicesBgEdited).not.toBe(slicesA);
    expect(resolveQuickEditSourceAppearanceAtTime(baseBgEdited, slicesBgEdited, 1)).toEqual({
      background: updatedBg,
      windowHeader: initialHeader,
      sourceFilters: initialFilters,
    });
    expect(resolveQuickEditSourceAppearanceAtTime(baseBgEdited, slicesBgEdited, 3)).toEqual({
      background: updatedBg,
    });
    expect(resolveQuickEditSourceAppearanceAtTime(baseBgEdited, slicesBgEdited, 5)).toEqual({
      background: customBg,
      windowHeader: initialHeader,
    });
    expect(resolveQuickEditSourceAppearanceAtTime(baseBgEdited, slicesBgEdited, 7)).toEqual({
      background: { enabled: false },
      sourceFilters: initialFilters,
    });
    // Legacy full-override slice keeps its exact object identity across base edits.
    expect(slicesBgEdited[4]).toBe(slicesA[4]);
    expect(resolveQuickEditSourceAppearanceAtTime(baseBgEdited, slicesBgEdited, 9)).toEqual({
      background: { enabled: false },
    });

    // Live edit 2: windowHeader changes.
    const baseHeaderEdited = { ...baseBgEdited, windowHeader: updatedHeader };
    const slicesHeaderEdited = projectQuickEditSourceStyles(styles, segments, baseHeaderEdited);
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseHeaderEdited, slicesHeaderEdited, 1).windowHeader
    ).toBe(updatedHeader);
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseHeaderEdited, slicesHeaderEdited, 3).windowHeader
    ).toBeUndefined();
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseHeaderEdited, slicesHeaderEdited, 5).windowHeader
    ).toBe(updatedHeader);

    // Live edit 3: sourceFilters changes.
    const baseFiltersEdited = { ...baseHeaderEdited, sourceFilters: updatedFilters };
    const slicesFiltersEdited = projectQuickEditSourceStyles(styles, segments, baseFiltersEdited);
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseFiltersEdited, slicesFiltersEdited, 1)
        .sourceFilters
    ).toBe(updatedFilters);
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseFiltersEdited, slicesFiltersEdited, 3)
        .sourceFilters
    ).toBeUndefined();
    expect(
      resolveQuickEditSourceAppearanceAtTime(baseFiltersEdited, slicesFiltersEdited, 7)
        .sourceFilters
    ).toBe(updatedFilters);

    // Disabled base with absent optional header and filters resolves cleanly without fabricating fields.
    const plainBase = { background: { enabled: false as const } };
    const plainSlices = projectQuickEditSourceStyles(styles, segments, plainBase);
    const plainActive = resolveQuickEditSourceAppearanceAtTime(plainBase, plainSlices, 1);
    expect(plainActive).toEqual({ background: { enabled: false } });
    expect('windowHeader' in plainActive).toBe(false);
    expect('sourceFilters' in plainActive).toBe(false);
    expect(resolveQuickEditSourceStyleAppearance(plainBase, allInherit)).toBe(plainActive);

    // Non-inheriting style collection never remaps when base changes.
    const legacyOnly = [legacyFullOverride];
    const legacySlicesA = projectQuickEditSourceStyles(legacyOnly, segments, baseA);
    const legacySlicesB = projectQuickEditSourceStyles(legacyOnly, segments, baseFiltersEdited);
    expect(legacySlicesB).toBe(legacySlicesA);
  });

  it('preserves valid inheritance and edge transitions in move and clone templates', () => {
    const display = createReviewDisplayMap(10, []);
    const original = createQuickEditSourceStyle({
      id: 'styled-template',
      placement: anchorReviewVisualDisplay({ start: 1, end: 4 }, display),
      inherit: { background: true, sourceFilters: true },
      appearance: { windowHeader: macHeader },
      enter: { type: 'dissolve', duration: 0.4 },
      exit: { type: 'fade-black', duration: 0.6, color: '#000000ff' },
    })!;
    expect(original).not.toBeNull();
    expect(original.inherit).toEqual({ background: true, sourceFilters: true });
    expect('background' in original).toBe(false);
    expect('sourceFilters' in original).toBe(false);
    expect(original.windowHeader).toEqual(macHeader);
    expect(original.enter).toEqual({ type: 'dissolve', duration: 0.4 });
    expect(original.exit).toEqual({ type: 'fade-black', duration: 0.6, color: '#000000ff' });

    // Move/clone forwards the existing style as `appearance` and retains all authored metadata.
    const cloned = createQuickEditSourceStyle({
      id: 'styled-clone',
      placement: anchorReviewVisualDisplay({ start: 5, end: 8 }, display),
      appearance: original,
    })!;
    expect(cloned).not.toBeNull();
    expect(cloned.inherit).toEqual(original.inherit);
    expect(cloned.inherit).not.toBe(original.inherit);
    expect('background' in cloned).toBe(false);
    expect('sourceFilters' in cloned).toBe(false);
    expect(cloned.windowHeader).toEqual(original.windowHeader);
    expect(cloned.windowHeader).not.toBe(original.windowHeader);
    expect(cloned.enter).toEqual(original.enter);
    expect(cloned.enter).not.toBe(original.enter);
    expect(cloned.exit).toEqual(original.exit);
    expect(cloned.exit).not.toBe(original.exit);

    // Contradictory flag+value, missing custom background, and invalid transitions are rejected.
    const placement = anchorReviewVisualDisplay({ start: 1, end: 3 }, display);
    expect(
      createQuickEditSourceStyle({
        id: 'contradict-bg',
        placement,
        inherit: { background: true },
        appearance: { background: { enabled: false } },
      })
    ).toBeNull();
    expect(
      createQuickEditSourceStyle({
        id: 'contradict-header',
        placement,
        inherit: { windowHeader: true },
        appearance: { background: { enabled: false }, windowHeader: macHeader },
      })
    ).toBeNull();
    expect(
      createQuickEditSourceStyle({
        id: 'missing-custom-bg',
        placement,
        inherit: { windowHeader: true },
      })
    ).toBeNull();
    expect(
      createQuickEditSourceStyle({
        id: 'bad-enter',
        placement,
        inherit: { background: true },
        enter: { type: 'dissolve', duration: 0 },
      })
    ).toBeNull();
    expect(
      admitQuickEditSourceStyle([], {
        ...original,
        background: { enabled: false },
      })
    ).toBeNull();
    expect(
      admitQuickEditSourceStyle([], {
        ...original,
        exit: { type: 'dissolve', duration: 61 },
      })
    ).toBeNull();
  });
});
