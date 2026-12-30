// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../catalog-fixture.test-support';
import { translate } from '../../platform/i18n';
import { SecretProtectionParticipantRow, SecretProtectionView } from './view';
import { createMockSecretProtectionState } from './test-support';
let root: Root | null = null;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
});
it('keeps AI unenrolled when only WebDAV uses the locked common phrase', () => {
  const state = createMockSecretProtectionState();
  state.status = {
    isEnabled: true,
    isUnlocked: false,
    mode: 'passphrase',
    participants: { ai: false, webdav: true },
  };
  root = createRoot(container);
  act(() => root?.render(<SecretProtectionView state={state} />));
  expect(container.querySelector('[role="switch"]')).toBeNull();
  const actions = container.querySelectorAll<HTMLButtonElement>(
    '[data-ui="settings.secret-protection.participant-action"]'
  );
  expect(actions).toHaveLength(2);
  expect(actions[0]?.getAttribute('data-enrollment')).toBe('local');
  expect(actions[0]?.getAttribute('data-secret-protection-tone')).toBe('primary');
  expect(actions[0]?.className).toContain('inline-flex');
  expect(actions[0]?.textContent).toBe(translate('settings.secretProtection.enableTitle'));
  expect(actions[1]?.getAttribute('data-enrollment')).toBe('enrolled');
  expect(actions[1]?.getAttribute('data-secret-protection-tone')).toBe('secondary');
  expect(actions[1]?.className).toContain('inline-flex');
  expect(actions[1]?.textContent).toBe(translate('settings.secretProtection.disableTitle'));
  expect(container.textContent).not.toContain(
    translate('settings.secretProtection.aiParticipantDescription')
  );
  expect(container.textContent).not.toContain(
    translate('settings.secretProtection.webdavParticipantDescription')
  );
  act(() => actions[0]?.click());
  expect(state.handleOpenEnableDialog).toHaveBeenCalledWith('ai');
  act(() => actions[1]?.click());
  expect(state.handleOpenDisableDialog).toHaveBeenCalledWith('webdav');
});
it('names protected WebDAV and S3 credentials and AI keys in both reset translations', () => {
  const description = translate('settings.secretProtection.resetDescription', 'en');
  expect(description).toContain('WebDAV or S3 credentials');
  expect(description).toContain('WebDAV password or S3 keys');
  const russian = translate('settings.secretProtection.resetDescription', 'ru');
  expect(russian).toContain('API-ключи провайдеров AI');
  expect(russian).toContain('учётные данные WebDAV или S3');
  expect(russian).toContain('пароль WebDAV или ключи S3');
  expect(russian).toContain('удалённые файлы');
  for (const locale of ['en', 'ru'] as const)
    expect(translate('settings.secretProtection.webdavParticipant', locale)).toMatch(/WebDAV.+S3/u);
  expect(description).toContain('AI provider API keys');
  expect(description).toContain('remote files');
});
it.each([false, true])(
  'routes common lock/unlock, change and reset commands (unlocked=%s)',
  (unlocked) => {
    const state = createMockSecretProtectionState();
    state.status = {
      isEnabled: true,
      isUnlocked: unlocked,
      mode: 'passphrase',
      participants: { ai: true, webdav: true },
    };
    root = createRoot(container);
    act(() => root?.render(<SecretProtectionView state={state} />));
    const find = (key: 'lockAction' | 'unlockAction' | 'changeAction' | 'resetAction') =>
      Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent === translate(`settings.secretProtection.${key}`)
      );
    act(() => {
      find(unlocked ? 'lockAction' : 'unlockAction')?.click();
      find('changeAction')?.click();
      find('resetAction')?.click();
    });
    expect(unlocked ? state.handleLockNow : state.handleOpenUnlockDialog).toHaveBeenCalledOnce();
    expect(state.handleOpenChangeDialog).toHaveBeenCalledOnce();
    expect(state.handleOpenResetDialog).toHaveBeenCalledOnce();
  }
);
it('omits shared lifecycle commands while disabled and blocks every action while status is unknown or busy', () => {
  const state = createMockSecretProtectionState();
  let markup = renderToStaticMarkup(<SecretProtectionView state={state} />);
  expect(markup).not.toContain(translate('settings.secretProtection.resetAction'));
  expect(markup.split(translate('settings.secretProtection.transparentMode'))).toHaveLength(2);
  state.status = null;
  state.isLoading = true;
  root = createRoot(container);
  act(() => root?.render(<SecretProtectionView state={state} />));
  expect(Array.from(container.querySelectorAll('button')).every((b) => b.disabled)).toBe(true);
  expect(container.textContent).not.toContain(translate('settings.secretProtection.unknownStatus'));
  expect(
    container.querySelector('[data-ui="settings.secret-protection.participant-status"]')
      ?.textContent
  ).toBe(translate('settings.secretProtection.loadingStatus'));
  state.isLoading = false;
  act(() => root?.render(<SecretProtectionView state={state} />));
  expect(container.textContent).toContain(translate('settings.secretProtection.unknownStatus'));
  expect(
    container.querySelectorAll(
      '[role="status"]:not([data-ui="settings.secret-protection.participant-status"])'
    )
  ).toHaveLength(0);
  state.status = { isEnabled: true, isUnlocked: true, mode: 'passphrase' };
  state.isLoading = false;
  act(() => root?.render(<SecretProtectionView state={state} />));
  const participantActions = Array.from(
    container.querySelectorAll<HTMLButtonElement>(
      '[data-ui="settings.secret-protection.participant-action"]'
    )
  );
  expect(participantActions).toHaveLength(2);
  expect(participantActions.every((b) => b.disabled)).toBe(true);
  state.status = {
    isEnabled: true,
    isUnlocked: true,
    mode: 'passphrase',
    participants: { ai: true, webdav: true },
  };
  state.isBusy = true;
  act(() => root?.render(<SecretProtectionView state={state} />));
  expect(Array.from(container.querySelectorAll('button')).every((b) => b.disabled)).toBe(true);
});
it('keeps the local-encryption and shared-phrase explanations attached to the current mode', () => {
  const state = createMockSecretProtectionState();
  let markup = renderToStaticMarkup(<SecretProtectionView state={state} />);
  expect(markup).toContain(translate('settings.secretProtection.transparentDescription'));
  expect(translate('settings.secretProtection.transparentDescription', 'en')).toContain('profile');
  expect(markup).not.toContain(translate('settings.secretProtection.passphraseDescription'));
  state.status = {
    isEnabled: true,
    isUnlocked: false,
    mode: 'passphrase',
    participants: { ai: true, webdav: false },
  };
  markup = renderToStaticMarkup(<SecretProtectionView state={state} />);
  expect(markup).toContain(translate('settings.secretProtection.passphraseDescription'));
  expect(markup).toContain(translate('settings.secretProtection.passphraseMode'));
  expect(markup).toContain(translate('settings.secretProtection.sessionLocked'));
  expect(markup).not.toContain(translate('settings.secretProtection.transparentDescription'));
});

it('renders participant status in the control row with its enrollment action and a separate settings action', () => {
  const state = createMockSecretProtectionState();
  state.error = 'status error';
  const onOpenConfiguration = vi.fn();
  root = createRoot(container);
  act(() =>
    root?.render(
      <SecretProtectionParticipantRow
        participant="webdav"
        state={state}
        onOpenConfiguration={onOpenConfiguration}
      />
    )
  );
  const valueCell = container.querySelector('[data-ui="settings.control-row.value"]');
  expect(container.querySelector('[role="switch"]')).toBeNull();
  expect(valueCell?.textContent).toContain(
    translate('settings.secretProtection.participantDisabled')
  );
  const actionButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="settings.secret-protection.participant-action"]'
  );
  expect(actionButton?.textContent).toBe(translate('settings.secretProtection.enableTitle'));
  expect(actionButton?.className).toContain('inline-flex');
  expect(actionButton?.getAttribute('data-secret-protection-tone')).toBe('primary');
  expect(valueCell?.contains(actionButton!)).toBe(true);
  expect(container.textContent).not.toContain(
    translate('settings.secretProtection.webdavParticipantDescription')
  );
  act(() => actionButton?.click());
  expect(state.handleOpenEnableDialog).toHaveBeenCalledWith('webdav');

  const openButton = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === translate('settings.secretProtection.openSettingsAction')
  );
  expect(openButton).toBeDefined();
  expect(openButton?.className).toContain('inline-flex');
  expect(openButton?.getAttribute('data-secret-protection-tone')).toBe('secondary');
  expect(valueCell?.contains(openButton!)).toBe(false);
  act(() => openButton?.click());
  expect(onOpenConfiguration).toHaveBeenCalledOnce();

  expect(container.querySelector('[role="alert"]')?.textContent).toBe('status error');
  const retryButton = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === translate('settings.secretProtection.retryAction')
  );
  expect(retryButton?.className).toContain('inline-flex');
  act(() => retryButton?.click());
  expect(state.reloadStatus).toHaveBeenCalledOnce();
});

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
