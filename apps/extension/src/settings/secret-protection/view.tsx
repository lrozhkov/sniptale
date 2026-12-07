import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../platform/i18n';
import {
  SettingsControlRow,
  SettingsGroup,
  settingsNeutralBadgeClassName,
  settingsSuccessBadgeClassName,
} from '../section-surface';
import {
  getParticipantEnrollment,
  type SecretProtectionParticipant,
  type SecretProtectionState,
} from './controller';
import './view.css';

const ACTION_BUTTON_CLASS_NAME = 'sniptale-secret-protection-action';

/** Renders one domain membership with a consistent compact status-and-action layout. */
export function SecretProtectionParticipantRow(props: {
  participant: SecretProtectionParticipant;
  state: SecretProtectionState | null;
  onOpenConfiguration?: (() => void) | undefined;
}) {
  const enrolled = getParticipantEnrollment(props.state?.status ?? null, props.participant);
  const isLoading = Boolean(props.state?.isLoading);
  const isActionDisabled = !props.state || enrolled === null || props.state.isBusy || isLoading;
  const label = translate(
    props.participant === 'ai'
      ? 'settings.secretProtection.aiParticipant'
      : 'settings.secretProtection.webdavParticipant'
  );
  const statusLabel = translate(
    isLoading
      ? 'settings.secretProtection.loadingStatus'
      : enrolled === null
        ? 'settings.secretProtection.unknownStatus'
        : enrolled
          ? 'settings.secretProtection.participantEnabled'
          : 'settings.secretProtection.participantDisabled'
  );
  const actionLabel = translate(
    enrolled === true
      ? 'settings.secretProtection.disableTitle'
      : 'settings.secretProtection.enableTitle'
  );
  const actionTone = enrolled === true ? 'secondary' : 'primary';

  return (
    <div
      data-ui="settings.secret-protection.participant-row"
      data-participant={props.participant}
      className="sniptale-settings-form w-full max-w-[560px]"
    >
      <SettingsControlRow label={label} valueClassName="flex flex-wrap items-center gap-2">
        <span
          role="status"
          data-ui="settings.secret-protection.participant-status"
          data-enrollment={enrolled === null ? 'unknown' : enrolled ? 'enrolled' : 'local'}
          className={
            enrolled === true ? settingsSuccessBadgeClassName : settingsNeutralBadgeClassName
          }
        >
          {statusLabel}
        </span>
      </SettingsControlRow>
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1">
        <ProductActionButton
          compact
          type="button"
          tone={actionTone}
          className={ACTION_BUTTON_CLASS_NAME}
          data-secret-protection-tone={actionTone}
          data-ui="settings.secret-protection.participant-action"
          data-participant={props.participant}
          data-enrollment={enrolled === null ? 'unknown' : enrolled ? 'enrolled' : 'local'}
          aria-label={`${actionLabel}: ${label}`}
          disabled={isActionDisabled}
          onClick={() =>
            enrolled
              ? props.state?.handleOpenDisableDialog(props.participant)
              : props.state?.handleOpenEnableDialog(props.participant)
          }
        >
          {actionLabel}
        </ProductActionButton>
        {props.onOpenConfiguration ? (
          <ProductActionButton
            compact
            type="button"
            tone="secondary"
            className={ACTION_BUTTON_CLASS_NAME}
            data-secret-protection-tone="secondary"
            disabled={props.state?.isBusy}
            onClick={props.onOpenConfiguration}
          >
            {translate('settings.secretProtection.openSettingsAction')}
          </ProductActionButton>
        ) : null}
      </div>
      {props.onOpenConfiguration && props.state?.error ? (
        <div className="flex flex-wrap items-center gap-2 px-2 pb-1">
          <p role="alert" className="m-0 text-xs leading-4 text-[var(--sniptale-color-danger)]">
            {props.state.error}
          </p>
          <ProductActionButton
            compact
            type="button"
            tone="secondary"
            className={ACTION_BUTTON_CLASS_NAME}
            data-secret-protection-tone="secondary"
            disabled={props.state.isBusy || isLoading}
            onClick={() => void props.state?.reloadStatus()}
          >
            {translate('settings.secretProtection.retryAction')}
          </ProductActionButton>
        </div>
      ) : null}
    </div>
  );
}

/** Renders shared session actions and both independent domain controls. */
export function SecretProtectionView(props: { state: SecretProtectionState }) {
  const state = props.state;
  const statusText = translate(
    state.isLoading
      ? 'settings.secretProtection.loadingStatus'
      : !state.status
        ? 'settings.secretProtection.unknownStatus'
        : !state.status.isEnabled
          ? 'settings.secretProtection.transparentMode'
          : state.status.isUnlocked
            ? 'settings.secretProtection.unlockedStatus'
            : 'settings.secretProtection.lockedStatus'
  );

  return (
    <div className="w-full max-w-[560px] space-y-4">
      <SettingsGroup
        title={translate('settings.secretProtection.title')}
        description={translate(
          !state.status
            ? 'settings.secretProtection.unknownStatus'
            : state.status.isEnabled
              ? 'settings.secretProtection.passphraseDescription'
              : 'settings.secretProtection.transparentDescription'
        )}
      >
        <div className="space-y-2 px-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              className={
                state.status?.isEnabled && state.status.isUnlocked
                  ? settingsSuccessBadgeClassName
                  : settingsNeutralBadgeClassName
              }
            >
              {statusText}
            </span>
            {state.status?.isEnabled ? (
              <>
                <span className={settingsNeutralBadgeClassName}>
                  {translate('settings.secretProtection.modeLabel')}:{' '}
                  {translate('settings.secretProtection.passphraseMode')}
                </span>
                <span className={settingsNeutralBadgeClassName}>
                  {translate('settings.secretProtection.sessionLabel')}:{' '}
                  {translate(
                    state.status.isUnlocked
                      ? 'settings.secretProtection.sessionUnlocked'
                      : 'settings.secretProtection.sessionLocked'
                  )}
                </span>
              </>
            ) : null}
          </div>
          {state.error ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <p role="alert" className="m-0 text-xs leading-4 text-[var(--sniptale-color-danger)]">
                {state.error}
              </p>
              <ProductActionButton
                compact
                tone="secondary"
                className={ACTION_BUTTON_CLASS_NAME}
                data-secret-protection-tone="secondary"
                disabled={state.isBusy || state.isLoading}
                onClick={() => void state.reloadStatus()}
              >
                {translate('settings.secretProtection.retryAction')}
              </ProductActionButton>
            </div>
          ) : null}
        </div>
      </SettingsGroup>

      <SettingsGroup>
        <div className="space-y-3">
          <SecretProtectionParticipantRow participant="ai" state={state} />
          <SecretProtectionParticipantRow participant="webdav" state={state} />
        </div>
      </SettingsGroup>

      {state.status?.isEnabled ? (
        <SettingsGroup>
          <div className="flex flex-wrap gap-2 px-2 pt-1">
            <ProductActionButton
              compact
              tone={state.status.isUnlocked ? 'secondary' : 'primary'}
              className={ACTION_BUTTON_CLASS_NAME}
              data-secret-protection-tone={state.status.isUnlocked ? 'secondary' : 'primary'}
              disabled={state.isBusy}
              onClick={
                state.status.isUnlocked
                  ? () => void state.handleLockNow()
                  : state.handleOpenUnlockDialog
              }
            >
              {translate(
                state.status.isUnlocked
                  ? 'settings.secretProtection.lockAction'
                  : 'settings.secretProtection.unlockAction'
              )}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              className={ACTION_BUTTON_CLASS_NAME}
              data-secret-protection-tone="secondary"
              disabled={state.isBusy}
              onClick={state.handleOpenChangeDialog}
            >
              {translate('settings.secretProtection.changeAction')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="danger"
              className={ACTION_BUTTON_CLASS_NAME}
              data-secret-protection-tone="danger"
              disabled={state.isBusy}
              onClick={state.handleOpenResetDialog}
            >
              {translate('settings.secretProtection.resetAction')}
            </ProductActionButton>
          </div>
        </SettingsGroup>
      ) : null}
    </div>
  );
}
