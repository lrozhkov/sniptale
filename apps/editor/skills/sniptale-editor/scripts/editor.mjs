import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [action, name, file, ...extra] = process.argv.slice(2);
const entry = resolve(
  process.env.SNIPTALE_EDITOR_ENTRY || 'node_modules/@sniptale/editor/editor.mjs'
);
function run(args, capture = false) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}
if (action === 'tools' && !file && !extra.length) {
  const { version, tools } = JSON.parse(run(['tools'], true));
  const result = name ? tools.find((tool) => tool.name === name) : tools.map((tool) => tool.name);
  if (!result) throw new Error('Unknown tool. Run tools to list the installed commands.');
  console.log(JSON.stringify({ version, result }, null, 2));
} else if (action === 'call' && name && !extra.length) {
  const raw = readFileSync(file ?? 0, 'utf8').replace(/^\uFEFF/, '');
  const command = JSON.parse(raw);
  if (typeof command?.type !== 'string') throw new Error('Missing command type.');
  run(['call', '--profile', name, JSON.stringify(command)]);
} else {
  throw new Error('Usage: editor.mjs tools [NAME] | call PROFILE [FILE]');
}
