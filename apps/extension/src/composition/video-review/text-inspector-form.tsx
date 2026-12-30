import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import type { ReactNode } from 'react';
import { translate } from '../../platform/i18n';
import { PresetDrawerHeaderActions, useReviewDetailDrawerBackDisabled } from './preset-drawer';
import '../../ui/preset-drawer/preset-drawer.css';
import './voiceover-inspector.css';

function focusBack(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}

/** Standalone text inspectors use the same header as their drawer variants. */
export function ReviewTextInspectorForm(props: {
  dataUi: string;
  title: string;
  onBack(): void;
  embeddedHeader?: boolean | undefined;
  backDisabled?: boolean | undefined;
  backOnEscape?: boolean;
  children: ReactNode;
}) {
  useReviewDetailDrawerBackDisabled(Boolean(props.embeddedHeader && props.backDisabled));
  const backLabel = translate('gallery.videoReview.textVoiceBack');
  return (
    <section
      data-ui={props.dataUi}
      aria-label={props.embeddedHeader ? props.title : undefined}
      className="review-text-form sniptale-inspector-fields sniptale-parameter-stack min-w-0"
      onKeyDown={(event) => {
        if (props.embeddedHeader) {
          // The enclosing detail drawer owns Escape, Back guards and focus restoration.
          if (event.key !== 'Escape') event.stopPropagation();
          return;
        }
        event.stopPropagation();
        if (
          !props.backOnEscape ||
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        // An unprevented Escape would reach the native modal dialog and bypass the editor close.
        event.preventDefault();
        if (!event.repeat && !props.backDisabled) props.onBack();
      }}
    >
      {!props.embeddedHeader && (
        <header className="review-preset-header review-text-form-header">
          <EditorBackButton
            ref={focusBack}
            className="review-detail-back"
            label={backLabel}
            disabled={!!props.backDisabled}
            onBack={props.onBack}
          />
          <div className="min-w-0 flex-1">
            <h2 className="review-detail-title" data-popup-hint={props.title}>
              <span className="review-detail-title-point" data-popup-hint={props.title}>
                {props.title}
              </span>
            </h2>
          </div>
          <PresetDrawerHeaderActions />
        </header>
      )}
      {props.children}
    </section>
  );
}
