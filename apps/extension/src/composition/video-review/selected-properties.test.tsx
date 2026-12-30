// @vitest-environment jsdom
import { useGlTransitionCatalog } from '../gl-transition-presets/catalog';
import {
  createGlCatalogFixture,
  createImportedGlCatalogFixture,
} from '../gl-transition-presets/catalog.test-support';
import {
  GL_TRANSITIONS,
  createGlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import { TextEncoder as NodeTextEncoder } from 'node:util';
import '../persistence/infrastructure/indexed-db/fake-indexed-db.test-support';
import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { DB_VERSION } from '../persistence/infrastructure/indexed-db/core.stores';
import { handleDatabaseUpgrade } from '../persistence/infrastructure/indexed-db/upgrade/core';
import { installPersistenceLockManagerForTests } from '../persistence/infrastructure/mutation-barrier';
import { createRecordingCursorTrajectoryStore } from '../persistence/recordings/cursor-trajectory/store';
import { createCursorTrajectoryBlockPacker } from '../../features/video/project/cursor-trajectory/blocks';
import { createReviewRecordingHistoryProject } from '../../workflows/video-review/recording-review';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { useReviewZoomEditor } from './zoom-editor';
import type { RecordingTelemetryEntry } from '../persistence/recordings/contracts';
import type { RecordingCursorTrajectoryStoreDependencies } from '../persistence/recordings/cursor-trajectory/contracts';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import type { CursorTrajectoryDescriptor } from '../../features/video/project/cursor-trajectory/types';
import type { CompositionJoinSettings } from '../../features/video/project/scene/composition-join';
import { act, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ReviewJoinFields,
  ReviewSelectedProperties,
  reviewSelectionIcon,
  reviewSelectionLabel,
  createReviewInspectorEditCommands,
} from './selected-properties';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import {
  anchorReviewVisualDisplay,
  anchorReviewVisualSource,
} from '../../features/video/review/visual-anchor';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { Keyboard, Mouse, Palette } from 'lucide-react';
import type { ReviewSourceStyleEditor } from './use-source-styles';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../features/video/project/motion/spatial';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  MAX_QUICK_EDIT_FOCUS_KEYS,
  evaluateQuickEditSpotlightKeyAtPhase,
} from '../../features/video/review/advanced/focus-keyframes';
import { resolveEditableFocusTarget, ReviewFocusPointsSection } from './focus-keyframe-panel';
import {
  ReviewInspectorActionTrayContext,
  ReviewInspectorPresentation,
} from './inspector-sections';
import { ReviewZoomInspector } from './zoom-inspector';
import * as panels from './advanced-panels';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { ReviewSequenceContext } from './use-sequence';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMaterial } from '../../workflows/video-review/sequence-media';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    key === 'gallery.videoReview.presetDrawerCount' ? '{visible} / {total}' : key,
}));
const archive = vi.hoisted(() => ({
  dependencies: undefined as RecordingCursorTrajectoryStoreDependencies | undefined,
  realSource: false,
  mini: vi.fn<(props: ComponentProps<typeof import('./zoom-preview').ReviewZoomPreview>) => void>(),
  results: [] as boolean[],
  availabilityOwners: 0,
  historyOwners: 0,
  historyReads: 0,
  override: undefined as
    | ReturnType<
        typeof import('../../workflows/video-review/cursor-trajectory').createRecordingCursorAvailabilityReader
      >['available']
    | undefined,
  calls: [] as Parameters<
    ReturnType<
      typeof import('../../workflows/video-review/cursor-trajectory').createRecordingCursorAvailabilityReader
    >['available']
  >[],
}));
vi.mock('../../workflows/video-review/cursor-trajectory', async (original) => {
  const actual = await original<typeof import('../../workflows/video-review/cursor-trajectory')>();
  return {
    ...actual,
    createRecordingCursorAvailabilityReader: () => {
      archive.availabilityOwners++;
      const reader = actual.createRecordingCursorAvailabilityReader(archive.dependencies);
      return {
        ...reader,
        available: (...args: Parameters<typeof reader.available>) => {
          archive.calls.push(args);
          return (archive.override ? archive.override(...args) : reader.available(...args)).then(
            (value) => {
              archive.results.push(value);
              return value;
            }
          );
        },
      };
    },
  };
});
vi.mock('../../workflows/video-review/recording-review', async (original) => {
  const actual = await original<typeof import('../../workflows/video-review/recording-review')>();
  return {
    ...actual,
    createReviewRecordingHistorySource: (
      ...args: Parameters<typeof actual.createReviewRecordingHistorySource>
    ) => {
      archive.historyOwners++;
      const reader = actual.createReviewRecordingHistorySource(
        args[0],
        args[1],
        archive.dependencies,
        args[3]
      );
      return {
        ...reader,
        read: (...readArgs: Parameters<typeof reader.read>) => {
          archive.historyReads++;
          return reader.read(...readArgs);
        },
      };
    },
  };
});
vi.mock('./zoom-preview', () => ({
  ReviewZoomPreview: (props: ComponentProps<typeof import('./zoom-preview').ReviewZoomPreview>) => {
    archive.mini(props);
    return (
      <button data-preview-id={props.region.id} onClick={() => props.onChange({ centerX: 0.3 })}>
        Mini preview navigation
      </button>
    );
  },
}));
vi.mock('./use-zoom-preview-source', async (original) => {
  const actual = await original<typeof import('./use-zoom-preview-source')>();
  return {
    useZoomPreviewSource: (file: File | null) =>
      actual.useZoomPreviewSource(archive.realSource ? file : null),
  };
});
vi.mock('./edit-range-fields', () => ({ ReviewEditRangeFields: () => null }));
vi.mock('./controls', async (original) => ({
  ...(await original<typeof import('./controls')>()),
  ReviewDetails: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
// Real control focus/Escape/blur is covered in the browser. This adapter exercises
// the inspector's draft, coupled values and asynchronous commit boundary directly.
vi.mock('../../ui/compact-inspector-controls', async (original) => ({
  ...(await original<typeof import('../../ui/compact-inspector-controls')>()),
  ColorField: (props: { label: string; value: string; onChange(value: string): void }) => (
    <input
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
  SelectField: (props: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange(value: string): void;
  }) => (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  NumericRow: (props: {
    label: string;
    value: number;
    disabled?: boolean;
    onPreviewValue(value: number): void;
    onCommitValue(value: number): void;
  }) => (
    <input
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={(event) => props.onPreviewValue(Number(event.target.value))}
      onBlur={(event) => props.onCommitValue(Number(event.target.value))}
    />
  ),
}));

let cleanup: (() => void) | undefined;
afterEach(async () => {
  await act(async () => cleanup?.());
  cleanup = undefined;
  vi.unstubAllGlobals();
  archive.dependencies = undefined;
  archive.realSource = false;
  archive.mini.mockClear();
  archive.override = undefined;
  archive.calls.length = 0;
  archive.results.length = 0;
  archive.availabilityOwners = archive.historyOwners = archive.historyReads = 0;
  installPersistenceLockManagerForTests(null);
  for (const database of databases.splice(0)) {
    database.db.close();
    await deleteDB(database.name);
  }
});
function mount(
  transition?: CompositionJoinSettings,
  options: { phase?: 'exporting' | 'publishing'; tray?: HTMLElement; standalone?: boolean } = {}
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const edit: Extract<ReviewEdit, { kind: 'cut' }> = {
    id: 'cut',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    ...(transition ? { transition } : {}),
  };
  const change = vi.fn<(value: CompositionJoinSettings | null) => Promise<boolean>>(
    async (value) => {
      if (value) edit.transition = value;
      else delete edit.transition;
      return true;
    }
  );
  const props = {
    selection: { kind: 'edit', id: edit.id },
    advanced: {
      ...createQuickEditAdvancedState(),
      ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' },
    },
    editing: {
      selected: edit,
      exporter: { phase: options.phase ?? 'idle', index: null },
      commands: {
        changeTransition: (_id: string, value: CompositionJoinSettings | null) => change(value),
      },
    },
    resource: {
      source: { duration: 6 },
      file: null,
      session: { getSnapshot: () => ({ document: { edits: [edit] } }) },
    },
    busy: false,
  } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ReviewInspectorActionTrayContext value={options.tray ?? null}>
        {options.standalone ? (
          <ReviewJoinFields
            standalone
            value={transition ?? null}
            disabled={false}
            onChange={change}
          />
        ) : (
          <ReviewSelectedProperties {...props} />
        )}
      </ReviewInspectorActionTrayContext>
    )
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const input = (field: 'Duration' | 'Before' | 'After') => {
    const key = field === 'Duration' ? 'zoomTransitionDuration' : `cutTransition${field}`;
    return host.querySelector<HTMLInputElement>(`input[aria-label="gallery.videoReview.${key}"]`)!;
  };
  const draft = async (field: 'Duration' | 'Before' | 'After', value: number) => {
    const node = input(field);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        node,
        String(value)
      );
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const commit = (field: 'Duration' | 'Before' | 'After') =>
    act(async () => input(field).dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  return { host, edit, change, input, draft, commit };
}

it('scales both sides with total duration and commits asymmetric side changes independently', async () => {
  const view = mount({ type: 'dissolve', before: 0.25, after: 0.75 });
  await view.draft('Duration', 2);
  expect(view.change).not.toHaveBeenCalled();
  expect(view.input('Before').value).toBe('0.5');
  expect(view.input('After').value).toBe('1.5');
  await view.commit('Duration');
  expect(view.change).toHaveBeenLastCalledWith({ type: 'dissolve', before: 0.5, after: 1.5 });
  await view.draft('Before', 0);
  await view.commit('Before');
  expect(view.change).toHaveBeenLastCalledWith({ type: 'dissolve', before: 0, after: 1.5 });
  await view.draft('After', 0);
  await view.commit('After');
  expect(view.change).toHaveBeenLastCalledWith(null);
});

it('puts the standalone split before GL controls and keeps the total duration fixed', async () => {
  const initial = {
    type: 'gl' as const,
    selection: createGlTransitionSelection('Revolve')!,
    easing: 'LINEAR' as const,
    before: 0.5,
    after: 0.5,
  };
  const view = mount(initial, { standalone: true });
  const shader = view.host.querySelector('[data-ui="shared.ui.gl-transition-fields"]')!;
  expect(view.input('Duration')).toBeNull();
  expect(view.input('After').compareDocumentPosition(shader)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING
  );
  await view.draft('Before', 0.75);
  expect(view.input('After').value).toBe('0.25');
  await view.commit('Before');
  expect(view.change).toHaveBeenCalledExactlyOnceWith({ ...initial, before: 0.75, after: 0.25 });
});

it.each(['exporting', 'publishing'] as const)(
  'locks cut timing and menu deletion while %s',
  (phase) => {
    const tray = document.createElement('div');
    const view = mount({ type: 'dissolve', before: 0.25, after: 0.75 }, { phase, tray });
    const remove = tray.querySelector<HTMLButtonElement>('[data-selection-action="delete"]');
    expect(remove?.disabled).toBe(true);
    expect(view.input('Duration').disabled).toBe(true);
    expect(view.input('Before').disabled).toBe(true);
    expect(view.input('After').disabled).toBe(true);
  }
);

it('disables the inspector during a pending save and restores authored values when it fails', async () => {
  const view = mount({ type: 'fade-black', before: 0.5, after: 0.5 });
  let finish!: (result: boolean) => void;
  view.change.mockReturnValue(
    new Promise<boolean>((resolve) => {
      finish = resolve;
    })
  );
  await view.draft('Duration', 2);
  await view.commit('Duration');
  const fields = view.host.querySelector<HTMLFieldSetElement>(
    '[data-ui="gallery.videoReview.cutTransition"]'
  )!;
  expect(fields.disabled).toBe(true);
  expect(fields.getAttribute('aria-busy')).toBe('true');
  expect(view.input('Duration').disabled).toBe(true);
  await act(async () => finish(false));
  expect(fields.getAttribute('aria-busy')).toBe('false');
  expect(view.input('Duration').disabled).toBe(false);
  expect(view.input('Duration').value).toBe('1');
  expect(view.edit.transition).toEqual({ type: 'fade-black', before: 0.5, after: 0.5 });
});

it('creates default side lengths from none and switches the type without losing authored lengths', async () => {
  const view = mount();
  await chooseTransition(view.host, 'dissolve', 'cutDissolve');
  expect(view.change).toHaveBeenLastCalledWith({ type: 'dissolve', before: 0.25, after: 0.25 });
  await chooseTransition(view.host, 'fade-black', 'cutFadeColor');
  expect(view.change).toHaveBeenLastCalledWith({ type: 'fade-black', before: 0.25, after: 0.25 });
  await chooseTransition(view.host, 'none', 'transitionNone');
  expect(view.change).toHaveBeenLastCalledWith(null);
});

it('commits an opaque custom transition color through the existing edit command', async () => {
  const view = mount({ type: 'fade-black', before: 0.5, after: 0.5 });
  const input = view.host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.cutTransitionColor"]'
  )!;
  expect(input.value).toBe('#000000');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '#1248a0'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(view.change).toHaveBeenLastCalledWith({
    type: 'fade-black',
    before: 0.5,
    after: 0.5,
    color: '#1248a0',
  });
  expect(view.edit.transition?.color).toBe('#1248a0');
});

it('keeps inspector titles specific to the selected lane and focus type', () => {
  type State = Parameters<typeof reviewSelectionLabel>[0];
  const state = {
    markers: [],
    advanced: {
      zoom: {
        regions: [{ id: 'border', border: {} }, { id: 'spotlight', spotlight: {} }, { id: 'zoom' }],
      },
    },
    editing: { selected: { kind: 'cut' } },
  };
  const cases = [
    [{ kind: 'text', id: 'text' }, 'textFragment'],
    [{ kind: 'webcam' }, 'webcam'],
    [{ kind: 'webcam-position' }, 'webcam'],
    [{ kind: 'webcam-hidden' }, 'webcam'],
    [{ kind: 'zoom', id: 'border' }, 'focusBorder'],
    [{ kind: 'zoom', id: 'spotlight' }, 'focusSpotlight'],
    [{ kind: 'zoom', id: 'zoom' }, 'zoomRegionLabel'],
    [{ kind: 'zoom', id: 'missing' }, 'zoomRegionLabel'],
    [{ kind: 'zoom-link' }, 'zoomLinkSettings'],
    [{ kind: 'original-audio' }, 'originalAudioRange'],
    [{ kind: 'audio', lane: 'voiceover' }, 'audioVoiceover'],
    [{ kind: 'audio', lane: 'music' }, 'audioMusic'],
    [{ kind: 'source-style', id: 'style-1' }, 'overlayStyle'],
    [{ kind: 'edit', id: 'cut' }, 'cutLabel'],
  ] as const;
  for (const [selection, label] of cases)
    expect(reviewSelectionLabel({ ...state, selection } as unknown as State)).toBe(
      `gallery.videoReview.${label}`
    );
  expect(
    reviewSelectionIcon({
      ...state,
      selection: { kind: 'source-style', id: 'style-1' },
    } as unknown as State)
  ).toBe(Palette);
  expect(
    reviewSelectionLabel({ ...state, selection: { kind: 'none' } } as unknown as State)
  ).toBeUndefined();
  expect(
    reviewSelectionLabel({
      ...state,
      selection: { kind: 'edit' },
      editing: { selected: { kind: 'speed' } },
    } as unknown as State)
  ).toBe('gallery.videoReview.speedMode');
});

it('resolves an action title and icon by full reference and tolerates a missing selection', () => {
  type State = Parameters<typeof reviewSelectionLabel>[0];
  const state = {
    markers: [
      { ref: { kind: 'cursor', id: 'one' }, eventType: 'cursor' },
      { ref: { kind: 'action', id: 'other' }, eventType: 'KEY' },
      { ref: { kind: 'action', id: 'one' }, eventType: 'CLICK' },
      { ref: { kind: 'signal', id: 'one' }, eventType: 'typing', start: 2, end: 5 },
    ],
    selection: { kind: 'telemetry', ref: { kind: 'action', id: 'one' } },
  } as unknown as State;
  expect(reviewSelectionLabel(state)).toBe('gallery.videoReview.eventClick');
  expect(reviewSelectionIcon(state)).toBe(Mouse);
  expect(
    reviewSelectionIcon({
      ...state,
      selection: { kind: 'telemetry', ref: { kind: 'signal', id: 'one' } },
    })
  ).toBe(Keyboard);
  expect(reviewSelectionLabel({ ...state, markers: [] })).toBe('gallery.videoReview.telemetry');
  expect(
    reviewSelectionLabel({
      ...state,
      selection: { kind: 'edit', id: 'missing' },
      editing: {},
    } as State)
  ).toBeUndefined();
});

const databases: { name: string; db: IDBPDatabase }[] = [];
let sequence = 0;
async function desktopArchive(distant = false) {
  // The fake IndexedDB structured clone uses Node typed arrays in this mounted DOM test.
  vi.stubGlobal('Uint8Array', new NodeTextEncoder().encode('').constructor);
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  const name = `desktop-selected-${++sequence}`;
  const db = await openDB(name, DB_VERSION, { upgrade: handleDatabaseUpgrade });
  databases.push({ name, db });
  archive.dependencies = {
    database: async () => db,
    mintGeneration: () => `generation-${sequence}`,
  };
  const identity = { recordingId: 'desktop-recording', trajectoryId: 'c'.repeat(32) };
  const source = {
    width: 2560,
    height: 1440,
    duration: 26.283316666666664,
    size: 10,
    mimeType: 'video/mp4',
  };
  const store = createRecordingCursorTrajectoryStore(archive.dependencies),
    writer = await store.begin(identity, { width: source.width, height: source.height });
  const packer = createCursorTrajectoryBlockPacker(identity.recordingId, identity.trajectoryId);
  const start = (segmentId: number, activeTimeUs: number) =>
    packer.append({
      kind: 'segment',
      segmentId,
      activeTimeUs,
      reason: segmentId ? 'resume' : 'start',
      width: source.width,
      height: source.height,
      clock: {
        source: 'windows-message-time',
        timestampQuantumUs: 1000,
        resolutionBoundUs: null,
        mappingUncertaintyUs: null,
      },
    });
  const blocks = start(0, 0);
  let segmentId = 0;
  let observationSeq = 0;
  const observe = (time: number, x: number, y: number) =>
    blocks.push(
      ...packer.append({
        kind: 'sample',
        segmentId,
        observationSeq: observationSeq++,
        activeTimeUs: Math.round(time * 1e6),
        xQ8: x * 256,
        yQ8: y * 256,
        observed: true,
        visible: true,
        event: 'move',
        button: 'none',
        relatedObservationSeq: null,
        anchors: [],
      })
    );
  observe(2.5, 688, 202);
  observe(4.2, 1230, 698);
  observe(6.7, 900, 300);
  if (distant) {
    // Each pause seals a block. Reading a window also admits its two adjacent blocks.
    for (const time of [7, 10, 12, 14, 16, 18, 21, 24]) {
      const activeTimeUs = time * 1e6;
      blocks.push(...packer.append({ kind: 'boundary', segmentId, activeTimeUs, reason: 'pause' }));
      blocks.push(...start(++segmentId, activeTimeUs));
      observe(time, time >= 18 ? 2220 : 650, 694);
      observe(time + 1, time >= 18 ? 2310 : 710, 698);
    }
  }
  blocks.push(
    ...packer.append({ kind: 'boundary', segmentId, activeTimeUs: 26303162, reason: 'stop' }),
    ...packer.finish()
  );
  for (const block of blocks) await store.append(writer, block);
  await store.finalize(writer, packer.summary(), 'complete');
  const cursorTrajectory: CursorTrajectoryDescriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: identity.trajectoryId,
    state: 'complete',
    finalized: true,
    ...packer.summary(),
  };
  const telemetry: RecordingTelemetryEntry = {
    recordingId: identity.recordingId,
    captureMode: 'SCREEN',
    displaySurface: 'monitor',
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    createdAt: 1,
    updatedAt: 1,
    viewport: { width: 2560, height: 1440, devicePixelRatio: 1, scrollX: 0, scrollY: 0 },
    cursorTrajectory,
  };
  const project = createReviewRecordingHistoryProject(telemetry, source, 'desktop.mp4');
  if (!project) throw Error('Missinghistoryproject');
  return { source, telemetry, project, store, identity };
}
async function mountDesktop(
  options: {
    retired?: boolean;
    appendedFocus?: boolean;
    execution?: ReturnType<typeof prepareSequenceExecution>;
    singleFileClock?: boolean;
    distant?: boolean;
    playback?: boolean;
    spatial?: boolean;
    edits?: ReviewEdit[];
    inlinePath?: CursorFocusPath;
  } = {}
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const data = await desktopArchive(options.distant);
  if (options.retired) await data.store.retire(data.identity);
  const initial = options.spatial
    ? {
        ...createQuickEditZoomRegion({ id: 'desktop-3d', at: 2, duration: 2 }),
        effect: '3d' as const,
        cursorComposition: { mode: 'left' as const, amount: 0.5, smoothness: 0.5 },
        sourceAnchor: { start: 2, end: 6 },
      }
    : createQuickEditZoomRegion({
        id: 'desktop-zoom',
        at: 2.48433516957656,
        duration: 4.335718703592214,
      });
  let advanced = {
    ...createQuickEditAdvancedState(),
    ui: {
      ...createQuickEditAdvancedState().ui,
      mode: 'advanced' as const,
      modeSelectionPending: false,
      tracks: { ...createQuickEditAdvancedState().ui.tracks, zoom: true },
    },
    zoom: { enabled: true, regions: [initial] },
    ...(options.inlinePath ? { cursorFocusPath: options.inlinePath } : {}),
  };
  if (options.distant) {
    advanced.zoom.regions = [{ ...initial, start: 0, end: 26, followCursor: true }];
  }
  if (options.appendedFocus) {
    const start = 28;
    const end = 32;
    advanced.focusTimeline = buildReviewTimeMap(end, []);
    advanced.zoom.regions = [
      {
        ...initial,
        start,
        end,
        visualAnchor: [{ start, end, offset: 0, rate: 1 }],
        keys: [0, 0.25, 1].map((at, index) => ({
          id: 'key-' + index,
          at,
          family: 'zoom' as const,
          transform: initial.transform,
        })),
      },
    ];
  }
  const setZoom = vi.fn(
    (update: Parameters<Parameters<typeof useReviewZoomEditor>[0]['setZoom']>[0]) => {
      advanced = {
        ...advanced,
        zoom: typeof update === 'function' ? update(advanced.zoom) : update,
      };
    }
  );
  const snapshot = { document: { edits: options.edits ?? [] } };
  const resource = {
    source: data.source,
    telemetry: data.telemetry,
    historyProject: options.inlinePath ? undefined : data.project,
    file: new File(['video'], 'desktop.mp4', { type: 'video/mp4' }),
    session: { getSnapshot: () => snapshot },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clock = 3;
  let selectedId = initial.id;
  let playback = options.playback
    ? {
        video: document.createElement('video'),
        camera: initial.transform,
        ...(options.singleFileClock && { source: { url: 'blob:file', time: 2, seekRevision: 7 } }),
      }
    : undefined;
  function Harness() {
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      setZoom,
      timelineDuration: options.appendedFocus ? 32 : data.source.duration,
      selection: selectedId,
      ...(options.appendedFocus ? { selectedKeyId: 'key-1' } : {}),
    });
    return (
      <ReviewSelectedProperties
        {...({
          selection: {
            kind: 'zoom',
            id: selectedId,
            keyId: options.appendedFocus ? 'key-1' : undefined,
          },
          advanced,
          zoom,
          resource,
          busy: false,
          editing: { exporter: { phase: 'idle', index: null } },
          markers: [],
          focusTime: clock,
          playback,
          audio: { selected: null },
          toSourceTime: (time: number) => time,
        } as unknown as ComponentProps<typeof ReviewSelectedProperties>)}
      />
    );
  }
  const listeners = new Set<() => void>();
  const presentation = {
    read: () => (options.singleFileClock ? clock - 1 : clock),
    readResult: () => clock,
    isPlaying: () => !!playback,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const render = () =>
    act(async () =>
      root.render(
        options.execution || options.singleFileClock ? (
          <ReviewPlaybackPresentationClockContext value={presentation}>
            <ReviewSequenceContext value={options.execution}>
              <Harness />
            </ReviewSequenceContext>
          </ReviewPlaybackPresentationClockContext>
        ) : (
          <Harness />
        )
      )
    );
  await render();
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const cursor = () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="editor.scene.cameraFollowCursor"]') ??
    [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'editor.scene.cameraFollowCursor'
    )!;
  return {
    ...data,
    host,
    render,
    replaceFile: () => {
      resource.file = new File(['replacement'], 'replacement.mp4');
    },
    cursor,
    setZoom,
    selectAnotherRegion: () => {
      const next = { ...initial, id: 'second-zoom', start: 10, end: 12 };
      advanced = { ...advanced, zoom: { ...advanced.zoom, regions: [initial, next] } };
      selectedId = next.id;
    },
    tick: (time: number) => {
      clock = time;
      for (const listener of listeners) listener();
    },
    pause: () => {
      playback = undefined;
      return render();
    },
    refreshEquivalentEdits: () => {
      snapshot.document.edits = [...snapshot.document.edits];
    },
    selectRange: (start: number, end: number) => {
      advanced = {
        ...advanced,
        zoom: {
          ...advanced.zoom,
          regions: advanced.zoom.regions.map((r) => ({ ...r, start, end })),
        },
      };
    },
    replaceSource: () => {
      const telemetry = { ...data.telemetry, recordingId: 'other-desktop' };
      const project = createReviewRecordingHistoryProject(telemetry, data.source, 'other.mp4');
      if (!project) throw Error('Missingnewsource');
      resource.telemetry = telemetry;
      resource.historyProject = project;
    },
    unmount: () => {
      cleanup?.();
      cleanup = undefined;
    },
    get advanced() {
      return advanced;
    },
  };
}

it('samples a material key past the first recording on the result timeline', async () => {
  const view = await mountDesktop({ appendedFocus: true });
  expect(view.host.querySelector('[data-preview-id]')).toBeTruthy();
  expect(archive.mini.mock.lastCall?.[0].focus?.time).toBe(29);
});

it('enables Cursor for a Desktop archive with null cursorTrack and prepares mini facts', async () => {
  const view = await mountDesktop();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.cursor().disabled).toBe(false);
  });
  act(() => view.cursor().click());
  await view.render();
  expect(view.advanced.zoom.regions[0]!.followCursor).toBe(true);
  await vi.waitFor(async () => {
    await act(async () => {});
    const props = archive.mini.mock.calls.at(-1)?.[0];
    expect(props?.focus?.regions[0]?.cursorFocus?.path.segments.length).toBeGreaterThan(0);
  });
  const prepared = archive.mini.mock.calls.at(-1)![0];
  const geometry = {
    source: view.source,
    output: view.source,
    background: view.advanced.background,
  };
  const before = evaluateQuickEditCameraAtTime(prepared.focus!.regions, 3, geometry),
    after = evaluateQuickEditCameraAtTime(prepared.focus!.regions, 4.5, geometry);
  expect(
    Math.hypot(before.centerX - after.centerX, before.centerY - after.centerY)
  ).toBeGreaterThan(0.02);
  expect(view.project.cursorTrack?.captureMode).toBe('embedded-fallback');
  expect(view.project.cursorTrack?.skin.hidden).toBe(true);
  expect(view.telemetry.cursorTrack).toBeNull();
  expect(view.project.cursorTrack?.samples).toEqual([]);
  expect(view.project.cursorTrack?.sourceObservations?.[0]?.samples).toEqual([]);
  expect(view.setZoom).toHaveBeenCalledOnce();
});

function openCursorSettings(host: HTMLElement) {
  if (
    host.querySelector('[data-ui="camera.composition"]') ||
    host.querySelector('[data-ui="gallery.videoReview.cameraControl"]')
  )
    return;
  const motionTab = host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]');
  if (motionTab) {
    act(() => motionTab.click());
    if (
      host.querySelector('[data-ui="camera.composition"]') ||
      host.querySelector('[data-ui="gallery.videoReview.cameraControl"]')
    )
      return;
  }
  const summary =
    host.querySelector<HTMLElement>('[data-camera-group="motion"] summary') ??
    [...host.querySelectorAll<HTMLElement>('[data-ui="focus.camera"] summary')].find((element) => {
      const label =
        element.querySelector('.sniptale-disclosure-label')?.textContent ?? element.textContent;
      return (
        label === 'gallery.videoReview.cameraMotionGroup' ||
        label === 'gallery.videoReview.cameraCursor'
      );
    });
  expect(summary).toBeDefined();
  act(() => summary!.click());
}

function cursorControlDisabled(host: HTMLElement): boolean | undefined {
  const composition = host.querySelector('[data-ui="camera.composition"]');
  if (composition) return composition.closest('fieldset')?.disabled;
  const button = [
    ...host.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cameraControl"] button'
    ),
  ].find((element) => element.textContent === 'gallery.videoReview.cameraControlCursor');
  return button?.disabled;
}

it('only admits 3D cursor observations in retained half-open source spans', async () => {
  archive.override = async (_project, { startTime, duration }) =>
    startTime <= 4 && 4 < startTime + duration;
  const view = await mountDesktop({
    spatial: true,
    edits: [
      { id: 'cut-middle', kind: 'cut', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
    ],
  });
  openCursorSettings(view.host);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.querySelector('[data-ui="camera.cursorStatus"]')).not.toBeNull();
  });
  expect(cursorControlDisabled(view.host)).toBe(true);
  expect(archive.calls.map(([, interval]) => interval)).toEqual([
    { startTime: 2, duration: 1 },
    { startTime: 5, duration: 1 },
  ]);
});

it('admits 3D from a visible native cursor observation after excluding a Cut', async () => {
  const view = await mountDesktop({
    spatial: true,
    edits: [
      { id: 'cut-middle', kind: 'cut', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
    ],
  });
  openCursorSettings(view.host);
  await vi.waitFor(async () => {
    await act(async () => {});
    const composition = view.host.querySelector('[data-ui="camera.composition"]');
    expect(composition?.closest('fieldset')?.disabled).toBe(false);
  });
  // The mini preview is mounted on the framing tab, not on the motion tab.
  act(() =>
    view.host.querySelector<HTMLButtonElement>('[role="tab"][id$="-framing-tab"]')!.click()
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(
      archive.mini.mock.lastCall?.[0].focus?.regions.some((region) => region.cursorFocus)
    ).toBe(true);
  });
  expect(archive.calls[0]?.[1]).toEqual({ startTime: 2, duration: 1 });
});

it.each([
  [5.5, true],
  [6, false],
])('admits a manual Cursor Focus path at %s only within the 3D span', async (start, available) => {
  const view = await mountDesktop({
    spatial: true,
    edits: [
      { id: 'cut-middle', kind: 'cut', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
    ],
    inlinePath: {
      version: 1,
      mode: 'fixed',
      smoothing: 0.5,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [
        {
          id: 'after-effect',
          binding: { kind: 'project' },
          start,
          end: 7,
          keys: [start, 7].map((time) => ({
            id: `key-${time}`,
            time,
            x: 0.7,
            y: 0.5,
            anchor: 'manual' as const,
            interpolation: 'linear' as const,
          })),
        },
      ],
    },
  });
  openCursorSettings(view.host);
  expect(cursorControlDisabled(view.host)).toBe(!available);
  const regions = archive.mini.mock.lastCall?.[0].focus?.regions ?? [];
  expect(regions.some((region) => region.cursorFocus)).toBe(available);
});

it('keeps Cursor enabled when an equivalent edit snapshot preserves the selected source interval', async () => {
  const view = await mountDesktop();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.cursor().disabled).toBe(false);
  });
  const reads = archive.calls.length;
  const pending = Promise.withResolvers<boolean>();
  archive.override = async () => pending.promise;
  view.refreshEquivalentEdits();
  await view.render();
  expect(view.cursor().disabled).toBe(false);
  expect(archive.calls).toHaveLength(reads);
  pending.resolve(false);
});

it('excludes a late selected-interval result and aborts the detached request on unmount', async () => {
  const finishes: ((available: boolean) => void)[] = [];
  archive.override = async () => new Promise<boolean>((resolve) => finishes.push(resolve));
  const view = await mountDesktop();
  expect(archive.calls[0]![1]).toEqual({
    startTime: 2.48433516957656,
    duration: 4.335718703592214,
  });
  expect(view.cursor().disabled).toBe(true);
  expect(view.host.querySelector('[data-ui="camera.cursorStatus"]')).toBeNull();
  view.selectRange(0, 0.5);
  await view.render();
  expect(archive.calls[0]![2]!.aborted).toBe(true);
  expect(archive.calls.at(-1)![1]).toEqual({ startTime: 0, duration: 0.5 });
  await act(async () => finishes[0]!(true));
  expect(view.cursor().disabled).toBe(true);
  await act(async () => finishes[1]!(false));
  expect(view.cursor().disabled).toBe(true);
  expect(view.host.querySelector('[data-ui="camera.cursorStatus"]')).toBeNull();
  expect(view.cursor().title).toBe('videoEditor.sidebar.cursorFocusUnavailable');
  view.selectRange(2.5, 6.5);
  await view.render();
  const signal = archive.calls.at(-1)![2]!;
  view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finishes[2]!(true));
  expect(view.setZoom).not.toHaveBeenCalled();
});
it('keeps authored follow when a retired or different archive source refuses new cursor admission', async () => {
  const view = await mountDesktop();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.cursor().disabled).toBe(false);
  });
  act(() => view.cursor().click());
  await view.render();
  expect(view.advanced.zoom.regions[0]!.followCursor).toBe(true);
  await view.store.retire(view.identity);
  view.selectRange(2.6, 6.6);
  await view.render();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.cursor().disabled).toBe(true);
  });
  expect(view.advanced.zoom.regions[0]!.followCursor).toBe(true);
  view.replaceSource();
  await view.render();
  expect(view.cursor().disabled).toBe(true);
  expect(view.advanced.zoom.regions[0]!.followCursor).toBe(true);
  expect(view.setZoom).toHaveBeenCalledOnce();
});

it('refuses a missing archived source without changing the stored manual region', async () => {
  const view = await mountDesktop({ retired: true });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(archive.results).toContain(false);
  });
  expect(view.cursor().disabled).toBe(true);
  expect(archive.mini.mock.calls.at(-1)![0].disabled).toBe(false);
  expect(view.advanced.zoom.regions[0]!.followCursor).toBeUndefined();
  expect(view.setZoom).not.toHaveBeenCalled();
});
it('ignores late availability from the source that the inspector replaced', async () => {
  const finishes: ((value: boolean) => void)[] = [];
  archive.override = async () => new Promise<boolean>((resolve) => finishes.push(resolve));
  const view = await mountDesktop();
  const original = archive.calls[0]![0];
  view.replaceSource();
  await view.render();
  expect(archive.calls[0]![2]!.aborted).toBe(true);
  expect(archive.calls.at(-1)![0]).not.toBe(original);
  await act(async () => finishes[0]!(true));
  expect(view.cursor().disabled).toBe(true);
  await act(async () => finishes[1]!(false));
  expect(view.cursor().disabled).toBe(true);
  expect(view.setZoom).not.toHaveBeenCalled();
});

it('follows a distant archive window during live focus and restores the editing window on pause', async () => {
  const view = await mountDesktop({ playback: true, singleFileClock: true, distant: true });
  const current = () => archive.mini.mock.calls.at(-1)![0];
  const keys = () =>
    current().focus?.regions[0]?.cursorFocus?.path.segments.flatMap((segment) =>
      segment.keys.map((key) => key.time)
    ) ?? [];
  const expectWindow = async (sampleTime: number) => {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(keys()).toContain(sampleTime);
    });
  };
  await act(async () => view.tick(5.2));
  await expectWindow(4.2);
  expect(keys().some((t) => t >= 22)).toBe(false);
  await act(async () => view.tick(23.2));
  await expectWindow(22);
  expect(current().playback?.source?.time).toBeCloseTo(22.2);
  expect(current().playback!.camera.centerX).toBeGreaterThan(0.5);
  await view.pause();
  await expectWindow(13);
  expect(current().sourceTime).toBeCloseTo(13);
  expect(keys().some((t) => t >= 22)).toBe(false);
});

it('samples a single file at source time and keeps preview gestures separate from accepted edits', async () => {
  const view = await mountDesktop({ playback: true, singleFileClock: true });
  const current = () => archive.mini.mock.calls.at(-1)![0];
  await act(async () => view.tick(4.5));
  expect(current().focus?.time).toBe(4.5);
  expect(current().playback?.source).toEqual({ url: 'blob:file', time: 3.5, seekRevision: 7 });
  await view.pause();
  const before = current().region.transform.centerX;
  act(() => current().onPreview!({ centerX: 0.4 }));
  expect(current().region.transform.centerX).toBeCloseTo(0.4);
  act(() => current().onPreview!(null));
  expect(current().region.transform.centerX).toBe(before);
  const edit = current().spatialEdit!;
  act(() => edit.onCommit('old', { centerX: 0.4 }));
  expect(view.setZoom).not.toHaveBeenCalled();
  act(() => edit.onCommit(edit.revision, { centerX: 0.4 }));
  expect(view.setZoom).toHaveBeenCalledOnce();
  expect(view.advanced.zoom.regions[0]!.transform.centerX).toBeCloseTo(0.4);
});

it('advances only the focus preview on transport ticks across an insert and restores the paused target', async () => {
  const first = sequenceFixture();
  const a = first.sources[0]!;
  const b = { ...a, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
  let serial = 0;
  const sequence = editSequence(
    first,
    {
      kind: 'insert',
      trackId: 'screen',
      time: 6,
      source: b,
      ripple: true,
      newTrack: false,
    },
    () => 'insert-' + ++serial
  );
  const read = vi.fn(
    async (id: string) =>
      ({
        source: id === 'A' ? a : b,
        file: new File([], id),
        url: 'blob:' + id,
      }) as ReviewSequenceMaterial
  );
  const execution = prepareSequenceExecution(sequence, a, { read });
  const view = await mountDesktop({ playback: true, execution });
  const current = () => archive.mini.mock.calls.at(-1)![0];
  const control = view.cursor();
  const panel = vi.spyOn(panels, 'ReviewAdvancedPanels');
  for (const [at, id, expected] of [
    [3.5, 'A', 3.5],
    [4, 'A', 4],
    [6.5, 'B', 0.5],
    [7, 'B', 1],
    [10.5, 'A', 6.5],
  ] as const) {
    await act(async () => view.tick(at));
    expect(current().focus?.time).toBe(at);
    expect(current().playback?.source).toMatchObject({ url: 'blob:' + id, time: expected });
  }
  await act(async () => view.tick(16));
  expect(current().playback).toBeUndefined();
  expect(current().sourceTime).toBeNull();
  expect(panel).not.toHaveBeenCalled();
  panel.mockRestore();
  expect(view.cursor()).toBe(control);
  expect(read.mock.calls.map(([id]) => id)).toEqual(['A', 'B']);
  await view.pause();
  expect(current().playback).toBeUndefined();
  const paused = current().sourceTime;
  expect(paused).toBeCloseTo((current().region.start + current().region.end) / 2);
  const calls = archive.mini.mock.calls.length;
  await act(async () => view.tick(4));
  expect(archive.mini).toHaveBeenCalledTimes(calls);
  expect(current().sourceTime).toBe(paused);
  expect(view.setZoom).not.toHaveBeenCalled();
});

it('retains archive queries and history owners across clock and callback updates', async () => {
  const view = await mountDesktop({ playback: true });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.cursor().disabled).toBe(false);
  });
  act(() => view.cursor().click());
  await view.render();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(
      archive.mini.mock.calls.at(-1)?.[0].focus?.regions[0]?.cursorFocus?.path.segments.length
    ).toBeGreaterThan(0);
  });
  const counts = {
    availability: archive.calls.length,
    owners: archive.availabilityOwners,
    historyOwners: archive.historyOwners,
    historyReads: archive.historyReads,
  };
  for (const time of [3.1, 3.2, 3.3, 3.4]) {
    view.tick(time);
    await view.render();
  }
  expect({
    availability: archive.calls.length,
    owners: archive.availabilityOwners,
    historyOwners: archive.historyOwners,
    historyReads: archive.historyReads,
  }).toEqual(counts);
  expect(archive.mini.mock.calls.at(-1)![0].focus!.time).toBe(3.4);
});

it(
  'offers all pinned GL transitions on a cut and preserves timing and ' +
    'settings through the existing edit command',
  async () => {
    const view = mount({ type: 'dissolve', before: 0.5, after: 1 });
    const trigger = view.host.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.cutTransition"]'
    )!;
    act(() => trigger.click());
    expect(view.host.querySelector('.review-preset-count')?.textContent).toContain(
      String(GL_TRANSITIONS.length + 3)
    );
    act(() => view.host.querySelector<HTMLButtonElement>('.review-preset-apply')?.click());
    await chooseTransition(view.host, 'CrossZoom', 'CrossZoom');
    expect(view.edit.transition).toEqual({
      type: 'gl',
      selection: createGlTransitionSelection('CrossZoom'),
      easing: 'LINEAR',
      before: 0.5,
      after: 1,
    });
    const easing = view.host.querySelector<HTMLSelectElement>(
      'select[aria-label="videoEditor.sidebar.transitionEasingLabel"]'
    )!;
    await act(async () => {
      easing.value = 'EASE_IN_OUT';
      easing.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.edit.transition).toEqual({
      type: 'gl',
      selection: createGlTransitionSelection('CrossZoom'),
      easing: 'EASE_IN_OUT',
      before: 0.5,
      after: 1,
    });
    await view.draft('Duration', 3);
    await view.commit('Duration');
    expect(view.edit.transition).toEqual({
      type: 'gl',
      selection: createGlTransitionSelection('CrossZoom'),
      easing: 'EASE_IN_OUT',
      before: 1,
      after: 2,
    });
  }
);

it('restores a GL parameter after the existing cut command refuses a save', async () => {
  const selection = createGlTransitionSelection('CrossZoom')!;
  const initial = {
    type: 'gl' as const,
    selection,
    easing: 'LINEAR' as const,
    before: 0.5,
    after: 0.5,
  };
  const view = mount(initial);
  view.change.mockResolvedValue(false);
  const field = view.host.querySelector<HTMLInputElement>(
    '[data-effect-control-id="strength"] input[type="text"]'
  )!;
  await act(async () => field.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '0.7');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(view.change).toHaveBeenCalledExactlyOnceWith({
    ...initial,
    selection: { ...selection, values: { strength: 0.7 } },
  });
  expect(view.edit.transition).toEqual(initial);
  expect(
    view.host.querySelector<HTMLInputElement>(
      '[data-effect-control-id="strength"] input[type="text"]'
    )!.value
  ).toBe('0.4');
});

async function chooseTransition(host: HTMLElement, value: string, query: string) {
  const trigger = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.cutTransition"]'
  )!;
  act(() => trigger.click());
  const drawer = host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')!;
  const search = drawer.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, query);
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const option = drawer.querySelector<HTMLButtonElement>(`[data-preset-value="${value}"]`)!;
  await act(async () => option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  return trigger;
}

it.each([true, false])(
  'changes a GL selection through the cut control and recovers after refusal (%s)',
  async (accepted) => {
    const initial = {
      type: 'gl' as const,
      selection: createGlTransitionSelection('Fade')!,
      easing: 'EASE_IN_OUT' as const,
      before: 0.3,
      after: 0.7,
    };
    const view = mount(initial);
    if (!accepted) view.change.mockResolvedValue(false);
    expect(view.host.querySelector('[role="tab"]')).toBeNull();
    expect(view.host.querySelector('[data-section="timing"]')).toBeNull();
    expect(view.host.textContent).not.toContain('gallery.videoReview.intervalBounds');
    expect(
      view.host.querySelector('input[aria-label="gallery.videoReview.rangeStart"]')
    ).toBeNull();
    expect(view.host.querySelector('input[aria-label="gallery.videoReview.rangeEnd"]')).toBeNull();
    expect(view.host.querySelector('[data-ui="composition.gl-preset-actions"]')).toBeNull();
    expect(view.host.querySelector('input[type="file"]')).toBeNull();
    expect(view.host.textContent).not.toContain('gallery.videoReview.cutTransitionEffective');
    expect(view.host.textContent).not.toContain('videoEditor.effectsLibrary.importGlPreset');
    expect(view.host.textContent).not.toContain('videoEditor.effectsLibrary.downloadGlPreset');
    const selection = createGlTransitionSelection('CrossZoom')!;
    const trigger = await chooseTransition(view.host, 'CrossZoom', 'CrossZoom');
    expect(view.change).toHaveBeenCalledExactlyOnceWith({ ...initial, selection });
    expect(view.edit.transition).toEqual(accepted ? { ...initial, selection } : initial);
    expect(trigger.textContent).toContain(accepted ? 'CrossZoom' : 'Fade');
  }
);

vi.mock('../gl-transition-presets/catalog', async () => {
  const { createGlCatalogFixture } = await import('../gl-transition-presets/catalog.test-support');
  return { useGlTransitionCatalog: vi.fn(createGlCatalogFixture) };
});

it('applies a saved catalogue selection on a Gallery cut through its existing edit command', async () => {
  const { catalog, selection } = createImportedGlCatalogFixture();
  vi.mocked(useGlTransitionCatalog).mockReturnValue(catalog);
  try {
    const view = mount({ type: 'dissolve', before: 0.3, after: 0.7 });
    const saved = catalog.items.find((item) => item.id === 'gl.saved')!;
    await chooseTransition(view.host, saved.id, saved.name);
    expect(view.edit.transition).toEqual({
      type: 'gl',
      selection,
      easing: 'LINEAR',
      before: 0.3,
      after: 0.7,
    });
  } finally {
    vi.mocked(useGlTransitionCatalog).mockImplementation(createGlCatalogFixture);
  }
});

it('keeps parameter commands stable while refusing edits for a replaced selected identity', () => {
  type Controller = ReturnType<Parameters<typeof createReviewInspectorEditCommands>[0]>;
  const first: ReviewEdit = {
    id: 'first',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const second: ReviewEdit = { ...first, id: 'second' };
  const changeFirst = vi.fn(async () => true);
  const changeSecond = vi.fn(async () => true);
  const removeFirst = vi.fn(async () => true);
  const removeSecond = vi.fn(async () => true);
  const canApply = vi.fn(() => true);
  const apply = vi.fn(async () => true);
  let current: Controller = {
    selected: first,
    canApply,
    apply,
    remove: removeFirst,
    changeSelectedRate: vi.fn(),
    changeSelectedAudio: vi.fn(),
    changeSelectedFreezeDuration: vi.fn(),
    changeSelectedFreezeShift: vi.fn(),
    changeSelectedTransition: changeFirst,
  };
  const commands = createReviewInspectorEditCommands(() => current);
  commands.changeTransition('first', null);
  expect(changeFirst).toHaveBeenCalledWith(null);
  current = {
    ...current,
    selected: second,
    remove: removeSecond,
    changeSelectedTransition: changeSecond,
  };
  commands.changeTransition('first', null);
  commands.remove('first');
  expect(changeFirst).toHaveBeenCalledTimes(1);
  expect(changeSecond).not.toHaveBeenCalled();
  expect(removeFirst).not.toHaveBeenCalled();
  expect(removeSecond).not.toHaveBeenCalled();
  commands.changeTransition('second', null);
  commands.remove('second');
  expect(changeSecond).toHaveBeenCalledWith(null);
  expect(removeSecond).toHaveBeenCalledOnce();
  const range = { kind: 'range' as const, start: 3, end: 4 };
  expect(commands.canApply('cut', range)).toBe(true);
  commands.apply('cut', range);
  expect(apply).toHaveBeenCalledWith('cut', range);
});

it('retains mini preview navigation across zoom IDs and binds its actions to the current region', async () => {
  const view = await mountDesktop();
  const first = view.host.querySelector<HTMLButtonElement>('[data-preview-id]')!;
  expect(first.dataset['previewId']).toBe('desktop-zoom');
  const initialCenter = view.advanced.zoom.regions[0]!.transform.centerX;
  view.selectAnotherRegion();
  await view.render();
  const current = view.host.querySelector<HTMLButtonElement>('[data-preview-id]')!;
  expect(current).toBe(first);
  expect(current.dataset['previewId']).toBe('second-zoom');
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(archive.mini.mock.calls.at(-1)![0].disabled).toBe(false);
  });
  await act(async () => current.click());
  expect(
    view.advanced.zoom.regions.find((item) => item.id === 'second-zoom')!.transform.centerX
  ).toBe(0.3);
  expect(
    view.advanced.zoom.regions.find((item) => item.id === 'desktop-zoom')!.transform.centerX
  ).toBe(initialCenter);
});

it('retains the actual decoder lease across zoom IDs and releases replaced sources', async () => {
  archive.realSource = true;
  const previousCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const previousRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const createUrl = vi.fn(() => `blob:parameter-source-${createUrl.mock.calls.length}`);
  const revokeUrl = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const elements = vi.spyOn(document, 'createElement');
  try {
    const view = await mountDesktop();
    const mini = view.host.querySelector<HTMLButtonElement>('[data-preview-id]')!;
    expect(createUrl).toHaveBeenCalledOnce();
    view.selectAnotherRegion();
    await view.render();
    expect(view.host.querySelector('[data-preview-id]')).toBe(mini);
    act(() => mini.click());
    expect(
      view.advanced.zoom.regions.find((region) => region.id === 'second-zoom')!.transform.centerX
    ).toBe(0.3);
    expect(createUrl).toHaveBeenCalledOnce();
    expect(elements.mock.calls.filter(([name]) => name === 'video')).toHaveLength(1);
    expect(revokeUrl).not.toHaveBeenCalled();
    view.replaceFile();
    await view.render();
    expect(createUrl).toHaveBeenCalledTimes(2);
    expect(revokeUrl).toHaveBeenCalledOnce();
    view.unmount();
    expect(revokeUrl).toHaveBeenCalledTimes(2);
  } finally {
    cleanup?.();
    cleanup = undefined;
    elements.mockRestore();
    load.mockRestore();
    if (previousCreate) Object.defineProperty(URL, 'createObjectURL', previousCreate);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (previousRevoke) Object.defineProperty(URL, 'revokeObjectURL', previousRevoke);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

function requireSourceStyle(args: Parameters<typeof createQuickEditSourceStyle>[0]) {
  const style = createQuickEditSourceStyle(args);
  if (!style) throw new Error(`Invalid source style fixture: ${args.id}`);
  return style;
}

it('wires selected Source Style tabs, identity, lock, busy refusal, and mutations', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const style1 = requireSourceStyle({
    id: 'style-1',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466ff',
        layout: { padding: 12, cornerRadius: 6 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser', title: 'Style One' },
    },
  });
  const style2 = requireSourceStyle({
    id: 'style-2',
    placement: { start: 4, end: 6, visualAnchor: anchorReviewVisualSource({ start: 4, end: 6 }) },
    appearance: {
      background: { enabled: false },
    },
  });
  const updateBackground = vi.fn();
  const previewBackground = vi.fn();
  const updateWindowHeader = vi.fn();
  const updateSourceFilters = vi.fn();
  const importBackgroundImage = vi.fn(async () => undefined);
  const remove = vi.fn(() => true);
  const makeEditor = (
    selected: typeof style1 | null,
    overrides: Partial<ReviewSourceStyleEditor> = {}
  ): ReviewSourceStyleEditor => ({
    items: [style1, style2],
    selected,
    selectedId: selected?.id ?? null,
    canAdd: true,
    addHint: undefined,
    add: vi.fn(() => true),
    select: vi.fn(),
    moveOrResize: vi.fn(() => true),
    remove,
    setFamilyInherited: vi.fn(() => true),
    updateTransition: vi.fn(() => true),
    updateBackground,
    backgroundPreview: null,
    previewBackground,
    updateWindowHeader,
    updateSourceFilters,
    importBackgroundImage,
    backgroundImportPending: false,
    backgroundImportFailed: false,
    ...overrides,
  });
  const baseAdvanced = {
    ...createQuickEditAdvancedState(),
    ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' as const },
    sourceStyles: [style1, style2],
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const renderStyle = (options: {
    selected: typeof style1;
    locked?: boolean;
    busy?: boolean;
    exporterPhase?: 'idle' | 'exporting' | 'publishing';
    failed?: boolean;
    pending?: boolean;
  }) => {
    const props = {
      selection: { kind: 'source-style', id: options.selected.id },
      advanced: {
        ...baseAdvanced,
        ui: {
          ...baseAdvanced.ui,
          lockedTracks: options.locked ? { source: true } : undefined,
        },
      },
      sourceStyles: makeEditor(options.selected, {
        backgroundImportFailed: Boolean(options.failed),
        backgroundImportPending: Boolean(options.pending),
      }),
      editing: {
        selected: null,
        exporter: { phase: options.exporterPhase ?? 'idle', index: null },
        commands: {},
      },
      resource: {
        source: { duration: 10, width: 320, height: 180 },
        file: null,
        snapshot: { workspace: { aggregateId: 'recording:style-test' } },
        session: { getSnapshot: () => ({ document: { edits: [] } }) },
      },
      busy: Boolean(options.busy),
      markers: [],
      zoom: {},
      audio: {},
      toSourceTime: (time: number) => time,
      onFocus: vi.fn(),
    } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
    act(() => root.render(<ReviewSelectedProperties {...props} />));
  };

  renderStyle({ selected: style1, failed: true });
  expect(host.querySelector('[data-ui="gallery.videoReview.selectedSourceStyle"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  const styleTab = (id: 'background' | 'header' | 'filter') =>
    host.querySelector<HTMLButtonElement>(
      `[data-ui="gallery.videoReview.sourceStyleInspector"] [role="tab"][aria-controls$="-${id}"]`
    )!;
  expect(styleTab('background')).toBeNull();
  expect(styleTab('header').getAttribute('aria-selected')).toBe('true');
  const deleteButton = () =>
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.deleteSelected"]'
    )!;
  const browser = () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'windowHeader.browser'
    )!;
  renderStyle({ selected: style1, failed: false });
  expect(styleTab('header').getAttribute('aria-selected')).toBe('true');
  for (const options of [
    { locked: true },
    { busy: true },
    { exporterPhase: 'exporting' as const },
  ]) {
    renderStyle({ selected: style1, ...options });
    expect(
      host.querySelector<HTMLFieldSetElement>('[data-style-tab="header"] fieldset')!.disabled
    ).toBe(true);
    act(() => browser().click());
    expect(updateWindowHeader).not.toHaveBeenCalled();
    expect(deleteButton().disabled).toBe(true);
    act(() => deleteButton().click());
    expect(remove).not.toHaveBeenCalled();
  }
  // Switching to style-2 resets identity and targets style-2 on mutations and Delete.
  renderStyle({ selected: style1 });
  expect(styleTab('filter').disabled).toBe(false);
  act(() => styleTab('filter').click());
  expect(styleTab('filter').getAttribute('aria-selected')).toBe('true');

  renderStyle({ selected: style2 });
  expect(styleTab('header').getAttribute('aria-selected')).toBe('true');
  await act(async () => browser().click());
  expect(updateWindowHeader).toHaveBeenCalledWith(
    'style-2',
    expect.objectContaining({ kind: 'browser' })
  );
  expect(updateBackground).not.toHaveBeenCalled();
  expect(deleteButton().disabled).toBe(false);
  act(() => deleteButton().click());
  expect(remove).toHaveBeenCalledExactlyOnceWith('style-2');
});

it('resolves selected Focus mini-preview appearance at actual sample result time rather than blind base', async () => {
  const view = await mountDesktop({ playback: true });
  const styledAppearance = {
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#cc3344ff',
      layout: { padding: 24, cornerRadius: 12 },
    },
    windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: 'Styled Focus' },
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('sepia', 'sepia')] },
  };
  const style = requireSourceStyle({
    id: 'focus-style',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: styledAppearance,
  });
  view.advanced.sourceStyles = [style];

  // Playback at 3.5s (inside [2, 5]) resolves the active Style appearance.
  view.tick(3.5);
  await view.render();
  const insideProps = archive.mini.mock.calls.at(-1)![0];
  expect(insideProps.background).toEqual(styledAppearance.background);
  expect(insideProps.windowHeader).toEqual(styledAppearance.windowHeader);
  expect(insideProps.sourceFilters).toEqual(styledAppearance.sourceFilters);

  // Playback at 0.5s (outside [2, 5]) falls back to base appearance.
  view.tick(0.5);
  await view.render();
  const outsideProps = archive.mini.mock.calls.at(-1)![0];
  expect(outsideProps.background).toEqual(view.advanced.background);
  expect(outsideProps.windowHeader).toBeUndefined();
  expect(outsideProps.sourceFilters).toBeUndefined();
});

it('projects inheriting Source Style with live base appearance for Focus mini-preview', async () => {
  const view = await mountDesktop({ playback: true });
  view.advanced.background = {
    enabled: true,
    type: 'solid',
    color: '#1e55ccff',
    layout: { padding: 16, cornerRadius: 8 },
  };
  const customHeader = {
    ...DEFAULT_WINDOW_HEADER,
    kind: 'browser' as const,
    title: 'Inherited BG',
  };
  const inheritingStyle = requireSourceStyle({
    id: 'focus-inherit-style',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    inherit: { background: true, sourceFilters: true },
    appearance: { windowHeader: customHeader },
  });
  view.advanced.sourceStyles = [inheritingStyle];

  view.tick(3.5);
  await view.render();
  const insideProps = archive.mini.mock.calls.at(-1)![0];
  expect(insideProps.background).toEqual(view.advanced.background);
  expect(insideProps.windowHeader).toEqual(customHeader);
});

it('routes selected Style modes and transitions to the style commands', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const inheritingStyle = requireSourceStyle({
    id: 'style-inherit-1',
    placement: { start: 1, end: 4, visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  });
  const setFamilyInherited = vi.fn(() => true);
  const updateTransition = vi.fn(() => true);
  const updateBackground = vi.fn();
  const editor: ReviewSourceStyleEditor = {
    items: [inheritingStyle],
    selected: inheritingStyle,
    selectedId: inheritingStyle.id,
    canAdd: true,
    addHint: undefined,
    add: vi.fn(() => true),
    select: vi.fn(),
    moveOrResize: vi.fn(() => true),
    remove: vi.fn(() => true),
    setFamilyInherited,
    updateTransition,
    updateBackground,
    backgroundPreview: null,
    previewBackground: vi.fn(),
    updateWindowHeader: vi.fn(),
    updateSourceFilters: vi.fn(),
    importBackgroundImage: vi.fn(async () => undefined),
    backgroundImportPending: false,
    backgroundImportFailed: false,
  };
  const liveBaseBackground = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#2255aaff',
    layout: { padding: 14, cornerRadius: 8 },
  };
  const advanced = {
    ...createQuickEditAdvancedState(),
    ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' as const },
    background: liveBaseBackground,
    sourceStyles: [inheritingStyle],
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const props = {
    selection: { kind: 'source-style', id: inheritingStyle.id },
    advanced,
    sourceStyles: editor,
    editing: { selected: null, exporter: { phase: 'idle', index: null }, commands: {} },
    resource: {
      source: { duration: 10, width: 320, height: 180 },
      file: null,
      snapshot: { workspace: { aggregateId: 'recording:style-inherit' } },
      session: { getSnapshot: () => ({ document: { edits: [] } }) },
    },
    busy: false,
    markers: [],
    zoom: {},
    audio: {},
    toSourceTime: (time: number) => time,
    onFocus: vi.fn(),
  } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
  act(() => root.render(<ReviewSelectedProperties {...props} />));

  // The header can inherit the video style. Background belongs to the canvas.
  expect(
    host.querySelector<HTMLFieldSetElement>('[data-style-tab="header"] fieldset')!.disabled
  ).toBe(true);
  const customButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'gallery.videoReview.styleModeCustom'
  )!;
  act(() => customButton.click());
  expect(setFamilyInherited).toHaveBeenCalledExactlyOnceWith(
    'style-inherit-1',
    'windowHeader',
    false
  );
  expect(updateBackground).not.toHaveBeenCalled();

  // Transitions tab routes Entry preset selection to updateTransition without touching Exit.
  const transitionsTab = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.sourceStyleInspector"] [role="tab"][aria-controls$="-transitions"]'
  )!;
  act(() => transitionsTab.click());
  const enterTrigger = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.styleTransition.enter"] ' +
      'button[aria-label="gallery.videoReview.styleTransitionEnter"]'
  )!;
  act(() => enterTrigger.click());
  const dissolve = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.presetDrawer"] [data-preset-value="dissolve"]'
  )!;
  await act(async () => dissolve.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(updateTransition).toHaveBeenCalledExactlyOnceWith('style-inherit-1', 'enter', {
    type: 'dissolve',
    duration: 0.5,
  });
});

it('keeps Source Style inspector controls available over Cut without a cut overlap notice', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
  const speedDisplay = createReviewDisplayMap(10, [speedEdit]);
  // Source [6, 8) after 2x speed [0, 4) stores result start=4, end=6.
  const speedStyle = requireSourceStyle({
    id: 'speed-style',
    placement: anchorReviewVisualDisplay({ start: 6, end: 8 }, speedDisplay),
    appearance: { background: { enabled: false } },
  });
  expect(speedStyle.start).toBeCloseTo(4);
  expect(speedStyle.end).toBeCloseTo(6);

  const freezeEdit: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.95,
    frameDuration: 0.05,
  };
  const freezeDisplay = createReviewDisplayMap(10, [freezeEdit]);
  const freezeStyle = requireSourceStyle({
    id: 'freeze-style',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, freezeDisplay),
    appearance: { background: { enabled: false } },
  });

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };

  const renderStyle = (selected: typeof speedStyle, edits: ReviewEdit[]) => {
    const advanced = {
      ...createQuickEditAdvancedState(),
      ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' as const },
      sourceStyles: [selected],
    };
    const remove = vi.fn(() => true);
    const editor: ReviewSourceStyleEditor = {
      items: [selected],
      selected,
      selectedId: selected.id,
      canAdd: true,
      addHint: undefined,
      add: vi.fn(() => true),
      select: vi.fn(),
      moveOrResize: vi.fn(() => true),
      remove,
      setFamilyInherited: vi.fn(() => true),
      updateTransition: vi.fn(() => true),
      updateBackground: vi.fn(),
      backgroundPreview: null,
      previewBackground: vi.fn(),
      updateWindowHeader: vi.fn(),
      updateSourceFilters: vi.fn(),
      importBackgroundImage: vi.fn(async () => undefined),
      backgroundImportPending: false,
      backgroundImportFailed: false,
    };
    const props = {
      selection: { kind: 'source-style', id: selected.id },
      advanced,
      sourceStyles: editor,
      editing: { selected: null, exporter: { phase: 'idle', index: null }, commands: {} },
      resource: {
        source: { duration: 10, width: 320, height: 180 },
        file: null,
        snapshot: { workspace: { aggregateId: 'recording:cut-notice' } },
        session: { getSnapshot: () => ({ document: { edits } }) },
      },
      busy: false,
      markers: [],
      zoom: {},
      audio: {},
      toSourceTime: (time: number) => time,
      onFocus: vi.fn(),
    } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
    act(() => root.render(<ReviewSelectedProperties {...props} />));
    return { remove };
  };

  const cut = (id: string, start: number, end: number): ReviewEdit => ({
    id,
    kind: 'cut',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });

  // Cut on source [6, 7) overlaps speedStyle's authored source [6, 8) -> no notice, controls operable.
  const speedOverlap = renderStyle(speedStyle, [speedEdit, cut('cut-hit', 6, 7)]);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).not.toContain('gallery.videoReview.cutOverlapHint');
  const deleteSpeedStyle = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.deleteSelected"]'
  )!;
  expect(deleteSpeedStyle.disabled).toBe(false);
  act(() => deleteSpeedStyle.click());
  expect(speedOverlap.remove).toHaveBeenCalledWith(speedStyle.id);

  // Live freeze inside cut [3, 5) -> no notice, controls operable.
  const freezeOverlap = renderStyle(freezeStyle, [freezeEdit, cut('cut-freeze', 3, 5)]);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).not.toContain('gallery.videoReview.cutOverlapHint');
  const deleteFreezeStyle = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.deleteSelected"]'
  )!;
  expect(deleteFreezeStyle.disabled).toBe(false);
  act(() => deleteFreezeStyle.click());
  expect(freezeOverlap.remove).toHaveBeenCalledWith(freezeStyle.id);
});

it('keeps Speed and Original Audio inspector controls available over Cut without a cut overlap notice', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };

  const cutEdit: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 3,
    end: 4,
    requestedStart: 3,
    requestedEnd: 4,
  };
  const speedEdit: Extract<ReviewEdit, { kind: 'speed' }> = {
    id: 'speed-1',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'mute',
  };
  const removeEdit = vi.fn();
  const advanced = {
    ...createQuickEditAdvancedState(),
    ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' as const },
  };
  const baseProps = {
    advanced,
    resource: {
      source: { duration: 10, width: 320, height: 180 },
      file: null,
      session: { getSnapshot: () => ({ document: { edits: [cutEdit, speedEdit] } }) },
    },
    busy: false,
    markers: [],
    zoom: {},
    toSourceTime: (time: number) => time,
    onFocus: vi.fn(),
  };

  act(() =>
    root.render(
      <ReviewSelectedProperties
        {...({
          ...baseProps,
          selection: { kind: 'edit', id: speedEdit.id },
          editing: {
            selected: speedEdit,
            exporter: { phase: 'idle', index: null },
            commands: { remove: removeEdit, changeRate: vi.fn(), changeAudio: vi.fn() },
          },
          audio: {},
        } as unknown as ComponentProps<typeof ReviewSelectedProperties>)}
      />
    )
  );
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).not.toContain('gallery.videoReview.cutOverlapHint');
  const deleteSpeed = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.deleteSelected"]'
  )!;
  expect(deleteSpeed.disabled).toBe(false);
  act(() => deleteSpeed.click());
  expect(removeEdit).toHaveBeenCalledWith(speedEdit.id);

  const patchOriginal = vi.fn();
  act(() =>
    root.render(
      <ReviewSelectedProperties
        {...({
          ...baseProps,
          selection: { kind: 'original-audio', id: 'orig-1' },
          editing: { selected: null, exporter: { phase: 'idle', index: null }, commands: {} },
          audio: {
            selected: null,
            selectedOriginal: { id: 'orig-1', start: 2, end: 5, volume: 0.8 },
            patchOriginal,
            removeOriginal: vi.fn(),
          },
        } as unknown as ComponentProps<typeof ReviewSelectedProperties>)}
      />
    )
  );
  expect(host.textContent).not.toContain('gallery.videoReview.cutOverlapHint');
  expect(host.textContent).toContain('gallery.videoReview.audioRangeSpeedHint');
  const volume = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.volume"]'
  )!;
  expect(volume).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(volume, '120');
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    volume.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(patchOriginal).toHaveBeenCalledWith('orig-1', { volume: 1.2 });
});

it('scopes Focus keyframe adapter writes to the selected key across all 5 families and preserves globals', () => {
  // Zoom: updates only k1 while preserving k2 and root transform/followCursor.
  const zoomRegion = {
    ...createQuickEditZoomRegion({ id: 'z1', at: 0, duration: 4 }),
    followCursor: true,
    keys: [
      {
        id: 'k1',
        at: 0.25,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.2, centerY: 0.3 },
      },
      {
        id: 'k2',
        at: 0.75,
        family: 'zoom' as const,
        transform: { scale: 3, centerX: 0.8, centerY: 0.7 },
      },
    ],
  };
  const zoomTarget = resolveEditableFocusTarget(zoomRegion, 'k1');
  expect(zoomTarget.editableRegion.transform).toEqual({ scale: 2, centerX: 0.2, centerY: 0.3 });
  const zoomPatch = zoomTarget.toRegionPatch({ centerX: 0.4, scale: 2.5 });
  expect(zoomPatch?.scale).toBeUndefined();
  expect(zoomPatch?.centerX).toBeUndefined();
  expect(zoomPatch?.keys?.[0]).toMatchObject({
    id: 'k1',
    transform: { scale: 2.5, centerX: 0.4, centerY: 0.3 },
  });
  expect(zoomPatch?.keys?.[1]).toEqual(zoomRegion.keys[1]);

  // Spotlight & Lens & Border: updates only selected key area while leaving root reveal/motion untouched.
  const baseSpotlight = createQuickEditSpotlight();
  const spotlightRegion = {
    ...createQuickEditZoomRegion({ id: 's1', at: 0, duration: 4 }),
    spotlight: baseSpotlight,
    keys: [
      {
        id: 'sk1',
        at: 0.3,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
          effect: 'dim' as const,
          strength: 0.6,
          blur: 8,
          roundness: 0.05,
        },
      },
    ],
  };
  const spotTarget = resolveEditableFocusTarget(spotlightRegion, 'sk1');
  const spotPatch = spotTarget.toRegionPatch({
    spotlight: {
      ...spotTarget.editableRegion.spotlight!,
      area: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 },
    },
  });
  expect(spotPatch?.spotlight).toBeUndefined();
  expect(spotPatch?.keys?.[0]).toMatchObject({
    id: 'sk1',
    spotlight: { area: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 } },
  });

  const lensRegion = {
    ...createQuickEditZoomRegion({ id: 'l1', at: 0, duration: 4 }),
    spotlight: {
      ...baseSpotlight,
      effect: 'magnify' as const,
      magnification: 2,
      lensShape: 'circle' as const,
    },
    keys: [
      {
        id: 'lk1',
        at: 0.4,
        family: 'lens' as const,
        spotlight: {
          area: { x: 0.2, y: 0.2, width: 0.25, height: 0.25 },
          magnification: 2.5,
          lensOptics: 'flat' as const,
          lensShape: 'circle' as const,
          roundness: 0.1,
        },
      },
    ],
  };
  const lensTarget = resolveEditableFocusTarget(lensRegion, 'lk1');
  const lensPatch = lensTarget.toRegionPatch({
    spotlight: { ...lensTarget.editableRegion.spotlight!, magnification: 3 },
  });
  expect(lensPatch?.spotlight).toBeUndefined();
  expect(lensPatch?.keys?.[0]).toMatchObject({ id: 'lk1', spotlight: { magnification: 3 } });

  const baseBorder = createQuickEditBorder();
  const borderRegion = {
    ...createQuickEditZoomRegion({ id: 'b1', at: 0, duration: 4 }),
    border: baseBorder,
    keys: [
      {
        id: 'bk1',
        at: 0.5,
        family: 'border' as const,
        border: {
          area: { x: 0.15, y: 0.15, width: 0.4, height: 0.4 },
          color: '#ff0000ff',
          width: 4,
          roundness: 0.08,
          style: 'solid' as const,
        },
      },
    ],
  };
  const borderTarget = resolveEditableFocusTarget(borderRegion, 'bk1');
  const borderPatch = borderTarget.toRegionPatch({
    border: { ...borderTarget.editableRegion.border!, width: 8 },
  });
  expect(borderPatch?.border).toBeUndefined();
  expect(borderPatch?.keys?.[0]).toMatchObject({ id: 'bk1', border: { width: 8 } });

  // 3D: updates only selected key perspective, strips stray zoom transform and legacy spatialMotion.
  const spatialRegion = {
    ...createQuickEditZoomRegion({ id: 'd1', at: 0, duration: 4 }),
    effect: '3d' as const,
    perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -10, rotateY: 10 },
    keys: [
      {
        id: 'dk1',
        at: 0.2,
        family: '3d' as const,
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -15, rotateY: 20 },
      },
      {
        id: 'dk2',
        at: 0.8,
        family: '3d' as const,
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 5, rotateY: -5 },
      },
    ],
  };
  const spatialTarget = resolveEditableFocusTarget(spatialRegion, 'dk1');
  const spatialPatch = spatialTarget.toRegionPatch({
    centerX: 0.1,
    spatialMotion: {
      enabled: true,
      easing: 'linear',
      end: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 30 },
    },
    perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -25, rotateY: 20 },
  });
  expect(spatialPatch?.centerX).toBeUndefined();
  expect(spatialPatch?.spatialMotion).toBeUndefined();
  expect(spatialPatch?.perspective).toBeUndefined();
  expect(spatialPatch?.keys?.[0]).toMatchObject({
    id: 'dk1',
    perspective: { rotateX: -25, rotateY: 20 },
  });
  expect(spatialPatch?.keys?.[1]).toEqual(spatialRegion.keys[1]);
  // Stray 2D zoom transform patch on a keyed 3D region produces no global mutation.
  expect(spatialTarget.toRegionPatch({ centerX: 0.2, centerY: 0.4, scale: 2 })).toBeNull();
  // Stale or missing selectedKeyId never silently falls back to patching global transform/perspective.
  expect(
    resolveEditableFocusTarget(spatialRegion, 'missing-key').toRegionPatch({
      perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 30, rotateY: 10 },
    })
  ).toBeNull();

  // Legacy unkeyed region passes patches straight through.
  const legacyRegion = createQuickEditZoomRegion({ id: 'legacy', at: 0, duration: 4 });
  expect(
    resolveEditableFocusTarget(legacyRegion, undefined).toRegionPatch({ centerX: 0.3 })
  ).toEqual({
    centerX: 0.3,
  });
});

it('keeps 3D composition on the interval and resolves an editable manual key', () => {
  const composition = { mode: 'left', amount: 0.7, smoothness: 0.35 } as const;
  const region = {
    ...createQuickEditZoomRegion({ id: 'composition', at: 0, duration: 4 }),
    effect: '3d' as const,
    cursorComposition: composition,
    keys: [0, 0.5, 1].map((at) => ({
      id: `spatial-${at}`,
      at,
      family: '3d' as const,
      perspective: DEFAULT_CAMERA_PERSPECTIVE,
      cursorComposition: { ...composition, mode: 'right' as const },
    })),
  };
  const target = resolveEditableFocusTarget(region, 'spatial-0.5');
  expect(target.editableRegion.cursorComposition).toBeUndefined();
  expect(target.editableRegion.perspective).toEqual(DEFAULT_CAMERA_PERSPECTIVE);
  const perspective = { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 25 };
  expect(target.toRegionPatch({ perspective })).toEqual({
    keys: [region.keys[0], { ...region.keys[1], perspective }, region.keys[2]],
  });
  const next = { ...composition, mode: 'orbit' as const };
  expect(target.toRegionPatch({ cursorComposition: next })).toEqual({ cursorComposition: next });
});

it('renders Focus points, terminal transition, hidden-key recovery, and Follow fields', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const segments = buildReviewTimeMap(10, [
    { id: 'cut-mid', kind: 'cut', start: 2, end: 6, requestedStart: 2, requestedEnd: 6 },
  ]);
  const region = {
    ...createQuickEditZoomRegion({ id: 'z-pts', at: 0, duration: 8 }),
    sourceAnchor: { start: 0, end: 8 },
    followCursor: true,
    keys: [
      {
        id: 'k1',
        at: 0.125,
        family: 'zoom' as const,
        transition: 'linear' as const,
        transform: { scale: 2, centerX: 0.2, centerY: 0.3 },
      },
      {
        id: 'k2-hidden',
        at: 0.5,
        family: 'zoom' as const,
        transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'k3-last',
        at: 0.875,
        family: 'zoom' as const,
        transform: { scale: 3, centerX: 0.8, centerY: 0.7 },
      },
    ],
  };
  const onRecover = vi.fn();
  const onTransition = vi.fn();

  // Keyed Zoom points section shows Start/End choices and moves outgoing transition into Framing.
  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={region}
        selectedKeyId="k1"
        segments={segments}
        canAddKey
        onSelectKey={vi.fn()}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={vi.fn()}
        onDeleteKey={vi.fn()}
        onRecoverKey={onRecover}
      />
    )
  );
  expect(host.querySelectorAll('[data-focus-key-row]')).toHaveLength(3);
  expect(host.querySelector('[data-focus-boundary="start"]')).not.toBeNull();
  expect(host.querySelector('[data-focus-boundary="end"]')).not.toBeNull();
  expect(
    host.querySelector('[data-ui="gallery.videoReview.focusBoundaryHoldHint"]')
  ).not.toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.focusKeyTransition"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.focusKeyHiddenNotice"]')).toBeNull();

  // Cut-hidden interior key shows recovery notice and invokes onRecoverKey.
  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={region}
        selectedKeyId="k2-hidden"
        segments={segments}
        canAddKey
        onSelectKey={vi.fn()}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={vi.fn()}
        onDeleteKey={vi.fn()}
        onRecoverKey={onRecover}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.focusKeyHiddenNotice"]')).not.toBeNull();
  const recoverButton = host.querySelector(
    '[data-ui="gallery.videoReview.focusKeyRecover"]'
  ) as HTMLButtonElement;
  expect(recoverButton).not.toBeNull();
  act(() => recoverButton.click());
  expect(onRecover).toHaveBeenCalledWith('k2-hidden');

  // Spotlight shows the same boundary choices and puts selected-key interpolation in the drawer.
  const spotlightRegion = {
    ...createQuickEditZoomRegion({ id: 'spot-pts', at: 0, duration: 8 }),
    spotlight: createQuickEditSpotlight(),
    keys: [
      {
        id: 'sk1',
        at: 0.2,
        family: 'spotlight' as const,
        transition: 'linear' as const,
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
          effect: 'dim' as const,
          strength: 0.6,
          blur: 8,
          roundness: 0.05,
        },
      },
      {
        id: 'sk2',
        at: 0.8,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 },
          effect: 'dim' as const,
          strength: 0.6,
          blur: 8,
          roundness: 0.05,
        },
      },
    ],
  };
  const renderSpotlightInspector = (selectedKeyId: string) =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewZoomInspector
            region={spotlightRegion}
            selectedKeyId={selectedKeyId}
            canAddKey
            onSelectKey={vi.fn()}
            onAddKey={vi.fn()}
            onAddKeyAtPhase={vi.fn()}
            onDeleteKey={vi.fn()}
            onRecoverKey={onRecover}
            onChangeKeyTransition={onTransition}
            onChange={vi.fn()}
            onReset={vi.fn()}
            onDelete={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
  renderSpotlightInspector('sk1');
  expect(host.querySelector('[data-focus-boundary="start"]')).not.toBeNull();
  expect(host.querySelector('[data-focus-boundary="end"]')).not.toBeNull();
  expect(
    host.querySelector(
      '[data-ui="gallery.videoReview.pointDrawer"] [data-ui="gallery.videoReview.focusKeyTransition"]'
    )
  ).not.toBeNull();
  expect(
    host.querySelector('[data-section="points"] [data-ui="gallery.videoReview.focusKeyTransition"]')
  ).toBeNull();

  renderSpotlightInspector('sk2');
  expect(host.querySelector('[data-ui="gallery.videoReview.focusKeyTransition"]')).toBeNull();

  // Show All keeps the outgoing transition in the drawer and the point list on the overview.
  act(() =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewZoomInspector
          region={region}
          selectedKeyId="k1"
          canAddKey
          onSelectKey={vi.fn()}
          onAddKey={vi.fn()}
          onAddKeyAtPhase={vi.fn()}
          onDeleteKey={vi.fn()}
          onRecoverKey={onRecover}
          onChangeKeyTransition={onTransition}
          onChange={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      </ReviewInspectorPresentation>
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).not.toBeNull();
  expect(
    host.querySelector('[data-ui="gallery.videoReview.focusFollowManualNotice"]')
  ).not.toBeNull();
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.focusKeyTransition"]')).toHaveLength(
    1
  );
  expect(
    host.querySelector(
      '[data-ui="gallery.videoReview.pointDrawer"] [data-ui="gallery.videoReview.focusKeyTransition"]'
    )
  ).not.toBeNull();
  expect(
    host.querySelector('[data-section="points"] [data-ui="gallery.videoReview.focusKeyTransition"]')
  ).toBeNull();
  expect(host.querySelector('[role="tab"]')).toBeNull();

  // This legacy list lacks authored boundaries. Its edge animation stays available in the overview.
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={region}
        selectedKeyId="k3-last"
        canAddKey
        onSelectKey={vi.fn()}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={vi.fn()}
        onDeleteKey={vi.fn()}
        onRecoverKey={onRecover}
        onChangeKeyTransition={onTransition}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.focusKeyTransition"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).not.toBeNull();
  expect(
    host.querySelector('[data-ui="gallery.videoReview.focusOverviewAnimation"]')
  ).not.toBeNull();

  // Unkeyed Zoom preserves original Animation tab label.
  const { keys: _keys, ...unkeyedZoom } = region;
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={unkeyedZoom}
        onSelectKey={vi.fn()}
        onAddKey={vi.fn()}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(
    [...host.querySelectorAll('[role="tab"]')].find((tab) =>
      tab.textContent?.includes('videoEditor.sidebar.inspectorGroupAnimation')
    )
  ).not.toBeUndefined();
});

it('exposes named Start and End boundary choices on keyed Zoom and disables blocked boundaries', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };

  const onSelectKey = vi.fn();
  const onAddKeyAtPhase = vi.fn();
  const onDeleteKey = vi.fn();
  const onAddKey = vi.fn();
  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={createQuickEditZoomRegion({ id: 'empty', at: 0, duration: 4 })}
        selectedKeyId={null}
        canAddKey
        onSelectKey={onSelectKey}
        onAddKey={onAddKey}
        onDeleteKey={onDeleteKey}
        onRecoverKey={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.focusInspectorDeleteKey"]')).toBeNull();
  const addButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.focusInspectorAddKey"]'
  )!;
  act(() => addButton.click());
  expect(onAddKey).toHaveBeenCalledOnce();

  const interiorOnly = {
    ...createQuickEditZoomRegion({ id: 'z-bound', at: 0, duration: 4 }),
    keys: [
      {
        id: 'mid',
        at: 0.5,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.4, centerY: 0.6 },
      },
    ],
  };

  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={interiorOnly}
        selectedKeyId="mid"
        canAddKey
        onSelectKey={onSelectKey}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={onAddKeyAtPhase}
        onDeleteKey={onDeleteKey}
        onRecoverKey={vi.fn()}
      />
    )
  );
  const startBtn = host.querySelector<HTMLButtonElement>('[data-focus-boundary="start"]')!;
  const endBtn = host.querySelector<HTMLButtonElement>('[data-focus-boundary="end"]')!;
  expect(host.querySelector('button')?.getAttribute('data-ui')).toBe(
    'gallery.videoReview.focusInspectorAddKey'
  );
  const middle = host.querySelector('[data-focus-key-row="mid"]')!;
  expect(middle.getAttribute('aria-description')).toContain('2×');
  expect(startBtn.dataset['focusBoundaryState']).toBe('held');
  expect(endBtn.dataset['focusBoundaryState']).toBe('held');
  expect(startBtn.disabled).toBe(false);
  expect(endBtn.disabled).toBe(false);
  act(() => startBtn.click());
  act(() => endBtn.click());
  expect(onAddKeyAtPhase).toHaveBeenNthCalledWith(1, 0);
  expect(onAddKeyAtPhase).toHaveBeenNthCalledWith(2, 1);

  const remove = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.focusInspectorDeleteKey"]'
  )!;
  act(() => remove.click());
  expect(onDeleteKey).toHaveBeenCalledExactlyOnceWith('mid');
  onDeleteKey.mockClear();

  // Authored boundaries show Start and End names and cannot be deleted.
  const authoredBounds = {
    ...interiorOnly,
    keys: [
      {
        id: 'start-k',
        at: 0,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.4, centerY: 0.6 },
      },
      interiorOnly.keys[0]!,
      {
        id: 'end-k',
        at: 1,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.4, centerY: 0.6 },
      },
    ],
  };
  act(() =>
    root.render(
      <>
        <ReviewFocusPointsSection
          region={authoredBounds}
          selectedKeyId="start-k"
          canAddKey
          onSelectKey={onSelectKey}
          onAddKey={vi.fn()}
          onAddKeyAtPhase={onAddKeyAtPhase}
          onDeleteKey={onDeleteKey}
          onRecoverKey={vi.fn()}
        />
      </>
    )
  );
  expect(host.querySelector('[data-focus-boundary="start"]')?.textContent).toContain(
    'gallery.videoReview.focusKeyStart'
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.focusBoundaryHoldHint"]')).toBeNull();
  const authoredEndBtn = host.querySelector<HTMLButtonElement>('[data-focus-boundary="end"]')!;
  expect(authoredEndBtn.dataset['focusBoundaryState']).toBe('authored');
  expect(authoredEndBtn.dataset['focusKeyRow']).toBe('end-k');
  act(() => authoredEndBtn.click());
  expect(onSelectKey).toHaveBeenLastCalledWith('end-k');
  expect(host.querySelector('[data-ui="gallery.videoReview.focusInspectorDeleteKey"]')).toBeNull();
  expect(onDeleteKey).not.toHaveBeenCalled();

  // Cut-hidden start and gap-blocked end boundaries are disabled and never call onAddKeyAtPhase.
  onAddKeyAtPhase.mockClear();
  const cutStartSegments = buildReviewTimeMap(4, [
    { id: 'cut-start', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ]);
  const blockedRegion = {
    ...createQuickEditZoomRegion({ id: 'z-blocked', at: 0, duration: 4 }),
    sourceAnchor: { start: 0, end: 4 },
    keys: [
      {
        id: 'near-end',
        at: 0.9995,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={blockedRegion}
        selectedKeyId="near-end"
        segments={cutStartSegments}
        canAddKey={false}
        onSelectKey={onSelectKey}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={onAddKeyAtPhase}
        onDeleteKey={onDeleteKey}
        onRecoverKey={vi.fn()}
      />
    )
  );
  const cutStartBtn = host.querySelector<HTMLButtonElement>('[data-focus-boundary="start"]')!;
  const gapEndBtn = host.querySelector<HTMLButtonElement>('[data-focus-boundary="end"]')!;
  expect(cutStartBtn.disabled).toBe(true);
  expect(cutStartBtn.dataset['keyframeUnreachable']).toBe('true');
  expect(gapEndBtn.disabled).toBe(true);
  act(() => cutStartBtn.click());
  act(() => gapEndBtn.click());
  expect(onAddKeyAtPhase).not.toHaveBeenCalled();

  // Key cap reached disables unauthored boundaries.
  const cappedRegion = {
    ...createQuickEditZoomRegion({ id: 'z-capped', at: 0, duration: 4 }),
    keys: Array.from({ length: MAX_QUICK_EDIT_FOCUS_KEYS }, (_, i) => ({
      id: `k-${i}`,
      at: 0.05 + (i * 0.9) / MAX_QUICK_EDIT_FOCUS_KEYS,
      family: 'zoom' as const,
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    })),
  };
  act(() =>
    root.render(
      <ReviewFocusPointsSection
        region={cappedRegion}
        selectedKeyId="k-0"
        canAddKey={false}
        onSelectKey={onSelectKey}
        onAddKey={vi.fn()}
        onAddKeyAtPhase={onAddKeyAtPhase}
        onDeleteKey={onDeleteKey}
        onRecoverKey={vi.fn()}
      />
    )
  );
  expect(host.querySelector<HTMLButtonElement>('[data-focus-boundary="start"]')!.disabled).toBe(
    true
  );
  expect(host.querySelector<HTMLButtonElement>('[data-focus-boundary="end"]')!.disabled).toBe(true);
});

it('uses default Lens appearance instead of custom baseline when optional key fields are absent', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const lensRegion = {
    ...createQuickEditZoomRegion({ id: 'lens-reset', at: 0, duration: 4 }),
    spotlight: {
      ...createQuickEditSpotlight(),
      effect: 'magnify' as const,
      magnification: 3.4,
      lensOptics: 'optical' as const,
      lensShape: 'rounded' as const,
      lensEdgeWidth: 22,
      roundness: 0.18,
    },
    keys: [
      {
        id: 'lk-reset',
        at: 0.5,
        family: 'lens' as const,
        spotlight: {
          area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
          lensOptics: 'optical' as const,
          roundness: 0.04,
        },
      },
    ],
  };

  const runtime = evaluateQuickEditSpotlightKeyAtPhase(lensRegion, 0.5);
  expect(runtime?.kind).toBe('single');
  if (runtime?.kind !== 'single') throw new Error('Expected single spotlight pose.');

  const target = resolveEditableFocusTarget(lensRegion, 'lk-reset');
  expect(target.editableRegion.spotlight).toEqual(runtime.spotlight);
  expect(target.editableRegion.spotlight?.lensEdgeWidth).toBeUndefined();
  expect(target.editableRegion.spotlight?.magnification).toBeUndefined();
  expect(target.editableRegion.spotlight?.lensShape).toBeUndefined();

  // Editing another key field must keep global baseline untouched and not leak baseline lensEdgeWidth.
  const patch = target.toRegionPatch({
    spotlight: { ...target.editableRegion.spotlight!, roundness: 0.1 },
  });
  expect(patch?.spotlight).toBeUndefined();
  expect(patch?.keys?.[0]).toMatchObject({ id: 'lk-reset', spotlight: { roundness: 0.1 } });
  expect(
    patch?.keys?.[0]?.family === 'lens' ? patch.keys[0].spotlight.lensEdgeWidth : 'wrong'
  ).toBeUndefined();
  expect(lensRegion.spotlight.lensEdgeWidth).toBe(22);

  // Mounted inspector displays the rendered default (8%) rather than the customized global baseline (22%).
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={lensRegion}
        selectedKeyId="lk-reset"
        canAddKey
        onSelectKey={vi.fn()}
        onAddKey={vi.fn()}
        onDeleteKey={vi.fn()}
        onRecoverKey={vi.fn()}
        onChangeKeyTransition={vi.fn()}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const edgeWidthInput = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.clickLensEdgeWidth"]'
  );
  expect(edgeWidthInput?.value).toBe('8');
});

it('hides advanced controls in Simple mode and isolates each freeze duration draft', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const cut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    transition: { type: 'dissolve', before: 0.3, after: 0.3 },
  };
  const freeze: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 4.96,
    frameDuration: 0.04,
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const changeFreezeShift = vi.fn();
  const changeFreezeDuration = vi.fn();
  const renderSelected = (mode: 'basic' | 'advanced', selected: ReviewEdit) => {
    const advanced = {
      ...createQuickEditAdvancedState(),
      ui: { ...createQuickEditAdvancedState().ui, mode },
    };
    const props = {
      selection: { kind: 'edit', id: selected.id },
      advanced,
      editing: {
        selected,
        exporter: { phase: 'idle', index: null },
        commands: {
          canApply: vi.fn(() => true),
          apply: vi.fn(),
          remove: vi.fn(),
          changeRate: vi.fn(),
          changeAudio: vi.fn(),
          changeFreezeDuration,
          changeFreezeShift,
          changeTransition: vi.fn(),
        },
      },
      resource: {
        source: { duration: 10, width: 320, height: 180 },
        file: null,
        snapshot: { workspace: { aggregateId: 'recording:simple-edit-ui' } },
        session: { getSnapshot: () => ({ document: { edits: [cut, freeze] } }) },
      },
      busy: false,
      markers: [],
      zoom: {},
      audio: {},
      toSourceTime: (time: number) => time,
      onFocus: vi.fn(),
    } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
    return act(async () => root.render(<ReviewSelectedProperties {...props} />));
  };

  try {
    await renderSelected('basic', cut);
    expect(host.querySelector('[data-ui="gallery.videoReview.cutTransition"]')).toBeNull();

    await renderSelected('advanced', cut);
    expect(host.querySelector('[data-ui="gallery.videoReview.cutTransition"]')).not.toBeNull();

    await renderSelected('basic', freeze);
    expect(host.textContent).toBe('');

    await renderSelected('advanced', freeze);
    const [camera, audio] = host.querySelectorAll<HTMLElement>('[role="radiogroup"]');
    const [cameraOff, cameraOn] = camera!.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    const [audioOff, audioOn] = audio!.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    expect(cameraOn?.getAttribute('aria-checked')).toBe('true');
    expect(audioOn?.getAttribute('aria-checked')).toBe('true');
    await act(async () => cameraOff?.click());
    expect(changeFreezeShift).toHaveBeenCalledWith(freeze.id, 'camera', false);

    await renderSelected('advanced', { ...freeze, shiftCamera: false });
    expect(cameraOn?.getAttribute('aria-checked')).toBe('false');
    expect(audioOn?.getAttribute('aria-checked')).toBe('true');
    await act(async () => audioOff?.click());
    expect(changeFreezeShift).toHaveBeenCalledWith(freeze.id, 'audio', false);

    const duration = () =>
      host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.freezeDuration"]')!;
    await act(async () => {
      const input = duration();
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '3');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await renderSelected('advanced', { ...freeze, shiftAudio: false });
    expect(duration().value).toBe('3');
    await renderSelected('advanced', { ...freeze, id: 'freeze-2' });
    expect(duration().value).toBe('2');
    expect(changeFreezeDuration).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('routes inspector preview to Freeze result time across all focus families', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const freeze: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 3,
    frameTime: 2,
    frameDuration: 0.04,
  };
  const cut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
  };
  const edits: ReviewEdit[] = [freeze, cut];
  const segments = buildReviewTimeMap(10, edits);
  const toSourceTime = (time: number) => {
    const part = segments.find(
      (segment) =>
        segment.kind !== 'cut' && time >= segment.resultStart && time <= segment.resultEnd
    );
    if (!part) return null;
    if (part.kind === 'freeze') return part.sourceStart;
    return part.sourceStart + (time - part.resultStart) * part.rate;
  };
  const baseRegion = createQuickEditZoomRegion({ id: 'focus-freeze', at: 2, duration: 3 });
  const baseSpotlight = createQuickEditSpotlight();
  const baseBorder = createQuickEditBorder();
  const keyedCases: { name: string; region: ReturnType<typeof createQuickEditZoomRegion> }[] = [
    {
      name: 'zoom',
      region: {
        ...baseRegion,
        id: 'zoom-freeze',
        keys: [
          {
            id: 'k-mid',
            at: 0.5,
            family: 'zoom' as const,
            transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
          },
        ],
      },
    },
    {
      name: 'lens',
      region: {
        ...baseRegion,
        id: 'lens-freeze',
        spotlight: { ...baseSpotlight, effect: 'magnify' as const },
        keys: [
          {
            id: 'k-mid',
            at: 0.5,
            family: 'lens' as const,
            spotlight: {
              area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
              roundness: baseSpotlight.roundness,
            },
          },
        ],
      },
    },
    {
      name: 'spotlight',
      region: {
        ...baseRegion,
        id: 'spotlight-freeze',
        spotlight: baseSpotlight,
        keys: [
          {
            id: 'k-mid',
            at: 0.5,
            family: 'spotlight' as const,
            spotlight: {
              effect: 'dim' as const,
              area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
              strength: baseSpotlight.strength,
              blur: baseSpotlight.blur,
              roundness: baseSpotlight.roundness,
            },
          },
        ],
      },
    },
    {
      name: 'border',
      region: {
        ...baseRegion,
        id: 'border-freeze',
        border: baseBorder,
        keys: [
          {
            id: 'k-mid',
            at: 0.5,
            family: 'border' as const,
            border: {
              area: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
              color: baseBorder.color,
              width: baseBorder.width,
              roundness: baseBorder.roundness,
              style: baseBorder.style,
            },
          },
        ],
      },
    },
    {
      name: '3d',
      region: {
        ...baseRegion,
        id: 'spatial-freeze',
        effect: '3d' as const,
        keys: [
          {
            id: 'k-mid',
            at: 0.5,
            family: '3d' as const,
            perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true },
          },
        ],
      },
    },
  ];

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };

  type RenderFocusProps = {
    region: ReturnType<typeof createQuickEditZoomRegion>;
    keyId?: string | undefined;
    onPreviewFrame?: ((time: number) => void) | undefined;
    onPreviewResultFrame?: ((time: number) => void) | undefined;
  };
  const setZoom = vi.fn();
  const timelineDuration = segments.at(-1)?.resultEnd ?? 10;
  function FocusFreezeHarness({
    region,
    keyId,
    onPreviewFrame,
    onPreviewResultFrame,
  }: RenderFocusProps) {
    const advanced = {
      ...createQuickEditAdvancedState(),
      ui: {
        ...createQuickEditAdvancedState().ui,
        mode: 'advanced' as const,
        tracks: { ...createQuickEditAdvancedState().ui.tracks, zoom: true },
      },
      zoom: { enabled: true, regions: [region] },
    };
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      setZoom,
      timelineDuration,
      timeMap: segments,
      selection: region.id,
      selectedKeyId: keyId ?? null,
    });
    const props = {
      selection: keyId
        ? { kind: 'zoom' as const, id: region.id, keyId }
        : { kind: 'zoom' as const, id: region.id },
      advanced,
      zoom,
      editing: { selected: null, exporter: { phase: 'idle' as const, index: null }, commands: {} },
      resource: {
        source: { duration: 10, width: 1280, height: 720, size: 10, mimeType: 'video/mp4' },
        file: null,
        telemetry: null,
        session: { getSnapshot: () => ({ document: { edits } }) },
      },
      busy: false,
      markers: [],
      audio: { selected: null },
      toSourceTime,
      onFocus: vi.fn(),
      onPreviewFrame,
      onPreviewResultFrame,
    } as unknown as ComponentProps<typeof ReviewSelectedProperties>;
    return <ReviewSelectedProperties {...props} />;
  }
  const renderFocus = (
    region: ReturnType<typeof createQuickEditZoomRegion>,
    options: Omit<RenderFocusProps, 'region'> = {}
  ) =>
    act(async () =>
      root.render(
        <FocusFreezeHarness
          region={region}
          keyId={options.keyId}
          onPreviewFrame={options.onPreviewFrame}
          onPreviewResultFrame={options.onPreviewResultFrame}
        />
      )
    );

  for (const entry of keyedCases) {
    const onPreviewFrame = vi.fn();
    const onPreviewResultFrame = vi.fn();
    archive.mini.mockClear();
    await renderFocus(entry.region, {
      keyId: 'k-mid',
      onPreviewFrame,
      onPreviewResultFrame,
    });
    const miniProps = archive.mini.mock.lastCall![0];
    expect(miniProps.sourceTime, entry.name).toBe(2);
    expect(miniProps.onInteract, entry.name).toBeDefined();
    miniProps.onInteract!(2);
    expect(onPreviewResultFrame, entry.name).toHaveBeenCalledExactlyOnceWith(3.5);
    expect(onPreviewFrame, entry.name).not.toHaveBeenCalled();
  }

  // Unkeyed region whose midpoint lies inside the Freeze also seeks canonical result time.
  const onPreviewFrame = vi.fn();
  const onPreviewResultFrame = vi.fn();
  archive.mini.mockClear();
  await renderFocus(baseRegion, { onPreviewFrame, onPreviewResultFrame });
  const unkeyedProps = archive.mini.mock.lastCall![0];
  expect(unkeyedProps.sourceTime).toBe(2);
  unkeyedProps.onInteract!(2);
  expect(onPreviewResultFrame).toHaveBeenCalledExactlyOnceWith(3.5);
  expect(onPreviewFrame).not.toHaveBeenCalled();

  // Source-only consumer fallback still routes through onPreviewFrame when onPreviewResultFrame is absent.
  const legacyPreviewFrame = vi.fn();
  archive.mini.mockClear();
  await renderFocus(baseRegion, { onPreviewFrame: legacyPreviewFrame });
  archive.mini.mock.lastCall![0].onInteract!(2);
  expect(legacyPreviewFrame).toHaveBeenCalledExactlyOnceWith(2);

  // Cut-hidden unreachable key keeps poseBlocked guard (no onInteract and null sourceTime).
  const cutHiddenRegion = {
    ...createQuickEditZoomRegion({ id: 'cut-hidden', at: 8, duration: 3 }),
    visualAnchor: anchorReviewVisualSource({ start: 5, end: 10 }),
    keys: [
      {
        id: 'k-cut',
        at: 0.4,
        family: 'zoom' as const,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  archive.mini.mockClear();
  await renderFocus(cutHiddenRegion, {
    keyId: 'k-cut',
    onPreviewFrame: vi.fn(),
    onPreviewResultFrame: vi.fn(),
  });
  const blockedProps = archive.mini.mock.lastCall![0];
  expect(blockedProps.sourceTime).toBeNull();
  expect(blockedProps.onInteract).toBeUndefined();
});
