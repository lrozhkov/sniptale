import { Braces, Cable, Layers, Square, Type } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { translate } from '../../../platform/i18n';
import { ToggleField } from '../../compact-inspector-controls';
import { WorkspaceInspectorTabs } from '../../workspace-inspector-categories';
import { CompactInlineSpoiler } from '../compact-spoiler';
import { CompactSubeditorRow } from '../compact-subeditor-row';
import {
  CalloutAccentSettings,
  CalloutBorderSettings,
  CalloutConnectorSettings,
  CalloutDividerSettings,
} from './inspector-effects';
import { SettingsStack, type ManualContentProps } from './inspector-fields';
import { CalloutCssSettings } from './inspector-css';
import {
  CalloutShadowSettings,
  CalloutSizeSettings,
  CalloutSurfaceField,
} from './inspector-surface';
import {
  CalloutBadgeSettings,
  CalloutTextSettings,
  CalloutTitleSettings,
} from './inspector-typography';

type CalloutInspectorSection = 'card' | 'text' | 'elements' | 'connector' | 'css';
export type CalloutSubeditorId = 'title' | 'badge';

type CalloutSubeditorHost = {
  activeSubeditor: CalloutSubeditorId | null;
  onOpenSubeditor: (id: CalloutSubeditorId | null, triggerEl?: HTMLButtonElement | null) => void;
};

function getOnOffLabel(enabled: boolean): string {
  return translate(enabled ? 'shared.ui.stateChoice.shortOn' : 'shared.ui.stateChoice.shortOff');
}

export function CalloutTitleSubeditorContent(props: ManualContentProps) {
  const title = props.settings.style.title;
  if (!title.enabled) return null;
  const dividerSummary = title.dividerWidth > 0 ? `${title.dividerWidth} px` : getOnOffLabel(false);

  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-ui="shared.callout-inspector.title-editor">
      <CalloutTitleSettings {...props} />
      <CompactInlineSpoiler
        dataUi="shared.callout-inspector.divider-disclosure"
        label={translate('content.callout.manualDivider')}
        separated
        summary={dividerSummary}
      >
        <CalloutDividerSettings {...props} />
      </CompactInlineSpoiler>
    </div>
  );
}

export function CalloutBadgeSubeditorContent(props: ManualContentProps) {
  if (!props.settings.style.badge.enabled) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-ui="shared.callout-inspector.badge-editor">
      <CalloutBadgeSettings {...props} />
    </div>
  );
}

function CalloutCardTab(props: ManualContentProps) {
  const surface = props.settings.style.surface;
  const typography = props.settings.style.typography;
  const accent = props.settings.style.accentEdge;
  const shadowSummary = surface.shadow > 0 ? `${surface.shadow} px` : getOnOffLabel(false);
  const sizeSummary = `${typography.maxWidth} px · ${surface.paddingX}/${surface.paddingY}`;
  const accentSummary = accent.enabled
    ? `${getOnOffLabel(true)} · ${translate(`content.callout.accentSide.${accent.side}`)}`
    : getOnOffLabel(false);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <SettingsStack>
        <CalloutSurfaceField {...props} />
        <CalloutBorderSettings {...props} />
      </SettingsStack>
      <CompactInlineSpoiler
        dataUi="shared.callout-inspector.shadow-spoiler"
        label={translate('content.callout.shadowLabel')}
        separated
        summary={shadowSummary}
      >
        <CalloutShadowSettings {...props} />
      </CompactInlineSpoiler>
      <CompactInlineSpoiler
        dataUi="shared.callout-inspector.size-spoiler"
        label={translate('content.callout.manualSize')}
        separated
        summary={sizeSummary}
      >
        <CalloutSizeSettings {...props} />
      </CompactInlineSpoiler>
      <CompactInlineSpoiler
        dataUi="shared.callout-inspector.accent-disclosure"
        label={translate('content.callout.manualAccent')}
        separated
        summary={accentSummary}
      >
        <ToggleField
          label={translate('content.callout.accentEnabled')}
          value={accent.enabled}
          onChange={(enabled) => props.onChange({ style: { accentEdge: { enabled } } })}
        />
        <CalloutAccentSettings {...props} />
      </CompactInlineSpoiler>
    </div>
  );
}

function CalloutElementsTab(
  props: ManualContentProps & {
    subeditorHost?: CalloutSubeditorHost;
  }
) {
  const title = props.settings.style.title;
  const badge = props.settings.style.badge;
  const titleTriggerRef = useRef<HTMLButtonElement>(null);
  const badgeTriggerRef = useRef<HTMLButtonElement>(null);
  const [inlineOpen, setInlineOpen] = useState<{ badge: boolean; title: boolean }>({
    badge: badge.enabled,
    title: title.enabled,
  });

  const isSheetMode = Boolean(props.subeditorHost);
  const titleSummary = title.enabled
    ? `${title.fontSize} px · ${translate(`content.callout.titleFillMode.${title.fillMode}`)}`
    : getOnOffLabel(false);
  const badgeSummary = badge.enabled
    ? `${translate(`content.callout.badgeShape.${badge.shape}`)} · ${badge.size} px`
    : getOnOffLabel(false);

  const handleTitleEnabledChange = (enabled: boolean) => {
    props.onChange({
      style: {
        badge: !enabled && badge.placement !== 'body-start' ? { placement: 'body-start' } : {},
        title: { enabled },
      },
    });
    if (isSheetMode) {
      if (!enabled && props.subeditorHost?.activeSubeditor === 'title') {
        props.subeditorHost.onOpenSubeditor(null);
      }
    } else {
      setInlineOpen((current) => ({ ...current, title: enabled }));
    }
  };

  const handleBadgeEnabledChange = (enabled: boolean) => {
    props.onChange({
      style: {
        badge: {
          enabled,
          ...(!title.enabled ? { placement: 'body-start' as const } : {}),
        },
      },
    });
    if (isSheetMode) {
      if (!enabled && props.subeditorHost?.activeSubeditor === 'badge') {
        props.subeditorHost.onOpenSubeditor(null);
      }
    } else {
      setInlineOpen((current) => ({ ...current, badge: enabled }));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <CompactSubeditorRow
        active={isSheetMode ? props.subeditorHost?.activeSubeditor === 'title' : inlineOpen.title}
        configureDisabled={!title.enabled}
        configureLabel={`${translate('content.callout.switchToManual')}: ${translate('content.callout.manualTitle')}`}
        dataUi="shared.callout-inspector.title-disclosure"
        enabled={title.enabled}
        label={translate('content.callout.manualTitle')}
        mode={isSheetMode ? 'sheet' : 'inline-details'}
        onEnabledChange={handleTitleEnabledChange}
        onOpenChange={(open) => {
          if (isSheetMode) {
            props.subeditorHost?.onOpenSubeditor(open ? 'title' : null, titleTriggerRef.current);
          } else {
            setInlineOpen((current) => ({ ...current, title: open }));
          }
        }}
        summary={titleSummary}
        triggerRef={titleTriggerRef}
      >
        {!isSheetMode ? <CalloutTitleSubeditorContent {...props} /> : null}
      </CompactSubeditorRow>
      <CompactSubeditorRow
        active={isSheetMode ? props.subeditorHost?.activeSubeditor === 'badge' : inlineOpen.badge}
        configureDisabled={!badge.enabled}
        configureLabel={`${translate('content.callout.switchToManual')}: ${translate('content.callout.manualBadge')}`}
        dataUi="shared.callout-inspector.badge-disclosure"
        enabled={badge.enabled}
        label={translate('content.callout.manualBadge')}
        mode={isSheetMode ? 'sheet' : 'inline-details'}
        onEnabledChange={handleBadgeEnabledChange}
        onOpenChange={(open) => {
          if (isSheetMode) {
            props.subeditorHost?.onOpenSubeditor(open ? 'badge' : null, badgeTriggerRef.current);
          } else {
            setInlineOpen((current) => ({ ...current, badge: open }));
          }
        }}
        separated
        summary={badgeSummary}
        triggerRef={badgeTriggerRef}
      >
        {!isSheetMode ? <CalloutBadgeSubeditorContent {...props} /> : null}
      </CompactSubeditorRow>
    </div>
  );
}

function CalloutConnectorTab(props: ManualContentProps & { positionSection?: ReactNode }) {
  return <CalloutConnectorSettings {...props} />;
}

export function CalloutManualSettings(
  props: ManualContentProps & {
    onSectionChange?: (section: CalloutInspectorSection) => void;
    positionSection?: ReactNode;
    subeditorHost?: CalloutSubeditorHost;
  }
) {
  const sections: Array<{ icon: typeof Square; id: CalloutInspectorSection; label: string }> = [
    { icon: Square, id: 'card', label: translate('content.callout.manualCard') },
    { icon: Type, id: 'text', label: translate('content.callout.manualText') },
    { icon: Layers, id: 'elements', label: translate('content.callout.manualElements') },
    { icon: Cable, id: 'connector', label: translate('content.callout.manualConnector') },
    { icon: Braces, id: 'css', label: translate('content.callout.manualCss') },
  ];

  const renderSection = (section: CalloutInspectorSection) => {
    switch (section) {
      case 'card':
        return <CalloutCardTab {...props} />;
      case 'text':
        return <CalloutTextSettings {...props} />;
      case 'elements':
        return <CalloutElementsTab {...props} />;
      case 'connector':
        return <CalloutConnectorTab {...props} />;
      case 'css':
        return <CalloutCssSettings {...props} />;
    }
  };

  return (
    <div className="min-w-0" data-ui="content.callout-settings.manual-section">
      <WorkspaceInspectorTabs
        ariaLabel={translate('content.callout.manualNavigation')}
        dataUi="shared.callout-style-inspector"
        hideSectionHeading
        initialSection="card"
        {...(props.onSectionChange ? { onSectionChange: props.onSectionChange } : {})}
        renderSection={renderSection}
        sectionFamily="annotation-callout-inspector"
        sections={sections}
      />
    </div>
  );
}
