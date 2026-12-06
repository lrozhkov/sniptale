export function normalizePromptText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** Chromium's insertText command is an ordinary editor transaction and retains native Undo. */
export function insertPromptText(
  textarea: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string
): boolean {
  if (!textarea.isConnected || textarea.disabled || textarea.readOnly) return false;
  if (typeof textarea.ownerDocument.execCommand !== 'function') return false;
  textarea.focus({ preventScroll: true });
  const root = textarea.getRootNode() as Document | ShadowRoot;
  // The command edits the active document editor, not its textarea argument.
  if (root.activeElement !== textarea) return false;
  const before = textarea.value;
  const normalized = normalizePromptText(text);
  textarea.setSelectionRange(start, end);
  const expected =
    before.slice(0, textarea.selectionStart) + normalized + before.slice(textarea.selectionEnd);
  try {
    textarea.ownerDocument.execCommand('insertText', false, normalized);
  } catch {
    // Observe the actual editor value below, including partially completed native edits.
  }
  // Native maxlength or line-ending normalization may produce less than requested.
  // Never apply a second fallback over a real editor mutation.
  if (textarea.value === before && before !== expected) return false;
  const restoreEditorFocus = () => {
    const currentRoot = textarea.getRootNode() as Document | ShadowRoot;
    const active = currentRoot.activeElement;
    if (
      textarea.isConnected &&
      !textarea.disabled &&
      (!active || active === textarea || active === textarea.ownerDocument.body)
    ) {
      textarea.focus({ preventScroll: true });
    }
  };
  queueMicrotask(restoreEditorFocus);
  textarea.ownerDocument.defaultView?.requestAnimationFrame(restoreEditorFocus);
  return true;
}
