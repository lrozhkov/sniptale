import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, DiamondPlus } from 'lucide-react';
import type { Carousel, SequenceComposition } from '../../features/video/review/montage/model';
import { defaultCompositionDuration } from '../../features/video/review/montage/composition';
import { carouselSequence } from '../../features/video/review/montage/carousel';
import { translate } from '../../platform/i18n';
import { SelectField, ToggleField, ToggleGrid } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { ReviewButton, reviewTextButtonClassName, reviewSelectFieldClassName } from './controls';
import { trackName } from './sequence-position';
import type { Controls } from './sequence-controls';

export type SchemePanel = 'order' | 'appearance' | 'spacing' | 'generation';
export type SchemePanels = { active: SchemePanel | null; toggle(panel: SchemePanel): void };

export function SchemeGroup({
  panels,
  id,
  label,
  children,
  action,
  summary,
}: {
  panels: SchemePanels;
  id: SchemePanel;
  label: string;
  children: ReactNode;
  action?: ReactNode;
  summary?: string;
}) {
  const open = panels.active === id;
  return (
    <div className="sniptale-parameter-stack">
      <div className="flex items-center gap-1">
        <ReviewButton
          label={label}
          aria-expanded={open}
          className={reviewTextButtonClassName + ' min-w-0 flex-1 justify-start'}
          onClick={() => panels.toggle(id)}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {label}
          {summary && (
            <span className="ml-auto tabular-nums text-[var(--sniptale-color-text-secondary)]">
              {summary}
            </span>
          )}
        </ReviewButton>
        {action}
      </div>
      {open && children}
    </div>
  );
}

type Props = {
  panels: SchemePanels;
  controls: Controls;
  value: Carousel;
  change(value: Carousel): void;
  disabled: boolean;
};
const button = reviewTextButtonClassName + ' !w-full justify-start';

export function CarouselFields({ controls, value, change, disabled, panels }: Props) {
  const [picked, setPicked] = useState<string>();
  const ordered = picked && value.ids.includes(picked) ? picked : value.centerId;
  const patch = (update: Partial<Carousel>) => change({ ...value, ...update });
  const options = controls.sequence.tracks.map(({ id }) => ({
    value: id,
    label: trackName(controls, id),
  }));
  const spatial = value.mode !== 'strip';
  const extra = translate('gallery.videoReview.carouselExtra');
  const field = (
    key: 'size' | 'spacing' | 'depth' | 'angle' | 'scale' | 'dim' | 'blur' | 'tilt',
    min = 0,
    max = 100,
    unit: '%' | 'px' | 'deg' = '%'
  ) => (
    <NumberRow
      stepperPlacement="sides"
      label={translate(`gallery.videoReview.carousel_${key}`)}
      value={value[key]}
      min={min}
      max={max}
      step={1}
      unit={unit}
      onChange={(next) => patch({ [key]: next })}
    />
  );
  return (
    <fieldset disabled={disabled} className="sniptale-parameter-stack min-w-0">
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.carouselMode')}
        value={value.mode}
        options={(['strip', 'fan', 'orbit'] as const).map((mode) => ({
          value: mode,
          label: translate(`gallery.videoReview.carousel_${mode}`),
        }))}
        onChange={(mode: Carousel['mode']) => patch({ mode })}
      />
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.carouselCenter')}
        value={value.centerId}
        options={options.filter((o) => value.ids.includes(o.value))}
        onChange={(centerId) => patch({ centerId })}
      />
      {value.ids.length > 1 && (
        <>
          {value.ids.length > 4 && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.carouselVisible')}
              options={[3, 5, 7]
                .filter((n) => n <= value.ids.length)
                .map((n) => ({ label: String(n), value: String(n) }))}
              value={String(Math.min(value.visible ?? 5, value.ids.length >= 7 ? 7 : 5))}
              onChange={(next) => patch({ visible: Number(next) })}
            />
          )}
          {field('size', 25)}
          {field('spacing', 0, 200, 'px')}
          {spatial && field('depth')}
          <ToggleGrid
            columns={2}
            ariaLabel={translate('gallery.videoReview.sequenceArrangement')}
            options={[
              {
                label: translate('gallery.videoReview.carouselVertical'),
                active: value.vertical,
                onToggle: () => patch({ vertical: !value.vertical }),
              },
              {
                label: translate('gallery.videoReview.carouselLoop'),
                active: value.loop,
                onToggle: () => patch({ loop: !value.loop }),
              },
            ]}
          />
          {value.loop && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.carouselDirection')}
              value={value.direction}
              options={(['auto', 'forward', 'backward'] as const).map((direction) => ({
                value: direction,
                label: translate(`gallery.videoReview.carousel_${direction}`),
              }))}
              onChange={(direction: Carousel['direction']) => patch({ direction })}
            />
          )}
        </>
      )}
      {options.length > 1 && (
        <SchemeGroup panels={panels} id="order" label={extra} summary={String(value.ids.length)}>
          <SelectField
            className={reviewSelectFieldClassName}
            label={translate('gallery.videoReview.sequenceElement')}
            value={ordered}
            options={value.ids.map((id, i) => ({
              label: i + 1 + ' · ' + trackName(controls, id),
              value: id,
            }))}
            onChange={setPicked}
          />
          {value.ids.length > 1 && (
            <>
              <NumberRow
                label={translate('gallery.videoReview.carouselPlace')}
                min={1}
                max={value.ids.length}
                step={1}
                precision={0}
                value={value.ids.indexOf(ordered) + 1}
                onChange={(position) => {
                  const ids = value.ids.filter((id) => id !== ordered);
                  ids.splice(position - 1, 0, ordered);
                  patch({ ids });
                }}
              />
              <ReviewButton
                className={button}
                label={translate('gallery.videoReview.carouselRemove')}
                onClick={() => {
                  const ids = value.ids.filter((id) => id !== ordered);
                  patch({ ids, centerId: ordered === value.centerId ? ids[0]! : value.centerId });
                }}
              >
                {translate('gallery.videoReview.carouselRemove')}
              </ReviewButton>
            </>
          )}
          {value.ids.length < options.length && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.carouselAdd')}
              value=""
              options={options.filter((o) => !value.ids.includes(o.value))}
              onChange={(id) => {
                setPicked(id);
                patch({ ids: [...value.ids, id] });
              }}
            />
          )}
        </SchemeGroup>
      )}
      {spatial && value.ids.length > 1 && (
        <SchemeGroup
          panels={panels}
          id="appearance"
          label={translate('gallery.videoReview.sequenceVideoStyle')}
        >
          {field('angle', 0, 70, 'deg')}
          {field('scale', 30)}
          {field('dim')}
          {field('blur', 0, 24, 'px')}
          {field('tilt', -30, 30, 'deg')}
        </SchemeGroup>
      )}
    </fieldset>
  );
}

export function CarouselGenerator({
  composition,
  panels,
  index,
  controls,
  disabled,
  save,
  value,
}: Omit<Props, 'change'> & {
  composition: SequenceComposition;
  index: number;
  save(value: SequenceComposition): void;
}) {
  const [interval, setIntervalSeconds] = useState(3);
  const [cycles, setCycles] = useState(1);
  const [transition, setTransition] = useState<number>(defaultCompositionDuration.carousel);
  const [reverse, setReverse] = useState(value.direction === 'backward');
  if (value.ids.length < 2) return null;
  const keys = carouselSequence(
    composition,
    index,
    controls.duration,
    interval,
    cycles,
    transition,
    reverse
  );
  const label = translate('gallery.videoReview.carouselGenerate');
  const header = translate('gallery.videoReview.carouselSequence');
  return (
    <fieldset disabled={disabled} className="sniptale-parameter-stack min-w-0">
      <SchemeGroup panels={panels} id="generation" label={header}>
        <NumberRow
          label={translate('gallery.videoReview.carouselInterval')}
          value={interval}
          min={0.1}
          max={600}
          step={0.1}
          precision={2}
          unit="s"
          onChange={setIntervalSeconds}
        />
        <NumberRow
          label={translate('gallery.videoReview.webcamTransitionDuration')}
          value={Math.min(transition, interval)}
          min={0}
          max={Math.min(60, interval)}
          step={0.05}
          precision={2}
          unit="s"
          onChange={setTransition}
        />
        {value.loop && (
          <NumberRow
            label={translate('gallery.videoReview.carouselCycles')}
            value={cycles}
            min={1}
            max={20}
            step={1}
            precision={0}
            onChange={setCycles}
          />
        )}
        <ToggleField
          presentation="segments"
          label={translate('gallery.videoReview.carouselReverse')}
          value={reverse}
          onChange={setReverse}
        />
        <ReviewButton
          label={label}
          className={button}
          disabled={!keys.length || disabled}
          onClick={() => {
            if (!keys.length || disabled) return;
            const points = [...composition.points];
            points.splice(
              index + 1,
              0,
              ...keys.map((key) => ({ ...key, id: crypto.randomUUID() }))
            );
            save({ ...composition, points });
          }}
        >
          <DiamondPlus size={14} />
          {label} ({keys.length})
        </ReviewButton>
        <div className="text-xs opacity-70">
          {translate(
            keys.length ? 'gallery.videoReview.carouselLimit' : 'gallery.videoReview.carouselEmpty'
          )}
        </div>
      </SchemeGroup>
    </fieldset>
  );
}
