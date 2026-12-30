import { expect, it } from 'vitest';
import { initialFeedback, reviewFeedbackState } from './feedback-state';

it('ignores a late expiry even when text and tone are identical', () => {
  const event = { type: 'toast', message: 'Updated', tone: 'success' } as const;
  const first = reviewFeedbackState(initialFeedback, event);
  const second = reviewFeedbackState(first, event);
  expect(reviewFeedbackState(second, { type: 'expire', revision: first.revision })).toBe(second);
  expect(
    reviewFeedbackState(second, { type: 'expire', revision: second.revision }).toast
  ).toBeNull();
});

it('interrupts a toast, keeps save first and reopens only unresolved sources', () => {
  let state = initialFeedback;
  const show = (source: string, id: string, priority: number) => {
    state = reviewFeedbackState(state, { type: 'show', issue: { source, id, priority } });
  };
  const toast = { type: 'toast', message: 'Copied', tone: 'success' } as const;
  state = reviewFeedbackState(state, toast);
  show('caption', 'caption', 1);
  expect(state.toast).toBeNull();
  show('overlay', 'camera', 2);
  show('panel', 'camera', 2);
  show('autosave', 'save', 3);
  expect(state.active).toBe('save');
  expect(reviewFeedbackState(state, toast)).toBe(state);
  state = reviewFeedbackState(state, { type: 'collapse', id: 'save' });
  expect(state.active).toBe('camera');
  state = reviewFeedbackState(state, { type: 'resolve', source: 'overlay' });
  expect(state.active).toBe('camera');
  state = reviewFeedbackState(state, { type: 'select', id: 'save' });
  expect(state.collapsed).toEqual([]);
  state = reviewFeedbackState(state, { type: 'resolve', source: 'autosave' });
  expect(state.active).toBe('camera');
  state = reviewFeedbackState(state, { type: 'collapse', id: 'camera' });
  state = reviewFeedbackState(state, { type: 'collapse', id: 'caption' });
  expect(state.active).toBeNull();
  state = reviewFeedbackState(state, { type: 'resolve', source: 'panel' });
  expect(state.collapsed).toEqual(['caption']);
  state = reviewFeedbackState(state, toast);
  expect(state.toast?.message).toBe('Copied');
  state = reviewFeedbackState(state, { type: 'select', id: 'caption' });
  expect(state.collapsed).toEqual([]);
  expect(state.toast).toBeNull();
});
