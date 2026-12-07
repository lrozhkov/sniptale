import { useEffect, useId, useRef, useState } from 'react';
import { Code2, Copy, ListFilter } from 'lucide-react';
import { CompactSelect, SearchField } from '../../../../../ui/compact-inspector-controls';
import { TextareaField } from '../../../../../ui/compact-inspector-controls/textarea-field';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { DesignReviewSettings, type ExtraInspectorSection } from '../view';
import { openDesignReviewTarget } from '../../../../selection/design-review';
import { copyDesignReviewText } from '../../session/clipboard';
import { translate } from '../../../../../platform/i18n';
import type { DesignReviewTool } from '../../../../selection/design-review';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { inspectReviewElement, parseReviewCss, ReviewCssValidationError } from '../tools-model';

type Props = { actions: DesignReviewActions; disabled: boolean; state: DesignReviewViewState };

function useReviewCssEditor({
  actions,
  state,
  shownDraft,
  setShownDraft,
}: Props & { shownDraft: Element | null; setShownDraft: (target: Element | null) => void }) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const checkpoint = useRef('');
  const editing = useRef(false);
  const drafts = actions.tools?.cssDrafts;
  const target = shownDraft ?? state.selection?.element ?? drafts?.items[0]?.target ?? null;
  const draft = drafts?.read(target) ?? '';
  const currentTarget = state.selection?.element ?? null;
  const selectorLabel = state.selection?.selectorLabel;
  const registerEditorCancel = drafts?.registerEditorCancel;
  const write = drafts?.write;
  useEffect(() => {
    setShownDraft(null);
    editing.current = false;
    textarea.current?.blur();
  }, [currentTarget, setShownDraft]);
  useEffect(
    () =>
      registerEditorCancel?.(() => {
        if (!editing.current || !target || drafts?.isPending(target)) return false;
        write?.(target, selectorLabel ?? target.tagName, checkpoint.current);
        editing.current = false;
        textarea.current?.blur();
        return true;
      }),
    [registerEditorCancel, write, drafts, target, selectorLabel]
  );
  return {
    textarea,
    checkpoint,
    drafts,
    target,
    draft,
    currentTarget,
    shownDraft,
    setShownDraft,
    editableTarget: target?.isConnected && target === currentTarget,
    focus() {
      checkpoint.current = draft;
      editing.current = true;
    },
    blur() {
      editing.current = false;
    },
    change(value: string) {
      if (target) write?.(target, selectorLabel ?? target.tagName, value);
    },
    discard() {
      if (target) drafts?.discard(target);
      checkpoint.current = '';
    },
  };
}
type ReviewCssEditor = ReturnType<typeof useReviewCssEditor>;

function useReviewCssApply(editor: ReviewCssEditor, { actions, state }: Props) {
  const [validationError, setValidationError] = useState<string | null>(null);
  const { currentTarget, target, draft, drafts, editableTarget, checkpoint } = editor;
  const activeTargetRef = useRef(target);
  activeTargetRef.current = target;
  const pending = Boolean(drafts?.isPending(target));
  const error = validationError ?? drafts?.readError(target) ?? null;

  useEffect(() => {
    setValidationError(null);
  }, [currentTarget, target, draft]);

  const apply = () => {
    if (!target || !editableTarget || !actions.tools || !drafts || pending) return;
    setValidationError(null);
    const submittedText = draft;
    try {
      if (!state.selection || state.selection.element !== target) return;
      const declarations = parseReviewCss(state.selection.element, submittedText);
      actions.tools.finish();
      const token = drafts.beginApply(target, submittedText);
      if (token === null) return;
      void actions.tools
        .apply(declarations)
        .then(() => {
          actions.tools?.finish();
          drafts.finishApply(target, token, { ok: true });
          if (activeTargetRef.current === target) {
            checkpoint.current = submittedText;
          }
        })
        .catch(() => {
          drafts.finishApply(target, token, {
            ok: false,
            error: translate('content.designReview.cssDraftError'),
          });
        });
    } catch (failure) {
      setValidationError(
        failure instanceof ReviewCssValidationError
          ? translate(`content.designReview.cssError${failure.reason}`).replace(
              '{property}',
              failure.property
            )
          : translate('content.designReview.cssDraftError')
      );
    }
  };
  return { error, pending, apply };
}

function ReviewCssDraftNavigation({ editor }: { editor: ReviewCssEditor }) {
  const { drafts, shownDraft, setShownDraft, target, editableTarget } = editor;
  return (
    <>
      {drafts?.items.length ? (
        <CompactSelect
          menuClassName="sniptale-design-review-focus-layer"
          appearance="plain"
          aria-label={translate('content.designReview.cssSavedDrafts')}
          placeholder={translate('content.designReview.cssSavedDrafts')}
          value={
            shownDraft ? String(drafts.items.findIndex((item) => item.target === shownDraft)) : ''
          }
          options={drafts.items.map((item, index) => ({
            value: String(index),
            label: item.target.isConnected
              ? item.label
              : `${item.label} · ${translate('content.designReview.cssTargetRemoved')}`,
          }))}
          onChange={(value) => {
            const item = drafts.items.find((_item, index) => String(index) === value);
            if (item) setShownDraft(item.target);
          }}
        />
      ) : null}
      {target && !editableTarget ? (
        <div
          className={[
            'grid gap-1.5 rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/50 px-2.5 py-2 text-[12px] leading-[17px] font-normal',
          ].join(' ')}
        >
          <p role="status" className="text-[var(--sniptale-color-text-secondary)]">
            {translate(
              target.isConnected
                ? 'content.designReview.cssOtherTarget'
                : 'content.designReview.cssTargetRemoved'
            )}
          </p>
          {target.isConnected ? (
            <div>
              <ProductActionButton
                compact
                tone="secondary"
                onClick={() => openDesignReviewTarget(target, 'draft')}
              >
                {translate('content.designReview.cssVisitTarget')}
              </ProductActionButton>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ReviewCssActions({
  editor,
  pending,
  disabled,
  tools,
}: {
  editor: ReviewCssEditor;
  pending: boolean;
  disabled: boolean;
  tools: DesignReviewActions['tools'];
}) {
  const { draft, editableTarget } = editor;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ProductActionButton
        compact
        type="submit"
        disabled={disabled || pending || !draft.trim() || !editableTarget || !tools}
      >
        {translate('content.designReview.applyCss')}
      </ProductActionButton>
      {draft ? (
        <>
          <ProductActionButton
            compact
            tone="secondary"
            onClick={() => void copyDesignReviewText(draft, 'content.designReview.cssDraftCopied')}
          >
            {translate('content.designReview.cssCopyDraft')}
          </ProductActionButton>
          <ProductActionButton compact tone="secondary" disabled={pending} onClick={editor.discard}>
            {translate('content.designReview.cssDiscardDraft')}
          </ProductActionButton>
        </>
      ) : null}
    </div>
  );
}

function ReviewCssControl(
  props: Props & { shownDraft: Element | null; setShownDraft: (target: Element | null) => void }
) {
  const errorId = useId();
  const editor = useReviewCssEditor(props);
  const { error, pending, apply } = useReviewCssApply(editor, props);
  return (
    <form
      data-ui="content.design-review.css-section"
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <ReviewCssDraftNavigation editor={editor} />
      <TextareaField
        ref={editor.textarea}
        className="[&>.sniptale-parameter-name]:sr-only"
        minHeightClassName="font-mono"
        label={translate('content.designReview.directCss')}
        value={editor.draft}
        maxLength={16000}
        disabled={props.disabled || pending}
        readOnly={!editor.editableTarget}
        onFocus={editor.focus}
        onBlur={editor.blur}
        onChange={editor.change}
        placeholder={translate('content.designReview.cssExample')}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[12px] leading-[17px] font-normal text-[var(--sniptale-color-danger)]"
        >
          {error}
        </p>
      ) : null}
      <ReviewCssActions
        editor={editor}
        pending={pending}
        disabled={props.disabled}
        tools={props.actions.tools}
      />
    </form>
  );
}

/** Each page tool exposes only its own controls, outside the comment composer. */
export function ReviewToolsSection(
  props: Props & {
    tool: Exclude<DesignReviewTool, 'comment'>;
    computedFilter?: string;
    onComputedFilterChange?: (value: string) => void;
  }
) {
  const [localFilter, setLocalFilter] = useState('');
  const [shownDraft, setShownDraft] = useState<Element | null>(null);
  const computedFilter = props.computedFilter ?? localFilter;
  const setComputedFilter = props.onComputedFilterChange ?? setLocalFilter;
  const selection = props.state.selection;
  if (!selection && (props.tool !== 'inspect' || !props.actions.tools?.cssDrafts.items.length))
    return null;
  if (props.tool === 'move') return null;
  if (props.tool === 'compare') return null;
  const current = selection
    ? inspectReviewElement(selection.element, selection.selectorLabel)
    : null;
  const draftCount = props.actions.tools?.cssDrafts.items.length ?? 0;
  const computedValues = Object.entries(current?.values ?? {}).filter(([key, value]) =>
    `${key} ${value}`.toLowerCase().includes(computedFilter.trim().toLowerCase())
  );
  const extraSections: ExtraInspectorSection[] = [
    {
      id: 'css',
      icon: Code2,
      label: translate('content.designReview.directCss'),
      ...(draftCount ? { status: String(draftCount) } : {}),
      render: () => (
        <ReviewCssControl {...props} shownDraft={shownDraft} setShownDraft={setShownDraft} />
      ),
    },
    ...(selection
      ? [
          {
            id: 'computed',
            icon: ListFilter,
            label: translate('content.designReview.inspectStyles'),
            render: () => (
              <div data-ui="content.design-review.computed-section">
                <div className="mb-2 flex min-w-0 items-center gap-1.5">
                  <SearchField
                    className="min-w-0 flex-1"
                    dataUi="content.design-review.computed-filter"
                    disableTextAssistance
                    label={translate('content.designReview.computedFilter')}
                    placeholder={translate('content.designReview.computedFilter')}
                    value={computedFilter}
                    onChange={setComputedFilter}
                  />
                  <ContentToolbarButton
                    tone="utility"
                    type="button"
                    className="!size-8 !min-h-8 !min-w-8 shrink-0 !p-0"
                    aria-label={translate('content.designReview.computedCopy')}
                    title={translate('content.designReview.computedCopy')}
                    disabled={!computedValues.length}
                    onClick={() =>
                      void copyDesignReviewText(
                        computedValues.map(([key, value]) => `${key}: ${value};`).join('\n'),
                        'content.designReview.computedCopied'
                      )
                    }
                  >
                    <Copy size={15} aria-hidden="true" />
                  </ContentToolbarButton>
                </div>
                {!computedValues.length ? (
                  <p
                    role="status"
                    className="py-1 text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]"
                  >
                    {translate('content.designReview.computedEmpty')}
                  </p>
                ) : (
                  <dl
                    className={[
                      'grid grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-x-2',
                      'text-[12px] leading-[17px] font-normal tabular-nums select-text',
                    ].join(' ')}
                  >
                    {computedValues.map(([key, value]) => (
                      <div key={key} className="contents">
                        <dt
                          className={[
                            'break-words border-b border-[var(--sniptale-color-border-subtle)] py-1',
                            'text-[var(--sniptale-color-text-secondary)]',
                          ].join(' ')}
                        >
                          {key}
                        </dt>
                        <dd
                          className={[
                            'min-w-0 break-words border-b border-[var(--sniptale-color-border-subtle)] py-1',
                            'font-mono text-[11px] text-[var(--sniptale-color-text-primary)]',
                          ].join(' ')}
                        >
                          {value || '—'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];
  return (
    <div
      className="grid min-w-0 text-[12px] leading-[18px] font-normal"
      data-ui="content.design-review.inspector-controls"
    >
      <DesignReviewSettings {...props} presentation="workspace" extraSections={extraSections} />
    </div>
  );
}
