import { expect, it } from 'vitest';
import { translate } from '../../../../../../platform/i18n';
import { idleCaption } from './clear';

it('clears the badge and restores the localized title', () => {
  expect(idleCaption()).toEqual({ text: '', title: translate('background.runtime.actionOpenApp') });
});
