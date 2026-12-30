import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { translate } from '../../platform/i18n';
import { serverJournal } from './server-journal';
import { useGalleryMaintenance } from '../state/useGalleryLibraryState';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { serverViews } from './server-views';
import { getLibraryTrashStorageBytes } from '../../composition/persistence/library-lifecycle';
import { serverEffect } from './server-effects';
import { readCatalogResource } from '../video-review/project-resources';
import { serverSettings } from './server-settings';
import {
  archiveRecovery,
  serverBackup,
  inspectLibraryExport,
  exportLibraryArchive,
} from './server-backup';
import { originalTarget } from '../library/preview/original';
import { canEditVideo } from '../library/review-target';
import { isNativeEditingRootReady } from '../../workflows/sync-transfer/native-residency';
import {
  libraryPreviews,
  libraryDetails,
  libraryDownload,
  applyConnectedFolderChange,
  readConnectedFolders,
  applyLibraryChange,
  libraryVersions,
} from './server-library';
import { inspectMediaFileConflicts } from '../library/actions/media-file-conflicts';
import { ensureGalleryItemThumbnail } from '../library/items/thumbnails';
import { blobToDataUrl } from '../../platform/media-utils/data-url';
import { canOpenGalleryProject, type GalleryItem } from '../library/items/types';
import { canNavigateStandalone } from '../../composition/video-review/standalone-navigation';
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
import {
  createDuplicateProjectAttemptTracker,
  duplicateReviewProject,
  resolveDuplicateSourceMediaId,
} from '../../workflows/video-review/duplicate-project';
import { ServerReview } from './server-review';
import { VideoReview } from '../../composition/video-review';
import { GalleryApp } from './app-shell';

type Target = { aggregateId: string; sourceMediaId?: string };

function localVideo(rootId: string) {
  return isNativeEditingRootReady({ rootKind: 'media', rootId }, 'original').catch(() => false);
}

async function restoreProject(file: File): Promise<Target> {
  const summary = await inspectMediaHubBackup(file);
  if (summary.conflicts.length) throw new Error('archive-conflict');
  const inspection = await inspectMediaHubBackupV6(file, readSpeedRamps);
  const projects = [...(inspection.linkedProjectKinds ?? [])].filter(
    ([, kind]) => kind === 'video-review'
  );
  const aggregateId = projects[0]?.[0];
  if (projects.length !== 1 || !aggregateId) throw new Error('single-project-required');
  if (inspection.unsupportedReviews?.has(aggregateId)) throw new Error('unsupported-version');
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
function maintenanceFailure() {
  window.dispatchEvent(new Event('sniptale-maintenance-failed'));
}
export function StandaloneReview() {
  const [target, setTarget] = useState<Target | null>();
  const inLibrary = useRef(false);
  useLayoutEffect(() => {
    inLibrary.current = target === null;
  }, [target]);
  const [generation, setGeneration] = useState(0);
  const [candidate, setCandidate] = useState<{
    target: Target;
    admission: PromiseWithResolvers<void>;
  } | null>(null);
  const server = Reflect.get(window, 'sniptaleProjectHost') === true;
  const [loadedGeneration, setLoadedGeneration] = useState<string>();
  useGalleryMaintenance(server && target === null && !!loadedGeneration, maintenanceFailure);
  useEffect(() => {
    if (!server || target !== null || !loadedGeneration) return;
    return subscribeToMediaHubEvents(() => {
      window.dispatchEvent(new Event('sniptale-maintenance-changed'));
    });
  }, [server, target, loadedGeneration]);
  useEffect(() => {
    const log = createRuntimeLog();
    const journal = server
      ? serverJournal(() => window.dispatchEvent(new Event('sniptale-journal-changed')))
      : undefined;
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
    let catalog = new Map<string, GalleryItem>();
    let catalogEpoch = 0;
    let offered = new Map<string, string>();
    const views = serverViews();
    const versions = libraryVersions();
    const materials = libraryVersions();
    const duplicateAttempt = createDuplicateProjectAttemptTracker();
    let createdCopy: { generation: string; version: string; aggregateId: string } | undefined;
    const backup = serverBackup();
    const recovery = archiveRecovery();
    window.addEventListener('sniptale-maintenance-changed', backup.clear);
    const previews = libraryPreviews((generation, id) =>
      inLibrary.current && generation === idleVersion ? catalog.get(id) : undefined
    );
    const nextSession = () => {
      recovery.clear();
      backup.clear();
      previews.clear();
      views.clear();
      setLoadedGeneration(undefined);
      versions.publish([]);
      materials.publish([]);
      offered.clear();
      duplicateAttempt.clear();
      createdCopy = undefined;
      catalog.clear();
      idleVersion = crypto.randomUUID();
    };
    window.addEventListener('sniptale-session-change', nextSession);
    let importing = false;
    async function switchTarget(next: Target | null, check: () => void) {
      const admission = server && next ? Promise.withResolvers<void>() : null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (admission && next) {
          timer = setTimeout(() => admission.reject(Error('project-unavailable')), 30000);
          flushSync(() => setCandidate({ target: next, admission }));
          await admission.promise;
          check();
        }
        nextSession();
        flushSync(() => {
          setGeneration((id) => id + 1);
          setTarget(next);
          setCandidate(null);
        });
      } catch (error) {
        flushSync(() => setCandidate(null));
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }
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
        backup.clear();
        const next = await resolveTarget({ file });
        check();
        await switchTarget(next, check);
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
    const library = async (command: EditingRequest, owner?: string) => {
      if (command.type === 'project.copy') {
        const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
          | { viewVersion(): string }
          | undefined;
        if (!editor) throw Error('closed');
        const active = await duplicate(idleVersion, editor.viewVersion(), {
          version: command.version,
          owner,
        });
        return { active };
      }
      if (command.type === 'project.fromLibrary') {
        if (!inLibrary.current || Reflect.get(window, 'sniptaleGalleryCommand'))
          throw Error('library-required');
        return { active: await create(command.version, command.mediaId, true) };
      }
      const generation = idleVersion;
      const epoch = catalogEpoch;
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
      if (command.type === 'project.list') {
        const current = { projects, active: inspect?.projectId ?? null, version };
        if (!command.materials) return current;
        if (editor || !inLibrary.current) throw Error('library-required');
        const check = () => {
          checkLibrary(generation);
          if (epoch !== catalogEpoch || importing) throw Error('busy');
        };
        check();
        const available = [];
        const listed = new Map<string, string>();
        // A revision identifies only this offer. Do not expose source IDs or private metadata.
        for (const item of materials.publish(nextItems.filter(canEditVideo))) {
          const mediaId = item.entityId ?? item.id;
          if (await localVideo(mediaId)) {
            available.push({ id: item.libraryRevision, name: item.filename });
            listed.set(item.libraryRevision, mediaId);
          }
          check();
        }
        offered = listed;
        return { ...current, materials: available };
      }
      if (importing) throw new Error('busy');
      if (command.type !== 'project.open' && command.type !== 'project.close')
        throw new Error('invalid-request');
      if (command.version !== version || editor !== Reflect.get(window, 'sniptaleGalleryCommand'))
        throw new Error('stale');
      const active = command.type === 'project.open' ? command.projectId : null;
      if (active && !projects.some((item) => item.id === active))
        throw new Error('project-unavailable');
      if (!editor && !active) throw new Error('closed');
      const opening = idleVersion;
      const check = () => {
        if (
          opening !== idleVersion ||
          editor !== Reflect.get(window, 'sniptaleGalleryCommand') ||
          Reflect.get(window, 'sniptaleLibraryCommand') !== library
        )
          throw Error('stale');
        assertNavigation(!!editor, true);
        editor?.depart(version);
      };
      check();
      importing = true;
      try {
        await switchTarget(active ? { aggregateId: active } : null, check);
      } finally {
        importing = false;
      }
      if (!active && Reflect.get(window, 'sniptaleProjectHost') === true)
        window.dispatchEvent(new Event('sniptale-session-change'));
      return { active };
    };
    function checkLibrary(generation: string) {
      if (
        !inLibrary.current ||
        generation !== idleVersion ||
        Reflect.get(window, 'sniptaleLibraryCommand') !== library
      )
        throw Error('stale');
    }
    async function details(generation: string, kind: 'projects' | 'metadata', id: string) {
      checkLibrary(generation);
      const result = await libraryDetails(catalog, kind, id);
      checkLibrary(generation);
      return result;
    }
    async function duplicate(
      generation: string,
      version: string,
      agent?: { version: string; owner: string | undefined }
    ) {
      const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
        | undefined
        | {
            (input: { type: 'project.inspect' }): Promise<{ version: string }>;
            savedSnapshot(
              version: string
            ): import('../../composition/persistence/review-workspaces/contracts').VideoWorkspaceSnapshot;
            viewVersion(): string;
            guardCopy(owner?: string): void;
            depart(version: string): void;
          };
      if (importing) throw Error('busy');
      if (!editor) throw Error('stale');
      const check = () => {
        if (
          generation !== idleVersion ||
          editor !== Reflect.get(window, 'sniptaleGalleryCommand') ||
          Reflect.get(window, 'sniptaleLibraryCommand') !== library ||
          editor.viewVersion() !== version
        )
          throw Error('stale');
        if (agent) editor.guardCopy(agent.owner);
        assertNavigation(true, true);
      };
      check();
      importing = true;
      try {
        const command = agent ?? (await editor({ type: 'project.inspect' }));
        const depart = () => {
          check();
          editor.depart(command.version);
        };
        depart();
        if (createdCopy?.generation !== generation || createdCopy.version !== version) {
          const snapshot = editor.savedSnapshot(version);
          const { workspace } = snapshot;
          const newProjectId = duplicateAttempt.acquire(
            workspace.aggregateId,
            workspace.revision,
            resolveDuplicateSourceMediaId(snapshot)
          );
          const result = await duplicateReviewProject({
            aggregateId: workspace.aggregateId,
            newProjectId,
            expectedGeneration: workspace.generation,
            expectedRevision: workspace.revision,
            expectedSourceAssetId: workspace.sourceAssetId,
            copyLabel: translate('gallery.videoReview.projectCopySuffix'),
          });
          createdCopy = { generation, version, aggregateId: result.aggregateId };
        }
        depart();
        const { aggregateId } = createdCopy;
        await switchTarget({ aggregateId }, depart);
        return aggregateId;
      } finally {
        importing = false;
      }
    }
    async function create(generation: string, id: string, listed = false) {
      const check = () => {
        checkLibrary(generation);
        if (listed && Reflect.get(window, 'sniptaleGalleryCommand')) throw Error('stale');
        assertNavigation(false, true);
      };
      if (importing) throw Error('busy');
      check();
      importing = true;
      try {
        let item = catalog.get(id);
        if (listed) {
          const mediaId = offered.get(id);
          if (!mediaId || !(await localVideo(mediaId))) throw Error('project-unavailable');
          check();
          // Recheck identity after the file read. The same row can now hold another original.
          const { nextItems } = await loadGalleryLibrarySnapshot({ includeRemote: false });
          check();
          item = materials
            .publish(nextItems.filter(canEditVideo))
            .find((entry) => entry.libraryRevision === id);
        }
        const target = originalTarget(item);
        await switchTarget(target, check);
        return target.aggregateId;
      } finally {
        importing = false;
      }
    }
    async function archiveSummary(generation: string, options: unknown) {
      checkLibrary(generation);
      const result = await inspectLibraryExport(options);
      checkLibrary(generation);
      return result;
    }
    let exporting: { ticket: string; controller: AbortController } | undefined;
    async function archive(generation: string, version: string, change: { ticket: string }) {
      if (importing || exporting) throw Error('busy');
      if (generation !== idleVersion) throw Error('stale');
      const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
        | {
            savedSnapshot(
              version: string
            ): ReturnType<
              import('../../composition/video-review/use-session').LoadedReview['session']['getSnapshot']
            >['snapshot'];
          }
        | undefined;
      if (!editor) checkLibrary(generation);
      const snapshot = editor?.savedSnapshot(version);
      const controller = new AbortController();
      exporting = { ticket: change.ticket, controller };
      importing = true;
      try {
        return await recovery.start(
          change.ticket,
          exportLibraryArchive(change, controller.signal, snapshot)
        );
      } finally {
        importing = false;
        exporting = undefined;
      }
    }
    function restoreStatus(generation: string, ticket: string, cancel: boolean) {
      if (generation === idleVersion && exporting?.ticket === ticket) {
        if (cancel) exporting.controller.abort();
        return null;
      }
      checkLibrary(generation);
      return backup.status(ticket, cancel);
    }
    async function restore(
      generation: string,
      ticket: string,
      strategy: Parameters<typeof backup.restore>[1]
    ) {
      checkLibrary(generation);
      if (importing) throw Error('busy');
      importing = true;
      try {
        const result = await backup.restore(ticket, strategy);
        nextSession();
        return { ...result, generation: idleVersion };
      } finally {
        importing = false;
      }
    }
    async function media(
      generation: string,
      file: File,
      action: 'inspect' | 'import' | 'inspect-archive'
    ) {
      checkLibrary(generation);
      if (importing) throw Error('busy');
      importing = true;
      try {
        if (action === 'inspect-archive') return await backup.inspect(file);
        if (action === 'inspect') {
          const { conflicts } = await inspectMediaFileConflicts([file], [...catalog.values()]);
          return conflicts.length > 0;
        }
        backup.clear();
        return await importMediaFile(file, new AbortController().signal);
      } finally {
        importing = false;
      }
    }
    async function libraryChange(generation: string, input: unknown) {
      checkLibrary(generation);
      if (importing) throw Error('busy');
      importing = true;
      catalogEpoch++;
      try {
        backup.clear();
        return await applyLibraryChange(versions, catalog, input);
      } finally {
        importing = false;
        catalogEpoch++;
      }
    }
    async function snapshot(generation: string) {
      const epoch = catalogEpoch;
      checkLibrary(generation);
      const { estimate, nextItems } = await loadGalleryLibrarySnapshot({ includeRemote: false });
      const result = { estimate: await estimate, nextItems };
      checkLibrary(generation);
      if (epoch !== catalogEpoch || importing) throw Error('busy');
      catalog = new Map(nextItems.map((item) => [item.id, item]));
      if (server) setLoadedGeneration(generation);
      return { ...result, nextItems: versions.publish(nextItems) };
    }
    async function thumbnail(generation: string, id: string) {
      const item = catalog.get(id);
      if (!item || !inLibrary.current || generation !== idleVersion) return null;
      const thumbnail = await ensureGalleryItemThumbnail(item);
      if (
        !thumbnail ||
        thumbnail.blob.size > 1024 * 1024 ||
        !/^image\/(png|jpeg|webp)$/.test(thumbnail.blob.type)
      )
        return null;
      const { blob, ...info } = thumbnail;
      const url = await blobToDataUrl(blob);
      return generation === idleVersion && inLibrary.current && catalog.get(id) === item
        ? { ...info, url }
        : null;
    }
    async function navigate(
      generation: string,
      version: string,
      id: string | null,
      newProject = false,
      sourceId?: string
    ) {
      const editor = Reflect.get(window, 'sniptaleGalleryCommand') as
        | undefined
        | {
            (input: { type: 'project.inspect' }): Promise<{ version: string }>;
            viewVersion(): string;
            originalId(sourceId?: string): string;
            depart(version: string): void;
          };
      function check() {
        if (
          generation !== idleVersion ||
          Reflect.get(window, 'sniptaleLibraryCommand') !== library ||
          editor !== Reflect.get(window, 'sniptaleGalleryCommand') ||
          (editor
            ? id !== null || editor.viewVersion() !== version
            : !inLibrary.current || !id || version !== idleVersion)
        )
          throw Error('stale');
      }
      check();
      const commandVersion = editor
        ? (await editor({ type: 'project.inspect' })).version
        : idleVersion;
      check();
      if (newProject) {
        if (!editor) throw Error('stale');
        if (importing) throw Error('busy');
        const depart = () => {
          check();
          assertNavigation(true, true);
          editor.depart(commandVersion);
        };
        const sourceMediaId = editor.originalId(sourceId);
        depart();
        const kind = sourceMediaId.split(':', 1)[0];
        importing = true;
        try {
          await switchTarget(
            { aggregateId: kind + ':quick-project:' + crypto.randomUUID(), sourceMediaId },
            depart
          );
          return;
        } finally {
          importing = false;
        }
      }
      const fields = { version: commandVersion, requestId: crypto.randomUUID() };
      return library(
        id === null
          ? { ...fields, type: 'project.close' }
          : { ...fields, type: 'project.open', projectId: id }
      );
    }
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
        async catalogResource(generation: string, query: unknown) {
          if (!server || generation !== idleVersion) throw Error('stale');
          const result = await readCatalogResource(query);
          if (generation !== idleVersion) throw Error('stale');
          return result?.value;
        },
        async effect(generation: string, raw: unknown, file?: File) {
          if (!server || generation !== idleVersion) throw Error('stale');
          if (importing) throw Error('busy');
          importing = true;
          try {
            backup.clear();
            return await serverEffect(raw, file);
          } finally {
            importing = false;
          }
        },
        configure(generation: string, raw: unknown, authorized?: () => Promise<boolean>) {
          const current = () =>
            server &&
            generation === idleVersion &&
            Reflect.get(window, 'sniptaleLibraryCommand') === library;
          if (!current()) throw Error('stale');
          return serverSettings(
            raw,
            authorized ? async () => (await authorized()) && current() : undefined
          );
        },
        async retention(generation: string, input: { patch: unknown; expected: unknown }) {
          checkLibrary(generation);
          if (importing) throw Error('busy');
          importing = true;
          try {
            backup.clear();
            return await serverSettings({
              action: 'retention',
              patch: input.patch,
              expected: input.expected,
            });
          } finally {
            importing = false;
          }
        },
        async views(generation: string, input?: unknown) {
          checkLibrary(generation);
          if (input === undefined) {
            const result = await views.read();
            checkLibrary(generation);
            return result;
          }
          if (importing) throw Error('busy');
          importing = true;
          try {
            backup.clear();
            return await views.write(input);
          } finally {
            importing = false;
          }
        },
        async trashSize(generation: string) {
          checkLibrary(generation);
          const bytes = await getLibraryTrashStorageBytes();
          checkLibrary(generation);
          return bytes;
        },
        async readFolders(generation: string, input: unknown) {
          const check = () => {
            if (
              generation !== idleVersion ||
              Reflect.get(window, 'sniptaleLibraryCommand') !== library
            )
              throw Error('stale');
          };
          check();
          const result = await readConnectedFolders(input, inLibrary.current);
          check();
          return result;
        },
        async folderChange(generation: string, input: unknown) {
          checkLibrary(generation);
          if (importing) throw Error('busy');
          importing = true;
          catalogEpoch++;
          try {
            backup.clear();
            const result = await applyConnectedFolderChange(versions, catalog, input);
            checkLibrary(generation);
            return result;
          } finally {
            importing = false;
            catalogEpoch++;
          }
        },
        async download(generation: string, input: unknown) {
          checkLibrary(generation);
          if (importing || exporting) throw Error('busy');
          const ticket =
            input &&
            typeof input === 'object' &&
            'ticket' in input &&
            typeof input.ticket === 'string'
              ? input.ticket
              : crypto.randomUUID();
          const controller = new AbortController();
          importing = true;
          exporting = { controller, ticket };
          try {
            const result = await libraryDownload(versions, catalog, input, controller.signal);
            checkLibrary(generation);
            return result;
          } finally {
            exporting = undefined;
            importing = false;
          }
        },
        snapshot,
        libraryChange,
        navigate,
        thumbnail,
        media,
        create,
        duplicate,
        details,
        restore,
        restoreStatus,
        archive,
        archiveSummary,
        archiveRecovery(generation: string, ticket?: string, done = false) {
          if (generation !== idleVersion) throw Error('stale');
          if (!ticket) return recovery.pending();
          if (done) return recovery.clear(ticket);
          return recovery.file(ticket);
        },
        preview: previews.preview,
        previewBytes: previews.previewBytes,
        importVideo,
        journal(generation: string, archive: boolean) {
          if (!journal || generation !== idleVersion) throw Error('stale');
          return archive ? journal.archive() : journal.read();
        },
        diagnostics,
        handoff,
        session: () => idleVersion,
        inLibrary: () => inLibrary.current,
      }),
    });
    Object.defineProperty(window, 'sniptaleOpenReview', { configurable: true, value: open });
    return () => {
      journal?.dispose();
      recovery.clear();
      backup.clear();
      window.removeEventListener('sniptale-maintenance-changed', backup.clear);
      window.removeEventListener('sniptale-open-project', fromLibrary);
      window.removeEventListener('sniptale-session-change', nextSession);
      Reflect.deleteProperty(window, 'sniptaleLibraryCommand');
      Reflect.deleteProperty(window, 'sniptaleOpenReview');
    };
  }, [server]);
  if (target === undefined) return null;
  if (server)
    return (
      <>
        {target && <ServerReview key={generation} {...target} />}
        {candidate && (
          <ServerReview
            key={generation + 1}
            {...candidate.target}
            admission={candidate.admission}
          />
        )}
      </>
    );
  return (
    <>
      <StandaloneSettings />
      {target ? (
        <VideoReview
          key={generation}
          {...target}
          requireExisting={!target.sourceMediaId}
          onBack={() => setTarget(null)}
        />
      ) : (
        <GalleryApp key={generation} />
      )}
    </>
  );
}
