import { setTimeout as delay } from 'node:timers/promises';
import { actionHelp, describeFields } from './requests.mjs';
import { desktopSession } from './wake.mjs';
import {
  automaticRequestId,
  layoutIssuePaths,
  videoPartBytes,
  presentationVideoBytes,
  presentationVideoName,
  editingFontName,
  guideTool,
  exportCapabilitiesTool,
  desktopTools,
  editorSignal,
  diagnosticTools,
  editingProtocolVersion,
  showSessionTool,
} from '@sniptale/runtime-contracts/video/editing';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { Agent, createServer, request } from 'node:http';
import { createConnection } from 'node:net';
import { basename, isAbsolute, extname } from 'node:path';
import { open } from 'node:fs/promises';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';

// A JSON editing request cannot supply this private discriminator.
const privateCommand = Symbol('private-command');
const apiHeader = 'x-sniptale-editor-api';
const commandRoute = (path) => path === '/' || path === '/mcp';

export async function readConfiguration(stream) {
  try {
    if (!stream.isTTY) return await body(stream, 65536);
  } catch {
    // Syntax errors can include the credential in the input excerpt.
  }
  throw new Error('expected-json-on-stdin');
}

// Replays join pending work. Only a retained voice attempt can resume after inspection.
export function createDispatcher({ execute, active, parse, validate }) {
  const responses = new Map();
  let uncertain;
  async function invoke(command, owner) {
    const observed = uncertain;
    const value = await execute(owner ? { ...command, desktopOwner: owner } : command);
    if (!validate(command, value)) throw new Error('unknown-result');
    if (
      ((command.type === 'project.inspect' && command.at === undefined) ||
        (command.type === 'project.list' && !value.active)) &&
      observed === uncertain
    )
      uncertain = undefined;
    return value;
  }
  return async (raw, owner) => {
    if (raw?.[privateCommand]) {
      if (!(await active())) throw new Error('closed');
      return execute(raw[privateCommand]);
    }
    const command = parse(raw);
    const session = await active();
    if (!session) throw new Error('closed');
    const id = command.requestId;
    if (!id || command.type === 'review.attach') return invoke(command, owner);
    const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    const prior = responses.get(id);
    if (prior) {
      if (prior.session !== session) throw new Error('closed');
      if (prior.digest !== digest) throw new Error('request-conflict');
      if (prior.promise) return prior.promise;
    }
    if (uncertain) throw new Error('inspect-required');
    if (!prior && responses.size >= 10000) throw new Error('session-limit');
    const promise = invoke(command, owner).catch((error) => {
      const ambiguousVoice =
        (command.type === 'voice.attach' || command.type === 'voice.generate') &&
        error.message === 'voice-commit-unknown';
      if (
        ambiguousVoice ||
        (command.type === 'voice.generate' && error.message === 'retry-attachment') ||
        ((command.type === 'voice.attach' || command.type === 'voice.generate') &&
          error.message === 'retry-publication')
      )
        responses.set(id, { digest, session });
      if (ambiguousVoice || error.message === 'unknown-result') uncertain = Symbol();
      throw error;
    });
    responses.set(id, { digest, promise, session });
    return promise;
  };
}

async function body(stream, limit) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > limit) throw new Error('too-large');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// Windows names are visible outside the account. Only the private profile holds the capability.
function pipe(instance) {
  const name = createHash('sha256').update(instance).digest('hex');
  return '\\\\.\\pipe\\sniptale-' + name;
}

async function clearStaleEndpoint(path, windows) {
  const instance = windows
    ? await readFile(path, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      })
    : undefined;
  if (windows && instance === undefined) return;
  // A crash between exclusive creation and writing the instance leaves an empty marker.
  if (windows && instance === '') return rm(path, { force: true });
  const socket = createConnection(windows ? pipe(instance) : path);
  try {
    await once(socket, 'connect');
    throw new Error('profile-in-use');
  } catch (error) {
    if (error.code === 'ENOENT' && !windows) return;
    if (error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT') throw error;
    await rm(path, { force: true });
  } finally {
    socket.destroy();
  }
}

// Keep one OS lock across stale endpoint recovery, publication, and shutdown.
// The file stays empty and is never unlinked. Process exit releases the lock even after a crash.
function reserveProfile(path) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const lock = new DatabaseSync(path + '.lock');
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return () => lock.close();
  } catch (error) {
    lock.close();
    if (error.errcode === 5) throw new Error('profile-in-use', { cause: error });
    throw error;
  }
}

// Pin the granted file descriptor. A later path replacement must not redirect a read.
function videoGrant(file, initial) {
  const size = Number(initial.size);
  async function verify() {
    const current = await file.stat({ bigint: true });
    if (
      current.size !== initial.size ||
      current.mtimeNs !== initial.mtimeNs ||
      current.ctimeNs !== initial.ctimeNs
    )
      throw Error('changed-video');
  }
  return {
    close: () => file.close(),
    async part(value) {
      const offset = Number(value);
      if (
        String(offset) !== value ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset >= size ||
        offset % videoPartBytes
      )
        throw Error('invalid-offset');
      await verify();
      const body = Buffer.alloc(Math.min(videoPartBytes, size - offset));
      let count = 0;
      while (count < body.length) {
        const { bytesRead } = await file.read(body, count, body.length - count, offset + count);
        if (!bytesRead) throw Error('changed-video');
        count += bytesRead;
      }
      await verify();
      return { body, headers: { 'x-sniptale-size': String(size), 'cache-control': 'no-store' } };
    },
  };
}
async function closeMedia(files) {
  for (const file of files.values()) await file.close?.();
}

async function grantImage(images, path, temporary = false) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    (!/\.(png|jpe?g|webp)$/i.test(path) &&
      !presentationVideoName.test(path) &&
      !editingFontName.test(path))
  )
    throw new Error('invalid-image');
  const file = await open(path, 'r');
  let pinned = false;
  try {
    const stat = await file.stat({ bigint: true });
    const video = presentationVideoName.test(path);
    const name = temporary ? randomUUID() + extname(path) : basename(path);
    const key = encodeURIComponent(name);
    if (
      !stat.isFile() ||
      !stat.size ||
      stat.size >
        (video ? presentationVideoBytes : (editingFontName.test(path) ? 12 : 16) * 2 ** 20) ||
      images.size >= 16 ||
      images.has(key)
    )
      throw new Error('invalid-image-grant');
    if (video) {
      images.set(key, videoGrant(file, stat));
      pinned = true;
      return name;
    }
    const data = Buffer.alloc(Number(stat.size));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('invalid-image');
      offset += bytesRead;
    }
    if (images.has(key) || images.size >= 16) throw new Error('invalid-image-grant');
    images.set(key, data);
    return name;
  } finally {
    if (!pinned) await file.close();
  }
}

export async function loadImages(paths) {
  const images = new Map();
  try {
    for (const path of paths) await grantImage(images, path);
  } catch (error) {
    await closeMedia(images);
    throw error;
  }
  return images;
}

export async function listen(
  socketPath,
  dispatch,
  present,
  link,
  journal,
  importVideo,
  images,
  clips,
  { ticket, profile, queue } = {}
) {
  // Plain readers may join a replay, but must settle before a temporary basename is published.
  const startupAudio = Array.from(clips?.keys() ?? [], decodeURIComponent);
  const readers = new Map();
  const granting = new Set();
  async function ordinary(command, via, owner) {
    const store =
      command?.type === 'voice.attach' || command?.type === 'audio.import'
        ? clips
        : command?.type === 'media.import'
          ? images
          : undefined;
    if (!store) return observe(command, via, owner);
    if (granting.has(store)) throw Error('grant-conflict');
    readers.set(store, (readers.get(store) ?? 0) + 1);
    try {
      return await observe(command, via, owner);
    } finally {
      const left = readers.get(store) - 1;
      if (left) readers.set(store, left);
      else readers.delete(store);
    }
  }
  async function granted({ command, paths }, via, owner) {
    const audio = command?.type === 'voice.attach' || command?.type === 'audio.import';
    const store = audio ? clips : command?.type === 'media.import' ? images : undefined;
    if (
      !store ||
      !Array.isArray(paths) ||
      !paths.length ||
      paths.length > (audio ? 128 : 1) ||
      paths.some((path) => typeof path !== 'string' || !isAbsolute(path))
    )
      throw Error('invalid-grant');
    if (granting.has(store) || readers.has(store)) throw Error('grant-conflict');
    granting.add(store);
    try {
      const files = audio
        ? await (await import('./browser.mjs')).loadAudio(paths)
        : await loadImages(paths);
      try {
        for (const key of files.keys()) if (store.has(key)) throw Error('grant-conflict');
        if (!audio && store.size + files.size > 16) throw Error('invalid-image-grant');
        for (const [key, data] of files) store.set(key, data);
        try {
          return await observe(command, via, owner);
        } finally {
          for (const key of files.keys()) store.delete(key);
        }
      } finally {
        if (!audio) await closeMedia(files);
      }
    } finally {
      granting.delete(store);
    }
  }
  const diagnostics = (input) =>
    dispatch({ [privateCommand]: { type: 'editor.diagnostics', input } });
  journal?.bind(diagnostics);
  const observe = (command, via, owner) =>
    journal
      ? journal.observe(command, via, () => dispatch(command, owner))
      : dispatch(command, owner);
  const desktop = desktopSession(
    Object.assign((request) => ordinary(request, 'cli'), {
      heartbeat: (connectionId, delivery) =>
        observe(
          { [privateCommand]: { type: 'review.heartbeat', input: { connectionId, delivery } } },
          'heartbeat'
        ),
      signal: async (code) =>
        journal?.record('delivery', code, code === 'accepted' ? 'info' : 'warn'),
    }),
    profile,
    queue,
    ticket
  );
  const instance = randomUUID();
  const windows = process.platform === 'win32';
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    try {
      if (!windows && req.method === 'GET' && req.url === '/session')
        return res.end(JSON.stringify({ value: instance }));
      if (req.headers['x-sniptale-instance'] !== instance) throw new Error('closed');
      if (req.method === 'POST' && req.url === '/editor-api')
        return res.end(
          JSON.stringify({ value: { instance, editorApiVersion: editingProtocolVersion } })
        );
      const compatible = req.headers[apiHeader] === String(editingProtocolVersion);
      const command =
        req.method === 'POST' && commandRoute(req.url)
          ? await body(req, compatible ? 2 ** 20 : 1024)
          : undefined;
      if (journal && diagnosticTools.some((tool) => tool.name === command?.type)) {
        const value = await journal.query(
          command,
          diagnostics,
          req.headers[apiHeader] !== undefined
        );
        return res.end(JSON.stringify({ value }));
      }
      if (!compatible) throw Error('incompatible-editor-api');
      if (req.method === 'POST' && req.url === '/audio-grants')
        return res.end(JSON.stringify({ value: startupAudio }));
      if (req.method === 'POST' && ticket && req.url === '/ticket')
        return res.end(JSON.stringify({ value: await ticket() }));
      if (req.method === 'POST' && req.url === '/desktop')
        return res.end(JSON.stringify({ value: await desktop.invoke(await body(req, 256)) }));
      if (req.method === 'POST' && link && req.url === '/url')
        return res.end(JSON.stringify({ value: await link() }));
      if (req.method === 'POST' && present && (req.url === '/show' || req.url === '/settings')) {
        await present(req.url === '/settings');
        return res.end(JSON.stringify({ value: true }));
      }
      if (req.method === 'POST' && req.url === '/preview') {
        const input = await body(req, 128);
        if (typeof input !== 'string' || !/^sniptale:\/\/preview\/[a-f0-9-]{36}$/.test(input))
          throw Error('unknown-resource');
        const value = await dispatch({ [privateCommand]: { type: 'preview.read', input } });
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && (req.url === '/ai' || req.url === '/heartbeat')) {
        const input = await readConfiguration(req);
        const type = req.url === '/ai' ? 'ai.settings' : 'review.heartbeat';
        const value = await observe({ [privateCommand]: { type, input } }, req.url.slice(1));
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && (req.url === '/grant' || req.url === '/mcp-grant')) {
        const value = await granted(
          await body(req, 2 ** 20),
          req.url === '/grant' ? 'cli' : 'mcp',
          desktop.owner(req.headers['x-sniptale-thread'])
        );
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && req.url === '/media' && images) {
        const { target, path, version, muted } = await body(req, 65536);
        const file = await grantImage(images, path, true);
        try {
          const value = await ordinary(
            {
              type: 'media.import',
              target,
              file,
              version,
              ...(muted !== undefined ? { muted } : {}),
              requestId: randomUUID(),
            },
            'cli',
            desktop.owner(req.headers['x-sniptale-thread'])
          );
          return res.end(JSON.stringify({ value }));
        } finally {
          const grant = images.get(encodeURIComponent(file));
          images.delete(encodeURIComponent(file));
          await grant?.close?.();
        }
      }
      if (req.method === 'POST' && req.url === '/import' && importVideo) {
        const input = await body(req, 65536);
        const value = await importVideo(input, (file) =>
          dispatch({
            [privateCommand]: {
              type: 'editor.import',
              file,
              version: input.version,
              ...(input.replace === true ? { replace: true } : {}),
            },
          })
        );
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && req.url === '/signal' && journal) {
        const signal = editorSignal.safeParse(await body(req, 128));
        if (!signal.success) throw new Error('invalid-request');
        journal.record('delivery', signal.data, signal.data === 'accepted' ? 'info' : 'warn');
        return res.end(JSON.stringify({ value: true }));
      }
      if (command === undefined) throw new Error('invalid-request');
      if (command?.type === showSessionTool.name) {
        if (!present || !showSessionTool.request.safeParse(command).success)
          throw Error('invalid-request');
        await present(false);
        return res.end(JSON.stringify({ value: { requested: true } }));
      }
      const value = await ordinary(
        command,
        req.url === '/mcp' ? 'mcp' : 'cli',
        desktop.owner(req.headers['x-sniptale-thread'])
      );
      res.end(JSON.stringify({ value }));
    } catch (error) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: /^[a-z0-9:-]{1,100}$/.test(error.message) ? error.message : 'invalid-request',
        })
      );
    }
  });
  const release = reserveProfile(socketPath);
  const close = () => new Promise((resolve) => server.close(resolve));
  try {
    await clearStaleEndpoint(socketPath, windows);
    server.listen(windows ? pipe(instance) : socketPath);
    await once(server, 'listening');
    if (windows) await writeFile(socketPath, instance, { flag: 'wx' });
  } catch (error) {
    if (server.listening) await close();
    release();
    throw error;
  }
  return async () => {
    try {
      desktop.close();
      await close();
      if (images) await closeMedia(images);
      if (windows) await rm(socketPath, { force: true });
    } finally {
      release();
    }
  };
}

// Waiting belongs to the requesting client. Never hold the editor command queue while polling.
async function waitForOutput(command, send, mcp, signal) {
  const preview = command.type === 'preview.range';
  const starting = command.type === 'export.start';
  const waitMs =
    command.waitMs === undefined ? (!preview && !starting && mcp ? 20000 : 0) : command.waitMs;
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 30000) throw Error('invalid-request');
  if (signal?.aborted) throw Error('cancelled');
  const deadline = Date.now() + waitMs;
  const jobId = preview || starting ? command.requestId : command.jobId;
  const status = { type: 'export.status', jobId, waitMs: 0 };
  // A client wait is not part of the idempotent export request.
  const input = { ...command };
  if (starting) delete input.waitMs;
  let job = await send(input);
  for (;;) {
    if (job.jobId !== jobId || ((preview || starting) && job.version !== command.version))
      throw Error('stale');
    if (signal?.aborted) {
      if (preview && job.state === 'running') await send({ type: 'export.cancel', jobId });
      throw Error('cancelled');
    }
    const remaining = deadline - Date.now();
    if (job.state !== 'running' || remaining <= 0) return job;
    try {
      await delay(Math.min(preview ? 250 : 1000, remaining), undefined, { signal });
    } catch (error) {
      if (!signal?.aborted) throw error;
      continue;
    }
    job = await send(status);
  }
}

async function supportsEditorApi(endpoint, options, instance) {
  try {
    const api = await send(endpoint, { ...options, path: '/editor-api' }, undefined, {
      limit: 512,
    });
    return api?.instance === instance && api.editorApiVersion === editingProtocolVersion;
  } catch (error) {
    if (editingProtocolVersion !== 1 || error.message !== 'invalid-request') throw error;
  }
  // The earlier v1 service confirms its API only in a versioned doctor reply.
  const command = { type: 'diagnostics.doctor' };
  const value = await send(endpoint, { ...options, path: '/' }, command, {
    reuse: true,
    limit: 4096,
  });
  const doctor = diagnosticTools.find((tool) => tool.name === command.type).output.safeParse(value);
  return (
    doctor.success &&
    doctor.data.server &&
    doctor.data.editorApiVersion === 1 &&
    doctor.data.packageVersion !== undefined &&
    doctor.data.buildId !== undefined &&
    doctor.data.browser === (doctor.data.session !== null)
  );
}

function rejectUnknownApi(error) {
  if (error.code || error.message === 'closed') throw error;
  throw Error('incompatible-editor-api');
}

async function postEditor(endpoint, instance, path, command, thread) {
  const headers = { 'x-sniptale-instance': instance, [apiHeader]: String(editingProtocolVersion) };
  const diagnostic =
    commandRoute(path) && diagnosticTools.find((tool) => tool.name === command?.type);
  if (diagnostic) {
    const input = diagnostic.request.safeParse(command);
    if (!input.success) throw Error('invalid-request');
    const value = await send(endpoint, { method: 'POST', path, headers }, input.data).catch(
      rejectUnknownApi
    );
    const result = diagnostic.output.safeParse(value);
    if (!result.success) throw Error('incompatible-editor-api');
    return result.data;
  }
  // The profile endpoint can be replaced between calls. Never write a payload to a fresh socket.
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  const options = { method: 'POST', headers, agent };
  try {
    const compatible = await supportsEditorApi(endpoint, options, instance).catch(rejectUnknownApi);
    if (!compatible) throw Error('incompatible-editor-api');
    if (path === '/editor-api') return;
    if (typeof thread === 'string' && /^[a-f0-9-]{36}$/.test(thread))
      headers['x-sniptale-thread'] = thread;
    return await send(endpoint, { ...options, path }, command, { reuse: true });
  } finally {
    agent.destroy();
  }
}

export async function connect(socketPath, { audio = [], media = [], trackTypes, catalog } = {}) {
  const windows = process.platform === 'win32';
  const instance = windows
    ? await readFile(socketPath, 'utf8')
    : await send(socketPath, { method: 'GET', path: '/session' });
  if (typeof instance !== 'string' || !/^[0-9a-f-]{36}$/.test(instance)) throw new Error('closed');
  const endpoint = windows ? pipe(instance) : socketPath;
  const post = (path, command, thread) =>
    postEditor(endpoint, instance, path, command, thread).catch((error) => {
      if (error.code === 'EPERM' || error.code === 'EACCES')
        throw new Error('editor-access-denied', { cause: error });
      if (error.code) throw new Error('closed', { cause: error });
      throw error;
    });
  // Paths come only from process arguments. MCP arguments can select a granted basename.
  const invoke = async (
    command,
    mcp = false,
    thread = mcp ? undefined : process.env.CODEX_THREAD_ID,
    signal
  ) => {
    if (command?.type === guideTool.name && catalog) {
      const parsed = guideTool.request.safeParse(command);
      if (!parsed.success) throw Error('invalid-request');
      const { action, field } = parsed.data;
      if (field !== undefined && action) throw Error('invalid-request');
      const examples =
        'Use editor.guide action narration for paid voice.generate from text with optional subtitles. ' +
        'Save before audio.import {target:"music", file:"music.wav", at:0, volume:0.18, fadeOut:1}. ' +
        'Export saved edits with export.start {format:"video",settings:{frameRate:30},verify:true}. ' +
        'Use editor.guide with action render for an Advanced AV1 example in WebM. ' +
        'Use settings.frameRate 0 for the source rate, or choose 24, 30, or 60 FPS. ' +
        'Include the current version for each write.';
      return {
        audio: [
          ...new Set([...(await post('/audio-grants')), ...audio.map((path) => basename(path))]),
        ],
        guide:
          field !== undefined
            ? JSON.stringify(describeFields(await trackTypes(), field, true))
            : (action ? '' : examples + '\n') +
              JSON.stringify(actionHelp(await catalog(), action ?? 'index')),
      };
    }
    if (command?.type === exportCapabilitiesTool.name) {
      const parsed = exportCapabilitiesTool.request.safeParse(command);
      if (!parsed.success) throw Error('invalid-request');
      const value = await post(mcp ? '/mcp' : '/', parsed.data, thread);
      const result = exportCapabilitiesTool.output.safeParse(value);
      if (!result.success) throw Error('unknown-result');
      if (result.data.version !== parsed.data.version) throw Error('stale');
      return result.data;
    }
    if (automaticRequestId(command?.type) && !Object.hasOwn(command, 'requestId'))
      command = { ...command, requestId: randomUUID() };
    if (
      command?.type === 'export.status' ||
      (command?.type === 'export.start' && command.waitMs !== undefined) ||
      (command?.type === 'preview.range' && command.waitMs)
    ) {
      return waitForOutput(
        command,
        (input) => post(mcp ? '/mcp' : '/', input, thread),
        mcp,
        signal
      );
    }
    if (command?.type === 'edit.batch' && command.recipe) {
      const result = await post(mcp ? '/mcp' : '/', command, thread);
      if (!result.issues?.length) return result;
      const paths = layoutIssuePaths(command.recipe);
      return {
        ...result,
        issues: result.issues.map((issue) =>
          issue.section === 'operations' && paths[issue.index]
            ? { ...issue, path: ['recipe', ...paths[issue.index], ...(issue.path ?? [])] }
            : issue
        ),
      };
    }
    const voice = command?.type === 'voice.attach' || command?.type === 'audio.import';
    const names =
      command?.type === 'voice.attach' && Array.isArray(command.takes)
        ? command.takes.map((take) => take?.file)
        : command?.type === 'media.import' || command?.type === 'audio.import'
          ? [command.file]
          : [];
    const paths = (voice ? audio : media).filter((path) => names.includes(basename(path)));
    return paths.length
      ? post(mcp ? '/mcp-grant' : '/grant', { command, paths }, thread)
      : post(mcp ? '/mcp' : '/', command, thread);
  };
  const call = (command, signal) => invoke(command, false, undefined, signal);
  call.checkApi = () => post('/editor-api');
  call.heartbeat = (connectionId, delivery) => post('/heartbeat', { connectionId, delivery });
  call.signal = (event) => post('/signal', event);
  call.preview = (uri) => post('/preview', uri);
  call.mcp = Object.assign((command, signal) => invoke(command, true, undefined, signal), {
    checkApi: call.checkApi,
    preview: call.preview,
    heartbeat: call.heartbeat,
    signal: call.signal,
  });
  call.media = (input) => post('/media', input, process.env.CODEX_THREAD_ID);
  call.importVideo = (input) => post('/import', input);
  call.ai = (input) => post('/ai', input);
  call.desktop = (action, tag) =>
    post('/desktop', { action, tag, thread: process.env.CODEX_THREAD_ID });
  // Desktop grants never enter the ordinary JSON command channel.
  call.desktopMcp = ({ name, arguments: args, _meta }, signal) => {
    const tool = desktopTools.find((entry) => entry.name === name);
    if (!tool) {
      if (
        typeof _meta?.threadId === 'string' &&
        (automaticRequestId(name) ||
          name === exportCapabilitiesTool.name ||
          name === 'voice.generate' ||
          name === 'voice.attach' ||
          name === 'montage.source' ||
          name === 'templates.read' ||
          (name === 'tracks.read' && args?.catalog?.kind === 'fonts'))
      )
        return invoke({ ...args, type: name }, true, _meta.threadId, signal);
      return;
    }
    const parsed = tool.input.safeParse(args ?? {});
    if (!parsed.success) throw Error('invalid-request');
    const thread = _meta?.threadId;
    if (typeof thread !== 'string') throw Error('missing-thread');
    return post('/desktop', { action: name, tag: parsed.data.tag, thread, mcp: true });
  };
  call.ticket = () => post('/ticket');
  call.url = () => post('/url');
  call.show = (settings) => post(settings ? '/settings' : '/show');
  return call;
}

async function send(socketPath, options, command, { reuse = false, limit = 64 * 2 ** 20 } = {}) {
  const req = request({ socketPath, agent: false, ...options });
  const response = once(req, 'response');
  if (reuse && !req.reusedSocket) req.destroy(Error('closed'));
  else req.end(JSON.stringify(command));
  const [stream] = await response;
  const result = await body(stream, limit);
  if (
    stream.statusCode === 400 &&
    typeof result?.error === 'string' &&
    !Object.hasOwn(result, 'value')
  )
    throw new Error(result.error);
  if (stream.statusCode !== 200 || !result || Object.hasOwn(result, 'error'))
    throw Error('unknown-result');
  return result.value;
}
