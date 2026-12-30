import type { ClipSelection } from '../../features/video/review/montage/clipboard';
import { getComposedEventTargetElement } from '@sniptale/ui/dom-events';
import { formatHotkey } from '../../features/keyboard-shortcuts/hotkey-format';

const editorSelector = '[data-ui="gallery.videoReview.dialog"]';
const timelineSelector = '[data-ui="gallery.videoReview.timeline"]';
const editingToolsSelector = '[data-ui="gallery.videoReview.editingTools"]';
const selectionActionsSelector = '[data-ui="gallery.videoReview.selectionActions"]';
const trackToolSelector = 'button[data-review-track-tool]';
const keyboardChordSelector = '[data-ui="gallery.videoReview.keyboardChord"]';
const presetDrawerSelector = '[data-ui="gallery.videoReview.presetDrawer"]';
const pointDrawerSelector = '[data-ui="gallery.videoReview.pointDrawer"]';
const layers = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog[open]';
const hidden = '[hidden],[aria-hidden="true"],[inert]';

function isVisibleElement(element: Element): boolean {
  return !element.closest(hidden) && getComputedStyle(element).display !== 'none';
}

function isMacPlatform(): boolean {
  return /Mac|iPod|iPhone|iPad/.test(
    typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : ''
  );
}

/** Resolve only this editor's focused surface; nested and same-modal portaled layers retain their own commands. */
export function reviewKeyboardTarget(
  event: Pick<KeyboardEvent, 'target'> & { composedPath?: () => EventTarget[] },
  documentCommand = false
): HTMLElement | null {
  let target = getComposedEventTargetElement(event) ?? document.activeElement;
  // Removing the focused control can leave the next key on body without a focusout.
  // Only document commands can fall back to the sole open Review modal.
  if (documentCommand && target === document.body && document.activeElement === target) {
    const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
    const modal = dialogs[0];
    if (
      dialogs.length !== 1 ||
      !modal?.matches(editorSelector) ||
      !isVisibleElement(modal) ||
      hasOpenReviewDrawer(modal)
    )
      return null;
    target = modal;
  }
  if (!(target instanceof HTMLElement) || target.closest(hidden)) return null;
  const editor = target.closest(editorSelector);
  if (!editor) return null;
  if (
    editor.querySelector(
      '[data-ui="gallery.videoReview.modeChoice"],[data-ui="gallery.videoReview.insertMonitor"]'
    )
  )
    return null;
  const portalScope = editor.closest('dialog[open]') ?? editor;
  if (
    Array.from(portalScope.querySelectorAll(layers)).some(
      (layer) => layer !== editor && !layer.contains(editor) && isVisibleElement(layer)
    )
  )
    return null;
  return target;
}

const localKeyOwners = [
  'textarea,[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"],[role="spinbutton"]',
  '[role="listbox"],[role="option"],[role="menu"],[role="menuitem"]',
  '[aria-haspopup][aria-expanded="true"]',
  keyboardChordSelector,
  presetDrawerSelector,
].join(',');

// Sliders, tabs and toggles own navigation, but have no local undo or save command.
const documentKeyOwners = [
  localKeyOwners,
  'input:not([type="range"],[type="checkbox"],[type="radio"],[type="button"])',
  '[role="combobox"]:not([aria-expanded="false"])',
].join(',');

const widgetKeyOwners = [
  localKeyOwners,
  pointDrawerSelector,
  'input,select,[role="combobox"],[role="separator"]',
  '[role="slider"]:not([data-ui="gallery.videoReview.timePlane"])',
  '[role="tablist"],[role="radiogroup"],[role="tree"]',
].join(',');

export function reviewOwnsKeys(target: HTMLElement, documentCommand = false): boolean {
  return !!target.closest(documentCommand ? documentKeyOwners : widgetKeyOwners);
}

/** Physical keys keep history and save available across keyboard layouts. */
export function reviewDocumentCommand(event: KeyboardEvent): 'undo' | 'redo' | 'save' | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.key === 'Process' ||
    event.altKey ||
    event.ctrlKey === event.metaKey
  )
    return null;
  const key = event.code.startsWith('Key')
    ? event.code.slice(3).toLowerCase()
    : event.key.toLowerCase();
  if (key === 's' && !event.shiftKey) return 'save';
  if (key === 'z' || key === 'y') return key === 'y' || event.shiftKey ? 'redo' : 'undo';
  return null;
}

/** Point edits commit directly to project history. Fields still own their native undo stack. */
export function bubblePointHistory(event: KeyboardEvent): boolean {
  const command = reviewDocumentCommand(event);
  return (
    (command === 'undo' || command === 'redo') &&
    event.target instanceof HTMLElement &&
    !reviewOwnsKeys(event.target, true)
  );
}

/** Track tool digits apply only while focus is inside the timeline component. */
export function reviewTimelineShortcutTarget(target: HTMLElement): HTMLElement | null {
  return target.closest<HTMLElement>(timelineSelector);
}

/** Open inspector drawers suppress active-lane digit activation while they own the side surface. */
export function hasOpenReviewDrawer(editor: ParentNode | null): boolean {
  if (!editor) return false;
  return Array.from(editor.querySelectorAll(`${presetDrawerSelector},${pointDrawerSelector}`)).some(
    isVisibleElement
  );
}

/** Digit shortcuts follow the typed digit key so hints match the active layout (including Numpad and AZERTY Shift+digit). */
export function reviewTrackToolDigit(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>
): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  return /^[1-9]$/.test(event.key) ? Number(event.key) : null;
}

/** Delete/Backspace (plus Ctrl/Cmd+Backspace outside editing fields) share one safe rule. */
export function isReviewDeleteShortcut(
  event: Pick<
    KeyboardEvent,
    'defaultPrevented' | 'isComposing' | 'key' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'
  >
): boolean {
  if (event.defaultPrevented || event.isComposing || event.key === 'Process') return false;
  if (event.altKey || event.shiftKey || (event.ctrlKey && event.metaKey)) return false;
  const primary = event.ctrlKey || event.metaKey;
  if (event.key === 'Delete') return !primary;
  if (event.key === 'Backspace') return true;
  return false;
}

/** Logical toolbar order for active-lane tools, shared by dispatch and accessible hints. */
export function reviewTrackToolButtons(root: ParentNode): HTMLButtonElement[] {
  const container =
    root instanceof Element && root.matches(editingToolsSelector)
      ? root
      : root.querySelector(editingToolsSelector);
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLButtonElement>(trackToolSelector))
    .filter((button) => !button.closest('[hidden],[aria-hidden="true"]'))
    .slice(0, 9);
}

/** Resolve only the active mounted command in a selection-actions slot, never a fallback or hidden sibling. */
export function reviewSelectionActionButton(
  root: ParentNode,
  slot: 'duplicate' | 'interval' | 'delete'
): HTMLButtonElement | null {
  const selector =
    slot === 'duplicate'
      ? `${selectionActionsSelector} [data-selection-slot="duplicate"] > button[data-selection-action="duplicate"]`
      : slot === 'delete'
        ? `${selectionActionsSelector} [data-selection-slot="delete"] > button[data-selection-action="delete"]`
        : `${selectionActionsSelector} [data-selection-slot="interval"] > button`;
  return root.querySelector<HTMLButtonElement>(selector);
}

/** Verify a mounted command button is currently interactive under all fieldset/inert/visibility guards. */
export function isReviewActionButtonEnabled(
  button: HTMLButtonElement | null
): button is HTMLButtonElement {
  return (
    !!button &&
    button.isConnected &&
    !button.disabled &&
    !button.closest('[hidden],[aria-hidden="true"],[inert],fieldset:disabled') &&
    getComputedStyle(button).display !== 'none'
  );
}

/** W3C aria-keyshortcuts value for the platform's primary modifier chord. */
export function reviewPrimaryModifierAriaKey(key: string): string {
  return `${isMacPlatform() ? 'Meta' : 'Control'}+${key}`;
}

const arrowLabels = new Map([
  ['ArrowLeft', '←'],
  ['ArrowRight', '→'],
  ['ArrowUp', '↑'],
  ['ArrowDown', '↓'],
]);

/** Render W3C aria-keyshortcuts tokens in the platform's concise hotkey notation. */
export function formatReviewAriaKeyshortcuts(value: string | null | undefined): string {
  if (!value?.trim()) return '';
  return value
    .trim()
    .split(/\s+/)
    .map((chord) => {
      const parts = chord.split('+').filter(Boolean);
      const token = parts.at(-1);
      if (!token) return '';
      const key = arrowLabels.get(token) ?? token;
      if (parts.length === 1) return key;
      const modifiers = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
      return formatHotkey({
        key,
        ctrlKey: modifiers.has('control') || modifiers.has('ctrl'),
        metaKey: modifiers.has('meta') || modifiers.has('cmd'),
        altKey: modifiers.has('alt'),
        shiftKey: modifiers.has('shift'),
      });
    })
    .filter(Boolean)
    .join(' / ');
}

/** Playback owns Space on commands and sliders; editing and open widgets keep it. */
export function reviewOwnsPlaybackKeys(target: HTMLElement): boolean {
  if (
    target.closest(
      '[data-ui="gallery.videoReview.previewInspector"],[data-ui="gallery.videoReview.previewSettings"]'
    )
  )
    return true;
  if (
    target.closest(
      [
        '[data-review-track-select]',
        '[data-local-space-activation="true"]',
        '[aria-haspopup][aria-expanded="true"]',
        '[role="checkbox"],[role="radio"],[role="switch"]',
      ].join(',')
    )
  )
    return true;
  return reviewOwnsKeys(target) && !target.closest('input[type="range"],[role="slider"]');
}

/** Button navigation stays local; Space transport is handled separately. */
export function reviewOwnsNavigation(target: HTMLElement): boolean {
  return (
    reviewOwnsKeys(target) ||
    !!target.closest('button,summary,a[href],[role="button"],[role="checkbox"],[role="switch"]')
  );
}

/** F6 cycles workspace regions without altering selection, playback or project history. */
export function focusReviewRegion(target: HTMLElement, backwards: boolean): boolean {
  if (document.fullscreenElement) return false;
  const editor = target.closest(editorSelector);
  if (!editor) return false;
  const regions = ['previewFrame', 'timeline', 'inspector'].flatMap((name) => {
    const region = editor.querySelector<HTMLElement>(`[data-ui="gallery.videoReview.${name}"]`);
    return region && !region.closest(hidden) ? [region] : [];
  });
  if (!regions.length) return false;
  const current = regions.findIndex((region) => region.contains(target));
  const index =
    current < 0
      ? backwards
        ? regions.length - 1
        : 0
      : (current + (backwards ? -1 : 1) + regions.length) % regions.length;
  const next = regions[index];
  if (!next) return false;
  const focusable = 'button:not(:disabled),summary,input:not(:disabled),[tabindex="0"]';
  const visibleControl = (root: ParentNode, selector: string): HTMLElement | null =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).find(
      (el) => !el.closest(hidden) && el.checkVisibility?.() !== false
    ) ?? null;
  const pointDrawer = visibleControl(next, pointDrawerSelector);
  const control =
    visibleControl(next, `${presetDrawerSelector} input[type="search"]`) ??
    (pointDrawer ? visibleControl(pointDrawer, focusable) : null) ??
    visibleControl(
      next,
      next.dataset['ui'] === 'gallery.videoReview.timeline'
        ? '[data-ui="gallery.videoReview.timePlane"]'
        : focusable
    );
  const destination = control ?? next;
  if (!control) destination.tabIndex = -1;
  destination.focus();
  return true;
}

export type ClipboardActions = {
  canCopy: boolean;
  canPaste: boolean;
  copy(selection?: ClipSelection): void;
  paste(destination?: { time: number; trackId?: string | undefined }): void;
  menu(destination: { time: number; trackId?: string | undefined }, x: number, y: number): void;
};
export const clipboardActions = new WeakMap<
  import('./command-context').ReviewCommandPort,
  ClipboardActions
>();
