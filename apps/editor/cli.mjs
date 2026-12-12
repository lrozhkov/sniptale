import { homedir } from 'node:os';
import { lstat, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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
      'sniptale-editor serve VIDEO_OR_ZIP | serve --project ID [--headless] [--audio FILE ...]\n' +
        'sniptale-editor call JSON | mcp | tools\n' +
        'Start serve before mcp. Use --profile NAME to select a persistent session.'
    );
    for (const tool of editingTools) console.log(tool.name, tool.description);
    return;
  }
  if (action === 'tools')
    return console.log(
      JSON.stringify({ version: editingProtocolVersion, tools: editingToolSchemas() })
    );
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(values.profile) || extra.length || !process.getuid)
    throw new Error('invalid-profile');
  const directory = join(homedir(), '.sniptale-editor', values.profile);
  for (const path of [join(homedir(), '.sniptale-editor'), directory]) {
    await mkdir(path, { mode: 0o700, recursive: true });
    const info = await lstat(path);
    if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0)
      throw new Error('unsafe-profile');
  }
  const socket = join(directory, 'api.sock');
  if (Buffer.byteLength(socket) > 100) throw new Error('profile-path-too-long');

  if (action === 'call' || action === 'mcp') {
    const send = await connect(socket);
    if (action === 'call') return console.log(JSON.stringify(await send(JSON.parse(arg))));
    return connectMcp(editingToolSchemas(), String(editingProtocolVersion), send);
  }
  if (
    action !== 'serve' ||
    Boolean(arg) === Boolean(values.project) ||
    (arg && !/\.(webm|mp4|mov|zip)$/i.test(arg))
  )
    throw new Error('invalid-input');
  const editor = await openEditor({
    directory,
    audio: values.audio,
    input: arg && resolve(arg),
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
    const stop = await listen(socket, dispatch);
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
