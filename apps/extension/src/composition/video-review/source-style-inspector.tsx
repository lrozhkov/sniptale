import type { BackgroundImageSource } from '../background-resources/picker';
import { useId, useState, type ReactNode } from 'react';
import { Blend, Clock3, PanelTop, SlidersHorizontal, Wallpaper } from 'lucide-react';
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
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import {
  MAX_SOURCE_IMAGE_FILTERS,
  SourceImageFilterFields,
} from '../../ui/source-image-filter-fields';
import { WindowHeaderSettings } from '../../workflows/browser-frame/settings';
import { ReviewBackgroundInspector } from './background-inspector';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewDetails } from './controls';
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

export type ReviewSourceStyleTab = 'background' | 'header' | 'filter' | 'transitions' | 'time';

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
  timing?:
    | {
        start: number;
        end: number;
        binding?: ReactNode | undefined;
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
    value === 'background' ||
    value === 'header' ||
    value === 'filter' ||
    value === 'transitions' ||
    value === 'time'
  );
}

function SourceStyleFamilyModeControl(props: {
  family: QuickEditSourceStyleFamily;
  inherited: boolean;
  disabled: boolean;
  onChange(inherit: boolean): void;
}) {
  return (
    <div className="min-w-0" data-style-family-mode={props.family}>
      <SegmentedRow<'inherit' | 'custom'>
        columns={2}
        ariaLabel={translate('gallery.videoReview.styleFamilyMode')}
        value={props.inherited ? 'inherit' : 'custom'}
        options={[
          {
            value: 'inherit',
            label: translate('gallery.videoReview.styleModeTrackDefault'),
            ...(!props.inherited
              ? { description: translate('gallery.videoReview.styleModeTrackDefaultDescription') }
              : {}),
            disabled: props.disabled,
          },
          {
            value: 'custom',
            label: translate('gallery.videoReview.styleModeCustom'),
            ...(props.inherited
              ? { description: translate('gallery.videoReview.styleModeCustomDescription') }
              : {}),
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
  const [headerGroupOpen, setHeaderGroupOpen] = useState(true);
  const [filterGroupOpen, setFilterGroupOpen] = useState(true);
  const [revealedFilter, setRevealedFilter] = useState<{
    scope: string | undefined;
    id: string;
  } | null>(null);
  const disabled = Boolean(props.disabled);
  const filterCount = props.sourceFilters?.filters.length ?? 0;
  const inheritBackground = Boolean(props.inheritance?.background);
  const inheritHeader = Boolean(props.inheritance?.windowHeader);
  const inheritFilters = Boolean(props.inheritance?.sourceFilters);

  const backgroundDisabled = disabled || inheritBackground;
  const headerDisabled = disabled || inheritHeader || !props.onWindowHeaderChange;
  const filtersDisabled = disabled || inheritFilters || !props.onSourceFiltersChange;
  const headerKey = props.headerIdentity
    ? inheritHeader
      ? `${props.headerIdentity}:inherit`
      : props.headerIdentity
    : undefined;
  const filterScope = props.headerIdentity
    ? inheritFilters
      ? `${props.headerIdentity}:inherit`
      : props.headerIdentity
    : undefined;
  const revealedFilterId =
    revealedFilter && revealedFilter.scope === filterScope ? revealedFilter.id : undefined;

  const backgroundContent = (
    <div data-style-tab="background" className="sniptale-parameter-stack">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="background"
          inherited={inheritBackground}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('background', inherit)}
        />
      ) : null}
      <fieldset
        disabled={backgroundDisabled}
        aria-disabled={backgroundDisabled || undefined}
        className={
          inheritBackground ? 'm-0 min-w-0 border-0 p-0 opacity-75' : 'm-0 min-w-0 border-0 p-0'
        }
      >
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
    <div data-style-tab="header" className="sniptale-parameter-stack">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="windowHeader"
          inherited={inheritHeader}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('windowHeader', inherit)}
        />
      ) : null}
      <div
        aria-disabled={headerDisabled || undefined}
        className={inheritHeader ? 'min-w-0 opacity-75' : 'min-w-0'}
      >
        <InspectorDisclosureView
          dataUi="gallery.videoReview.styleGroup"
          variant="structural"
          label={translate('windowHeader.enabled')}
          open={headerGroupOpen}
          onOpenChange={setHeaderGroupOpen}
          bodyClassName="review-inspector-section-body"
        >
          <section className="sniptale-parameter-stack" data-ui="gallery.videoReview.windowHeader">
            <WindowHeaderSettings
              key={headerKey}
              header={props.windowHeader}
              disabled={headerDisabled}
              onChange={(header) => {
                if (!disabled && !inheritHeader) props.onWindowHeaderChange?.(header);
              }}
              renderGroup={(group, fields) => {
                const header = props.windowHeader;
                if (group !== 'appearance' || !header) return fields;
                return (
                  <>
                    {fields}
                    <SegmentedRow<'auto' | 'original'>
                      columns={2}
                      label={translate('windowHeader.scale')}
                      ariaLabel={translate('windowHeader.scale')}
                      value={header.scaleMode ?? 'auto'}
                      options={[
                        { value: 'auto', label: translate('windowHeader.scaleAuto') },
                        { value: 'original', label: translate('windowHeader.scaleOriginal') },
                      ]}
                      onChange={(scaleMode) => {
                        if (!headerDisabled) props.onWindowHeaderChange?.({ ...header, scaleMode });
                      }}
                    />
                  </>
                );
              }}
            />
          </section>
        </InspectorDisclosureView>
      </div>
    </div>
  );

  const filterContent = (
    <div data-style-tab="filter" className="sniptale-parameter-stack">
      {props.inheritance ? (
        <SourceStyleFamilyModeControl
          family="sourceFilters"
          inherited={inheritFilters}
          disabled={disabled}
          onChange={(inherit) => props.inheritance?.onChange('sourceFilters', inherit)}
        />
      ) : null}
      <div
        aria-disabled={filtersDisabled || undefined}
        className={inheritFilters ? 'min-w-0 opacity-75' : 'min-w-0'}
      >
        <InspectorDisclosureView
          dataUi="gallery.videoReview.styleGroup"
          variant="structural"
          label={translate('videoEditor.sidebar.inspectorGroupCorrection')}
          summary={`${filterCount} / ${MAX_SOURCE_IMAGE_FILTERS}`}
          summaryLayout="inline"
          open={filterGroupOpen}
          onOpenChange={setFilterGroupOpen}
          bodyClassName="review-inspector-section-body"
        >
          <SourceImageFilterFields
            value={props.sourceFilters}
            revealId={revealedFilterId}
            disabled={filtersDisabled}
            onChange={(next) => {
              if (filtersDisabled) return;
              const previousIds = new Set(
                (props.sourceFilters?.filters ?? []).map((entry) => entry.id)
              );
              const added = next?.filters.find((entry) => !previousIds.has(entry.id));
              if (added) setRevealedFilter({ scope: filterScope, id: added.id });
              else if (
                revealedFilterId &&
                !next?.filters.some((entry) => entry.id === revealedFilterId)
              )
                setRevealedFilter(null);
              props.onSourceFiltersChange?.(next);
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
        </InspectorDisclosureView>
      </div>
    </div>
  );

  const timingContent = props.timing ? (
    <div data-style-tab="time" className="sniptale-parameter-stack min-w-0">
      <ReviewDetails
        level="group"
        preferenceId="gallery.videoReview.sourceStyleTiming"
        label={translate('gallery.videoReview.interval')}
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <InspectorParameterRow label={translate('gallery.videoReview.rangeStart')}>
            <output
              aria-label={translate('gallery.videoReview.rangeStart')}
              className={[
                'block w-full whitespace-nowrap text-right text-[13px] font-normal tabular-nums',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
            >
              {formatPreciseTime(props.timing.start)}
            </output>
          </InspectorParameterRow>
          <InspectorParameterRow label={translate('gallery.videoReview.rangeEnd')}>
            <output
              aria-label={translate('gallery.videoReview.rangeEnd')}
              className={[
                'block w-full whitespace-nowrap text-right text-[13px] font-normal tabular-nums',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
            >
              {formatPreciseTime(props.timing.end)}
            </output>
          </InspectorParameterRow>
          {props.timing.binding}
        </div>
      </ReviewDetails>
    </div>
  ) : null;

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
    ...(timingContent
      ? [
          {
            id: 'time',
            label: translate('videoEditor.sidebar.inspectorGroupTiming'),
            icon: Clock3,
            content: timingContent,
            allContent: <div data-section="time">{timingContent}</div>,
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
          <p role="alert" className="review-inspector-notice">
            {translate('gallery.videoReview.backgroundImportFailed')}
          </p>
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
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.backgroundImportFailed')}
        </p>
      ) : null}
      <ReviewInspectorSectionNavigation
        id={id}
        value={activeTab}
        items={visible}
        onChange={selectTab}
        label={translate('videoEditor.sidebar.inspectorGroupStyle')}
        variant={props.videoOnly && visible.length === 2 ? 'segmented' : 'track'}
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
