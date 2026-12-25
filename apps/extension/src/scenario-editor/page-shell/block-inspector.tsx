import { useState } from 'react';
import { WorkspaceInspectorTabs } from '../../ui/workspace-inspector-categories';
import {
  ToggleField,
  SegmentedRow,
  StatusRow,
  SelectField,
} from '../../ui/compact-inspector-controls';
import { GUIDE_LIMITS } from '@sniptale/runtime-contracts/scenario/types/guide';
import type {
  GuideBlock,
  GuideBlockWidth,
  GuideStep,
  GuideTextStyle,
} from '@sniptale/runtime-contracts/scenario/types/guide';
import { RotateCcw, Type, Columns2, AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import { resolveGuideBlockWidth } from '../../features/scenario/project/public';
import type { Translate } from '../../platform/i18n';
import {
  GuideInspectorColumns,
  GuideInspectorGroup,
  GuideInspectorNumber,
  InspectorCategorizedContent,
} from './inspector';
import { ScenarioInspectorActionButton } from './inspector-actions';
import { guideNoteTypes } from './note-block';

/** Selected block controls publish existing typed properties through the canonical updater. */
export function GuideBlockInspector({
  item,
  presentation = 'all',
  block,
  disabled,
  onChange,
  t,
}: {
  item: GuideStep;
  presentation?: 'all' | 'sections';
  block: GuideBlock;
  disabled: boolean;
  onChange: (block: GuideBlock, group?: string | null) => void;
  t: Translate;
}) {
  const [activeSections, setActiveSections] = useState<Partial<Record<GuideBlock['kind'], string>>>(
    {}
  );
  const sections = [
    {
      id: 'placement',
      label: t('scenario.editor.guidePlacementGroup'),
      icon: Columns2,
      content: (
        <GuideBlockPlacement
          item={item}
          block={block}
          disabled={disabled}
          onChange={onChange}
          t={t}
        />
      ),
    },
    ...(block.kind === 'text' || block.kind === 'heading' || block.kind === 'note'
      ? [
          {
            id: 'addText',
            label: t('scenario.editor.guideAddText'),
            icon: Type,
            content: (
              <GuideTextSettings block={block} disabled={disabled} onChange={onChange} t={t} />
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="guide-block-inspector">
      <fieldset className="guide-style-fields" disabled={disabled}>
        {presentation === 'sections' && sections.length > 1 ? (
          <WorkspaceInspectorTabs
            sectionFamily={`guide:${block.kind}`}
            dataUi="scenario-editor.inspector-categories"
            ariaLabel={t('scenario.editor.inspectorShowSections')}
            initialSection={activeSections[block.kind] ?? 'placement'}
            onSectionChange={(section) =>
              setActiveSections((current) => ({ ...current, [block.kind]: section }))
            }
            sections={sections}
            renderSection={(id) => (
              <InspectorCategorizedContent>
                {sections.find((section) => section.id === id)?.content}
              </InspectorCategorizedContent>
            )}
          />
        ) : (
          <GuideInspectorColumns items={sections.map(({ id, content }) => ({ id, content }))} />
        )}
      </fieldset>
    </div>
  );
}

/** Text options preserve other block properties; reset omits optional canonical metadata. */
function GuideTextSettings({
  block,
  disabled,
  onChange,
  t,
}: {
  block: Extract<GuideBlock, { kind: 'text' | 'heading' | 'note' }>;
  disabled: boolean;
  onChange: (block: GuideBlock, group?: string | null) => void;
  t: Translate;
}) {
  const style = block.textStyle ?? { size: 'normal', alignment: 'start' };
  const change = (patch: Partial<GuideTextStyle>) =>
    onChange({ ...block, textStyle: { ...style, ...patch } }, null);
  return (
    <GuideInspectorGroup id="addText" icon={Type} title={t('scenario.editor.guideAddText')}>
      {block.kind === 'note' && (
        <SelectField
          label={t('scenario.editor.guideNoteType')}
          value={block.tone}
          disabled={disabled}
          options={guideNoteTypes.map(({ tone, key }) => ({ value: tone, label: t(key) }))}
          onChange={(tone) => onChange({ ...block, tone }, null)}
        />
      )}
      <SegmentedRow
        label={t('scenario.editor.guideTextSize')}
        columns={3}
        ariaLabel={t('scenario.editor.guideTextSize')}
        value={style.size}
        options={[
          { value: 'small', disabled, label: t('scenario.editor.guideTextSmall') },
          {
            value: 'normal',
            disabled,
            label: t(
              block.kind === 'heading'
                ? 'scenario.editor.guideHeadingMedium'
                : 'scenario.editor.guideTextNormal'
            ),
          },
          { value: 'large', disabled, label: t('scenario.editor.guideTextLarge') },
        ]}
        onChange={(size) => change({ size })}
      />
      <SegmentedRow
        label={t('scenario.editor.guideTextAlignment')}
        columns={3}
        ariaLabel={t('scenario.editor.guideTextAlignment')}
        value={style.alignment}
        options={[
          {
            value: 'start',
            disabled,
            icon: <AlignLeft size={15} aria-hidden="true" />,
            label: t('scenario.editor.guideTextStart'),
          },
          {
            value: 'center',
            disabled,
            icon: <AlignCenter size={15} aria-hidden="true" />,
            label: t('scenario.editor.guideTextCenter'),
          },
          {
            value: 'end',
            disabled,
            icon: <AlignRight size={15} aria-hidden="true" />,
            label: t('scenario.editor.guideTextEnd'),
          },
        ]}
        onChange={(alignment) => change({ alignment })}
      />
      <div className="guide-inspector-reset">
        <ScenarioInspectorActionButton
          type="button"
          title={t('scenario.editor.guideTextReset')}
          disabled={disabled || !block.textStyle}
          onClick={() => {
            const { textStyle, ...rest } = block;
            void textStyle;
            onChange(rest, null);
          }}
        >
          <RotateCcw size={15} aria-hidden="true" />
          {t('scenario.editor.guideTextReset')}
        </ScenarioInspectorActionButton>
      </div>
    </GuideInspectorGroup>
  );
}

/** Shared placement fields publish the same block metadata for text and images. */
export function GuideBlockPlacement<T extends GuideBlock>({
  item,
  block,
  disabled,
  onChange,
  t,
}: {
  item: Pick<GuideStep, 'layout'>;
  block: T;
  disabled: boolean;
  onChange: (block: T, group?: string | null) => void;
  t: Translate;
}) {
  const width = resolveGuideBlockWidth(item.layout, block);
  const presets: Array<{
    value: string;
    width: GuideBlockWidth;
    percent: number;
    disabled: boolean;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      value: 'full',
      width: 'full',
      percent: 100,
      disabled,
      label: t('scenario.editor.guideFullWidth'),
      icon: <span aria-label={t('scenario.editor.guideFullWidth')}>1:1</span>,
    },
    {
      value: 'half',
      width: 'half',
      percent: 50,
      disabled,
      label: t('scenario.editor.guideHalfWidth'),
      icon: <span aria-label={t('scenario.editor.guideHalfWidth')}>1:2</span>,
    },
    {
      value: 'third',
      width: 33,
      percent: 33,
      disabled,
      label: t('scenario.editor.guideThirdWidth'),
      icon: <span aria-label={t('scenario.editor.guideThirdWidth')}>1:3</span>,
    },
    {
      value: 'quarter',
      width: 25,
      percent: 25,
      disabled,
      label: t('scenario.editor.guideQuarterWidth'),
      icon: <span aria-label={t('scenario.editor.guideQuarterWidth')}>1:4</span>,
    },
  ];
  const selected = presets.find((preset) => preset.percent === width)?.value ?? 'custom';
  return (
    <GuideInspectorGroup
      id="placement"
      icon={Columns2}
      title={t('scenario.editor.guidePlacementGroup')}
    >
      <StatusRow label={t('scenario.editor.guideBlockWidth')} value={<output>{width}%</output>} />
      <SegmentedRow
        columns={4}
        ariaLabel={t('scenario.editor.guideBlockWidth')}
        value={selected}
        options={presets}
        onChange={(next) => {
          const preset = presets.find((option) => option.value === next);
          if (preset) onChange({ ...block, width: preset.width }, null);
        }}
      />
      <ToggleField
        presentation="segments"
        label={t('scenario.editor.guideRowStart')}
        value={block.rowStart ?? false}
        disabled={disabled}
        onChange={(rowStart) => onChange({ ...block, rowStart }, null)}
      />
      {(block.kind === 'text' || block.kind === 'heading' || block.kind === 'note') && (
        <GuideBlockHeight
          key={block.id}
          value={block.minHeight ?? 0}
          disabled={disabled}
          onChange={(minHeight) => onChange({ ...block, minHeight }, null)}
          t={t}
        />
      )}
    </GuideInspectorGroup>
  );
}

/** Scrubbing previews locally and publishes one canonical height on release. */
function GuideBlockHeight({
  value,
  disabled,
  onChange,
  t,
}: {
  value: number;
  disabled: boolean;
  onChange: (height: number) => void;
  t: Translate;
}) {
  const commit = (height: number) => {
    const next = Math.round(height);
    if (next !== value) onChange(next);
  };
  return (
    <>
      <GuideInspectorNumber
        label={t('scenario.editor.guideBlockHeight')}
        unit="px"
        value={value}
        min={0}
        max={GUIDE_LIMITS.maxDimension}
        step={1}
        disabled={disabled}
        onChange={commit}
      />
      <div className="guide-inspector-reset">
        <ScenarioInspectorActionButton
          type="button"
          disabled={disabled || !value}
          onClick={() => commit(0)}
        >
          <RotateCcw size={15} aria-hidden="true" />
          {t('scenario.editor.guideAutoHeight')}
        </ScenarioInspectorActionButton>
      </div>
    </>
  );
}
