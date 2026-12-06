import { useCallback, useEffect, useRef, useState } from 'react';

interface CssDraft {
  target: Element;
  label: string;
  text: string;
  acceptedText: string;
}

interface PendingCssApply {
  token: number;
  submittedText: string;
}

/** Keeps unapplied text and in-flight apply state tied to each target for one review-session lifetime. */
export function useDesignReviewCssDrafts(enabled: boolean) {
  const entries = useRef(new Map<Element, CssDraft>());
  const pending = useRef(new Map<Element, PendingCssApply>());
  const errors = useRef(new Map<Element, string>());
  const nextToken = useRef(1);
  const cancelEditor = useRef<(() => boolean) | null>(null);
  const [revision, setRevision] = useState(0);
  const publish = useCallback(() => setRevision((value) => value + 1), []);
  const read = useCallback(
    (target: Element | null) => (target ? (entries.current.get(target)?.text ?? '') : ''),
    []
  );
  const readError = useCallback(
    (target: Element | null) => (target ? (errors.current.get(target) ?? null) : null),
    []
  );
  const isPending = useCallback(
    (target: Element | null) => Boolean(target && pending.current.has(target)),
    []
  );
  const write = useCallback(
    (target: Element, label: string, text: string) => {
      const before = entries.current.get(target);
      const hadError = errors.current.delete(target);
      if (before?.text === text && !hadError) return;
      entries.current.set(target, {
        target,
        label,
        text,
        acceptedText: before?.acceptedText ?? '',
      });
      publish();
    },
    [publish]
  );
  const accept = useCallback(
    (target: Element, submittedText?: string) => {
      const draft = entries.current.get(target);
      if (!draft) return;
      const acceptedText = submittedText ?? draft.text;
      if (draft.acceptedText === acceptedText) return;
      entries.current.set(target, { ...draft, acceptedText });
      publish();
    },
    [publish]
  );
  const beginApply = useCallback(
    (target: Element, submittedText: string): number | null => {
      if (pending.current.has(target)) return null;
      const token = nextToken.current++;
      pending.current.set(target, { token, submittedText });
      errors.current.delete(target);
      publish();
      return token;
    },
    [publish]
  );
  const finishApply = useCallback(
    (target: Element, token: number, result: { ok: true } | { ok: false; error?: string }) => {
      const active = pending.current.get(target);
      if (!active || active.token !== token) return;
      pending.current.delete(target);
      if (result.ok) {
        errors.current.delete(target);
        const draft = entries.current.get(target);
        if (draft) {
          entries.current.set(target, { ...draft, acceptedText: active.submittedText });
        }
      } else if (result.error) {
        errors.current.set(target, result.error);
      }
      publish();
    },
    [publish]
  );
  const discard = useCallback(
    (target: Element) => {
      if (pending.current.has(target)) return;
      const deletedEntry = entries.current.delete(target);
      const deletedError = errors.current.delete(target);
      if (deletedEntry || deletedError) publish();
    },
    [publish]
  );
  const registerEditorCancel = useCallback((cancel: () => boolean) => {
    cancelEditor.current = cancel;
    return () => {
      if (cancelEditor.current === cancel) cancelEditor.current = null;
    };
  }, []);
  const cancelEditing = useCallback(() => cancelEditor.current?.() ?? false, []);
  useEffect(() => {
    if (enabled || (!entries.current.size && !pending.current.size && !errors.current.size)) return;
    entries.current.clear();
    pending.current.clear();
    errors.current.clear();
    cancelEditor.current = null;
    publish();
  }, [enabled, publish]);
  return {
    read,
    readError,
    isPending,
    write,
    accept,
    beginApply,
    finishApply,
    discard,
    registerEditorCancel,
    cancelEditing,
    items: Array.from(entries.current.values()).filter(
      (draft) => draft.text !== draft.acceptedText
    ),
    revision,
  };
}
