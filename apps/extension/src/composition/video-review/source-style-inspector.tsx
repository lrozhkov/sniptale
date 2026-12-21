import type { BackgroundImageSource } from '../background-resources/picker';
import { useId, useState, type ReactNode } from 'react';
import { Blend, PanelTop, SlidersHorizontal, Wallpaper } from 'lucide-react';
import type {
  QuickEditAdvancedState,
  QuickEditBackgroundSettings,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import type { QuickEditBackgroundPatch } from '../../features/video/review/advanced/background';
import type { QuickEditSourceStyleTransitionEdge } from '../../features/video/review/advanced/source-style-transitions';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { SourceImageFilterFields } from '../../ui/source-image-filter-fields';
import { ReviewBackgroundInspector } from './background-inspector';
import {
  ReviewInspectorSectionNavigation,
  ReviewInspectorSectionNavigationVariantContext,
} from './inspector-section-navigation';
import {
  ReviewInspectorColumns,
  ReviewInspectorSections,
  reviewInspectorActions,
  type ReviewInspectorSection,
} from './inspector-sections';
import { ReviewPresetField } from './preset-drawer';
import { ReviewMediaPresetPreview } from '../../ui/preset-drawer/media-preview';
import { ReviewWindowHeaderSettings } from './scene-inspector';
import { ReviewSourceStyleTransitionEdge } from './transition-preset-fields';

const sourceFilterGroups = {
  color: 'Color',
  monochrome: 'Mono',
  sepia: 'Mono',
  blur: 'Texture',
  sharpen: 'Texture',
  pixelate: 'Texture',
  vignette: 'Light',
  grain: 'Texture',
  bloom: 'Light',
} as const;

export type ReviewSourceStyleTab = 'background' | 'header' | 'filter' | 'transitions';

type ReviewSourceStyleInspectorProps = {
  videoOnly?: boolean;
  time?: number | undefined;
  /** Controlled active tab; omit to keep tab selection local to this mounted instance. */
  tab?: ReviewSourceStyleTab | undefined;
  defaultTab?: ReviewSourceStyleTab | undefined;
  onTabChange?: ((tab: ReviewSourceStyleTab) => void) | undefined;
  background: QuickEditBackgroundSettings;
  windowHeader: QuickEditWindowHeader | undefined;
  headerIdentity?: string | undefined;
  sourceFilters: QuickEditAdvancedState['sourceFilters'];
  inheritance?:
    | {
        background: boolean;
        windowHeader: boolean;
        sourceFilters: boolean;
        onChange(family: QuickEditSourceStyleFamily, inherit: boolean): void;
      }
    | undefined;
  transitions?:
    | {
        enter: QuickEditSourceStyleTransition | undefined;
        exit: QuickEditSourceStyleTransition | undefined;
        onChange(
          edge: QuickEditSourceStyleTransitionEdge,
          value: QuickEditSourceStyleTransition | null
        ): void;
      }
    | undefined;
  /** When supplied (selected Style interval), routes sections and terminal commands through ReviewInspectorSections. */
  actions?: ReactNode | undefined;
  onBackgroundChange?(patch: QuickEditBackgroundPatch): void;
  onBackgroundPreview?: ((patch: QuickEditBackgroundPatch | null) => void) | undefined;
  onImportBackgroundImage?:
    | ((file: BackgroundImageSource, originMediaId?: string) => void)
    | undefined;
  onWindowHeaderChange?: ((header: QuickEditWindowHeader | undefined) => void) | undefined;
  onSourceFiltersChange?: ((value: QuickEditAdvancedState['sourceFilters']) => void) | undefined;
  disabled?: boolean | undefined;
  pending?: boolean | undefined;
  failed?: boolean | undefined;
};

function isSourceStyleTab(value: string): value is ReviewSourceStyleTab {
  return (
    value === 'background' || value === 'header' || value === 'filter' || value === 'transitions'
  );
}

function SourceStyleFamilyModeControl(props: {
  family: QuickEditSourceStyleFamily;
  inherited: boolean;
  disabled: boolean;
  onChange(inherit: boolean): void;
}) {
  return (
    <div className="sniptale-parameter-stack" data-style-family-mode={props.family}>
      <SegmentedRow<'inherit' | 'custom'>
        columns={2}
        ariaLabel={translate('gallery.videoReview.styleFamilyMode')}
        value={props.inherited ? 'inherit' : 'custom'}
        options={[
          {
            value: 'inherit',
            label: translate('gallery.videoReview.styleModeTrackDefault'),
            disabled: props.disabled,
          },
          {
            value: 'custom',
            label: translate('gallery.videoReview.styleModeCustom'),
            disabled: props.disabled,
          },
        ]}
        onChange={(mode) => {
          if (!props.disabled) props.onChange(mode === 'inherit');
        }}
      />
    </div>
  );
}

/** Shared controlled Style inspector for both base Original video settings and a selected Style override. */
export function ReviewSourceStyleInspector(props: ReviewSourceStyleInspectorProps) {
  const id = useId();
  const [localTab, setLocalTab] = useState<ReviewSourceStyleTab>(props.defaultTab ?? 'background');
  const disabled = Boolean(props.disabled);
  const inheritBackground = Boolean(props.inheritance?.background);
  const inheritHeader = Boolean(props.inheritance?.windowHeader);
  const inheritFilters = Boolean(props.inheritance?.sourceFilters);

  const backgroundContent = (
    <div data-style-tab="background" className="min-w-0 space-y-2">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="background"
          inherited={inheritBackground}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('background', inherit)}
        />
      ) : null}
      <fieldset disabled={disabled || inheritBackground} className="m-0 min-w-0 border-0 p-0">
        <ReviewBackgroundInspector
          time={props.time}
          background={props.background}
          pending={Boolean(props.pending)}
          onImportImage={(file, originMediaId) => {
            if (!disabled && !inheritBackground)
              props.onImportBackgroundImage?.(file, originMediaId);
          }}
          {...(props.onBackgroundPreview
            ? {
                onPreview: (patch) => {
                  if (patch === null || (!disabled && !inheritBackground))
                    props.onBackgroundPreview?.(patch);
                },
              }
            : {})}
          onChange={(patch) => {
            if (!disabled && !inheritBackground) props.onBackgroundChange?.(patch);
          }}
        />
      </fieldset>
    </div>
  );

  const headerContent = (
    <div data-style-tab="header" className="min-w-0 space-y-2">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="windowHeader"
          inherited={inheritHeader}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('windowHeader', inherit)}
        />
      ) : null}
      <fieldset
        disabled={disabled || inheritHeader || !props.onWindowHeaderChange}
        className="m-0 min-w-0 border-0 p-0"
      >
        <ReviewWindowHeaderSettings
          identity={
            props.headerIdentity
              ? inheritHeader
                ? `${props.headerIdentity}:inherit`
                : props.headerIdentity
              : undefined
          }
          header={props.windowHeader}
          onChange={(header) => {
            if (!disabled && !inheritHeader) props.onWindowHeaderChange?.(header);
          }}
        />
      </fieldset>
    </div>
  );

  const filterContent = (
    <div data-style-tab="filter" className="min-w-0 space-y-2">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="sourceFilters"
          inherited={inheritFilters}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('sourceFilters', inherit)}
        />
      ) : null}
      <SourceImageFilterFields
        value={props.sourceFilters}
        disabled={disabled || inheritFilters || !props.onSourceFiltersChange}
        onChange={(next) => {
          if (!disabled && !inheritFilters) props.onSourceFiltersChange?.(next);
        }}
        renderAdd={({ options, disabled: addDisabled, add }) => (
          <ReviewPresetField
            action
            layout="list"
            label={translate('videoEditor.sidebar.sourceFiltersAdd')}
            value={null}
            disabled={addDisabled}
            options={options.map((option) => ({
              ...option,
              categories: [
                translate(
                  `gallery.videoReview.presetDrawerGroup${sourceFilterGroups[option.value]}`
                ),
              ],
            }))}
            onChange={(option) => add(option.value)}
            renderPreview={(option, playing) => (
              <ReviewMediaPresetPreview
                sample={`review-filter-${option.value}`}
                playing={playing}
              />
            )}
          />
        )}
      />
    </div>
  );

  const sections: ReviewInspectorSection[] = [
    {
      id: 'background',
      label: translate('gallery.videoReview.background'),
      icon: Wallpaper,
      content: backgroundContent,
    },
    {
      id: 'header',
      label: translate('gallery.videoReview.styleHeader'),
      icon: PanelTop,
      content: headerContent,
    },
    {
      id: 'filter',
      label: translate('videoEditor.sidebar.sourceFiltersEnabled'),
      icon: SlidersHorizontal,
      content: filterContent,
    },
    ...(props.transitions
      ? [
          {
            id: 'transitions',
            label: translate('gallery.videoReview.styleTransitions'),
            icon: Blend,
            content: (
              <div data-style-tab="transitions" className="min-w-0">
                <ReviewInspectorColumns>
                  <ReviewSourceStyleTransitionEdge
                    edge="enter"
                    value={props.transitions.enter}
                    disabled={disabled}
                    onChange={(next) => {
                      if (!disabled) props.transitions?.onChange('enter', next);
                    }}
                  />
                  <ReviewSourceStyleTransitionEdge
                    edge="exit"
                    value={props.transitions.exit}
                    disabled={disabled}
                    onChange={(next) => {
                      if (!disabled) props.transitions?.onChange('exit', next);
                    }}
                  />
                </ReviewInspectorColumns>
              </div>
            ),
          },
        ]
      : []),
  ];

  const visible = props.videoOnly
    ? sections.filter((section) => section.id !== 'background')
    : sections;

  if (props.actions !== undefined) {
    return (
      <div
        data-ui="gallery.videoReview.sourceStyleInspector"
        className="flex min-w-0 max-w-full flex-col"
      >
        {props.failed ? (
          <p role="alert">{translate('gallery.videoReview.backgroundImportFailed')}</p>
        ) : null}
        <ReviewInspectorSectionNavigationVariantContext value="track">
          <ReviewInspectorSections sections={[...visible, reviewInspectorActions(props.actions)]} />
        </ReviewInspectorSectionNavigationVariantContext>
      </div>
    );
  }

  const requestedTab = props.tab ?? localTab;
  const currentSection = visible.find((section) => section.id === requestedTab) ?? visible[0]!;
  const activeTab = currentSection.id as ReviewSourceStyleTab;
  const selectTab = (next: string) => {
    if (!isSourceStyleTab(next) || !visible.some((section) => section.id === next)) return;
    if (props.tab === undefined) setLocalTab(next);
    props.onTabChange?.(next);
  };

  return (
    <div
      data-ui="gallery.videoReview.sourceStyleInspector"
      className="flex min-w-0 max-w-full flex-col"
    >
      {props.failed ? (
        <p role="alert">{translate('gallery.videoReview.backgroundImportFailed')}</p>
      ) : null}
      <ReviewInspectorSectionNavigation
        id={id}
        value={activeTab}
        items={visible}
        onChange={selectTab}
        label={translate('videoEditor.sidebar.inspectorGroupStyle')}
        variant="track"
        requireFullTrackLabels
      />
      <div
        key={activeTab}
        role="tabpanel"
        id={`${id}-${activeTab}`}
        aria-labelledby={`${id}-${activeTab}-tab`}
        className="review-inspector-section-body"
      >
        {currentSection.content}
      </div>
    </div>
  );
}
