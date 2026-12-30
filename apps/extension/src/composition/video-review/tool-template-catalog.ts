import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { asAudioPreset, audioSnapshot } from '../../features/video/review/templates/audio';
import type {
  TemplateSnapshot,
  TemplateTool,
} from '../../features/video/review/templates/contract';
import { parseTemplateSnapshot } from '../../features/video/review/templates/registry';
import { asTextTemplate, textSnapshot } from '../../features/video/review/templates/text';
import type { TemplateWriteResult } from '../persistence/annotation-text-templates/storage';
import {
  createBrowserToolTemplateStorage,
  type SavedToolTemplate,
  type ToolTemplateCommand,
} from '../persistence/annotation-text-templates/tool-storage';

export type { SavedToolTemplate, TemplateWriteResult };

const codecs = {
  parseTemplateSnapshot,
  asTextTemplate,
  textSnapshot,
  asAudioPreset,
  audioSnapshot,
};
type Storage = ReturnType<typeof createBrowserToolTemplateStorage>;
type Catalog = Awaited<ReturnType<Storage['load']>>;
type Subscription = { storage: Storage; reload(): Promise<void> };
type Attempt = { signature: string; submit(): Promise<TemplateWriteResult> };

const emptyRecords: SavedToolTemplate[] = [];
const noDisabledIds: readonly string[] = [];

/** Observe the current tool across tabs. Writes use the revision captured when editing began. */
export function useToolTemplateCatalog(tool: TemplateTool | null) {
  const storage = useMemo(
    () => (tool ? createBrowserToolTemplateStorage(tool, codecs) : null),
    [tool]
  );
  const [published, setPublished] = useState<{ storage: Storage; catalog: Catalog | null }>();
  const [busy, setBusy] = useState(false);
  const active = useRef<Subscription | null>(null);
  const running = useRef(false);
  const retry = useRef<Attempt | null>(null);

  useEffect(() => {
    if (!storage) return;
    let generation = 0;
    const refresh = async () => {
      if (active.current?.storage !== storage) return;
      const request = ++generation;
      const catalog = await storage.load().catch(() => null);
      if (request === generation) setPublished({ storage, catalog });
    };
    active.current = { storage, reload: refresh };
    const stop = storage.subscribe(() => void refresh());
    void refresh();
    return () => {
      generation++;
      active.current = null;
      retry.current = null;
      stop();
    };
  }, [storage]);

  const reload = useCallback(async () => {
    await active.current?.reload();
  }, []);
  const catalog = published && published.storage === storage ? published.catalog : undefined;
  const status: 'loading' | 'ready' | 'unavailable' =
    catalog === undefined ? 'loading' : (catalog?.status ?? 'unavailable');
  const change = async (input: ToolTemplateCommand): Promise<TemplateWriteResult> => {
    const subscription = active.current;
    if (!catalog || subscription?.storage !== storage || running.current) return 'failed';
    running.current = true;
    setBusy(true);
    try {
      const command = structuredClone(input);
      // A lost acknowledgement must retry the same create identity and deletion fence.
      const signature =
        command.type === 'create' ? JSON.stringify([command.name, command.snapshot]) : '';
      const previous = retry.current;
      const attempt =
        previous && previous.signature === signature
          ? previous
          : { signature, submit: () => catalog.submit(command) };
      retry.current = signature ? attempt : null;
      const result = await attempt.submit();
      retry.current = null;
      return result;
    } catch {
      return 'failed';
    } finally {
      if (active.current === subscription) await reload();
      running.current = false;
      setBusy(false);
    }
  };

  return {
    records: catalog?.records ?? emptyRecords,
    disabledAudioIds: catalog?.disabledAudioIds ?? noDisabledIds,
    defaultAudioId: catalog?.defaultAudioId ?? null,
    status,
    busy,
    reload,
    create: (name: string, snapshot: TemplateSnapshot) =>
      change({ type: 'create', id: crypto.randomUUID(), name, snapshot }),
    update: (previous: SavedToolTemplate, name: string, snapshot: TemplateSnapshot) =>
      change({ type: 'update', previous, name, snapshot }),
    remove: (previous: SavedToolTemplate) => change({ type: 'delete', previous }),
  };
}
