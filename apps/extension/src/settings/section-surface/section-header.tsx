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
  hideDescription?: boolean;
  kicker: string;
};

export function SettingsSectionHeader({
  description,
  group,
  kicker,
  hideDescription,
}: SettingsSectionHeaderProps) {
  return (
    <header className={settingsSectionHeadingWrapClassName}>
      <div className="min-w-0 space-y-1">
        {group ? (
          <div data-ui="settings.section-header.group" className={settingsSectionGroupClassName}>
            {group}
          </div>
        ) : null}
        <h1 className={settingsSectionKickerClassName}>{kicker}</h1>
        <p className={hideDescription ? 'sr-only' : settingsSectionDescriptionClassName}>
          {description}
        </p>
      </div>
      <SettingsSectionHeaderActionSlot />
    </header>
  );
}
