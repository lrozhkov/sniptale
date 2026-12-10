import type {
  StepBadgeAnchor,
  StepBadgeSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { translate } from '../../../platform/i18n';
import { WorkspaceInspectorTabs } from '../../../ui/workspace-inspector-categories';
import {
  getStepBadgeInspectorSections,
  StepBadgeAppearanceSection,
  type StepBadgeInspectorSection,
} from '../../../ui/highlighter-preset-editor/step-badge/inspector';
import { StepBadgeCssSection } from '../../../ui/highlighter-preset-editor/step-badge/inspector-css';
import { StepBadgeAutoSection, StepBadgePositionSection, StepBadgeValueSection } from './views';

type StepBadgeManualSettingsProps = {
  frameId: string;
  frameVisuals: {
    borderColor: string;
    borderWidth: number;
    fillColor?: string;
  };
  isAuto: boolean;
  onAlphabetChange: (alphabet: 'cyrillic' | 'latin') => void;
  onAnchorChange: (anchor: StepBadgeAnchor) => void;
  onAutoModeChange: (auto: boolean) => void;
  onOffsetToggle: (direction: 'up' | 'down' | 'left' | 'right') => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  onSettingsChange: (patch: Partial<StepBadgeSettings>) => void;
  onTypeChange: (type: 'number' | 'letter') => void;
  onValueChange: (value: string) => void;
  settings: StepBadgeSettings;
  onReorder?: (direction: 'up' | 'down', frameId: string) => void;
};

export function StepBadgeManualSettings(props: StepBadgeManualSettingsProps) {
  const selectedAnchor = props.settings.anchor ?? 'top-left';
  const selectedOffsets = props.settings.offsetDirections ?? [];
  const sections = [...getStepBadgeInspectorSections()];
  const renderSection = (section: StepBadgeInspectorSection) => {
    if (section === 'numbering') {
      const showValueOrOrder = !props.isAuto || Boolean(props.onReorder);
      return (
        <div className="grid gap-2">
          <div className="sniptale-parameter-stack">
            <StepBadgeAutoSection {...props} embedded settings={props.settings} />
            {showValueOrOrder ? (
              <StepBadgeValueSection
                embedded
                frameId={props.frameId}
                isAuto={props.isAuto}
                onValueChange={props.onValueChange}
                value={props.settings.value}
                {...(props.onReorder ? { onReorder: props.onReorder } : {})}
              />
            ) : null}
          </div>
          <div className="border-t border-solid border-[var(--sniptale-color-border-soft)] pt-2">
            <StepBadgePositionSection
              embedded
              onAnchorChange={props.onAnchorChange}
              onOffsetToggle={props.onOffsetToggle}
              selectedAnchor={selectedAnchor}
              selectedOffsets={selectedOffsets}
            />
          </div>
        </div>
      );
    }
    if (section === 'appearance') {
      return (
        <StepBadgeAppearanceSection
          embedded
          frame={props.frameVisuals}
          onChange={props.onSettingsChange}
          onFloatingInteractionChange={props.onFloatingInteractionChange}
          settings={props.settings}
        />
      );
    }
    return <StepBadgeCssSection onChange={props.onSettingsChange} settings={props.settings} />;
  };

  return (
    <div className="min-w-0" data-ui="content.step-badge.manual-section">
      <WorkspaceInspectorTabs
        ariaLabel={translate('content.stepBadge.manualNavigation')}
        dataUi="shared.step-badge-style-inspector"
        hideSectionHeading
        initialSection="numbering"
        renderSection={renderSection}
        sectionFamily="annotation-step-badge-popover"
        sections={sections}
      />
    </div>
  );
}
