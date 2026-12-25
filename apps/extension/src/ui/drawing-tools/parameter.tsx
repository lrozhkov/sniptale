import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import { DRAWING_PARAMETER_LIMITS, type DrawingToolDefaults } from '../../features/drawing/public';
import { translate } from '../../platform/i18n';
import { NumericValueField } from '../compact-inspector-controls/numeric';
import { InspectorSurface } from '../compact-inspector-controls/layout';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { Contrast, Droplet, ALargeSmall } from 'lucide-react';
import './parameter.css';

/** Renders a compact drawing property choice with the current toolbar theme. */
export function QuickOptionButton(props: {
  active: boolean;
  children: ReactNode;
  dataUi: string;
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const scoped = useContext(CommandPressScope);
  return (
    <ContentToolbarButton
      type="button"
      tone={scoped ? 'property' : 'default'}
      active={props.active}
      aria-label={props.label}
      aria-pressed={props.active}
      title={props.label}
      dataUi={props.dataUi}
      className={[
        'aspect-square !h-7 !min-h-7 !w-7 !min-w-7 shrink-0 !p-0',
        scoped ? '!rounded-[4px]' : '!rounded-md',
        !scoped && props.active ? '!text-[var(--sniptale-color-accent-emphasis)]' : '',
      ].join(' ')}
      onClick={props.onClick}
    >
      {props.children}
    </ContentToolbarButton>
  );
}

type Tool = keyof typeof DRAWING_PARAMETER_LIMITS;
type Parameter = Tool | 'opacity';
export const DrawingParameterContext = createContext<{
  defaults: DrawingToolDefaults;
  vertical: boolean;
  setMode: (tool: Tool, patch: { manual: boolean } | { manualOpacity: boolean }) => void;
} | null>(null);

function ParameterIcon({ name }: { name: Parameter }) {
  if (name === 'opacity') return <Contrast size={17} />;
  if (name === 'text') return <ALargeSmall size={18} />;
  if (name === 'blur') return <Droplet size={17} />;
  return (
    <svg viewBox="0 0 18 18" width={18} height={18} fill="currentColor">
      <rect x="2" y="2" width="14" height="1" rx=".5" />
      <rect x="2" y="6" width="14" height="2" rx="1" />
      <rect x="2" y="11" width="14" height="4" rx="2" />
    </svg>
  );
}

export function ParameterSample({
  value,
  children,
}: {
  value: number | string;
  children: ReactNode;
}) {
  return (
    <span aria-hidden className="drawing-parameter-sample">
      <span>{children}</span>
      <span>{value}</span>
    </span>
  );
}

interface ParameterProps {
  name: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  presets: readonly number[];
  children: ReactNode;
}

export function DrawingParameter(props: ParameterProps & { name: Parameter }) {
  const context = useContext(DrawingParameterContext);
  if (!context) return props.children;
  const { defaults, vertical, setMode } = context;
  const { name } = props;
  const percent = name === 'opacity';
  const active = percent ? defaults.marker.manualOpacity === true : defaults[name].manual === true;
  return (
    <ParameterControl
      {...props}
      icon={<ParameterIcon name={name} />}
      vertical={vertical}
      manual={active}
      unit={percent ? '%' : 'px'}
      min={percent ? 0 : 1}
      max={percent ? 100 : DRAWING_PARAMETER_LIMITS[name]}
      modeId={`content.toolbar.drawing-options.${name}.mode`}
      onToggle={() =>
        percent ? setMode('marker', { manualOpacity: !active }) : setMode(name, { manual: !active })
      }
    />
  );
}

export function ParameterControl(
  props: ParameterProps & {
    icon: ReactNode;
    manual: boolean;
    onToggle: () => void;
    modeId: string;
    dataUi?: string;
    vertical?: boolean;
    min: number;
    max: number;
    unit: 'px' | '%';
    onPreview?: (next: number) => void;
    stepperLabels?: { increase: string; decrease: string };
  }
) {
  const { name, vertical = false, manual: active, value, label, unit } = props;
  const action = active
    ? translate('content.toolbar.drawingQuickChoices')
    : translate('content.toolbar.drawingExactValue');
  return (
    <div data-ui={props.dataUi} data-drawing-parameter={name} data-vertical={vertical}>
      <QuickOptionButton
        active={active}
        dataUi={props.modeId}
        label={`${label}: ${value}${unit} · ${action}`}
        onClick={props.onToggle}
      >
        <span aria-hidden className="drawing-mode-icon">
          {!active && !props.presets.includes(value) ? value : props.icon}
        </span>
      </QuickOptionButton>
      {active ? (
        <InspectorSurface className="drawing-parameter-field">
          <NumericValueField
            density="compact"
            label={label}
            min={props.min}
            max={props.max}
            normalizeValue={Math.round}
            precision={0}
            step={1}
            stepperLabels={props.stepperLabels}
            keyboardStep
            enterBehavior="blur"
            unit={vertical ? '' : unit}
            value={value}
            onPreviewValue={
              props.onPreview ??
              (() => {
                /* The stepper owns the draft until release. */
              })
            }
            onCommitValue={props.onChange}
          />
        </InspectorSurface>
      ) : (
        <div className="drawing-parameter-choices">{props.children}</div>
      )}
    </div>
  );
}
