import { mkdir, cp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { editorProfile } from './profile.mjs';
import { parseArgs } from 'node:util';
import {
  editingToolSchemas,
  editingTools,
  parseEditingRequest,
  editingProtocolVersion,
} from '@sniptale/runtime-contracts/video/editing';
import { openEditor } from './browser.mjs';
import { connect, createDispatcher, listen } from './service.mjs';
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

async function main() {
  const {
    values,
    positionals: [action, arg, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      audio: { type: 'string', multiple: true, default: [] },
      profile: { type: 'string', default: 'default' },
      headless: { type: 'boolean' },
      project: { type: 'string' },
    },
  });
  if (!action || action === 'help') {
    console.log(
      'sniptale-editor serve [VIDEO_OR_ZIP | --project ID] [--headless] [--audio FILE ...]\n' +
        'sniptale-editor show | settings | call JSON | mcp | tools\n' +
        'sniptale-editor skill install    Install for Codex without overwriting an existing skill.\n' +
        'Start serve before mcp. Use --profile NAME to select a persistent session.'
    );
    for (const tool of editingTools) console.log(tool.name, tool.description);
    return;
  }
  if (action === 'tools')
    return console.log(
      JSON.stringify({ version: editingProtocolVersion, tools: editingToolSchemas() })
    );
  if (extra.length) throw new Error('invalid-input');
  if (action === 'skill' && arg === 'install') return installSkill();
  const input = arg && action === 'serve' ? resolve(arg) : undefined;
  const audio = values.audio.map((path) => resolve(path));
  const { directory, socket } = await editorProfile(values.profile);

  if (action === 'show' || action === 'settings') {
    const client = await connect(socket);
    return client.show(action === 'settings');
  }
  if (action === 'call' || action === 'mcp') {
    const send = await connect(socket);
    if (action === 'call') return console.log(JSON.stringify(await send(JSON.parse(arg))));
    return connectMcp(editingToolSchemas(), String(editingProtocolVersion), send);
  }
  if (action !== 'serve' || (arg && values.project) || (arg && !/\.(webm|mp4|mov|zip)$/i.test(arg)))
    throw new Error('invalid-input');
  const editor = await openEditor({
    directory,
    audio,
    input,
    projectId: values.project,
    headless: Boolean(values.headless),
  });
  try {
    const dispatch = createDispatcher({
      ...editor,
      parse: parseEditingRequest,
      validate: (command, value) =>
        editingTools.find((tool) => tool.name === command.type).output.safeParse(value).success,
    });
    const stop = await listen(socket, dispatch, editor.present);
    editor.context.once('close', stop);
    editor.page.once('close', () => editor.context.close());
    console.log(JSON.stringify({ ready: true, projectId: editor.projectId }));
  } catch (error) {
    await editor.context.close();
    throw error;
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
