import {
  CategorizedInspector,
  type CategorizedInspectorSection,
} from '@sniptale/ui/categorized-inspector';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import type { PageStyleProperty } from '@sniptale/runtime-contracts/page-style';
import { Droplets, Image, Maximize2, Square, Type } from 'lucide-react';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';
import { OverflowHintScope } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import { useDesignReviewInputModality } from '../input-modality';
import { propertyModified } from '../value-editing/values';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { ImageSection } from './image-section';
import { AppearanceSection } from './sections/appearance';
import { BorderSection } from './sections/border';
import { BoxSection } from './sections/frame';
import { TextSection } from './sections/text';

type SettingsSection = 'text' | 'layout' | 'appearance' | 'border' | 'image';

type SectionOption = {
  icon: ComponentType<{ size?: number }>;
  key: SettingsSection;
  labelKey: TranslationKey;
  properties: readonly PageStyleProperty[];
};

const BASE_SECTIONS: readonly SectionOption[] = [
  {
    icon: Type,
    key: 'text',
    labelKey: 'content.designReview.sectionText',
    properties: [
      'color',
      'font-family',
      'font-size',
      'font-weight',
      'font-style',
      'text-decoration',
      'text-align',
      'line-height',
      'letter-spacing',
    ],
  },
  {
    icon: Maximize2,
    key: 'layout',
    labelKey: 'content.designReview.sectionFrame',
    properties: [
      'width',
      'height',
      'margin-top',
      'margin-right',
      'margin-bottom',
      'margin-left',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
      'z-index',
    ],
  },
  {
    icon: Droplets,
    key: 'appearance',
    labelKey: 'content.designReview.sectionAppearance',
    properties: ['background-color', 'box-shadow'],
  },
  {
    icon: Square,
    key: 'border',
    labelKey: 'content.designReview.sectionBorder',
    properties: [
      'border-top-width',
      'border-right-width',
      'border-bottom-width',
      'border-left-width',
      'border-top-style',
      'border-right-style',
      'border-bottom-style',
      'border-left-style',
      'border-top-color',
      'border-right-color',
      'border-bottom-color',
      'border-left-color',
      'border-top-left-radius',
      'border-top-right-radius',
      'border-bottom-right-radius',
      'border-bottom-left-radius',
    ],
  },
];

const IMAGE_SECTION: SectionOption = {
  icon: Image,
  key: 'image',
  labelKey: 'content.designReview.sectionImage',
  properties: ['object-fit', 'object-position'],
};

function SettingsContent(props: {
  actions: DesignReviewActions;
  disabled: boolean;
  section: SettingsSection;
  compact?: boolean;
  state: DesignReviewViewState;
}) {
  switch (props.section) {
    case 'text':
      return <TextSection {...props} compact={props.compact} />;
    case 'layout':
      return <BoxSection {...props} />;
    case 'appearance':
      return <AppearanceSection {...props} />;
    case 'border':
      return <BorderSection {...props} />;
    case 'image':
      return <ImageSection {...props} />;
  }
}

export type ExtraInspectorSection = {
  id: string;
  icon: ComponentType<{ size?: number }>;
  label: string;
  status?: string;
  render: () => ReactNode;
};

export function DesignReviewSettings(props: {
  actions: DesignReviewActions;
  disabled: boolean;
  extraSections?: readonly ExtraInspectorSection[];
  state: DesignReviewViewState;
  presentation?: 'comment' | 'workspace';
}) {
  const modality = useDesignReviewInputModality();
  const imageSelected = props.state.selection?.kind === 'image';
  const isWorkspace = props.presentation === 'workspace';
  const tokenRef = useRef(0);
  const [sectionRequest, setSectionRequest] = useState<{ id: string; token: number } | undefined>(
    undefined
  );

  useLayoutEffect(() => {
    if (!isWorkspace || imageSelected) {
      tokenRef.current += 1;
      setSectionRequest({ id: imageSelected ? 'image' : 'text', token: tokenRef.current });
    }
  }, [imageSelected, props.state.selection?.element, isWorkspace]);

  const sections = useMemo<CategorizedInspectorSection<string>[]>(() => {
    const base = props.state.selection
      ? (imageSelected ? [...BASE_SECTIONS, IMAGE_SECTION] : BASE_SECTIONS).map((option) => {
          const modifiedCount = option.properties.reduce(
            (count, property) => count + (propertyModified(props.state, property) ? 1 : 0),
            0
          );
          return {
            id: option.key,
            icon: option.icon,
            label: translate(option.labelKey),
            ...(modifiedCount > 0 ? { status: String(modifiedCount) } : {}),
          };
        })
      : [];
    const extras = (props.extraSections ?? []).map(({ id, icon, label, status }) => ({
      id,
      icon,
      label,
      ...(status ? { status } : {}),
    }));
    return [...base, ...extras];
  }, [imageSelected, props.extraSections, props.state]);

  return (
    <CommandPressScope value={true}>
      <OverflowHintScope>
        <InspectorLayout>
          <div
            className={[
              'sniptale-design-review-chrome sniptale-compact-workspace sniptale-inspector-surface',
              'sniptale-inspector-fields min-w-0',
            ].join(' ')}
            data-ui="content.design-review.settings"
            data-focus-modality={modality}
          >
            <CategorizedInspector
              {...(sectionRequest ? { activeSectionRequest: sectionRequest } : {})}
              ariaLabel={translate('content.designReview.settingsNavigation')}
              className="sniptale-workspace-inspector-categories min-h-40"
              dataUi="content.design-review.settings-categories"
              initialSection={imageSelected ? 'image' : (sections[0]?.id ?? 'text')}
              scrollLayout={isWorkspace ? 'content' : 'shared'}
              statusPresentation="badge"
              sections={sections}
              showSectionHeading={isWorkspace}
              renderSection={(activeSection) => {
                const extra = props.extraSections?.find((section) => section.id === activeSection);
                return extra ? (
                  extra.render()
                ) : (
                  <SettingsContent
                    {...props}
                    compact={isWorkspace}
                    section={activeSection as SettingsSection}
                  />
                );
              }}
            />
          </div>
        </InspectorLayout>
      </OverflowHintScope>
    </CommandPressScope>
  );
}
