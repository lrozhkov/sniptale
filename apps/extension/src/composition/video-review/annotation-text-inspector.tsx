import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import { graphicSourceChoices, LayerStyleFields } from './layer-style';
import { Clapperboard, Copy, Move, Paintbrush, RotateCcw, Trash2, Type } from 'lucide-react';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { type ReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/types';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import { reviewTextPreferredFont } from '../../features/video/composition/draw/annotation-text-fonts';
import { translate } from '../../platform/i18n';
import { CompactTextarea, SelectField } from '../../ui/compact-inspector-controls';
import {
  applyReviewTextTemplate,
  reviewBuiltinTextTemplates,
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
  ReviewGraphicVisibilityAction,
  ReviewDetails,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import {
  ReviewInspectorColumn,
  ReviewInspectorColumns,
  ReviewInspectorSections,
  reviewInspectorActions,
  useAllInspectorSections,
} from './inspector-sections';
import { ReviewGraphicBindingField } from './inspector-timing-binding-field';

import { ReviewTextPresetPreview } from './preset-preview';

type MotionPhase = Parameters<typeof ReviewTextPresetPreview>[0]['phase'];

type Props = {
  headerTemplates?: boolean;
  trackField?: ReactNode;
  alignment?: ReactNode;
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  clip: ReviewAnnotationTextClip;
  history?: Parameters<typeof useReviewAnnotationTextTemplates>[3];
  busy: boolean;
  time?: number;
  segments?: Parameters<typeof reviewShapeAt>[2];
};

export function ReviewAnnotationTextInspector(props: Props) {
  if (!props.headerTemplates) return <InlineTextProperties {...props} />;
  return (
    <TextProperties
      key={props.clip.id}
      {...props}
      templates={{
        controls: null,
        reset: () =>
          props.editor.changeText(props.clip.id, (item) => {
            const clean = reviewBuiltinTextTemplates.clean;
            return JSON.stringify(captureReviewTextTemplate(item)) === JSON.stringify(clean)
              ? item
              : applyReviewTextTemplate(item, clean);
          }),
      }}
    />
  );
}

function InlineTextProperties(props: Props) {
  const { editor, clip, busy, history } = props;
  const disabled = busy || editor.pending || editor.placementGestureActive;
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
  return <TextProperties key={clip.id} {...props} templates={templates} />;
}

function TextProperties({
  trackField,
  alignment,
  editor,
  clip,
  templates,
  busy,
  time = clip.start,
  segments,
}: Props & { templates: { controls: ReactNode; reset(): void } }) {
  const visible = editor.previewLane?.textClips?.find((item) => item.id === clip.id) ?? clip;
  const appearance = visible.appearance ?? legacyReviewTextAppearance;
  const disabled = busy || editor.pending || editor.placementGestureActive;
  const combined = useAllInspectorSections();
  const [phase, setPhase] = useState<MotionPhase>('entrance');
  const cancelling = useRef(false);
  const change = (edit: (current: ReviewAnnotationTextClip) => ReviewAnnotationTextClip) =>
    editor.changeText(clip.id, edit);
  const sections = [
    {
      id: 'text',
      label: translate('gallery.videoReview.annotationText'),
      icon: Type,
      content: (
        <div className="sniptale-inspector-columns">
          <ReviewDetails
            preferenceId="annotation.text.content"
            label={translate('gallery.videoReview.annotationText')}
            initiallyOpen
          >
            <div className="sniptale-text-value" data-multiline="true" data-framed>
              <CompactTextarea
                className="sniptale-parameter-textarea"
                aria-label={translate('gallery.videoReview.annotationText')}
                disabled={disabled}
                value={visible.text}
                maxLength={4096}
                style={{
                  fontFamily: reviewTextPreferredFont(appearance.family),
                  fontWeight: appearance.weight,
                }}
                onChange={(event) => {
                  if (editor.gestureId === clip.id || editor.beginGesture(clip.id, 'field'))
                    editor.previewGesture({ text: event.currentTarget.value });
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
            </div>
          </ReviewDetails>
          <div className="sniptale-parameter-stack">
            {templates.controls && <div className="min-w-0">{templates.controls}</div>}
            <LayerStyleFields
              editor={editor}
              target={visible}
              lane={editor.previewLane}
              disabled={disabled}
              onChange={(layerStyle) => change((current) => ({ ...current, layerStyle }))}
            />
          </div>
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
          alignment={alignment}
          editor={editor}
          clip={visible}
          time={time}
          segments={segments}
          disabled={disabled}
          binding={
            <ReviewGraphicBindingField
              kind="label"
              clip={visible}
              disabled={disabled}
              segments={segments}
              change={change}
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
          initiallyOpen={
            !combined ||
            [clip.entrance, clip.loop, clip.exit].some((phase) => phase.preset !== 'none')
          }
        >
          <AnimatedTitleMotion
            clip={clip}
            selection={{ id: phase, onChange: setPhase }}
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
        <ReviewGraphicVisibilityAction
          visible={clip.enabled}
          disabled={disabled}
          onChange={(enabled) => change((item) => ({ ...item, enabled }))}
        />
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
      <ReviewInspectorSections sectionsOwnDisclosures sections={sections} rememberSection={true} />
    </div>
  );
}

function ReviewAnnotationTextPlacement({
  trackField,
  alignment,
  editor,
  clip: authored,
  time = authored.start,
  segments,
  disabled,
  binding,
}: Pick<Props, 'trackField' | 'alignment' | 'editor' | 'clip' | 'time' | 'segments'> & {
  disabled: boolean;
  binding: ReactNode;
}) {
  const combined = useAllInspectorSections();
  const geometry = useSyncExternalStore(editor.geometry.subscribe, editor.geometry.read);
  const parents = graphicSourceChoices(
    editor.previewLane,
    (shape) => !shape.privacy && (shape.graphicTrack === null) === (authored.graphicTrack === null)
  );
  const shapes = parents.map(({ shape }) => shape);
  const placed = reviewTitlePlacement(authored, shapes, time, segments, geometry?.viewport);
  const clip = placed ?? authored;
  const active = !!resolveReviewAnnotationTextTime(clip, time, segments);
  const group = graphicGroupFor(editor.lane, clip.id);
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
    <ReviewInspectorColumns>
      <ReviewInspectorColumn>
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
                disabled:
                  clip.graphicTrack === null ||
                  (attachment !== 'content' && (!!group || !converted)),
              },
              {
                value: 'viewport',
                label: translate('gallery.videoReview.annotationViewportAttachment'),
                disabled: attachment !== 'viewport' && (!!group || !converted),
              },
              ...parents.map(({ shape: item, label }) => ({
                value: '@' + item.id,
                label,
                disabled:
                  !active ||
                  !geometry ||
                  !placed ||
                  (!!group && !group.members.includes(item.id)) ||
                  (attachment === 'content' && (!!group || !converted)) ||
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
                const item = shapes.find((c) => '@' + c.id === nextAttachment);
                const frame = item && reviewShapeAt(item, time, segments);
                return item && frame ? { ...next, parent: shapeParent(item.id, frame) } : current;
              });
            }}
          />
          {(group || (clip.graphicTrack !== null && !converted)) && (
            <div className="review-inspector-notice" role="status">
              {translate(
                group
                  ? 'gallery.videoReview.graphicGroupAttachment'
                  : 'gallery.videoReview.annotationAttachmentUnavailable'
              )}
            </div>
          )}
        </ReviewDetails>
        {alignment}
      </ReviewInspectorColumn>
      <ReviewDetails
        preferenceId="annotation.text.geometry"
        label={translate('gallery.videoReview.annotationGeometry')}
        initiallyOpen={!combined}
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
    </ReviewInspectorColumns>
  );
}
