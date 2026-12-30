// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  createReviewInspectorTrackView,
  reviewTimelineInspectorCommands,
  useReviewInspectorNavigation,
} from './inspector-navigation';

it('keeps text and document exclusive while preserving other inspector commands', () => {
  const pause = vi.fn();
  const select = vi.fn();
  const open = vi.fn();
  let exportRequest = 0;
  const commands = reviewTimelineInspectorCommands({
    video: { current: { pause } },
    select,
    navigation: { shown: 'speech', setSection: open },
    selectedTextId: 'text',
    requestExport: (update) => {
      exportRequest = update(exportRequest);
    },
  });
  commands.onSelectText('text');
  expect(select).toHaveBeenLastCalledWith({ kind: 'text', id: 'text' });
  expect(open).toHaveBeenLastCalledWith('selected');
  commands.onOpenText();
  expect(select).toHaveBeenLastCalledWith({ kind: 'none' });
  expect(open).toHaveBeenLastCalledWith('text');
  commands.onOpenSpeech();
  expect(open).toHaveBeenLastCalledWith('speech');
  commands.onOpenHistory();
  expect(open).toHaveBeenLastCalledWith('history');
  commands.onOpenExport();
  expect(exportRequest).toBe(1);
  expect(pause).toHaveBeenCalledTimes(3);
});

it('allows document navigation while no video element is mounted', () => {
  const commands = reviewTimelineInspectorCommands({
    video: { current: null },
    select: vi.fn(),
    navigation: { shown: 'export', setSection: vi.fn() },
    selectedTextId: undefined,
    requestExport: vi.fn(),
  });
  expect(commands.exportActive).toBe(true);
  expect(() => commands.onOpenText()).not.toThrow();
  expect(() => commands.onSelectText('text')).not.toThrow();
});

it('projects one exclusive object identity and keeps annotation selection behavior', () => {
  const select = vi.fn();
  const args = {
    video: { current: null },
    select,
    navigation: { shown: 'selected' as const, setSection: vi.fn() },
    selectedTextId: undefined,
    requestExport: vi.fn(),
  };
  const annotation = reviewTimelineInspectorCommands({
    ...args,
    selection: { kind: 'annotation-effect', id: 'annotation' },
  });
  expect(annotation.selectedAnnotationEffectId).toBe('annotation');
  expect(annotation.selectedCursorFocusId).toBeUndefined();
  annotation.onSelectAnnotationEffect('next');
  expect(select).toHaveBeenCalledExactlyOnceWith({ kind: 'annotation-effect', id: 'next' });
  const point = reviewTimelineInspectorCommands({
    ...args,
    selection: { kind: 'cursor-focus', id: 'point', time: 1 },
  });
  expect(point.selectedCursorFocusId).toBe('point');
  expect(point.selectedAnnotationEffectId).toBeNull();
  const event = reviewTimelineInspectorCommands({
    ...args,
    selection: { kind: 'telemetry', ref: { kind: 'action', id: 'event' } },
  });
  expect(event.selectedTelemetryRef).toEqual({ kind: 'action', id: 'event' });
  expect(event.selectedCursorFocusId).toBeUndefined();
});

it('captures the list opener and scroll position only when openFromList is accepted from a list section', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let admitted = false;
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  let setSelected!: (value: boolean) => void;
  let setSettingsAvailable!: (value: boolean) => void;
  function Harness() {
    const [selected, updateSelected] = useState(false);
    const [settingsAvailable, updateSettingsAvailable] = useState(true);
    setSelected = updateSelected;
    setSettingsAvailable = updateSettingsAvailable;
    navigation = useReviewInspectorNavigation({
      beforeAction: (action) => {
        if (admitted) action();
      },
      contextKey: selected ? 'edit:item' : 'settings:none:',
      contextSelection: selected ? { kind: 'edit', id: 'item' } : { kind: 'none' },
      selectionLabel: selected ? 'Edit' : undefined,
      settingsAvailable,
      exportAvailable: true,
    });
    return createElement(
      'div',
      null,
      createElement(
        'div',
        { 'data-ui': 'gallery.videoReview.trackWorkspace' },
        createElement(
          'div',
          { role: 'tabpanel', className: 'workspace-list-panel' },
          createElement('button', { type: 'button', id: 'opener' }, 'Open')
        )
      ),
      createElement(
        'div',
        { className: 'project-summary' },
        createElement('button', { type: 'button', id: 'outside-opener' }, 'Outside')
      )
    );
  }
  try {
    act(() => root.render(createElement(Harness)));
    const container = host.querySelector<HTMLDivElement>('.workspace-list-panel')!;
    const opener = host.querySelector<HTMLButtonElement>('#opener')!;
    const outsideOpener = host.querySelector<HTMLButtonElement>('#outside-opener')!;
    container.scrollTop = 140;

    // Initial default source Track tab starts with shown === 'project' without selectionLabel.
    expect(navigation.shown).toBe('project');
    admitted = false;
    act(() => navigation.openFromList(opener, { keyboard: true }));
    expect(navigation.shown).toBe('project');
    expect(navigation.consumeListOpen()).toBeNull();

    admitted = true;
    act(() => {
      setSelected(true);
      navigation.openFromList(opener, { keyboard: true });
    });
    expect(navigation.shown).toBe('selected');
    const initialCaptured = navigation.consumeListOpen();
    expect(initialCaptured?.trigger).toBe(opener);
    expect(initialCaptured?.scrollContainer).toBe(container);
    expect(initialCaptured?.scrollTop).toBe(140);
    expect(initialCaptured?.keyboard).toBe(true);
    expect(navigation.consumeListOpen()).toBeNull();

    act(() => {
      setSelected(false);
      navigation.setSection('track');
    });
    expect(navigation.shown).toBe('track');
    admitted = false;
    act(() => navigation.openFromList(opener, { keyboard: true }));
    expect(navigation.shown).toBe('track');
    expect(navigation.consumeListOpen()).toBeNull();

    admitted = true;
    act(() => {
      setSelected(true);
      navigation.openFromList(opener, { keyboard: true });
    });
    expect(navigation.shown).toBe('selected');
    const captured = navigation.consumeListOpen();
    expect(captured?.trigger).toBe(opener);
    expect(captured?.scrollContainer).toBe(container);
    expect(captured?.scrollTop).toBe(140);
    expect(captured?.keyboard).toBe(true);
    expect(navigation.consumeListOpen()).toBeNull();

    // Direct open without opener does not record a list origin.
    act(() => {
      setSelected(false);
      navigation.setSection('track');
    });
    act(() => {
      setSelected(true);
      navigation.setSection('selected');
    });
    expect(navigation.shown).toBe('selected');
    expect(navigation.consumeListOpen()).toBeNull();

    // Basic mode source Track tab still mounts trackWorkspace and captures its list opener from project.
    act(() => {
      setSelected(false);
      setSettingsAvailable(false);
      navigation.setSection('project');
    });
    expect(navigation.shown).toBe('project');
    admitted = false;
    act(() => navigation.openFromList(opener, { keyboard: true }));
    expect(navigation.shown).toBe('project');
    expect(navigation.consumeListOpen()).toBeNull();

    admitted = true;
    act(() => {
      setSelected(true);
      navigation.openFromList(opener, { keyboard: true });
    });
    expect(navigation.shown).toBe('selected');
    const basicCaptured = navigation.consumeListOpen();
    expect(basicCaptured?.trigger).toBe(opener);
    expect(basicCaptured?.scrollContainer).toBe(container);
    expect(basicCaptured?.scrollTop).toBe(140);
    expect(basicCaptured?.keyboard).toBe(true);
    expect(navigation.consumeListOpen()).toBeNull();

    // A project trigger outside a mounted trackWorkspace list tabpanel never records a list origin.
    act(() => {
      setSelected(false);
      navigation.setSection('project');
    });
    expect(navigation.shown).toBe('project');
    act(() => {
      setSelected(true);
      navigation.openFromList(outsideOpener, { keyboard: true });
    });
    expect(navigation.shown).toBe('selected');
    expect(navigation.consumeListOpen()).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('guards openPreview with beforeAction, keeps preview on draft context reset, and yields to navigation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let admitted = false;
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  let setContextKey!: (value: string) => void;
  let setSelection!: (value: { kind: 'none' } | { kind: 'edit'; id: string }) => void;
  let setSettingsAvailable!: (value: boolean) => void;
  let setExportRequest!: (value: number) => void;

  function Harness() {
    const [contextKey, updateContextKey] = useState('comments:draft');
    const [contextSelection, updateSelection] = useState<
      { kind: 'none' } | { kind: 'edit'; id: string }
    >({ kind: 'none' });
    const [settingsAvailable, updateSettingsAvailable] = useState(true);
    const [exportRequest, updateExportRequest] = useState(0);
    setContextKey = updateContextKey;
    setSelection = updateSelection;
    setSettingsAvailable = updateSettingsAvailable;
    setExportRequest = updateExportRequest;
    navigation = useReviewInspectorNavigation({
      beforeAction: (action) => {
        if (admitted) action();
      },
      contextKey,
      contextSelection,
      selectionLabel: contextSelection.kind === 'edit' ? 'Edit' : undefined,
      settingsAvailable,
      exportAvailable: true,
      exportRequest,
    });
    return createElement('button', { type: 'button', id: 'preview-trigger' }, 'Project');
  }

  try {
    act(() => root.render(createElement(Harness)));
    const trigger = host.querySelector<HTMLButtonElement>('#preview-trigger')!;
    expect(navigation.shown).toBe('comments');

    // Refused beforeAction keeps the current section and does not record a preview return target.
    admitted = false;
    act(() => navigation.openPreview(trigger));
    expect(navigation.shown).toBe('comments');
    act(() => navigation.closePreview());
    expect(navigation.shown).toBe('comments');

    // Recovery: admitted openPreview enters preview and survives the subsequent draft context reset.
    admitted = true;
    act(() => navigation.openPreview(trigger, 'sound'));
    expect(navigation.shown).toBe('preview');
    expect(navigation.projectTab).toBe('sound');
    const sound = createReviewInspectorTrackView(undefined, true, navigation.projectTab);
    expect(sound.read('source')).toEqual({ tab: 'settings', section: 'sound' });
    expect(sound.sourceSettings.read()).toBe(false);
    act(() => setContextKey('settings:none:'));
    expect(navigation.shown).toBe('preview');

    // closePreview still restores the previous section and focuses the trigger.
    act(() => navigation.closePreview());
    expect(navigation.shown).toBe('comments');
    expect(document.activeElement).toBe(trigger);

    // Re-open preview, then verify explicit section switch leaves preview and clears previewReturn.
    act(() => navigation.openPreview(trigger));
    expect(navigation.projectTab).toBe('preview');
    expect(navigation.shown).toBe('preview');
    act(() => navigation.setSection('track'));
    expect(navigation.shown).toBe('track');
    act(() => navigation.closePreview());
    expect(navigation.shown).toBe('track');

    // Re-open preview, then verify comment context entry leaves preview.
    act(() => navigation.openPreview(trigger));
    expect(navigation.shown).toBe('preview');
    act(() => setContextKey('comments:note-1'));
    expect(navigation.shown).toBe('comments');

    // Re-open preview, then verify object selection leaves preview.
    act(() => setContextKey('settings:none:'));
    act(() => navigation.openPreview(trigger));
    expect(navigation.shown).toBe('preview');
    act(() => {
      setSelection({ kind: 'edit', id: 'e1' });
      setContextKey('edit:e1');
    });
    expect(navigation.shown).toBe('selected');

    // Re-open preview, then verify export request leaves preview.
    act(() => {
      setSelection({ kind: 'none' });
      setContextKey('settings:none:');
    });
    act(() => navigation.openPreview(trigger));
    expect(navigation.shown).toBe('preview');
    act(() => setExportRequest(1));
    expect(navigation.shown).toBe('export');

    // Re-open preview, then verify mode change leaves preview.
    act(() => navigation.openPreview(trigger));
    expect(navigation.shown).toBe('preview');
    act(() => setSettingsAvailable(false));
    expect(navigation.shown).toBe('project');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
