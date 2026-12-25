import { useGuideImageFraming } from './image-framing-session';
import { GuideImageOverview } from './image-overview';
import { GuideBlockPlacement } from './block-inspector';
import { Fragment, useState, type ReactNode } from 'react';
import { WorkspaceInspectorTabs } from '../../ui/workspace-inspector-categories';
import { ScenarioInspectorActionButton } from './inspector-actions';
import { handleInspectorBackKey } from './panel-header';
import { useGuideResourceRequest } from './resource-drawer';
import { GuideHtmlImageFields } from './html-image-fields';
import { DEFAULT_HTML_IMAGES } from './html-image-settings';
import {
  ToggleField,
  TextField,
  SegmentedRow,
  StatusRow,
} from '../../ui/compact-inspector-controls';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Columns2,
  MousePointer2,
  Focus,
  Images,
  RotateCcw,
  ScanLine,
  Text,
  Pencil,
  ImageUp,
} from 'lucide-react';
import { useImageDimensions } from './image-dimensions';
import { useGuideImageBounds } from './layout-assistance';
import {
  GUIDE_LIMITS,
  type GuideImageBlock,
  type GuideHtmlImageSettings,
} from '@sniptale/runtime-contracts/scenario/types/guide';
import type { Translate } from '../../platform/i18n';
import {
  GuideInspectorColumns,
  GuideInspectorGroup,
  GuideInspectorNumber,
  InspectorCategorizedContent,
} from './inspector';
import { changeGuideImageGeometry, constrainGuideImage } from './image-geometry';

/** Framing fields belong to the selected image in the existing right inspector. */
export function GuideImageControls(props: Parameters<typeof GuideImageControlsView>[0]) {
  const framing = useGuideImageFraming();
  const session = framing?.block.id === props.block.id ? framing : null;
  return (
    <GuideImageControlsView
      {...props}
      block={session?.display ?? props.block}
      onChange={session?.change ?? props.onChange}
      framing={!!session}
    />
  );
}

function GuideImageControlsView({
  block,
  framing = false,
  presentation = 'all',
  layout = 'stacked',
  htmlDefaults,
  disabled,
  onChange,
  onEscape,
  onEdit,
  onStartFraming,
  stepId,
  t,
  url,
}: {
  block: GuideImageBlock;
  framing?: boolean;
  presentation?: 'all' | 'sections';
  layout?: import('@sniptale/runtime-contracts/scenario/types/guide').GuideStep['layout'];
  htmlDefaults?: GuideHtmlImageSettings | undefined;
  url: string | null | undefined;
  disabled: boolean;
  onChange: (block: GuideImageBlock, group?: string | null) => void;
  onEscape: () => void;
  onEdit?: () => void;
  onStartFraming?: () => void;
  stepId?: string;
  t: Translate;
}) {
  const dimensions = useImageDimensions(url);
  const { cropBounds } = useGuideImageBounds(block);
  const geometryDisabled = disabled || (cropBounds && !dimensions);
  const constrain = (next: GuideImageBlock) =>
    cropBounds && dimensions ? constrainGuideImage(next, dimensions) : next;
  const geometry = (
    change: Parameters<typeof changeGuideImageGeometry>[1],
    group: string | null = null
  ) => onChange(constrain(changeGuideImageGeometry(block, change)), group);
  const resetButton = (
    <ContentToolbarButton
      type="button"
      title={t('scenario.editor.guideImageReset')}
      aria-label={t('scenario.editor.guideImageReset')}
      disabled={geometryDisabled || !dimensions}
      onClick={() => {
        if (dimensions) geometry({ kind: 'reset', ...dimensions });
      }}
    >
      <RotateCcw size={15} aria-hidden="true" />
    </ContentToolbarButton>
  );
  const geometryControls = framing ? (
    <div className="guide-image-reset-actions">
      <ContentToolbarButton
        type="button"
        title={t('scenario.editor.guideImageCenter')}
        aria-label={t('scenario.editor.guideImageCenter')}
        disabled={geometryDisabled}
        onClick={() => geometry({ kind: 'pan', x: 0, y: 0 })}
      >
        <Focus size={15} aria-hidden="true" />
      </ContentToolbarButton>
      {resetButton}
    </div>
  ) : (
    resetButton
  );
  const [activeSection, setActiveSection] = useState('placement');
  const sections = guideImageSections(
    { block, framing, layout, htmlDefaults, disabled, onChange, t },
    <GuideImageGeometryFields
      controls={geometryControls}
      framing={framing}
      onStartFraming={onStartFraming}
      startDisabled={disabled || !url}
      overview={
        framing && (
          <GuideImageOverview
            block={block}
            url={url}
            dimensions={dimensions}
            disabled={geometryDisabled}
            onChange={(next) => onChange(constrain(next), null)}
            t={t}
          />
        )
      }
      block={block}
      geometryDisabled={geometryDisabled}
      geometry={geometry}
      t={t}
    />
  );
  return (
    <div
      className="guide-image-inspector"
      onKeyDown={(event) => handleInspectorBackKey(event, onEscape)}
    >
      <fieldset className="guide-image-controls" disabled={disabled}>
        <legend className="sr-only">{t('scenario.editor.guideEditImageFrame')}</legend>
        {framing ? (
          sections.map(({ id, content }) => <Fragment key={id}>{content}</Fragment>)
        ) : presentation === 'all' ? (
          <GuideInspectorColumns
            items={sections.map(({ id, content }) => ({ id, content }))}
            secondColumnFrom="description"
          />
        ) : (
          <WorkspaceInspectorTabs
            sectionFamily="guide:image"
            dataUi="scenario-editor.inspector-categories"
            ariaLabel={t('scenario.editor.inspectorShowSections')}
            initialSection={activeSection}
            onSectionChange={setActiveSection}
            sections={sections}
            renderSectionHeadingControl={(id) => (id === 'framing' ? geometryControls : null)}
            renderSection={(id) => (
              <InspectorCategorizedContent>
                {sections.find((section) => section.id === id)?.content}
              </InspectorCategorizedContent>
            )}
          />
        )}
        {!framing && (
          <GuideImageActions
            block={block}
            stepId={stepId}
            url={url}
            disabled={disabled}
            onEdit={onEdit}
            t={t}
          />
        )}
      </fieldset>
    </div>
  );
}

/** Both presentations consume the same ordered inventory of available image settings. */
function guideImageSections(
  {
    block,
    framing,
    layout = 'stacked',
    htmlDefaults,
    disabled,
    onChange,
    t,
  }: Pick<
    Parameters<typeof GuideImageControlsView>[0],
    'block' | 'framing' | 'layout' | 'htmlDefaults' | 'disabled' | 'onChange' | 't'
  >,
  geometryContent: ReactNode
) {
  return [
    ...(!framing
      ? [
          {
            id: 'placement',
            label: t('scenario.editor.guidePlacementGroup'),
            icon: Columns2,
            content: (
              <GuideBlockPlacement
                item={{ layout }}
                block={block}
                disabled={disabled}
                onChange={onChange}
                t={t}
              />
            ),
          },
        ]
      : []),
    {
      id: 'framing',
      label: t('scenario.editor.guideFramingGroup'),
      icon: ScanLine,
      content: geometryContent,
    },
    ...(!framing
      ? [
          {
            id: 'description',
            label: t('scenario.editor.guideDescriptionGroup'),
            icon: Text,
            content: (
              <GuideImageDescriptionFields
                block={block}
                disabled={disabled}
                onChange={onChange}
                t={t}
              />
            ),
          },
          ...(block.source.kind === 'video-frame' && block.source.action
            ? [
                {
                  id: 'videoActionContext',
                  label: t('scenario.editor.guideVideoActionContext'),
                  icon: MousePointer2,
                  content: <ImageActionContext source={block.source} t={t} />,
                },
              ]
            : []),
          {
            id: 'htmlImages',
            label: t('scenario.editor.htmlImages'),
            icon: Images,
            content: (
              <ImageHtmlSettings
                block={block}
                htmlDefaults={htmlDefaults}
                disabled={disabled}
                onChange={onChange}
                t={t}
              />
            ),
          },
        ]
      : []),
  ];
}

/** Geometry settings work against either the active draft or the selected saved image. */
function GuideImageGeometryFields({
  controls,
  framing,
  onStartFraming,
  startDisabled,
  overview,
  block,
  geometryDisabled,
  geometry,
  t,
}: {
  controls: ReactNode;
  framing: boolean;
  onStartFraming: (() => void) | undefined;
  startDisabled: boolean;
  overview: ReactNode;
  block: GuideImageBlock;
  geometryDisabled: boolean;
  geometry: (change: Parameters<typeof changeGuideImageGeometry>[1], group?: string | null) => void;
  t: Translate;
}) {
  return (
    <GuideInspectorGroup
      id="framing"
      action={controls}
      icon={ScanLine}
      title={t('scenario.editor.guideFramingGroup')}
      collapsible={!framing}
    >
      {!framing && (
        <ScenarioInspectorActionButton
          type="button"
          disabled={startDisabled || !onStartFraming}
          onClick={onStartFraming}
        >
          {t('scenario.editor.guideEditImageFrame')}
        </ScenarioInspectorActionButton>
      )}
      {framing && (
        <>
          <fieldset className="contents" disabled={geometryDisabled}>
            <SegmentedRow
              label={t('scenario.editor.guideImageFit')}
              value={block.fit}
              ariaLabel={t('scenario.editor.guideImageFit')}
              options={[
                { value: 'contain', label: t('scenario.editor.guideImageContain') },
                { value: 'cover', label: t('scenario.editor.guideImageCover') },
              ]}
              onChange={(fit) => geometry({ kind: 'fit', fit })}
            />
          </fieldset>
          {overview}
          <GuideImageRangeField
            label={t('scenario.editor.guideImageZoom')}
            unit="%"
            min={10}
            max={10000}
            sliderMax={400}
            step={10}
            disabled={geometryDisabled}
            value={Math.round(block.contentTransform.scale * 100)}
            onChange={(value) =>
              geometry({ kind: 'zoom', scale: value / 100 }, `image-zoom:${block.id}`)
            }
          />
        </>
      )}
      {(['width', 'height'] as const).map((dimension) => (
        <GuideImageRangeField
          key={dimension}
          label={t(
            dimension === 'width'
              ? 'scenario.editor.guideImageWidth'
              : 'scenario.editor.guideImageHeight'
          )}
          unit="px"
          min={1}
          max={GUIDE_LIMITS.maxDimension}
          disabled={geometryDisabled}
          value={Math.round(block.frame[dimension])}
          onChange={(value) =>
            geometry(
              { kind: 'frame', ...block.frame, [dimension]: value },
              `image-${dimension}:${block.id}`
            )
          }
        />
      ))}
    </GuideInspectorGroup>
  );
}

function GuideImageDescriptionFields({
  block,
  disabled,
  onChange,
  t,
}: Pick<Parameters<typeof GuideImageControls>[0], 'block' | 'disabled' | 'onChange' | 't'>) {
  return (
    <GuideInspectorGroup
      id="description"
      icon={Text}
      title={t('scenario.editor.guideDescriptionGroup')}
    >
      {(['caption', 'alt'] as const).map((field) => {
        const label = t(
          field === 'caption'
            ? 'scenario.editor.guideImageCaption'
            : 'scenario.editor.guideImageAlt'
        );
        return (
          <Fragment key={field}>
            <div className="guide-image-description">
              <TextField
                label={label}
                value={block[field]}
                maxLength={GUIDE_LIMITS.maxTextLength}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...block, [field]: event.target.value }, `image-${field}:${block.id}`)
                }
              />
              {field === 'alt' && <small>{t('scenario.editor.guideImageAltHint')}</small>}
            </div>
            {field === 'caption' && (
              <GuideImageCaptionAlignment
                block={block}
                disabled={disabled}
                onChange={onChange}
                t={t}
              />
            )}
          </Fragment>
        );
      })}
    </GuideInspectorGroup>
  );
}

function GuideImageCaptionAlignment({
  block,
  disabled,
  onChange,
  t,
}: Pick<Parameters<typeof GuideImageControls>[0], 'block' | 'disabled' | 'onChange' | 't'>) {
  return (
    <SegmentedRow
      label={t('scenario.editor.guideCaptionAlignment')}
      columns={3}
      ariaLabel={t('scenario.editor.guideCaptionAlignment')}
      value={block.captionAlignment ?? 'center'}
      options={(
        [
          ['start', AlignLeft, 'scenario.editor.guideTextStart'],
          ['center', AlignCenter, 'scenario.editor.guideTextCenter'],
          ['end', AlignRight, 'scenario.editor.guideTextEnd'],
        ] as const
      ).map(([value, Icon, label]) => ({
        value,
        disabled,
        icon: <Icon size={15} aria-hidden="true" />,
        label: t(label),
      }))}
      onChange={(captionAlignment) => onChange({ ...block, captionAlignment }, null)}
    />
  );
}

function GuideImageRangeField({
  label,
  unit,
  min,
  max,
  sliderMax,
  step = 1,
  value,
  disabled,
  onChange,
}: {
  label: string;
  unit: 'px' | '%';
  min: number;
  max: number;
  sliderMax?: number;
  step?: number;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <GuideInspectorNumber
      label={label}
      unit={unit}
      min={min}
      max={max}
      step={step}
      {...(sliderMax === undefined ? {} : { scrub: { min, max: sliderMax, step } })}
      disabled={disabled}
      value={value}
      onChange={onChange}
    />
  );
}

function ImageHtmlSettings({
  block,
  htmlDefaults,
  disabled,
  onChange,
  t,
}: Pick<
  Parameters<typeof GuideImageControls>[0],
  'block' | 'htmlDefaults' | 'disabled' | 'onChange' | 't'
>) {
  return (
    <GuideInspectorGroup id="htmlImages" icon={Images} title={t('scenario.editor.htmlImages')}>
      <div className="guide-html-switch">
        <ToggleField
          presentation="segments"
          label={t('scenario.editor.htmlInherit')}
          disabled={disabled}
          value={Boolean(block.htmlExport)}
          choiceLabels={[t('scenario.editor.fromDocument'), t('scenario.editor.customSettings')]}
          onChange={(custom) =>
            onChange(
              {
                ...block,
                htmlExport: custom ? { ...(htmlDefaults ?? DEFAULT_HTML_IMAGES) } : undefined,
              },
              null
            )
          }
        />
      </div>
      <GuideHtmlImageFields
        value={block.htmlExport ?? htmlDefaults ?? DEFAULT_HTML_IMAGES}
        disabled={disabled || !block.htmlExport}
        onChange={(patch) =>
          onChange(
            {
              ...block,
              htmlExport: {
                ...(block.htmlExport ?? htmlDefaults ?? DEFAULT_HTML_IMAGES),
                ...patch,
              },
            },
            null
          )
        }
        t={t}
      />
    </GuideInspectorGroup>
  );
}

/** Read-only provenance is independent from editable framing settings. */
function ImageActionContext({ source, t }: { source: GuideImageBlock['source']; t: Translate }) {
  if (source.kind !== 'video-frame' || !source.action) return null;
  const action = source.action;
  return (
    <GuideInspectorGroup
      id="videoActionContext"
      icon={MousePointer2}
      title={t('scenario.editor.guideVideoActionContext')}
    >
      <StatusRow
        label={t('scenario.editor.guideVideoActionKind')}
        value={t(
          action.kind === 'KEY'
            ? 'scenario.editor.guideVideoKey'
            : 'scenario.editor.guideVideoClick'
        )}
      />
      <StatusRow
        label={t('scenario.editor.guideVideoPosition')}
        value={t('scenario.editor.guideVideoActionTime').replace(
          '{seconds}',
          action.time.toFixed(2)
        )}
      />
      <StatusRow label={t('scenario.editor.guideVideoActionLabel')} value={action.label} />
      {action.target && (
        <StatusRow
          label={t('scenario.editor.guideVideoActionTarget')}
          value={[action.target.name, action.target.tag, action.target.role]
            .filter(Boolean)
            .join(' · ')}
        />
      )}
      {action.point && (
        <StatusRow
          label={t('scenario.editor.guideVideoActionPointLabel')}
          value={`${Math.round(action.point.x * 100)}% × ${Math.round(action.point.y * 100)}%`}
        />
      )}
    </GuideInspectorGroup>
  );
}

/** Image acquisition actions keep drawer navigation separate from geometry editing. */
function GuideImageActions({
  block,
  stepId,
  url,
  disabled,
  onEdit,
  t,
}: {
  block: GuideImageBlock;
  stepId: string | undefined;
  url: string | null | undefined;
  disabled: boolean;
  onEdit: (() => void) | undefined;
  t: Translate;
}) {
  const requestResource = useGuideResourceRequest();
  if (!onEdit && !stepId) return null;
  return (
    <div className="guide-inspector-bulk mt-2">
      {onEdit && (
        <ScenarioInspectorActionButton
          type="button"
          data-inspector-edit-image={block.id}
          disabled={disabled || !url}
          onClick={onEdit}
        >
          <Pencil size={15} aria-hidden="true" />
          {t('scenario.editor.guideEditImage')}
        </ScenarioInspectorActionButton>
      )}
      {stepId && (
        <ScenarioInspectorActionButton
          type="button"
          disabled={disabled || !requestResource}
          aria-controls="guide-resource-drawer"
          onClick={() => requestResource?.({ kind: 'replace-image', stepId, blockId: block.id })}
        >
          <ImageUp size={15} aria-hidden="true" />
          {t('scenario.editor.guideReplaceImage')}
        </ScenarioInspectorActionButton>
      )}
    </div>
  );
}
