import { useId, useState } from 'react';
import { PanelTop, SlidersHorizontal, Wallpaper } from 'lucide-react';
import type {
  QuickEditAdvancedState,
  QuickEditBackgroundSettings,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import type { QuickEditBackgroundPatch } from '../../features/video/review/advanced/background';
import { translate } from '../../platform/i18n';
import { SourceImageFilterFields } from '../../ui/source-image-filter-fields';
import { ReviewBackgroundInspector } from './background-inspector';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import { ReviewPresetField } from './preset-drawer';
import { ReviewMediaPresetPreview } from './preset-preview';
import { ReviewWindowHeaderSettings } from './scene-inspector';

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

export type ReviewSourceStyleTab = 'background' | 'header' | 'filter';

type ReviewSourceStyleInspectorProps = {
  /** Controlled active tab; omit to keep tab selection local to this mounted instance. */
  tab?: ReviewSourceStyleTab | undefined;
  defaultTab?: ReviewSourceStyleTab | undefined;
  onTabChange?: ((tab: ReviewSourceStyleTab) => void) | undefined;
  background: QuickEditBackgroundSettings;
  windowHeader: QuickEditWindowHeader | undefined;
  headerIdentity?: string | undefined;
  sourceFilters: QuickEditAdvancedState['sourceFilters'];
  onBackgroundChange(patch: QuickEditBackgroundPatch): void;
  onBackgroundPreview?: ((patch: QuickEditBackgroundPatch | null) => void) | undefined;
  onImportBackgroundImage?: ((file: File, originMediaId?: string) => void) | undefined;
  onWindowHeaderChange?: ((header: QuickEditWindowHeader | undefined) => void) | undefined;
  onSourceFiltersChange?: ((value: QuickEditAdvancedState['sourceFilters']) => void) | undefined;
  disabled?: boolean | undefined;
  pending?: boolean | undefined;
  failed?: boolean | undefined;
};

function isSourceStyleTab(value: string): value is ReviewSourceStyleTab {
  return value === 'background' || value === 'header' || value === 'filter';
}

/** Shared controlled Style inspector for both base Original video settings and a selected Style override. */
export function ReviewSourceStyleInspector(props: ReviewSourceStyleInspectorProps) {
  const id = useId();
  const [localTab, setLocalTab] = useState<ReviewSourceStyleTab>(props.defaultTab ?? 'background');
  const activeTab = props.tab ?? localTab;
  const selectTab = (next: string) => {
    if (!isSourceStyleTab(next)) return;
    if (props.tab === undefined) setLocalTab(next);
    props.onTabChange?.(next);
  };
  const tabs = [
    {
      id: 'background',
      label: translate('gallery.videoReview.background'),
      icon: Wallpaper,
    },
    {
      id: 'header',
      label: translate('gallery.videoReview.styleHeader'),
      icon: PanelTop,
    },
    {
      id: 'filter',
      label: translate('videoEditor.sidebar.sourceFiltersEnabled'),
      icon: SlidersHorizontal,
    },
  ] as const;
  const disabled = Boolean(props.disabled);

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
        items={tabs}
        onChange={selectTab}
        label={translate('videoEditor.sidebar.inspectorGroupStyle')}
      />
      <div
        key={activeTab}
        role="tabpanel"
        id={`${id}-${activeTab}`}
        aria-labelledby={`${id}-${activeTab}-tab`}
        className="review-inspector-section-body"
        data-style-tab={activeTab}
      >
        {activeTab === 'background' ? (
          <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
            <ReviewBackgroundInspector
              background={props.background}
              pending={Boolean(props.pending)}
              onImportImage={(file, originMediaId) => {
                if (!disabled) props.onImportBackgroundImage?.(file, originMediaId);
              }}
              {...(props.onBackgroundPreview
                ? {
                    onPreview: (patch) => {
                      if (patch === null || !disabled) props.onBackgroundPreview?.(patch);
                    },
                  }
                : {})}
              onChange={(patch) => {
                if (!disabled) props.onBackgroundChange(patch);
              }}
            />
          </fieldset>
        ) : activeTab === 'header' ? (
          <fieldset
            disabled={disabled || !props.onWindowHeaderChange}
            className="m-0 min-w-0 border-0 p-0"
          >
            <ReviewWindowHeaderSettings
              identity={props.headerIdentity}
              header={props.windowHeader}
              onChange={(header) => {
                if (!disabled) props.onWindowHeaderChange?.(header);
              }}
            />
          </fieldset>
        ) : (
          <SourceImageFilterFields
            value={props.sourceFilters}
            disabled={disabled || !props.onSourceFiltersChange}
            onChange={(next) => {
              if (!disabled) props.onSourceFiltersChange?.(next);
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
        )}
      </div>
    </div>
  );
}
