import {
  bindLottieFile,
  editorApiAdvice,
  requestErrorMessage,
  actionHelp,
  compactHelp,
  previewRequest,
  previewFile,
  saveOutput,
  describeRates,
  describeFields,
  trackReadRequest,
  readRequest,
  runSequence,
  saveFrames,
} from './requests.mjs';
import { createDiagnostics } from './diagnostics.mjs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { bindReviewClient } from './wake.mjs';
import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { serveSession } from './screen.mjs';
import { serveBrowser } from './http.mjs';
import { browserPort, editorProfile } from './profile.mjs';
import { parseArgs } from 'node:util';
import {
  editingImageTargets,
  editingToolSchemas,
  editorTools,
  newProjectTool,
  parseEditingRequest,
  editingProtocolVersion,
} from '@sniptale/runtime-contracts/video/editing';
import { loadAudio, openEditor } from './browser.mjs';
import { connect, createDispatcher, listen, loadImages, readConfiguration } from './service.mjs';
import { connectMcp } from './mcp.mjs';
import { runRenderCommand } from './render-command.mjs';

async function packageVersion() {
  const manifest = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  if (
    manifest?.name !== '@sniptale/editor' ||
    typeof manifest.version !== 'string' ||
    typeof manifest.sniptaleBuildId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.sniptaleBuildId)
  )
    throw new Error('invalid-editor-build');
  return {
    version: manifest.version,
    protocol: editingProtocolVersion,
    buildId: manifest.sniptaleBuildId,
  };
}

const skillReceipt = '.sniptale-editor-v1';
const skillEntry = JSON.stringify(fileURLToPath(import.meta.url));

async function skillStat(path) {
  return lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

// Include extra files, empty directories, modes and the helper entry. Never follow a link.
async function skillDigest(directory, buildId) {
  const digest = createHash('sha256').update(buildId);
  async function visit(name) {
    const path = resolve(directory, name);
    const info = await skillStat(path);
    if (!info || (!info.isFile() && !info.isDirectory())) return false;
    digest.update(JSON.stringify([name, info.mode, info.isFile() ? info.size : null]));
    if (info.isFile()) {
      for await (const chunk of createReadStream(path)) digest.update(chunk);
    } else {
      for (const child of (await readdir(path)).sort()) {
        if (!name && child === skillReceipt) continue;
        if (!(await visit(name ? name + '/' + child : child))) return false;
      }
    }
    return true;
  }
  return (await visit('')) ? digest.digest('hex') : null;
}

async function skillStatus(destination, buildId) {
  const directory = await skillStat(destination);
  if (!directory) return { state: 'missing' };
  if (!directory.isDirectory()) return { state: 'unmanaged' };
  const path = resolve(destination, skillReceipt);
  const receipt = await skillStat(path);
  // The v1 receipt stores two SHA-256 values separated by a single space.
  if (!receipt?.isFile() || receipt.size !== 129) return { state: 'unmanaged' };
  const match = /^([a-f0-9]{64}) ([a-f0-9]{64})$/.exec(await readFile(path, 'utf8'));
  if (!match) return { state: 'unmanaged' };
  const [, installedBuildId, digest] = match;
  if ((await skillDigest(destination, installedBuildId)) !== digest)
    return { state: 'modified', installedBuildId };
  const current =
    installedBuildId === buildId &&
    (await readFile(resolve(destination, 'scripts', 'entry.json'), 'utf8')) === skillEntry;
  return { state: current ? 'current' : 'outdated', installedBuildId, digest };
}

async function installSkill(destination, buildId) {
  // Reserve the directory before writing. Never merge with a user's existing skill.
  try {
    await mkdir(destination, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error('Skill already exists at ' + destination, { cause: error });
    throw error;
  }
  try {
    for (const name of ['SKILL.md', 'agents', 'scripts', 'references'])
      await cp(
        new URL('./skills/sniptale-editor/' + name, import.meta.url),
        resolve(destination, name),
        {
          recursive: true,
          force: false,
          errorOnExist: true,
        }
      );
    await writeFile(resolve(destination, 'scripts', 'entry.json'), skillEntry, { flag: 'wx' });
    const digest = await skillDigest(destination, buildId);
    if (!digest) throw new Error('invalid-bundled-skill');
    await writeFile(resolve(destination, skillReceipt), buildId + ' ' + digest, { flag: 'wx' });
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

async function updateSkill(destination, buildId, lock) {
  const previous = await skillStatus(destination, buildId);
  if (previous.state === 'current') return { destination, backup: null };
  if (previous.state !== 'outdated') throw new Error('skill-' + previous.state);
  const next = resolve(lock, 'next');
  await installSkill(next, buildId);
  // Keep the old copy outside the agent's discovery directory, including on failed recovery.
  const backup = resolve(lock, '..', '.sniptale-editor-backup-' + randomUUID());
  await rename(destination, backup);
  try {
    if ((await skillStatus(backup, buildId)).digest !== previous.digest)
      throw new Error('skill-modified');
    if (await skillStat(destination)) throw new Error('skill-busy');
    await rename(next, destination);
  } catch (error) {
    try {
      if (await skillStat(destination)) throw new Error('skill-busy', { cause: error });
      await rename(backup, destination);
    } catch (recovery) {
      throw new Error('skill-recovery-required: ' + backup, { cause: recovery });
    }
    throw error;
  }
  return { destination, backup };
}

async function manageSkill(action, agent = 'codex') {
  if (!['codex', 'opencode'].includes(agent)) throw new Error('invalid-agent');
  if (!['install', 'status', 'update'].includes(action)) throw new Error('invalid-input');
  const home =
    agent === 'opencode'
      ? resolve(process.env.XDG_CONFIG_HOME || resolve(homedir(), '.config'), 'opencode')
      : resolve(process.env.CODEX_HOME || resolve(homedir(), '.codex'));
  const root = resolve(home, 'skills');
  const destination = resolve(root, 'sniptale-editor');
  const version = await packageVersion();
  if (action === 'status') {
    const { state, installedBuildId } = await skillStatus(destination, version.buildId);
    return console.log(JSON.stringify({ ...version, agent, state, installedBuildId }));
  }
  if (action === 'install') await mkdir(root, { recursive: true });
  const lock = resolve(home, '.sniptale-editor-update');
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('skill-busy', { cause: error });
    if (error.code === 'ENOENT') throw new Error('skill-missing', { cause: error });
    throw error;
  }
  try {
    if (action === 'install') {
      await installSkill(destination, version.buildId);
      return console.log(destination);
    }
    console.log(JSON.stringify(await updateSkill(destination, version.buildId, lock)));
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

function dispatcher(editor) {
  return createDispatcher({
    ...editor,
    parse: parseEditingRequest,
    validate: (command, value) =>
      (command.type !== 'project.inspect' ||
        (command.at === undefined ? !value?.scene : value?.scene?.at === command.at)) &&
      editorTools.find((tool) => tool.name === command.type).output.safeParse(value).success,
  });
}

async function startBackground() {
  const child = fork(process.argv[1], process.argv.slice(2), {
    detached: true,
    execArgv: [],
    stdio: 'ignore',
    windowsHide: true,
  });
  const reply = await Promise.race([
    once(child, 'message').then(([value]) => value),
    once(child, 'exit').then(() => null),
  ]);
  if (!reply?.ready) throw new Error(reply?.error ?? 'startup-failed');
  child.unref();
  console.log(JSON.stringify({ ...reply, pid: child.pid }));
}

function ready(status) {
  if (process.send && process.argv.includes('--background'))
    process.send(status, () => process.disconnect());
  else console.log(JSON.stringify(status));
}

async function serve(options, socket, values) {
  const journal = createDiagnostics(await packageVersion());
  const binding = await browserPort(options.directory, values.profile, values.port);
  const host = await (values['browser-storage'] ? serveBrowser : serveSession)({
    ...options,
    editorOnly: values['editor-only'] === true,
    profile: values.profile,
    port: binding.port,
    dispatch: dispatcher,
    journal,
  });
  let stop;
  try {
    stop = await listen(
      socket,
      host.dispatch,
      host.present,
      host.link,
      journal,
      host.importVideo,
      options.images,
      host.clips,
      { ticket: host.ticket, profile: values.profile }
    );
    await binding.remember();
    ready({
      ready: true,
      ...(values['browser-storage']
        ? { url: host.url }
        : { linkCommand: 'sniptale-editor url --profile ' + values.profile }),
      profile: values.profile,
    });
    if (!values['no-open'] && !values.headless)
      await host.present(false).catch(() => console.error('Use sniptale-editor url to connect.'));
  } catch (error) {
    await stop?.();
    await host.close();
    throw error;
  }
  async function close() {
    await host.close();
    await stop();
  }
  host.onEngineClose?.(() => void stop());
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

async function serveManaged(options, socket) {
  const journal = createDiagnostics(await packageVersion());
  let editor;
  let dispatch;

  function requireReady() {
    if (!dispatch) throw new Error('not-ready');
    return dispatch;
  }
  async function mount(input) {
    const next = await openEditor(input);
    editor = next;
    dispatch = dispatcher(next);
    next.context.once('close', () => {
      if (editor === next) void stop();
    });
    next.page.once('close', () => next.context.close());
    journal.connected(true);
  }
  async function show(settings) {
    requireReady();
    return editor.present(settings);
  }
  // Acquire the profile before opening Chromium and keep it through a window change.
  const stop = await listen(
    socket,
    (raw, owner) => requireReady()(raw, owner),
    show,
    undefined,
    journal,
    async (input) => {
      requireReady();
      return editor.importVideo(input);
    },
    options.images,
    options.audio,
    { profile: options.profile }
  );
  try {
    await mount(options);
    ready({ ready: true, projectId: editor.projectId });
  } catch (error) {
    await stop();
    throw error;
  }
}

async function createProject(send, path, version) {
  if (!/\.(webm|mp4|mov)$/i.test(path)) throw new Error('invalid-input');
  const { active } = await send.importVideo({ path, version, replace: true });
  const state = await send({ type: 'project.inspect', media: true });
  if (state.projectId !== active) throw new Error('stale');
  const speech = await send({ type: 'voice.profile' }).catch(() => null);
  if (speech && speech.version !== state.version) throw new Error('stale');
  const { duration, width, height, sourceAudio } = state;
  return newProjectTool.output.parse({
    projectId: active,
    version: state.version,
    duration,
    width,
    height,
    sourceAudio,
    profile: speech?.profile ?? null,
  });
}

async function trackTypes() {
  return JSON.parse(await readFile(new URL('./tracks.json', import.meta.url), 'utf8'));
}

async function catalogForHost(video, mcp = false, desktop = false) {
  return describeRates(editingToolSchemas(video, mcp, desktop), await trackTypes());
}

async function main() {
  if (process.argv[2] === 'render-server') {
    return runRenderCommand(process.argv.slice(3), async (options) => {
      const { createRenderService } = await import('./render-service.mjs');
      return createRenderService(options);
    });
  }
  const {
    values,
    positionals: [action, arg, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      compact: { type: 'boolean' },
      lottie: { type: 'string' },
      video: { type: 'string' },
      agent: { type: 'string' },
      file: { type: 'string' },
      sample: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      sheet: { type: 'boolean' },
      settings: { type: 'string' },
      rhythm: { type: 'boolean' },
      out: { type: 'string' },
      level: { type: 'string' },
      source: { type: ['frames', 'preview'].includes(process.argv[2]) ? 'boolean' : 'string' },
      'source-id': { type: 'string' },
      limit: { type: 'string' },
      cursor: { type: 'string' },
      at: { type: 'string' },
      version: { type: 'string' },
      muted: { type: 'boolean' },
      media: { type: 'string', multiple: true, default: [] },
      audio: { type: 'string', multiple: true, default: [] },
      profile: { type: 'string', default: 'default' },
      background: { type: 'boolean' },
      'browser-storage': { type: 'boolean' },
      'editor-only': { type: 'boolean' },
      headless: { type: 'boolean' },
      managed: { type: 'boolean' },
      desktop: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      port: { type: 'string' },
      restore: { type: 'string', multiple: true, default: [] },
      project: { type: 'string' },
    },
  });
  if (action === 'render-server') throw new Error('invalid-input');
  if (values.help || !action || action === 'help') {
    console.log(
      'sniptale-editor serve --background [VIDEO_OR_ZIP]    Start separately and return the server PID.\n' +
        'sniptale-editor serve [VIDEO_OR_ZIP | --project ID] [--no-open] [--port PORT] [--audio FILE ...]\n' +
        'sniptale-editor render-server [--port N [--https-origin URL]]    Foreground on 127.0.0.1.\n' +
        'sniptale-editor frames [--source [--source-id ID]] --sample 16 [--from SEC ' +
        '--to SEC] --sheet --out DIR    Sample equal intervals.\n' +
        'sniptale-editor frames 0,1.5,3 --sheet --out DIR    Save contact sheets with timestamps.\n' +
        'sniptale-editor media ' +
        [...editingImageTargets, 'clip', 'font'].join('|') +
        ' --file FILE --version VERSION    PNG/JPEG/WebP or TTF/OTF/WOFF/WOFF2 for font. ' +
        'Use MP4/MOV/WebM for clip, intro or outro. Use --muted for intro/outro.\n' +
        'sniptale-editor serve|call|sequence|mcp [--media FILE] [--audio FILE]    Grant files by basename.\n' +
        'sniptale-editor serve --restore BACKUP.zip [--restore OTHER.zip] [--project ID]\n' +
        'sniptale-editor serve --headless    Keep the project active without a browser tab.\n' +
        'sniptale-editor serve --editor-only    Show the video editor start page when no project is open.\n' +
        'sniptale-editor serve --browser-storage    Access legacy browser projects for migration.\n' +
        'sniptale-editor mcp --desktop    Trust Codex Desktop for viewer access and thread identity.\n' +
        'sniptale-editor session.open    Get a single-use viewer URL for the active session (60 seconds).\n' +
        'sniptale-editor session.attach | session.resume | session.detach    Current Codex Desktop thread.\n' +
        'sniptale-editor review.next | review.read    Use the current thread connection.\n' +
        'sniptale-editor url    Print a private pairing link. Do not share it.\n' +
        'sniptale-editor show | settings | new VIDEO | import VIDEO ' +
        '| mcp [--video FILE] | tools [index | NAME [ACTION]] [--compact]\n' +
        'sniptale-editor inspect [--at SEC] [--limit N] [--cursor TOKEN]' +
        ' | inspect --rhythm | list    Read the active project or the library.\n' +
        'sniptale-editor tools index    Find tasks. Try tools click, follow, filter, webcam, mute or comment.\n' +
        'sniptale-editor tools narration    Show approved voice.generate with optional subtitles.\n' +
        'sniptale-editor tools rows|group|return|budget    Show a title, badge, camera or voice example.\n' +
        'sniptale-editor version    Read the npm version, Editor API (protocol) and package hash (buildId).\n' +
        'sniptale-editor guide [style]    Read the bundled skill or its editing guide.\n' +
        'sniptale-editor fields [PATH] [--compact]    List fields, e.g. annotationEffects.textClips.entrance.\n' +
        'sniptale-editor tracks [PATH]    Read values, e.g. zoom.regions.0 or audio.original.\n' +
        'sniptale-editor tracks captured [SOURCE_SECONDS] [--limit N] [--cursor TOKEN]' +
        '    List recorded event IDs in 16 seconds.\n' +
        'sniptale-editor tracks beats MUSIC_ADDRESS [FILE_SECONDS]    Estimate tempo and beats.\n' +
        'sniptale-editor tracks objects [ID [RESULT_SECONDS] | --limit N [--cursor TOKEN]]' +
        '    Read properties and sampled values.\n' +
        'sniptale-editor tracks transitions [NAME] | animations | animation PACK DOCUMENT\n' +
        'sniptale-editor call --file PLAN.json --lottie FILE.json    Insert a local Lottie annotation.\n' +
        'sniptale-editor check --file PLAN.json    Preview edit.batch, timeline.edit, montage.edit, ' +
        'graphics.transform, templates.apply or audio.peaks.\n' +
        'sniptale-editor call [JSON | --file REQUEST.json]    Defaults to UTF-8 stdin.\n' +
        'sniptale-editor sequence --file PLAN.json    Run edits, batches, approved speech and saves.\n' +
        'sniptale-editor preview audio|video|sheet --from SEC --to SEC --out FILE [--version UUID] ' +
        '   Up to 10 seconds.\n' +
        'sniptale-editor preview audio --source [--source-id ID] --from SEC --to SEC --out FILE ' +
        '   Read original audio.\n' +
        'sniptale-editor tools export.capabilities    Show how to check video and audio codecs for a saved project.\n' +
        'sniptale-editor tools render    Show examples for browser AV1, server VP9 and server MP4 with AVC.\n' +
        'sniptale-editor call JSON --out FILE    Save export.start or export.status to a new file. Poll by ID.\n' +
        'sniptale-editor frames 1,3.5,7 --out DIRECTORY [--settings JSON]    Use export settings for result frames.\n' +
        '    For export.start and frames.render set settings.frameRate to 0 (source), 24, 30, or 60 FPS.\n' +
        'sniptale-editor attach-codex VERSION    Use CODEX_THREAD_ID and SNIPTALE_CODEX_BIN.\n' +
        'sniptale-editor logs [--level info|warn|error] [--source SOURCE] [--limit 1..512] | doctor\n' +
        'sniptale-editor ai list | ai configure    Configure via JSON on stdin only.\n' +
        '  add-provider: operation, name, connectionType, baseUrl, optional apiKey and management\n' +
        '  add-model: operation, providerId, providerIncarnation, modelCode, task, optional audio\n' +
        '  select: operation, scenario, modelId, destinationBinding (from ai list)\n' +
        'sniptale-editor skill install [--agent codex|opencode]    Install without overwriting an existing skill.\n' +
        'sniptale-editor skill status [--agent codex|opencode]    Compare the installed skill with this build.\n' +
        'sniptale-editor skill update [--agent codex|opencode]    Back up and update an unmodified managed skill.\n' +
        'Start serve before mcp. Use --profile NAME to select a persistent session.'
    );
    for (const tool of editorTools) console.log(tool.name, tool.description);
    return;
  }
  if (values.desktop && action !== 'mcp') throw Error('expected-desktop-mcp');
  if (
    values['source-id'] !== undefined &&
    (!values['source-id'].trim() ||
      !values.source ||
      (action !== 'frames' && !(action === 'preview' && arg === 'audio')))
  )
    throw Error('invalid-input');
  if (values['editor-only'] && (action !== 'serve' || values.managed || values['browser-storage']))
    throw Error('invalid-input');
  if (values.background) {
    if (action !== 'serve') throw new Error('invalid-input');
    if (!process.send) return startBackground();
  }
  if (action === 'guide' && !extra.length && (!arg || arg === 'style')) {
    const name = arg ? 'references/editing-style.md' : 'SKILL.md';
    return console.log(
      await readFile(new URL('./skills/sniptale-editor/' + name, import.meta.url), 'utf8')
    );
  }
  if (action === 'fields' && !extra.length) {
    const types = await trackTypes();
    return console.log(JSON.stringify(describeFields(types, arg, values.compact)));
  }
  if (action === 'tools') {
    const print = values.compact ? compactHelp : JSON.stringify;
    const catalog = await catalogForHost(arg === 'project.new');
    if (extra.length && !catalog.some((tool) => tool.name === arg) && arg !== 'index')
      return console.log(print(actionHelp(catalog, [arg, ...extra].join(' '))));
    if ((arg === 'index' && !extra.length) || (extra.length === 1 && arg !== 'index'))
      return console.log(print(actionHelp(catalog, arg, extra[0])));
    const tools = catalog.filter((tool) => !arg || tool.name === arg);
    if (!tools.length && !extra.length) return console.log(print(actionHelp(catalog, arg)));
    if (!tools.length || extra.length) throw new Error('unknown-tool');
    return console.log(print({ version: editingProtocolVersion, tools }));
  }
  const page = {
    ...(values.limit === undefined ? {} : { limit: Number(values.limit) }),
    ...(values.cursor === undefined ? {} : { cursor: values.cursor }),
  };
  if (values.cursor !== undefined && action !== 'tracks' && action !== 'inspect')
    throw Error('invalid-input');
  if (values.at !== undefined && (action !== 'inspect' || !values.at.trim()))
    throw Error('invalid-input');
  if (action === 'tracks') {
    const request = parseEditingRequest({ ...trackReadRequest(arg, extra), ...page });
    const { socket } = await editorProfile(values.profile, false);
    return console.log(JSON.stringify(await (await connect(socket))(request)));
  }
  if (extra.length) throw new Error('invalid-input');
  if (action === 'version' && !arg) return console.log(JSON.stringify(await packageVersion()));
  if (action === 'skill') return manageSkill(arg, values.agent);
  if (values.lottie && action !== 'call') throw new Error('expected-lottie-edit');
  const lottie = values.lottie && resolve(values.lottie);
  const file = values.file && resolve(values.file);
  const out = values.out && resolve(values.out);
  const input =
    arg && (action === 'serve' || action === 'import' || action === 'new')
      ? resolve(arg)
      : undefined;
  const video = values.video && resolve(values.video);
  const archives = values.restore.map((path) => resolve(path));
  // The Unix socket fallback can change cwd. Resolve all user paths before that.
  const media = values.media.map((path) => resolve(path));
  const audio = values.audio.map((path) => resolve(path));
  const profile = await editorProfile(values.profile, action === 'serve').catch((error) => {
    if (action === 'doctor' && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!profile)
    return console.log(JSON.stringify({ server: false, browser: false, session: null }));
  const { directory, socket } = profile;

  if (action === 'inspect' || action === 'list') {
    if (arg) throw new Error('invalid-input');
    const send = await connect(socket);
    if (action === 'inspect' && (Object.keys(page).length || values.at !== undefined)) {
      if (values.rhythm) throw Error('invalid-input');
      const request = parseEditingRequest({
        type: 'project.inspect',
        ...page,
        ...(values.at === undefined ? { media: true } : { at: Number(values.at) }),
      });
      return console.log(JSON.stringify(await send(request)));
    }
    if (action === 'inspect' && values.rhythm) {
      const { projectId, version, rhythm } = await send({ type: 'project.inspect', rhythm: true });
      return console.log(JSON.stringify({ projectId, version, ...rhythm }));
    }
    return console.log(
      JSON.stringify(
        await send({ type: 'project.' + action, ...(action === 'inspect' ? { media: true } : {}) })
      )
    );
  }
  if (action === 'doctor' || action === 'logs') {
    if (arg) throw new Error('invalid-input');
    const command = {
      type: 'diagnostics.' + action,
      ...(values.level !== undefined && { level: values.level }),
      ...(values.source !== undefined && { source: values.source }),
      ...(values.limit !== undefined && { limit: Number(values.limit) }),
    };
    try {
      const send = await connect(socket);
      const result = await send(command);
      const advice = action === 'doctor' && editorApiAdvice(result);
      if (advice) console.error(advice);
      return console.log(JSON.stringify(result));
    } catch (error) {
      const code = error.cause?.code ?? error.code;
      if (action !== 'doctor' || !['ENOENT', 'ECONNREFUSED'].includes(code)) throw error;
      return console.log(JSON.stringify({ server: false, browser: false, session: null }));
    }
  }
  if (action === 'ai') {
    if (arg !== 'list' && arg !== 'configure') throw new Error('invalid-input');
    const input = arg === 'list' ? { operation: 'list' } : await readConfiguration(process.stdin);
    const client = await connect(socket);
    return console.log(JSON.stringify(await client.ai(input)));
  }
  if (
    [
      'session.open',
      'session.attach',
      'session.resume',
      'session.detach',
      'review.next',
      'review.read',
    ].includes(action)
  ) {
    if (arg !== undefined && action !== 'review.next') throw Error('invalid-input');
    const client = await connect(socket);
    if (action === 'session.open') return console.log(await client.ticket());
    return console.log(JSON.stringify(await client.desktop(action, arg)));
  }
  if (action === 'url') return console.log(await (await connect(socket)).url());
  if (action === 'show' || action === 'settings') {
    const client = await connect(socket);
    return client.show(action === 'settings');
  }
  if (action === 'attach-codex') {
    if (!arg) throw new Error('invalid-input');
    const send = await connect(socket);
    const client = bindReviewClient(send, { ...process.env, SNIPTALE_CODEX_QUEUE: '1' });
    try {
      const status = await client.invoke({
        type: 'review.attach',
        client: 'codex',
        version: arg,
        requestId: randomUUID(),
      });
      console.log(JSON.stringify(status));
      if (status.waitOnly) {
        console.error('Use review.next with waitMs up to 30000. Check logs --source delivery.');
        client.close();
      }
    } catch (error) {
      client.close();
      throw error;
    }
    return;
  }
  if (action === 'media') {
    if (!file || ![...editingImageTargets, 'clip', 'font'].includes(arg) || !values.version)
      throw new Error('expected-target-file-version');
    const send = await connect(socket);
    return console.log(
      JSON.stringify(
        await send.media({ target: arg, path: file, version: values.version, muted: values.muted })
      )
    );
  }
  if (action === 'new' && input) {
    const send = await connect(socket);
    const { version } = await send({ type: 'project.list' });
    return console.log(JSON.stringify(await createProject(send, input, version)));
  }
  if (action === 'import' && input) {
    if (!/\.(webm|mp4|mov|zip)$/i.test(input)) throw new Error('invalid-input');
    const send = await connect(socket);
    const { active, version } = await send({ type: 'project.list' });
    if (active) throw new Error('close-project-first');
    return console.log(JSON.stringify(await send.importVideo({ path: input, version })));
  }
  if (action === 'preview') {
    const controller = new AbortController();
    const cancel = () => controller.abort(Error('cancelled'));
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    try {
      const send = await connect(socket);
      return console.log(
        JSON.stringify(await previewFile(send, arg, out, values, controller.signal))
      );
    } finally {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    }
  }
  if (action === 'frames')
    return console.log(JSON.stringify(await saveFrames(await connect(socket), arg, out, values)));
  if (action === 'check') {
    const request = previewRequest(await readRequest(arg, file));
    const send = await connect(socket);
    return console.log(JSON.stringify(await send(request)));
  }
  if (action === 'sequence' || action === 'call' || action === 'mcp') {
    const send = await connect(socket, {
      audio,
      media,
      trackTypes,
      catalog: () => catalogForHost(Boolean(video), action === 'mcp', values.desktop),
    });
    if (action !== 'mcp') {
      const request = await bindLottieFile(await readRequest(arg, file), lottie);
      if (action === 'call' && out) {
        if (request.type !== 'export.status' && request.type !== 'export.start')
          throw Error('expected-export-start-or-status');
        if (request.type === 'export.start' && request.destination === 'gallery')
          throw Error('gallery-has-no-output-path');
        const job = await send({ waitMs: 30000, ...request });
        try {
          return console.log(JSON.stringify(await saveOutput(send, job, out, directory)));
        } catch (error) {
          const hint =
            job.audioRequirement === 'presentation-aac'
              ? ' MP4 presentation effects need AAC. Preserve sound and effects. Use WebM only if permitted.'
              : '';
          throw Error(error.message + ' (jobId ' + job.jobId + ').' + hint, { cause: error });
        }
      }
      return console.log(
        JSON.stringify(action === 'call' ? await send(request) : await runSequence(send, request))
      );
    }
    return connectMcp(
      await catalogForHost(Boolean(video), true, values.desktop),
      (await packageVersion()).version,
      send.mcp,
      video ? (version) => createProject(send, video, version) : undefined,
      values.desktop ? send.desktopMcp : undefined
    );
  }
  if (action !== 'serve' || (arg && values.project) || (arg && !/\.(webm|mp4|mov|zip)$/i.test(arg)))
    throw new Error('invalid-input');
  const images = await loadImages(media);
  const options = {
    directory,
    images,
    audio: await loadAudio(audio),
    input,
    projectId: values.project,
    archives,
  };
  if (archives.some((file) => !/\.zip$/i.test(file)) || (input && archives.length))
    throw new Error('invalid-input');
  if (
    (values.headless && values.managed) ||
    (values['browser-storage'] && (values.managed || values.headless))
  )
    throw Error('invalid-input');
  if (!values.managed) return serve(options, socket, values);
  if (values.port || values['no-open'] || archives.length)
    throw new Error(
      'managed-browser: omit --port, --no-open and --restore. Use --profile NAME and an optional file.'
    );
  return serveManaged({ ...options, profile: values.profile, headless: false }, socket);
}
main().catch((error) => {
  // parseArgs includes the text of an unknown option before the command name.
  if (
    process.argv.includes('render-server') &&
    typeof error.code === 'string' &&
    error.code.startsWith('ERR_PARSE_ARGS_')
  )
    error = new Error('invalid-input');
  const message =
    error.code === 'EADDRINUSE' || error.message === 'profile-in-use'
      ? 'profile-in-use: check doctor, use show or import VIDEO. Do not stop other processes.'
      : error.message === 'request-conflict'
        ? 'request-conflict: changed input needs a new requestId. For a preview use check --file PLAN.json.'
        : error.message.endsWith('unsupported-rate')
          ? error.message + ' (run tools timeline.edit speed for valid rates)'
          : requestErrorMessage(error.message);
  if (process.send && process.argv.includes('--background'))
    process.send({ error: message }, () => process.disconnect());
  else console.error(message);
  process.exitCode = 1;
});
