import { Clapperboard, Copy, Move, Paintbrush, RotateCcw, Trash2, Type } from 'lucide-react';
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { type ReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/types';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import {
  bindReviewGraphic,
  reviewShapeAt,
} from '../../features/video/review/annotation-effects/shape';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import { graphicName } from './graphic-kind';
import { translate } from '../../platform/i18n';
import { SelectField, TextareaField } from '../../ui/compact-inspector-controls';
import {
  applyReviewTextTemplate,
  captureReviewTextTemplate,
} from '../../features/video/review/annotation-effects/text-templates';
import { ReviewAnnotationTextAppearance } from '../../ui/animated-title-appearance';
import { AnimatedTitleMotion } from '../../ui/animated-title-motion';
import { useReviewAnnotationTextTemplates } from './annotation-text-templates';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import {
  convertReviewAnnotationTextAttachment,
  reviewAnnotationTextAttachment,
  reviewTitlePlacement,
} from './annotation-effects-geometry';
import { AnnotationNumeric } from './annotation-effects-numeric';
import {
  ReviewButton,
  ReviewDetails,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';

import { ReviewTextPresetPreview } from './preset-preview';

type Props = {
  trackField?: ReactNode;
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  clip: ReviewAnnotationTextClip;
  history?: Parameters<typeof useReviewAnnotationTextTemplates>[3];
  busy: boolean;
  time?: number;
  segments?: Parameters<typeof reviewShapeAt>[2];
};

export function ReviewAnnotationTextInspector({
  trackField,
  editor,
  clip,
  history,
  busy,
  time = clip.start,
  segments,
}: Props) {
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
  const sections = [
    {
      id: 'text',
      label: translate('gallery.videoReview.annotationText'),
      icon: Type,
      content: (
        <div className="sniptale-inspector-columns">
          <div className="min-w-0">{templates.controls}</div>
          <ReviewDetails
            preferenceId="annotation.text.content"
            label={translate('gallery.videoReview.annotationText')}
            initiallyOpen
          >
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
          </ReviewDetails>
        </div>
      ),
    },
    {
      id: 'appearance',
      label: translate('gallery.videoReview.annotationTextAppearance'),
      icon: Paintbrush,
      content: (
        <ReviewAnnotationTextAppearance
          Details={ReviewDetails}
          selectClassName={reviewSelectFieldClassName}
          dependentClassName="review-annotation-dependent"
          clip={clip}
          disabled={disabled}
          change={change}
        />
      ),
    },
    {
      id: 'placement',
      label: translate('gallery.videoReview.annotationPlacement'),
      icon: Move,
      content: (
        <ReviewAnnotationTextPlacement
          trackField={trackField}
          editor={editor}
          clip={visible}
          time={time}
          segments={segments}
          disabled={disabled}
          binding={
            <InspectorTimingBindingField
              kind="label"
              itemId={visible.id}
              disabled={disabled || !segments?.length || visible.graphicTrack === null}
              value={visible.graphicTrack === null ? 'timeline' : visible.binding}
              onChange={(binding) =>
                change((current) => bindReviewGraphic(current, binding, segments ?? []))
              }
            />
          }
        />
      ),
    },
    {
      id: 'animation',
      label: translate('gallery.videoReview.annotationTextMotion'),
      icon: Clapperboard,
      content: (
        <ReviewDetails
          preferenceId="annotation.text.motion"
          label={translate('gallery.videoReview.annotationTextMotion')}
          initiallyOpen
        >
          <AnimatedTitleMotion
            clip={clip}
            disabled={disabled}
            change={change}
            Preview={ReviewTextPresetPreview}
            phaseClassName="review-text-motion-phase min-w-0"
            selectClassName={reviewSelectFieldClassName}
            dependentClassName="review-annotation-dependent"
          />
        </ReviewDetails>
      ),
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
      <ReviewInspectorSections sectionsOwnDisclosures sections={sections} rememberSection={true} />
    </div>
  );
}

function ReviewAnnotationTextPlacement({
  trackField,
  editor,
  clip: authored,
  time = authored.start,
  segments,
  disabled,
  binding,
}: Pick<Props, 'trackField' | 'editor' | 'clip' | 'time' | 'segments'> & {
  disabled: boolean;
  binding: ReactNode;
}) {
  const geometry = useSyncExternalStore(editor.geometry.subscribe, editor.geometry.read);
  const shapes = editor.previewLane?.shapeClips?.filter(
    (shape) => (shape.graphicTrack === null) === (authored.graphicTrack === null)
  );
  const placed = reviewTitlePlacement(authored, shapes, time, segments, geometry?.viewport);
  const clip = placed ?? authored;
  const active = !!resolveReviewAnnotationTextTime(clip, time, segments);
  const attachment = reviewAnnotationTextAttachment(clip);
  const opposite = attachment === 'content' ? 'viewport' : 'content';
  const converted = geometry
    ? convertReviewAnnotationTextAttachment(clip, opposite, geometry)
    : null;
  const place = (patch: Partial<ReviewAnnotationTextClip['transform']>) => ({
    transform: { ...clip.transform, ...patch },
    ...(clip.parent ? { parent: clip.parent, fontSize: clip.fontSize } : {}),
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
      disabled={disabled || !placed}
      min={min}
      max={max}
      step={1}
      unit={unit}
      stepperPlacement="sides"
    />
  );
  return (
    <div className="sniptale-inspector-columns">
      <ReviewDetails
        preferenceId="annotation.text.attachment"
        label={translate('gallery.videoReview.clipLinks')}
        initiallyOpen
      >
        {trackField}
        {binding}
        <SelectField<string>
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.annotationAttachment')}
          value={clip.parent ? '@' + clip.parent.id : attachment}
          disabled={disabled || (!!clip.parent && (!placed || !active))}
          options={[
            {
              value: 'content',
              label: translate('gallery.videoReview.annotationContentAttachment'),
              disabled: clip.graphicTrack === null || (attachment !== 'content' && !converted),
            },
            {
              value: 'viewport',
              label: translate('gallery.videoReview.annotationViewportAttachment'),
              disabled: attachment !== 'viewport' && !converted,
            },
            ...(shapes ?? []).map((item, index) => ({
              value: '@' + item.id,
              label:
                (item.sourceX === undefined
                  ? graphicName(item.kind)
                  : translate('gallery.videoReview.liftedRegion')) +
                ' ' +
                (index + 1),
              disabled:
                !active ||
                !geometry ||
                !placed ||
                (attachment === 'content' && !converted) ||
                !reviewShapeAt(item, time, segments),
            })),
          ]}
          onChange={(nextAttachment) => {
            editor.changeText(clip.id, (current) => {
              const accepted = editor.geometry.read();
              const sampled = reviewTitlePlacement(
                current,
                shapes,
                time,
                segments,
                accepted?.viewport
              );
              if (!accepted || !sampled) return current;
              if (
                (current.parent || nextAttachment.startsWith('@')) &&
                !resolveReviewAnnotationTextTime(current, time, segments)
              )
                return current;
              const { parent: _, clipToBox: __, ...base } = sampled;
              const next = convertReviewAnnotationTextAttachment(
                base,
                nextAttachment === 'content' ? 'content' : 'viewport',
                accepted
              );
              if (!next) return current;
              if (nextAttachment === 'content') return next;
              if (nextAttachment === 'viewport')
                return current.parent || current.clipToBox ? { ...next, clipToBox: true } : next;
              const item = shapes?.find((c) => '@' + c.id === nextAttachment);
              const frame = item && reviewShapeAt(item, time, segments);
              return item && frame ? { ...next, parent: shapeParent(item.id, frame) } : current;
            });
          }}
        />
        {clip.graphicTrack !== null && !converted && (
          <div className="review-inspector-notice" role="status">
            {translate('gallery.videoReview.annotationAttachmentUnavailable')}
          </div>
        )}
      </ReviewDetails>
      <ReviewDetails
        preferenceId="annotation.text.geometry"
        label={translate('gallery.videoReview.annotationGeometry')}
        initiallyOpen
      >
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
      </ReviewDetails>
    </div>
  );
}
