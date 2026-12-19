// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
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
