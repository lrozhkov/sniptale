import { InspectorGroupReset } from '../../ui/compact-inspector-controls/disclosure';
import { useContext, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { Check, CopyCheck, Eye, RotateCcw, Scan, X } from 'lucide-react';
import { hasFramingPixels } from '../../features/video/review/montage/framing';
import type {
  ClipFraming,
  ReviewSequence,
  SequenceClip,
  SequenceSource,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { sameReviewValue } from '../../features/video/review/history-value';
import { translate } from '../../platform/i18n';
import {
  CheckboxField,
  NumericRow,
  SegmentedRow,
  SelectField,
} from '../../ui/compact-inspector-controls';
import {
  AnchorGridField,
  ANCHOR_GRID_OPTIONS,
  type AnchorGridValue,
} from '../../ui/compact-inspector-controls/controls';
import {
  ReviewButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTimeLabel,
} from './controls';
import { ReviewInspectorColumns } from './inspector-sections';
import { useSourceNames } from './project-sources';
import { useFramingEditor } from './sequence-framing-overlay';
import { trackName } from './sequence-position';
import { ProjectFramingTransfer, type FramingTransferDraft } from './track-workspace';
import { ReviewSequencePaint, useSequenceLayout } from './use-sequence';
import type { Controls } from './use-sequence-controls';
import { materials } from './use-sequence-selection';

type Member = { track: SequenceTrack; clip: SequenceClip };
type Target = Member & { source: SequenceSource; value: ClipFraming };
type Fit = NonNullable<ClipFraming['fit']> | 'auto';
type Edit = (value: ClipFraming, source: SequenceSource) => ClipFraming;
const full = { x: 0, y: 0, width: 1, height: 1 };
const command = 'review-inspector-parameter-command';

function clipLabel(controls: Controls, { clip, track }: Member) {
  return trackName(controls, track.id) + ' · ' + reviewTimeLabel(clip.start);
}

function targets(sequence: ReviewSequence, members: readonly Member[]): Target[] {
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  return members.map(({ clip, track }) => ({
    clip,
    track,
    source: sources.get(clip.sourceId)!,
    value: clip.framing ?? {},
  }));
}

function applyTo(controls: Controls, items: Target[], edit: Edit, after?: () => void) {
  const changes = items.map(({ clip, value, source }) => {
    const next = edit(value, source);
    return { clipId: clip.id, value: Object.keys(next).length ? next : null };
  });
  controls.apply({ kind: 'clip-framing', changes }, after);
}

function withFit(value: ClipFraming, fit: Fit) {
  const next = { ...value };
  if (fit === 'auto') {
    delete next.fit;
    delete next.basis;
  } else next.fit = fit;
  return next;
}

function fitLabel(fit: Fit) {
  if (fit === 'auto') return translate('gallery.videoReview.sequenceAuto');
  return translate(
    fit === 'contain' ? 'gallery.videoReview.sequenceFit' : 'gallery.videoReview.sequenceFill'
  );
}

function FitRow(props: {
  label: string;
  value: Fit | null;
  autoFit?: Fit | undefined;
  onChange(value: Fit): void;
}) {
  return (
    <SegmentedRow
      label={props.value ? props.label : mixedLabel(props.label)}
      ariaLabel={props.label}
      value={props.value ?? ''}
      options={(['auto', 'contain', 'cover'] as const).map((value) => ({
        value,
        label: fitLabel(value),
        ...(value === 'auto' && props.autoFit
          ? {
              description: translate('gallery.videoReview.framingAutoFit').replace(
                '{fit}',
                fitLabel(props.autoFit)
              ),
            }
          : {}),
      }))}
      onChange={(value) => {
        if (value) props.onChange(value);
      }}
    />
  );
}

function mixedLabel(label: string) {
  return label + ' · ' + translate('gallery.videoReview.framingMixed');
}

function common<T>(items: Target[], read: (item: Target) => T) {
  const first = read(items[0]!);
  return items.every((item) => read(item) === first) ? first : null;
}

function FramingNumber(props: {
  label: string;
  dataUi: string;
  value: number | null;
  min: number;
  max: number;
  unit: 'px' | '%';
  onChange(next: number): void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  return (
    <div data-ui={props.dataUi}>
      <NumericRow
        appearance="plain"
        className="w-full"
        label={props.value === null ? mixedLabel(props.label) : props.label}
        value={preview ?? props.value}
        unit={props.unit}
        min={props.min}
        max={props.max}
        step={1}
        normalizeValue={props.unit === 'px' ? Math.round : undefined}
        precision={props.unit === '%' ? 2 : 0}
        enterBehavior="blur"
        stepperPlacement="sides"
        onPreviewValue={setPreview}
        onCancelValue={() => setPreview(null)}
        onCommitValue={(next) => {
          setPreview(null);
          if (next !== props.value) props.onChange(next);
        }}
      />
    </div>
  );
}

const edges = ['Top', 'Bottom', 'Left', 'Right'] as const;
type Edge = (typeof edges)[number];

function inset({ source, value }: Target, edge: Edge) {
  const crop = value.crop ?? full;
  if (edge === 'Top') return crop.y * source.height;
  if (edge === 'Bottom') return (1 - crop.y - crop.height) * source.height;
  if (edge === 'Left') return crop.x * source.width;
  return (1 - crop.x - crop.width) * source.width;
}

function limit(target: Target, edge: Edge) {
  const opposite = { Top: 'Bottom', Bottom: 'Top', Left: 'Right', Right: 'Left' } as const;
  const length = edge === 'Top' || edge === 'Bottom' ? target.source.height : target.source.width;
  return Math.floor(length - inset(target, opposite[edge]) - 1 + 1e-9);
}

/** Keep the opposite edge at its exact fraction, even after a transfer between resolutions. */
function changeInset(edge: Edge, px: number): Edit {
  return (value, source) => {
    const crop = value.crop ?? full;
    const x = edge === 'Left' ? px / source.width : crop.x;
    const y = edge === 'Top' ? px / source.height : crop.y;
    const width =
      edge === 'Left'
        ? crop.x + crop.width - x
        : edge === 'Right'
          ? 1 - x - px / source.width
          : crop.width;
    const height =
      edge === 'Top'
        ? crop.y + crop.height - y
        : edge === 'Bottom'
          ? 1 - y - px / source.height
          : crop.height;
    const next = { ...value, crop: { x, y, width, height } };
    return sameReviewValue(next.crop, full) ? withoutCrop(next) : next;
  };
}

function withoutCrop(value: ClipFraming) {
  const next = { ...value };
  delete next.crop;
  return next;
}

function aligned(value: ClipFraming, anchor: AnchorGridValue) {
  const crop = value.crop ?? full;
  const atX = anchor.includes('left') ? 0 : anchor.includes('right') ? 1 : 0.5;
  const atY = anchor.includes('top') ? 0 : anchor.includes('bottom') ? 1 : 0.5;
  return { x: crop.x + atX * crop.width, y: crop.y + atY * crop.height, atX, atY };
}

function alignment({ value }: Target) {
  if (value.offsetX || value.offsetY || !value.anchor) return;
  return ANCHOR_GRID_OPTIONS.find(([key]) =>
    sameReviewValue(value.anchor, aligned(value, key))
  )?.[0];
}

function fitArea(value: ClipFraming, fit: Fit) {
  if (fit === 'auto') return withFit(value, fit);
  return value.crop ? { fit, crop: value.crop, basis: value.crop } : { fit };
}

function FramingFit({
  items,
  change,
  autoFit,
}: {
  items: Target[];
  change(edit: Edit): void;
  autoFit?: Fit | undefined;
}) {
  const label = translate('gallery.videoReview.framingFit');
  const first = items[0]!.value;
  if (items.length === 1 && first.crop) {
    return (
      <SelectField<Fit>
        className={reviewSelectFieldClassName}
        label={label}
        value={sameReviewValue(first.crop, first.basis) ? (first.fit ?? 'auto') : 'auto'}
        options={[
          { value: 'auto', label: translate('gallery.videoReview.framingInPlace') },
          { value: 'contain', label: translate('gallery.videoReview.framingFitArea') },
          { value: 'cover', label: translate('gallery.videoReview.framingFillWindow') },
        ]}
        onChange={(fit) => change((value) => fitArea(value, fit))}
      />
    );
  }
  return (
    <FitRow
      label={label}
      autoFit={autoFit}
      value={common<Fit>(items, ({ value }) => value.fit ?? 'auto')}
      onChange={(fit) =>
        change((value) => {
          const next = withFit(value, fit);
          if (items.length === 1) delete next.basis;
          return next;
        })
      }
    />
  );
}

function FramingFields({
  controls,
  items,
  change: commit,
  outside,
  editor,
  editing,
  autoFit,
}: {
  controls: Controls;
  items: Target[];
  change(edit: Edit): void;
  outside?: boolean;
  editor?: ReactNode;
  editing?: boolean;
  autoFit?: Fit | undefined;
}) {
  const anchor = common(items, alignment);
  const alignLabel = translate('gallery.videoReview.framingAlignment');
  const locked = items.find(({ track }) => track.locked);
  const disabled = controls.blocked || controls.timingPending || !!locked;
  const change = (edit: Edit) => {
    if (!disabled) commit(edit);
  };
  const percent = (field: 'scale' | 'offsetX' | 'offsetY') => {
    const key = {
      scale: 'gallery.videoReview.framingScale',
      offsetX: 'gallery.videoReview.framingOffsetX',
      offsetY: 'gallery.videoReview.framingOffsetY',
    } as const;
    return (
      <FramingNumber
        dataUi={key[field]}
        label={translate(key[field])}
        value={common(items, ({ value }) => (value[field] ?? (field === 'scale' ? 1 : 0)) * 100)}
        min={field === 'scale' ? 1 : -2000}
        max={2000}
        unit="%"
        onChange={(next) => change((value) => ({ ...value, [field]: next / 100 }))}
      />
    );
  };
  const inlineReset = !!editor && !editing;
  const reset = (
    <ReviewButton
      {...(!inlineReset ? { leadingIcon: RotateCcw } : {})}
      data-local-space-activation="true"
      className={inlineReset ? reviewIconButtonClassName : command}
      label={translate('gallery.videoReview.framingReset')}
      disabled={!items.some(({ value }) => Object.keys(value).length)}
      onClick={() => change(() => ({}))}
    >
      {inlineReset ? <RotateCcw size={14} aria-hidden /> : undefined}
    </ReviewButton>
  );
  return (
    <div data-ui="gallery.videoReview.clipFraming" className="sniptale-parameter-stack">
      {locked && items.length > 1 && <LockedClip controls={controls} item={locked} />}
      <ReviewInspectorColumns>
        <fieldset disabled={disabled} className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0">
          {inlineReset ? (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-1">
              {editor}
              {reset}
            </div>
          ) : (
            editor
          )}
          <FramingFit items={items} change={change} autoFit={autoFit} />
          {outside && (
            <>
              <p className="review-inspector-notice" role="status">
                {translate('gallery.videoReview.framingOutside')}
              </p>
              <ReviewButton
                leadingIcon={Scan}
                className={command}
                label={translate('gallery.videoReview.framingFitArea')}
                onClick={() => change((value) => fitArea(value, 'contain'))}
              />
            </>
          )}
          {percent('scale')}
          <AnchorGridField
            label={anchor === null ? mixedLabel(alignLabel) : alignLabel}
            value={anchor ?? null}
            dataUi="gallery.videoReview.framingAlignment"
            onChange={(key) =>
              change((value) => ({
                ...value,
                offsetX: 0,
                offsetY: 0,
                anchor: aligned(value, key),
              }))
            }
          />
        </fieldset>
        <div className="sniptale-parameter-stack">
          <fieldset
            disabled={disabled}
            className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
          >
            {percent('offsetX')}
            {percent('offsetY')}
            <div data-ui="gallery.videoReview.framingEdges" className="sniptale-parameter-stack">
              <ReviewDetails
                label={translate('gallery.videoReview.framingEdges')}
                preferenceId="gallery.videoReview.framingEdges"
                level="group"
                actions={
                  <InspectorGroupReset
                    label={translate('gallery.videoReview.framingUncrop')}
                    disabled={disabled || !items.some(({ value }) => value.crop)}
                    onClick={() => change(withoutCrop)}
                  />
                }
              >
                {edges.map((edge) => (
                  <FramingNumber
                    key={edge}
                    label={translate(`gallery.videoReview.framing${edge}`)}
                    dataUi={`gallery.videoReview.framing${edge}`}
                    min={0}
                    max={items.reduce((min, item) => Math.min(min, limit(item, edge)), Infinity)}
                    value={common(items, (item) => Math.round(inset(item, edge)))}
                    unit="px"
                    onChange={(next) => change(changeInset(edge, next))}
                  />
                ))}
              </ReviewDetails>
            </div>
            {!inlineReset && reset}
          </fieldset>
          {!editing && <Transfer controls={controls} samples={items} />}
        </div>
      </ReviewInspectorColumns>
    </div>
  );
}

/** Only an individual timeline selection can enter direct manipulation on the preview. */
export function SequenceClipFraming({ controls, track, clip }: Member & { controls: Controls }) {
  const { editing, value, change, editor, outside, autoFit } = useFramingEditor(
    controls,
    track,
    clip
  );
  const source = controls.sequence.sources.find((item) => item.id === clip.sourceId);
  if (!source) return null;
  return (
    <FramingFields
      controls={controls}
      items={[{ clip, track, source, value }]}
      editor={editor}
      editing={editing}
      outside={outside}
      change={(edit) => change(edit(value, source))}
      autoFit={autoFit}
    />
  );
}

/** Edit each selected clip from its own original framing in a single transaction. */
export function SequenceGroupFraming({
  controls,
  members,
}: {
  controls: Controls;
  members: Member[];
}) {
  const items = targets(controls.sequence, members);
  return (
    <FramingFields
      controls={controls}
      items={items}
      change={(edit) => applyTo(controls, items, edit)}
    />
  );
}

function LockedClip({ controls, item }: { controls: Controls; item: Member }) {
  return (
    <p className="review-inspector-notice">
      {clipLabel(controls, item)} · {translate('gallery.videoReview.trackEditBlocked')}
    </p>
  );
}

/** An explicit fit replaces the composition crop until the user returns this clip to Auto. */
export function ClipFramingOverride({
  controls,
  clip,
}: {
  controls: Controls;
  clip: SequenceClip;
}) {
  return (
    <div className="sniptale-parameter-stack">
      <p className="review-inspector-notice">{translate('gallery.videoReview.framingOverride')}</p>
      <ReviewButton
        leadingIcon={RotateCcw}
        className={command}
        label={translate('gallery.videoReview.framingRestoreAuto')}
        onClick={() => {
          const value = withFit(clip.framing ?? {}, 'auto');
          controls.apply({ kind: 'clip-framing', changes: [{ clipId: clip.id, value }] });
        }}
      />
    </div>
  );
}

type TransferProps = { controls: Controls; samples?: Target[] | undefined };

function Transfer({ controls, samples }: TransferProps) {
  const id = useId();
  const project = useContext(ProjectFramingTransfer);
  const local = useState<FramingTransferDraft>();
  const [draft, setDraft] = samples ? local : (project ?? local);
  const open = draft?.open === true;
  return (
    <>
      <ReviewButton
        leadingIcon={CopyCheck}
        className={command}
        data-ui="gallery.videoReview.framingTransfer"
        aria-expanded={open}
        aria-controls={id}
        label={translate(
          samples ? 'gallery.videoReview.framingTransfer' : 'gallery.videoReview.framingExisting'
        )}
        onClick={() => {
          const initial = controls.focus.group ? 'selection' : 'all';
          setDraft({ open: !open, scope: draft?.scope ?? (samples ? undefined : initial) });
        }}
      />
      <div id={id} hidden={!open}>
        {draft && (
          <TransferScope
            samples={samples}
            controls={controls}
            open={open}
            scope={draft.scope}
            onScope={(scope) => setDraft({ ...draft, scope })}
            close={() => setDraft((current) => (current === draft ? undefined : current))}
          />
        )}
      </div>
    </>
  );
}

function TransferScope({
  controls,
  samples,
  open,
  scope,
  onScope,
  close,
}: TransferProps & {
  open: boolean;
  scope: string | undefined;
  onScope(scope: string): void;
  close(): void;
}) {
  const { sequence, focus } = controls;
  const sourceName = useSourceNames(sequence.sources);
  const [id, setId] = useState(controls.clip?.id);
  const sample = samples?.find(({ clip }) => clip.id === id) ?? samples?.[0];
  const all = materials(sequence);
  const other = all.filter(({ clip }) => clip.id !== sample?.clip.id);
  const options: { value: string; label: string; match(member: Member): boolean }[] = [];
  if (focus.group)
    options.push({
      value: 'selection',
      label: translate('gallery.videoReview.framingSelection'),
      match: ({ clip }: Member) => !!focus.group?.selected.has(clip.id),
    });
  if (sample) {
    options.push(
      {
        value: 'source',
        label: translate('gallery.videoReview.framingSource'),
        match: ({ clip }: Member) => clip.sourceId === sample.clip.sourceId,
      },
      {
        value: 'track',
        label: translate('gallery.videoReview.framingTrack'),
        match: ({ track }: Member) => track.id === sample.track.id,
      }
    );
  } else {
    options.push(
      {
        value: 'all',
        label: translate('gallery.videoReview.framingAll'),
        match: () => true,
      },
      ...sequence.tracks.map((entry) => ({
        value: 'track:' + entry.id,
        label: trackName(controls, entry.id),
        match: ({ track }: Member) => track.id === entry.id,
      })),
      ...sequence.sources.map((entry, index) => ({
        value: 'source:' + entry.id,
        label: sourceName(entry, index),
        match: ({ clip }: Member) => clip.sourceId === entry.id,
      }))
    );
  }
  const choice =
    scope === undefined
      ? (options.find((option) => other.some(option.match)) ?? options[0])
      : options.find((option) => option.value === scope);
  const items = choice ? targets(sequence, other.filter(choice.match)) : [];
  return (
    <div className="sniptale-parameter-stack">
      {sample && samples && samples.length > 1 && (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.framingSample')}
          value={sample.clip.id}
          options={samples.map((member) => ({
            value: member.clip.id,
            label: clipLabel(controls, member),
            description: sourceName(member.source, sequence.sources.indexOf(member.source)),
          }))}
          onChange={setId}
        />
      )}
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.framingTargets')}
        value={choice?.value ?? ''}
        placeholder={translate('shared.ui.selectPlaceholder')}
        options={options}
        onChange={onScope}
      />
      <TransferFields
        key={JSON.stringify([sample?.clip.id, choice?.value, items.map(({ clip }) => clip.id)])}
        controls={controls}
        sample={sample}
        items={items}
        open={open}
        close={close}
      />
    </div>
  );
}

function TransferFields({
  controls,
  sample,
  items,
  open,
  close,
}: {
  controls: Controls;
  sample: Target | undefined;
  items: Target[];
  open: boolean;
  close(): void;
}) {
  const [fit, setFit] = useState(true);
  const [transform, setTransform] = useState(true);
  const [copyCrop, setCopyCrop] = useState<boolean>();
  if (!open) return null;
  const different = sample ? items.filter(({ source }) => source.id !== sample.source.id) : [];
  const crop = copyCrop ?? !different.length;
  const edit = (value: ClipFraming) => {
    if (!sample) return withFit(value, controls.sequence.defaultFit ?? 'auto');
    const from = sample.value;
    const next = { ...value };
    if (fit) {
      delete next.fit;
      delete next.basis;
      if (from.fit) next.fit = from.fit;
      // A fit-only transfer never imports source coordinates from another clip.
      const basis = crop ? from.basis : from.basis && value.crop;
      if (basis) next.basis = basis;
    }
    if (transform) {
      delete next.scale;
      delete next.anchor;
      delete next.offsetX;
      delete next.offsetY;
      if (from.scale) next.scale = from.scale;
      if (from.anchor) next.anchor = from.anchor;
      if (from.offsetX) next.offsetX = from.offsetX;
      if (from.offsetY) next.offsetY = from.offsetY;
    }
    if (crop) {
      delete next.crop;
      if (from.crop) next.crop = from.crop;
    }
    return next;
  };
  const locked = items.find(({ track }) => track.locked);
  const invalid = items.find(({ value, source }) => !hasFramingPixels(edit(value), source));
  const result = new Map<string, string>();
  if (sample?.value.crop && crop) {
    const { width, height } = sample.value.crop;
    for (const { source } of different)
      result.set(
        `${source.width} × ${source.height}`,
        `${Math.round(width * source.width)} × ${Math.round(height * source.height)}`
      );
  }
  return (
    <>
      {sample && (
        <>
          <CheckboxField
            label={translate('gallery.videoReview.framingFit')}
            value={fit}
            onChange={setFit}
          />
          <CheckboxField
            label={translate('gallery.videoReview.framingTransform')}
            value={transform}
            onChange={setTransform}
          />
          <CheckboxField
            label={translate('gallery.videoReview.framingCrop')}
            value={crop}
            onChange={setCopyCrop}
          />
          {[...result].map(([source, size]) => (
            <p key={source} className="review-inspector-notice">
              {translate('gallery.videoReview.framingResult')
                .replace('{source}', source)
                .replace('{size}', size)}
            </p>
          ))}
        </>
      )}
      <p className="review-inspector-notice" role="status">
        {translate('gallery.videoReview.framingCount').replace('{count}', String(items.length))}
      </p>
      {locked && <LockedClip controls={controls} item={locked} />}
      {invalid && (
        <p className="review-inspector-notice" role="alert">
          {translate('gallery.videoReview.framingInvalid').replace(
            '{clip}',
            clipLabel(controls, invalid)
          )}
        </p>
      )}
      <ReviewButton
        leadingIcon={Check}
        className={command}
        data-ui="gallery.videoReview.framingTransferApply"
        label={translate('gallery.videoReview.sourceCropApply')}
        disabled={
          !items.length ||
          !!locked ||
          !!invalid ||
          !(fit || transform || crop) ||
          controls.blocked ||
          controls.timingPending
        }
        onClick={() => applyTo(controls, items, edit, close)}
      />
    </>
  );
}

function CanvasLayout({ controls }: { controls: Controls }) {
  const paint = useContext(ReviewSequencePaint);
  const layout = useSequenceLayout(controls.sequence);
  const [preview, setPreview] = useState<ReviewSequence>();
  const active = !!preview && preview === layout;
  useLayoutEffect(() => {
    if (!active || !preview || !paint) return;
    const draft = { basis: preview, canvasLayout: true as const };
    paint(draft);
    return () => paint((current) => (current === draft ? undefined : current));
  }, [active, preview, paint]);
  if (!paint) return null;
  return (
    <>
      <p className="review-inspector-notice">{translate('gallery.videoReview.framingLegacy')}</p>
      {active ? (
        <div className="flex flex-wrap gap-1">
          <ReviewButton
            leadingIcon={X}
            label={translate('common.actions.cancel')}
            onClick={() => setPreview(undefined)}
          />
          <ReviewButton
            leadingIcon={Check}
            primary
            label={translate('gallery.videoReview.sourceCropApply')}
            disabled={controls.blocked || controls.timingPending}
            onClick={() => controls.apply({ kind: 'canvas-layout', enabled: true })}
          />
        </div>
      ) : (
        <ReviewButton
          leadingIcon={Eye}
          className={command}
          label={translate('gallery.videoReview.framingPreviewLayout')}
          disabled={controls.blocked || controls.timingPending}
          onClick={() => setPreview(layout)}
        />
      )}
    </>
  );
}

/** New clips copy this rule once. Existing clips require a separate explicit edit. */
export function SequenceFramingDefault({
  controls,
  outerCrop,
}: {
  controls: Controls;
  outerCrop: boolean;
}) {
  const { sequence } = controls;
  return (
    <div data-ui="gallery.videoReview.framingDefault" className="sniptale-parameter-stack">
      <fieldset
        className="m-0 min-w-0 border-0 p-0"
        disabled={controls.blocked || controls.timingPending}
      >
        <FitRow
          label={translate('gallery.videoReview.framingDefault')}
          value={sequence.defaultFit ?? 'auto'}
          onChange={(fit) => controls.apply({ kind: 'framing-default', fit })}
        />
      </fieldset>
      <Transfer controls={controls} />
      {!sequence.canvasLayout && !outerCrop && <CanvasLayout controls={controls} />}
      {controls.failed && (
        <p className="review-inspector-notice" role="alert">
          {translate('gallery.videoReview.sequenceClipConflict')}
        </p>
      )}
    </div>
  );
}
