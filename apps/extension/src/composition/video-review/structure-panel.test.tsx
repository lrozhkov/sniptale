// @vitest-environment jsdom
import { act, useContext, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewAnnotation } from '../../features/video/review/types';
import type { ReviewSequence, SequenceRange } from '../../features/video/review/montage/model';
import type {
  ProjectMarker,
  ProjectScene,
  ProjectStructure,
  StructureCommand,
} from '../../features/video/review/montage/structure';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewDraft, type ReviewLedger } from '../../features/video/review/jobs';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { ReviewInspector } from './inspector';
import { useReviewInspectorNavigation } from './inspector-navigation';
import { createReviewAgent } from './review-agent';
import { ReviewInboxContext } from './review-inbox';
import { structureKeys } from './use-review-shortcuts';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import {
  SceneFit,
  StructureOpen,
  StructureProvider,
  useStructure,
  type StoryModel,
} from './project-structure';
import { ExportChapters, StructurePanel } from './structure-panel';
import {
  SceneDragPreview,
  StructureOverview,
  StructurePointRail,
  StructureStrip,
  StructureTools,
  snapStructureTime,
  useRailLayout,
} from './structure-strip';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const P = 'gallery.videoReview.structurePanel.';

const env = {
  host: null as HTMLDivElement | null,
  root: null as Root | null,
  hadCapture: false,
  originalCapture: undefined as typeof HTMLElement.prototype.setPointerCapture | undefined,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  env.hadCapture = 'setPointerCapture' in HTMLElement.prototype;
  env.originalCapture = HTMLElement.prototype.setPointerCapture;
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  env.host = document.createElement('div');
  document.body.append(env.host);
  env.root = createRoot(env.host);
});

afterEach(async () => {
  await act(async () => env.root!.unmount());
  env.host?.remove();
  if (env.hadCapture && env.originalCapture) {
    HTMLElement.prototype.setPointerCapture = env.originalCapture;
  } else {
    delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function scene(
  id: string,
  title: string,
  start: number,
  end: number,
  extra: Partial<Pick<ProjectScene, 'chapter' | 'excluded'>> = {}
): ProjectScene {
  return { id, title, start, end, chapter: false, excluded: false, ...extra };
}

function marker(
  id: string,
  time: number,
  title: string,
  extra: Partial<Pick<ProjectMarker, 'color' | 'chapter' | 'clipId'>> = {}
): ProjectMarker {
  return { id, time, title, color: 'blue', chapter: false, ...extra };
}

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function dispatchPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture',
  init: {
    clientX?: number;
    clientY?: number;
    button?: number;
    altKey?: boolean;
    pointerId?: number;
  } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    altKey: init.altKey ?? false,
  });
  Object.defineProperties(event, {
    isPrimary: { value: true },
    pointerId: { value: init.pointerId ?? 1 },
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

function dispatchKey(
  target: EventTarget,
  key: string,
  init: { shiftKey?: boolean; isComposing?: boolean; repeat?: boolean } = {}
) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    shiftKey: init.shiftKey ?? false,
    isComposing: init.isComposing ?? false,
    repeat: init.repeat ?? false,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

type MountOptions = {
  inspector?: ReactNode;
  all?: boolean;
  playing?: boolean;
  duration?: number;
  time?: number;
  scenes?: readonly ProjectScene[];
  markers?: readonly ProjectMarker[];
  twoTracks?: boolean;
  anchors?: readonly ReviewAnnotation[];
  tasksActive?: boolean;
  magnet?: boolean;
  busy?: boolean;
  range?: SequenceRange | null;
  submit?: (
    command: StructureCommand,
    apply: (structure: ProjectStructure) => void
  ) => Promise<void>;
};

function mountStructure(options: MountOptions = {}) {
  const duration = options.duration ?? 10;
  const time = options.time ?? 0;
  const commands = createReviewCommandFixture(() => ({ time, duration }));
  const setNotice = vi.fn();
  const openTasks = vi.fn();
  const leaveTasks = vi.fn();
  const seek = vi.fn();
  const pause = vi.fn();
  const play = vi.fn();
  const select = vi.fn();
  const download = vi.fn();
  const operations: StructureCommand[] = [];
  const writes: ProjectStructure[] = [];
  const state = {
    model: null as StoryModel | null,
    fit: undefined as SequenceRange | undefined,
    dismiss: undefined as undefined | null | ((value: null) => void),
    update: null as ((next: Partial<MountOptions>) => void) | null,
  };

  function makeSequence(): ReviewSequence {
    const base = sequenceFixture(duration);
    const tracks = options.twoTracks
      ? [
          base.tracks[0]!,
          {
            ...base.tracks[0]!,
            id: 'overlay',
            name: 'Overlay',
            clips: [{ ...base.tracks[0]!.clips[0]!, id: 'b1' }],
          },
        ]
      : base.tracks;
    return {
      ...base,
      tracks,
      structure: {
        scenes: options.scenes ?? [],
        markers: options.markers ?? [],
      },
    };
  }

  function Observer() {
    state.model = useStructure();
    state.fit = useContext(SceneFit);
    state.dismiss = useContext(StructureOpen);
    return null;
  }

  function Rails({
    anchors,
    busy,
    dur,
  }: {
    anchors: readonly ReviewAnnotation[] | undefined;
    busy: boolean;
    dur: number;
  }) {
    const layout = useRailLayout(800, anchors);
    return (
      <>
        <StructureStrip width={800} layout={layout} {...(anchors ? { anchors } : {})} />
        <StructurePointRail
          width={800}
          duration={dur}
          layout={layout}
          anchors={anchors}
          tasks={null}
          busy={busy}
        >
          {null}
        </StructurePointRail>
      </>
    );
  }

  function Harness() {
    const [cfg, setCfg] = useState(options);
    const [sequence, setSequence] = useState<ReviewSequence>(makeSequence);
    state.update = (next) => setCfg((prev) => ({ ...prev, ...next }));
    const dur = cfg.duration ?? 10;
    const now = cfg.time ?? 0;
    const apply = (structure: ProjectStructure) => setSequence((old) => ({ ...old, structure }));
    return (
      <StructureProvider
        sequence={sequence}
        commands={commands}
        setNotice={setNotice}
        tasksActive={cfg.tasksActive ?? false}
        openTasks={openTasks}
        leaveTasks={leaveTasks}
        duration={dur}
        time={now}
        playing={cfg.playing ?? false}
        frameRate={30}
        magnet={cfg.magnet ?? false}
        active={() => Boolean(cfg.playing)}
        busy={cfg.busy ?? false}
        clipId={undefined}
        group={undefined}
        range={cfg.range ?? null}
        intro={0}
        seek={seek}
        select={select}
        pause={pause}
        play={play}
        download={download}
        read={() => ({ epoch: 0, mapRevision: 0, resultTime: now, source: null, media: null })}
        subscribe={() => () => {}}
        submit={async (command) => {
          operations.push(command);
          if ('value' in command) writes.push(command.value);
          if (cfg.submit) {
            await cfg.submit(command, apply);
            return;
          }
          if ('value' in command) apply(command.value);
        }}
      >
        <Observer />
        <StructureTools />
        {cfg.inspector ?? (
          <StructurePanel
            id="structure-test"
            all={cfg.all ?? false}
            heightButton={null}
            taskName={null}
            taskActions={null}
          />
        )}
        <Rails anchors={cfg.anchors} busy={cfg.busy ?? false} dur={dur} />
        <StructureOverview />
        <SceneDragPreview />
        <ExportChapters />
      </StructureProvider>
    );
  }

  act(() => env.root!.render(<Harness />));
  const host = env.host!;
  const openPanel = () => {
    const btn = host.querySelector<HTMLButtonElement>(`[aria-label="${P}title"]`)!;
    act(() => btn.click());
  };

  return {
    host,
    openPanel,
    commands,
    setNotice,
    openTasks,
    leaveTasks,
    seek,
    pause,
    play,
    select,
    download,
    operations,
    writes,
    get model() {
      return state.model!;
    },
    get fit() {
      return state.fit;
    },
    get dismiss() {
      return state.dismiss;
    },
    update(next: Partial<MountOptions>) {
      act(() => state.update?.(next));
    },
  };
}

it('returns from completed tasks to the inline list and its reports', async () => {
  const advanced = createQuickEditAdvancedState();
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const finished = reviewDraft(ledger, 'done');
  finished.state = 'done';
  finished.completed = ++ledger.clock;
  advanced.ui.review = ledger;
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { width: 640, height: 360, duration: 10, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced,
    },
    draft: null,
  });
  const agent = createReviewAgent(session);
  const note: ReviewAnnotation = { id: 'active', text: 'Trim', anchor: { kind: 'project' } };
  const done = { ...note, id: 'done', text: 'Cut' };
  const doc = { ...session.getSnapshot().document, annotations: [note, done] };
  function TaskInspector() {
    const navigation = useReviewInspectorNavigation({
      contextKey: 'comments',
      selectionLabel: 'Task',
      exportAvailable: false,
    });
    return (
      <ReviewInboxContext.Provider
        value={{
          agent,
          connection: null,
          session,
          navigation,
          document: doc,
          selection: { kind: 'none' },
          current: () => ({ kind: 'point', time: 0 }),
        }}
      >
        <ReviewInspector
          navigation={navigation}
          filename="clip.webm"
          annotations={[note]}
          selectedId={null}
          busy={false}
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          {null}
        </ReviewInspector>
      </ReviewInboxContext.Provider>
    );
  }
  try {
    const { host } = mountStructure({ tasksActive: true, inspector: <TaskInspector /> });
    const panel = host.querySelector('.structure-panel')!;
    const presentation = panel.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorPresentation"]'
    )!;
    if (presentation.getAttribute('aria-pressed') !== 'true') {
      await act(async () => presentation.click());
    }
    const menu = () =>
      panel.querySelector<HTMLButtonElement>(
        '.story-scroll [data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
      )!;
    for (const exit of ['back', 'escape']) {
      expect(panel.querySelector('[data-note-row="active"]')?.textContent).toBe('Trim');
      act(() => menu().click());
      const history = panel.querySelector<HTMLButtonElement>(
        '[aria-label="gallery.reviewTasks.doneTab"]'
      )!;
      act(() => history.click());
      const completed = host.querySelector<HTMLButtonElement>(
        '.review-inbox [data-note-row="done"]'
      )!;
      expect(completed.textContent).toBe('Cut');
      if (exit === 'back') {
        act(() => panel.querySelector<HTMLButtonElement>('.story-head button')!.click());
      } else {
        act(() => completed.focus());
        dispatchKey(completed, 'Escape');
      }
      expect(panel.querySelector('[data-note-row="active"]')?.textContent).toBe('Trim');
      expect(panel.querySelector('[data-structure-tasks]')).toBeNull();
      expect(panel.querySelector('[data-ui="gallery.videoReview.reportActions"]')).not.toBeNull();
      expect(document.activeElement).toBe(menu());
    }
  } finally {
    await session.dispose();
  }
});

it('shows scenes, markers and chapters together, opens tasks and restores the selected tab', () => {
  const ctx = mountStructure({ all: true, scenes: [scene('a', 'Intro', 0, 4)] });
  ctx.openPanel();
  const panel = ctx.host.querySelector('.structure-panel')!;
  expect(panel.querySelector('[role="tablist"]')).toBeNull();
  expect(panel.querySelector('.story-item')).not.toBeNull();
  const marker = panel.querySelector<HTMLButtonElement>(`[aria-label="${P}add"]`)!;
  expect(marker).not.toBeNull();
  expect(panel.textContent).toContain(P + 'chapters');
  act(() => marker.click());
  expect(ctx.model.panel).toBe('markers');
  expect(panel.querySelector('[data-structure-marker]')).not.toBeNull();
  const markerName = () => panel.querySelector<HTMLInputElement>('[data-structure-marker] input')!;
  expect(document.activeElement).toBe(markerName());
  ctx.update({ all: false });
  expect(panel.querySelector('#structure-test-markers-tab')?.getAttribute('aria-selected')).toBe(
    'true'
  );
  expect(document.activeElement).toBe(panel.querySelector('#structure-test-markers-tab'));
  act(() => panel.querySelector<HTMLButtonElement>(`[aria-label="${P}add"]`)!.click());
  expect(ctx.model.markers).toHaveLength(1);
  expect(document.activeElement).toBe(markerName());
  expect(panel.querySelector('summary h3')?.textContent).toBe(P + 'times');
  ctx.update({ all: true });
  act(() => markerName().focus());
  dispatchKey(markerName(), 'Escape');
  expect(document.activeElement).toBe(panel.querySelector('[data-structure-marker] > .story-row'));
  const tasks = panel.querySelector<HTMLButtonElement>('[data-structure-tasks]')!;
  const disclosure = tasks.closest('details')!;
  expect(disclosure.open).toBe(false);
  act(() => disclosure.querySelector('summary')!.click());
  expect(disclosure.open).toBe(true);
  act(() => tasks.click());
  expect(ctx.openTasks).toHaveBeenCalledOnce();
});

it('renames a scene with F2 from another section and restores the scenes tab', () => {
  const ctx = mountStructure({ scenes: [scene('a', 'Intro', 0, 4)] });
  ctx.openPanel();
  const panel = ctx.host.querySelector('.structure-panel')!;
  act(() => panel.querySelector<HTMLButtonElement>('#structure-test-markers-tab')!.click());
  ctx.update({ all: true });
  const row = () => panel.querySelector<HTMLButtonElement>('.story-list .story-row')!;
  dispatchKey(row(), 'F2');
  const name = panel.querySelector<HTMLInputElement>('.story-inline-name input')!;
  expect(name.value).toBe('Intro');
  expect(document.activeElement).toBe(name);
  dispatchKey(name, 'Escape');
  expect(document.activeElement).toBe(row());
  expect(row().getAttribute('aria-pressed')).toBe('true');
  act(() => panel.querySelector<HTMLButtonElement>(`[aria-label="${P}play · Intro"]`)!.click());
  expect(ctx.select).toHaveBeenCalledWith({ start: 0, end: 4 });
  ctx.update({ all: false });
  expect(panel.querySelector('#structure-test-scenes-tab')?.getAttribute('aria-selected')).toBe(
    'true'
  );
  expect(ctx.writes).toHaveLength(0);
});

it('splits at the playhead from the storyboard and selects the new scene', async () => {
  const ctx = mountStructure({ duration: 8, time: 2, scenes: [scene('a', 'Intro', 0, 8)] });
  act(() => ctx.model.storyboard(true));
  const split = ctx.host.querySelector<HTMLButtonElement>(`.story-board [aria-label="${P}split"]`);
  expect(split).not.toBeNull();
  await act(async () => split!.click());
  expect(ctx.model.scenes.map(({ start, end }) => [start, end])).toEqual([
    [0, 2],
    [2, 8],
  ]);
  expect(ctx.model.selected).toEqual([ctx.model.scenes[1]!.id]);
});

it('splits, toggles scene selection, renames with Tab/Enter/Escape, and routes Escape and tabs', async () => {
  const ctx = mountStructure({
    duration: 8,
    time: 2,
    scenes: [scene('a', 'Scene A', 0, 4, { chapter: true }), scene('b', 'Scene B', 4, 8)],
  });
  ctx.openPanel();
  const splitBtn = ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}split"]`)!;
  await act(async () => splitBtn.click());
  expect(ctx.writes).toHaveLength(1);
  expect(ctx.model.scenes).toHaveLength(3);
  expect(ctx.model.selected).toEqual([ctx.model.scenes[1]!.id]);

  // Clicking a scene selects it; clicking the same single selected scene toggles selection off.
  const firstRow = () => ctx.host.querySelectorAll<HTMLButtonElement>('.story-list .story-row')[0]!;
  act(() => firstRow().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.model.selected).toEqual(['a']);
  act(() => firstRow().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.model.selected).toEqual([]);

  // Escape clears selection on the scenes tab first, then closes the panel.
  act(() => firstRow().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.model.selected).toEqual(['a']);
  const panel = () => ctx.host.querySelector<HTMLElement>('.structure-panel')!;
  dispatchKey(panel(), 'Escape');
  expect(ctx.model.selected).toEqual([]);
  expect(ctx.model.panel).toBe('scenes');
  dispatchKey(panel(), 'Escape');
  expect(ctx.model.panel).toBeNull();

  // Reopen, enter inline rename via F2, check validation, IME guard, Tab advance, Enter, Escape.
  ctx.openPanel();
  dispatchKey(firstRow(), 'F2');
  const nameInput = () =>
    ctx.host.querySelector<HTMLInputElement>(
      '.story-rename input[type="text"], .story-rename input'
    )!;
  expect(nameInput()).toBeTruthy();

  act(() => setInputValue(nameInput(), '   '));
  const doneBtn = () => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}done"]`)!;
  await act(async () => doneBtn().click());
  expect(nameInput().validationMessage).toBe(`${P}nameRequired`);

  act(() => setInputValue(nameInput(), 'Intro'));
  expect(nameInput().validationMessage).toBe('');
  dispatchKey(nameInput(), 'Enter', { isComposing: true });
  expect(ctx.model.scenes[0]!.title).toBe('Scene A');

  await act(async () => {
    nameInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  });
  expect(ctx.model.scenes[0]!.title).toBe('Intro');
  expect(ctx.model.renaming).toBe(true);
  expect(ctx.model.selected).toEqual([ctx.model.scenes[1]!.id]);

  act(() => setInputValue(nameInput(), 'Middle'));
  await act(async () => {
    nameInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(ctx.model.scenes[1]!.title).toBe('Middle');
  expect(ctx.model.renaming).toBe(false);

  // Escape in rename discards draft.
  dispatchKey(firstRow(), 'F2');
  act(() => setInputValue(nameInput(), 'Abandoned'));
  dispatchKey(nameInput(), 'Escape');
  expect(ctx.model.renaming).toBe(false);
  expect(ctx.model.scenes[0]!.title).toBe('Intro');

  // The renamed scene stays selected until the user switches tabs.
  expect(ctx.model.selected).toEqual(['a']);
  const tab = (id: string) =>
    ctx.host.querySelector<HTMLButtonElement>(`#structure-test-${id}-tab`)!;
  act(() => tab('markers').click());
  expect(ctx.model.selected).toEqual([]);
  expect(ctx.model.panel).toBe('markers');
  act(() => tab('tasks').click());
  expect(ctx.openTasks).toHaveBeenCalledOnce();
  ctx.update({ tasksActive: true });
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}close"]`)!.click());
  expect(ctx.leaveTasks).toHaveBeenCalledOnce();

  ctx.update({ tasksActive: false });
  ctx.openPanel();
  expect(ctx.dismiss).toBeTypeOf('function');
  act(() => ctx.dismiss?.(null));
  expect(ctx.model.panel).toBeNull();
});

it('drives single-scene and multi-scene SceneForm actions, scope, merge, remove and delete confirmation', async () => {
  let refuse = false;
  const ctx = mountStructure({
    duration: 10,
    scenes: [
      scene('s1', 'First', 0, 3, { chapter: true }),
      scene('s2', 'Second', 3, 6),
      scene('s3', 'Third', 7, 10),
    ],
    submit: async (command, apply) => {
      if (refuse) throw Error('refused');
      if ('value' in command) apply(command.value);
    },
  });
  ctx.openPanel();

  // Open SceneForm for S1 via the scene settings button.
  const inspectS1 = ctx.host.querySelector<HTMLButtonElement>(
    `[aria-label="${P}sceneSettings · First"]`
  )!;
  act(() => inspectS1.click());
  expect(ctx.model.details).toBe(true);

  // Meta toolbar: play, focus, selectRange.
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}play"]`)!.click());
  expect(ctx.play).toHaveBeenCalledOnce();
  expect(ctx.select).toHaveBeenLastCalledWith({ start: 0, end: 3 });

  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}focus"]`)!.click());
  expect(ctx.fit).toEqual({ start: 0, end: 3 });

  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}selectRange"]`)!.click());
  expect(ctx.select).toHaveBeenLastCalledWith({ start: 0, end: 3 });

  // Toggle chapter off and back on, and toggle exclude/restore via the single toolbar button.
  const chapterBtn = () =>
    ctx.host.querySelector<HTMLButtonElement>(
      `[aria-label="${P}chapterOn"], [aria-label="${P}chapterOff"]`
    )!;
  await act(async () => chapterBtn().click());
  expect(ctx.model.scenes[0]!.chapter).toBe(false);
  await act(async () => chapterBtn().click());
  expect(ctx.model.scenes[0]!.chapter).toBe(true);

  const actionByText = (text: string) =>
    [...ctx.host.querySelectorAll<HTMLButtonElement>('.story-form button.story-action')].find((b) =>
      b.textContent?.includes(text)
    )!;
  const excludeToggleButtons = () =>
    ctx.host.querySelectorAll<HTMLButtonElement>(
      `.story-form [aria-label="${P}exclude"], .story-form [aria-label="${P}restore"]`
    );
  expect(excludeToggleButtons()).toHaveLength(1);
  expect(actionByText(`${P}exclude`)).toBeUndefined();
  expect(actionByText(`${P}restore`)).toBeUndefined();

  await act(async () =>
    ctx.host
      .querySelector<HTMLButtonElement>(`.story-note-tools [aria-label="${P}exclude"]`)!
      .click()
  );
  expect(ctx.model.scenes[0]!.excluded).toBe(true);
  expect(excludeToggleButtons()).toHaveLength(1);
  expect(actionByText(`${P}restore`)).toBeUndefined();

  await act(async () =>
    ctx.host
      .querySelector<HTMLButtonElement>(`.story-note-tools [aria-label="${P}restore"]`)!
      .click()
  );
  expect(ctx.model.scenes[0]!.excluded).toBe(false);

  const beforeDisclosure = ctx.operations.length;
  const groups = () => [...ctx.host.querySelectorAll<HTMLDetailsElement>('.story-form details')];
  expect(groups().map((group) => group.querySelector('summary')?.textContent)).toEqual([
    P + 'scope',
    P + 'options',
    P + 'removeGroup',
  ]);
  for (const group of groups()) {
    expect(group.open).toBe(false);
    act(() => {
      group.querySelector('summary')!.click();
      group.dispatchEvent(new Event('toggle'));
    });
  }
  ctx.update({ all: true });
  expect(groups().map((group) => group.open)).toEqual([true, true, true]);
  expect(ctx.operations).toHaveLength(beforeDisclosure);

  // Scope toggles update scopeLabel.
  const musicGroup = ctx.host.querySelector<HTMLElement>(`[aria-label="${P}music"]`)!;
  const musicMove = [...musicGroup.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.textContent?.includes(`${P}withScene`)
  )!;
  act(() => musicMove.click());
  expect(ctx.model.scopeLabel).toBe(`${P}everything`);

  // Export in Options section does not close SceneForm.
  act(() => actionByText(`${P}export`).click());
  expect(ctx.download).toHaveBeenCalledWith({ start: 0, end: 3 });

  // Delete confirmation: open -> cancel -> open -> Escape -> backList closes details.
  act(() => actionByText(`${P}delete`).click());
  expect(ctx.host.querySelector('.story-form')?.textContent).toContain(`${P}confirm`);
  act(() => actionByText(`${P}cancel`).click());
  expect(ctx.host.querySelector('.story-form')?.textContent).not.toContain(`${P}confirm`);

  act(() => actionByText(`${P}delete`).click());
  dispatchKey(ctx.host.querySelector('.story-form')!, 'Escape');
  expect(ctx.host.querySelector('.story-form')?.textContent).not.toContain(`${P}confirm`);

  const back = ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}backList"]`)!;
  expect(back.textContent).toBe(P + 'backList');
  act(() => back.click());
  expect(ctx.model.details).toBe(false);
  expect(document.activeElement).toBe(
    ctx.host.querySelector('.story-item[data-selected=true] .story-row')
  );
  ctx.update({ all: false });

  // Reopen SceneForm to verify duplicate and confirmed delete operations close details.
  const inspectFirst = () =>
    act(() =>
      ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}sceneSettings · First"]`)!.click()
    );
  inspectFirst();
  await act(async () => actionByText(`${P}duplicate`).click());
  expect(ctx.operations.at(-1)).toMatchObject({
    kind: 'structure',
    operation: { mode: 'duplicate', start: 0, end: 3, music: true, graphics: true },
  });
  expect(ctx.model.details).toBe(false);

  inspectFirst();
  act(() => actionByText(`${P}delete`).click());
  await act(async () => actionByText(`${P}delete`).click());
  expect(ctx.operations.at(-1)).toMatchObject({
    kind: 'structure',
    operation: { mode: 'delete', start: 0, end: 3 },
  });
  expect(ctx.model.details).toBe(false);

  // Multi-select contiguous S1+S2, open group details and merge.
  const rows = () => ctx.host.querySelectorAll<HTMLButtonElement>('.story-list .story-row');
  act(() => rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  act(() =>
    rows()[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, shiftKey: true }))
  );
  const editGroup = ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}editGroup · 2"]`)!;
  expect(editGroup.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  act(() => editGroup.click());
  expect(ctx.host.querySelector('.story-meta')?.textContent).toContain(`${P}scenes · 2`);
  expect(excludeToggleButtons()).toHaveLength(1);
  expect(actionByText(`${P}exclude`)).toBeUndefined();
  await act(async () =>
    ctx.host
      .querySelector<HTMLButtonElement>(`.story-note-tools [aria-label="${P}exclude"]`)!
      .click()
  );
  expect(ctx.model.scenes.slice(0, 2).every((v) => v.excluded)).toBe(true);
  await act(async () =>
    ctx.host
      .querySelector<HTMLButtonElement>(`.story-note-tools [aria-label="${P}restore"]`)!
      .click()
  );
  expect(ctx.model.scenes.slice(0, 2).every((v) => !v.excluded)).toBe(true);
  await act(async () => actionByText(`${P}merge`).click());
  expect(ctx.model.scenes).toHaveLength(2);
  expect(ctx.model.scenes[0]).toMatchObject({ id: 's1', start: 0, end: 6 });

  // Non-contiguous selection across gap shows groupGap status and disables gap-blocked actions.
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}backList"]`)!.click());
  act(() => rows()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  act(() =>
    rows()[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, shiftKey: true }))
  );
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}editGroup · 2"]`)!.click());
  expect(ctx.host.querySelector('.story-form [role="status"]')?.textContent).toBe(`${P}groupGap`);
  expect(actionByText(`${P}duplicate`).disabled).toBe(true);
  expect(actionByText(`${P}export`).disabled).toBe(true);
  expect(actionByText(`${P}merge`).disabled).toBe(true);
  expect(actionByText(`${P}delete`).disabled).toBe(true);

  // Remove scenes: stays in details on refusal, closes details on acceptance.
  refuse = true;
  await act(async () => actionByText(`${P}remove`).click());
  expect(ctx.model.details).toBe(true);
  refuse = false;
  await act(async () => actionByText(`${P}remove`).click());
  expect(ctx.model.details).toBe(false);
  expect(ctx.model.scenes).toHaveLength(0);
});

it('edits markers in panel and grouped MarkerPopup with save, cancel, blur guard and popover placement', async () => {
  vi.useFakeTimers();
  const ctx = mountStructure({
    duration: 8,
    twoTracks: true,
    markers: [marker('m1', 1, 'First'), marker('m2', 1.05, '')],
  });

  // Panel marker editor: IME guard, cancel-button blur guard, blur save, save button, Enter, Escape, link, delete.
  ctx.openPanel();
  act(() => ctx.host.querySelector<HTMLButtonElement>('#structure-test-markers-tab')!.click());
  const firstMarker = () =>
    ctx.host.querySelector<HTMLButtonElement>('[data-structure-marker] > .story-row')!;
  const openFirstRow = () => act(() => firstMarker().click());
  const panelInput = () =>
    ctx.host.querySelector<HTMLInputElement>(`.story-form [aria-label="${P}name"]`)!;

  openFirstRow();
  expect(document.activeElement).toBe(panelInput());
  expect(panelInput().selectionEnd).toBe('First'.length);
  expect(panelInput().selectionStart).toBe(0);
  act(() => setInputValue(panelInput(), 'Draft'));
  dispatchKey(panelInput(), 'Enter', { isComposing: true });
  expect(ctx.model.markers[0]!.title).toBe('First');

  const cancelWrap = ctx.host.querySelector<HTMLElement>('[data-story-cancel]')!;
  const cancelBtn = cancelWrap.querySelector<HTMLButtonElement>('button')!;
  dispatchPointer(cancelWrap, 'pointerdown');
  act(() => {
    panelInput().dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: cancelBtn })
    );
  });
  expect(ctx.model.markers[0]!.title).toBe('First');
  act(() => cancelBtn.click());
  expect(ctx.host.querySelector('.story-form')).toBeNull();
  expect(document.activeElement).toBe(firstMarker());

  // Blur outside cancel saves; Save button saves and closes; Enter saves and closes; Escape reverts.
  openFirstRow();
  act(() => setInputValue(panelInput(), 'Blurred'));
  act(() => {
    panelInput().dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body })
    );
  });
  expect(ctx.model.markers[0]!.title).toBe('Blurred');

  act(() => setInputValue(panelInput(), 'Checked'));
  act(() =>
    ctx.host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.save"]')!.click()
  );
  expect(ctx.model.markers[0]!.title).toBe('Checked');
  expect(ctx.host.querySelector('.story-form')).toBeNull();
  expect(document.activeElement).toBe(firstMarker());

  openFirstRow();
  act(() => setInputValue(panelInput(), 'Entered'));
  dispatchKey(panelInput(), 'Enter');
  expect(ctx.model.markers[0]!.title).toBe('Entered');
  expect(ctx.host.querySelector('.story-form')).toBeNull();
  expect(document.activeElement).toBe(firstMarker());

  openFirstRow();
  act(() => setInputValue(panelInput(), 'Reverted'));
  dispatchKey(panelInput(), 'Escape');
  expect(ctx.model.markers[0]!.title).toBe('Entered');
  expect(ctx.host.querySelector('.story-form')).toBeNull();
  expect(document.activeElement).toBe(firstMarker());

  const secondMarker = ctx.host.querySelector<HTMLButtonElement>(
    '[data-structure-marker="m2"] > .story-row'
  )!;
  act(() => secondMarker.click());
  dispatchKey(panelInput(), 'Escape');
  expect(document.activeElement).toBe(secondMarker);

  // Multi-clip LinkControl chooser attaches and detaches a clip.
  openFirstRow();
  const linkBtn = () =>
    ctx.host.querySelector<HTMLButtonElement>(
      `.story-note-tools [aria-label^="${P}link"], .story-note-tools [aria-label^="${P}standalone"]`
    )!;
  act(() => linkBtn().click());
  const linkOptions = ctx.host.querySelectorAll<HTMLButtonElement>('.story-link-options button');
  expect(linkOptions).toHaveLength(2);
  act(() => linkOptions[1]!.click());
  expect(ctx.model.markers[0]!.clipId).toBe('b1');
  act(() => linkBtn().click());
  expect(ctx.model.markers[0]!.clipId).toBeUndefined();

  // Close panel and test grouped rail flag clicks, MarkerPopup switch/save/cancel, and above/below placement.
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}close"]`)!.click());
  const flag = ctx.host.querySelector<HTMLButtonElement>('.story-flag')!;
  expect(flag.querySelector('sup')?.textContent).toBe('2');

  // Single click seeks; double click opens grouped popup above anchor.
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
  const rectSpy = vi
    .spyOn(flag, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(300, 500, 20, 24));

  act(() => flag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.seek).toHaveBeenCalledWith(1);
  expect(document.querySelector('.story-popover')).toBeNull();

  act(() => flag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })));
  const popup = () => document.querySelector<HTMLElement>('.story-popover')!;
  const positioner = () => popup().closest<HTMLElement>('.sniptale-content-popover-positioner')!;
  expect(positioner().style.transform).toBe('translateY(-100%)');

  // Switch between markers in the same group (clicking active item is a no-op; clicking other saves & switches).
  const groupRows = () => popup().querySelectorAll<HTMLButtonElement>('.story-group .story-row');
  expect(groupRows()).toHaveLength(2);
  expect(groupRows()[1]!.textContent).toContain(`${P}marker`);
  act(() => groupRows()[0]!.click());
  expect(ctx.model.marker?.id).toBe('m1');

  const popupInput = () => popup().querySelector<HTMLInputElement>('input')!;
  act(() => setInputValue(popupInput(), 'Popup One'));
  act(() => groupRows()[1]!.click());
  expect(ctx.model.markers[0]!.title).toBe('Popup One');
  expect(ctx.model.marker?.id).toBe('m2');

  // Confirm button saves and returns focus to the flag anchor.
  act(() => setInputValue(popupInput(), 'Popup Two'));
  act(() =>
    popup().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.save"]')!.click()
  );
  expect(ctx.model.markers[1]!.title).toBe('Popup Two');
  expect(document.activeElement).toBe(flag);

  // Position below anchor when availBelow > availAbove, open via keyboard (detail: 0), then cancel.
  rectSpy.mockReturnValue(new DOMRect(300, 20, 20, 24));
  act(() => flag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));
  expect(positioner().style.transform).toBe('');
  act(() => setInputValue(popupInput(), 'Discard Popup'));
  act(() => popup().querySelector<HTMLButtonElement>(`[aria-label="${P}cancel"]`)!.click());
  expect(ctx.model.markers[1]!.title).toBe('Popup Two');
  expect(document.activeElement).toBe(flag);

  // Dragging flag suppresses the following pointer click, and remove button deletes the marker.
  dispatchPointer(flag, 'pointerdown', { clientX: 100 });
  dispatchPointer(flag, 'pointermove', { clientX: 200 });
  dispatchPointer(flag, 'pointerup', { clientX: 200 });
  const seekCount = ctx.seek.mock.calls.length;
  act(() => flag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.seek).toHaveBeenCalledTimes(seekCount);

  ctx.openPanel();
  act(() => ctx.host.querySelector<HTMLButtonElement>('#structure-test-markers-tab')!.click());
  openFirstRow();
  act(() => ctx.host.querySelector<HTMLButtonElement>(`[aria-label="${P}removeMarker"]`)!.click());
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });
  expect(ctx.model.markers).toHaveLength(1);
});

it('resizes shared and unshared scene handles with landing, refusal, Escape, rail layout and snapping', async () => {
  let gate: PromiseWithResolvers<void> | null = null;
  let refuse = false;
  const pointAnchor: ReviewAnnotation = {
    id: 'p1',
    text: 'Point',
    anchor: { kind: 'point', time: 1.5 },
  };
  const ctx = mountStructure({
    duration: 10,
    magnet: true,
    anchors: [pointAnchor],
    scenes: [scene('s1', 'A', 0, 3), scene('s2', 'B', 3, 6), scene('s3', 'C', 7, 10)],
    submit: async (command, apply) => {
      if (gate) await gate.promise;
      if (refuse) throw Error('refused');
      if ('value' in command) apply(command.value);
    },
  });

  // Point anchor offsets caption padding inside S1 without crowding it.
  const firstSlotBtn = ctx.host.querySelector<HTMLButtonElement>('.story-slot-name')!;
  expect(firstSlotBtn.style.paddingInlineStart).not.toBe('');

  // Shared boundary drag between S1 and S2 holds landing draft until save resolves.
  gate = Promise.withResolvers<void>();
  const sharedEnd = ctx.host.querySelectorAll<HTMLButtonElement>('.story-slot .story-grip.end')[0]!;
  dispatchPointer(sharedEnd, 'pointerdown', { clientX: 240 });
  dispatchPointer(sharedEnd, 'pointermove', { clientX: 320 });
  dispatchPointer(sharedEnd, 'pointerup', { clientX: 320 });
  const slots = () => ctx.host.querySelectorAll<HTMLElement>('.story-slot');
  expect(slots()[0]!.style.width).toBe('40%');
  expect(slots()[1]!.style.left).toBe('40%');
  expect(slots()[2]!.style.left).toBe('70%');

  const done = gate;
  gate = null;
  await act(async () => done.resolve());
  expect(ctx.model.scenes[0]!.end).toBeCloseTo(4, 2);
  expect(ctx.model.scenes[1]!.start).toBeCloseTo(4, 2);

  // Unshared start handle on S3 (after gap) resizes via keyboard and reverts landing on refusal.
  refuse = true;
  const s3Start = ctx.host.querySelector<HTMLButtonElement>(
    '.story-slot:nth-child(3) .story-grip.start'
  )!;
  await act(async () => {
    s3Start.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  expect(slots()[2]!.style.left).toBe('70%');
  refuse = false;

  // Escape on story-rail cancels an active resize gesture; without a gesture it clears scene selection.
  dispatchPointer(sharedEnd, 'pointerdown', { clientX: 320 });
  dispatchPointer(sharedEnd, 'pointermove', { clientX: 360 });
  expect(sharedEnd.dataset['resizing']).toBe('true');
  dispatchKey(sharedEnd.closest('.story-rail')!, 'Escape');
  expect(sharedEnd.dataset['resizing']).toBeUndefined();

  act(() => firstSlotBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.model.selected).toEqual(['s1']);
  dispatchKey(firstSlotBtn.closest('.story-rail')!, 'Escape');
  expect(ctx.model.selected).toEqual([]);

  // Crowding a scene title omits caption overrides in useRailLayout, as does a range anchor.
  ctx.update({
    anchors: [0.4, 0.9, 1.4, 1.9, 2.4, 2.9, 3.4, 3.9].map((t, i) => ({
      id: `c${i}`,
      text: `C${i}`,
      anchor: { kind: 'point' as const, time: t },
    })),
  });
  expect(firstSlotBtn.style.paddingInlineStart).toBe('');
  ctx.update({
    anchors: [
      pointAnchor,
      { id: 'r1', text: 'Range', anchor: { kind: 'range', start: 2, end: 4 } },
    ],
  });
  expect(firstSlotBtn.style.paddingInlineStart).toBe('');

  // snapStructureTime respects hidden scenes, optional clipEdges, Alt bypass, and trailing span.
  const g1 = { min: 0, max: 10, time: 0, clipEdges: [2.5] };
  expect(snapStructureTime(ctx.model, g1, 2.52, 0.01, false)).toBe(2.5);
  expect(snapStructureTime(ctx.model, { min: 0, max: 10, time: 0 }, 4.02, 0.01, false)).toBe(4);
  act(() => ctx.model.hide(true));
  expect(snapStructureTime(ctx.model, { min: 0, max: 10, time: 0 }, 4.02, 0.01, false)).toBe(4.02);
  expect(snapStructureTime(ctx.model, { min: 0, max: 10, time: 0 }, 2.52, 0.01, true)).toBe(2.52);
});

it('handles closed-panel scene drag stay/move/cancel and StructureOverview Escape clearing', async () => {
  const ctx = mountStructure({
    duration: 8,
    scenes: [scene('a', 'Alpha', 0, 4), scene('b', 'Beta', 4, 8)],
  });

  const slotsRoot = ctx.host.querySelector<HTMLElement>('.story-slots')!;
  vi.spyOn(slotsRoot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 32));
  const alphaBtn = ctx.host.querySelectorAll<HTMLButtonElement>('.story-slot-name')[0]!;

  // Drag and drop inside own span notifies "stay" and clears temporary closed-panel selection.
  dispatchPointer(alphaBtn, 'pointerdown', { clientX: 100, clientY: 16 });
  dispatchPointer(alphaBtn, 'pointermove', { clientX: 130, clientY: 16 });
  dispatchPointer(alphaBtn, 'pointerup', { clientX: 130, clientY: 16 });
  expect(ctx.setNotice).toHaveBeenLastCalledWith({ message: `${P}stay`, tone: 'info' });
  expect(ctx.model.selected).toEqual([]);

  // Drag past Beta midpoint drops at end (8) and issues a move operation, then clears drag state.
  dispatchPointer(alphaBtn, 'pointerdown', { clientX: 100, clientY: 16 });
  dispatchPointer(alphaBtn, 'pointermove', { clientX: 700, clientY: 16 });
  expect(ctx.host.querySelector('.story-drop')).toBeTruthy();
  expect(ctx.host.querySelector('.story-destination')).toBeTruthy();
  await act(async () => {
    const up = new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 700, clientY: 16 });
    Object.defineProperties(up, { isPrimary: { value: true }, pointerId: { value: 1 } });
    alphaBtn.dispatchEvent(up);
  });
  expect(ctx.operations.at(-1)).toMatchObject({
    kind: 'structure',
    operation: { mode: 'move', start: 0, end: 4, at: 8 },
  });
  expect(ctx.model.drag).toBeUndefined();

  // Escape cancels an active scene drag on window.
  dispatchPointer(alphaBtn, 'pointerdown', { clientX: 100, clientY: 16 });
  dispatchPointer(alphaBtn, 'pointermove', { clientX: 700, clientY: 16 });
  expect(ctx.model.drag).toBeTruthy();
  dispatchKey(window, 'Escape');
  expect(ctx.model.drag).toBeUndefined();

  // StructureOverview Escape clears selection first, then exits storyboard.
  act(() => ctx.model.storyboard(true));
  const board = ctx.host.querySelector<HTMLElement>('.story-board')!;
  const card = board.querySelector<HTMLButtonElement>('.story-card')!;
  act(() => card.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(ctx.model.selected).toEqual(['a']);
  dispatchKey(board, 'Escape');
  expect(ctx.model.selected).toEqual([]);
  expect(ctx.model.board).toBe(true);
  dispatchKey(board, 'Escape');
  expect(ctx.model.board).toBe(false);
});

it('skips contiguous excluded scenes and parks at the end of the last scene', async () => {
  const ctx = mountStructure({
    scenes: [
      scene('a', 'Intro', 0, 2, { excluded: true }),
      scene('b', 'Preroll', 2, 4, { excluded: true }),
      scene('c', 'Main', 4, 8),
      scene('d', 'Outro', 8, 10, { excluded: true }),
    ],
    time: 1,
  });
  expect(ctx.seek).not.toHaveBeenCalled();
  ctx.update({ playing: true });
  await act(async () => {});
  expect(ctx.seek).toHaveBeenLastCalledWith(4);
  expect(ctx.play).toHaveBeenCalledOnce();
  ctx.update({ time: 9 });
  await act(async () => {});
  expect(ctx.seek).toHaveBeenLastCalledWith(10);
  expect(ctx.play).toHaveBeenCalledOnce();
});

it('navigates markers in both directions with wraparound and respects a busy editor', () => {
  const ctx = mountStructure({ time: 2, markers: [marker('a', 1, 'A'), marker('b', 4, 'B')] });
  const navigate = (key: string) =>
    act(() => {
      structureKeys.get(ctx.commands)!(
        new KeyboardEvent('keydown', { key, altKey: true }),
        ctx.host
      );
    });
  navigate('ArrowRight');
  expect(ctx.seek).toHaveBeenLastCalledWith(4);
  navigate('ArrowLeft');
  expect(ctx.seek).toHaveBeenLastCalledWith(1);
  ctx.update({ time: 7 });
  navigate('ArrowRight');
  expect(ctx.seek).toHaveBeenLastCalledWith(1);
  ctx.update({ time: 0 });
  navigate('ArrowLeft');
  expect(ctx.seek).toHaveBeenLastCalledWith(4);
  ctx.update({ busy: true });
  navigate('ArrowRight');
  expect(ctx.seek).toHaveBeenCalledTimes(4);
});

it('keeps the chapter source across views and skips an empty chapter picker', async () => {
  const ctx = mountStructure({ markers: [marker('m1', 1.25, 'Point', { chapter: true })] });
  ctx.openPanel();
  const panel = ctx.host.querySelector('.structure-panel')!;
  const choose = async (source: 'scenes' | 'markers') => {
    await act(async () =>
      panel.querySelector<HTMLButtonElement>(`[aria-label="${P}chapterSource"]`)!.click()
    );
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent === P + source
    );
    await act(async () => option!.click());
  };
  act(() => panel.querySelector<HTMLButtonElement>('#structure-test-chapters-tab')!.click());
  await choose('scenes');
  expect(panel.textContent).not.toContain(P + 'chapterItems');
  expect(panel.textContent).not.toContain(P + 'chapterHint');
  expect(panel.querySelector('.story-details p')?.textContent).toBe(P + 'empty');
  ctx.update({ all: true });
  expect(panel.textContent).not.toContain(P + 'chapterItems');
  expect(panel.querySelector(`[aria-label="TXT · ${P}times"]`)).not.toBeNull();
  expect(panel.querySelector('details details summary h4')?.textContent).toBe(P + 'times');
  await choose('markers');
  expect(panel.textContent).toContain(P + 'chapterItems');
  const nested = [...panel.querySelectorAll('details details summary h4')];
  expect(nested.map((heading) => heading.textContent)).toEqual([P + 'times', P + 'chapterItems']);
  for (const action of [P + 'copy', 'TXT · ' + P + 'chapters', 'CSV · ' + P + 'chapters']) {
    expect(panel.querySelector(`[aria-label="${action}"] svg[aria-hidden="true"]`)).not.toBeNull();
  }
  ctx.update({ all: false });
  expect(panel.querySelector('summary h3')?.textContent).toBe(P + 'chapterItems');
  expect(panel.querySelector('#structure-test-chapters-tab')?.getAttribute('aria-selected')).toBe(
    'true'
  );
  expect(ctx.model.source).toBe('markers');
  expect(ctx.operations).toEqual([]);
});

it('renders chapter count with chapters label and without nested chapter list scroll', () => {
  const ctx = mountStructure({
    duration: 10,
    scenes: [scene('s1', 'Intro', 0, 4, { chapter: true }), scene('s2', 'Body', 4, 10)],
    markers: [marker('m1', 6, 'Key moment', { chapter: true })],
  });
  ctx.openPanel();
  act(() => ctx.host.querySelector<HTMLButtonElement>('#structure-test-chapters-tab')!.click());

  const details = ctx.host.querySelector<HTMLElement>('.structure-panel .story-details')!;
  const headings = [...details.querySelectorAll('strong')].map((el) => el.textContent);
  expect(headings).toContain(`${P}chapters · 2`);
  expect(headings.some((text) => text?.includes(`${P}duration`))).toBe(false);
  expect(details.querySelector('.story-chapter-list')).toBeNull();
  expect(details.querySelectorAll('.story-row')).toHaveLength(3);
});
