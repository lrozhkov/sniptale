import { useEffect, useRef, useState } from 'react';

/** Temporary voice mode returns to the corresponding newly rendered text trigger. */
export function useReviewTextFormMode<T extends HTMLElement>(scope?: string) {
  const [ids, setIds] = useState<readonly string[] | null>(null);
  const [kind, setKind] = useState<'voice' | 'rewrite' | 'subtitles'>('voice');
  const [wholeDocument, setWholeDocument] = useState(false);
  const [sourceFragmentId, setSourceFragmentId] = useState<string | null>(null);
  const root = useRef<T>(null);
  const returnKey = useRef<string | null>(null);
  useEffect(() => {
    returnKey.current = null;
    setIds(null);
    setSourceFragmentId(null);
  }, [scope]);
  const restoreFocus = () => {
    if (returnKey.current === null || root.current?.closest('[inert],[hidden]')) return null;
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>(
      'button[data-text-voice-trigger]:not(:disabled)'
    );
    const trigger =
      buttons &&
      [...buttons].find((button) => button.dataset['textVoiceTrigger'] === returnKey.current);
    const fallback = root.current?.querySelector<HTMLElement>(
      'textarea:not(:disabled), input:not(:disabled):not([type="checkbox"]), button:not(:disabled)'
    );
    const target = trigger ?? fallback ?? null;
    if (target) returnKey.current = null;
    return target;
  };
  useEffect(() => {
    if (!ids) restoreFocus()?.focus();
  }, [ids]);
  return {
    root,
    restoreFocus,
    clearReturnKey: () => {
      returnKey.current = null;
    },
    ids,
    kind,
    wholeDocument,
    sourceFragmentId,
    open: (
      selected: readonly string[],
      key: string,
      form: 'voice' | 'rewrite' | 'subtitles' = 'voice',
      whole = false,
      fragmentId: string | null = null
    ) => {
      returnKey.current = key;
      setKind(form);
      setWholeDocument(whole);
      setSourceFragmentId(fragmentId);
      setIds([...selected]);
    },
    close: () => {
      setIds(null);
      setSourceFragmentId(null);
    },
  };
}
