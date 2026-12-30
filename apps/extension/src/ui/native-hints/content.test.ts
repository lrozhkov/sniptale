// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_INTERACTION_PREFERENCES } from '../../contracts/settings/interaction';
import { actionHint, hintMode } from './content';

afterEach(() => document.body.replaceChildren());

function setup() {
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Duplicate');
  button.setAttribute('aria-keyshortcuts', 'Control+D Meta+D');
  button.dataset['hintDescription'] = 'Make an independent copy';
  document.body.append(button);
  return button;
}

it('uses only the first assigned command and independent editor preferences', () => {
  const button = setup();
  const preferences = {
    ...DEFAULT_INTERACTION_PREFERENCES,
    image: { details: true },
    scenario: { keys: false },
  };
  expect(actionHint(button, null, preferences)).toEqual({
    label: 'Duplicate',
    keys: ['Ctrl', 'D'],
  });
  expect(actionHint(button, null, preferences, 'scenario')).toEqual({ label: 'Duplicate' });
  expect(actionHint(button, null, preferences, 'image')).toEqual({
    label: 'Duplicate',
    description: 'Make an independent copy',
    keys: ['Ctrl', 'D'],
  });
  button.removeAttribute('aria-keyshortcuts');
  expect(actionHint(button, 'Duplicate (Ctrl+D)', preferences)?.keys).toBeUndefined();
});

it('treats a modifier as gesture help and keeps an unavailable reason without active keys', () => {
  const button = setup();
  button.dataset['hintGesture'] = 'Shift+Enter';
  button.dataset['hintGestureLabel'] = 'New line';
  const details = { ...DEFAULT_INTERACTION_PREFERENCES, details: true };
  expect(actionHint(button, null, details)?.gesture).toEqual({
    keys: ['Shift', 'Enter'],
    label: 'New line',
  });
  expect(actionHint(button, null, { ...details, keys: false })?.gesture).toBeUndefined();
  expect(actionHint(button, null, DEFAULT_INTERACTION_PREFERENCES)?.gesture).toBeUndefined();
  button.disabled = true;
  button.dataset['hintDescription'] = 'Select a layer';
  expect(actionHint(button, null, DEFAULT_INTERACTION_PREFERENCES)).toEqual({
    label: 'Duplicate',
    description: 'Select a layer',
  });
});

it('uses the open gallery video profile for portals until the editor closes', () => {
  const button = setup();
  const dialog = document.createElement('dialog');
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  expect(hintMode(button)).toBeUndefined();
  dialog.open = true;
  expect(hintMode(button)).toBe('video');
  button.dataset['hintMode'] = 'all';
  expect(hintMode(button)).toBeUndefined();
  button.dataset['hintMode'] = 'scenario';
  expect(hintMode(button)).toBe('scenario');
  delete button.dataset['hintMode'];
  dialog.remove();
  expect(hintMode(button)).toBeUndefined();
});
