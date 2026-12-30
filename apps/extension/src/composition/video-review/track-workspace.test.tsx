// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import { Info, Scan } from 'lucide-react';
import {
  ReviewTrackHeaderSectionSlotContext,
  ReviewTrackWorkspace,
  ReviewTrackWorkspaceHeading,
  useReviewTrackListVisible,
} from './track-workspace';
import { ReviewInspectorPresentation, reviewInspectorActions } from './inspector-sections';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import {
  createReviewInspectorTrackView,
  useReviewInspectorTrackNavigation,
} from './inspector-navigation';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('switches lane tabs by click and keyboard while retaining the mounted collection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Fixture({ settings = true }: { settings?: boolean }) {
    const [view] = useState(createReviewInspectorTrackView);
    return (
      <>
        <ReviewTrackWorkspaceHeading id="lane" track="originalAudio" />
        <ReviewTrackWorkspace
          id="lane"
          track="originalAudio"
          view={view}
          list={<input aria-label="filter" defaultValue="retained" />}
          sections={
            settings
              ? [
                  {
                    id: 'audio',
                    label: 'Audio',
                    icon: Info,
                    content: <button>Global settings</button>,
                  },
                ]
              : []
          }
        />
      </>
    );
  }
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const key = async (value: string) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true })
      );
    });
  try {
    await act(async () => root.render(<Fixture />));
    const filter = host.querySelector('input')!;
    await act(async () => tabs()[1]!.click());
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[id="lane-list"]')?.hasAttribute('hidden')).toBe(true);
    tabs()[1]!.focus();
    await key('Home');
    expect(document.activeElement).toBe(tabs()[0]);
    expect(host.querySelector('input')).toBe(filter);
    await key('ArrowRight');
    expect(document.activeElement).toBe(tabs()[1]);
    await key('ArrowLeft');
    expect(document.activeElement).toBe(tabs()[0]);
    await key('End');
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    await key('Escape');
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => tabs()[0]!.click());
    expect(filter.value).toBe('retained');
    await act(async () => tabs()[1]!.click());
    await act(async () => root.render(<Fixture settings={false} />));
    expect(tabs()).toHaveLength(0);
    expect(host.querySelector('[id="lane-list"]')?.hasAttribute('hidden')).toBe(false);
    expect(host.querySelector('[id="lane-audio"]')).toBeNull();
    expect(host.querySelector('[id="lane-list"]')?.getAttribute('aria-labelledby')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('retains the collection, drafts and actions across lane presentations', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const count = vi.fn();
  const guard = vi.fn((apply: () => void) => apply());
  const view = createReviewInspectorTrackView(guard);
  const command = vi.fn();
  function ListAction() {
    return useReviewTrackListVisible() ? <button>List action</button> : null;
  }
  function Fixture({
    all = false,
    settings = true,
    track = 'source',
  }: {
    all?: boolean;
    settings?: boolean;
    track?: 'source' | 'text';
  }) {
    const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
    return (
      <ReviewInspectorPresentation
        value={all ? 'all' : 'sections'}
        section="track"
        onSectionCountChange={count}
      >
        <ReviewTrackWorkspaceHeading id="lane" track={track} onSectionSlot={setSlot} />
        <ReviewTrackHeaderSectionSlotContext value={slot}>
          <ReviewTrackWorkspace
            key={track}
            id="lane"
            track={track}
            view={view}
            list={<input aria-label="search" />}
            trackActions={<ListAction />}
            sections={[
              ...(settings
                ? [
                    { id: 'name', label: 'Name', icon: Info, content: <input aria-label="name" /> },
                    {
                      id: 'style',
                      label: 'Style',
                      icon: Scan,
                      initiallyOpen: false,
                      content: <input aria-label="style" />,
                    },
                  ]
                : []),
              reviewInspectorActions(<button onClick={command}>Command</button>),
            ]}
          />
        </ReviewTrackHeaderSectionSlotContext>
      </ReviewInspectorPresentation>
    );
  }
  const switches = () => [...host.querySelectorAll<HTMLButtonElement>('h3 button')];
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const search = () => host.querySelector<HTMLInputElement>('[aria-label="search"]')!;
  const name = () => host.querySelector<HTMLInputElement>('[aria-label="name"]')!;
  const list = () => host.querySelector<HTMLElement>('#lane-list')!;
  const breadcrumb = () => host.querySelector('.review-track-heading-section');
  try {
    act(() => root.render(<Fixture />));
    const filter = search();
    const panel = list();
    filter.value = 'clip';
    panel.scrollTop = 137;
    expect(count).toHaveBeenLastCalledWith(3);
    expect(breadcrumb()?.textContent).toBe('gallery.videoReview.trackList');
    act(() => root.render(<Fixture all />));
    expect(count).toHaveBeenLastCalledWith(3);
    expect(tabs()).toHaveLength(0);
    expect(host.querySelector('[role="tabpanel"]')).toBeNull();
    expect(breadcrumb()).toBeNull();
    expect(switches().map((button) => button.textContent)).toEqual([
      'gallery.videoReview.trackList',
      'Name',
      'Style',
    ]);
    expect(switches().map((button) => button.getAttribute('aria-expanded'))).toEqual([
      'true',
      'true',
      'false',
    ]);
    for (const button of switches()) {
      const body = document.getElementById(button.getAttribute('aria-controls')!)!;
      expect(body.getAttribute('role')).toBe('region');
      expect(body.getAttribute('aria-labelledby')).toBe(button.id);
      expect(body.hidden).toBe(button.getAttribute('aria-expanded') === 'false');
    }
    expect(list()).toBe(panel);
    expect(list().scrollTop).toBe(137);
    expect(list().textContent).toContain('List action');
    act(() => switches()[0]!.click());
    expect(list().hidden).toBe(true);
    expect(list().textContent).not.toContain('List action');
    act(() => switches()[2]!.click());
    expect(host.querySelector<HTMLElement>('#lane-style')!.hidden).toBe(false);
    const draft = name();
    draft.value = 'Draft';
    const commands = host.querySelectorAll<HTMLButtonElement>('[data-section="actions"] button');
    expect(commands).toHaveLength(1);
    act(() => commands[0]!.click());
    expect(command).toHaveBeenCalledOnce();
    act(() => root.render(<Fixture />));
    expect(guard).not.toHaveBeenCalled();
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(list().hidden).toBe(false);
    expect(search()).toBe(filter);
    expect(search().value).toBe('clip');
    expect(list().scrollTop).toBe(137);
    act(() => tabs()[1]!.click());
    expect(name()).toBe(draft);
    expect(name().value).toBe('Draft');
    act(() => root.render(<Fixture all />));
    expect(list().hidden).toBe(true);
    expect(switches()[2]!.getAttribute('aria-expanded')).toBe('true');
    act(() => switches()[0]!.click());
    expect(search()).toBe(filter);
    act(() => root.render(<Fixture />));
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(breadcrumb()?.textContent).toBe('Name');
    expect(list().hidden).toBe(true);
    act(() => root.render(<Fixture all settings={false} />));
    expect(count).toHaveBeenLastCalledWith(1);
    expect(switches()).toHaveLength(0);
    expect(tabs()).toHaveLength(0);
    expect(name()).toBeNull();
    expect(list().hidden).toBe(false);
    expect(search()).toBe(filter);
    expect(guard).toHaveBeenCalledOnce();
    act(() => root.render(<Fixture all track="text" />));
    expect(switches()[0]!.textContent).toBe('gallery.videoReview.trackText');
    expect(list().classList.contains('overflow-clip')).toBe(true);
    expect(switches()[2]!.getAttribute('aria-expanded')).toBe('false');
    act(() => root.render(<Fixture all />));
    expect(list().classList.contains('review-track-list-scroll')).toBe(true);
    expect(switches()[2]!.getAttribute('aria-expanded')).toBe('true');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
  expect(count).toHaveBeenLastCalledWith(0);
});

it('uses a plain source title and a row above the retained list and individual setting panels', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const modeChanges = vi.fn();
  function Fixture() {
    const [view] = useState(() =>
      createReviewInspectorTrackView((action) => {
        modeChanges();
        action();
      })
    );
    return (
      <>
        <ReviewTrackWorkspaceHeading id="source" track="source" />
        <ReviewTrackWorkspace
          id="source"
          track="source"
          view={view}
          list={<input aria-label="source-filter" defaultValue="retained search" />}
          sections={[
            {
              id: 'information',
              label: 'Project',
              icon: Info,
              content: <div>Source information</div>,
            },
            {
              id: 'canvas',
              label: 'Canvas',
              icon: Scan,
              content: <input aria-label="canvas-setting" />,
            },
          ]}
        />
      </>
    );
  }
  try {
    await act(async () => root.render(<Fixture />));
    expect(host.querySelector('h2')?.textContent).toBe('gallery.videoReview.sourceVideo');
    expect(host.querySelector('h2')?.closest('button')).toBeNull();
    expect(host.querySelector('h2 svg.lucide-film')).not.toBeNull();
    const footer = host.querySelector(
      '[data-ui="gallery.videoReview.inspectorSectionNavigation"]'
    )!;
    const tabs = [...footer.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(3);
    expect(tabs[0]!.getAttribute('aria-label')).toBe('gallery.videoReview.trackList');
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    const list = host.querySelector<HTMLInputElement>('[aria-label="source-filter"]')!;
    list.value = 'changed filter';
    await act(async () => tabs[2]!.click());
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[aria-label="canvas-setting"]')).not.toBeNull();
    expect(modeChanges).toHaveBeenCalledTimes(1);
    await act(async () => tabs[1]!.click());
    expect(host.querySelector('#source-information')).not.toBeNull();
    expect(modeChanges).toHaveBeenCalledTimes(1);
    await act(async () => tabs[2]!.click());
    expect(modeChanges).toHaveBeenCalledTimes(1);
    expect(host.querySelector('#source-canvas h3')).toBeNull();
    expect(host.querySelector('#source-list')?.hasAttribute('hidden')).toBe(true);
    expect(footer.parentElement!.firstElementChild).toBe(footer);
    tabs[2]!.focus();
    await act(async () =>
      tabs[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    );
    expect(document.activeElement).toBe(tabs[0]);
    expect(host.querySelector('[aria-label="source-filter"]')).toBe(list);
    expect(list.value).toBe('changed filter');
    await act(async () =>
      tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(document.activeElement).toBe(tabs[1]);
    expect(host.querySelector('#source-information')?.textContent).toContain('Source information');
    expect(host.querySelector('#source-information')?.getAttribute('aria-labelledby')).toBe(
      tabs[1]!.id
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('restores each lane view and applies Back and Open Project intents without moving UI ownership', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let owner!: ReturnType<typeof useReviewInspectorTrackNavigation>;
  let admitted = true;
  const guard = vi.fn((action: () => void) => {
    if (admitted) action();
  });
  const section = vi.fn();
  function Fixture({
    styleLane = false,
    settings = false,
  }: {
    styleLane?: boolean;
    settings?: boolean;
  }) {
    owner = useReviewInspectorTrackNavigation({
      styleLane,
      navigation: { shown: settings ? 'preview' : 'track', setSection: section },
      selection: { kind: 'none' },
      beforeAction: guard,
      cancelAnnotation: { current: null },
      setDrawing: vi.fn(),
      setCutting: vi.fn(),
      setAudioTool: vi.fn(),
      setAudioRange: vi.fn(),
      select: vi.fn(),
    });
    return (
      <ReviewTrackWorkspace
        key={owner.track}
        id="lane"
        track={owner.track}
        view={owner.project ?? owner.view}
        list={<input aria-label="filter" defaultValue="retained" />}
        sections={[
          {
            id: settings ? 'preview' : 'first',
            label: 'First',
            icon: Info,
            content: <input aria-label="first-field" />,
          },
          {
            id: owner.track === 'voiceover' ? 'audio' : 'second',
            label: 'Second',
            icon: Scan,
            content: <input aria-label="second-field" />,
          },
        ]}
      />
    );
  }
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  try {
    await act(async () => root.render(<Fixture />));
    const list = host.querySelector('input')!;
    list.value = 'kept filter';
    await act(async () => tabs()[2]!.click());
    expect(host.querySelector('[aria-label="filter"]')).toBe(list);
    expect(list.value).toBe('kept filter');
    const requests = guard.mock.calls.length;
    await act(async () => tabs()[2]!.click());
    expect(guard).toHaveBeenCalledTimes(requests);
    await act(async () => owner.openTrack('music'));
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => tabs()[1]!.click());
    await act(async () => owner.openTrack('source'));
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => root.render(<Fixture styleLane />));
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => tabs()[1]!.click());
    await act(async () => root.render(<Fixture styleLane settings />));
    expect(owner.project?.project).toBe(true);
    expect(tabs()).toHaveLength(2);
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => tabs()[1]!.click());
    await act(async () => root.render(<Fixture styleLane />));
    expect(owner.project).toBeNull();
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => root.render(<Fixture settings />));
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
    admitted = false;
    section.mockClear();
    await act(async () => owner.openTrack('music'));
    expect(section).not.toHaveBeenCalled();
    expect(owner.track).toBe('source');
    admitted = true;
    await act(async () => owner.openTrack('voiceover', 'audio'));
    expect(section).toHaveBeenLastCalledWith('track');
    await act(async () => root.render(<Fixture />));
    expect(owner.project).toBeNull();
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[aria-label="second-field"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps tab commands free of geometry reads while preserving interrupted motion and resized positions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let command = false,
    origin = 100,
    scale = 1,
    reduced = false;
  const reads: string[] = [],
    resize: ResizeObserverCallback[] = [],
    progressReads: number[] = [];
  const moves: {
    node: HTMLElement;
    delta: number;
    progress: number;
    cancelled: boolean;
    options: KeyframeAnimationOptions;
  }[] = [];
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const transform = frames[0]?.['transform'];
      const move = {
        node: this,
        delta:
          typeof transform === 'string'
            ? Number.parseFloat(transform.replace('translateX(', ''))
            : NaN,
        progress: 0,
        cancelled: false,
        options,
      };
      moves.push(move);
      return {
        cancel: () => {
          move.cancelled = true;
        },
        effect: {
          getComputedTiming: () => {
            progressReads.push(move.progress);
            return { progress: move.progress };
          },
        },
      } as unknown as Animation;
    },
  });
  const host = document.createElement('div'),
    root = createRoot(host);
  document.body.append(host);
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const id = this.dataset['inspectorTabMotion'];
      if (!id) return new DOMRect(this.getAttribute('role') === 'tablist' ? origin : 0, 0, 28, 32);
      if (command) reads.push(id);
      const active = host.querySelector<HTMLElement>(
        '[data-inspector-tab-motion][data-active="true"]'
      )?.dataset['inspectorTabMotion'];
      const base =
        id === 'first'
          ? 0
          : id === 'second'
            ? active === 'first'
              ? 100
              : 30
            : active === 'first'
              ? 130
              : 60;
      const move = [...moves].reverse().find((move) => move.node === this && !move.cancelled);
      return new DOMRect(
        origin + base * scale + (move ? move.delta * (1 - move.progress) : 0),
        0,
        28,
        32
      );
    });
  function Fixture({ many = false }: { many?: boolean }) {
    const [value, setValue] = useState('first');
    return (
      <ReviewInspectorSectionNavigation
        id="motion"
        value={value}
        onChange={(next) => {
          command = false;
          setValue(next);
        }}
        items={[
          { id: 'first', label: 'First', icon: Info },
          { id: 'second', label: 'Second', icon: Info },
          { id: 'third', label: 'Third', icon: Info },
          ...(many
            ? Array.from({ length: 6 }, (_, index) => ({
                id: `extra${index}`,
                label: `Extra ${index}`,
                icon: Info,
              }))
            : []),
        ]}
      />
    );
  }
  const clickThird = () => {
    command = true;
    act(() => host.querySelector<HTMLButtonElement>('#motion-third-tab')!.click());
  };
  const key = (key: string) => {
    command = true;
    act(() =>
      host
        .querySelector('[role="tablist"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    );
  };
  try {
    act(() => root.render(<Fixture />));
    clickThird();
    expect(reads).toEqual([]);
    const first = moves.at(-1)!;
    expect(first.node.dataset['inspectorTabMotion']).toBe('second');
    expect(first.delta).toBe(70);
    expect(first.options).toEqual({ duration: 100, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    first.progress = 0.4;
    key('Home');
    expect(reads).toEqual([]);
    expect(first.cancelled).toBe(true);
    const interrupted = [...moves].reverse().find((move) => move.node === first.node)!;
    expect(progressReads).toContain(0.4);
    expect(interrupted.delta).toBeCloseTo(-28, 6);
    interrupted.progress = 0.5;
    scale = 0.5;
    origin = 400;
    act(() => resize.forEach((callback) => callback([], {} as ResizeObserver)));
    clickThird();
    expect(reads).toEqual([]);
    expect(interrupted.cancelled).toBe(true);
    expect(moves.at(-1)!.delta).toBeCloseTo(21, 6);
    act(() => root.render(null));
    expect(moves.every((move) => move.cancelled)).toBe(true);
    reduced = true;
    act(() => root.render(<Fixture />));
    const count = moves.length;
    clickThird();
    expect(moves).toHaveLength(count);
    reduced = false;
    act(() => root.render(<Fixture many />));
    key('End');
    expect(reads).toEqual([]);
    expect(moves).toHaveLength(count);
    expect(host.querySelector('#motion-extra5-tab')?.getAttribute('aria-selected')).toBe('true');
  } finally {
    act(() => root.unmount());
    host.remove();
    context.mockRestore();
    rect.mockRestore();
    if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    vi.unstubAllGlobals();
  }
});

it('focuses keyboard tabs after accepted value commit and keeps same-value and refused requests bounded', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = document.createElement('div'),
    root = createRoot(host);
  document.body.append(host);
  let handling = false;
  const focused: {
    id: string;
    handling: boolean;
    selected: string | null;
    options: FocusOptions | undefined;
  }[] = [];
  const nativeFocus = HTMLElement.prototype.focus;
  const focus = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions
  ) {
    if (this.getAttribute('role') === 'tab')
      focused.push({
        id: this.id,
        handling,
        selected: this.getAttribute('aria-selected'),
        options,
      });
    nativeFocus.call(this, options);
  });
  function Fixture({
    allowed = true,
    synchronous = false,
    many = false,
  }: {
    allowed?: boolean;
    synchronous?: boolean;
    many?: boolean;
  }) {
    const [value, setValue] = useState('first');
    return (
      <>
        <ReviewInspectorSectionNavigation
          id="focus"
          value={value}
          onChange={(next) => {
            if (!allowed) return;
            if (synchronous) flushSync(() => setValue(next));
            else setValue(next);
          }}
          items={[
            { id: 'first', label: 'First', icon: Info },
            { id: 'second', label: 'Second', icon: Info },
            { id: 'third', label: 'Third', icon: Info },
            ...(many
              ? Array.from({ length: 6 }, (_, index) => ({
                  id: `extra${index}`,
                  label: `Extra ${index}`,
                  icon: Info,
                }))
              : []),
          ]}
        />
        <button data-outside>Outside</button>
      </>
    );
  }
  const key = (value: string) =>
    act(() => {
      handling = true;
      host
        .querySelector('[role="tablist"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
      handling = false;
    });
  const current = () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
  try {
    act(() => root.render(<Fixture />));
    key('ArrowRight');
    expect(focused).toEqual([
      {
        id: 'focus-second-tab',
        handling: false,
        selected: 'true',
        options: { preventScroll: true },
      },
    ]);
    expect(document.activeElement).toBe(current());
    key('Home');
    const first = current();
    const count = focused.length;
    key('Home');
    expect(focused).toHaveLength(count);
    act(() => host.querySelector<HTMLButtonElement>('[data-outside]')!.focus());
    key('Home');
    expect(document.activeElement).toBe(first);
    expect(focused.at(-1)).toEqual({
      id: 'focus-first-tab',
      handling: false,
      selected: 'true',
      options: { preventScroll: true },
    });
    act(() => root.render(<Fixture allowed={false} />));
    const accepted = focused.length;
    key('End');
    expect(document.activeElement).toBe(first);
    expect(focused).toHaveLength(accepted);
    act(() => root.render(<Fixture />));
    expect(focused).toHaveLength(accepted);
    key('ArrowLeft');
    expect(current().id).toBe('focus-third-tab');
    expect(document.activeElement).toBe(current());
    act(() => root.render(<Fixture synchronous />));
    key('Home');
    expect(document.activeElement).toBe(current());
    expect(focused.at(-1)?.selected).toBe('true');
    expect(focused.at(-1)?.options).toEqual({ preventScroll: true });
    act(() => root.render(<Fixture many />));
    key('End');
    expect(document.activeElement?.id).toBe('focus-extra5-tab');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    key('Home');
    expect(document.activeElement?.id).toBe('focus-first-tab');
  } finally {
    act(() => root.unmount());
    host.remove();
    context.mockRestore();
    focus.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('uses the resolved section in the breadcrumb without rerendering ancestors', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let admitted = true;
  let ancestorRenders = 0;
  let trackView!: ReturnType<typeof createReviewInspectorTrackView>;

  function Fixture({
    track = 'source',
    sections = [
      { id: 'canvas', label: 'Canvas', icon: Scan, content: <div>Canvas body</div> },
      { id: 'style', label: 'Style', icon: Info, content: <div>Style body</div> },
    ],
  }: {
    track?: 'source' | 'music' | 'zoom';
    sections?: { id: string; label: string; icon: typeof Info; content: ReactNode }[];
  }) {
    ancestorRenders += 1;
    const [view] = useState(() =>
      createReviewInspectorTrackView((action) => {
        if (admitted) action();
      })
    );
    trackView = view;
    const [sectionSlot, setSectionSlot] = useState<HTMLSpanElement | null>(null);
    return (
      <>
        <ReviewTrackWorkspaceHeading id="lane" track={track} onSectionSlot={setSectionSlot} />
        <ReviewTrackHeaderSectionSlotContext value={sectionSlot}>
          <ReviewTrackWorkspace
            key={track}
            id="lane"
            track={track}
            view={view}
            list={<div>List body</div>}
            sections={sections}
          />
        </ReviewTrackHeaderSectionSlotContext>
      </>
    );
  }

  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const breadcrumb = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackHeadingSection"]');
  const separator = () => host.querySelector<HTMLElement>('.review-track-heading-sep');

  try {
    await act(async () => root.render(<Fixture />));
    expect(breadcrumb()?.textContent).toBe('gallery.videoReview.trackList');
    expect(separator()?.textContent).toBe('/');
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.inspectorSectionNavigation"]')
        ?.getAttribute('data-variant')
    ).toBe('track');

    // Switching tabs updates the header breadcrumb without re-rendering the ancestor.
    const rendersBeforeSwitch = ancestorRenders;
    await act(async () => tabs()[1]!.click());
    expect(breadcrumb()?.textContent).toBe('Canvas');
    expect(ancestorRenders).toBe(rendersBeforeSwitch);

    // Refused admission preserves current resolved tab, focus, and breadcrumb.
    tabs()[1]!.focus();
    admitted = false;
    await act(async () =>
      tabs()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    );
    expect(tabs()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(breadcrumb()?.textContent).toBe('Canvas');

    // Admitted keyboard navigation moves focus and updates the breadcrumb.
    admitted = true;
    await act(async () =>
      tabs()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[2]);
    expect(breadcrumb()?.textContent).toBe('Style');
    expect(ancestorRenders).toBe(rendersBeforeSwitch);

    // Controlled external updates via trackView propagate to the breadcrumb.
    await act(async () => trackView.show('source', 'list'));
    expect(breadcrumb()?.textContent).toBe('gallery.videoReview.trackList');
    await act(async () => trackView.choose('source', 'style'));
    expect(breadcrumb()?.textContent).toBe('Style');

    // Removing the remembered section falls back to the first available section.
    await act(async () =>
      root.render(
        <Fixture
          sections={[
            { id: 'canvas', label: 'Canvas', icon: Scan, content: <div>Canvas body</div> },
          ]}
        />
      )
    );
    expect(breadcrumb()?.textContent).toBe('Canvas');

    // Lanes with no section choices render a plain heading and no navigation row.
    await act(async () => root.render(<Fixture track="zoom" sections={[]} />));
    expect(tabs()).toHaveLength(0);
    expect(breadcrumb()).toBeNull();
    expect(separator()).toBeNull();
    expect(host.querySelector('h2')?.textContent).toBe('gallery.videoReview.zoomTrack');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps track and segmented buttons in place when the active tab changes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let width = 305;
  const resizeCallbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 7 }),
  } as unknown as CanvasRenderingContext2D);
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tablist' ? width : 0;
    });
  const animateCalls = vi.fn();
  const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: animateCalls,
  });

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  const sixItems = [
    { id: 'list', label: 'Track', icon: Info },
    { id: 'canvas', label: 'Canvas', icon: Scan },
    { id: 'style', label: 'Style', icon: Info },
    { id: 'presentation', label: 'Intro & Outro', icon: Info },
    { id: 'watermark', label: 'Watermark', icon: Info },
    { id: 'information', label: 'About project', icon: Info },
  ];
  const twoItems = [
    { id: 'list', label: 'Track', icon: Info },
    { id: 'volume', label: 'Volume', icon: Scan },
  ];
  const fourStyleItems = [
    { id: 'background', label: 'Background', icon: Info },
    { id: 'header', label: 'Header', icon: Scan },
    { id: 'filter', label: 'Filters', icon: Info },
    { id: 'transitions', label: 'Transitions', icon: Info },
  ];

  function Fixture({
    variant,
    items,
  }: {
    variant: 'track' | 'segmented';
    items: readonly { id: string; label: string; icon: typeof Info }[];
  }) {
    const [value, setValue] = useState(items[0]!.id);
    return (
      <ReviewInspectorSectionNavigation
        id="stable"
        value={value}
        items={items}
        onChange={setValue}
        variant={variant}
      />
    );
  }

  const tablist = () => host.querySelector<HTMLElement>('[role="tablist"]')!;
  const slotWidths = () =>
    [...host.querySelectorAll<HTMLElement>('[data-inspector-tab-motion]')].map((slot) =>
      slot.style.getPropertyValue('--review-tab-width')
    );
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

  try {
    // 6-tab track lane at narrow 305px collapses to equal icon cells and never shifts on selection.
    width = 305;
    act(() => root.render(<Fixture key="six" variant="track" items={sixItems} />));
    expect(tablist().getAttribute('data-track-layout')).toBe('icons');
    expect(slotWidths()).toEqual(['', '', '', '', '', '']);
    act(() => tabs()[2]!.click());
    act(() => tabs()[5]!.click());
    expect(tablist().getAttribute('data-track-layout')).toBe('icons');
    expect(slotWidths()).toEqual(['', '', '', '', '', '']);
    expect(animateCalls).not.toHaveBeenCalled();

    // Resizing to 525px uses compact full labels with deterministic widths independent of active tab.
    width = 525;
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(tablist().getAttribute('data-track-layout')).toBe('labels-compact');
    const compactWidths = slotWidths();
    expect(compactWidths.every((value) => value.endsWith('px'))).toBe(true);
    act(() => tabs()[0]!.click());
    act(() => tabs()[3]!.click());
    expect(slotWidths()).toEqual(compactWidths);
    expect(animateCalls).not.toHaveBeenCalled();

    // Resizing to wide 585px expands all 6 labels with deterministic widths independent of active tab.
    width = 585;
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(tablist().getAttribute('data-track-layout')).toBe('labels');
    const wideWidths = slotWidths();
    expect(wideWidths.every((value) => value.endsWith('px'))).toBe(true);
    act(() => tabs()[0]!.click());
    act(() => tabs()[3]!.click());
    expect(slotWidths()).toEqual(wideWidths);
    expect(animateCalls).not.toHaveBeenCalled();

    // 2-tab track lane uses equal label cells on narrow and compact label widths on wide.
    width = 305;
    act(() => root.render(<Fixture key="two" variant="track" items={twoItems} />));
    expect(tablist().getAttribute('data-track-layout')).toBe('labels-equal');
    width = 525;
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(tablist().getAttribute('data-track-layout')).toBe('labels');
    const twoWideWidths = slotWidths();
    act(() => tabs()[1]!.click());
    expect(slotWidths()).toEqual(twoWideWidths);
    expect(animateCalls).not.toHaveBeenCalled();

    // Segmented variant (B1 Style switcher) keeps equal cells for 4 tabs and keyboard navigation.
    act(() => root.render(<Fixture key="segmented" variant="segmented" items={fourStyleItems} />));
    expect(tablist().getAttribute('data-variant')).toBe('segmented');
    expect(tablist().style.getPropertyValue('--review-tab-count')).toBe('4');
    tabs()[0]!.focus();
    act(() => tablist().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(tabs()[3]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[3]);
    expect(animateCalls).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    context.mockRestore();
    clientWidth.mockRestore();
    if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    vi.unstubAllGlobals();
  }
});

it('shows the breadcrumb when the selected tab caption is hidden or clipped', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let width = 620;
  let fontScale = 7;
  let clipStyleByOnePixel = false;
  let ancestorRenders = 0;
  const resizeCallbacks: ResizeObserverCallback[] = [];
  let resolveFontsReady!: () => void;
  const fontsReady = new Promise<void>((resolve) => {
    resolveFontsReady = resolve;
  });
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: fontsReady },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * fontScale }),
  } as unknown as CanvasRenderingContext2D);
  const labelAvailableWidth = (labelNode: HTMLElement): number => {
    const tablist = labelNode.closest<HTMLElement>('[role="tablist"]');
    if (!tablist || tablist.getAttribute('data-track-layout') === 'icons') return 0;
    const slot = labelNode.closest<HTMLElement>('[data-inspector-tab-motion]');
    const slotWidth = Number.parseFloat(slot?.style.getPropertyValue('--review-tab-width') ?? '');
    if (!Number.isFinite(slotWidth)) return Math.max(0, Math.floor((width - 8) / 2) - 32);
    const chrome = tablist.getAttribute('data-track-layout') === 'labels-compact' ? 24 : 32;
    return Math.max(0, Math.floor(slotWidth - chrome));
  };
  const labelNaturalWidth = (labelNode: HTMLElement): number => {
    const tablist = labelNode.closest<HTMLElement>('[role="tablist"]');
    if (!tablist || tablist.getAttribute('data-track-layout') === 'icons') return 0;
    return Math.ceil((labelNode.textContent?.length ?? 0) * fontScale);
  };
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tablist') return width;
      if (this.classList.contains('review-inspector-tab-label')) {
        return Math.min(labelNaturalWidth(this), labelAvailableWidth(this));
      }
      return 0;
    });
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('review-inspector-tab-label')) {
        if (clipStyleByOnePixel && this.textContent === 'Style') return this.clientWidth + 1;
        return labelNaturalWidth(this);
      }
      return 0;
    });

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  function Fixture() {
    ancestorRenders += 1;
    const [view] = useState(createReviewInspectorTrackView);
    const [sectionSlot, setSectionSlot] = useState<HTMLSpanElement | null>(null);
    return (
      <>
        <ReviewTrackWorkspaceHeading id="adaptive" track="source" onSectionSlot={setSectionSlot} />
        <ReviewTrackHeaderSectionSlotContext value={sectionSlot}>
          <ReviewTrackWorkspace
            id="adaptive"
            track="source"
            view={view}
            list={<div>List body</div>}
            sections={[
              { id: 'canvas', label: 'Canvas', icon: Scan, content: <div>Canvas body</div> },
              { id: 'style', label: 'Style', icon: Info, content: <div>Style body</div> },
              {
                id: 'presentation',
                label: 'Intro & Outro',
                icon: Info,
                content: <div>Presentation body</div>,
              },
              {
                id: 'watermark',
                label: 'Watermark',
                icon: Info,
                content: <div>Watermark body</div>,
              },
              {
                id: 'information',
                label: 'About project',
                icon: Info,
                content: <div>Information body</div>,
              },
            ]}
          />
        </ReviewTrackHeaderSectionSlotContext>
      </>
    );
  }

  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const tablist = () => host.querySelector<HTMLElement>('[role="tablist"]')!;
  const breadcrumb = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackHeadingSection"]');
  const separator = () => host.querySelector<HTMLElement>('.review-track-heading-sep');

  try {
    // Wide width where the selected caption fits hides the duplicate header breadcrumb.
    width = 760;
    await act(async () => root.render(<Fixture />));
    expect(tablist().getAttribute('data-track-layout')).toBe('labels');
    expect(breadcrumb()).toBeNull();
    expect(separator()).toBeNull();
    expect(host.querySelector('h2')?.textContent).toBe('gallery.videoReview.sourceVideo');
    const rendersAfterMount = ancestorRenders;

    // Compact width keeps all full captions visible without showing a duplicate breadcrumb.
    width = 700;
    await act(async () =>
      resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver))
    );
    expect(tablist().getAttribute('data-track-layout')).toBe('labels-compact');
    await act(async () => tabs()[2]!.click());
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(breadcrumb()).toBeNull();

    // Actual DOM clipping of the selected caption shows the breadcrumb without ancestor rerenders.
    await act(async () => tabs()[1]!.click());
    clipStyleByOnePixel = true;
    await act(async () => tabs()[2]!.click());
    expect(breadcrumb()?.textContent).toBe('Style');
    await act(async () => tabs()[1]!.click());
    expect(breadcrumb()).toBeNull();
    await act(async () => tabs()[2]!.click());
    await act(async () =>
      resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver))
    );
    expect(breadcrumb()?.textContent).toBe('Style');
    expect(separator()?.textContent).toBe('/');
    expect(ancestorRenders).toBe(rendersAfterMount);
    clipStyleByOnePixel = false;
    await act(async () =>
      resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver))
    );
    expect(breadcrumb()).toBeNull();

    // Resizing down to icon-only mode shows the breadcrumb while keeping focus on the active tab.
    tabs()[2]!.focus();
    width = 305;
    await act(async () =>
      resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver))
    );
    expect(tablist().getAttribute('data-track-layout')).toBe('icons');
    expect(breadcrumb()?.textContent).toBe('Style');
    expect(separator()?.textContent).toBe('/');
    expect(document.activeElement).toBe(tabs()[2]);

    // Keyboard navigation in icon-only mode updates the breadcrumb without ancestor rerenders.
    await act(async () =>
      tabs()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(tabs()[3]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[3]);
    expect(breadcrumb()?.textContent).toBe('Intro & Outro');
    expect(ancestorRenders).toBe(rendersAfterMount);

    await act(async () =>
      tabs()[3]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    );
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[2]);
    expect(breadcrumb()?.textContent).toBe('Style');
    expect(ancestorRenders).toBe(rendersAfterMount);

    // Resizing back to a width where the selected label fits hides the breadcrumb again.
    width = 760;
    await act(async () =>
      resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver))
    );
    expect(tablist().getAttribute('data-track-layout')).toBe('labels');
    expect(breadcrumb()).toBeNull();
    expect(document.activeElement).toBe(tabs()[2]);
    expect(ancestorRenders).toBe(rendersAfterMount);

    // Font readiness re-evaluates fit at the same width and shows the breadcrumb if loaded metrics clip the active tab.
    await act(async () => tabs()[3]!.click());
    expect(breadcrumb()).toBeNull();
    fontScale = 10;
    await act(async () => {
      resolveFontsReady();
      await fontsReady;
    });
    expect(breadcrumb()?.textContent).toBe('Intro & Outro');
    expect(ancestorRenders).toBe(rendersAfterMount);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    context.mockRestore();
    clientWidth.mockRestore();
    scrollWidth.mockRestore();
    if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
    else Reflect.deleteProperty(document, 'fonts');
    vi.unstubAllGlobals();
  }
});
