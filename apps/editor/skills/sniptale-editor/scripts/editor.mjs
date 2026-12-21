import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

const [action, name, file, ...extra] = process.argv.slice(2);
const bundled = fileURLToPath(new URL('../../../editor.mjs', import.meta.url));
const installed = new URL('./entry.json', import.meta.url);
const entry =
  process.env.SNIPTALE_EDITOR_ENTRY ||
  (existsSync(installed)
    ? JSON.parse(readFileSync(installed, 'utf8'))
    : existsSync(bundled)
      ? bundled
      : null);
if (!entry) throw new Error('Use sniptale-editor call directly or set SNIPTALE_EDITOR_ENTRY.');
function run(args, capture = false) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    stdio: [capture ? 'ignore' : 'inherit', capture ? 'pipe' : 'inherit', 'inherit'],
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
  run(['call', '--profile', name, ...(file ? ['--file', file] : [])]);
} else {
  throw new Error('Usage: editor.mjs tools [NAME] | call PROFILE [FILE]');
}
