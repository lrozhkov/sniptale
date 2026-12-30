import { needsSettings } from './settings-access.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

const edit = z.strictObject({
  recover: z.literal(true).optional(),
  type: z.literal('edit'),
  requestId: z.uuid(),
  generation: z.uuid(),
  version: z.uuid(),
  change: z.record(z.string(), z.unknown()),
});

/** A reply can be recovered after disconnect while the same opening still owns the project. */
export function projectRequests(run) {
  const calls = new Map();
  return async (raw, owner, socket) => {
    const { recover, ...packet } = edit.parse(raw);
    const { generation, requestId } = packet;
    const digest = createHash('sha256').update(JSON.stringify(packet)).digest('hex');
    const previous = calls.get(requestId);
    if (previous)
      return previous.digest === digest
        ? previous.result
        : { requestId, generation, error: 'request-conflict' };
    if (recover) return { requestId, generation, error: 'unknown-result' };
    if (calls.size >= 256) {
      const oldest = [...calls].find(([, entry]) => entry.done);
      if (!oldest) return { requestId, generation, error: 'busy' };
      calls.delete(oldest[0]);
    }
    const entry = { digest, done: false };
    const result = Promise.resolve()
      .then(() => run(packet, owner, socket))
      .catch(() => ({ error: 'unknown-result' }))
      .then((reply) => ({ requestId, generation, ...reply }))
      .finally(() => {
        entry.done = true;
      });
    calls.set(requestId, {
      get done() {
        return entry.done;
      },
      digest,
      result,
    });
    return result;
  };
}

/** A viewer has one ordered reader. Changes during a read trigger a fresh pass after publication. */
export function projectClients(read, media) {
  const members = new Map();
  async function refresh(socket, member) {
    if (member.running) {
      member.again = true;
      return;
    }
    member.running = true;
    try {
      do {
        member.again = false;
        if (socket.bufferedAmount > 4 * 1024 * 1024) return socket.close(1013);
        const state = await read(member.cursor);
        if (members.get(socket) !== member || socket.readyState !== 1) return;
        if (!state) continue;
        const { generation, projectId, original, view, update, resume } = state;
        if (update) {
          socket.send(JSON.stringify({ generation, update }));
          member.cursor = { generation, sequence: update.sequence };
        } else {
          const packet = {
            protocol: 1,
            projectId,
            generation,
            media: original ? media.grant(socket, original, member.tab) : null,
            resume,
            view,
            ...(member.key ? { key: member.key } : {}),
          };
          if (!original) media.library(socket, generation, member.tab, !!projectId);
          for (const attachment of state.originals ?? [])
            media.attach(socket, { generation, ...attachment });
          socket.send(JSON.stringify(packet));
          member.key = undefined;
          member.cursor = { generation, sequence: state.sequence };
        }
      } while (member.again);
    } catch {
      socket.close(1011);
    } finally {
      member.running = false;
    }
  }
  return {
    join(socket, key, tab, resume) {
      const member = { key, tab, cursor: resume ? { ...resume, resuming: true } : undefined };
      members.set(socket, member);
      return refresh(socket, member);
    },
    catalogChanged() {
      for (const [socket, member] of members)
        if (member.cursor && socket.readyState === 1)
          socket.send(JSON.stringify({ catalogChanged: true }));
    },
    preferences(changes) {
      for (const [socket, member] of members)
        if (member.cursor && socket.readyState === 1)
          socket.send(JSON.stringify({ preferences: changes }));
    },
    journalChanged(valid) {
      for (const [socket, member] of members)
        if (member.cursor && socket.readyState === 1 && valid(socket, member.cursor.generation))
          socket.send(JSON.stringify({ journalChanged: true }));
    },
    videoStarted(generation) {
      for (const [socket, member] of members)
        if (member.cursor?.generation === generation && socket.readyState === 1)
          socket.send(JSON.stringify({ generation, videoStarted: true }));
    },
    maintenanceFailed(generation) {
      for (const [socket, member] of members)
        if (member.cursor?.generation === generation && socket.readyState === 1)
          socket.send(JSON.stringify({ generation, maintenanceFailed: true }));
    },
    viewsChanged(generation) {
      for (const [socket, member] of members)
        if (member.cursor?.generation === generation && socket.readyState === 1)
          socket.send(JSON.stringify({ generation, viewsChanged: true }));
    },
    libraryChanged(generation) {
      for (const [socket, member] of members)
        if (member.cursor?.generation === generation && socket.readyState === 1)
          socket.send(JSON.stringify({ generation, libraryChanged: true }));
    },
    changed() {
      for (const [socket, member] of members) void refresh(socket, member);
    },
    disconnect(socket) {
      members.delete(socket);
      media.disconnect(socket);
    },
  };
}

export async function connectProjects(page, media, uploads, downloads, settings) {
  const clients = projectClients(
    (cursor) =>
      page.evaluate((previous) => {
        const command = globalThis.sniptaleGalleryCommand;
        const generation = globalThis.sniptaleLibraryCommand.session();
        if (previous?.generation === generation && !previous.resuming) {
          const update = command?.update(previous.sequence);
          return update ? { generation, update } : null;
        }
        if (!command && !globalThis.sniptaleLibraryCommand.inLibrary()) return null;
        const source = command?.source();
        const resuming = command && previous?.resuming && previous.generation === generation;
        const resume = resuming ? command.update(previous.sequence) : undefined;
        const view = resuming ? undefined : (command?.view() ?? null);
        return {
          generation,
          view,
          resume,
          sequence: resuming ? (resume?.sequence ?? previous.sequence) : (view?.sequence ?? 0),
          projectId: command?.projectId ?? null,
          originals: command?.resources?.originals?.(),
          original: source ? { generation, type: source.type, size: source.file.size } : null,
        };
      }, cursor),
    media
  );
  // The host can recheck one pending operation after reading storage. Never send it the grant.
  const paletteChecks = new Map();
  await page.exposeBinding('sniptalePaletteAuthorized', ({ frame }, ticket) => {
    if (frame !== page.mainFrame()) return false;
    const valid = paletteChecks.get(ticket);
    paletteChecks.delete(ticket);
    return valid?.() === true;
  });
  const journal = new WeakMap();
  await page.exposeBinding('sniptaleJournalChanged', ({ frame }) => {
    if (frame === page.mainFrame())
      clients.journalChanged((socket, generation) =>
        settings.allowed(socket, generation, journal.get(socket))
      );
  });
  await page.exposeBinding('sniptaleProjectChanged', ({ frame }) => {
    if (frame === page.mainFrame()) clients.changed();
  });
  await page.exposeBinding('sniptaleMaintenance', ({ frame }, generation, failed) => {
    if (frame !== page.mainFrame()) return;
    if (failed) clients.maintenanceFailed(generation);
    else clients.libraryChanged(generation);
  });
  await page.evaluate(() => {
    globalThis.addEventListener(
      'sniptale-journal-changed',
      () => void globalThis.sniptaleJournalChanged()
    );
    for (const name of ['sniptale-maintenance-changed', 'sniptale-maintenance-failed'])
      globalThis.addEventListener(name, () => {
        const library = globalThis.sniptaleLibraryCommand;
        if (library?.inLibrary())
          void globalThis.sniptaleMaintenance(
            library.session(),
            name === 'sniptale-maintenance-failed'
          );
      });
    globalThis.addEventListener(
      'sniptale-session-change',
      () => void globalThis.sniptaleProjectChanged()
    );
  });
  const archiveReceived = (generation, ticket) => () => {
    void page
      .evaluate(
        ({ generation, ticket }) =>
          globalThis.sniptaleLibraryCommand.archiveRecovery(generation, ticket, true),
        { generation, ticket }
      )
      .catch(() => undefined);
  };
  const claims = new WeakMap();
  const reading = z.strictObject({
    type: z.literal('read'),
    generation: z.uuid(),
    requestId: z.uuid(),
    query: z.record(z.string(), z.unknown()),
  });
  async function read(socket, packet) {
    const { generation, requestId, query } = reading.parse(packet);
    try {
      if (query.kind === 'voice-status') {
        const { id, recognition } = z
          .strictObject({
            kind: z.literal('voice-status'),
            id: z.uuid().optional(),
            recognition: z.boolean().optional(),
          })
          .parse(query);
        const accepted = await page.evaluate(
          ({ generation, id, recognition }) => {
            if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
            const voice = globalThis.sniptaleGalleryCommand.voice;
            return id ? voice.getJob(id) : recognition ? voice.recognition() : voice.summary();
          },
          { generation, id, recognition }
        );
        if (!id && !recognition)
          accepted.previews = accepted.previews.map(({ attachment, ...item }) => ({
            ...item,
            url: media.attach(socket, { generation, ...attachment }).url,
          }));
        return { generation, requestId, accepted };
      }
      if (query.kind === 'video-file') {
        const id = z.uuid().parse(query.id);
        const handle = await page.evaluateHandle(
          ({ generation, id }) => {
            if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
            return globalThis.sniptaleGalleryCommand.video.file(id);
          },
          { generation, id }
        );
        return { generation, requestId, accepted: await downloads.publish(handle) };
      }
      if (query.kind === 'video-status' || query.kind === 'video-query') {
        const accepted = await page.evaluate(
          ({ generation, query }) => {
            if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
            const video = globalThis.sniptaleGalleryCommand.video;
            return query.kind === 'video-status' ? video.status() : video.query(query.input);
          },
          { generation, query }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'settings-open') {
        const current = await page.evaluate(() => globalThis.sniptaleLibraryCommand.session());
        if (current !== generation) throw Error('stale');
        return {
          generation,
          requestId,
          accepted: settings.enter(socket, generation, query.challenge),
        };
      }
      if (query.kind === 'journal') {
        journal.set(socket, query.grant);
        const accepted = await page.evaluate(
          (generation) => globalThis.sniptaleLibraryCommand.journal(generation, false),
          generation
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'journal-file') {
        const handle = await page.evaluateHandle(
          (generation) => globalThis.sniptaleLibraryCommand.journal(generation, true),
          generation
        );
        return { generation, requestId, accepted: await downloads.publish(handle) };
      }
      if (query.kind === 'settings-close') {
        settings.revoke(socket, query.grant);
        return { generation, requestId, accepted: true };
      }
      if (['catalog', 'document', 'transitions'].includes(query.kind)) {
        const accepted = await page.evaluate(
          ({ generation, query }) =>
            globalThis.sniptaleLibraryCommand.catalogResource(generation, query),
          { generation, query }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'ai-query') {
        if (query.input?.action !== 'ai' || query.input.message?.type !== 'AI_SETTINGS_QUERY')
          throw Error('invalid');
        const accepted = await page.evaluate(
          ({ generation, input }) => globalThis.sniptaleLibraryCommand.configure(generation, input),
          { generation, input: query.input }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'preferences') {
        const action = z.enum(['appearance', 'preferences']).parse(query.action);
        const accepted = await page.evaluate(
          ({ generation, action }) =>
            globalThis.sniptaleLibraryCommand.configure(generation, { action }),
          { generation, action }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'archive-pending') {
        const accepted = await page.evaluate(
          (generation) => globalThis.sniptaleLibraryCommand.archiveRecovery(generation),
          generation
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'archive-file') {
        const ticket = z.uuid().parse(query.ticket);
        const handle = await page.evaluateHandle(
          ({ generation, ticket }) =>
            globalThis.sniptaleLibraryCommand.archiveRecovery(generation, ticket),
          { generation, ticket }
        );
        return {
          generation,
          requestId,
          accepted: await downloads.publish(handle, archiveReceived(generation, ticket)),
        };
      }
      if (query.kind === 'archive-summary') {
        const accepted = await page.evaluate(
          ({ generation, options }) =>
            globalThis.sniptaleLibraryCommand.archiveSummary(generation, options),
          { generation, options: query.options }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'restore-status') {
        const { ticket, cancel } = z
          .strictObject({
            kind: z.literal('restore-status'),
            ticket: z.uuid(),
            cancel: z.boolean(),
          })
          .parse(query);
        const accepted = await page.evaluate(
          ({ generation, ticket, cancel }) =>
            globalThis.sniptaleLibraryCommand.restoreStatus(generation, ticket, cancel),
          { generation, ticket, cancel }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'projects' || query.kind === 'metadata') {
        const { id, kind } = z
          .strictObject({ kind: z.enum(['projects', 'metadata']), id: z.string().min(1).max(1024) })
          .parse(query);
        const accepted = await page.evaluate(
          ({ generation, kind, id }) =>
            globalThis.sniptaleLibraryCommand.details(generation, kind, id),
          { generation, kind, id }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'preview') {
        const { id } = z
          .strictObject({ kind: z.literal('preview'), id: z.string().min(1).max(1024) })
          .parse(query);
        const info = await page.evaluate(
          ({ generation, id }) => globalThis.sniptaleLibraryCommand.preview(generation, id),
          { generation, id }
        );
        return {
          generation,
          requestId,
          accepted: info ? media.attach(socket, { generation, ...info }) : null,
        };
      }
      if (query.kind === 'thumbnail') {
        const { id } = z
          .strictObject({ kind: z.literal('thumbnail'), id: z.string().min(1).max(1024) })
          .parse(query);
        const accepted = await page.evaluate(
          ({ generation, id }) => globalThis.sniptaleLibraryCommand.thumbnail(generation, id),
          { generation, id }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'views') {
        const accepted = await page.evaluate(
          (generation) => globalThis.sniptaleLibraryCommand.views(generation),
          generation
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'trash-size') {
        const accepted = await page.evaluate(
          (generation) => globalThis.sniptaleLibraryCommand.trashSize(generation),
          generation
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'library-folders') {
        const accepted = await page.evaluate(
          ({ generation, query }) =>
            globalThis.sniptaleLibraryCommand.readFolders(generation, query),
          { generation, query }
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'library-download' || query.kind === 'library-zip') {
        const handle = await page.evaluateHandle(
          ({ generation, query }) => globalThis.sniptaleLibraryCommand.download(generation, query),
          { generation, query }
        );
        return { generation, requestId, accepted: await downloads.publish(handle) };
      }
      if (query.kind === 'library') {
        const accepted = await page.evaluate(
          (generation) => globalThis.sniptaleLibraryCommand.snapshot(generation),
          generation
        );
        return { generation, requestId, accepted };
      }
      if (query.kind === 'upload') {
        const purpose = z
          .enum(['media', 'image', 'archive', 'effect', 'audio', 'presentation', 'sequence-video'])
          .default('image')
          .parse(query.purpose);
        const active = await page.evaluate((purpose) => {
          const library = globalThis.sniptaleLibraryCommand;
          return purpose === 'effect' ||
            library.inLibrary() ===
              !['image', 'audio', 'presentation', 'sequence-video'].includes(purpose)
            ? library.session()
            : null;
        }, purpose);
        if (active !== generation) throw Error('stale');
        const owner =
          purpose === 'presentation' || purpose === 'sequence-video' ? socket : undefined;
        if (owner && owner.readyState !== 1) throw Error('closed');
        return {
          generation,
          requestId,
          accepted: uploads.issue(generation, query.size, purpose, owner),
        };
      }
      const result = await page.evaluate(
        async ({ generation, query }) => {
          const command = globalThis.sniptaleGalleryCommand;
          const valid = () =>
            command &&
            command === globalThis.sniptaleGalleryCommand &&
            globalThis.sniptaleLibraryCommand.session() === generation;
          if (!valid()) return null;
          const result = await command.resources.read(query);
          return valid() ? result : null;
        },
        { generation, query }
      );
      if (result?.material && query.kind === 'sequence-original') {
        const grant = media.attach(socket, { generation, ...result.attachment });
        if (!grant) throw Error('unavailable');
        return { generation, requestId, accepted: { media: grant, material: result.material } };
      }
      if (result)
        return {
          generation,
          requestId,
          accepted: result.attachment
            ? media.attach(socket, { generation, ...result.attachment })
            : result.value,
        };
    } catch {
      /* Do not expose server exceptions or paths. */
    }
    return { generation, requestId, error: 'unavailable' };
  }
  const editing = z.strictObject({
    type: z.literal('editing'),
    generation: z.uuid(),
    active: z.boolean(),
    navigation: z.boolean().optional(),
  });
  function mark(owner, generation, active, navigation = false) {
    return page.evaluate(
      ({ owner, generation, active, navigation }) => {
        // A disconnect clears only this socket's UUID, including after a delayed old-generation mark.
        if (generation === null || globalThis.sniptaleLibraryCommand.session() === generation)
          globalThis.sniptaleGalleryCommand?.editing(owner, active, navigation);
      },
      { owner, generation, active, navigation }
    );
  }
  const navigation = z.union([
    z.strictObject({ kind: z.literal('duplicate-project') }),
    z.strictObject({
      kind: z.literal('new-project'),
      sourceId: z
        .string()
        .min(1)
        .max(256)
        .refine((value) => value === value.trim())
        .optional(),
    }),
    z.strictObject({
      kind: z.literal('navigate'),
      projectId: z.string().min(1).max(512).nullable(),
    }),
    z.strictObject({ kind: z.literal('create'), id: z.string().min(1).max(1024) }),
  ]);
  const paletteCommand = z.strictObject({
    kind: z.literal('configure'),
    grant: z.uuid(),
    input: z.record(z.string(), z.unknown()),
  });
  async function configurePalettes(socket, { generation, change }) {
    const { input, grant } = paletteCommand.parse(change);
    const valid = () => settings.allowed(socket, generation, grant);
    if (!valid()) return { error: 'denied' };
    const ticket = randomUUID();
    paletteChecks.set(ticket, valid);
    try {
      const { result, appearance } = await page.evaluate(
        ({ generation, input, ticket }) =>
          globalThis.sniptaleLibraryCommand.configure(generation, input, () =>
            globalThis.sniptalePaletteAuthorized(ticket)
          ),
        { generation, input, ticket }
      );
      if (input.action === 'palette-change' && result.status === 'ready')
        clients.preferences({ area: 'local', values: appearance });
      return { accepted: result };
    } finally {
      paletteChecks.delete(ticket);
    }
  }
  const submit = projectRequests(async (packet, owner, socket) => {
    if (packet.change.kind === 'voice') {
      const { generation, version, change } = packet;
      const file = change.upload ? uploads.take(generation, change.upload, 'audio') : undefined;
      if (change.upload && !file) return { error: 'expired' };
      try {
        const accepted = await page.evaluate(
          ({ generation, version, input, file }) => {
            if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
            return globalThis.sniptaleGalleryCommand.voice.submit(version, input, file);
          },
          { generation, version, input: change.input, file }
        );
        return { accepted };
      } catch {
        return { error: 'stale' };
      } finally {
        await file?.dispose().catch(() => undefined);
      }
    }
    if (packet.change.kind === 'video-start' || packet.change.kind === 'video-cancel') {
      const accepted = await page.evaluate(({ generation, version, change }) => {
        if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
        const video = globalThis.sniptaleGalleryCommand.video;
        return change.kind === 'video-start'
          ? video.start(version, change.input)
          : video.cancel(change.id);
      }, packet);
      if (packet.change.kind === 'video-start') clients.videoStarted(packet.generation);
      return { accepted };
    }
    if (packet.change.kind === 'effect') {
      const {
        generation,
        change: { input },
      } = packet;
      const file =
        input?.action === 'import' ? uploads.take(generation, input.upload, 'effect') : undefined;
      try {
        const accepted = await page.evaluate(
          ({ generation, input, file }) =>
            globalThis.sniptaleLibraryCommand.effect(generation, input, file),
          { generation, input, file }
        );
        clients.catalogChanged();
        return { accepted };
      } catch {
        return { error: 'unavailable' };
      } finally {
        await file?.dispose().catch(() => undefined);
      }
    }
    if (packet.change.kind === 'configure') {
      const {
        generation,
        change: { input },
      } = packet;
      if (['palette-read', 'palette-prepare', 'palette-change'].includes(input?.action))
        return configurePalettes(socket, packet);
      const accepted = await page.evaluate(
        ({ generation, input }) => globalThis.sniptaleLibraryCommand.configure(generation, input),
        { generation, input }
      );
      if (input.action === 'theme' || input.action === 'locale')
        clients.preferences({ area: 'local', values: accepted });
      if (input.action === 'patch')
        clients.preferences({ area: 'sync', values: { sniptale_settings: accepted } });
      return { accepted };
    }
    if (packet.change.kind === 'archive') {
      const handle = await page.evaluateHandle(
        ({ generation, version, change }) =>
          globalThis.sniptaleLibraryCommand.archive(generation, version, change),
        packet
      );
      return {
        accepted: await downloads.publish(
          handle,
          archiveReceived(packet.generation, packet.change.ticket)
        ),
      };
    }
    if (packet.change.kind === 'restore') {
      const { ticket, strategy } = z
        .strictObject({
          kind: z.literal('restore'),
          ticket: z.uuid(),
          strategy: z.enum(['replace', 'skip', 'duplicate']),
        })
        .parse(packet.change);
      const { generation } = packet;
      try {
        const accepted = await page.evaluate(
          ({ generation, ticket, strategy }) =>
            globalThis.sniptaleLibraryCommand.restore(generation, ticket, strategy),
          { generation, ticket, strategy }
        );
        return { accepted };
      } catch {
        return { error: 'unavailable' };
      } finally {
        clients.changed();
      }
    }
    if (packet.change.kind === 'retention') {
      const {
        generation,
        change: { input },
      } = packet;
      const accepted = await page.evaluate(
        ({ generation, input }) => globalThis.sniptaleLibraryCommand.retention(generation, input),
        { generation, input }
      );
      clients.preferences({ area: 'sync', values: { sniptale_settings: accepted } });
      return { accepted };
    }
    if (packet.change.kind === 'views') {
      const {
        generation,
        change: { input },
      } = packet;
      try {
        const accepted = await page.evaluate(
          ({ generation, input }) => globalThis.sniptaleLibraryCommand.views(generation, input),
          { generation, input }
        );
        return { accepted };
      } finally {
        clients.viewsChanged(generation);
      }
    }
    if (packet.change.kind === 'folder-change') {
      const {
        generation,
        change: { input },
      } = packet;
      const accepted = await page.evaluate(
        ({ generation, input }) =>
          globalThis.sniptaleLibraryCommand.folderChange(generation, input),
        { generation, input }
      );
      if (!accepted?.error) clients.libraryChanged(generation);
      return { accepted };
    }
    if (packet.change.kind === 'library-change') {
      const {
        generation,
        change: { input },
      } = packet;
      try {
        const accepted = await page.evaluate(
          ({ generation, input }) =>
            globalThis.sniptaleLibraryCommand.libraryChange(generation, input),
          { generation, input }
        );
        return { accepted };
      } finally {
        if (input?.change?.action !== 'usage') clients.libraryChanged(generation);
      }
    }
    if (packet.change.kind === 'library-media') {
      const { action, upload } = z
        .strictObject({
          kind: z.literal('library-media'),
          action: z.enum(['inspect', 'import', 'inspect-archive']),
          upload: z.uuid(),
        })
        .parse(packet.change);
      const { generation } = packet;
      const file = uploads.take(
        generation,
        upload,
        action === 'inspect-archive' ? 'archive' : 'media'
      );
      if (!file) return { error: 'expired' };
      try {
        const accepted = await page.evaluate(
          ({ generation, file, action }) =>
            globalThis.sniptaleLibraryCommand.media(generation, file, action),
          { generation, file, action }
        );
        if (action === 'import') clients.libraryChanged(generation);
        return { accepted };
      } catch {
        return { error: 'unavailable' };
      } finally {
        await file.dispose().catch(() => undefined);
      }
    }
    if (
      packet.change.kind === 'duplicate-project' ||
      packet.change.kind === 'new-project' ||
      packet.change.kind === 'navigate' ||
      packet.change.kind === 'create'
    ) {
      const change = navigation.parse(packet.change);
      return page.evaluate(
        async ({ generation, version, change }) => {
          try {
            if (change.kind === 'duplicate-project')
              return {
                accepted: await globalThis.sniptaleLibraryCommand.duplicate(generation, version),
              };
            if (change.kind === 'new-project')
              return {
                accepted: await globalThis.sniptaleLibraryCommand.navigate(
                  generation,
                  version,
                  null,
                  true,
                  change.sourceId
                ),
              };
            if (change.kind === 'create')
              return {
                accepted: await globalThis.sniptaleLibraryCommand.create(generation, change.id),
              };
            return {
              accepted: await globalThis.sniptaleLibraryCommand.navigate(
                generation,
                version,
                change.projectId
              ),
            };
          } catch (error) {
            return {
              error: ['stale', 'busy', 'save-required', 'project-unavailable'].includes(
                error.message
              )
                ? error.message
                : 'unavailable',
            };
          }
        },
        { generation: packet.generation, version: packet.version, change }
      );
    }
    const file = ['image', 'audio', 'presentation', 'sequence-video'].includes(packet.change.kind)
      ? uploads.take(packet.generation, packet.change.upload, packet.change.kind, socket)
      : undefined;
    try {
      return await page.evaluate(
        async ({ generation, version, change, owner, file }) => {
          const command = globalThis.sniptaleGalleryCommand;
          if (!command || globalThis.sniptaleLibraryCommand.session() !== generation)
            return { error: 'stale' };
          try {
            return { accepted: await command.edit(version, change, owner, file) };
          } catch (error) {
            const code = [
              'busy',
              'stale',
              'asset-required',
              'presentation-media:audio-decoder',
              'review-closed',
              'stale-review',
              'storage',
              'conflict',
              'unknown-result',
            ].includes(error.message)
              ? error.message
              : 'invalid';
            return { error: code };
          }
        },
        { ...packet, owner, file }
      );
    } finally {
      await file?.dispose().catch(() => undefined);
    }
  });
  return {
    ...clients,
    async request(socket, packet) {
      if (packet && needsSettings(packet)) {
        const { generation, requestId } = packet;
        const { grant } = packet.type === 'read' ? packet.query : packet.change;
        const denied = { generation, requestId, error: 'denied' };
        const allowed = () => settings?.allowed(socket, generation, grant);
        if (
          !allowed() ||
          generation !== (await page.evaluate(() => globalThis.sniptaleLibraryCommand.session())) ||
          !allowed()
        )
          return denied;
        const result =
          packet.type === 'read'
            ? await read(socket, packet)
            : await submit(packet, undefined, socket);
        return allowed() ? result : denied;
      }
      if (packet?.type === 'read') return read(socket, packet);
      let claim = claims.get(socket);
      if (!claim) {
        claim = { owner: randomUUID() };
        claims.set(socket, claim);
      }
      if (packet?.type === 'editing') {
        const { generation, active, navigation } = editing.parse(packet);
        claim.marked = true;
        await mark(claim.owner, generation, active, navigation);
        return;
      }
      // Dictation is one-use and private. Never retain transcript text in replay receipts.
      if (packet?.change?.kind === 'voice' && packet.change.input?.action === 'dictate') {
        const { generation, requestId, change, recover } = edit.parse(packet);
        if (recover) return { generation, requestId, error: 'unknown-result' };
        const file = uploads.take(generation, change.upload, 'audio');
        if (!file) return { generation, requestId, error: 'expired' };
        try {
          const accepted = await page.evaluate(
            ({ generation, input, file }) => {
              if (globalThis.sniptaleLibraryCommand.session() !== generation) throw Error('stale');
              return globalThis.sniptaleGalleryCommand.voice.dictate(input, file);
            },
            { generation, input: change.input, file }
          );
          return { generation, requestId, accepted };
        } catch {
          return { generation, requestId, error: 'unavailable' };
        } finally {
          await file.dispose().catch(() => undefined);
        }
      }
      return submit(packet, claim.owner, socket);
    },
    disconnect(socket) {
      uploads?.disconnect?.(socket);
      settings?.revoke(socket);
      clients.disconnect(socket);
      const claim = claims.get(socket);
      if (claim?.marked) void mark(claim.owner, null, false).catch(() => undefined);
      claims.delete(socket);
    },
  };
}
