import { useContext, useEffect, useRef, useState } from 'react';
import { importSequenceVideo } from './sequence-import';
import { ReviewPresentationContext } from './review-resources';

/** A sequence references a saved original even if the user later cancels placement. */
export function useSequenceImport(onSaved: (id: string, filename: string, file: File) => void) {
  const connection = useContext(ReviewPresentationContext);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [duplicate, setDuplicate] = useState<File | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => pending.current?.abort(), [connection]);
  async function upload(file: File, copy = false) {
    if (pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setDuplicate(null);
    setFailed(false);
    try {
      const id = connection
        ? await connection.importVideo?.(file, copy, signal)
        : await importSequenceVideo(file, copy, signal);
      signal.throwIfAborted();
      if (!id) throw Error('video-required');
      if (id === 'duplicate') setDuplicate(file);
      else onSaved(id, file.name, file);
    } catch {
      if (!signal.aborted) setFailed(true);
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  return { busy, failed, duplicate, upload, available: !connection || !!connection.importVideo };
}
