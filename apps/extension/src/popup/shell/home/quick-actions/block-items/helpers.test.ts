import { describe, expect, it, vi } from 'vitest';

vi.mock('../meta', (_importOriginal) => ({
  getQuickActionAriaShortcut: () => 'Control+Shift+S',
  getQuickActionMeta: () => '',
}));

import {
  disabledQuickActionListItemClassName,
  enabledQuickActionListItemClassName,
  getQuickActionItemState,
  getQuickActionListButtonClassName,
  getQuickActionListIconClassName,
  shouldShowQuickActionMeta,
} from './helpers';

describe('popup quick action block helper styling', () => {
  it('keeps enabled and disabled quick actions transparent until pointer hover', () => {
    expect(enabledQuickActionListItemClassName.split(' ')).toContain('bg-transparent');
    expect(disabledQuickActionListItemClassName.split(' ')).toContain('bg-transparent');
    expect(enabledQuickActionListItemClassName).toContain(
      'hover:bg-[var(--sniptale-color-surface-hover)]'
    );
    expect(disabledQuickActionListItemClassName).not.toContain('hover:bg-');
  });

  it('maps every density to explicit button, icon, and meta visibility states', () => {
    expect(getQuickActionListButtonClassName('regular')).toContain('min-h-[58px]');
    expect(getQuickActionListButtonClassName('compact')).toContain('min-h-[48px]');
    expect(getQuickActionListButtonClassName('dense')).toContain('min-h-[40px]');
    expect(getQuickActionListButtonClassName('tight')).toContain('min-h-[28px]');
    for (const density of ['regular', 'compact', 'dense', 'tight'] as const) {
      expect(getQuickActionListButtonClassName(density)).toContain('rounded-[6px]');
    }

    expect(getQuickActionListIconClassName('regular')).toContain('h-9');
    expect(getQuickActionListIconClassName('compact')).toContain('h-9');
    expect(getQuickActionListIconClassName('dense')).toContain('h-7');
    expect(getQuickActionListIconClassName('tight')).toContain('h-6');

    expect(shouldShowQuickActionMeta('regular')).toBe(true);
    expect(shouldShowQuickActionMeta('compact')).toBe(true);
    expect(shouldShowQuickActionMeta('dense')).toBe(false);
    expect(shouldShowQuickActionMeta('tight')).toBe(false);
  });

  it('separates the disabled reason from the action name and omits the inactive shortcut', () => {
    const state = getQuickActionItemState({
      action: {
        id: 'user-capture-visible',
        status: true,
        name: 'Capture visible',
        icon: 'camera',
        hotkey: {
          key: 'S',
          ctrlKey: true,
          shiftKey: true,
          altKey: false,
          metaKey: false,
        },
        screenshotMode: 'visible',
        viewportPresetId: null,
        delay: null,
        afterCapture: null,
        imageFormat: null,
        imageQuality: null,
        exitAfterCapture: false,
      },
      presets: [],
      disabledTitle: 'Unavailable',
    });

    expect(state.disabled).toBe(true);
    expect(state.meta).toBe('');
    expect(state.label).toBe('Capture visible');
    expect(state.description).toBe('Unavailable');
    expect(state.shortcut).toBeUndefined();
  });
});
