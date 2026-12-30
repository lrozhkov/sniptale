// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Info, Shapes, Type } from 'lucide-react';
import { ReviewButton } from './controls';
import { AudioTemplateHeader, useTemplateOriginal } from './audio-preset-drawer';
import { ReviewInspector as Inspector } from './inspector';
import { ReviewInspectorSectionNavigationVariantContext } from './inspector-section-navigation';
import {
  createReviewInspectorTrackView,
  useReviewInspectorNavigation,
} from './inspector-navigation';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { reviewSelectionIcon, reviewSelectionLabel } from './selected-properties';
import { ReviewTrackWorkspace, ReviewTrackWorkspaceHeading } from './track-workspace';
import { ReviewVoiceoverRecording } from './voiceover-panel';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewSelection } from '../../features/video/review/types';
import { CompactSegmentedSelector } from '../../ui/compact-inspector-controls/control-renderers';
import { ToggleField } from '../../ui/compact-inspector-controls';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { NumericValueField } from '../../ui/compact-inspector-controls/numeric';
import { PresetDrawerField } from '../../ui/preset-drawer/drawer';

let ownerRenders = 0;
let currentNavigation: ReturnType<typeof useReviewInspectorNavigation>;

function ReviewInspector(
  props: Omit<Parameters<typeof Inspector>[0], 'navigation'> & {
    contextKey?: string;
    contextSelection?: ReviewSelection;
    exportRequest?: number;
  }
) {
  ownerRenders++;
  const navigation = useReviewInspectorNavigation({
    ...props,
    exportAvailable: !!props.actions,
    recordingAvailable: !!props.recording,
  });
  currentNavigation = navigation;
  return <Inspector {...props} navigation={navigation} />;
}

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('cancels the Alt menu shortcut only for an editable focused number', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[]}
          selectedId={null}
          busy={false}
          contextKey="edit:1"
          selectionLabel="Selection"
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
          onHover={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          <NumericValueField
            label="Duration"
            value={1}
            onPreviewValue={vi.fn()}
            onCommitValue={vi.fn()}
          />
          <input aria-label="Text" />
        </ReviewInspector>
      )
    );
    const number = host.querySelector<HTMLInputElement>('[aria-label="Duration"]')!;
    const text = host.querySelector<HTMLInputElement>('[aria-label="Text"]')!;
    const prevented = (node: HTMLElement, type: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent(type, {
        key: 'Alt',
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => node.dispatchEvent(event));
      return event.defaultPrevented;
    };
    act(() => number.focus());
    expect(prevented(number, 'keydown')).toBe(true);
    expect(prevented(number, 'keyup')).toBe(true);
    expect(prevented(number, 'keydown', { ctrlKey: true })).toBe(false);
    expect(prevented(number, 'keydown', { key: 'ArrowLeft', altKey: true })).toBe(false);
    act(() => text.focus());
    expect(prevented(number, 'keyup')).toBe(false);
    expect(prevented(text, 'keyup')).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('hover highlights without seeking; comment selection and edit are distinct explicit actions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBack = vi.fn();
  const onSelect = vi.fn();
  const onEdit = vi.fn();
  const onHover = vi.fn();
  const onDelete = vi.fn();
  const onToggleHeight = vi.fn();
  const annotation = { id: 'a', text: 'Comment', anchor: { kind: 'point' as const, time: 2 } };
  try {
    act(() =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[annotation]}
          selectedId={null}
          busy={false}

          onBack={vi.fn()}

          onAdd={vi.fn()}
          onSelect={onSelect}
          onEdit={onEdit}
          onHover={onHover}
          onDelete={onDelete}
          onReport={vi.fn()}
        >
          {null}
        </ReviewInspector>
      )
    );
    expect(host.querySelector('header h2')?.textContent).toBe('gallery.videoReview.comments');
    expect(host.querySelector('header h2')?.getAttribute('title')).toBeNull();
    expect(host.querySelectorAll('[title="clip.webm"]')).toHaveLength(0);
    act(() =>
      host.querySelector('li')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    );
    expect(onHover).toHaveBeenCalledWith(annotation);
    expect(onSelect).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>('li button')!.click());
    expect(onSelect).toHaveBeenCalledWith(annotation);
    expect(onEdit).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="gallery.videoReview.showOnVideo"]')).toBeNull();
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.editComment"]')!
        .click()
    );
    expect(onEdit).toHaveBeenCalledWith(annotation);
    const unselectedRemove = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.deleteSelected"]'
    )!;
    expect(unselectedRemove).not.toBeNull();
    expect(unselectedRemove.disabled).toBe(false);
    act(() =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[annotation]}
          selectedId={annotation.id}
          fullHeight
          onToggleHeight={onToggleHeight}
          busy={false}
          onBack={onBack}
          onAdd={vi.fn()}
          onSelect={onSelect}
          onEdit={onEdit}
          onHover={onHover}
          onDelete={onDelete}
          onReport={vi.fn()}
        >
          {null}
        </ReviewInspector>
      )
    );
    expect(host.querySelector('[aria-label="gallery.videoReview.showOnVideo"]')).toBeNull();
    expect(onEdit).toHaveBeenCalledOnce();
    const headerActions = host.querySelectorAll<HTMLButtonElement>(
      'header button:not([role="menu"] button)'
    );
    const close = host.querySelector<HTMLButtonElement>('[aria-label="common.actions.close"]')!;
    const height = host.querySelector<HTMLButtonElement>(
      '[aria-label="videoEditor.app.panelRestoreHeight"]'
    )!;
    expect(close).not.toBeNull();
    expect(height.getAttribute('aria-label')).toBe('videoEditor.app.panelRestoreHeight');
    const reportMenu = host.querySelector(
      '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
    );
    expect(reportMenu).not.toBeNull();
    expect([...headerActions].slice(-3)).toEqual([close, reportMenu, height]);
    act(() => close.click());
    expect(onBack).toHaveBeenCalledOnce();
    act(() => height.click());
    expect(onToggleHeight).toHaveBeenCalledOnce();
    const remove = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.deleteSelected"]'
    )!;
    expect(remove.textContent).toBe('');
    expect(remove.title).toBe('gallery.videoReview.deleteSelected');
    expect(remove.querySelector('svg')).not.toBeNull();
    expect(remove.className).toContain('!w-8');
    expect(remove.parentElement?.className).toContain('review-inspector-row-actions');
    expect(
      remove.parentElement?.querySelector('[aria-label="gallery.videoReview.editComment"]')
    ).not.toBeNull();
    act(() => remove.click());
    expect(onDelete).toHaveBeenCalledWith(annotation);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it(
  'mounts Edit and Delete for every task card including unselected,' +
    ' reveals both on hover/focus, and targets that exact task',
  () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const first = { id: 'n1', text: 'First task', anchor: { kind: 'point' as const, time: 1 } };
    const second = { id: 'n2', text: 'Second task', anchor: { kind: 'point' as const, time: 2 } };
    const onDelete = vi.fn();
    const render = (busy = false) =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[first, second]}
          selectedId={first.id}
          busy={busy}
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={onDelete}
          onReport={vi.fn()}
        >
          {null}
        </ReviewInspector>
      );
    try {
      act(() => render(false));
      const cards = [...host.querySelectorAll<HTMLLIElement>('.review-inspector-list > li')];
      expect(cards).toHaveLength(2);
      expect(cards[0]!.getAttribute('data-selected')).toBe('true');
      expect(cards[1]!.getAttribute('data-selected')).toBe('false');
      const firstEdit = cards[0]!.querySelector<HTMLButtonElement>(
        '[aria-label="gallery.videoReview.editComment"]'
      )!;
      const secondEdit = cards[1]!.querySelector<HTMLButtonElement>(
        '[aria-label="gallery.videoReview.editComment"]'
      )!;
      const firstDelete = cards[0]!.querySelector<HTMLButtonElement>('[data-note-delete]')!;
      const secondDelete = cards[1]!.querySelector<HTMLButtonElement>('[data-note-delete]')!;
      expect(firstEdit).not.toBeNull();
      expect(secondEdit).not.toBeNull();
      expect(firstDelete).not.toBeNull();
      expect(secondDelete).not.toBeNull();
      expect(secondDelete.disabled).toBe(false);

      act(() => secondDelete.click());
      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onDelete).toHaveBeenCalledWith(second);

      act(() => render(true));
      expect(cards[0]!.querySelector<HTMLButtonElement>('[data-note-delete]')!.disabled).toBe(true);
      expect(cards[1]!.querySelector<HTMLButtonElement>('[data-note-delete]')!.disabled).toBe(true);

      const css = readFileSync(
        resolve(process.cwd(), 'apps/extension/src/composition/video-review/inspector.css'),
        'utf8'
      );
      expect(css).toContain(
        '.review-inspector-list > li:not(:hover):not(:focus-within) .review-inspector-row-actions button {'
      );
      expect(css).not.toContain('button:not([data-note-delete])');
      expect(css).not.toContain('.review-composer-tools .sniptale-field-clear');
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it.each([false, true])(
  'restores a removed note action locally unless focus moved elsewhere=%s',
  (focusElsewhere) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const other = document.createElement('button');
    document.body.append(host, other);
    const root = createRoot(host);
    const note = { id: 'note', text: 'Note', anchor: { kind: 'point' as const, time: 2 } };
    const render = (visible: boolean, busy = false) =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={visible ? [note] : []}
          selectedId={visible ? note.id : null}
          busy={busy}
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
      );
    try {
      act(() => render(true));
      const remove = host.querySelector<HTMLButtonElement>('[data-note-delete]')!;
      remove.focus();
      if (focusElsewhere) other.focus();
      act(() => remove.click());
      act(() => render(true, true));
      // Native disabling blurs the active button before its row disappears.
      if (remove.disabled && document.activeElement === remove) {
        document.body.tabIndex = -1;
        document.body.focus();
        document.body.removeAttribute('tabindex');
      }
      act(() => render(false));
      expect(host.querySelector('[data-note-delete]')).toBeNull();
      expect(document.activeElement).toBe(
        focusElsewhere ? other : host.querySelector('.review-inspector-list')
      );
    } finally {
      act(() => root.unmount());
      host.remove();
      other.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('keeps scene navigation independent of selection and resets Basic to notes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (advanced: boolean, contextKey: string, selectionLabel?: string) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}

        onBack={vi.fn()}

        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
        settingsAvailable={advanced}
        contextKey={contextKey}
        {...(selectionLabel ? { selectionLabel } : {})}
        scene={<p>Scene controls</p>}
      >
        <p>Selected controls</p>
      </ReviewInspector>
    );
  try {
    await act(async () => render(false, 'comments'));
    expect(host.querySelector('[aria-label="gallery.videoReview.inspector"]')).toBeNull();
    expect(host.textContent).not.toContain('gallery.videoReview.committed');
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).not.toBeNull();
    expect(
      host.querySelector(
        '[data-ui="gallery.videoReview.reportActions"] [aria-label="gallery.app.selectionBackup"]'
      )
    ).toBeNull();
    await act(async () => render(false, 'edit:cut-1', 'Cut'));
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorPresentation"]')).toBeNull();
    expect(host.textContent).toContain('Selected controls');
    expect(host.textContent).not.toContain('gallery.videoReview.commentsEmpty');
    expect(host.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
    await act(async () => currentNavigation.setSection('comments'));
    expect(host.textContent).not.toContain('Selected controls');
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).not.toBeNull();
    await act(async () => currentNavigation.setSection('selected'));
    expect(host.textContent).toContain('Selected controls');
    await act(async () => render(false, 'comments'));
    expect(host.querySelector('[aria-label="gallery.videoReview.inspector"]')).toBeNull();
    await act(async () => render(true, 'settings:none:'));
    await act(async () => currentNavigation.setSection('scene'));
    expect(host.querySelector('[data-ui="gallery.videoReview.exportFooter"]')).toBeNull();
    expect(host.textContent).toContain('Scene controls');
    expect(host.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorPresentation"]')).toBeNull();
    await act(async () => render(true, 'settings:zoom:z1', 'Zoom'));
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorPresentation"]')).toBeNull();
    expect(host.textContent).toContain('Selected controls');
    expect(host.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).toBeNull();
    await act(async () => currentNavigation.setSection('scene'));
    expect(host.textContent).toContain('Scene controls');
    expect(host.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).toBeNull();
    await act(async () => currentNavigation.setSection('selected'));
    expect(host.textContent).toContain('Selected controls');
    expect(host.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.reportActions"]')).toBeNull();
    await act(async () => render(false, 'comments'));
    expect(host.textContent).not.toContain('Selected controls');
    expect(host.textContent).not.toContain('Scene controls');
    expect(host.querySelector('[aria-label="gallery.videoReview.inspector"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('consumes export requests once and returns to the same selected edit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let selection = { kind: 'edit' as const, id: 'cut-1' };
  const render = (request: number, busy = false) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={busy}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
        contextKey="edit:cut-1"
        contextSelection={selection}
        selectionLabel="Cut"
        settingsAvailable
        exportRequest={request}
        actions={
          <label>
            Quality
            <input defaultValue="high" />
          </label>
        }
        scene={<p>Scene controls</p>}
      >
        <p>Cut controls</p>
      </ReviewInspector>
    );
  try {
    await act(async () => render(0));
    expect(host.textContent).toContain('Cut controls');
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
    await act(async () => render(1));
    const exporting = () => host.querySelector('[data-ui="gallery.videoReview.exportSection"]');
    expect(exporting()).not.toBeNull();
    expect(exporting()!.querySelector('[aria-label="gallery.app.selectionBackup"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
    expect(exporting()?.querySelector('h3')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.exportFooter"]')).toBeNull();
    expect(host.querySelector('.review-inspector-scroll')?.contains(exporting())).toBe(true);
    await act(async () => render(1, true));
    expect(exporting()).not.toBeNull();
    selection = { kind: 'edit', id: 'cut-1' };
    await act(async () => render(1));
    expect(exporting()).toBeNull();
    expect(host.textContent).toContain('Cut controls');
    await act(async () => render(2));
    expect(exporting()).not.toBeNull();
    await act(async () => currentNavigation.setSection('scene'));
    expect(host.textContent).toContain('Scene controls');
    await act(async () => render(2, true));
    expect(exporting()).toBeNull();
    await act(async () => currentNavigation.setSection('export'));
    expect(exporting()).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(['scene', 'selected', 'history', 'export'] as const)(
  'returns from Preview to %s without leaving the editor or changing selection',
  (section) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const leave = vi.fn();
    let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
    function Fixture() {
      navigation = useReviewInspectorNavigation({
        settingsAvailable: true,
        selectionLabel: 'Selected object',
        contextKey: 'selected:x',
        exportAvailable: true,
      });
      return (
        <>
          <button
            id="preview-trigger"
            onClick={(event) => navigation.openPreview(event.currentTarget)}
          >
            Preview
          </button>
          <Inspector
            filename="clip"
            annotations={[]}
            selectedId={null}
            busy={false}
            settingsAvailable
            selectionLabel="Selected object"
            navigation={navigation}
            scene={<span>Scene</span>}
            actions={
              <>
                <input aria-label="Export range" defaultValue="whole" />
                <button
                  id="export-sound"
                  onClick={(event) => navigation.openPreview(event.currentTarget, 'sound')}
                >
                  Project sound
                </button>
              </>
            }
            actionHistory={<span>History</span>}
            preview={<button>Quality</button>}
            onBack={leave}
            onAdd={vi.fn()}
            onSelect={vi.fn()}
            onHover={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onReport={vi.fn()}
          >
            <span>Object</span>
          </Inspector>
        </>
      );
    }
    try {
      act(() => root.render(<Fixture />));
      act(() => navigation.setSection(section));
      const trigger = host.querySelector<HTMLButtonElement>('#preview-trigger')!;
      if (section === 'export') {
        const range = host.querySelector<HTMLInputElement>('[aria-label="Export range"]')!;
        range.value = 'selection';
        const sound = host.querySelector<HTMLButtonElement>('#export-sound')!;
        act(() => sound.click());
        expect(navigation.projectTab).toBe('sound');
        const panel = host.querySelector<HTMLElement>(
          '[data-ui="gallery.videoReview.previewInspector"]'
        )!;
        expect(document.activeElement).toBe(panel);
        act(() =>
          panel.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          )
        );
        expect(navigation.shown).toBe('export');
        expect(host.querySelector<HTMLInputElement>('[aria-label="Export range"]')?.value).toBe(
          'selection'
        );
        expect(document.activeElement).toBe(sound);
      }
      act(() => trigger.click());
      act(() => trigger.click());
      expect(navigation.shown).toBe('preview');
      expect(document.activeElement?.getAttribute('data-ui')).toBe(
        'gallery.videoReview.previewInspector'
      );
      const panel = host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.previewInspector"]'
      )!;
      act(() =>
        panel.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
      );
      expect(navigation.shown).toBe(section);
      expect(document.activeElement).toBe(trigger);
      expect(leave).not.toHaveBeenCalled();
      act(() => trigger.click());
      const close = host.querySelector<HTMLButtonElement>(
        'header [aria-label="common.actions.close"]'
      )!;
      expect(host.querySelector('header .lucide-arrow-left')).toBeNull();
      expect(host.querySelector('header .lucide-settings')).not.toBeNull();
      expect(close).toBeNull();
      expect(leave).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each([true, false])(
  'opens original speech with advanced settings=%s and leaves it on mode change',
  (advanced) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
    let settingsAvailable = advanced;
    const beforeAction = vi.fn((action: () => void) => action());
    function Harness() {
      navigation = useReviewInspectorNavigation({
        beforeAction,
        contextKey: 'settings:none:',
        contextSelection: { kind: 'none' },
        settingsAvailable,
        exportAvailable: true,
      });
      return (
        <>
          <output>{navigation.shown}</output>
          <Inspector
            filename="clip.webm"
            annotations={[]}
            selectedId={null}
            busy={false}
            navigation={navigation}
            settingsAvailable={settingsAvailable}
            speech={<p>Speech controls</p>}
            onBack={vi.fn()}
            onAdd={vi.fn()}
            onSelect={vi.fn()}
            onHover={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onReport={vi.fn()}
          >
            {null}
          </Inspector>
        </>
      );
    }
    try {
      act(() => root.render(<Harness />));
      act(() => navigation.setSection('speech'));
      expect(host.querySelector('output')?.textContent).toBe('speech');
      expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
      expect(host.querySelector('header h2')?.textContent).toBe(
        'gallery.videoReview.audioOriginal'
      );
      const presentation = host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.inspectorPresentation"]'
      );
      expect(presentation).toBeNull();
      expect(beforeAction).toHaveBeenCalledTimes(1);
      act(() => root.render(<Harness />));
      expect(host.querySelector('output')?.textContent).toBe('speech');
      act(() => navigation.setSection(advanced ? 'scene' : 'comments'));
      expect(host.querySelector('output')?.textContent).toBe(advanced ? 'scene' : 'comments');
      act(() => navigation.setSection('speech'));
      settingsAvailable = !advanced;
      act(() => root.render(<Harness />));
      expect(host.querySelector('output')?.textContent).toBe(advanced ? 'project' : 'track');
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it('keeps only the visible speech source registered for templates across project navigation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const header = { setOriginal: vi.fn(), setRole: vi.fn() };
  const first = new Blob(['A']);
  const second = new Blob(['B']);
  function Source({ file }: { file?: Blob | undefined }) {
    useTemplateOriginal(file ? { asset: file, start: () => 1, end: 3 } : undefined, '7-9');
    return <span data-source="speech" />;
  }
  const render = (file?: Blob) =>
    act(() =>
      root.render(
        <AudioTemplateHeader value={header}>
          <ReviewInspector
            filename="clip.webm"
            annotations={[]}
            selectedId={null}
            busy={false}
            contextKey="settings:none:"
            contextSelection={{ kind: 'none' }}
            settingsAvailable
            trackWorkspace={<Source file={file} />}
            speech={<Source file={first} />}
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
        </AudioTemplateHeader>
      )
    );
  try {
    render(second);
    act(() => currentNavigation.setSection('speech'));
    expect(currentNavigation.shown).toBe('speech');
    expect(host.querySelectorAll('[data-source="speech"]')).toHaveLength(1);
    expect(header.setOriginal.mock.calls.at(-1)?.[0].asset).toBe(second);
    act(() => currentNavigation.openPreview());
    act(() => currentNavigation.closePreview());
    expect(currentNavigation.shown).toBe('speech');
    expect(header.setOriginal.mock.calls.at(-1)?.[0].asset).toBe(second);
    render();
    expect(header.setOriginal).toHaveBeenLastCalledWith(undefined);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('opens the track document in the third context and closes it on selection or section change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Harness() {
    const [selection, setSelection] = useState<ReviewSelection>({ kind: 'text', id: 'one' });
    const navigation = useReviewInspectorNavigation({
      contextKey: selection.kind === 'text' ? `text:${selection.id}` : 'none',
      contextSelection: selection,
      selectionLabel: selection.kind === 'text' ? 'Phrase' : undefined,
      settingsAvailable: true,
      exportAvailable: false,
    });
    currentNavigation = navigation;
    return (
      <>
        <button
          data-open-track
          onClick={() => {
            setSelection({ kind: 'none' });
            navigation.setSection('text');
          }}
        >
          Track document
        </button>
        <button
          data-select-text
          onClick={() => {
            setSelection({ kind: 'text', id: 'one' });
            navigation.setSection('selected');
          }}
        >
          Select text block
        </button>
        <Inspector
          navigation={navigation}
          filename="clip"
          annotations={[]}
          selectedId={null}
          busy={false}
          settingsAvailable
          selectionLabel={selection.kind === 'text' ? 'Phrase' : undefined}
          textDocument={<p data-track-document>Document list</p>}
          scene={<p>Scene controls</p>}
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          <p data-selected-fragment>Selected fragment</p>
        </Inspector>
      </>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    expect(host.querySelector('[data-selected-fragment]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-open-track]')!.click());
    expect(host.querySelector('[data-track-document]')).not.toBeNull();
    expect(host.querySelector('[data-selected-fragment]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe('gallery.videoReview.textTrack');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-select-text]')!.click());
    expect(host.querySelector('[data-track-document]')).toBeNull();
    expect(host.querySelector('[data-selected-fragment]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-open-track]')!.click());
    await act(async () => currentNavigation.setSection('scene'));
    expect(host.textContent).toContain('Scene controls');
    expect(host.querySelector('[title="gallery.videoReview.textTrackDocument"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('uses a plain recording heading and an enabled Back while retaining the take during navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[]}
          selectedId={null}
          busy={false}
          settingsAvailable
          scene={<span>scene parameters</span>}
          recording={<input aria-label="retained take" defaultValue="draft" />}
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
          onHover={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          {null}
        </ReviewInspector>
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.recordingNavigation"]')).toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe(
      'gallery.videoReview.recordVoiceover'
    );
    const take = host.querySelector<HTMLInputElement>('[aria-label="retained take"]')!;
    take.value = 'retained edited take';
    const back = host.querySelector<HTMLButtonElement>('header button')!;
    expect(back.disabled).toBe(false);
    act(() => currentNavigation.setSection('scene'));
    expect(take.closest('[hidden]')).not.toBeNull();
    act(() => currentNavigation.openRecording());
    expect(take.closest('[hidden]')).toBeNull();
    expect(host.querySelector('[aria-label="retained take"]')).toBe(take);
    expect(take.value).toBe('retained edited take');

    expect(host.querySelector('[data-ui="gallery.videoReview.recordingTab"]')?.contains(take)).toBe(
      true
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps export settings available without any Montage action', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (busy: boolean) =>
    root.render(
      <ReviewInspector
        filename="Project"
        annotations={[]}
        selectedId={null}
        busy={busy}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onHover={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
        actions={<div>Export settings</div>}
        exportRequest={1}
      >
        {null}
      </ReviewInspector>
    );
  try {
    for (const busy of [false, true]) {
      await act(async () => render(busy));
      expect(host.textContent).toContain('Export settings');
      expect(host.querySelector('[data-ui="gallery.videoReview.openVideoEditor"]')).toBeNull();
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('does not let a repeated track-root command hide the next selected item', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let selection: ReviewSelection = { kind: 'none' };
  function Harness() {
    const nav = useReviewInspectorNavigation({
      contextKey: selection.kind,
      contextSelection: selection,
      selectionLabel: selection.kind === 'none' ? undefined : 'Selected effect',
      settingsAvailable: true,
      exportAvailable: true,
    });
    currentNavigation = nav;
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    act(() => currentNavigation.setSection('track'));
    expect(currentNavigation.shown).toBe('track');
    act(() => currentNavigation.setSection('track'));
    selection = { kind: 'zoom', id: 'created' };
    act(() => root.render(<Harness />));
    expect(currentNavigation.shown).toBe('selected');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('routes visible inspector commands into the header menu in both parameter presentations', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onCommand = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[]}
          selectedId={null}
          busy={false}
          selectionLabel="Selected item"
          contextKey="edit:one"
          templates={<button data-test-templates="">Templates</button>}
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
          trackWorkspace={
            <ReviewInspectorSections
              sections={[reviewInspectorActions(<button>Lane command</button>)]}
            />
          }
        >
          <ReviewInspectorSections
            sections={[
              {
                id: 'one',
                label: 'One',
                icon: Info,
                content: <input aria-label="first-parameter" />,
              },
              {
                id: 'two',
                label: 'Two',
                icon: Info,
                content: <input aria-label="second-parameter" />,
              },
              reviewInspectorActions(<button onClick={onCommand}>Selected command</button>),
            ]}
          />
        </ReviewInspector>
      )
    );
    const footer = host.querySelector('[data-ui="gallery.videoReview.inspectorActionMenu"]')!;
    expect(footer.textContent).toBe('Selected command');
    const presentation = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorPresentation"]'
    )!;
    expect(host.querySelector('[aria-label="second-parameter"]')).toBeNull();
    const header = presentation.closest('header')!;
    const order = () =>
      [...header.querySelectorAll('button')].filter((button) =>
        button.matches(
          '[data-test-templates],[data-ui="gallery.videoReview.inspectorActionMenuTrigger"],' +
            '[data-ui="gallery.videoReview.inspectorPresentation"],.review-inspector-height'
        )
      );
    const expectedOrder = [
      header.querySelector('[data-test-templates]'),
      header.querySelector('[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'),
      presentation,
      header.querySelector('.review-inspector-height'),
    ];
    expect(order()).toEqual(expectedOrder);
    expect(presentation.querySelector('.lucide-layout-list')).not.toBeNull();
    const beforePresentation = ownerRenders;
    await act(async () => presentation.click());
    expect(presentation.getAttribute('aria-pressed')).toBe('true');
    expect(ownerRenders).toBe(beforePresentation);
    expect(order()).toEqual(expectedOrder);
    expect(presentation.querySelector('.lucide-app-window')).not.toBeNull();
    expect(host.querySelector('[aria-label="first-parameter"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="second-parameter"]')).not.toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(footer.textContent).toBe('Selected command');
    await act(async () => presentation.click());
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
    expect(footer.closest('.review-inspector-scroll')).toBeNull();
    expect(footer.closest('header')).not.toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorActionFooter"]')).toBeNull();
    const menu = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
    )!;
    await act(async () => menu.click());
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    await act(async () => footer.querySelector('button')!.click());
    expect(onCommand).toHaveBeenCalledOnce();
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menu);
    await act(async () => currentNavigation.setSection('track'));
    expect(footer.textContent).toBe('Lane command');
    expect(footer.querySelectorAll('[data-section="actions"]')).toHaveLength(1);
    await act(async () => currentNavigation.setSection('selected'));
    expect(footer.textContent).toBe('Selected command');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps portaled item commands disabled while editor admission is busy', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const command = vi.fn();
  const render = (busy: boolean) =>
    root.render(
      <ReviewInspector
        filename="clip"
        annotations={[]}
        selectedId={null}
        busy={busy}
        selectionLabel="Item"
        contextKey="edit:item"
        settingsAvailable
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <fieldset disabled={busy}>
          <ReviewInspectorSections
            sections={[
              reviewInspectorActions(
                <ReviewButton label="Reset" onClick={command}>
                  Reset
                </ReviewButton>
              ),
            ]}
          />
        </fieldset>
      </ReviewInspector>
    );
  try {
    await act(async () => render(false));
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
    )!;
    await act(async () => trigger.click());
    await act(async () => render(true));
    const action = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenu"] button'
    )!;
    expect(trigger.disabled).toBe(true);
    expect(action.matches(':disabled')).toBe(true);
    await act(async () => action.click());
    expect(command).not.toHaveBeenCalled();
    await act(async () => render(false));
    expect(trigger.disabled).toBe(false);
    expect(action.matches(':disabled')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('animates list/selected transitions, restores scroll and opener focus, and guards stale focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const outside = document.createElement('button');
  outside.textContent = 'Timeline';
  document.body.append(host, outside);
  const root = createRoot(host);
  let admit = true;
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  let selectItem!: (id: string | null) => void;
  let switchTrack!: (track: string) => void;
  let removeOpener!: () => void;
  let toggleNestedDrawer!: (open: boolean) => void;

  function Harness() {
    const [track, setTrack] = useState('source');
    const [item, setItem] = useState<string | null>(null);
    const [rows, setRows] = useState(['item-1', 'item-2']);
    const [nested, setNested] = useState(false);
    selectItem = setItem;
    switchTrack = setTrack;
    removeOpener = () => setRows(['item-2']);
    toggleNestedDrawer = setNested;
    const beforeAction = (action: () => void) => {
      if (admit) action();
    };
    navigation = useReviewInspectorNavigation({
      beforeAction,
      contextKey: item ? `edit:${item}` : 'settings:none:',
      contextSelection: item ? { kind: 'edit', id: item } : { kind: 'none' },
      selectionLabel: item ? `Item ${item}` : undefined,
      settingsAvailable: true,
      exportAvailable: true,
    });
    const back = () =>
      beforeAction(() => {
        setItem(null);
        navigation.setSection('track');
      });
    return (
      <Inspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        settingsAvailable
        navigation={navigation}
        selectionLabel={item ? `Item ${item}` : undefined}
        listScope={`video:${track}`}
        selectionScopeKey={`video:${track}:${item ?? 'none'}`}
        trackHeader={<h2>Track {track}</h2>}
        onProject={back}
        backLabel="Back to track"
        trackWorkspace={
          <div data-ui="gallery.videoReview.trackWorkspace">
            <div role="tabpanel" className="list-scroll">
              <div data-ui="gallery.videoReview.trackItems">
                <input type="search" aria-label="Search track" />
                {rows.map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-row={id}
                    onClick={(event) => {
                      const trigger = event.currentTarget;
                      beforeAction(() => {
                        setItem(id);
                        navigation.openFromList(trigger, { keyboard: event.detail === 0 });
                      });
                    }}
                  >
                    {id}
                  </button>
                ))}
              </div>
            </div>
          </div>
        }
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <div>
          <input aria-label="Item field" />
          {nested ? (
            <ReviewInspectorDetailDrawer title="Nested point" onBack={() => setNested(false)}>
              <p>Nested body</p>
            </ReviewInspectorDetailDrawer>
          ) : null}
        </div>
      </Inspector>
    );
  }

  try {
    await act(async () => root.render(<Harness />));
    const scrollPanel = host.querySelector<HTMLDivElement>('.list-scroll')!;
    const row1 = host.querySelector<HTMLButtonElement>('[data-row="item-1"]')!;
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;

    // First display of the default source Track tab starts with shown === 'project'.
    expect(navigation.shown).toBe('project');
    scrollPanel.scrollTop = 180;
    row1.focus();

    // Declined admission does not navigate, animate, or move focus.
    admit = false;
    await act(async () => row1.click());
    expect(navigation.shown).toBe('project');
    expect(host.querySelector('[data-nav-transition]')).toBeNull();
    expect(document.activeElement).toBe(row1);

    // Accepted keyboard open from initial default source Track tab slides forward and focuses Back.
    admit = true;
    await act(async () => row1.click());
    expect(navigation.shown).toBe('selected');
    const selectedScroll = host.querySelector<HTMLDivElement>('.review-inspector-scroll')!;
    expect(selectedScroll.getAttribute('data-nav-transition')).toBe('forward');
    const backBtn = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(backBtn);

    // Child or non-body animationcancel events are ignored; matching body animationcancel clears transition.
    await act(async () => {
      selectedScroll.firstElementChild?.dispatchEvent(
        Object.assign(new Event('animationcancel', { bubbles: true }), {
          animationName: 'review-inspector-nav-forward',
        })
      );
      selectedScroll.dispatchEvent(
        Object.assign(new Event('animationcancel', { bubbles: true }), {
          animationName: 'review-inspector-header-forward',
        })
      );
    });
    expect(selectedScroll.getAttribute('data-nav-transition')).toBe('forward');
    await act(async () => {
      selectedScroll.dispatchEvent(
        Object.assign(new Event('animationcancel', { bubbles: true }), {
          animationName: 'review-inspector-nav-forward',
        })
      );
    });
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();

    // Opening a nested detail drawer keeps Escape local to the nested drawer and does not trigger list transition.
    await act(async () => toggleNestedDrawer(true));
    const nestedBack = host.querySelector<HTMLButtonElement>('.review-detail-back')!;
    expect(document.activeElement).toBe(nestedBack);
    await act(async () => {
      nestedBack.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');
    expect(host.querySelector('.review-detail-back')).toBeNull();
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();

    // Escape inside an editable input is ignored; Escape on Back returns via beforeAction.
    const itemField = host.querySelector<HTMLInputElement>('[aria-label="Item field"]')!;
    itemField.focus();
    await act(async () => {
      itemField.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');

    backBtn.focus();
    admit = false;
    await act(async () => {
      backBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');

    // Simulate Chromium resetting scrollTop while hidden, then Escape back.
    scrollPanel.scrollTop = 0;
    admit = true;
    await act(async () => {
      backBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('track');
    expect(scrollPanel.scrollTop).toBe(180);
    expect(document.activeElement).toBe(row1);
    expect(host.querySelector('[data-nav-transition="back"]')).not.toBeNull();

    // Repeated open on the same row still animates forward and animationend clears it.
    await act(async () => row1.click());
    expect(selectedScroll.getAttribute('data-nav-transition')).toBe('forward');
    await act(async () => {
      selectedScroll.dispatchEvent(new Event('animationend', { bubbles: true }));
      // React resolves the vendor-prefixed event in DOM test environments without AnimationEvent.
      selectedScroll.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true }));
    });
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();

    // selected -> selected invalidates stale opener and restores normal keyboard/Back semantics.
    await act(async () => selectItem('item-2'));
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();
    const backAfterSwitch = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backAfterSwitch.focus();
    await act(async () => {
      backAfterSwitch.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');
    await act(async () => backAfterSwitch.click());
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition="back"]')).toBeNull();
    expect(document.activeElement).not.toBe(row1);
    expect(document.activeElement).not.toBe(search);

    // Deleted opener within a still-valid row-origin scope slides back and falls back to search.
    await act(async () => row1.click());
    await act(async () => removeOpener());
    const backAfterDelete = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backAfterDelete.focus();
    await act(async () => backAfterDelete.click());
    expect(host.querySelector('[data-nav-transition="back"]')).not.toBeNull();
    expect(document.activeElement).toBe(search);

    // Focus moved outside inspector is never stolen on Back.
    const row2 = host.querySelector<HTMLButtonElement>('[data-row="item-2"]')!;
    await act(async () => row2.click());
    outside.focus();
    await act(async () => navigation.setSection('track'));
    expect(document.activeElement).toBe(outside);

    // Switching track does not trigger back animation.
    await act(async () => row2.click());
    await act(async () => {
      switchTrack('zoom');
      selectItem(null);
      navigation.setSection('track');
    });
    expect(host.querySelector('[data-nav-transition="back"]')).toBeNull();

    // Opening from timeline (without openFromList) does not animate, bind Escape, or slide/focus on Back.
    await act(async () => {
      selectItem('item-2');
      navigation.setSection('selected');
    });
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();
    const backFromTimeline = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backFromTimeline.focus();
    await act(async () => {
      backFromTimeline.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');
    await act(async () => backFromTimeline.click());
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition="back"]')).toBeNull();
    expect(document.activeElement).not.toBe(search);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    outside.remove();
    vi.unstubAllGlobals();
  }
});

it('disables list-drawer transition attribute when prefers-reduced-motion is active', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  function Harness() {
    const [item, setItem] = useState<string | null>(null);
    navigation = useReviewInspectorNavigation({
      contextKey: item ? `edit:${item}` : 'settings:none:',
      contextSelection: item ? { kind: 'edit', id: item } : { kind: 'none' },
      selectionLabel: item ?? undefined,
      settingsAvailable: true,
      exportAvailable: true,
    });
    return (
      <Inspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        settingsAvailable
        navigation={navigation}
        selectionLabel={item ?? undefined}
        onProject={() => {
          setItem(null);
          navigation.setSection('track');
        }}
        trackWorkspace={
          <button
            type="button"
            data-open
            onClick={(event) => {
              const trigger = event.currentTarget;
              setItem('one');
              navigation.openFromList(trigger, { keyboard: true });
            }}
          >
            Open
          </button>
        }
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <p>Selected</p>
      </Inspector>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => navigation.setSection('track'));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-open]')!.click());
    expect(navigation.shown).toBe('selected');
    expect(host.querySelector('[data-nav-transition]')).toBeNull();
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.inspectorBack"]')!
        .click()
    );
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('focuses Back after pointer open and preserves valid origins across Preview', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const outside = document.createElement('button');
  outside.textContent = 'External control';
  document.body.append(host, outside);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  let selectItem!: (id: string | null) => void;
  let switchTrack!: (track: string) => void;
  let switchSource!: (source: string) => void;

  function Harness() {
    const [source, setSource] = useState('video-1');
    const [track, setTrack] = useState('source');
    const [selection, setSelection] = useState<ReviewSelection>({ kind: 'none' });
    const item = selection.kind === 'edit' ? selection.id : null;
    selectItem = (id) => setSelection(id ? { kind: 'edit', id } : { kind: 'none' });
    switchTrack = setTrack;
    switchSource = setSource;
    navigation = useReviewInspectorNavigation({
      contextKey: item ? `edit:${item}` : 'settings:none:',
      contextSelection: selection,
      selectionLabel: item ? `Item ${item}` : undefined,
      settingsAvailable: true,
      exportAvailable: true,
    });
    const back = () => {
      setSelection({ kind: 'none' });
      navigation.setSection('track');
    };
    return (
      <>
        <button
          type="button"
          data-preview-trigger
          onClick={(event) => navigation.openPreview(event.currentTarget)}
        >
          Preview settings
        </button>
        <Inspector
          filename="clip.webm"
          annotations={[]}
          selectedId={null}
          busy={false}
          settingsAvailable
          navigation={navigation}
          selectionLabel={item ? `Item ${item}` : undefined}
          listScope={`${source}:${track}`}
          selectionScopeKey={`${source}:${track}:${item ?? 'none'}`}
          trackHeader={<h2>Track {track}</h2>}
          onProject={back}
          backLabel="Back to track"
          preview={<button type="button">Preview quality</button>}
          trackWorkspace={
            <div data-ui="gallery.videoReview.trackWorkspace">
              <div role="tabpanel" className="list-scroll">
                <div data-ui="gallery.videoReview.trackItems">
                  {['item-1', 'item-2'].map((id) => (
                    <button
                      key={id}
                      type="button"
                      data-row={id}
                      onClick={(event) => {
                        const trigger = event.currentTarget;
                        setSelection({ kind: 'edit', id });
                        navigation.openFromList(trigger, { keyboard: event.detail === 0 });
                      }}
                    >
                      {id}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          }
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          <div>
            <input aria-label="Item field" />
          </div>
        </Inspector>
      </>
    );
  }

  const pointerClick = (target: HTMLElement) =>
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

  try {
    await act(async () => root.render(<Harness />));
    const scrollPanel = host.querySelector<HTMLDivElement>('.list-scroll')!;
    const row1 = host.querySelector<HTMLButtonElement>('[data-row="item-1"]')!;
    const previewTrigger = host.querySelector<HTMLButtonElement>('[data-preview-trigger]')!;
    const selectedScroll = host.querySelector<HTMLDivElement>('.review-inspector-scroll')!;

    // Pointer open when focus is on the initiating row moves focus to Back so Escape returns to list.
    scrollPanel.scrollTop = 180;
    row1.focus();
    await act(async () => {
      pointerClick(row1);
    });
    expect(navigation.shown).toBe('selected');
    const backBtn = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(backBtn);
    scrollPanel.scrollTop = 0;
    await act(async () => {
      backBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('track');
    expect(scrollPanel.scrollTop).toBe(180);
    expect(document.activeElement).toBe(row1);

    // Pointer open when focus becomes neutral (body) also moves focus to Back.
    row1.blur();
    expect(document.activeElement).toBe(document.body);
    await act(async () => {
      pointerClick(row1);
    });
    expect(navigation.shown).toBe('selected');
    const backAfterNeutral = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(backAfterNeutral);

    // Preview detour preserves list origin without replaying forward open animation on preview close.
    await act(async () => previewTrigger.click());
    expect(navigation.shown).toBe('preview');
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();
    const previewPanel = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.previewInspector"]'
    )!;
    const quality = previewPanel.querySelector('button')!;
    quality.setAttribute('aria-expanded', 'true');
    await act(async () => {
      quality.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('preview');
    quality.removeAttribute('aria-expanded');
    await act(async () => {
      previewPanel.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('selected');
    expect(document.activeElement).toBe(previewTrigger);
    expect(selectedScroll.getAttribute('data-nav-transition')).toBeNull();

    // Normal Back after returning from preview still restores scroll and opener focus.
    scrollPanel.scrollTop = 0;
    const backAfterPreview = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backAfterPreview.focus();
    await act(async () => backAfterPreview.click());
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition="back"]')).not.toBeNull();
    expect(scrollPanel.scrollTop).toBe(180);
    expect(document.activeElement).toBe(row1);

    // Changing selection during preview detour exits preview and invalidates the preserved list origin.
    await act(async () => {
      pointerClick(row1);
    });
    await act(async () => previewTrigger.click());
    expect(navigation.shown).toBe('preview');
    await act(async () => selectItem('item-2'));
    expect(navigation.shown).toBe('selected');
    const backAfterDetourSelectionChange = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backAfterDetourSelectionChange.focus();
    await act(async () => backAfterDetourSelectionChange.click());
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition="back"]')).toBeNull();
    expect(document.activeElement).not.toBe(row1);

    // Changing track or source during preview detour also invalidates the preserved list origin.
    await act(async () => {
      pointerClick(row1);
    });
    await act(async () => previewTrigger.click());
    expect(navigation.shown).toBe('preview');
    await act(async () => {
      switchTrack('zoom');
      switchSource('video-2');
    });
    expect(navigation.shown).toBe('preview');
    await act(async () => {
      host
        .querySelector<HTMLElement>('[data-ui="gallery.videoReview.previewInspector"]')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
    });
    expect(navigation.shown).toBe('selected');
    const backAfterDetourScopeChange = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    backAfterDetourScopeChange.focus();
    await act(async () => backAfterDetourScopeChange.click());
    expect(navigation.shown).toBe('track');
    expect(host.querySelector('[data-nav-transition="back"]')).toBeNull();
    expect(document.activeElement).not.toBe(row1);

    // Pointer open never steals explicit external focus.
    outside.focus();
    expect(document.activeElement).toBe(outside);
    await act(async () => {
      pointerClick(row1);
    });
    expect(navigation.shown).toBe('selected');
    expect(document.activeElement).toBe(outside);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    outside.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps selected-item tabs and breadcrumb in sync across inspector views', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let width = 760;
  const resizeCallbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    }
  );
  const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (t: string) => ({ width: t.length * 7 }),
  } as unknown as CanvasRenderingContext2D);
  const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.getAttribute('role') === 'tablist') return width;
    if (!this.classList.contains('review-inspector-tab-label')) return 0;
    const list = this.closest<HTMLElement>('[role="tablist"]');
    if (!list || list.getAttribute('data-track-layout') === 'icons') return 0;
    const w = Number.parseFloat(
      this.closest<HTMLElement>('[data-inspector-tab-motion]')?.style.getPropertyValue(
        '--review-tab-width'
      ) ?? ''
    );
    const natural = (this.textContent?.length ?? 0) * 7;
    return Math.min(natural, Number.isFinite(w) ? Math.max(0, Math.floor(w - 32)) : width);
  });
  const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (!this.classList.contains('review-inspector-tab-label')) return 0;
    const list = this.closest<HTMLElement>('[role="tablist"]');
    return !list || list.getAttribute('data-track-layout') === 'icons'
      ? 0
      : (this.textContent?.length ?? 0) * 7;
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const sections = [
    { id: 'framing', label: 'Framing', icon: Info, content: <div>Framing</div> },
    { id: 'anim', label: 'Animation', icon: Info, content: <div>Anim</div> },
    { id: 'blur', label: 'Motion blur', icon: Info, content: <div>Blur</div> },
    { id: 'extra', label: 'Long section label', icon: Info, content: <div>Extra</div> },
  ];
  const render = (recording = false) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        selectionLabel="Zoom"
        contextKey="zoom:1"
        preview={<div>Preview</div>}
        recording={recording ? <div>Recording</div> : undefined}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <ReviewInspectorSections sections={sections} />
      </ReviewInspector>
    );
  const crumb = () => host.querySelector('[data-ui="gallery.videoReview.selectedHeadingSection"]');
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  try {
    await act(async () => render());
    expect(host.querySelector('[role="tablist"]')?.getAttribute('data-variant')).toBe('track');
    expect(crumb()).toBeNull();
    // 45 characters at 7px, 12px for the row gaps, plus 24px or 34px per tab.
    for (const [available, layout] of [
      [464, 'labels'],
      [463, 'labels'],
      [462, 'labels-compact'],
      [424, 'labels-compact'],
      [423, 'labels-compact'],
      [422, 'icons'],
    ] as const) {
      width = available;
      await act(async () => resizeCallbacks.forEach((cb) => cb([], {} as ResizeObserver)));
      expect(host.querySelector('[role="tablist"]')?.getAttribute('data-track-layout')).toBe(
        layout
      );
    }
    width = 305;
    await act(async () => resizeCallbacks.forEach((cb) => cb([], {} as ResizeObserver)));
    expect(crumb()?.textContent).toBe('Framing');
    const renders = ownerRenders;
    tabs()[0]!.focus();
    await act(async () =>
      tabs()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(crumb()?.textContent).toBe('Animation');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(ownerRenders).toBe(renders);
    const toggle = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorPresentation"]'
    )!;
    await act(async () => toggle.click());
    expect(crumb()).toBeNull();
    await act(async () => toggle.click());
    expect(crumb()?.textContent).toBe('Animation');
    await act(async () => currentNavigation.openPreview());
    expect(crumb()).toBeNull();
    await act(async () => currentNavigation.closePreview());
    expect(crumb()?.textContent).toBe('Animation');
    await act(async () => render(true));
    await act(async () => currentNavigation.openRecording());
    expect(crumb()).toBeNull();
    width = 760;
    await act(async () => render(false));
    expect(crumb()).toBeNull();
    expect(host.querySelector('[role="tablist"]')?.getAttribute('data-track-layout')).toBe(
      'labels'
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    ctx.mockRestore();
    cw.mockRestore();
    sw.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps segmented override, scene route, and single-group selected items out of B2 breadcrumbs', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const two = [
    { id: 'one', label: 'One', icon: Info, content: <div>One</div> },
    { id: 'two', label: 'Two', icon: Info, content: <div>Two</div> },
  ];
  const render = (children: ReactNode, scene?: ReactNode) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        selectionLabel="Style"
        contextKey="style:1"
        settingsAvailable
        scene={scene}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        {children}
      </ReviewInspector>
    );
  try {
    await act(async () =>
      render(
        <ReviewInspectorSectionNavigationVariantContext value="segmented">
          <ReviewInspectorSections sections={two} />
        </ReviewInspectorSectionNavigationVariantContext>
      )
    );
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.inspectorSectionNavigation"]')
        ?.getAttribute('data-variant')
    ).toBe('segmented');
    expect(host.querySelector('[data-ui="gallery.videoReview.selectedHeadingSection"]')).toBeNull();
    await act(async () => render(<ReviewInspectorSections sections={[two[0]!]} />));
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.selectedHeadingSection"]')).toBeNull();
    await act(async () =>
      render(<ReviewInspectorSections sections={two} />, <ReviewInspectorSections sections={two} />)
    );
    await act(async () => currentNavigation.setSection('scene'));
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.inspectorSectionNavigation"]')
        ?.getAttribute('data-variant')
    ).toBe('default');
    expect(host.querySelector('[data-ui="gallery.videoReview.selectedHeadingSection"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps the Notes header Add available in both modes and restores focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onAdd = vi.fn();
  const onSelect = vi.fn();
  const onSeek = vi.fn();
  const onEdit = vi.fn();
  const onHover = vi.fn();
  const noteA = { id: 'a', text: 'Alpha', anchor: { kind: 'point' as const, time: 1 } };
  const noteB = { id: 'b', text: 'Beta', anchor: { kind: 'range' as const, start: 2, end: 4 } };
  const render = (props: {
    settingsAvailable?: boolean;
    rangeSelected?: boolean;
    editingId?: string;
    composer?: ReactNode;
    contextKey?: string;
    annotations?: (typeof noteA | typeof noteB)[];
  }) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={props.annotations ?? [noteA, noteB]}
        selectedId={noteA.id}
        busy={false}
        settingsAvailable={props.settingsAvailable ?? false}
        rangeSelected={props.rangeSelected ?? false}
        editingId={props.editingId}
        composer={props.composer}
        {...(props.contextKey ? { contextKey: props.contextKey } : {})}
        scene={<p>Scene</p>}
        onBack={vi.fn()}
        onAdd={onAdd}
        onSelect={onSelect}
        onSeek={onSeek}
        onHover={onHover}
        onEdit={onEdit}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        {null}
      </ReviewInspector>
    );
  try {
    await act(async () => render({ settingsAvailable: false }));
    expect(host.querySelector('[data-ui="gallery.videoReview.headerAddComment"]')).toBeNull();
    const notesFooter = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.notesFooter"]'
    );
    const scrollContainer = host.querySelector<HTMLElement>('.review-inspector-scroll');
    const feedAdd = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.feedAddComment"]'
    );
    expect(notesFooter).not.toBeNull();
    expect(feedAdd).not.toBeNull();
    expect(notesFooter!.contains(feedAdd)).toBe(true);
    expect(scrollContainer!.contains(feedAdd)).toBe(false);
    expect(scrollContainer!.querySelector('h3')).toBeNull();
    expect(feedAdd!.getAttribute('aria-label')).toBe('gallery.videoReview.addComment');
    act(() => feedAdd!.click());
    expect(onAdd).toHaveBeenCalledTimes(1);

    await act(async () => render({ settingsAvailable: false, rangeSelected: true }));
    expect(
      host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.feedAddComment"]')!
        .getAttribute('aria-label')
    ).toBe('gallery.videoReview.commentRange');
    await act(async () => render({ settingsAvailable: false, rangeSelected: false }));

    // Staying in comments preserves scrollTop when switching note contextKey
    scrollContainer!.scrollTop = 240;
    await act(async () => render({ settingsAvailable: false, contextKey: 'comments:a' }));
    expect(scrollContainer!.scrollTop).toBe(240);
    await act(async () => render({ settingsAvailable: false, contextKey: 'comments:b' }));
    expect(scrollContainer!.scrollTop).toBe(240);

    // Explicit timestamp seek vs row select vs double-click edit
    const timestamps = host.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.noteTimestamp"]'
    );
    const rows = host.querySelectorAll<HTMLButtonElement>('button[data-note-row]');
    act(() => timestamps[1]!.click());
    expect(onSeek).toHaveBeenCalledWith(noteB);
    expect(onEdit).not.toHaveBeenCalled();
    act(() => rows[1]!.click());
    expect(onSelect).toHaveBeenCalledWith(noteB);
    expect(onEdit).not.toHaveBeenCalled();
    act(() => rows[1]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onEdit).toHaveBeenCalledWith(noteB);

    // Pinned bottom Add stays visible while composer is active in Advanced mode too
    await act(async () =>
      render({
        settingsAvailable: true,
        editingId: noteA.id,
        composer: (
          <section data-ui="gallery.videoReview.commentComposer">
            <textarea defaultValue={noteA.text} />
          </section>
        ),
      })
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.headerAddComment"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.feedAddComment"]')).not.toBeNull();

    // Closing an existing note composer restores focus to its row
    const fieldA = host.querySelector<HTMLTextAreaElement>('textarea')!;
    act(() => fieldA.focus());
    await act(async () => render({ settingsAvailable: true }));
    expect(document.activeElement).toBe(
      host.querySelector<HTMLButtonElement>('button[data-note-row="a"]')
    );

    // Switching directly to another draft preserves focus on the new draft
    await act(async () =>
      render({
        settingsAvailable: true,
        editingId: noteA.id,
        composer: (
          <section data-ui="gallery.videoReview.commentComposer">
            <textarea defaultValue={noteA.text} />
          </section>
        ),
      })
    );
    await act(async () =>
      render({
        settingsAvailable: true,
        editingId: noteB.id,
        composer: (
          <section data-ui="gallery.videoReview.commentComposer">
            <textarea defaultValue={noteB.text} autoFocus />
          </section>
        ),
      })
    );
    const fieldB = host.querySelector<HTMLTextAreaElement>('textarea')!;
    act(() => fieldB.focus());
    expect(document.activeElement).toBe(fieldB);

    // Discarding a new note restores focus to the pinned Add button
    await act(async () =>
      render({
        settingsAvailable: false,
        editingId: 'draft-new',
        composer: (
          <section data-ui="gallery.videoReview.commentComposer">
            <textarea defaultValue="" />
          </section>
        ),
      })
    );
    act(() => host.querySelector<HTMLTextAreaElement>('textarea')!.focus());
    await act(async () => render({ settingsAvailable: false }));
    expect(document.activeElement).toBe(
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.feedAddComment"]')
    );

    // Pinned Notes Add does not render outside comments section
    await act(async () => render({ settingsAvailable: true }));
    await act(async () => currentNavigation.setSection('scene'));
    expect(host.querySelector('[data-ui="gallery.videoReview.feedAddComment"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('distinguishes native Text clips from localized SDK graphic annotations in header label and icon', () => {
  const base = {
    selection: { kind: 'annotation-effect' as const, id: 'ann-1' },
    markers: [],
    advanced: createQuickEditAdvancedState(),
    editing: { selected: null },
  };
  expect(reviewSelectionLabel({ ...base, annotation: { isTextClip: true } })).toBe(
    'gallery.videoReview.annotationText'
  );
  expect(reviewSelectionIcon({ ...base, annotation: { isTextClip: true } })).toBe(Type);

  expect(
    reviewSelectionLabel({
      ...base,
      annotation: {
        isTextClip: false,
        documentLabel: { en: 'Frame', ru: 'Рамка' },
        locale: 'en',
      },
    })
  ).toBe('Frame');
  expect(
    reviewSelectionLabel({
      ...base,
      annotation: {
        isTextClip: false,
        documentLabel: { en: 'Frame', ru: 'Рамка' },
        locale: 'ru',
      },
    })
  ).toBe('Рамка');
  expect(
    reviewSelectionIcon({
      ...base,
      annotation: { isTextClip: false, documentLabel: { en: 'Frame', ru: 'Рамка' }, locale: 'en' },
    })
  ).toBe(Shapes);

  // Fallback when graphic annotation document is missing.
  expect(reviewSelectionLabel({ ...base, annotation: { isTextClip: false } })).toBe(
    'gallery.videoReview.annotationName'
  );
  expect(reviewSelectionIcon({ ...base, annotation: { isTextClip: false } })).toBe(Shapes);
});

it('shows the lane or selected object icon and keeps Back available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (props: {
    contextKey: string;
    selectionLabel?: string;
    selectionIcon?: typeof Shapes;
    recording?: ReactNode;
  }) =>
    root.render(
      <ReviewInspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        settingsAvailable
        trackHeader={<ReviewTrackWorkspaceHeading id="lane" track="source" />}
        trackWorkspace={<div>Track list</div>}
        contextKey={props.contextKey}
        selectionLabel={props.selectionLabel}
        selectionIcon={props.selectionIcon}
        recording={props.recording}
        onProject={vi.fn()}
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <div>Selected body</div>
      </ReviewInspector>
    );
  try {
    await act(async () => render({ contextKey: 'settings:none:' }));
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorBack"]')).toBeNull();
    expect(host.querySelector('header h2 svg.lucide-film')).not.toBeNull();

    await act(async () =>
      render({
        contextKey: 'edit:1',
        selectionLabel: 'Annotation',
        selectionIcon: Shapes,
      })
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorBack"]')).not.toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe('Annotation');
    expect(host.querySelector('header h2 svg.lucide-shapes')).not.toBeNull();

    await act(async () =>
      render({
        contextKey: 'settings:none:',
        recording: (
          <ReviewVoiceoverRecording
            isOpen
            playhead={2}
            onClose={vi.fn()}
            onSyncStart={vi.fn(async () => undefined)}
            onSyncStop={vi.fn()}
            onSave={vi.fn(async () => undefined)}
          />
        ),
      })
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.inspectorBack"]')).not.toBeNull();
    expect(host.querySelector('header h2 svg.lucide-mic')).not.toBeNull();
    // Voiceover panel does not render a duplicate Close button inside the inspector.
    expect(
      host.querySelector(
        '[data-ui="gallery.videoReview.voiceoverInspector"] [aria-label="common.actions.close"]'
      )
    ).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('restores pointer/keyboard focus on list open, drops tabpanel Tab stop, and closes menu on Tab', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const outside = document.createElement('button');
  outside.textContent = 'Outside';
  document.body.append(host, outside);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;

  function Harness() {
    const [item, setItem] = useState<string | null>(null);
    const [trackView] = useState(createReviewInspectorTrackView);
    navigation = useReviewInspectorNavigation({
      contextKey: item ? `edit:${item}` : 'settings:none:',
      contextSelection: item ? { kind: 'edit', id: item } : { kind: 'none' },
      selectionLabel: item ? `Item ${item}` : undefined,
      settingsAvailable: true,
      exportAvailable: true,
    });
    return (
      <Inspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        settingsAvailable
        navigation={navigation}
        selectionLabel={item ? `Item ${item}` : undefined}
        listScope="video:source"
        selectionScopeKey={`video:source:${item ?? 'none'}`}
        trackHeader={<ReviewTrackWorkspaceHeading id="lane" track="source" />}
        onProject={() => {
          setItem(null);
          navigation.setSection('track');
        }}
        trackWorkspace={
          <ReviewTrackWorkspace
            id="lane"
            track="source"
            view={trackView}
            list={
              <button
                type="button"
                data-row="item-1"
                onClick={(event) => {
                  const trigger = event.currentTarget;
                  setItem('item-1');
                  navigation.openFromList(trigger, { keyboard: event.detail === 0 });
                }}
              >
                Open item
              </button>
            }
            sections={[
              {
                id: 'canvas',
                label: 'Canvas',
                icon: Info,
                content: <button type="button">Canvas control</button>,
              },
            ]}
          />
        }
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <ReviewInspectorSections
          sections={[
            reviewInspectorActions(
              <>
                <ReviewButton label="Duplicate" onClick={vi.fn()}>
                  Duplicate
                </ReviewButton>
                <ReviewButton label="Delete" onClick={vi.fn()}>
                  Delete
                </ReviewButton>
              </>
            ),
          ]}
        />
      </Inspector>
    );
  }

  try {
    await act(async () => root.render(<Harness />));

    // Settings tabpanel does not introduce an extra Tab stop.
    const canvasTab = host.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-controls="lane-canvas"]'
    )!;
    await act(async () => canvasTab.click());
    const canvasPanel = host.querySelector<HTMLElement>('#lane-canvas')!;
    expect(canvasPanel.getAttribute('tabindex')).toBeNull();

    // Return to list tab and open via pointer: Back receives pointer-marked focus.
    const listTab = host.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-controls="lane-list"]'
    )!;
    await act(async () => listTab.click());
    const row = host.querySelector<HTMLButtonElement>('[data-row="item-1"]')!;
    row.focus();
    await act(async () => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    const back = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(back);
    expect(back.getAttribute('data-focus-restoration')).toBe('pointer');

    // Open via keyboard: Back receives keyboard focus without pointer restoration suppression.
    await act(async () => back.click());
    row.focus();
    await act(async () => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    });
    const backKeyboard = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(backKeyboard);
    expect(backKeyboard.getAttribute('data-focus-restoration')).toBeNull();

    // ReviewButton does not carry the legacy 2px orange focus-visible ring.
    const menuTrigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
    )!;
    await act(async () => menuTrigger.click());
    const menuHost = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenu"]'
    )!;
    const menuPanelWrapper = menuHost.closest<HTMLElement>('[role="menu"]')?.parentElement ?? null;
    expect(menuPanelWrapper).not.toBeNull();
    if (!menuPanelWrapper) {
      throw new Error('Expected inspector action menu wrapper');
    }
    const firstMenuButton = menuHost.querySelector<HTMLButtonElement>('button')!;
    expect(firstMenuButton.className).not.toContain('focus-visible:ring-2');
    expect(firstMenuButton.className).not.toContain(
      'focus-visible:ring-[var(--sniptale-color-accent)]'
    );

    // Pressing Tab hides the menu synchronously so browser Tab does not land inside closing menu items.
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    let hiddenDuringKeydown = false;
    const checkSync = () => {
      hiddenDuringKeydown = menuPanelWrapper.hidden && menuPanelWrapper.style.display === 'none';
    };
    document.addEventListener('keydown', checkSync);
    await act(async () => {
      firstMenuButton.dispatchEvent(tabEvent);
    });
    document.removeEventListener('keydown', checkSync);
    expect(hiddenDuringKeydown).toBe(true);
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(menuTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuTrigger);

    // Moving focus outside the menu closes it without stealing focus back.
    await act(async () => menuTrigger.click());
    expect(menuTrigger.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      outside.focus();
    });
    expect(menuTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(outside);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    outside.remove();
    vi.unstubAllGlobals();
  }
});

it('limits inspector tooltips to overflow or additional context via OverflowHintScope and NativeHints', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[]}
          selectedId={null}
          busy={false}
          settingsAvailable
          selectionLabel="Zoom"
          contextKey="zoom:1"
          onBack={vi.fn()}
          onAdd={vi.fn()}
          onSelect={vi.fn()}
          onHover={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onReport={vi.fn()}
        >
          <InspectorParameterRow label="Padding">
            <CompactSegmentedSelector
              ariaLabel="Mode"
              columns={2}
              value="auto"
              onChange={vi.fn()}
              options={[
                { value: 'auto', label: 'Auto', description: 'Auto' },
                { value: 'manual', label: 'Manual', description: 'Set coordinates manually' },
              ]}
            />
          </InspectorParameterRow>
          <PresetDrawerField
            label="Style"
            value="clean"
            options={[{ value: 'clean', label: 'Clean preset' }]}
            onChange={vi.fn()}
            renderPreview={() => null}
          />
          <ToggleField
            presentation="segments"
            label="Motion blur"
            value={false}
            onChange={vi.fn()}
          />
          <ReviewButton label="Reset position" onClick={vi.fn()}>
            <Info size={14} aria-hidden="true" />
            <span>Reset position</span>
          </ReviewButton>
          <ReviewButton label="Icon only" onClick={vi.fn()}>
            <Info size={14} aria-hidden="true" />
          </ReviewButton>
          <ReviewButton label="Hidden" title="Select a range first" onClick={vi.fn()}>
            <span>Hidden</span>
          </ReviewButton>
          <ReviewInspectorDetailDrawer title="Start" parentTitle="Zoom" onBack={vi.fn()}>
            <div>Detail</div>
          </ReviewInspectorDetailDrawer>
        </ReviewInspector>
      )
    );

    // Non-clipped parameter label has no redundant title inside OverflowHintScope.
    const paramName = host.querySelector<HTMLElement>('.sniptale-parameter-name')!;
    expect(paramName.getAttribute('title')).toBeNull();
    expect(paramName.querySelector('span')?.getAttribute('title')).toBeNull();

    // Segment whose description merely repeats its label has no unconditional title;
    // segment with distinct additional context retains its description title.
    const autoSegment = host.querySelector<HTMLButtonElement>('button[aria-label="Auto"]')!;
    const manualSegment = host.querySelector<HTMLButtonElement>('button[aria-label="Manual"]')!;
    expect(autoSegment.getAttribute('title')).toBeNull();
    expect(manualSegment.getAttribute('title')).toBe('Set coordinates manually');

    // Preset trigger inside OverflowHintScope has no unconditional button title.
    const presetTrigger = host.querySelector<HTMLButtonElement>('.review-preset-trigger')!;
    expect(presetTrigger.getAttribute('title')).toBeNull();

    // Immediate boolean parameter renders segmented radiogroup; ReviewButton omits redundant title
    // on visible text while preserving titles on icon-only buttons and explicit context hints.
    const motionBlurGroup = host.querySelector<HTMLElement>(
      '[data-ui="shared.ui.compact-inspector.state-choice"] [role="radiogroup"]'
    );
    expect(motionBlurGroup).not.toBeNull();
    expect(motionBlurGroup?.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Reset position"]')
        ?.getAttribute('title')
    ).toBeNull();
    expect(
      host.querySelector<HTMLButtonElement>('button[aria-label="Icon only"]')?.getAttribute('title')
    ).toBe('Icon only');
    expect(
      host.querySelector<HTMLButtonElement>('button[aria-label="Hidden"]')?.getAttribute('title')
    ).toBe('Select a range first');

    // Detail drawer puts data-popup-hint only on h2, not on child spans.
    const detailHeading = host.querySelector<HTMLElement>('.review-detail-title')!;
    expect(detailHeading.getAttribute('data-popup-hint')).toBe('Zoom · Start');
    expect(
      detailHeading.querySelector('.review-detail-title-parent')?.getAttribute('data-popup-hint')
    ).toBeNull();
    expect(
      detailHeading.querySelector('.review-detail-title-point')?.getAttribute('data-popup-hint')
    ).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('defers pointer list-open focus past layout without stealing or losing focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const outside = document.createElement('button');
  outside.textContent = 'Outside';
  document.body.append(host, outside);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useReviewInspectorNavigation>;
  let layoutCommitted = false;
  let pointerFocusCalledInLayoutEffect = false;

  const originalFocus = HTMLElement.prototype.focus;
  const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions
  ) {
    if (this.getAttribute('data-ui') === 'gallery.videoReview.inspectorBack' && !layoutCommitted) {
      pointerFocusCalledInLayoutEffect = true;
    }
    return originalFocus.call(this, options);
  });

  function Harness() {
    const [item, setItem] = useState<string | null>(null);
    const [trackView] = useState(createReviewInspectorTrackView);
    navigation = useReviewInspectorNavigation({
      contextKey: item ? `edit:${item}` : 'settings:none:',
      contextSelection: item ? { kind: 'edit', id: item } : { kind: 'none' },
      selectionLabel: item ? `Item ${item}` : undefined,
      settingsAvailable: true,
      exportAvailable: true,
    });
    useLayoutEffect(() => {
      layoutCommitted = true;
    });
    return (
      <Inspector
        filename="clip.webm"
        annotations={[]}
        selectedId={null}
        busy={false}
        settingsAvailable
        navigation={navigation}
        selectionLabel={item ? `Item ${item}` : undefined}
        listScope="video:source"
        selectionScopeKey={`video:source:${item ?? 'none'}`}
        trackHeader={<ReviewTrackWorkspaceHeading id="lane" track="source" />}
        onProject={() => {
          setItem(null);
          navigation.setSection('track');
        }}
        trackWorkspace={
          <ReviewTrackWorkspace
            id="lane"
            track="source"
            view={trackView}
            list={
              <button
                type="button"
                data-row="item-1"
                onClick={(event) => {
                  const trigger = event.currentTarget;
                  setItem('item-1');
                  navigation.openFromList(trigger, { keyboard: event.detail === 0 });
                }}
              >
                Open item
              </button>
            }
            sections={[]}
          />
        }
        onBack={vi.fn()}
        onAdd={vi.fn()}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReport={vi.fn()}
      >
        <div>Selected body</div>
      </Inspector>
    );
  }

  try {
    await act(async () => root.render(<Harness />));
    const row = host.querySelector<HTMLButtonElement>('[data-row="item-1"]')!;

    // Pointer open defers Back focus past useLayoutEffect while keeping pointer restoration.
    row.focus();
    layoutCommitted = false;
    pointerFocusCalledInLayoutEffect = false;
    await act(async () => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    const back = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(pointerFocusCalledInLayoutEffect).toBe(false);
    expect(document.activeElement).toBe(back);
    expect(back.getAttribute('data-focus-restoration')).toBe('pointer');

    // Back returns focus to originating row; external focus is never stolen on pointer open.
    await act(async () => back.click());
    expect(document.activeElement).toBe(row);
    outside.focus();
    await act(async () => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    expect(document.activeElement).toBe(outside);

    // Returning to list while focus is outside does not steal external focus.
    const backWhileOutside = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    await act(async () => backWhileOutside.click());
    expect(document.activeElement).toBe(outside);

    // Keyboard open focuses Back without pointer suppression and Escape restores row focus.
    row.focus();
    await act(async () => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    });
    const backKeyboard = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    )!;
    expect(document.activeElement).toBe(backKeyboard);
    expect(backKeyboard.getAttribute('data-focus-restoration')).toBeNull();
    await act(async () => {
      backKeyboard.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(navigation.shown).toBe('track');
    expect(document.activeElement).toBe(row);
  } finally {
    focusSpy.mockRestore();
    await act(async () => root.unmount());
    host.remove();
    outside.remove();
    vi.unstubAllGlobals();
  }
});

it(
  'keeps note card structure and header actions separate from full-width text' +
    ' across selection, edit, and new-note states',
  () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const note = {
      id: 'n1',
      text: 'First line\nSecond line',
      anchor: { kind: 'range' as const, start: 1, end: 3.5 },
    };
    const render = (options: {
      selectedId: string | null;
      editingId?: string;
      composer?: ReactNode;
    }) =>
      root.render(
        <ReviewInspector
          filename="clip.webm"
          annotations={[note]}
          selectedId={options.selectedId}
          editingId={options.editingId}
          composer={options.composer}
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
      );
    try {
      act(() => render({ selectedId: null }));
      const item = host.querySelector<HTMLLIElement>('.review-inspector-list > li')!;
      expect(item.className).toContain('review-note-card');
      expect(item.getAttribute('data-editing')).toBe('false');
      const header = item.querySelector('.review-note-header')!;
      expect(
        header.querySelector('[data-ui="gallery.videoReview.noteTimestamp"]')?.textContent
      ).toBe('1.0–3.5');
      expect(header.querySelector('.review-inspector-row-actions')).not.toBeNull();
      const body = item.querySelector<HTMLButtonElement>('button[data-note-row="n1"]')!;
      expect(body.closest('.review-note-header')).toBeNull();
      expect(body.querySelector('.review-note-text')?.textContent).toBe('First line\nSecond line');

      // Delete is always rendered inside the header regardless of selection without altering the text body container.
      expect(
        item.querySelector('.review-note-header .review-inspector-row-actions [data-note-delete]')
      ).not.toBeNull();
      act(() => render({ selectedId: 'n1' }));
      expect(item.getAttribute('data-selected')).toBe('true');
      expect(
        item.querySelector('.review-note-header .review-inspector-row-actions [data-note-delete]')
      ).not.toBeNull();
      expect(
        item.querySelector('button[data-note-row="n1"] > .review-note-text')?.textContent
      ).toBe('First line\nSecond line');

      // Inline editing retains the same li.review-note-card shell.
      act(() =>
        render({
          selectedId: 'n1',
          editingId: 'n1',
          composer: (
            <section data-ui="gallery.videoReview.commentComposer" className="review-composer">
              <textarea className="review-note-editor" defaultValue={note.text} />
            </section>
          ),
        })
      );
      expect(item.className).toContain('review-note-card');
      expect(item.getAttribute('data-editing')).toBe('true');
      expect(item.querySelector('textarea.review-note-editor')).not.toBeNull();

      // New-note composition uses the shared review-note-card shell with data-new-note="true".
      act(() =>
        render({
          selectedId: null,
          editingId: 'draft-new',
          composer: (
            <section data-ui="gallery.videoReview.commentComposer" className="review-composer">
              <textarea className="review-note-editor" defaultValue="" />
            </section>
          ),
        })
      );
      const newCard = host.querySelector<HTMLDivElement>(
        '.review-note-card[data-editing="true"][data-new-note="true"]'
      );
      expect(newCard).not.toBeNull();
      expect(
        newCard!.querySelector('[data-ui="gallery.videoReview.commentComposer"]')
      ).not.toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);
