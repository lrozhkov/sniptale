// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createGlTransitionSelection,
  GL_TRANSITIONS,
} from '../../features/video/project/transition/gl-catalog';
import {
  createQuickEditSourceStyle,
  isQuickEditSourceStyleFamilyInherited,
  MAX_QUICK_EDIT_SOURCE_STYLES,
  projectQuickEditSourceStyles,
  resolveQuickEditSourceStyleSliceAtTime,
} from '../../features/video/review/advanced/source-style';
import type {
  QuickEditAdvancedState,
  QuickEditBackgroundSettings,
  QuickEditSourceStyle,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { buildReviewTimeMap, createReviewDisplayMap } from '../../features/video/review/timeline';
import type { ReviewAnchor, ReviewEdit, ReviewSelection } from '../../features/video/review/types';
import {
  anchorReviewVisualDisplay,
  anchorReviewVisualSource,
} from '../../features/video/review/visual-anchor';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import type { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandPort, type ReviewCommandPort } from './command-context';
import {
  committedEditorFixtureProjection,
  createReviewCommandFixture,
} from './editor-fixture.test-support';
import type { ReviewPlaybackRange } from './playback-range';
import { useReviewAdvanced } from './use-advanced';
import { useReviewBackgroundImport } from './use-review-background';
import {
  planSourceStyleDisplayEdit,
  sourceStyleDisplayRange,
  sourceStyleOccupiedDisplaySpans,
  useReviewSourceStyles,
  type ReviewSourceStyleEditor,
} from './use-source-styles';

const mocks = vi.hoisted(() => ({
  import: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
}));

vi.mock('../../platform/i18n', async (load) => ({
  ...(await load<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../workflows/video-review/background-image', () => ({
  importReviewBackgroundImage: mocks.import,
}));
vi.mock('../persistence/review-workspaces/store', async (load) => ({
  ...(await load<typeof import('../persistence/review-workspaces/store')>()),
  commitVideoWorkspace: mocks.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<
      typeof import('../persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
  ) => committedEditorFixtureProjection(await mocks.commit(args)),
  moveVideoWorkspaceHistory: mocks.history,
}));

type Session = ReturnType<typeof createVideoReviewSession>;

let root: Root;
let host: HTMLDivElement;
const sessions: Session[] = [];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  while (sessions.length) {
    await sessions.pop()!.dispose();
  }
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const solid = (color: string): QuickEditBackgroundSettings => ({
  enabled: true,
  type: 'solid',
  color,
  layout: { padding: 12, cornerRadius: 8 },
});

const macHeader: QuickEditWindowHeader = {
  kind: 'application',
  style: 'macos',
  theme: 'dark',
  title: 'Style Demo',
  url: '',
  faviconEnabled: false,
};

const blurFilters = () => ({
  version: 1 as const,
  filters: [createSourceImageFilter('blur', 'blur-1')],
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

const cut = (id: string, start: number, end: number): ReviewEdit => ({
  id,
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});

function requireStyle(
  args: Parameters<typeof createQuickEditSourceStyle>[0]
): QuickEditSourceStyle {
  const style = createQuickEditSourceStyle(args);
  if (!style) throw new Error(`Invalid source style fixture: ${args.id}`);
  return style;
}

function createSession(
  options: {
    duration?: number;
    advanced?: QuickEditAdvancedState;
    edits?: ReviewEdit[];
  } = {}
) {
  const advanced = options.advanced ?? createQuickEditAdvancedState();
  advanced.ui = { ...advanced.ui, mode: 'advanced' };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:style',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: {
        width: 160,
        height: 90,
        duration: options.duration ?? 10,
        mimeType: 'video/webm',
        size: 5,
      },
      history: (options.edits ?? []).map((edit, index) => ({
        id: `edit-${index}`,
        at: index + 1,
        target: 'edit' as const,
        before: null,
        after: edit,
      })),
      cursor: options.edits?.length ?? 0,
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  mocks.commit.mockImplementation(async () => snapshot);
  mocks.history.mockImplementation(async () => snapshot);
  const session = createVideoReviewSession(snapshot);
  sessions.push(session);
  return session;
}

interface HarnessConfig {
  session: Session;
  sourceDuration?: number;
  edits?: readonly ReviewEdit[];
  time?: number;
  resultTime?: number | null;
  insertionRange?: ReviewPlaybackRange | { start: number; end: number } | null;
  timelineSelection?: ReviewAnchor;
  canEdit?: () => boolean;
  beforeAction?: (action: () => void) => void;
  commands?: ReviewCommandPort;
  initialSelection?: ReviewSelection;
}

function mountSourceStyles(initial: HarnessConfig) {
  let editor!: ReviewSourceStyleEditor;
  let advancedApi!: ReturnType<typeof useReviewAdvanced>;
  let currentSelection: ReviewSelection = initial.initialSelection ?? { kind: 'none' };
  let props: HarnessConfig = initial;

  function Harness({ config }: { config: HarnessConfig }) {
    const [selection, setSelection] = useState<ReviewSelection>(
      config.initialSelection ?? { kind: 'none' }
    );
    currentSelection = selection;
    const advancedState = useReviewAdvanced(config.session);
    advancedApi = advancedState;
    const edits = config.edits ?? config.session.getSnapshot().document.edits;
    const duration = config.sourceDuration ?? 10;
    const time = config.time ?? 0;
    const commands =
      config.commands ??
      createReviewCommandFixture(
        () => ({
          session: config.session,
          duration,
          time,
          ...(config.resultTime !== undefined ? { resultTime: config.resultTime } : {}),
          document: config.session.getSnapshot().document,
          advanced: advancedState.advanced,
          selection,
          timelineSelection: config.timelineSelection ?? { kind: 'point', time },
          range:
            config.insertionRange && 'result' in config.insertionRange
              ? config.insertionRange
              : null,
        }),
        config.beforeAction ? { beforeAction: config.beforeAction } : {}
      );
    const backgroundImport = useReviewBackgroundImport({
      advanced: advancedState,
      session: config.session,
      allowed: config.canEdit ?? (() => true),
      isTargetActive: (target) =>
        target.kind === 'base' ||
        (target.kind === 'source-style' &&
          selection.kind === 'source-style' &&
          target.id === selection.id),
    });
    editor = useReviewSourceStyles({
      commands,
      session: config.session,
      advanced: advancedState.advanced,
      advancedState,
      sourceDuration: duration,
      edits,
      time,
      resultTime: config.resultTime,
      insertionRange: config.insertionRange,
      selection,
      select: (next) => setSelection(next),
      backgroundImport,
      canEdit: config.canEdit ?? (() => true),
    });
    return null;
  }

  const render = async (next: Partial<HarnessConfig> = {}) => {
    props = { ...props, ...next };
    await act(async () => root.render(<Harness config={props} />));
  };

  return {
    render,
    get editor() {
      return editor;
    },
    get advancedState() {
      return advancedApi;
    },
    get selection() {
      return currentSelection;
    },
  };
}

it('creates inheriting styles at the playhead and in selected ranges', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.background = solid('#113355ff');
  advanced.windowHeader = macHeader;
  advanced.sourceFilters = blurFilters();
  const session = createSession({ advanced });
  const mounted = mountSourceStyles({ session, time: 1 });
  await mounted.render();

  expect(mounted.editor.canAdd).toBe(true);
  expect(mounted.editor.addHint).toBeUndefined();

  let added = false;
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(true);
  expect(mounted.editor.items).toHaveLength(1);
  const first = mounted.editor.items[0]!;
  expect(mounted.selection).toEqual({ kind: 'source-style', id: first.id });
  expect(mounted.editor.selected?.id).toBe(first.id);
  expect(first.start).toBeCloseTo(1);
  expect(first.end).toBeCloseTo(3);
  expect(first.inherit).toEqual({
    background: true,
    windowHeader: true,
    sourceFilters: true,
  });
  expect(first.background).toBeUndefined();
  expect(first.windowHeader).toBeUndefined();
  expect(first.sourceFilters).toBeUndefined();

  // Explicitly opting each family into custom copies the latest global family value.
  await act(async () => {
    expect(mounted.editor.setFamilyInherited(first.id, 'background', false)).toBe(true);
    expect(mounted.editor.setFamilyInherited(first.id, 'windowHeader', false)).toBe(true);
    expect(mounted.editor.setFamilyInherited(first.id, 'sourceFilters', false)).toBe(true);
  });
  const customized = mounted.editor.items[0]!;
  expect(customized.inherit).toBeUndefined();
  expect(customized.background).toEqual(advanced.background);
  expect(customized.windowHeader).toEqual(macHeader);
  expect(customized.sourceFilters).toEqual(advanced.sourceFilters);

  // Explicit playbackRange with result bounds creates the exact requested span.
  await mounted.render({
    time: 4,
    insertionRange: { start: 4, end: 6, result: { start: 4, end: 6 } },
  });
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(true);
  expect(mounted.editor.items).toHaveLength(2);
  expect(mounted.editor.items.map((item) => [item.start, item.end])).toEqual([
    [1, 3],
    [4, 6],
  ]);

  // Timeline range selection with no active item creates over that range.
  await act(async () => {
    mounted.editor.remove(mounted.editor.items[1]!.id);
  });
  await mounted.render({
    time: 7,
    insertionRange: null,
    timelineSelection: { kind: 'range', start: 7, end: 9 },
  });
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(true);
  expect(mounted.editor.items.map((item) => [item.start, item.end])).toEqual([
    [1, 3],
    [7, 9],
  ]);
});

it('defers creation through command admission and refuses stale, busy, or no-time requests', async () => {
  const session = createSession();
  let admit!: () => void;
  let editable = true;
  const mounted = mountSourceStyles({
    session,
    time: 1,
    canEdit: () => editable,
    beforeAction: (action) => {
      admit = action;
    },
  });
  await mounted.render();

  let added = true;
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(false);
  expect(mounted.editor.items).toHaveLength(0);
  await act(async () => admit());
  expect(mounted.editor.items).toHaveLength(1);
  expect(mounted.selection).toEqual({ kind: 'source-style', id: mounted.editor.items[0]!.id });

  // Stale temporal map before deferred admission refuses creation.
  await mounted.render({ time: 5 });
  await act(async () => {
    mounted.editor.add();
  });
  await act(async () => {
    await session.commit({
      id: 'cut-op',
      at: 10,
      target: 'edit',
      before: null,
      after: cut('cut-1', 4, 5),
    });
  });
  await act(async () => admit());
  expect(mounted.editor.items).toHaveLength(1);

  // Busy / non-editable state refuses before command capture.
  editable = false;
  await mounted.render({ time: 6 });
  expect(mounted.editor.canAdd).toBe(false);
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(false);

  // Null capture and missing playhead time both refuse cleanly.
  editable = true;
  const nullCommands = createReviewCommandPort({
    read: () => null,
    readPosition: () => ({ epoch: 0, mapRevision: 0, resultTime: null, source: null, media: null }),
    beforeAction: (action) => action(),
    pauseAt: () => true,
  });
  await mounted.render({ commands: nullCommands });
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(false);

  const noTimeCommands = createReviewCommandPort({
    read: () => ({
      scope: {
        session,
        resource: new Blob(['x']),
        sourceAssetId: 'source',
        sourceUrl: 'blob:x',
        sourceDuration: 10,
      },
      document: session.getSnapshot().document,
      advanced: mounted.advancedState.advanced,
      selection: { kind: 'none' },
      timelineSelection: { kind: 'point', time: Number.NaN },
      playbackRange: null,
    }),
    readPosition: () => ({ epoch: 0, mapRevision: 0, resultTime: null, source: null, media: null }),
    beforeAction: (action) => action(),
    pauseAt: () => true,
  });
  await mounted.render({ commands: noTimeCommands, time: Number.NaN, resultTime: null });
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_invalid-range');
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(false);
});

it('reports occupied, invalid-range, and limit placement hints and respects freeze spans', async () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const spanning = requireStyle({
    id: 'span-style',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: solid('#224466ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [spanning];
  const session = createSession({ advanced, edits: [freezeEdit] });
  const mounted = mountSourceStyles({ session, edits: [freezeEdit], time: 2.5 });
  await mounted.render();

  // Occupied source span reports placement_occupied.
  expect(mounted.editor.canAdd).toBe(false);
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_occupied');

  // Overlapping explicit range reports placement_occupied.
  await mounted.render({ time: 1, insertionRange: { start: 1, end: 3 } });
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_occupied');

  // Too-short explicit range reports placement_invalid-range.
  await mounted.render({ time: 0.5, insertionRange: { start: 0.5, end: 0.51 } });
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_invalid-range');

  // Freeze segment spanned only by source continuity remains placeable inside the freeze.
  await mounted.render({ time: 4, resultTime: 4.5, insertionRange: null });
  expect(mounted.editor.canAdd).toBe(true);
  let added = false;
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(true);
  const freezeStyle = mounted.editor.items.find((item) => item.id !== 'span-style')!;
  expect(freezeStyle.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(true);
  expect(sourceStyleDisplayRange(freezeStyle, display)).not.toBeNull();

  // Same freeze offset is now occupied.
  await mounted.render({ time: 4, resultTime: 4.5 });
  expect(mounted.editor.canAdd).toBe(false);
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_occupied');

  // Near the end of the timeline with less than minimum duration reports invalid-range.
  await mounted.render({ time: 9.98, resultTime: 11.98 });
  expect(mounted.editor.addHint).toBe('gallery.videoReview.placement_invalid-range');

  // Hitting MAX_QUICK_EDIT_SOURCE_STYLES reports placement_limit and refuses add().
  const fullAdvanced = createQuickEditAdvancedState();
  fullAdvanced.sourceStyles = Array.from({ length: MAX_QUICK_EDIT_SOURCE_STYLES }, (_, index) =>
    requireStyle({
      id: `s-${index}`,
      placement: {
        start: index * 0.1,
        end: index * 0.1 + 0.08,
        visualAnchor: anchorReviewVisualSource({ start: index * 0.1, end: index * 0.1 + 0.08 }),
      },
      appearance: { background: solid('#111111ff') },
    })
  );
  const fullSession = createSession({ duration: 100, advanced: fullAdvanced });
  const fullMount = mountSourceStyles({ session: fullSession, sourceDuration: 100, time: 90 });
  await fullMount.render();
  expect(fullMount.editor.canAdd).toBe(false);
  expect(fullMount.editor.addHint).toBe('gallery.videoReview.placement_limit');
  await act(async () => {
    added = fullMount.editor.add();
  });
  expect(added).toBe(false);
});

it('maps moveOrResize against latest session edits and freezes, rejecting invalid or colliding ranges', async () => {
  const styleA = requireStyle({
    id: 'style-a',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    appearance: {
      background: solid('#123456ff'),
      windowHeader: macHeader,
      sourceFilters: blurFilters(),
    },
  });
  const styleB = requireStyle({
    id: 'style-b',
    placement: { start: 6, end: 8, visualAnchor: anchorReviewVisualSource({ start: 6, end: 8 }) },
    appearance: { background: solid('#654321ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [styleA, styleB];
  const session = createSession({ advanced });
  let editable = true;
  const mounted = mountSourceStyles({ session, edits: [], canEdit: () => editable });
  await mounted.render();

  // Commit a freeze to the session without updating stale props.edits; moveOrResize must use latest edits.
  const freezeEdit = freeze('freeze-1', 4, 2);
  await act(async () => {
    await session.commit({
      id: 'freeze-op',
      at: 5,
      target: 'edit',
      before: null,
      after: freezeEdit,
    });
  });

  let moved = false;
  await act(async () => {
    moved = await mounted.editor.moveOrResize('style-a', { start: 4.2, end: 5.5 });
  });
  expect(moved).toBe(true);
  const updatedA = mounted.editor.items.find((item) => item.id === 'style-a')!;
  expect(updatedA.visualAnchor.every((span) => span.freezeId === 'freeze-1')).toBe(true);
  expect(updatedA.background).toEqual(styleA.background);
  expect(updatedA.windowHeader).toEqual(macHeader);
  expect(updatedA.sourceFilters).toEqual(styleA.sourceFilters);

  // Refusals: missing id, out-of-bounds, non-finite, below min duration, peer collision, and !canEdit.
  expect(mounted.editor.moveOrResize('missing', { start: 0, end: 1 })).toBe(false);
  expect(mounted.editor.moveOrResize('style-a', { start: -1, end: 1 })).toBe(false);
  expect(mounted.editor.moveOrResize('style-a', { start: 10, end: 15 })).toBe(false);
  expect(mounted.editor.moveOrResize('style-a', { start: Number.NaN, end: 2 })).toBe(false);
  expect(mounted.editor.moveOrResize('style-a', { start: 1, end: 1.01 })).toBe(false);
  // After freeze [4, 6] display, styleB occupies display [8, 10].
  expect(mounted.editor.moveOrResize('style-a', { start: 8, end: 10 })).toBe(false);

  editable = false;
  await mounted.render();
  expect(mounted.editor.moveOrResize('style-a', { start: 0, end: 1 })).toBe(false);
  expect(mounted.editor.items.find((item) => item.id === 'style-a')).toEqual(updatedA);
});

it('applies addressable appearance edits, preview cancellation, remove, undo, and background import', async () => {
  const styleA = requireStyle({
    id: 'style-a',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    appearance: { background: solid('#111111ff') },
  });
  const styleB = requireStyle({
    id: 'style-b',
    placement: { start: 5, end: 7, visualAnchor: anchorReviewVisualSource({ start: 5, end: 7 }) },
    appearance: { background: solid('#222222ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [styleA, styleB];
  const session = createSession({ advanced });
  let editable = true;
  const mounted = mountSourceStyles({ session, canEdit: () => editable });
  await mounted.render();

  // Select via command admission without explicit context, then switch with explicit context.
  await act(async () => {
    mounted.editor.select('style-a');
  });
  expect(mounted.editor.selectedId).toBe('style-a');
  const explicit = createReviewCommandFixture(() => ({
    session,
    duration: 10,
    time: 5,
    document: session.getSnapshot().document,
    advanced: mounted.advancedState.advanced,
  })).capture()!;
  await act(async () => {
    mounted.editor.select('style-b', explicit);
  });
  expect(mounted.editor.selectedId).toBe('style-b');

  // Preview background sets active preview for selected style, ignores missing id, and cancels on null/commit.
  await act(async () => {
    mounted.editor.previewBackground('missing', { color: '#ff0000ff' });
  });
  expect(mounted.editor.backgroundPreview).toBeNull();
  await act(async () => {
    mounted.editor.previewBackground('style-b', { color: '#ff0000ff' });
  });
  expect(mounted.editor.backgroundPreview?.styleId).toBe('style-b');
  expect(mounted.editor.backgroundPreview?.value).toMatchObject({ color: '#ff0000ff' });
  await act(async () => {
    mounted.editor.previewBackground('style-b', null);
  });
  expect(mounted.editor.backgroundPreview).toBeNull();

  // Addressable edits to background, header, and filter retain identity and range on target only.
  await act(async () => {
    mounted.editor.previewBackground('style-b', { color: '#abcdef00' });
    mounted.editor.updateBackground('style-b', { color: '#334455ff' });
    mounted.editor.updateWindowHeader('style-b', macHeader);
    mounted.editor.updateSourceFilters('style-b', blurFilters());
  });
  expect(mounted.editor.backgroundPreview).toBeNull();
  const editedB = mounted.editor.items.find((item) => item.id === 'style-b')!;
  expect(editedB.start).toBe(5);
  expect(editedB.end).toBe(7);
  expect(editedB.visualAnchor).toEqual(styleB.visualAnchor);
  expect(editedB.background).toMatchObject({ color: '#334455ff' });
  expect(editedB.windowHeader).toEqual(macHeader);
  expect(editedB.sourceFilters).toEqual(blurFilters());
  expect(mounted.editor.items.find((item) => item.id === 'style-a')).toEqual(styleA);

  // Invalid filter stack is ignored; undefined clears header and filters.
  await act(async () => {
    mounted.editor.updateSourceFilters('style-b', {
      version: 2,
      filters: [],
    } as unknown as QuickEditAdvancedState['sourceFilters']);
  });
  expect(mounted.editor.items.find((item) => item.id === 'style-b')?.sourceFilters).toEqual(
    blurFilters()
  );
  await act(async () => {
    mounted.editor.updateWindowHeader('style-b', undefined);
    mounted.editor.updateSourceFilters('style-b', undefined);
  });
  expect(mounted.editor.items.find((item) => item.id === 'style-b')?.windowHeader).toBeUndefined();
  expect(mounted.editor.items.find((item) => item.id === 'style-b')?.sourceFilters).toBeUndefined();

  // Non-editable state blocks appearance edits, preview, and remove.
  editable = false;
  await mounted.render();
  await act(async () => {
    mounted.editor.previewBackground('style-b', { color: '#999999ff' });
    mounted.editor.updateBackground('style-b', { color: '#999999ff' });
    mounted.editor.updateWindowHeader('style-b', macHeader);
    mounted.editor.updateSourceFilters('style-b', blurFilters());
  });
  expect(mounted.editor.backgroundPreview).toBeNull();
  expect(mounted.editor.remove('style-b')).toBe(false);
  expect(mounted.editor.items.find((item) => item.id === 'style-b')?.background).toMatchObject({
    color: '#334455ff',
  });

  // Background image import binds to the target source style only.
  editable = true;
  await mounted.render();
  mocks.import.mockImplementationOnce(
    async (args: Parameters<typeof importReviewBackgroundImage>[0]) => {
      await args.attach('project-asset:style-img');
    }
  );
  const file = new File(['img'], 'bg.png', { type: 'image/png' });
  await act(async () => {
    await mounted.editor.importBackgroundImage('style-b', file, 'origin-media');
  });
  expect(mounted.editor.backgroundImportFailed).toBe(false);
  expect(mounted.editor.items.find((item) => item.id === 'style-b')?.background).toMatchObject({
    enabled: true,
    type: 'image',
    assetId: 'project-asset:style-img',
  });

  // Remove refuses missing id, preserves selection for peer removal, clears selection on active removal.
  expect(mounted.editor.remove('missing')).toBe(false);
  await act(async () => {
    expect(mounted.editor.remove('style-a')).toBe(true);
  });
  expect(mounted.editor.selectedId).toBe('style-b');
  await act(async () => {
    expect(mounted.editor.remove('style-b')).toBe(true);
  });
  expect(mounted.editor.selectedId).toBeNull();
  expect(mounted.editor.items).toHaveLength(0);

  // Flush and undo restores the removed style cleanly.
  await act(async () => {
    await mounted.advancedState.flush();
    await session.history('undo');
  });
  expect(mounted.editor.items.map((item) => item.id)).toEqual(['style-b']);
  await act(async () => {
    await session.history('redo');
  });
  expect(mounted.editor.items).toHaveLength(0);
});

it('projects display geometry and clamps start, end, and move edits against peers', () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const leftPeer = requireStyle({
    id: 'left',
    placement: anchorReviewVisualDisplay({ start: 0, end: 2 }, display),
    appearance: { background: solid('#111111ff') },
  });
  const middle = requireStyle({
    id: 'middle',
    placement: anchorReviewVisualDisplay({ start: 4, end: 6 }, display),
    appearance: { background: solid('#222222ff') },
  });
  const rightPeer = requireStyle({
    id: 'right',
    placement: anchorReviewVisualDisplay({ start: 8, end: 10 }, display),
    appearance: { background: solid('#333333ff') },
  });
  const styles = [leftPeer, middle, rightPeer];

  expect(sourceStyleDisplayRange({ start: 0, end: 1, visualAnchor: [] }, display)).toBeNull();
  expect(sourceStyleDisplayRange(middle, display)).toEqual({ start: 4, end: 6 });
  expect(sourceStyleOccupiedDisplaySpans(styles, display)).toHaveLength(3);

  const displayWithoutFreeze = createReviewDisplayMap(10, []);
  expect(sourceStyleDisplayRange(middle, displayWithoutFreeze)).toBeNull();
  expect(sourceStyleOccupiedDisplaySpans(styles, displayWithoutFreeze)).toEqual([
    { start: 0, end: 2 },
    { start: 6, end: 8 },
  ]);

  // Start resize clamps to left peer end [2, 6]; end resize clamps to right peer start [4, 8].
  const startClamped = planSourceStyleDisplayEdit({
    style: middle,
    styles,
    display,
    edge: 'start',
    currentRange: { start: 4, end: 6 },
    requestedRange: { start: 0.5, end: 6 },
  });
  expect(startClamped).toMatchObject({ start: 2, end: 6 });

  const endClamped = planSourceStyleDisplayEdit({
    style: middle,
    styles,
    display,
    edge: 'end',
    currentRange: { start: 4, end: 6 },
    requestedRange: { start: 4, end: 9.5 },
  });
  expect(endClamped).toMatchObject({ start: 4, end: 8 });

  // Move right clamps flush against right peer [6, 8]; move left clamps flush against left peer [2, 4].
  const moveRight = planSourceStyleDisplayEdit({
    style: middle,
    styles,
    display,
    edge: 'move',
    currentRange: { start: 4, end: 6 },
    requestedRange: { start: 7.5, end: 9.5 },
  });
  expect(moveRight).toMatchObject({ start: 6, end: 8 });

  const moveLeft = planSourceStyleDisplayEdit({
    style: middle,
    styles,
    display,
    edge: 'move',
    currentRange: { start: 4, end: 6 },
    requestedRange: { start: 0.5, end: 2.5 },
  });
  expect(moveLeft).toMatchObject({ start: 2, end: 4 });
});

it('moves a style past multiple peers to a free destination in either direction', () => {
  const display = createReviewDisplayMap(12, []);
  const left = requireStyle({
    id: 'left',
    placement: anchorReviewVisualDisplay({ start: 1, end: 3 }, display),
    appearance: { background: solid('#111111ff') },
  });
  const barrierA = requireStyle({
    id: 'barrier-a',
    placement: anchorReviewVisualDisplay({ start: 4, end: 5 }, display),
    appearance: { background: solid('#222222ff') },
  });
  const barrierB = requireStyle({
    id: 'barrier-b',
    placement: anchorReviewVisualDisplay({ start: 6, end: 7 }, display),
    appearance: { background: solid('#333333ff') },
  });
  const right = requireStyle({
    id: 'right',
    placement: anchorReviewVisualDisplay({ start: 9, end: 11 }, display),
    appearance: { background: solid('#444444ff') },
  });
  const styles = [left, barrierA, barrierB, right];

  const jumpRight = planSourceStyleDisplayEdit({
    style: left,
    styles,
    display,
    edge: 'move',
    currentRange: { start: 1, end: 3 },
    requestedRange: { start: 7, end: 9 },
  });
  expect(jumpRight).toMatchObject({ start: 7, end: 9 });
  expect(jumpRight!.end - jumpRight!.start).toBeCloseTo(2);

  const jumpLeft = planSourceStyleDisplayEdit({
    style: right,
    styles: [barrierA, barrierB, right],
    display,
    edge: 'move',
    currentRange: { start: 9, end: 11 },
    requestedRange: { start: 1, end: 3 },
  });
  expect(jumpLeft).toMatchObject({ start: 1, end: 3 });
  expect(jumpLeft!.end - jumpLeft!.start).toBeCloseTo(2);
});

it('preserves inherited freeze continuity and holes on edge resize across preview and commit', async () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const outer = requireStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: solid('#123456ff') },
  });
  const inner = requireStyle({
    id: 'inner',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, display),
    appearance: { background: solid('#654321ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer, inner];
  const session = createSession({ advanced, edits: [freezeEdit] });
  const mounted = mountSourceStyles({ session, edits: [freezeEdit] });
  await mounted.render();

  expect(sourceStyleDisplayRange(outer, display)).toEqual({ start: 2, end: 8 });

  // Preview and actual commit both succeed when extending outer right edge in later source footage.
  const previewExtend = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer, inner],
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 9 },
  });
  expect(previewExtend).toMatchObject({ start: 2, end: 9 });
  expect(previewExtend!.placement.visualAnchor!.some((span) => span.freezeId === 'freeze-1')).toBe(
    false
  );

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 2, end: 9 }, 'end');
  });
  expect(committed).toBe(true);
  const extendedOuter = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(extendedOuter.visualAnchor).toEqual(previewExtend!.placement.visualAnchor);
  expect(extendedOuter.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(false);
  expect(sourceStyleDisplayRange(extendedOuter, display)).toEqual({ start: 2, end: 9 });
  expect(mounted.editor.items.find((item) => item.id === 'inner')).toEqual(inner);

  // Shrinking outer right edge and extending outer left edge also preserve the freeze hole.
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 2, end: 7 }, 'end');
  });
  expect(committed).toBe(true);
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 1, end: 7 }, 'start');
  });
  expect(committed).toBe(true);
  const trimmedOuter = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(trimmedOuter.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(false);
  expect(sourceStyleDisplayRange(trimmedOuter, display)).toEqual({ start: 1, end: 7 });

  // Full move still re-anchors the whole span and refuses collision with inner.
  expect(mounted.editor.moveOrResize('outer', { start: 1.5, end: 7.5 }, 'move')).toBe(false);

  // Absent inner Style, edge resize keeps inherited freeze continuity so future freeze placement succeeds.
  await act(async () => {
    mounted.editor.remove('inner');
  });
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 1, end: 8 }, 'end');
  });
  expect(committed).toBe(true);
  const outerWithoutInner = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(outerWithoutInner.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(false);

  await mounted.render({ time: 4, resultTime: 4.5 });
  expect(mounted.editor.canAdd).toBe(true);
  let added = false;
  await act(async () => {
    added = mounted.editor.add();
  });
  expect(added).toBe(true);
  const newInner = mounted.editor.items.find((item) => item.id !== 'outer')!;
  expect(newInner.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(true);
});

it('respects speed, cut, and newly contacted freeze overlap during edge resize', async () => {
  const speedEdit: ReviewEdit = {
    id: 'speed-1',
    kind: 'speed',
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
    rate: 2,
    audio: 'speed',
  };
  const freezeEdit = freeze('freeze-1', 4, 2);
  const cutEdit = cut('cut-1', 5, 5.5);
  const edits: ReviewEdit[] = [speedEdit, freezeEdit, cutEdit];
  const display = createReviewDisplayMap(10, edits);

  const outer = requireStyle({
    id: 'outer',
    placement: {
      start: 1,
      end: 4,
      visualAnchor: [
        { start: 2, end: 4, offset: 0, rate: 2 },
        { start: 4, end: 6, offset: 1, rate: 1 },
      ],
    },
    appearance: { background: solid('#123456ff') },
  });
  const inner = requireStyle({
    id: 'inner',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, display),
    appearance: { background: solid('#654321ff') },
  });
  const beforeFreeze = requireStyle({
    id: 'before-freeze',
    placement: anchorReviewVisualDisplay({ start: 0.5, end: 2 }, display),
    appearance: { background: solid('#abcdef00') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer, inner];
  const session = createSession({ advanced, edits });
  const mounted = mountSourceStyles({ session, edits });
  await mounted.render();

  const planned = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer, inner],
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 9 },
  });
  expect(planned).toMatchObject({ start: 2, end: 9 });
  expect(planned!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 2 },
    { start: 4, end: 7, offset: 1, rate: 1 },
  ]);

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 2, end: 9 }, 'end');
  });
  expect(committed).toBe(true);
  const updatedOuter = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(updatedOuter.visualAnchor).toEqual(planned!.placement.visualAnchor);
  expect(updatedOuter.start).toBeCloseTo(1);
  expect(updatedOuter.end).toBeCloseTo(5);

  // Extending a separate style into freeze-1 clamps against inner [4.5, 5.5) on preview and refuses overlap on commit.
  const contactPreview = planSourceStyleDisplayEdit({
    style: beforeFreeze,
    styles: [beforeFreeze, inner],
    display,
    edge: 'end',
    currentRange: { start: 0.5, end: 2 },
    requestedRange: { start: 0.5, end: 5.2 },
  });
  expect(contactPreview).toMatchObject({ start: 0.5, end: 4.5 });
  expect(contactPreview!.placement.visualAnchor!.at(-1)).toMatchObject({
    freezeId: 'freeze-1',
    start: 0,
    end: 0.5,
  });
});

it('trims either edge inside an inherited freeze in preview, commit, and replay', async () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const segments = buildReviewTimeMap(10, [freezeEdit]);
  const outer = requireStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: solid('#123456ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer];
  const session = createSession({ advanced, edits: [freezeEdit] });
  const mounted = mountSourceStyles({ session, edits: [freezeEdit] });
  await mounted.render();

  // The end handle at 4.25 retains the first 0.25 seconds of the freeze.
  const endPreview = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 4.25 },
  });
  expect(endPreview).toMatchObject({ start: 2, end: 4.25 });
  expect(endPreview!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 0.25, offset: 2, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 2, end: 4.25 }, 'end');
  });
  expect(committed).toBe(true);
  const trimmedEnd = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(trimmedEnd.visualAnchor).toEqual(endPreview!.placement.visualAnchor);
  expect(sourceStyleDisplayRange(trimmedEnd, display)).toEqual({ start: 2, end: 4.25 });

  const endSlices = projectQuickEditSourceStyles([trimmedEnd], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(endSlices, 4.1)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(endSlices, 4.25)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(endSlices, 5)).toBeNull();

  // Persisted commit supports undo back to inherited [2, 8) and redo back to [2, 4.25).
  await act(async () => {
    await mounted.advancedState.flush();
    await session.history('undo');
  });
  expect(sourceStyleDisplayRange(mounted.editor.items[0]!, display)).toEqual({ start: 2, end: 8 });
  await act(async () => {
    await session.history('redo');
  });
  expect(sourceStyleDisplayRange(mounted.editor.items[0]!, display)).toEqual({
    start: 2,
    end: 4.25,
  });

  // Reset to original [2, 8) and move start handle to display 5.25 inside the inherited freeze.
  await act(async () => {
    await session.history('undo');
  });
  const startPreview = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 5.25, end: 8 },
  });
  expect(startPreview).toMatchObject({ start: 5.25, end: 8 });
  expect(startPreview!.placement.visualAnchor).toEqual([
    { start: 1.25, end: 2, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 4, end: 6, offset: 0.75, rate: 1 },
  ]);

  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 5.25, end: 8 }, 'start');
  });
  expect(committed).toBe(true);
  const trimmedStart = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(trimmedStart.visualAnchor).toEqual(startPreview!.placement.visualAnchor);
  expect(sourceStyleDisplayRange(trimmedStart, display)).toEqual({ start: 5.25, end: 8 });

  const startSlices = projectQuickEditSourceStyles([trimmedStart], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(startSlices, 4.5)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(startSlices, 5.25)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(startSlices, 6.5)?.styleId).toBe('outer');
});

it('preserves unchanged inherited freezes elsewhere when trimming one edge into another freeze', async () => {
  const freeze1 = freeze('freeze-1', 3, 1);
  const freeze2 = freeze('freeze-2', 5, 2);
  const edits = [freeze1, freeze2];
  const display = createReviewDisplayMap(10, edits);
  const outer = requireStyle({
    id: 'outer',
    placement: { start: 1, end: 7, visualAnchor: anchorReviewVisualSource({ start: 1, end: 7 }) },
    appearance: { background: solid('#123456ff') },
  });
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer];
  const session = createSession({ advanced, edits });
  const mounted = mountSourceStyles({ session, edits });
  await mounted.render();

  expect(sourceStyleDisplayRange(outer, display)).toEqual({ start: 1, end: 10 });

  // End into freeze-2 [6, 8) at display 6.25 materializes freeze-2 only and keeps freeze-1 inherited.
  const endIntoSecond = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'end',
    currentRange: { start: 1, end: 10 },
    requestedRange: { start: 1, end: 6.25 },
  });
  expect(endIntoSecond).toMatchObject({ start: 1, end: 6.25 });
  expect(endIntoSecond!.placement.visualAnchor).toEqual([
    { start: 1, end: 5, offset: 0, rate: 1 },
    { start: 0, end: 0.25, offset: 4, rate: 1, freezeId: 'freeze-2', sourceTime: 5 },
  ]);

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 1, end: 6.25 }, 'end');
  });
  expect(committed).toBe(true);
  const afterEnd = mounted.editor.items[0]!;
  expect(afterEnd.visualAnchor.some((span) => span.freezeId === 'freeze-1')).toBe(false);
  expect(afterEnd.visualAnchor.some((span) => span.freezeId === 'freeze-2')).toBe(true);
  await mounted.render({ time: 3, resultTime: 3.5 });
  expect(mounted.editor.canAdd).toBe(true);

  // Start into freeze-1 [3, 4) at display 3.5 materializes freeze-1 only and keeps freeze-2 inherited.
  const startIntoFirst = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'start',
    currentRange: { start: 1, end: 10 },
    requestedRange: { start: 3.5, end: 10 },
  });
  expect(startIntoFirst).toMatchObject({ start: 3.5, end: 10 });
  expect(startIntoFirst!.placement.visualAnchor).toEqual([
    { start: 0.5, end: 1, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 3 },
    { start: 3, end: 7, offset: 0.5, rate: 1 },
  ]);
  expect(startIntoFirst!.placement.visualAnchor!.some((span) => span.freezeId === 'freeze-2')).toBe(
    false
  );
});

it('keeps explicit inner freeze peers visible without reclaiming occupied offsets on either edge', async () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const segments = buildReviewTimeMap(10, [freezeEdit]);
  const outer = requireStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: solid('#123456ff') },
  });
  const inner = requireStyle({
    id: 'inner',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, display),
    appearance: { background: solid('#654321ff') },
  });
  const styles = [outer, inner];

  // End before inner (4.25): retains [0, 0.25), leaves [4.25, 4.5) base and inner [4.5, 5.5) visible.
  const endBeforeInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 4.25 },
  });
  expect(endBeforeInner).toMatchObject({ start: 2, end: 4.25 });
  expect(endBeforeInner!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 0.25, offset: 2, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);

  // End past inner (5.75): preserves gap [0.5, 1.5) for inner, materializing [0, 0.5) and [1.5, 1.75).
  const endPastInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 5.75 },
  });
  expect(endPastInner).toMatchObject({ start: 2, end: 5.75 });
  expect(endPastInner!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 0.5, offset: 2, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 1.5, end: 1.75, offset: 2.5, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);

  // End landing inside inner (5.0): clamps to inner start 4.5 without reclaiming [4.5, 5.0).
  const endInsideInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 5 },
  });
  expect(endInsideInner).toMatchObject({ start: 2, end: 4.5 });
  expect(endInsideInner!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 0.5, offset: 2, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);

  // Start after inner (5.75): retains [1.75, 2) + source [4, 6).
  const startAfterInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 5.75, end: 8 },
  });
  expect(startAfterInner).toMatchObject({ start: 5.75, end: 8 });
  expect(startAfterInner!.placement.visualAnchor).toEqual([
    { start: 1.75, end: 2, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 4, end: 6, offset: 0.25, rate: 1 },
  ]);

  // Start before inner (4.25): preserves gap [0.5, 1.5) for inner, materializing [0.25, 0.5) and [1.5, 2).
  const startBeforeInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 4.25, end: 8 },
  });
  expect(startBeforeInner).toMatchObject({ start: 4.25, end: 8 });
  expect(startBeforeInner!.placement.visualAnchor).toEqual([
    { start: 0.25, end: 0.5, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 1.5, end: 2, offset: 0.25, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 4, end: 6, offset: 0.75, rate: 1 },
  ]);

  // Start landing inside inner (5.0): clamps to inner end 5.5 without reclaiming [5.0, 5.5).
  const startInsideInner = planSourceStyleDisplayEdit({
    style: outer,
    styles,
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 5, end: 8 },
  });
  expect(startInsideInner).toMatchObject({ start: 5.5, end: 8 });
  expect(startInsideInner!.placement.visualAnchor).toEqual([
    { start: 1.5, end: 2, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 4, end: 6, offset: 0.5, rate: 1 },
  ]);

  // Actual editor commit matches preview and keeps inner visible in projected slices.
  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer, inner];
  const session = createSession({ advanced, edits: [freezeEdit] });
  const mounted = mountSourceStyles({ session, edits: [freezeEdit] });
  await mounted.render();

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 2, end: 5.75 }, 'end');
  });
  expect(committed).toBe(true);
  const committedOuter = mounted.editor.items.find((item) => item.id === 'outer')!;
  expect(committedOuter.visualAnchor).toEqual(endPastInner!.placement.visualAnchor);
  expect(mounted.editor.items.find((item) => item.id === 'inner')).toEqual(inner);

  const slices = projectQuickEditSourceStyles(mounted.editor.items, segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(slices, 4.25)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(slices, 5)?.styleId).toBe('inner');
  expect(resolveQuickEditSourceStyleSliceAtTime(slices, 5.6)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(slices, 5.8)).toBeNull();
});

it('uses deterministic freeze start/end boundary mapping without resurrecting excluded continuity', async () => {
  const freezeEdit = freeze('freeze-1', 4, 2);
  const display = createReviewDisplayMap(10, [freezeEdit]);
  const segments = buildReviewTimeMap(10, [freezeEdit]);
  const outer = requireStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: { background: solid('#123456ff') },
  });

  // End at exact freeze start (4): excludes freeze-1 without continuity resurrection.
  const endAtStart = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 4 },
  });
  expect(endAtStart).toMatchObject({ start: 2, end: 4 });
  expect(endAtStart!.placement.visualAnchor).toEqual([{ start: 2, end: 4, offset: 0, rate: 1 }]);
  const endAtStartStyle = requireStyle({
    id: 'outer',
    placement: endAtStart!.placement,
    appearance: outer,
  });
  const endAtStartSlices = projectQuickEditSourceStyles([endAtStartStyle], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtStartSlices, 3.9)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtStartSlices, 4)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtStartSlices, 5)).toBeNull();

  // End at exact freeze end (6): retains full freeze-1 [0, 2) explicitly and excludes source [4, 6).
  const endAtEnd = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 6 },
  });
  expect(endAtEnd).toMatchObject({ start: 2, end: 6 });
  expect(endAtEnd!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 2, offset: 2, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);
  const endAtEndStyle = requireStyle({
    id: 'outer',
    placement: endAtEnd!.placement,
    appearance: outer,
  });
  const endAtEndSlices = projectQuickEditSourceStyles([endAtEndStyle], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtEndSlices, 4)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtEndSlices, 5.9)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(endAtEndSlices, 6)).toBeNull();

  // Start at exact freeze start (4): retains full freeze-1 [0, 2) explicitly plus source [4, 6).
  const startAtStart = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 4, end: 8 },
  });
  expect(startAtStart).toMatchObject({ start: 4, end: 8 });
  expect(startAtStart!.placement.visualAnchor).toEqual([
    { start: 0, end: 2, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
    { start: 4, end: 6, offset: 2, rate: 1 },
  ]);
  const startAtStartStyle = requireStyle({
    id: 'outer',
    placement: startAtStart!.placement,
    appearance: outer,
  });
  const startAtStartSlices = projectQuickEditSourceStyles([startAtStartStyle], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtStartSlices, 3.9)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtStartSlices, 4)?.styleId).toBe('outer');
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtStartSlices, 6.5)?.styleId).toBe('outer');

  // Start at exact freeze end (6): excludes freeze-1 without nudging the resumed sample at 6.
  const startAtEnd = planSourceStyleDisplayEdit({
    style: outer,
    styles: [outer],
    display,
    edge: 'start',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 6, end: 8 },
  });
  expect(startAtEnd).toMatchObject({ start: 6, end: 8 });
  expect(startAtEnd!.placement.visualAnchor).toEqual([{ start: 4, end: 6, offset: 0, rate: 1 }]);

  const advanced = createQuickEditAdvancedState();
  advanced.sourceStyles = [outer];
  const session = createSession({ advanced, edits: [freezeEdit] });
  const mounted = mountSourceStyles({ session, edits: [freezeEdit] });
  await mounted.render();

  let committed = false;
  await act(async () => {
    committed = await mounted.editor.moveOrResize('outer', { start: 6, end: 8 }, 'start');
  });
  expect(committed).toBe(true);
  const committedStartAtEnd = mounted.editor.items[0]!;
  expect(committedStartAtEnd.visualAnchor).toEqual(startAtEnd!.placement.visualAnchor);
  expect(sourceStyleDisplayRange(committedStartAtEnd, display)).toEqual({ start: 6, end: 8 });
  const startAtEndSlices = projectQuickEditSourceStyles([committedStartAtEnd], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtEndSlices, 4)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtEndSlices, 5)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtEndSlices, 5.999)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(startAtEndSlices, 6)).toMatchObject({
    styleId: 'outer',
    start: 6,
    end: 8,
    sourceStart: 4,
    sourceEnd: 6,
  });

  // Flush and undo/redo replay preserves continuity restore and exact resumed sample at 6.
  await act(async () => {
    await mounted.advancedState.flush();
    await session.history('undo');
  });
  const undoneSlices = projectQuickEditSourceStyles(mounted.editor.items, segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(undoneSlices, 4)).toMatchObject({
    styleId: 'outer',
    freezeId: 'freeze-1',
    continuity: true,
  });
  await act(async () => {
    await session.history('redo');
  });
  const redone = mounted.editor.items[0]!;
  expect(redone.visualAnchor).toEqual([{ start: 4, end: 6, offset: 0, rate: 1 }]);
  const redoneSlices = projectQuickEditSourceStyles([redone], segments);
  expect(resolveQuickEditSourceStyleSliceAtTime(redoneSlices, 4)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(redoneSlices, 6)).toMatchObject({
    styleId: 'outer',
    start: 6,
    sourceStart: 4,
  });

  // Split anchors adjacent at freeze source time due to speed keep continuity and trim cleanly.
  const speedEdit: ReviewEdit = {
    id: 'speed-1',
    kind: 'speed',
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
    rate: 2,
    audio: 'speed',
  };
  const rateEdits: ReviewEdit[] = [speedEdit, freezeEdit];
  const rateDisplay = createReviewDisplayMap(10, rateEdits);
  const rateSegments = buildReviewTimeMap(10, rateEdits);
  const splitOuter = requireStyle({
    id: 'split-outer',
    placement: {
      start: 1,
      end: 4,
      visualAnchor: [
        { start: 2, end: 4, offset: 0, rate: 2 },
        { start: 4, end: 6, offset: 1, rate: 1 },
      ],
    },
    appearance: { background: solid('#123456ff') },
  });
  const splitEndTrim = planSourceStyleDisplayEdit({
    style: splitOuter,
    styles: [splitOuter],
    display: rateDisplay,
    edge: 'end',
    currentRange: { start: 2, end: 8 },
    requestedRange: { start: 2, end: 4.5 },
  });
  expect(splitEndTrim).toMatchObject({ start: 2, end: 4.5 });
  expect(splitEndTrim!.placement.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 2 },
    { start: 0, end: 0.5, offset: 1, rate: 1, freezeId: 'freeze-1', sourceTime: 4 },
  ]);

  const rateAdvanced = createQuickEditAdvancedState();
  rateAdvanced.sourceStyles = [splitOuter];
  const rateSession = createSession({ advanced: rateAdvanced, edits: rateEdits });
  const rateMounted = mountSourceStyles({ session: rateSession, edits: rateEdits });
  await rateMounted.render();
  await act(async () => {
    committed = await rateMounted.editor.moveOrResize('split-outer', { start: 6, end: 8 }, 'start');
  });
  expect(committed).toBe(true);
  const rateTrimmed = rateMounted.editor.items[0]!;
  expect(rateTrimmed.visualAnchor).toEqual([{ start: 4, end: 6, offset: 0, rate: 1 }]);
  const rateSlices = projectQuickEditSourceStyles([rateTrimmed], rateSegments);
  expect(resolveQuickEditSourceStyleSliceAtTime(rateSlices, 2)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(rateSlices, 3.999)).toBeNull();
  expect(resolveQuickEditSourceStyleSliceAtTime(rateSlices, 4)).toMatchObject({
    styleId: 'split-outer',
    start: 4,
    end: 6,
    sourceStart: 4,
    sourceEnd: 6,
  });
});

it('toggles inheritance per family and preserves custom Off through Undo', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.background = solid('#112233ff');
  advanced.windowHeader = macHeader;
  advanced.sourceFilters = blurFilters();
  const session = createSession({ advanced });
  let editable = true;
  const mounted = mountSourceStyles({ session, time: 1, canEdit: () => editable });
  await mounted.render();

  await act(async () => {
    expect(mounted.editor.add()).toBe(true);
  });
  const id = mounted.editor.items[0]!.id;

  // All three families start live-inherited; per-family edit, preview, and import are blocked.
  const file = new File(['img'], 'bg.png', { type: 'image/png' });
  await act(async () => {
    mounted.editor.previewBackground(id, { color: '#ff0000ff' });
    mounted.editor.updateBackground(id, { color: '#ff0000ff' });
    mounted.editor.updateWindowHeader(id, macHeader);
    mounted.editor.updateSourceFilters(id, blurFilters());
    await mounted.editor.importBackgroundImage(id, file, 'origin-media');
  });
  expect(mounted.editor.backgroundPreview).toBeNull();
  expect(mocks.import).not.toHaveBeenCalled();
  expect(mounted.editor.items[0]).toMatchObject({
    id,
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  });
  expect(mounted.editor.items[0]!.background).toBeUndefined();
  expect(mounted.editor.items[0]!.windowHeader).toBeUndefined();
  expect(mounted.editor.items[0]!.sourceFilters).toBeUndefined();

  // Updating global state before opting into custom copies the latest global values (or absent for Custom Off).
  await act(async () => {
    mounted.advancedState.setBackground(() => solid('#445566ff'));
    mounted.advancedState.setWindowHeader(undefined);
    mounted.advancedState.setSourceFilters(undefined);
  });
  await act(async () => {
    expect(mounted.editor.setFamilyInherited(id, 'background', false)).toBe(true);
  });
  expect(mounted.editor.items[0]!.background).toEqual(solid('#445566ff'));
  expect(mounted.editor.items[0]!.inherit).toEqual({
    windowHeader: true,
    sourceFilters: true,
  });

  await act(async () => {
    expect(mounted.editor.setFamilyInherited(id, 'windowHeader', false)).toBe(true);
    expect(mounted.editor.setFamilyInherited(id, 'sourceFilters', false)).toBe(true);
  });
  const customOff = mounted.editor.items[0]!;
  expect(customOff.inherit).toBeUndefined();
  expect(isQuickEditSourceStyleFamilyInherited(customOff, 'windowHeader')).toBe(false);
  expect(isQuickEditSourceStyleFamilyInherited(customOff, 'sourceFilters')).toBe(false);
  expect(customOff.windowHeader).toBeUndefined();
  expect(customOff.sourceFilters).toBeUndefined();

  // Edit custom header, filters, and start a background preview, then switch background back to inherit.
  await act(async () => {
    mounted.editor.updateWindowHeader(id, macHeader);
    mounted.editor.updateSourceFilters(id, blurFilters());
    mounted.editor.previewBackground(id, { color: '#abcdef00' });
  });
  expect(mounted.editor.backgroundPreview?.styleId).toBe(id);

  await act(async () => {
    expect(mounted.editor.setFamilyInherited(id, 'background', true)).toBe(true);
  });
  expect(mounted.editor.backgroundPreview).toBeNull();
  const reInherited = mounted.editor.items[0]!;
  expect(reInherited.inherit).toEqual({ background: true });
  expect(reInherited.background).toBeUndefined();
  expect(reInherited.windowHeader).toEqual(macHeader);
  expect(reInherited.sourceFilters).toEqual(blurFilters());

  // Redundant toggle, missing id, and !canEdit() refuse without mutating state.
  expect(mounted.editor.setFamilyInherited(id, 'background', true)).toBe(false);
  expect(mounted.editor.setFamilyInherited('missing', 'background', false)).toBe(false);
  editable = false;
  await mounted.render();
  expect(mounted.editor.setFamilyInherited(id, 'windowHeader', true)).toBe(false);
  expect(mounted.editor.items[0]).toEqual(reInherited);

  // Discrete history: flushing and undoing restores the previous custom background in one step.
  editable = true;
  await mounted.render();
  await act(async () => {
    await mounted.advancedState.flush();
    await session.history('undo');
  });
  const undone = mounted.editor.items[0]!;
  expect(undone.inherit).toBeUndefined();
  expect(undone.background).toEqual(solid('#445566ff'));
  expect(undone.windowHeader).toEqual(macHeader);
  expect(undone.sourceFilters).toEqual(blurFilters());
  await act(async () => {
    await session.history('redo');
  });
  expect(mounted.editor.items[0]!.inherit).toEqual({ background: true });
  expect(mounted.editor.items[0]!.background).toBeUndefined();
});

it('validates both edge transitions and preserves them across move and resize', async () => {
  const glSelection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;
  const session = createSession();
  let editable = true;
  const mounted = mountSourceStyles({ session, time: 1, canEdit: () => editable });
  await mounted.render();

  await act(async () => {
    expect(mounted.editor.add()).toBe(true);
  });
  const id = mounted.editor.items[0]!.id;

  const dissolveEnter: QuickEditSourceStyleTransition = { type: 'dissolve', duration: 0.5 };
  const fadeExit: QuickEditSourceStyleTransition = {
    type: 'fade-black',
    duration: 0.75,
    color: '#112233ff',
  };
  const glEnter: QuickEditSourceStyleTransition = {
    type: 'gl',
    duration: 0.6,
    selection: glSelection,
    easing: 'EASE_IN_OUT',
  };

  await act(async () => {
    expect(mounted.editor.updateTransition(id, 'enter', dissolveEnter)).toBe(true);
    expect(mounted.editor.updateTransition(id, 'exit', fadeExit)).toBe(true);
  });
  expect(mounted.editor.items[0]!.enter).toEqual(dissolveEnter);
  expect(mounted.editor.items[0]!.exit).toEqual(fadeExit);
  expect(mounted.editor.items[0]!.inherit).toEqual({
    background: true,
    windowHeader: true,
    sourceFilters: true,
  });

  // Invalid transition payloads, missing id, and !canEdit() reject atomically without mutating prior state.
  const beforeInvalid = mounted.editor.items[0]!;
  for (const invalid of [
    { type: 'dissolve', duration: 0 },
    { type: 'dissolve', duration: -1 },
    { type: 'dissolve', duration: 61 },
    { type: 'dissolve', duration: Number.NaN },
    { type: 'dissolve', duration: 0.5, before: 0.25 },
    { type: 'fade-black', duration: 0.5, color: '#123' },
    { type: 'unknown', duration: 0.5 },
  ]) {
    expect(
      mounted.editor.updateTransition(
        id,
        'enter',
        invalid as unknown as QuickEditSourceStyleTransition
      )
    ).toBe(false);
  }
  expect(mounted.editor.updateTransition('missing', 'enter', glEnter)).toBe(false);
  expect(mounted.editor.items[0]).toEqual(beforeInvalid);

  editable = false;
  await mounted.render();
  expect(mounted.editor.updateTransition(id, 'enter', glEnter)).toBe(false);
  expect(mounted.editor.items[0]).toEqual(beforeInvalid);

  editable = true;
  await mounted.render();
  await act(async () => {
    expect(mounted.editor.updateTransition(id, 'enter', glEnter)).toBe(true);
  });
  expect(mounted.editor.items[0]!.enter).toEqual(glEnter);
  expect(mounted.editor.items[0]!.exit).toEqual(fadeExit);

  // Move and edge resize preserve both inheritance flags and enter/exit transitions.
  await act(async () => {
    expect(mounted.editor.moveOrResize(id, { start: 3, end: 5 }, 'move')).toBe(true);
    expect(mounted.editor.moveOrResize(id, { start: 3, end: 6 }, 'end')).toBe(true);
  });
  const movedAndResized = mounted.editor.items[0]!;
  expect(movedAndResized.start).toBeCloseTo(3);
  expect(movedAndResized.end).toBeCloseTo(6);
  expect(movedAndResized.inherit).toEqual({
    background: true,
    windowHeader: true,
    sourceFilters: true,
  });
  expect(movedAndResized.enter).toEqual(glEnter);
  expect(movedAndResized.exit).toEqual(fadeExit);

  // Clearing one edge preserves the other edge and supports discrete undo.
  await act(async () => {
    expect(mounted.editor.updateTransition(id, 'enter', null)).toBe(true);
  });
  expect(mounted.editor.items[0]!.enter).toBeUndefined();
  expect(mounted.editor.items[0]!.exit).toEqual(fadeExit);

  await act(async () => {
    await mounted.advancedState.flush();
    await session.history('undo');
  });
  expect(mounted.editor.items[0]!.enter).toEqual(glEnter);
  expect(mounted.editor.items[0]!.exit).toEqual(fadeExit);
});

it('passes preserve intent when creating a source style while keeping explicit select default', async () => {
  const session = createSession();
  const selectSpy = vi.fn();
  let editor!: ReviewSourceStyleEditor;
  function Probe() {
    const advancedState = useReviewAdvanced(session);
    const commands = createReviewCommandFixture(() => ({
      session,
      duration: 10,
      time: 2,
      document: session.getSnapshot().document,
      advanced: advancedState.advanced,
      selection: { kind: 'none' },
      timelineSelection: { kind: 'point', time: 2 },
    }));
    const backgroundImport = useReviewBackgroundImport({
      advanced: advancedState,
      session,
      allowed: () => true,
      isTargetActive: () => true,
    });
    editor = useReviewSourceStyles({
      commands,
      session,
      advanced: advancedState.advanced,
      advancedState,
      sourceDuration: 10,
      edits: [],
      time: 2,
      selection: { kind: 'none' },
      select: selectSpy,
      backgroundImport,
      canEdit: () => true,
    });
    return null;
  }
  await act(async () => root.render(<Probe />));
  await act(async () => {
    expect(editor.add()).toBe(true);
  });
  const createdId = editor.items[0]!.id;
  expect(selectSpy).toHaveBeenLastCalledWith(
    { kind: 'source-style', id: createdId },
    expect.anything(),
    { kind: 'preserve' }
  );

  selectSpy.mockClear();
  await act(async () => {
    editor.select(createdId);
  });
  expect(selectSpy).toHaveBeenLastCalledWith(
    { kind: 'source-style', id: createdId },
    expect.anything()
  );
});
