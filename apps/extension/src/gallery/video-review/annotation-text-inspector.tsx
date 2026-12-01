import { Clapperboard, Copy, Move, Paintbrush, RotateCcw, Trash2, Type } from 'lucide-react';
import { useRef, useSyncExternalStore } from 'react';
import {
  REVIEW_TEXT_DIRECTIONS,
  REVIEW_TEXT_LOOPS,
  REVIEW_TEXT_TRANSITIONS,
  type ReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/types';
import { translate } from '../../platform/i18n';
import { NumericRow, SelectField, TextareaField } from '../../ui/compact-inspector-controls';
import {
  applyReviewTextTemplate,
  captureReviewTextTemplate,
} from '../../features/video/review/annotation-effects/text-templates';
import { ReviewAnnotationTextAppearance } from './annotation-text-appearance';
import { useReviewAnnotationTextTemplates } from './annotation-text-templates';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import {
  convertReviewAnnotationTextAttachment,
  reviewAnnotationTextAttachment,
} from './annotation-effects-geometry';
import { AnnotationNumeric } from './annotation-effects-numeric';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { ReviewPresetField } from './preset-drawer';
import { ReviewTextPresetPreview } from './preset-preview';

type Props = {
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  clip: ReviewAnnotationTextClip;
  history?: Parameters<typeof useReviewAnnotationTextTemplates>[3];
  busy: boolean;
};

const textMotionGroups = {
  none: null,
  fade: 'Blend',
  slide: 'Motion',
  pop: 'Motion',
  zoom: 'Motion',
  bounce: 'Motion',
  wipe: 'Wipe',
  words: 'Text',
  letters: 'Text',
  tracking: 'Text',
  typewriter: 'Text',
  blur: 'Blend',
  cascade: 'Text',
  rise: 'Motion',
  squeeze: 'Motion',
} as const;

export function ReviewAnnotationTextInspector({ editor, clip, history, busy }: Props) {
  const visible = editor.previewLane?.textClips?.find((item) => item.id === clip.id) ?? clip;
  const disabled = busy || editor.pending || editor.placementGestureActive;
  const cancelling = useRef(false);
  const change = (edit: (current: ReviewAnnotationTextClip) => ReviewAnnotationTextClip) =>
    editor.changeText(clip.id, edit);
  const templates = useReviewAnnotationTextTemplates(
    clip,
    disabled,
    (template, onAdmitted) =>
      editor.changeText(
        clip.id,
        (item) => {
          const next = applyReviewTextTemplate(item, template);
          return JSON.stringify(captureReviewTextTemplate(item)) ===
            JSON.stringify(captureReviewTextTemplate(next))
            ? item
            : next;
        },
        onAdmitted
      ),
    history,
    editor.readContentCapture
      ? {
          readCurrent: editor.readContentCapture,
          readPending: editor.readPendingContentCaptures ?? (() => []),
          ...(editor.readContentBaseline ? { readBaseline: editor.readContentBaseline } : {}),
          ...(editor.subscribeContentHistoryTransitions
            ? { subscribeTransitions: editor.subscribeContentHistoryTransitions }
            : {}),
        }
      : undefined
  );
  const phases = [
    { id: 'entrance', label: translate('gallery.videoReview.annotationTextEntrance') },
    { id: 'hold', label: translate('gallery.videoReview.annotationTextHold') },
    { id: 'exit', label: translate('gallery.videoReview.annotationTextExit') },
  ] as const;
  const sections = [
    {
      id: 'text',
      label: translate('gallery.videoReview.annotationText'),
      icon: Type,
      content: (
        <>
          {templates.controls}
          <TextareaField
            clearable={false}
            label={translate('gallery.videoReview.annotationText')}
            disabled={disabled}
            value={visible.text}
            onChange={(text) => {
              if (editor.gestureId === clip.id || editor.beginGesture(clip.id, 'field'))
                editor.previewGesture({ text: text.slice(0, 4096) });
            }}
            onBlur={() => {
              if (!cancelling.current) void editor.commitGesture();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancelling.current = true;
                editor.cancelGesture();
                event.currentTarget.blur();
                cancelling.current = false;
              }
            }}
          />
        </>
      ),
    },
    {
      id: 'placement',
      label: translate('gallery.videoReview.annotationPlacement'),
      icon: Move,
      content: <ReviewAnnotationTextPlacement editor={editor} clip={visible} disabled={disabled} />,
    },
    {
      id: 'appearance',
      label: translate('gallery.videoReview.annotationTextAppearance'),
      icon: Paintbrush,
      content: <ReviewAnnotationTextAppearance clip={clip} disabled={disabled} change={change} />,
    },
    {
      id: 'animation',
      label: translate('gallery.videoReview.annotationTextMotion'),
      icon: Clapperboard,
      content: phases.map((phase) => (
        <fieldset
          key={phase.id}
          aria-label={phase.label}
          className="review-text-motion-phase min-w-0"
        >
          {phase.id === 'hold' ? (
            <ReviewTextLoopFields
              label={phase.label}
              clip={clip}
              disabled={disabled}
              change={change}
            />
          ) : (
            <ReviewTextTransitionFields
              phase={phase.id}
              label={phase.label}
              clip={clip}
              disabled={disabled}
              change={change}
            />
          )}
        </fieldset>
      )),
    },
    reviewInspectorActions(
      <>
        <ReviewButton
          selectionAction="reset"
          label={translate('gallery.videoReview.annotationReset')}
          className={reviewTextButtonClassName}
          disabled={disabled}
          onClick={templates.reset}
        >
          <RotateCcw size={16} aria-hidden="true" />
          <span>{translate('gallery.videoReview.annotationReset')}</span>
        </ReviewButton>
        <ReviewButton
          selectionAction="duplicate"
          label={translate('gallery.videoReview.annotationDuplicate')}
          className={reviewTextButtonClassName}
          disabled={disabled}
          onClick={() => editor.duplicate(clip.id)}
        >
          <Copy size={16} aria-hidden />
          <span>{translate('gallery.videoReview.annotationDuplicate')}</span>
        </ReviewButton>
        <ReviewButton
          selectionAction="delete"
          label={translate('gallery.videoReview.deleteSelected')}
          className={reviewDeleteButtonClassName}
          disabled={disabled}
          onClick={() => editor.remove(clip.id)}
        >
          <Trash2 size={16} aria-hidden />
          <span>{translate('gallery.videoReview.deleteSelected')}</span>
        </ReviewButton>
      </>
    ),
  ];
  return (
    <div data-ui="gallery.videoReview.annotationTextInspector">
      {editor.failure && (
        <div className="review-inspector-notice" role="alert">
          {translate('gallery.videoReview.annotationEditFailed')}
          <ReviewButton
            label={translate('gallery.videoReview.retry')}
            className={reviewTextButtonClassName}
            disabled={editor.pending}
            onClick={editor.retry}
          />
        </div>
      )}
      <ReviewInspectorSections sections={sections} rememberSection={true} />
    </div>
  );
}

function ReviewAnnotationTextPlacement({
  editor,
  clip,
  disabled,
}: Pick<Props, 'editor' | 'clip'> & { disabled: boolean }) {
  const geometry = useSyncExternalStore(editor.geometry.subscribe, editor.geometry.read);
  const attachment = reviewAnnotationTextAttachment(clip);
  const opposite = attachment === 'content' ? 'viewport' : 'content';
  const converted = geometry
    ? convertReviewAnnotationTextAttachment(clip, opposite, geometry)
    : null;
  const place = (patch: Partial<ReviewAnnotationTextClip['transform']>) => ({
    transform: { ...clip.transform, ...patch },
  });
  const placementNumber = (
    key: string,
    label: string,
    value: number,
    patch: (next: number) => { transform: ReviewAnnotationTextClip['transform'] },
    min: number,
    max: number,
    unit: '%' | 'deg'
  ) => (
    <AnnotationNumeric
      editor={editor}
      id={clip.id}
      patch={patch}
      key={key}
      label={label}
      value={value}
      disabled={disabled}
      min={min}
      max={max}
      step={1}
      unit={unit}
      stepperPlacement="sides"
    />
  );
  return (
    <>
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.annotationAttachment')}
        value={attachment}
        disabled={disabled}
        options={[
          {
            value: 'content',
            label: translate('gallery.videoReview.annotationContentAttachment'),
            disabled: attachment !== 'content' && !converted,
          },
          {
            value: 'viewport',
            label: translate('gallery.videoReview.annotationViewportAttachment'),
            disabled: attachment !== 'viewport' && !converted,
          },
        ]}
        onChange={(nextAttachment) => {
          if (!geometry || nextAttachment === attachment) return;
          editor.changeText(clip.id, (current) => {
            const acceptedGeometry = editor.geometry.read();
            if (!acceptedGeometry) return current;
            return (
              convertReviewAnnotationTextAttachment(current, nextAttachment, acceptedGeometry) ??
              current
            );
          });
        }}
      />
      {!converted && (
        <div className="review-inspector-notice" role="status">
          {translate('gallery.videoReview.annotationAttachmentUnavailable')}
        </div>
      )}
      {placementNumber(
        'x',
        translate('gallery.videoReview.annotationX'),
        clip.transform.x * 100,
        (x) => place({ x: x / 100 }),
        -1600,
        1600,
        '%'
      )}
      {placementNumber(
        'y',
        translate('gallery.videoReview.annotationY'),
        clip.transform.y * 100,
        (y) => place({ y: y / 100 }),
        -1600,
        1600,
        '%'
      )}
      {placementNumber(
        'width',
        translate('gallery.videoReview.annotationWidth'),
        clip.transform.width * 100,
        (width) => place({ width: width / 100 }),
        0.01,
        1600,
        '%'
      )}
      {placementNumber(
        'height',
        translate('gallery.videoReview.annotationHeight'),
        clip.transform.height * 100,
        (height) => place({ height: height / 100 }),
        0.01,
        1600,
        '%'
      )}
      {placementNumber(
        'rotation',
        translate('gallery.videoReview.annotationRotation'),
        (clip.transform.rotation * 180) / Math.PI,
        (rotation) => place({ rotation: (rotation * Math.PI) / 180 }),
        -360,
        360,
        'deg'
      )}
    </>
  );
}

type PhaseFields = {
  clip: ReviewAnnotationTextClip;
  disabled: boolean;
  change(edit: (current: ReviewAnnotationTextClip) => ReviewAnnotationTextClip): void;
};

function ReviewTextTransitionFields({
  clip,
  disabled,
  change,
  phase,
  label,
}: PhaseFields & {
  phase: 'entrance' | 'exit';
  label: string;
}) {
  const current = clip[phase];
  const update = (patch: Partial<typeof current>) =>
    change((item) => ({ ...item, [phase]: { ...item[phase], ...patch } }));
  const hasDistance = ['slide', 'bounce', 'tracking', 'blur', 'cascade', 'rise'].includes(
    current.preset
  );
  const hasStagger = ['words', 'letters', 'cascade'].includes(current.preset);
  return (
    <>
      <ReviewPresetField
        label={label}
        disabled={disabled}
        value={current.preset}
        options={REVIEW_TEXT_TRANSITIONS.map((value) => {
          const group = textMotionGroups[value];
          return {
            value,
            label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
            categories: group ? [translate(`gallery.videoReview.presetDrawerGroup${group}`)] : [],
          };
        })}
        onChange={({ value: preset }) => update({ preset })}
        renderPreview={({ value: preset }, playing) => (
          <ReviewTextPresetPreview phase={phase} preset={preset} playing={playing} />
        )}
      />
      {current.preset !== 'none' && (
        <div className="review-annotation-dependent">
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextPhaseTime')}
            disabled={disabled}
            value={current.duration}
            min={0}
            max={30}
            step={0.05}
            precision={2}
            unit="s"
            onPreviewValue={() => undefined}
            onCommitValue={(duration) => update({ duration })}
          />
          {current.preset === 'slide' && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.annotationTextDirection')}
              disabled={disabled}
              value={current.direction}
              options={REVIEW_TEXT_DIRECTIONS.map((value) => ({
                value,
                label: translate(`gallery.videoReview.annotationTextDirection_${value}`),
              }))}
              onChange={(direction) => update({ direction })}
            />
          )}
          {hasDistance && (
            <NumericRow
              appearance="plain"
              label={translate('gallery.videoReview.annotationTextDistance')}
              disabled={disabled}
              value={current.distance * 100}
              min={0}
              max={100}
              step={1}
              unit="%"
              onPreviewValue={() => undefined}
              onCommitValue={(value) => update({ distance: value / 100 })}
            />
          )}
          {hasStagger && (
            <NumericRow
              appearance="plain"
              label={translate('gallery.videoReview.annotationTextStagger')}
              disabled={disabled}
              value={current.stagger * 100}
              min={0}
              max={100}
              step={1}
              unit="%"
              onPreviewValue={() => undefined}
              onCommitValue={(value) => update({ stagger: value / 100 })}
            />
          )}
        </div>
      )}
    </>
  );
}

function ReviewTextLoopFields({
  clip,
  disabled,
  change,
  label,
}: PhaseFields & {
  label: string;
}) {
  const update = (patch: Partial<ReviewAnnotationTextClip['loop']>) =>
    change((item) => ({ ...item, loop: { ...item.loop, ...patch } }));
  return (
    <>
      <ReviewPresetField
        label={label}
        disabled={disabled}
        value={clip.loop.preset}
        options={REVIEW_TEXT_LOOPS.map((value) => ({
          value,
          label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
        }))}
        onChange={({ value: preset }) => update({ preset })}
        renderPreview={({ value: preset }, playing) => (
          <ReviewTextPresetPreview phase="hold" preset={preset} playing={playing} />
        )}
      />
      {clip.loop.preset !== 'none' && (
        <div className="review-annotation-dependent">
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextPeriod')}
            disabled={disabled}
            value={clip.loop.period}
            min={0.1}
            max={30}
            step={0.05}
            precision={2}
            unit="s"
            onPreviewValue={() => undefined}
            onCommitValue={(period) => update({ period })}
          />
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextAmount')}
            disabled={disabled}
            value={clip.loop.amount * 100}
            min={0}
            max={100}
            step={1}
            unit="%"
            onPreviewValue={() => undefined}
            onCommitValue={(value) => update({ amount: value / 100 })}
          />
        </div>
      )}
    </>
  );
}
