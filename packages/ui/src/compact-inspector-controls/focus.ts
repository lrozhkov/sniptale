/** Resolve focus in the control's own document or shadow tree. */
export function hasFieldFocus(input: HTMLElement | null): boolean {
  if (!input) return false;
  const root = input.getRootNode();
  return (root instanceof ShadowRoot ? root : input.ownerDocument).activeElement === input;
}

/** Select on entry only. Later clicks and drags use the browser caret. */
export function selectFieldOnEntry(input: HTMLInputElement | HTMLTextAreaElement): void {
  if (input.readOnly || input.disabled || !input.value) return;
  if (input instanceof HTMLInputElement && !['text', 'search', 'url', 'tel'].includes(input.type)) {
    return;
  }
  const value = input.value;
  input.ownerDocument.defaultView?.requestAnimationFrame(() => {
    if (
      hasFieldFocus(input) &&
      !input.readOnly &&
      input.value === value &&
      input.selectionStart === input.selectionEnd
    ) {
      input.select();
    }
  });
}

function isFocusableTextInput(element: Element): element is HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) {
    return false;
  }

  const type = element.type || 'text';
  return ['email', 'number', 'password', 'search', 'tel', 'text', 'url'].includes(type);
}

function isVisibleInput(input: HTMLInputElement): boolean {
  if (
    input.disabled ||
    input.hidden ||
    input.getAttribute('aria-hidden') === 'true' ||
    input.closest('[hidden], [aria-hidden="true"]')
  ) {
    return false;
  }

  return true;
}

function resolveFocusScope(input: HTMLInputElement): ParentNode {
  return (
    input.closest('form') ??
    input.closest('[data-ui="shared.ui.compact-inspector.panel"]') ??
    input.closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')?.parentElement ??
    input.parentElement ??
    document
  );
}

export function focusNextCompactInput(input: HTMLInputElement): void {
  const scope = resolveFocusScope(input);
  const inputs = Array.from(scope.querySelectorAll('input')).filter(
    (candidate): candidate is HTMLInputElement =>
      isFocusableTextInput(candidate) && isVisibleInput(candidate)
  );
  const currentIndex = inputs.indexOf(input);
  const nextInput = currentIndex >= 0 ? inputs[currentIndex + 1] : undefined;

  if (nextInput) {
    nextInput.focus();
    nextInput.select?.();
    return;
  }

  input.blur();
}
