import { Fragment, useEffect, useRef, useState } from 'react';

// Surface styles disable selection on descendants; each prose node must explicitly opt in.
const proseSelection = { userSelect: 'text', WebkitUserSelect: 'text', cursor: 'text' } as const;
const trackSelectionClasses = [
  'selection:bg-[color-mix(in_srgb,var(--sniptale-color-canvas-selection)_55%,transparent)]',
  'selection:text-[var(--sniptale-color-text-primary)]',
] as const;
const trackSelectedPhraseClasses = [
  'bg-[color-mix(in_srgb,var(--sniptale-color-accent)_12%,transparent)]',
  'shadow-[inset_0_-1.5px_0_color-mix(in_srgb,var(--sniptale-color-accent)_55%,transparent)]',
  'hover:bg-[color-mix(in_srgb,var(--sniptale-color-accent)_18%,transparent)]',
] as const;

/** A readable text projection. Runtime consumers own phrase clocks, actions and durable edits. */
export function TextDocument(props: {
  label: string;
  phrases: readonly { id: string; text: string; unavailable?: boolean | undefined }[];
  selectedIds: readonly string[];
  onSelection(ids: string[]): void;
  onActivate(id: string): void;
  /** Opt-in roving tabIndex and arrow navigation (used by Gallery; default preserves Video Editor semantics). */
  keyboardMode?: 'default' | 'roving' | undefined;
  /** Opt-in reading surface styling for Gallery Track; default preserves Video Editor and speech visuals. */
  appearance?: 'default' | 'track' | undefined;
  /** Optional edit handler invoked on Enter in roving mode after selection/activation. */
  onEdit?: ((id: string) => void) | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const dragged = useRef(false);
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const detachPointer = useRef<(() => void) | null>(null);
  const onSelectionRef = useRef(props.onSelection);
  onSelectionRef.current = props.onSelection;
  const trackAppearance = props.appearance === 'track';
  const trackAppearanceRef = useRef(trackAppearance);
  trackAppearanceRef.current = trackAppearance;
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const roving = props.keyboardMode === 'roving';
  const activeTabId = roving
    ? (props.phrases.find((item) => item.id === focusedId)?.id ??
      props.phrases.find((item) => props.selectedIds.includes(item.id))?.id ??
      props.phrases[0]?.id ??
      null)
    : null;

  const focusPhrase = (id: string) => {
    setFocusedId(id);
    const target = [
      ...(root.current?.querySelectorAll<HTMLElement>('[data-text-phrase-id]') ?? []),
    ].find((node) => node.dataset['textPhraseId'] === id);
    target?.focus({ preventScroll: false });
  };

  const selectRange = () => {
    const selection = root.current?.ownerDocument.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    const range = selection.getRangeAt(0);
    const ids = [...(root.current?.querySelectorAll<HTMLElement>('[data-text-phrase-id]') ?? [])]
      .filter((node) => {
        if (!range.intersectsNode(node)) return false;
        const overlap = node.ownerDocument.createRange();
        overlap.selectNodeContents(node);
        if (range.compareBoundaryPoints(Range.START_TO_START, overlap) > 0)
          overlap.setStart(range.startContainer, range.startOffset);
        if (range.compareBoundaryPoints(Range.END_TO_END, overlap) < 0)
          overlap.setEnd(range.endContainer, range.endOffset);
        const text = overlap.toString();
        return trackAppearanceRef.current ? /\S/u.test(text) : text.length > 0;
      })
      .flatMap((node) => node.dataset['textPhraseId'] ?? []);
    if (!ids.length) return false;
    onSelectionRef.current(ids);
    return true;
  };

  useEffect(
    () => () => {
      detachPointer.current?.();
      detachPointer.current = null;
    },
    []
  );

  const singlePhrase = props.phrases.length === 1;

  return (
    <div
      ref={root}
      data-ui="text-document"
      data-appearance={trackAppearance ? 'track' : undefined}
      style={proseSelection}
      aria-label={props.label}
      className={[
        'min-w-0 cursor-text select-text whitespace-pre-wrap break-words',
        '[font-family:var(--sniptale-font-document-sans)] text-sm',
        trackAppearance ? 'leading-[1.65]' : 'leading-relaxed',
        'text-[var(--sniptale-color-text-primary)]',
        ...(trackAppearance ? trackSelectionClasses : []),
      ]
        .filter(Boolean)
        .join(' ')}
      onPointerDown={(event) => {
        detachPointer.current?.();
        detachPointer.current = null;
        dragged.current = false;
        if (event.button !== 0) {
          pointer.current = null;
          return;
        }
        pointer.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
        };
        const doc = root.current?.ownerDocument;
        if (!doc) return;
        // Track drag release outside the document without pointer capture so native selection works.
        const onMove = (e: PointerEvent) => {
          const start = pointer.current;
          if (
            start &&
            start.id === e.pointerId &&
            Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 3
          ) {
            start.moved = true;
          }
        };
        const cleanup = () => {
          doc.removeEventListener('pointermove', onMove, true);
          doc.removeEventListener('pointerup', onUp, true);
          doc.removeEventListener('pointercancel', onCancel, true);
          if (detachPointer.current === cleanup) detachPointer.current = null;
        };
        const onUp = (e: PointerEvent) => {
          const start = pointer.current;
          if (start && start.id !== e.pointerId) return;
          cleanup();
          pointer.current = null;
          if (start?.moved) {
            selectRange();
            // A moved drag must never seek on a subsequent click.
            dragged.current = true;
          } else {
            dragged.current = false;
          }
        };
        const onCancel = (e: PointerEvent) => {
          if (pointer.current && pointer.current.id !== e.pointerId) return;
          cleanup();
          pointer.current = null;
          dragged.current = false;
        };
        doc.addEventListener('pointermove', onMove, true);
        doc.addEventListener('pointerup', onUp, true);
        doc.addEventListener('pointercancel', onCancel, true);
        detachPointer.current = cleanup;
      }}
      onCopy={selectRange}
    >
      {props.phrases.map((phrase, index) => {
        const selected = props.selectedIds.includes(phrase.id);
        const needsSeparator =
          index > 0 && !/\s$/u.test(props.phrases[index - 1]!.text) && !/^\s/u.test(phrase.text);
        return (
          <Fragment key={phrase.id}>
            {needsSeparator && !trackAppearance ? ' ' : null}
            <span
              role="button"
              data-local-space-activation="true"
              tabIndex={roving ? (phrase.id === activeTabId ? 0 : -1) : 0}
              aria-pressed={selected}
              aria-disabled={phrase.unavailable || undefined}
              data-text-phrase-id={phrase.id}
              style={proseSelection}
              className={[
                singlePhrase ? 'block w-full' : 'box-decoration-clone',
                'cursor-text rounded-sm outline-none',
                'focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
                ...(trackAppearance
                  ? ['py-[1px]', ...trackSelectionClasses]
                  : ['hover:bg-[var(--sniptale-color-surface-hover)]']),
                ...(selected
                  ? trackAppearance
                    ? trackSelectedPhraseClasses
                    : ['bg-[var(--sniptale-color-surface-hover)]']
                  : trackAppearance
                    ? ['hover:bg-[var(--sniptale-color-surface-hover)]']
                    : []),
              ]
                .filter(Boolean)
                .join(' ')}
              onFocus={() => {
                if (roving) setFocusedId(phrase.id);
              }}
              onClick={(event) => {
                if (dragged.current) {
                  dragged.current = false;
                  return;
                }
                if (roving) setFocusedId(phrase.id);
                if (event.shiftKey && anchor.current) {
                  const from = props.phrases.findIndex((item) => item.id === anchor.current);
                  if (from < 0) anchor.current = phrase.id;
                  props.onSelection(
                    from < 0
                      ? [phrase.id]
                      : props.phrases
                          .slice(Math.min(from, index), Math.max(from, index) + 1)
                          .map((item) => item.id)
                  );
                } else if (event.ctrlKey || event.metaKey) {
                  props.onSelection(
                    props.selectedIds.includes(phrase.id)
                      ? props.selectedIds.filter((id) => id !== phrase.id)
                      : [...props.selectedIds, phrase.id]
                  );
                  anchor.current = phrase.id;
                } else {
                  anchor.current = phrase.id;
                  props.onSelection([phrase.id]);
                  if (!phrase.unavailable) props.onActivate(phrase.id);
                }
              }}
              onKeyDown={(event) => {
                if (roving) {
                  if (
                    event.key === 'ArrowDown' ||
                    event.key === 'ArrowUp' ||
                    event.key === 'Home' ||
                    event.key === 'End'
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    const nextIndex =
                      event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? props.phrases.length - 1
                          : event.key === 'ArrowDown'
                            ? Math.min(props.phrases.length - 1, index + 1)
                            : Math.max(0, index - 1);
                    const target = props.phrases[nextIndex];
                    if (target) focusPhrase(target.id);
                    return;
                  }
                }
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.stopPropagation();
                if (event.repeat) return;
                if (roving) setFocusedId(phrase.id);
                anchor.current = phrase.id;
                props.onSelection([phrase.id]);
                if (!phrase.unavailable) props.onActivate(phrase.id);
                if (roving && event.key === 'Enter' && !phrase.unavailable) {
                  props.onEdit?.(phrase.id);
                }
              }}
            >
              {/* Chromium can anchor a wrapped line to the preceding synthetic space. Keep that
                  space inside the phrase and collapse it at wraps, without changing authored text. */}
              {needsSeparator && trackAppearance ? (
                <span style={{ whiteSpace: 'normal' }}> </span>
              ) : null}
              {phrase.text}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}
