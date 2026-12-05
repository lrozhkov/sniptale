import { AlertCircle, CheckCircle2, CircleDashed, HelpCircle, XCircle } from 'lucide-react';

import { translate } from '../../../../../../platform/i18n';
import type { PermissionContent, PermissionInfo } from './types';

const t = translate as (key: string) => string;

function getPermissionDetails(id: PermissionInfo['id']) {
  switch (id) {
    case 'origins':
      return {
        name: t('settings.permissions.sitesName'),
        description: t('settings.permissions.sitesDescription'),
      };
    case 'microphone':
      return {
        name: t('settings.permissions.microphoneName'),
        description: t('settings.permissions.microphoneDescription'),
      };
    case 'localFiles':
      return {
        name: t('settings.permissions.localFilesName'),
        description: t('settings.permissions.localFilesDescription'),
      };
    case 'nativeApp':
      return {
        name: t('settings.permissions.nativeAppName'),
        description: t('settings.permissions.nativeAppDescription'),
      };
    case 'camera':
      return {
        name: t('settings.permissions.cameraName'),
        description: t('settings.permissions.cameraDescription'),
      };
    case 'downloads':
      return {
        name: t('settings.permissions.downloadsName'),
        description: t('settings.permissions.downloadsDescription'),
      };
    case 'clipboard':
      return {
        name: t('settings.permissions.clipboardName'),
        description: t('settings.permissions.clipboardDescription'),
      };
    default:
      return { name: id, description: '' };
  }
}

export function getPermissionContent(permission: PermissionInfo): PermissionContent {
  const details = getPermissionDetails(permission.id);

  if (permission.state === 'granted') {
    return {
      ...details,
      badgeIcon: CheckCircle2,
      badgeText: t('settings.permissions.statusGranted'),
      badgeTone:
        'border-[color:color-mix(in_srgb,var(--sniptale-color-success)_28%,transparent)] ' +
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-success)_8%,transparent)] ' +
        'text-[var(--sniptale-color-success)]',
    };
  }

  if (permission.state === 'prompt') {
    return {
      ...details,
      badgeIcon: CircleDashed,
      badgeText: t('settings.permissions.statusNotGranted'),
      badgeTone:
        'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_30%,transparent)] ' +
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_8%,transparent)] ' +
        'text-[color:color-mix(in_srgb,var(--sniptale-color-warning)_85%,var(--sniptale-color-text-primary)_15%)]',
    };
  }

  if (permission.state === 'denied') {
    return {
      ...details,
      badgeIcon: XCircle,
      badgeText: t('settings.permissions.statusDenied'),
      badgeTone:
        'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)] ' +
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_8%,transparent)] ' +
        'text-[var(--sniptale-color-danger)]',
    };
  }

  if (permission.state === 'error') {
    return {
      ...details,
      badgeIcon: AlertCircle,
      badgeText: t('settings.permissions.statusError'),
      badgeTone:
        'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)] ' +
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_8%,transparent)] ' +
        'text-[var(--sniptale-color-danger)]',
    };
  }

  return {
    ...details,
    badgeIcon: HelpCircle,
    badgeText: t('settings.permissions.statusUnknown'),
    badgeTone:
      'border-[var(--sniptale-color-border-soft)] ' +
      'bg-[color:color-mix(in_srgb,var(--sniptale-color-text-dim)_10%,transparent)] ' +
      'text-[var(--sniptale-color-text-secondary)]',
  };
}
