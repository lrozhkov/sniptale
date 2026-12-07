import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { translate } from '../../../../platform/i18n';
import {
  findTokenEndingAt,
  findTokenStartingAt,
  parseFilenameTemplateSegments,
  replaceTemplateRange,
  type FilenameTemplateSegment,
} from './filename-template-segments';

export interface FilenameTemplateSelection {
  start: number;
  end: number;
}

export interface FilenameTemplateInputHandle {
  focus: (options?: FocusOptions) => void;
  getSelection: () => FilenameTemplateSelection;
  setSelection: (start: number, end?: number) => void;
}

interface FilenameTemplateInputProps {
  id: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  ariaLabelledBy?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string | undefined;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onSelectionChange?: (selection: FilenameTemplateSelection) => void;
  onSubmitRequest?: () => void;
}

const TOKEN_CHIP_CLASS_NAME = [
  'inline-flex items-center gap-1 rounded-[4px]',
  'border border-solid border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-panel)]',
  'px-1.5 py-0 mx-0.5 align-baseline',
  'text-[12px] leading-[18px] font-medium',
  'text-[var(--sniptale-color-text-primary)] select-none',
].join(' ');

const TOKEN_CHIP_REMOVE_CLASS_NAME = [
  'inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px]',
  'border-0 bg-transparent p-0 text-[12px] leading-none',
  'text-[var(--sniptale-color-text-secondary)]',
  'hover:bg-[var(--sniptale-color-border-soft)] hover:text-[var(--sniptale-color-text-primary)]',
  'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
].join(' ');

const TOKEN_PLACEHOLDER_CLASS_NAME = [
  'pointer-events-none absolute inset-x-2 truncate',
  'text-[13px] leading-[22px] text-[var(--sniptale-color-text-dim)] select-none',
].join(' ');

function sanitizePlainText(text: string): string {
  return text.replace(/[\r\n]+/g, '');
}

function getTokenFromElement(node: Node): string | null {
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  return (node as HTMLElement).getAttribute('data-filename-token');
}

function serializeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return sanitizePlainText(node.nodeValue ?? '');
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as HTMLElement;
    const token = element.getAttribute('data-filename-token');
    if (token) return `{${token}}`;
    if (element.tagName === 'BR') return '';
    let result = '';
    for (const child of Array.from(element.childNodes)) {
      result += serializeNode(child);
    }
    return result;
  }
  return '';
}

function getNodeCanonicalLength(node: Node): number {
  return serializeNode(node).length;
}

function resolveCanonicalOffset(root: Node, targetNode: Node, targetOffset: number): number {
  if (targetNode === root) {
    let total = 0;
    const children = root.childNodes;
    const limit = Math.min(targetOffset, children.length);
    for (let index = 0; index < limit; index += 1) {
      total += getNodeCanonicalLength(children[index]!);
    }
    return total;
  }

  let cursor = 0;
  for (const child of Array.from(root.childNodes)) {
    const length = getNodeCanonicalLength(child);
    if (child === targetNode) {
      if (child.nodeType === Node.TEXT_NODE) {
        const rawText = child.nodeValue ?? '';
        return cursor + sanitizePlainText(rawText.slice(0, targetOffset)).length;
      }
      if (getTokenFromElement(child)) {
        return targetOffset === 0 ? cursor : cursor + length;
      }
      return cursor + resolveCanonicalOffset(child, targetNode, targetOffset);
    }
    if (child.contains(targetNode)) {
      if (getTokenFromElement(child)) {
        return cursor + length;
      }
      return cursor + resolveCanonicalOffset(child, targetNode, targetOffset);
    }
    cursor += length;
  }

  return cursor;
}

function getDomSelectionOffsets(root: HTMLElement): FilenameTemplateSelection | null {
  const selection = root.ownerDocument.defaultView?.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  const start = resolveCanonicalOffset(root, range.startContainer, range.startOffset);
  const end = resolveCanonicalOffset(root, range.endContainer, range.endOffset);
  return start <= end ? { start, end } : { start: end, end: start };
}

function resolveDomPoint(
  root: HTMLElement,
  canonicalOffset: number
): { node: Node; offset: number } {
  const target = Math.max(0, canonicalOffset);
  const children = Array.from(root.childNodes);
  let cursor = 0;

  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    const length = getNodeCanonicalLength(child);

    if (child.nodeType === Node.TEXT_NODE) {
      if (target <= cursor + length) {
        return { node: child, offset: target - cursor };
      }
    } else if (getTokenFromElement(child)) {
      if (target <= cursor) {
        return { node: root, offset: index };
      }
      if (target < cursor + length) {
        return { node: root, offset: index + 1 };
      }
      if (target === cursor + length) {
        const nextSibling = children[index + 1];
        if (nextSibling?.nodeType === Node.TEXT_NODE) {
          return { node: nextSibling, offset: 0 };
        }
        return { node: root, offset: index + 1 };
      }
    }

    cursor += length;
  }

  return { node: root, offset: children.length };
}

function restoreDomSelection(root: HTMLElement, start: number, end: number) {
  const selection = root.ownerDocument.defaultView?.getSelection();
  if (!selection) return;
  const startPoint = resolveDomPoint(root, start);
  const endPoint = resolveDomPoint(root, end);
  const range = root.ownerDocument.createRange();
  try {
    range.setStart(startPoint.node, startPoint.offset);
    range.setEnd(endPoint.node, endPoint.offset);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Ignore selection errors when detached or in non-interactive environments.
  }
}

function domMatchesSegments(
  root: HTMLElement,
  segments: readonly FilenameTemplateSegment[],
  disabled: boolean
): boolean {
  const children = Array.from(root.childNodes);
  if (children.length !== segments.length) return false;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    const child = children[index]!;
    if (segment.kind === 'text') {
      if (child.nodeType !== Node.TEXT_NODE || child.nodeValue !== segment.value) {
        return false;
      }
    } else {
      if (child.nodeType !== Node.ELEMENT_NODE) return false;
      const element = child as HTMLElement;
      const removeButton = element.querySelector<HTMLButtonElement>('[data-action="remove-token"]');
      if (
        element.getAttribute('data-filename-token') !== segment.token ||
        element.getAttribute('data-token-start') !== String(segment.start) ||
        element.getAttribute('data-token-end') !== String(segment.end) ||
        removeButton?.disabled !== disabled
      ) {
        return false;
      }
    }
  }
  return true;
}

function renderSegmentsIntoDom(
  root: HTMLElement,
  segments: readonly FilenameTemplateSegment[],
  disabled: boolean
) {
  const doc = root.ownerDocument;
  root.replaceChildren();

  for (const segment of segments) {
    if (segment.kind === 'text') {
      root.appendChild(doc.createTextNode(segment.value));
      continue;
    }

    const tokenLabel = translate(`settings.filenameRules.${segment.token}`);
    const removeLabel = `${translate('common.actions.delete')}: ${tokenLabel}`;

    const chip = doc.createElement('span');
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-ui', 'settings.filename-rules.token-chip');
    chip.setAttribute('data-filename-token', segment.token);
    chip.setAttribute('data-token-start', String(segment.start));
    chip.setAttribute('data-token-end', String(segment.end));
    chip.title = segment.raw;
    chip.className = TOKEN_CHIP_CLASS_NAME;

    const label = doc.createElement('span');
    label.textContent = tokenLabel;
    chip.appendChild(label);

    const removeButton = doc.createElement('button');
    removeButton.type = 'button';
    removeButton.tabIndex = -1;
    removeButton.disabled = disabled;
    removeButton.setAttribute('data-action', 'remove-token');
    removeButton.setAttribute('aria-label', removeLabel);
    removeButton.title = removeLabel;
    removeButton.className = TOKEN_CHIP_REMOVE_CLASS_NAME;
    removeButton.textContent = '×';
    chip.appendChild(removeButton);

    root.appendChild(chip);
  }
}

/**
 * Single-line editable filename template input that renders recognized tokens as inline chips
 * while preserving the exact canonical `{token}` string format, plain text, caret and selection.
 */
export const FilenameTemplateInput = forwardRef<
  FilenameTemplateInputHandle,
  FilenameTemplateInputProps
>(function FilenameTemplateInput(props, ref) {
  const {
    id,
    value,
    placeholder,
    disabled = false,
    maxLength = 200,
    ariaLabelledBy,
    ariaInvalid,
    ariaDescribedBy,
    onChange,
    onFocus,
    onSelectionChange,
    onSubmitRequest,
  } = props;

  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const lastSelectionRef = useRef<FilenameTemplateSelection>({
    start: value.length,
    end: value.length,
  });
  const pendingSelectionRef = useRef<FilenameTemplateSelection | null>(null);
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  const reportSelection = useCallback((selection: FilenameTemplateSelection) => {
    lastSelectionRef.current = selection;
    onSelectionChangeRef.current?.(selection);
  }, []);

  const readSelection = useCallback((): FilenameTemplateSelection => {
    const root = editorRef.current;
    if (root) {
      const live = getDomSelectionOffsets(root);
      if (live) {
        lastSelectionRef.current = live;
        return live;
      }
    }
    const clampedStart = Math.max(0, Math.min(lastSelectionRef.current.start, value.length));
    const clampedEnd = Math.max(clampedStart, Math.min(lastSelectionRef.current.end, value.length));
    return { start: clampedStart, end: clampedEnd };
  }, [value.length]);

  useImperativeHandle(
    ref,
    () => ({
      focus: (options?: FocusOptions) => {
        editorRef.current?.focus(options);
      },
      getSelection: () => readSelection(),
      setSelection: (start: number, end = start) => {
        const clampedStart = Math.max(0, Math.min(start, value.length));
        const clampedEnd = Math.max(clampedStart, Math.min(end, value.length));
        const nextSelection = { start: clampedStart, end: clampedEnd };
        reportSelection(nextSelection);
        if (editorRef.current) {
          restoreDomSelection(editorRef.current, clampedStart, clampedEnd);
        } else {
          pendingSelectionRef.current = nextSelection;
        }
      },
    }),
    [readSelection, reportSelection, value.length]
  );

  useLayoutEffect(() => {
    const root = editorRef.current;
    if (!root || isComposingRef.current) return;

    const segments = parseFilenameTemplateSegments(value);
    const activeBefore = root.ownerDocument.activeElement === root;
    const liveBefore = activeBefore ? getDomSelectionOffsets(root) : null;

    if (!domMatchesSegments(root, segments, disabled)) {
      renderSegmentsIntoDom(root, segments, disabled);
    }

    const selectionToRestore = pendingSelectionRef.current ?? (activeBefore ? liveBefore : null);
    pendingSelectionRef.current = null;
    if (selectionToRestore && (activeBefore || root.ownerDocument.activeElement === root)) {
      const clampedStart = Math.max(0, Math.min(selectionToRestore.start, value.length));
      const clampedEnd = Math.max(clampedStart, Math.min(selectionToRestore.end, value.length));
      restoreDomSelection(root, clampedStart, clampedEnd);
      reportSelection({ start: clampedStart, end: clampedEnd });
    }
  }, [value, disabled, reportSelection]);

  const applyEdit = (nextValue: string, nextCaret: number) => {
    const clampedValue = nextValue.slice(0, maxLength);
    const clampedCaret = Math.max(0, Math.min(nextCaret, clampedValue.length));
    pendingSelectionRef.current = { start: clampedCaret, end: clampedCaret };
    reportSelection({ start: clampedCaret, end: clampedCaret });
    if (clampedValue !== value) {
      onChange(clampedValue);
    } else if (editorRef.current) {
      const segments = parseFilenameTemplateSegments(clampedValue);
      renderSegmentsIntoDom(editorRef.current, segments, disabled);
      restoreDomSelection(editorRef.current, clampedCaret, clampedCaret);
    }
  };

  const syncFromDomInput = () => {
    const root = editorRef.current;
    if (!root || isComposingRef.current) return;
    const serialized = serializeNode(root);
    const live = getDomSelectionOffsets(root);
    const caret = live?.end ?? serialized.length;
    applyEdit(serialized, caret);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSubmitRequest?.();
      return;
    }

    if (event.key === 'Backspace' || event.key === 'Delete') {
      const selection = readSelection();
      const segments = parseFilenameTemplateSegments(value);

      if (selection.start !== selection.end) {
        event.preventDefault();
        const next = replaceTemplateRange(value, selection.start, selection.end, '', maxLength);
        applyEdit(next.value, next.caret);
        return;
      }

      if (event.key === 'Backspace') {
        const token = findTokenEndingAt(segments, selection.start);
        if (token) {
          event.preventDefault();
          const next = replaceTemplateRange(value, token.start, token.end, '', maxLength);
          applyEdit(next.value, next.caret);
        }
        return;
      }

      const token = findTokenStartingAt(segments, selection.start);
      if (token) {
        event.preventDefault();
        const next = replaceTemplateRange(value, token.start, token.end, '', maxLength);
        applyEdit(next.value, next.caret);
      }
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const selection = readSelection();
    const next = replaceTemplateRange(value, selection.start, selection.end, text, maxLength);
    applyEdit(next.value, next.caret);
  };

  const handleCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    const selection = readSelection();
    if (selection.start === selection.end) return;
    event.preventDefault();
    event.clipboardData?.setData('text/plain', value.slice(selection.start, selection.end));
  };

  const handleCut = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const selection = readSelection();
    if (selection.start === selection.end) return;
    event.preventDefault();
    event.clipboardData?.setData('text/plain', value.slice(selection.start, selection.end));
    const next = replaceTemplateRange(value, selection.start, selection.end, '', maxLength);
    applyEdit(next.value, next.caret);
  };

  const handleMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-action="remove-token"]')) {
      event.preventDefault();
    }
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const removeButton = target?.closest<HTMLButtonElement>('[data-action="remove-token"]');
    if (removeButton) {
      if (disabled) return;
      const chip = removeButton.closest<HTMLElement>('[data-filename-token]');
      const start = Number(chip?.getAttribute('data-token-start'));
      const end = Number(chip?.getAttribute('data-token-end'));
      if (Number.isInteger(start) && Number.isInteger(end) && end > start) {
        event.preventDefault();
        event.stopPropagation();
        editorRef.current?.focus();
        const next = replaceTemplateRange(value, start, end, '', maxLength);
        applyEdit(next.value, next.caret);
      }
      return;
    }

    const live = editorRef.current ? getDomSelectionOffsets(editorRef.current) : null;
    if (live) {
      reportSelection(live);
    }
  };

  const handleSelectionSync = () => {
    if (!editorRef.current) return;
    const live = getDomSelectionOffsets(editorRef.current);
    if (live) {
      reportSelection(live);
    }
  };

  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      {!value && placeholder ? (
        <span
          aria-hidden="true"
          data-ui="settings.filename-rules.placeholder"
          className={TOKEN_PLACEHOLDER_CLASS_NAME}
        >
          {placeholder}
        </span>
      ) : null}
      <div
        ref={editorRef}
        id={id}
        role="textbox"
        aria-multiline="false"
        aria-labelledby={ariaLabelledBy}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        tabIndex={disabled ? -1 : 0}
        data-ui="settings.filename-rules.template-input"
        data-value={value}
        onFocus={() => {
          onFocus?.();
          handleSelectionSync();
        }}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onKeyUp={handleSelectionSync}
        onInput={syncFromDomInput}
        onPaste={handlePaste}
        onCopy={handleCopy}
        onCut={handleCut}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
          syncFromDomInput();
        }}
        className={[
          'min-h-[30px] w-full min-w-0 flex-1 px-2 py-1',
          'text-[13px] leading-[22px] text-[var(--sniptale-color-text-primary)]',
          'outline-none break-words whitespace-pre-wrap',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-text',
        ].join(' ')}
      />
    </div>
  );
});
