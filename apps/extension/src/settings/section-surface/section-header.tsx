import {
  settingsSectionDescriptionClassName,
  settingsSectionGroupClassName,
  settingsSectionHeadingWrapClassName,
  settingsSectionKickerClassName,
} from './classes';
import { SettingsSectionHeaderActionSlot } from './section-header-actions';

type SettingsSectionHeaderProps = {
  description: string;
  group?: string;
  kicker: string;
};

export function SettingsSectionHeader({ description, group, kicker }: SettingsSectionHeaderProps) {
  return (
    <header className={settingsSectionHeadingWrapClassName}>
      <div className="min-w-0 space-y-1">
        {group ? (
          <div data-ui="settings.section-header.group" className={settingsSectionGroupClassName}>
            {group}
          </div>
        ) : null}
        <h1 className={settingsSectionKickerClassName}>{kicker}</h1>
        <p className={settingsSectionDescriptionClassName}>{description}</p>
      </div>
      <SettingsSectionHeaderActionSlot />
    </header>
  );
}
