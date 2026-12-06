import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RotateCcw,
  SlidersHorizontal,
  TextCursorInput,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../../../platform/i18n';
import type { PageStyleSelectionSnapshot } from '../../../selection/design-review/snapshot';
import type { DesignReviewTextViewState, DesignReviewViewState } from '../types';

function useElementCopyFeedback(element: Element | undefined, copy: () => Promise<boolean>) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied'>('idle');
  const revision = useRef(0);
  const pending = useRef(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    revision.current += 1;
    pending.current = false;
    setStatus('idle');
    return () => {
      revision.current += 1;
      clearTimeout(timeout.current);
    };
  }, [element]);
  async function onCopy() {
    if (pending.current) return;
    pending.current = true;
    clearTimeout(timeout.current);
    const request = ++revision.current;
    setStatus('pending');
    let copied = false;
    try {
      copied = await copy();
    } catch {
      copied = false;
    }
    if (request !== revision.current) return;
    pending.current = false;
    setStatus(copied ? 'copied' : 'idle');
    if (copied)
      timeout.current = setTimeout(() => {
        if (request === revision.current) setStatus('idle');
      }, 2000);
  }
  return { status, onCopy };
}

export function DesignReviewElementBar(props: {
  deleteRequested: boolean;
  hasFeedback: boolean;
  onCopyElement: () => Promise<boolean>;
  onCopyPath: () => void;
  onNavigateElement: (target: Element) => void;
  navigation: DesignReviewViewState['treeNavigation'];
  onDeleteRequest: () => void;
  onOpenInspect: () => void;
  onEditText: () => void;
  onResetText: () => void;
  selection: PageStyleSelectionSnapshot | null;
  text: DesignReviewTextViewState;
}) {
  const selection = props.selection;
  const copy = useElementCopyFeedback(selection?.element, props.onCopyElement);
  const pathHint = useOverflowTitle<HTMLSpanElement>(selection?.domPath);
  if (!selection) {
    return null;
  }
  return (
    <div
      className={[
        'flex min-w-0 items-center gap-1.5 rounded-b-[8px] border-t border-transparent',
        'bg-[var(--sniptale-color-surface-input)]/25 px-2.5 py-1.5',
      ].join(' ')}
    >
      <div
        className="inline-flex shrink-0 items-center gap-0.5"
        data-ui="content.design-review.tree-navigation"
      >
        {[
          {
            Icon: ChevronUp,
            target: props.navigation.parent,
            label: translate('content.designReview.selectParentElement'),
          },
          {
            Icon: ChevronDown,
            target: props.navigation.child,
            label: translate('content.designReview.selectChildElement'),
          },
        ].map(({ Icon, target, label }) => (
          <ContentToolbarButton
            key={label}
            tone="utility"
            type="button"
            className={[
              '!h-7 !min-h-7 !w-7 !min-w-7 shrink-0 !p-0 [&_svg]:!size-3.5',
              'focus:outline-none focus-visible:ring-1',
              'focus-visible:ring-[var(--sniptale-color-border-strong)]',
            ].join(' ')}
            aria-label={label}
            title={label}
            disabled={!target}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (target) props.onNavigateElement(target);
            }}
          >
            <Icon size={12} />
          </ContentToolbarButton>
        ))}
      </div>
      <button
        type="button"
        className={[
          'min-w-0 flex-1 text-left font-mono text-xs leading-4',
          'text-[var(--sniptale-color-text-dim)]',
          'hover:text-[var(--sniptale-color-text-primary)]',
          'rounded-[4px] focus:outline-none focus-visible:ring-1',
          'focus-visible:ring-[var(--sniptale-color-border-strong)]',
        ].join(' ')}
        aria-label={translate('content.designReview.copyFullPath')}
        onClick={props.onCopyPath}
      >
        <span
          className="block truncate"
          data-ui="content.design-review.element-selector"
          ref={pathHint.ref}
          title={pathHint.title}
        >
          {selection.selectorLabel}
        </span>
      </button>
      {props.text.modified ? (
        <ContentToolbarButton
          tone="utility"
          type="button"
          className={[
            '!h-7 !min-h-7 !w-7 !min-w-7 shrink-0 !p-0 [&_svg]:!size-3.5',
            'focus:outline-none focus-visible:ring-1',
            'focus-visible:ring-[var(--sniptale-color-border-strong)]',
          ].join(' ')}
          dataUi="content.design-review.reset-text"
          disabled={!props.text.resettable}
          aria-label={translate('content.designReview.resetText')}
          title={translate('content.designReview.resetText')}
          onClick={props.onResetText}
        >
          <RotateCcw size={12} />
        </ContentToolbarButton>
      ) : null}
      <ElementActionButton
        disabled={copy.status === 'pending'}
        label={translate('content.designReview.copyElement')}
        onClick={() => void copy.onCopy()}
      >
        {copy.status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
      </ElementActionButton>
      <span className="sr-only" role="status">
        {copy.status === 'copied' ? translate('content.designReview.elementCopied') : ''}
      </span>
      <ElementActionButton
        disabled={!props.text.editable}
        label={translate('content.designReview.editText')}
        onClick={props.onEditText}
      >
        <TextCursorInput size={14} />
      </ElementActionButton>
      <span
        aria-hidden="true"
        className="h-4 w-px shrink-0 bg-[var(--sniptale-color-border-soft)]"
      />
      <ContentToolbarButton
        tone="utility"
        type="button"
        dataUi="content.design-review.open-inspect"
        className={[
          'inline-flex !h-7 !min-h-7 !w-auto !min-w-fit shrink-0 cursor-pointer items-center gap-1.5',
          'whitespace-nowrap rounded-[5px] !px-2 [&_svg]:!size-3.5 [&_svg]:shrink-0',
          'border border-[color:var(--sniptale-color-field-border)] bg-[var(--sniptale-color-field)]',
          'text-xs font-medium text-[var(--sniptale-color-text-primary)]',
          'hover:border-[color:var(--sniptale-color-border-strong)] hover:bg-[var(--sniptale-color-surface-hover)]',
          'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
        ].join(' ')}
        aria-label={translate('content.designReview.openStylesHint')}
        title={translate('content.designReview.openStylesHint')}
        onClick={props.onOpenInspect}
      >
        <SlidersHorizontal size={13} />
        <span>{translate('content.designReview.openStyles')}</span>
      </ContentToolbarButton>
      {props.hasFeedback ? (
        <div
          className="inline-flex shrink-0 items-center border-l border-[var(--sniptale-color-border-soft)] pl-1.5"
          data-ui="content.design-review.feedback-actions"
        >
          <ElementActionButton
            danger
            expanded={props.deleteRequested}
            label={translate('content.designReview.deleteFeedback')}
            onClick={props.onDeleteRequest}
          >
            <Trash2 size={14} />
          </ElementActionButton>
        </div>
      ) : null}
    </div>
  );
}

function ElementActionButton(props: {
  active?: boolean;
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  expanded?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <ContentToolbarButton
      tone={props.active ? 'property' : 'utility'}
      active={props.active ?? false}
      type="button"
      className={[
        'inline-flex !h-7 !min-h-7 !w-7 !min-w-7 shrink-0 cursor-pointer',
        'items-center justify-center rounded-[4px] !p-0 [&_svg]:!size-3.5',
        'border border-transparent active:bg-[var(--sniptale-color-surface-hover)]',
        'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
        'disabled:cursor-default disabled:opacity-50',
        props.danger
          ? props.expanded
            ? 'bg-[var(--sniptale-color-danger-soft)] text-[var(--sniptale-color-danger)]'
            : [
                'text-[var(--sniptale-color-text-secondary)] hover:bg-[var(--sniptale-color-danger-soft)]',
                'hover:text-[var(--sniptale-color-danger)]',
              ].join(' ')
          : props.active
            ? 'text-[var(--sniptale-color-text-primary)] bg-[var(--sniptale-color-surface-input)]'
            : [
                'text-[var(--sniptale-color-text-secondary)] hover:bg-[var(--sniptale-color-surface-input)]',
                'hover:text-[var(--sniptale-color-text-primary)]',
              ].join(' '),
      ].join(' ')}
      aria-label={props.label}
      aria-expanded={props.expanded}
      aria-pressed={props.active}
      disabled={props.disabled}
      title={props.label}
      onClick={props.onClick}
    >
      {props.children}
    </ContentToolbarButton>
  );
}
