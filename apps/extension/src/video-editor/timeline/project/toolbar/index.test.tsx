// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const history = vi.hoisted(() => ({
  canUndo: true,
  canRedo: false,
  onUndo: vi.fn(),
  onRedo: vi.fn(),
  onAutosaveChange: vi.fn(),
}));
vi.mock('../../../runtime/controller/composition/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../runtime/controller/composition/hooks')>()),
  useVideoEditorProjectMenuController: () => ({
    onCreateProject: vi.fn(),
    onDialogVisibilityChange: vi.fn(),
  }),
  useVideoEditorHistoryController: () => history,
  useVideoEditorAutosaveController: () => ({ enabled: true, onChange: history.onAutosaveChange }),
  useVideoEditorHeaderController: () => ({
    projectName: 'Project',
    saveStateMeta: { state: 'saved' },
    grid: { magnetEnabled: true, onToggleMagnet: vi.fn() },
    onOpenExportDialog: vi.fn(),
  }),
}));

import { ProjectTimelineToolbar } from './index';
import { CommandPressScope } from '@sniptale/ui/control-language/press';

type ProjectTimelineToolbarTestProps = ComponentProps<typeof ProjectTimelineToolbar>;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function createInsertionActions() {
  return {
    onAddActionEvent: vi.fn(),
    onAddMotionRegion: vi.fn(),
    onAddShapeOverlay: vi.fn(),
    onAddTextOverlay: vi.fn(),
    onAddTrack: vi.fn(),
    onEnableCursorTrack: vi.fn(),
    onImport: {
      audio: vi.fn(),
      image: vi.fn(),
      video: vi.fn(),
    },
    onUnsupportedFileDrop: vi.fn(),
  };
}

function createToolbarProps(): ProjectTimelineToolbarTestProps {
  return {
    playback: {
      currentTime: 0,
      duration: 8,
      isPlaying: false,
      playbackRange: null,
      onSeekToEnd: vi.fn(),
      onSeekToStart: vi.fn(),
      onTogglePlay: vi.fn(),
      onClearPlaybackRange: vi.fn(),
      onStepToNextFrame: vi.fn(),
      onStepToPreviousFrame: vi.fn(),
    },
    onOpenEffects: vi.fn(),
    canDuplicateSelection: true,
    canDeleteSelectedClip: true,
    canEditSelectedClip: true,
    canSplitSelectedClip: true,
    fitSelectionDuration: 8,
    insertion: createInsertionActions(),
    onDeleteSelectedClip: vi.fn(),
    onDuplicateSelectedClip: vi.fn(),
    onFitProject: vi.fn(),
    onFitSelection: vi.fn(),
    onSplitSelectedClip: vi.fn(),
    onTimelinePreviewSuspendedChange: vi.fn(),
    onZoomChange: vi.fn(),
    pixelsPerSecond: 120,
    selectedClip: true,
  };
}

function renderToolbar() {
  const nextContainer = document.createElement('div');
  container = nextContainer;
  document.body.appendChild(nextContainer);
  root = createRoot(nextContainer);

  act(() => {
    root?.render(
      <CommandPressScope value={true}>
        <ProjectTimelineToolbar {...createToolbarProps()} />
      </CommandPressScope>
    );
  });

  return nextContainer;
}

it('keeps editing, playback and view controls together in the timeline header', () => {
  const renderedContainer = renderToolbar();

  const toolbar = renderedContainer.firstElementChild as HTMLDivElement | null;
  const regions = toolbar ? Array.from(toolbar.children) : [];
  expect(regions[0]?.textContent).not.toContain('videoEditor.timeline.addButton');
  expect(regions[0]?.textContent).not.toContain('videoEditor.timeline.addTrack');
  expect(regions[0]?.textContent).toContain('videoEditor.effectsLibrary.openCatalog');
  expect(regions[0]?.textContent).toContain('videoEditor.timeline.split');
  expect(regions).toHaveLength(3);
  expect(toolbar?.querySelector('[data-playback-counter]')).not.toBeNull();
  expect(regions[2]?.textContent).not.toContain('videoEditor.timeline.telemetryToggle');
  expect(
    regions[2]?.querySelector('[data-ui="video-editor.timeline.toolbar.fit-project"]')
  ).not.toBeNull();
  expect(regions[2]?.querySelector('input[aria-label="videoEditor.timeline.zoom"]')).not.toBeNull();
});

it('routes available history actions from the timeline and disables unavailable redo', () => {
  const rendered = renderToolbar();
  const undo = rendered.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.timeline.toolbar.undo"]'
  );
  const redo = rendered.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.timeline.toolbar.redo"]'
  );
  expect(undo).not.toBeNull();
  expect(redo).not.toBeNull();
  expect(undo?.disabled).toBe(false);
  expect(redo?.disabled).toBe(true);
  act(() => {
    undo?.click();
    redo?.click();
  });
  expect(history.onUndo).toHaveBeenCalledTimes(1);
  expect(history.onRedo).not.toHaveBeenCalled();
});

it('opens project actions, cancels creation, and dismisses the menu with Escape or outside click', () => {
  const host = renderToolbar();
  const trigger = host.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.timeline.toolbar.project-menu"]'
  )!;
  const clickNamed = (label: string) =>
    act(() =>
      [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent === label)!
        .click()
    );
  act(() => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  clickNamed('videoEditor.app.newProjectAction');
  expect(document.querySelector('[role=dialog]')).not.toBeNull();
  act(() =>
    document
      .querySelector('[role=dialog]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(document.querySelector('[role=dialog]')).toBeNull();
  act(() => trigger.click());
  clickNamed('videoEditor.app.copyProjectAction');
  expect(document.querySelector('input[id]')).not.toBeNull();
  act(() =>
    document
      .querySelector('[role=dialog]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  act(() => trigger.click());
  clickNamed('videoEditor.app.exportButton');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  act(() => trigger.click());
  act(() =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  );
  expect(document.activeElement?.textContent).toBe('videoEditor.app.newProjectAction');
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  act(() => trigger.click());
  act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('holds editing actions disabled during playback and preparation, retaining navigation', () => {
  renderToolbar();
  const props = createToolbarProps();
  for (const preparing of [false, true]) {
    act(() =>
      root?.render(
        <ProjectTimelineToolbar
          {...props}
          playback={{ ...props.playback, isPlaying: !preparing, isPreparingPlayback: preparing }}
        />
      )
    );
    const editing = container!.querySelector('fieldset')!;
    expect(editing.disabled).toBe(true);
    expect(
      container!.querySelector<HTMLButtonElement>('[data-ui="video-editor.timeline.toolbar.undo"]')!
        .disabled
    ).toBe(true);
    expect(
      container!.querySelector<HTMLInputElement>('input[type="range"]')!.matches(':disabled')
    ).toBe(false);
  }
  act(() => root?.render(<ProjectTimelineToolbar {...props} />));
  expect(container!.querySelector('fieldset')!.disabled).toBe(false);
  expect(
    container!.querySelector<HTMLButtonElement>('[data-ui="video-editor.timeline.toolbar.undo"]')!
      .disabled
  ).toBe(false);
});

it('places autosave directly after redo and binds its switch', () => {
  renderToolbar();
  const redo = container!.querySelector('[data-ui="video-editor.timeline.toolbar.redo"]')!;
  expect(redo.nextElementSibling?.className).toContain('w-px');
  const autosave = redo.nextElementSibling?.nextElementSibling;
  expect(autosave?.getAttribute('data-ui')).toBe('autosave-control');
  expect(autosave?.nextElementSibling?.getAttribute('data-ui')).toBe(
    'video-editor.timeline.toolbar.separator'
  );
  const separators = container!.querySelectorAll(
    '[data-ui="video-editor.timeline.toolbar.separator"]'
  );
  expect(separators).toHaveLength(4);
  for (const separator of separators) {
    expect(separator.classList.contains('h-4')).toBe(true);
    expect(separator.classList.contains('self-center')).toBe(true);
    expect(separator.getAttribute('aria-hidden')).toBe('true');
  }
  act(() => autosave!.querySelector<HTMLButtonElement>('button')!.click());
  act(() => document.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  expect(history.onAutosaveChange).toHaveBeenCalledWith(false);
});

it('keeps scoped history commands quiet and cancels their armed keyboard press', () => {
  const rendered = renderToolbar();
  const undo = rendered.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.timeline.toolbar.undo"]'
  )!;
  const before = history.onUndo.mock.calls.length;
  expect(undo.dataset['commandChrome']).toBe('true');
  expect(undo.querySelector(':scope > .sniptale-command-content svg')).not.toBeNull();
  expect(undo.hasAttribute('aria-pressed')).toBe(false);
  act(() => {
    undo.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  expect(undo.dataset['pressing']).toBe('true');
  act(() => {
    undo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    undo.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
  });
  expect(undo.dataset['pressing']).toBeUndefined();
  expect(history.onUndo).toHaveBeenCalledTimes(before);
  const magnet = rendered.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.timeline.toolbar.magnet"]'
  )!;
  expect(magnet.getAttribute('aria-pressed')).toBe('true');
  expect(magnet.dataset['commandChrome']).toBeUndefined();
});
