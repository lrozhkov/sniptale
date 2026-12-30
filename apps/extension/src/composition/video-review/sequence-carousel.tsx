import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import type { Carousel, SequenceComposition } from '../../features/video/review/montage/model';
import { defaultCompositionDuration } from '../../features/video/review/montage/composition';
import { carouselCard, carouselSequence } from '../../features/video/review/montage/carousel';
import { translate } from '../../platform/i18n';
import {
  SegmentedRow,
  SelectField,
  ToggleField,
  ToggleGrid,
} from '../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import { trackName } from './sequence-position';
import type { Controls } from './sequence-controls';
import { useSequenceExecution } from './use-sequence';

type SchemePanel = 'order' | 'appearance';

function SchemeGroup({
  id,
  label,
  children,
  action,
  summary,
}: {
  id: SchemePanel;
  label: string;
  children: ReactNode;
  action?: ReactNode;
  summary?: string;
}) {
  const [open, setOpen] = useInspectorDisclosure('composition.carousel.' + id, false);
  return (
    <InspectorDisclosureView
      dataUi="gallery.videoReview.disclosure"
      variant="structural"
      label={label}
      {...(summary ? { summary, summaryLayout: 'inline' as const } : {})}
      atomicToggle
      actions={action}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="review-inspector-section-body sniptale-parameter-stack"
    >
      {children}
    </InspectorDisclosureView>
  );
}

type Props = {
  controls: Controls;
  value: Carousel;
  change(value: Carousel): void;
  disabled: boolean;
};
const button = reviewTextButtonClassName + ' review-inspector-parameter-command !w-full';
const removeButton = reviewDeleteButtonClassName + ' review-inspector-parameter-command !w-full';

export function CarouselFields({ controls, value, change, disabled }: Props) {
  const canvas = useSequenceExecution()?.canvas ?? controls.sequence.sources[0];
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
      disabled={disabled}
      enterBehavior="blur"
      rangePresentation="field"
      label={translate(`gallery.videoReview.carousel_${key}`)}
      value={value[key]}
      min={min}
      max={max}
      scrubMin={min}
      scrubMax={max}
      step={1}
      unit={unit}
      onChange={(next) => patch({ [key]: next })}
    />
  );
  return (
    <fieldset disabled={disabled} className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0">
      <SegmentedRow
        ariaLabel={translate('gallery.videoReview.carouselMode')}
        label={translate('gallery.videoReview.carouselMode')}
        columns={3}
        showOptionLabels
        value={value.mode}
        options={(['strip', 'fan', 'orbit'] as const).map((mode) => ({
          value: mode,
          label: translate(`gallery.videoReview.carousel_${mode}`),
        }))}
        onChange={(mode: Carousel['mode']) => patch({ mode })}
      />
      {canvas && value.ids.length > 1 && (
        <div
          role="group"
          aria-label={translate('gallery.videoReview.carousel')}
          style={{ aspectRatio: canvas.width / canvas.height }}
          className={[
            'relative mx-auto max-h-36 max-w-full overflow-hidden',
            'rounded-[var(--sniptale-editor-radius,6px)] bg-[var(--sniptale-color-field)]',
          ].join(' ')}
        >
          {value.ids.map((id) => {
            const card = carouselCard(value, id, canvas);
            if (!card || card.effect.opacity < 0.01) return null;
            const { box, effect } = card;
            const centered = id === value.centerId;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={centered}
                onClick={() => patch({ centerId: id })}
                style={{
                  left: box.x * 100 + '%',
                  top: box.y * 100 + '%',
                  width: box.width * 100 + '%',
                  height: box.height * 100 + '%',
                  zIndex: centered ? 2 : 1,
                  opacity: effect.opacity,
                  transform: `perspective(360px) rotateY(${effect.y}deg) rotateX(${effect.x}deg)`,
                  filter: `brightness(${1 - effect.dim / 160}) blur(${effect.blur / 8}px)`,
                }}
                className={[
                  'absolute grid cursor-pointer place-items-center overflow-hidden',
                  'rounded-[var(--sniptale-editor-radius,6px)] border px-1 text-[11px]',
                  'font-medium transition-[left,top,width,height,transform,filter] duration-150',
                  ...(centered
                    ? [
                        'border-[var(--sniptale-color-accent)]',
                        'bg-[var(--sniptale-color-surface-panel)]',
                        'text-[var(--sniptale-color-accent)]',
                      ]
                    : [
                        'border-[var(--sniptale-color-border-soft)]',
                        'bg-[var(--sniptale-color-surface-hover)]',
                        'text-[var(--sniptale-color-text-secondary)]',
                        'hover:text-[var(--sniptale-color-text-primary)]',
                      ]),
                ].join(' ')}
              >
                <span className="max-w-full truncate">{trackName(controls, id)}</span>
              </button>
            );
          })}
        </div>
      )}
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
            <SegmentedRow
              ariaLabel={translate('gallery.videoReview.carouselVisible')}
              label={translate('gallery.videoReview.carouselVisible')}
              columns={value.ids.length >= 7 ? 3 : 2}
              showOptionLabels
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
        <SchemeGroup id="order" label={extra} summary={String(value.ids.length)}>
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
                disabled={disabled}
                enterBehavior="blur"
                stepperPlacement="sides"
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
                leadingIcon={Trash2}
                className={removeButton}
                label={translate('gallery.videoReview.carouselRemove')}
                onClick={() => {
                  const ids = value.ids.filter((id) => id !== ordered);
                  patch({ ids, centerId: ordered === value.centerId ? ids[0]! : value.centerId });
                }}
              />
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
        <SchemeGroup id="appearance" label={translate('gallery.videoReview.sequenceVideoStyle')}>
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
  const [open, setOpen] = useInspectorDisclosure('gallery.videoReview.carouselSequence', false);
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
    <fieldset disabled={disabled} className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0">
      <InspectorDisclosureView
        dataUi="gallery.videoReview.disclosure"
        variant="structural"
        label={header}
        summary={String(keys.length)}
        summaryLayout="inline"
        atomicToggle
        open={open}
        onOpenChange={setOpen}
        bodyClassName="review-inspector-section-body sniptale-parameter-stack"
      >
        <NumberRow
          disabled={disabled}
          enterBehavior="blur"
          stepperPlacement="sides"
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
          disabled={disabled}
          enterBehavior="blur"
          stepperPlacement="sides"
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
            disabled={disabled}
            enterBehavior="blur"
            stepperPlacement="sides"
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
          <InspectorAddIcon keyframe />
          {label} ({keys.length})
        </ReviewButton>
        <p role="status" className="review-inspector-notice">
          {translate(
            keys.length ? 'gallery.videoReview.carouselLimit' : 'gallery.videoReview.carouselEmpty'
          )}
        </p>
      </InspectorDisclosureView>
    </fieldset>
  );
}
