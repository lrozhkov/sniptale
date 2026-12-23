import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Diamond, DiamondPlus, Trash2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';
import {
  ReviewButton,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';

interface InspectorKeyframeScopeOption {
  value: string;
  label: string;
  keyCount?: number | undefined;
}

export interface InspectorKeyframeContentItem {
  id: string;
  label: string;
  valueText?: string | undefined;
  active?: boolean | undefined;
  title?: string | undefined;
  dataUi?: string | undefined;
  dataCameraField?: string | undefined;
  dataShapeField?: string | undefined;
  onSelect?: (() => void) | undefined;
}

interface InspectorKeyframePanelProps {
  embedded?: boolean;
  timeText: string;
  primaryDescription?: string | undefined;
  onKey: boolean;
  hasKeys: boolean;
  canPrevious: boolean;
  onPrevious?: (() => void) | undefined;
  canNext: boolean;
  onNext?: (() => void) | undefined;
  canAdd: boolean;
  onAdd?: (() => void) | undefined;
  showDelete?: boolean | undefined;
  canDelete?: boolean | undefined;
  onDelete?: (() => void) | undefined;
  primaryDataUi?: string | undefined;
  deleteDataUi?: string | undefined;
  scope:
    | {
        kind: 'fixed';
        label: string;
        value: string;
      }
    | {
        kind: 'select';
        label: string;
        value: string;
        disabled?: boolean | undefined;
        options: readonly InspectorKeyframeScopeOption[];
        onChange(value: string): void;
      };
  contentsLabel: string;
  contentsItems?: readonly InspectorKeyframeContentItem[] | undefined;
  contentsEmptyText?: string | undefined;
  contentsHint?: string | undefined;
  contentsDataUi?: string | undefined;
  contentsFirstKey?: boolean | undefined;
  children?: ReactNode;
}

/** Shared Gallery Keyframes inspector block for 3D camera and graphic shapes. */
export function InspectorKeyframePanel(props: InspectorKeyframePanelProps) {
  const keyState = props.onKey ? 'on-key' : props.hasKeys ? 'between' : 'empty';
  const firstKey = !props.hasKeys && props.scope.kind === 'fixed';
  const hasContents = Boolean(props.contentsItems?.length);

  return (
    <section
      className={props.embedded ? 'sniptale-parameter-stack' : 'review-keyframe-panel'}
      data-ui="gallery.videoReview.keyframePanel"
      aria-label={translate('gallery.videoReview.focusPoints')}
    >
      <div className="review-keyframe-toolbar" data-ui="gallery.videoReview.keyframeToolbar">
        <div className="review-keyframe-title-group">
          {!props.embedded && (
            <span className="review-keyframe-title">
              {translate('gallery.videoReview.focusPoints')}
            </span>
          )}
          <span className="review-keyframe-time" data-ui="gallery.videoReview.keyframeTime">
            {props.timeText}
          </span>
        </div>
        <div
          className="review-keyframe-controls"
          role="group"
          aria-label={translate('gallery.videoReview.focusPoints')}
        >
          {!firstKey && (
            <ReviewButton
              data-keyframe-nav="prev"
              className={reviewIconButtonClassName}
              label={translate('gallery.videoReview.focusKeyPrev')}
              disabled={!props.canPrevious || !props.onPrevious}
              onClick={() => props.onPrevious?.()}
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </ReviewButton>
          )}
          <ReviewButton
            data-ui={props.primaryDataUi}
            data-keyframe-action="primary"
            data-keyframe-state={keyState}
            className={firstKey ? reviewTextButtonClassName : reviewIconButtonClassName}
            title={firstKey ? '' : undefined}
            label={translate('gallery.videoReview.focusAddKey')}
            aria-pressed={props.onKey}
            aria-description={props.primaryDescription}
            disabled={!props.canAdd || !props.onAdd}
            onClick={() => props.onAdd?.()}
          >
            {props.onKey ? (
              <Diamond size={14} fill="currentColor" aria-hidden="true" />
            ) : (
              <DiamondPlus size={14} aria-hidden="true" />
            )}
            {firstKey && <span>{translate('gallery.videoReview.focusAddKey')}</span>}
          </ReviewButton>
          {!firstKey && (
            <ReviewButton
              data-keyframe-nav="next"
              className={reviewIconButtonClassName}
              label={translate('gallery.videoReview.focusKeyNext')}
              disabled={!props.canNext || !props.onNext}
              onClick={() => props.onNext?.()}
            >
              <ChevronRight size={15} aria-hidden="true" />
            </ReviewButton>
          )}
          {props.showDelete ? (
            <ReviewButton
              data-ui={props.deleteDataUi}
              data-keyframe-action="delete"
              className={`${reviewIconButtonClassName} review-inspector-danger`}
              label={translate('gallery.videoReview.focusDeleteKey')}
              disabled={!props.canDelete || !props.onDelete}
              onClick={() => props.onDelete?.()}
            >
              <Trash2 size={14} aria-hidden="true" />
            </ReviewButton>
          ) : null}
        </div>
      </div>

      {props.scope.kind === 'fixed' ? (
        <div className="review-keyframe-meta-row" data-keyframe-scope="whole-pose">
          <span className="review-keyframe-meta-label">{props.scope.label}</span>
          <span className="review-keyframe-meta-value">{props.scope.value}</span>
        </div>
      ) : (
        <div className="review-keyframe-scope-select" data-keyframe-scope={props.scope.value}>
          <SelectField<string>
            className={reviewSelectFieldClassName}
            label={props.scope.label}
            disabled={Boolean(props.scope.disabled)}
            value={props.scope.value}
            options={props.scope.options.map((option) => ({
              value: option.value,
              label:
                option.keyCount && option.keyCount > 0
                  ? `${option.label} (${option.keyCount})`
                  : option.label,
            }))}
            onChange={props.scope.onChange}
          />
        </div>
      )}

      {hasContents || props.contentsEmptyText || props.contentsHint ? (
        <div
          className="review-keyframe-contents"
          data-keyframe-contents=""
          data-ui={props.contentsDataUi}
          data-first-key={
            props.contentsFirstKey === undefined
              ? undefined
              : props.contentsFirstKey
                ? 'true'
                : 'false'
          }
        >
          <span className="review-keyframe-meta-label">{props.contentsLabel}</span>
          {hasContents ? (
            <div className="review-keyframe-chips" role="group" aria-label={props.contentsLabel}>
              {props.contentsItems!.map((item) =>
                item.onSelect ? (
                  <button
                    key={item.id}
                    type="button"
                    className="review-keyframe-chip"
                    aria-pressed={item.active}
                    title={item.title ?? item.label}
                    data-ui={item.dataUi}
                    data-camera-field={item.dataCameraField}
                    data-shape-curve-option={item.dataShapeField}
                    onClick={item.onSelect}
                  >
                    <span className="review-keyframe-chip-label">{item.label}</span>
                    {item.valueText ? (
                      <span className="review-keyframe-chip-value">{item.valueText}</span>
                    ) : null}
                  </button>
                ) : (
                  <span
                    key={item.id}
                    className="review-keyframe-chip"
                    title={item.title ?? item.label}
                    data-ui={item.dataUi}
                    data-camera-field={item.dataCameraField}
                    data-shape-curve-option={item.dataShapeField}
                  >
                    <span className="review-keyframe-chip-label">{item.label}</span>
                    {item.valueText ? (
                      <span className="review-keyframe-chip-value">{item.valueText}</span>
                    ) : null}
                  </span>
                )
              )}
            </div>
          ) : props.contentsEmptyText ? (
            <span className="review-keyframe-meta-empty">{props.contentsEmptyText}</span>
          ) : null}
          {props.contentsHint ? (
            <span className="review-keyframe-meta-empty" data-keyframe-hint="">
              {props.contentsHint}
            </span>
          ) : null}
        </div>
      ) : null}

      {props.children ? (
        <div className="review-keyframe-extras sniptale-parameter-stack">{props.children}</div>
      ) : null}
    </section>
  );
}
