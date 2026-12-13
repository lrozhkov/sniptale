import { canOpenGalleryProject } from '../library/items/types';
import { canNavigateStandalone } from '../video-review/standalone-navigation';
import { flushSync } from 'react-dom';
import { loadGalleryLibrarySnapshot } from '../library/snapshot';
import { StandaloneSettings } from '../video-review/standalone-settings';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { editorLogEntry } from '@sniptale/runtime-contracts/video/editing';
import { createRuntimeLog } from '../../composition/persistence/diagnostics/runtime-log';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRecordingMediaId } from '../../features/media-hub/media-id';
import { importMediaHubBackup, inspectMediaHubBackup } from '../../workflows/media-hub-backup';
import { inspectMediaHubBackupV6 } from '../../workflows/media-hub-backup/v6/inspect';
import { importMediaFile } from '../library/actions/media-file-import';
import { VideoReview } from '../video-review';
import { GalleryApp } from './app-shell';

type Target = { aggregateId: string; sourceMediaId?: string };

async function restoreProject(file: File): Promise<Target> {
  const summary = await inspectMediaHubBackup(file);
  if (summary.conflicts.length) throw new Error('archive-conflict');
  const inspection = await inspectMediaHubBackupV6(file);
  const projects = [...(inspection.linkedProjectKinds ?? [])].filter(
    ([, kind]) => kind === 'video-review'
  );
  const aggregateId = projects[0]?.[0];
  if (projects.length !== 1 || !aggregateId) throw new Error('single-project-required');
  const result = await importMediaHubBackup(file, 'skip');
  if (result.skipped || !result.imported) throw new Error('archive-incomplete');
  return { aggregateId };
}

async function resolveTarget(input: { projectId: string } | { file: File }): Promise<Target> {
  if ('projectId' in input) return { aggregateId: input.projectId };
  const { file } = input;
  if (/\.zip$/i.test(file.name)) return restoreProject(file);
  const recordingId = await importMediaFile(file, new AbortController().signal);
  if (!recordingId) throw new Error('video-required');
  return {
    aggregateId: 'recording:quick-project:' + crypto.randomUUID(),
    sourceMediaId: createRecordingMediaId(recordingId),
  };
}

/** One host grant opens one editor, only after the normal database admission gate. */
export function StandaloneReview() {
  const [target, setTarget] = useState<Target | null>();
  const inLibrary = useRef(false);
  useLayoutEffect(() => {
    inLibrary.current = target === null;
  }, [target]);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const log = createRuntimeLog();
    async function diagnostics(input: unknown) {
      if (input === 'logs') {
        return (await log.read()).flatMap(({ time, source, level, context, message }) => {
          const result = editorLogEntry.safeParse({
            time,
            source,
            level,
            context: context === 'GalleryEntrypoint' ? 'editor' : context,
            message,
          });
          return result.success ? [result.data] : [];
        });
      }
      for (const entry of editorLogEntry.array().max(64).parse(input))
        log.append(entry, entry.context);
      return true;
    }
    let started = false;
    const open = async (
      input: Parameters<typeof resolveTarget>[0] | { archives: File[]; projectId?: string } | null
    ) => {
      if (started) throw new Error('already-open');
      started = true;
      if (input && 'archives' in input) {
        for (const archive of input.archives) await restoreProject(archive);
        input = input.projectId ? { projectId: input.projectId } : null;
      }
      if (!input) {
        // The host may request settings immediately after the library opens.
        flushSync(() => setTarget(null));
        return null;
      }
      const next = await resolveTarget(input);
      setTarget(next);
      return next.aggregateId;
    };
    let idleVersion = crypto.randomUUID();
    const nextSession = () => {
      idleVersion = crypto.randomUUID();
    };
    window.addEventListener('sniptale-session-change', nextSession);
    let importing = false;
    const importVideo = async (file: File, version: string, replace = false) => {
      const editor = (replace ? Reflect.get(window, 'sniptaleGalleryCommand') : undefined) as
        | { depart(version: string): void }
        | undefined;
      const check = () => {
        if (
          (!editor && (!inLibrary.current || idleVersion !== version)) ||
          editor !== Reflect.get(window, 'sniptaleGalleryCommand') ||
          Reflect.get(window, 'sniptaleLibraryCommand') !== library
        )
          throw new Error('stale');
        assertNavigation(Boolean(editor), true);
        editor?.depart(version);
      };
      if (importing) throw new Error('busy');
      check();
      importing = true;
      try {
        const next = await resolveTarget({ file });
        check();
        nextSession();
        flushSync(() => {
          setGeneration((id) => id + 1);
          setTarget(next);
        });
        return next.aggregateId;
      } finally {
        importing = false;
      }
    };
    function assertNavigation(editor: boolean, ownImport = false) {
      if (importing && !ownImport) throw new Error('busy');
      const dialogs = document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"]');
      if (
        [...dialogs].some(
          (node) => node.getAttribute('data-ui') !== 'gallery.videoReview.dialog'
        ) ||
        (!editor && dialogs.length) ||
        document.querySelector('header[aria-busy="true"]')
      )
        throw new Error('busy');
      if (!canNavigateStandalone()) throw new Error('save-required');
    }
    const handoff = async () => {
      const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
        | undefined
        | {
            (request: EditingRequest): Promise<{
              version: string;
              projectId: string;
              dirty: boolean;
              autosave: boolean;
              error?: string;
            }>;
            depart(version: string): void;
          };
      const check = () => {
        if (
          Reflect.get(window, 'sniptaleLibraryCommand') !== library ||
          editor !== Reflect.get(window, 'sniptaleGalleryCommand') ||
          (!editor && !inLibrary.current)
        )
          throw new Error('busy');
        assertNavigation(!!editor);
      };
      check();
      let active = null;
      if (editor) {
        let state = await editor({ type: 'project.inspect' });
        if (state.dirty) {
          if (!state.autosave || state.error) throw new Error('save-required');
          check();
          await editor({
            type: 'project.save',
            version: state.version,
            requestId: crypto.randomUUID(),
          });
          state = await editor({ type: 'project.inspect' });
        }
        check();
        editor.depart(state.version);
        active = state.projectId;
      }
      nextSession();
      flushSync(() => setTarget(undefined));
      return active;
    };
    const library = async (command: EditingRequest) => {
      const { nextItems } = await loadGalleryLibrarySnapshot({ includeRemote: false });
      const projects = nextItems.flatMap((item) =>
        item.type === 'quick-edit-project' && canOpenGalleryProject(item)
          ? [{ id: item.entityId, name: item.filename }]
          : []
      );
      const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
        | undefined
        | {
            (input: { type: 'project.inspect' }): Promise<{ version: string; projectId: string }>;
            depart(version: string): void;
          };

      const inspect = await editor?.({ type: 'project.inspect' });
      const version = inspect?.version ?? idleVersion;
      if (command.type === 'project.list')
        return { projects, active: inspect?.projectId ?? null, version };
      if (importing) throw new Error('busy');
      if (command.type !== 'project.open' && command.type !== 'project.close')
        throw new Error('invalid-request');
      if (command.version !== version || editor !== Reflect.get(window, 'sniptaleGalleryCommand'))
        throw new Error('stale');
      const active = command.type === 'project.open' ? command.projectId : null;
      if (active && !projects.some((item) => item.id === active))
        throw new Error('project-unavailable');
      if (!editor && !active) throw new Error('closed');
      assertNavigation(!!editor);
      editor?.depart(version);
      idleVersion = crypto.randomUUID();
      flushSync(() => {
        setGeneration((id) => id + 1);
        setTarget(active ? { aggregateId: active } : null);
      });
      return { active };
    };
    const fromLibrary = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      event.preventDefault();
      if (!inLibrary.current) return;
      void library({
        type: 'project.open',
        projectId: event.detail,
        version: idleVersion,
        requestId: crypto.randomUUID(),
      }).catch(() => undefined);
    };
    window.addEventListener('sniptale-open-project', fromLibrary);
    Object.defineProperty(window, 'sniptaleLibraryCommand', {
      configurable: true,
      value: Object.assign(library, {
        importVideo,
        diagnostics,
        handoff,
        session: () => idleVersion,
      }),
    });
    Object.defineProperty(window, 'sniptaleOpenReview', { configurable: true, value: open });
    return () => {
      window.removeEventListener('sniptale-open-project', fromLibrary);
      window.removeEventListener('sniptale-session-change', nextSession);
      Reflect.deleteProperty(window, 'sniptaleLibraryCommand');
      Reflect.deleteProperty(window, 'sniptaleOpenReview');
    };
  }, []);
  if (target === undefined) return null;
  return (
    <>
      <StandaloneSettings />
      {target ? (
        <VideoReview key={generation} {...target} onBack={() => setTarget(null)} />
      ) : (
        <GalleryApp key={generation} />
      )}
    </>
  );
}
