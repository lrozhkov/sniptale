import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { TextField, ToggleField } from '../../../ui/compact-inspector-controls';
import { ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import { translate } from '../../../platform/i18n';
import type {
  StepBadgeAnchor,
  StepBadgeSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { StepBadgeAnchorGrid } from './anchor-grid';
import { StepBadgeAutoFields } from './auto-fields';

export function StepBadgePositionSection(props: {
  embedded?: boolean;
  onAnchorChange: (anchor: StepBadgeAnchor) => void;
  onOffsetToggle: (direction: 'up' | 'down' | 'left' | 'right') => void;
  selectedAnchor: StepBadgeAnchor;
  selectedOffsets: string[];
}) {
  const content = (
    <StepBadgeAnchorGrid
      onAnchorChange={props.onAnchorChange}
      onOffsetToggle={props.onOffsetToggle}
      selectedAnchor={props.selectedAnchor}
      selectedOffsets={props.selectedOffsets}
    />
  );
  if (props.embedded) return content;
  return (
    <ContentPopoverSection
      title={translate('content.stepBadge.positionSection')}
      dataUi="content.step-badge.position-section"
    >
      {content}
    </ContentPopoverSection>
  );
}

function StepBadgeReorderButton(props: {
  direction: 'up' | 'down';
  frameId: string;
  label: string;
  title: string;
  onReorder?: (direction: 'up' | 'down', frameId: string) => void;
}) {
  return (
    <ProductActionButton
      compact
      className="h-7 min-h-[28px] w-7 shrink-0 px-0"
      data-step-badge-reorder={props.direction}
      tone="secondary"
      onClick={(event) => {
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        props.onReorder?.(props.direction, props.frameId);
      }}
      title={props.title}
      onMouseDown={(event) => event.preventDefault()}
    >
      {props.label}
    </ProductActionButton>
  );
}

export function StepBadgeAutoSection(props: {
  embedded?: boolean;
  isAuto: boolean;
  settings: StepBadgeSettings;
  onAlphabetChange: (alphabet: 'cyrillic' | 'latin') => void;
  onAutoModeChange: (auto: boolean) => void;
  onTypeChange: (type: 'number' | 'letter') => void;
}) {
  const content = (
    <>
      <div title={translate('content.stepBadge.autoHint')}>
        <ToggleField
          label={translate('content.stepBadge.autoTitle')}
          value={props.isAuto}
          onChange={props.onAutoModeChange}
        />
      </div>
      {props.isAuto ? (
        <StepBadgeAutoFields
          settings={props.settings}
          onAlphabetChange={props.onAlphabetChange}
          onTypeChange={props.onTypeChange}
        />
      ) : null}
    </>
  );
  if (props.embedded) return content;
  return (
    <ContentPopoverSection dataUi="content.step-badge.auto-section">
      {content}
    </ContentPopoverSection>
  );
}

export function StepBadgeValueSection(props: {
  embedded?: boolean;
  frameId: string;
  isAuto: boolean;
  onValueChange: (value: string) => void;
  value: string;
  onReorder?: (direction: 'up' | 'down', frameId: string) => void;
}) {
  const field = (
    <TextField
      label={translate('content.stepBadge.valueSection')}
      type="text"
      value={props.value}
      disabled={props.isAuto}
      maxLength={2}
      placeholder={props.isAuto ? translate('content.stepBadge.autoPlaceholder') : ''}
      onChange={(event) => props.onValueChange(event.target.value)}
    />
  );
  const content = props.isAuto ? (
    <div className="flex items-center gap-1" data-ui="content.step-badge.reorder-row">
      <StepBadgeReorderButton
        direction="up"
        frameId={props.frameId}
        label="-"
        title={translate('content.stepBadge.moveUp')}
        {...(props.onReorder ? { onReorder: props.onReorder } : {})}
      />
      <div className="min-w-0 flex-1">{field}</div>
      <StepBadgeReorderButton
        direction="down"
        frameId={props.frameId}
        label="+"
        title={translate('content.stepBadge.moveDown')}
        {...(props.onReorder ? { onReorder: props.onReorder } : {})}
      />
    </div>
  ) : (
    field
  );
  return props.embedded ? (
    content
  ) : (
    <ContentPopoverSection dataUi="content.step-badge.value-section">
      {content}
    </ContentPopoverSection>
  );
}
