// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import {
  containFocusInContainers,
  getTabbableElements,
  isElementVisible,
  resolveInitialFocusTarget,
  restoreFocusIfAvailable,
  trapTabKeyInContainers,
} from './focus-trap';

let host: HTMLDivElement | null = null;

function mount(html: string): HTMLDivElement {
  host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host;
}

afterEach(() => {
  host?.remove();
  host = null;
});

describe('section-surface focus-trap helpers', () => {
  it('collects only visible enabled tabbable controls including contenteditable and roving tabindex', () => {
    const root = mount(`
      <button id="ok-btn">OK</button>
      <button id="disabled-btn" disabled>Disabled</button>
      <a id="link" href="#x">Link</a>
      <input id="text" type="text" />
      <input id="hidden-type" type="hidden" />
      <div id="editable" contenteditable="true" tabindex="0">Token</div>
      <div id="roving-active" role="tab" tabindex="0">Tab 1</div>
      <div id="roving-inactive" role="tab" tabindex="-1">Tab 2</div>
      <div hidden><button id="in-hidden">Hidden</button></div>
      <div inert><button id="in-inert">Inert</button></div>
      <div aria-hidden="true"><button id="in-aria-hidden">Aria hidden</button></div>
      <div style="display:none"><button id="in-display-none">Display none</button></div>
      <div style="visibility:hidden"><button id="in-vis-hidden">Vis hidden</button></div>
      <fieldset disabled><input id="in-disabled-fieldset" /></fieldset>
      <details>
        <summary id="summary-ok">Summary</summary>
        <button id="in-closed-details">Closed</button>
      </details>
      <input id="radio-1" type="radio" name="group-a" />
      <input id="radio-2" type="radio" name="group-a" checked />
      <input id="radio-3" type="radio" name="group-a" />
    `);

    const ids = getTabbableElements([root]).map((el) => el.id);
    expect(ids).toEqual([
      'ok-btn',
      'link',
      'text',
      'editable',
      'roving-active',
      'summary-ok',
      'radio-2',
    ]);
  });

  it('resolves initial focus target preferring autofocus, then body form control, then dialog', () => {
    const root = mount(`
      <div id="dialog" role="dialog" tabindex="-1">
        <div class="sniptale-modal-header-sm">
          <button id="close-btn" type="button">Close</button>
        </div>
        <div class="sniptale-modal-body-sm">
          <button id="body-btn" type="button">Body action</button>
          <input id="body-input" type="text" />
        </div>
      </div>
    `);
    const dialog = root.querySelector<HTMLElement>('#dialog')!;
    expect(resolveInitialFocusTarget(dialog).id).toBe('body-input');

    const closeBtn = root.querySelector<HTMLButtonElement>('#close-btn')!;
    closeBtn.focus();
    expect(resolveInitialFocusTarget(dialog).id).toBe('close-btn');
  });

  it('safely restores focus only when target is connected, enabled, and visible', () => {
    const root = mount(`
      <button id="enabled">Enabled</button>
      <button id="disabled" disabled>Disabled</button>
      <div hidden><button id="hidden-btn">Hidden</button></div>
    `);
    const enabled = root.querySelector<HTMLButtonElement>('#enabled')!;
    const disabled = root.querySelector<HTMLButtonElement>('#disabled')!;
    const hiddenBtn = root.querySelector<HTMLButtonElement>('#hidden-btn')!;

    expect(restoreFocusIfAvailable(enabled)).toBe(true);
    expect(document.activeElement).toBe(enabled);

    expect(restoreFocusIfAvailable(disabled)).toBe(false);
    expect(restoreFocusIfAvailable(hiddenBtn)).toBe(false);
    expect(restoreFocusIfAvailable(document.body)).toBe(false);

    enabled.remove();
    expect(restoreFocusIfAvailable(enabled)).toBe(false);
  });

  it('wraps Tab and Shift+Tab at container boundaries while leaving middle Tab native', () => {
    const root = mount(`
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="first">First</button>
        <input id="middle" />
        <button id="last">Last</button>
      </div>
    `);
    const dialog = root.querySelector<HTMLElement>('#dialog')!;
    const first = root.querySelector<HTMLButtonElement>('#first')!;
    const middle = root.querySelector<HTMLInputElement>('#middle')!;
    const last = root.querySelector<HTMLButtonElement>('#last')!;

    last.focus();
    const forwardWrap = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    expect(trapTabKeyInContainers(forwardWrap, [dialog], dialog)).toBe(true);
    expect(forwardWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    const backwardWrap = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      cancelable: true,
    });
    expect(trapTabKeyInContainers(backwardWrap, [dialog], dialog)).toBe(true);
    expect(backwardWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    middle.focus();
    const middleTab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    expect(trapTabKeyInContainers(middleTab, [dialog], dialog)).toBe(false);
    expect(middleTab.defaultPrevented).toBe(false);
  });

  it('keeps aria-disabled controls tabbable, skips disabled controls, and handles fieldset legends', () => {
    const root = mount(`
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="cancel">Cancel</button>
        <button id="aria-disabled-save" aria-disabled="true">Save (aria-disabled)</button>
        <button id="native-disabled-save" disabled>Save (disabled)</button>
        <fieldset disabled>
          <legend><button id="legend-btn">Legend action</button></legend>
          <input id="fieldset-input" type="text" />
        </fieldset>
      </div>
    `);

    const dialog = root.querySelector<HTMLElement>('#dialog')!;
    const cancel = root.querySelector<HTMLButtonElement>('#cancel')!;
    const ariaDisabledSave = root.querySelector<HTMLButtonElement>('#aria-disabled-save')!;
    const legendBtn = root.querySelector<HTMLButtonElement>('#legend-btn')!;

    expect(getTabbableElements([dialog]).map((el) => el.id)).toEqual([
      'cancel',
      'aria-disabled-save',
      'legend-btn',
    ]);

    legendBtn.focus();
    const wrapFromLast = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    expect(trapTabKeyInContainers(wrapFromLast, [dialog], dialog)).toBe(true);
    expect(wrapFromLast.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cancel);

    ariaDisabledSave.focus();
    const middleFromAriaDisabled = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    expect(trapTabKeyInContainers(middleFromAriaDisabled, [dialog], dialog)).toBe(false);
  });

  it('orders positive tabindex first, ignores modified Tab, and handles non-tabbable active elements', () => {
    const root = mount(`
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="zero-first">Zero 1</button>
        <div id="non-tabbable" tabindex="-1">Region</div>
        <button id="zero-second">Zero 2</button>
        <button id="pos-2" tabindex="2">Pos 2</button>
        <button id="pos-1" tabindex="1">Pos 1</button>
      </div>
    `);

    const dialog = root.querySelector<HTMLElement>('#dialog')!;
    expect(getTabbableElements([dialog]).map((el) => el.id)).toEqual([
      'pos-1',
      'pos-2',
      'zero-first',
      'zero-second',
    ]);

    const nonTabbable = root.querySelector<HTMLElement>('#non-tabbable')!;
    nonTabbable.focus();
    const forwardFromRegion = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    expect(trapTabKeyInContainers(forwardFromRegion, [dialog], dialog)).toBe(true);
    expect(forwardFromRegion.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('zero-second');

    nonTabbable.focus();
    const backwardFromRegion = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      cancelable: true,
    });
    expect(trapTabKeyInContainers(backwardFromRegion, [dialog], dialog)).toBe(true);
    expect(document.activeElement?.id).toBe('zero-first');

    const ctrlTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      ctrlKey: true,
      cancelable: true,
    });
    expect(trapTabKeyInContainers(ctrlTab, [dialog], dialog)).toBe(false);
    expect(ctrlTab.defaultPrevented).toBe(false);
  });

  it('checks visibility and contains escaped focus according to direction', () => {
    const root = mount(`
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="first">First</button>
        <button id="last">Last</button>
      </div>
      <div id="hidden-dialog" role="dialog" hidden><button id="hidden-btn">Hidden</button></div>
      <div id="empty-dialog" role="dialog"></div>
    `);

    const dialog = root.querySelector<HTMLElement>('#dialog')!;
    const hiddenDialog = root.querySelector<HTMLElement>('#hidden-dialog')!;
    const emptyDialog = root.querySelector<HTMLElement>('#empty-dialog')!;

    expect(isElementVisible(dialog)).toBe(true);
    expect(isElementVisible(hiddenDialog)).toBe(false);

    expect(containFocusInContainers([dialog], dialog, 'forward')).toBe(true);
    expect(document.activeElement?.id).toBe('first');

    expect(containFocusInContainers([dialog], dialog, 'backward')).toBe(true);
    expect(document.activeElement?.id).toBe('last');

    expect(containFocusInContainers([emptyDialog], emptyDialog, 'forward')).toBe(true);
    expect(document.activeElement).toBe(emptyDialog);
  });
});
