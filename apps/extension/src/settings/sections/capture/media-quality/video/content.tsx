import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import { translate } from '../../../../../platform/i18n';
import {
  SettingsCollection,
  settingsModalClassName,
  settingsSectionClassName,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import type { VideoRecordingProfile } from '@sniptale/runtime-contracts/video/types/types';
import { getProfileName, getProfileSummary } from './profile-copy';
import type { ReturnTypeUseProfiles } from './types';
import { VideoQualityProfileEditor } from './profile-editor';

function createProfileItems(
  profiles: readonly VideoRecordingProfile[],
  selectedId: string | null,
  busy: boolean,
  editable: boolean
): readonly SettingsCollectionItem[] {
  return profiles.map((profile) => ({
    id: profile.id,
    title: getProfileName(profile),
    meta: getProfileSummary(profile),
    isDefault: profile.id === selectedId,
    busy,
    capabilities: {
      edit: editable,
      setDefault: profile.id !== selectedId,
      delete: editable,
      reorder: editable,
    },
  }));
}

function ProfileCollection(props: {
  addAction?: { label: string; disabled: boolean; onInvoke(): void };
  description?: string;
  editable: boolean;
  emptyState?: string;
  profiles: readonly VideoRecordingProfile[];
  root: ReturnTypeUseProfiles;
  title: string;
}) {
  const byId = new Map(props.profiles.map((profile) => [profile.id, profile]));
  const onAction = (action: SettingsCollectionAction) => {
    const profile = byId.get(action.itemId);
    if (!profile) return;
    if (action.type === 'set-default') void props.root.actions.selectProfile(profile);
    if (action.type === 'edit') props.root.dialogs.setEditor({ profile });
    if (action.type === 'delete') props.root.dialogs.setDeleteProfile(profile);
  };
  const onMove = (intent: SettingsCollectionMoveIntent) => {
    return props.root.actions.reorderProfile(intent.itemId, intent.beforeItemId);
  };
  return (
    <SettingsCollection
      ariaLabel={props.title}
      title={props.title}
      {...(props.description ? { description: props.description } : {})}
      items={createProfileItems(
        props.profiles,
        props.root.profiles.selectedId,
        props.root.state.busy,
        props.editable
      )}
      {...(props.addAction ? { addAction: props.addAction } : {})}
      {...(props.emptyState ? { emptyState: props.emptyState } : {})}
      onAction={onAction}
      {...(props.editable ? { onMove } : {})}
    />
  );
}

export function VideoQualityProfilesContent(props: ReturnTypeUseProfiles) {
  const { actions, dialogs, profiles, state } = props;
  const error = state.error ? (
    <span className={`block ${settingsErrorClassName}`} role="alert">
      {state.error}
    </span>
  ) : null;
  if (!state.settings) {
    return error ? <div className="w-full max-w-[960px]">{error}</div> : null;
  }
  return (
    <div className={`${settingsSectionClassName} w-full max-w-[960px]`}>
      {!dialogs.editor && !dialogs.deleteProfile ? error : null}
      <ProfileCollection
        editable={false}
        profiles={profiles.builtIn}
        root={props}
        title={translate('settings.videoQuality.builtInTitle')}
      />
      <ProfileCollection
        editable
        profiles={profiles.custom}
        root={props}
        title={translate('settings.videoQuality.customTitle')}
        {...(profiles.isAtLimit
          ? { description: translate('settings.videoQuality.customLimitReached') }
          : {})}
        emptyState={translate('settings.videoQuality.customEmpty')}
        addAction={{
          label: translate('settings.videoQuality.addProfile'),
          disabled: state.busy || profiles.isAtLimit,
          onInvoke: () => dialogs.setEditor({}),
        }}
      />
      {dialogs.editor ? (
        <VideoQualityProfileEditor
          busy={state.busy}
          error={state.error}
          onClose={() => dialogs.setEditor(null)}
          onSave={actions.saveProfile}
          {...(dialogs.editor.profile ? { profile: dialogs.editor.profile } : {})}
        />
      ) : null}
      <ProductConfirmDialog
        dialogClassName={settingsModalClassName}
        isOpen={dialogs.deleteProfile !== null}
        title={translate('settings.videoQuality.deleteTitle')}
        message={
          <div className="space-y-2">
            {dialogs.deleteProfile ? (
              <p className="font-medium text-[var(--sniptale-color-text-primary)]">
                {getProfileName(dialogs.deleteProfile)}
              </p>
            ) : null}
            <p>{translate('settings.videoQuality.deleteMessage')}</p>
            {error}
          </div>
        }
        confirmText={translate('settings.videoQuality.deleteProfile')}
        cancelText={translate('settings.videoQuality.cancel')}
        onConfirm={() => void actions.confirmDelete()}
        onCancel={() => dialogs.setDeleteProfile(null)}
        isLoading={state.busy}
      />
    </div>
  );
}
