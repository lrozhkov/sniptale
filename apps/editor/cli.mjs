import { createDiagnostics } from './diagnostics.mjs';
import { randomUUID } from 'node:crypto';
import { bindReviewClient } from './wake.mjs';
import { mkdir, cp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { serveBrowser } from './http.mjs';
import { browserPort, editorProfile } from './profile.mjs';
import { parseArgs } from 'node:util';
import {
  editingToolSchemas,
  editorTools,
  parseEditingRequest,
  editingProtocolVersion,
} from '@sniptale/runtime-contracts/video/editing';
import { openEditor } from './browser.mjs';
import { connect, createDispatcher, listen, readConfiguration } from './service.mjs';
import { connectMcp } from './mcp.mjs';

async function installSkill() {
  const root = resolve(process.env.CODEX_HOME || resolve(homedir(), '.codex'), 'skills');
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
    for (const name of ['SKILL.md', 'agents', 'scripts'])
      await cp(
        new URL('./skills/sniptale-editor/' + name, import.meta.url),
        resolve(destination, name),
        {
          recursive: true,
          force: false,
          errorOnExist: true,
        }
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
      editorTools.find((tool) => tool.name === command.type).output.safeParse(value).success,
  });
}

async function serve(options, socket, values) {
  const journal = createDiagnostics();
  const binding = await browserPort(options.directory, values.profile, values.port);
  const host = await serveBrowser({
    ...options,
    profile: values.profile,
    port: binding.port,
    dispatch: dispatcher,
    journal,
  });
  let stop;
  try {
    stop = await listen(socket, host.dispatch, host.present, host.link, journal);
    await binding.remember();
    console.log(JSON.stringify({ ready: true, url: host.url, profile: values.profile }));
    if (!values['no-open'])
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
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

async function serveManaged(options, socket) {
  const journal = createDiagnostics();
  let dispatch;
  let editor;
  // Importing can write before a project session exists. Reserve IPC first.
  const requireReady = () => {
    if (!dispatch) throw new Error('not-ready');
    return dispatch;
  };
  const stop = await listen(
    socket,
    (raw) => requireReady()(raw),
    (settings) => {
      requireReady();
      return editor.present(settings);
    },
    undefined,
    journal
  );
  try {
    editor = await openEditor(options);
    dispatch = dispatcher(editor);
    journal.connected(true);
    editor.context.once('close', stop);
    editor.page.once('close', () => editor.context.close());
    console.log(JSON.stringify({ ready: true, projectId: editor.projectId }));
  } catch (error) {
    await stop();
    await editor?.context.close();
    throw error;
  }
}

async function main() {
  const {
    values,
    positionals: [action, arg, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      level: { type: 'string' },
      source: { type: 'string' },
      limit: { type: 'string' },
      audio: { type: 'string', multiple: true, default: [] },
      profile: { type: 'string', default: 'default' },
      headless: { type: 'boolean' },
      managed: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      port: { type: 'string' },
      restore: { type: 'string', multiple: true, default: [] },
      project: { type: 'string' },
    },
  });
  if (!action || action === 'help') {
    console.log(
      'sniptale-editor serve [VIDEO_OR_ZIP | --project ID] [--no-open] [--port PORT] [--audio FILE ...]\n' +
        'sniptale-editor serve --restore BACKUP.zip [--restore OTHER.zip] [--project ID]\n' +
        'sniptale-editor serve --managed | --headless    Use isolated Chromium storage.\n' +
        'sniptale-editor url    Print a private pairing link. Do not share it.\n' +
        'sniptale-editor show | settings | call JSON | mcp | tools\n' +
        'sniptale-editor attach-codex VERSION    Use CODEX_THREAD_ID and SNIPTALE_CODEX_BIN.\n' +
        'sniptale-editor logs [--level info|warn|error] [--source SOURCE] [--limit 1..512] | doctor\n' +
        'sniptale-editor ai list | ai configure    Configure via JSON on stdin only.\n' +
        '  add-provider: operation, name, connectionType, baseUrl, optional apiKey and management\n' +
        '  add-model: operation, providerId, providerIncarnation, modelCode, task, optional audio\n' +
        '  select: operation, scenario, modelId, destinationBinding (from ai list)\n' +
        'sniptale-editor skill install    Install for Codex without overwriting an existing skill.\n' +
        'Start serve before mcp. Use --profile NAME to select a persistent session.'
    );
    for (const tool of editorTools) console.log(tool.name, tool.description);
    return;
  }
  if (action === 'tools')
    return console.log(
      JSON.stringify({ version: editingProtocolVersion, tools: editingToolSchemas() })
    );
  if (extra.length) throw new Error('invalid-input');
  if (action === 'skill' && arg === 'install') return installSkill();
  const input = arg && action === 'serve' ? resolve(arg) : undefined;
  const archives = values.restore.map((path) => resolve(path));
  const audio = values.audio.map((path) => resolve(path));
  const { directory, socket } = await editorProfile(values.profile);

  if (action === 'doctor' || action === 'logs') {
    if (arg) throw new Error('invalid-input');
    const command = {
      type: 'diagnostics.' + action,
      level: values.level,
      source: values.source,
      limit: values.limit === undefined ? undefined : Number(values.limit),
    };
    let send;
    try {
      send = await connect(socket);
    } catch (error) {
      if (action !== 'doctor') throw error;
      return console.log(JSON.stringify({ server: false, browser: false, session: null }));
    }
    return console.log(JSON.stringify(await send(command)));
  }
  if (action === 'ai') {
    if (arg !== 'list' && arg !== 'configure') throw new Error('invalid-input');
    const input = arg === 'list' ? { operation: 'list' } : await readConfiguration(process.stdin);
    const client = await connect(socket);
    return console.log(JSON.stringify(await client.ai(input)));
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
    } catch (error) {
      client.close();
      throw error;
    }
    return;
  }
  if (action === 'call' || action === 'mcp') {
    const send = await connect(socket);
    if (action === 'call') return console.log(JSON.stringify(await send(JSON.parse(arg))));
    return connectMcp(editingToolSchemas(), String(editingProtocolVersion), send.mcp);
  }
  if (action !== 'serve' || (arg && values.project) || (arg && !/\.(webm|mp4|mov|zip)$/i.test(arg)))
    throw new Error('invalid-input');
  const options = { directory, audio, input, projectId: values.project, archives };
  if (archives.some((file) => !/\.zip$/i.test(file)) || (input && archives.length))
    throw new Error('invalid-input');
  if (!values.headless && !values.managed) return serve(options, socket, values);
  if (archives.length || values.port || values['no-open']) throw new Error('invalid-input');
  return serveManaged({ ...options, headless: Boolean(values.headless) }, socket);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
