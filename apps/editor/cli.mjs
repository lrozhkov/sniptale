import {
  bindLottieFile,
  actionHelp,
  compactHelp,
  previewRequest,
  previewFile,
  savePreview,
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
import { randomUUID } from 'node:crypto';
import { bindReviewClient } from './wake.mjs';
import { fileURLToPath } from 'node:url';
import { mkdir, cp, rm, writeFile, readFile } from 'node:fs/promises';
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

async function installSkill(agent = 'codex') {
  if (!['codex', 'opencode'].includes(agent)) throw new Error('invalid-agent');
  const root =
    agent === 'opencode'
      ? resolve(process.env.XDG_CONFIG_HOME || resolve(homedir(), '.config'), 'opencode', 'skills')
      : resolve(process.env.CODEX_HOME || resolve(homedir(), '.codex'), 'skills');
  const destination = resolve(root, 'sniptale-editor');
  await mkdir(root, { recursive: true });
  // Reserve the directory before writing. Never merge with a user's existing skill.
  try {
    await mkdir(destination);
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
    await writeFile(
      resolve(destination, 'scripts', 'entry.json'),
      JSON.stringify(fileURLToPath(import.meta.url)),
      { flag: 'wx' }
    );
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
  console.log(destination);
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
  const journal = createDiagnostics();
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
  const journal = createDiagnostics();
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
  if (values.help || !action || action === 'help') {
    console.log(
      'sniptale-editor serve --background [VIDEO_OR_ZIP]    Start separately and return the server PID.\n' +
        'sniptale-editor serve [VIDEO_OR_ZIP | --project ID] [--no-open] [--port PORT] [--audio FILE ...]\n' +
        'sniptale-editor frames [--source] --sample 16 [--from SEC ' +
        '--to SEC] --sheet --out DIR    Sample equal intervals.\n' +
        'sniptale-editor frames 0,1.5,3 --sheet --out DIR    Save contact sheets with timestamps.\n' +
        'sniptale-editor media ' +
        editingImageTargets.join('|') +
        ' --file FILE --version VERSION    PNG/JPEG/WebP, or intro/outro MP4/MOV/WebM [--muted].\n' +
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
        'sniptale-editor tools rows|group|return|budget    Show a title, badge, camera or voice example.\n' +
        'sniptale-editor guide [style]    Read the installed skill or its editing guide.\n' +
        'sniptale-editor fields [PATH] [--compact]    List fields, e.g. annotationEffects.textClips.entrance.\n' +
        'sniptale-editor tracks [PATH]    Read values, e.g. zoom.regions.0 or audio.original.\n' +
        'sniptale-editor tracks captured [SOURCE_SECONDS] [--limit N] [--cursor TOKEN]' +
        '    List recorded event IDs in 16 seconds.\n' +
        'sniptale-editor tracks beats MUSIC_ADDRESS [FILE_SECONDS]    Estimate tempo and beats.\n' +
        'sniptale-editor tracks objects [ID [RESULT_SECONDS] | --limit N [--cursor TOKEN]]' +
        '    Read properties and sampled values.\n' +
        'sniptale-editor tracks transitions [NAME] | animations | animation PACK DOCUMENT\n' +
        'sniptale-editor call --file PLAN.json --lottie FILE.json    Insert a local Lottie annotation.\n' +
        'sniptale-editor check --file PLAN.json    Preview edit.batch or timeline.edit with a fresh UUID.\n' +
        'sniptale-editor call [JSON | --file REQUEST.json]    Defaults to UTF-8 stdin.\n' +
        'sniptale-editor sequence --file PLAN.json    Run edits, batches, approved speech and saves.\n' +
        'sniptale-editor preview audio|video|sheet --from SEC --to SEC --out FILE [--version UUID] [--source] ' +
        '   Up to 10 seconds. Original audio only with --source.\n' +
        'sniptale-editor call JSON --out FILE    Save a ready preview from export.status. Never overwrite a file.\n' +
        'sniptale-editor frames 1,3.5,7 --out DIRECTORY [--settings JSON]    Use export settings for result frames.\n' +
        'sniptale-editor attach-codex VERSION    Use CODEX_THREAD_ID and SNIPTALE_CODEX_BIN.\n' +
        'sniptale-editor logs [--level info|warn|error] [--source SOURCE] [--limit 1..512] | doctor\n' +
        'sniptale-editor ai list | ai configure    Configure via JSON on stdin only.\n' +
        '  add-provider: operation, name, connectionType, baseUrl, optional apiKey and management\n' +
        '  add-model: operation, providerId, providerIncarnation, modelCode, task, optional audio\n' +
        '  select: operation, scenario, modelId, destinationBinding (from ai list)\n' +
        'sniptale-editor skill install [--agent codex|opencode]    Install without overwriting an existing skill.\n' +
        'Start serve before mcp. Use --profile NAME to select a persistent session.'
    );
    for (const tool of editorTools) console.log(tool.name, tool.description);
    return;
  }
  if (values.desktop && action !== 'mcp') throw Error('expected-desktop-mcp');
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
  if (action === 'skill' && arg === 'install') return installSkill(values.agent);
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
      level: values.level,
      source: values.source,
      limit: values.limit === undefined ? undefined : Number(values.limit),
    };
    try {
      const send = await connect(socket);
      return console.log(JSON.stringify(await send(command)));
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
    if (!file || !editingImageTargets.includes(arg) || !values.version)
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
        if (request.type !== 'export.status') throw Error('expected-preview-status');
        return console.log(JSON.stringify(await savePreview(send, await send(request), out)));
      }
      return console.log(
        JSON.stringify(action === 'call' ? await send(request) : await runSequence(send, request))
      );
    }
    return connectMcp(
      await catalogForHost(Boolean(video), true, values.desktop),
      String(editingProtocolVersion),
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
  const message =
    error.code === 'EADDRINUSE' || error.message === 'profile-in-use'
      ? 'profile-in-use: check doctor, use show or import VIDEO. Do not stop other processes.'
      : error.message === 'request-conflict'
        ? 'request-conflict: changed input needs a new requestId. For a preview use check --file PLAN.json.'
        : error.message.endsWith('unsupported-rate')
          ? error.message + ' (run tools timeline.edit speed for valid rates)'
          : error.message;
  if (process.send && process.argv.includes('--background'))
    process.send({ error: message }, () => process.disconnect());
  else console.error(message);
  process.exitCode = 1;
});
