import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEditingRequest } from '@sniptale/runtime-contracts/video/editing';

export async function readRequest(arg, file, stdin = process.stdin) {
  if (arg !== undefined && file) throw new Error('conflicting-input');
  if (arg === undefined && !file && stdin.isTTY) throw new Error('expected-json');
  let raw = arg;
  if (raw === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of file ? createReadStream(file) : stdin) {
      size += chunk.length;
      if (size > 2 ** 20) throw new Error('too-large');
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('invalid-json: use UTF-8 stdin or --file REQUEST.json');
  }
}

// Validate the whole plan before its first write. Only server receipts can advance the version.
export async function runSequence(send, plan) {
  if (
    !Array.isArray(plan?.steps) ||
    !plan.steps.length ||
    plan.steps.length > 512 ||
    Object.keys(plan).some((k) => !['version', 'steps'].includes(k))
  )
    throw new Error('invalid-plan');
  const requests = plan.steps.map((step, i) => {
    if (
      !['timeline.edit', 'tracks.switch', 'edit.batch', 'project.save', 'voice.generate'].includes(
        step?.type
      ) ||
      'review' in step ||
      'version' in step ||
      (step.type === 'voice.generate' ? !step.requestId : 'requestId' in step)
    )
      throw new Error('invalid-step:' + i);
    return parseEditingRequest({
      ...step,
      version: plan.version,
      requestId: step.requestId ?? randomUUID(),
    });
  });
  let version = plan.version;
  const results = [];
  for (const request of requests) {
    try {
      const result = await send({ ...request, version });
      version = result.version;
      results.push(result);
    } catch (error) {
      throw new Error(
        'step:' +
          results.length +
          ':' +
          error.message +
          '; version=' +
          version +
          '; inspect before continuing',
        { cause: error }
      );
    }
  }
  return { version, results };
}

export async function saveFrames(send, arg, out) {
  const parts = arg?.split(',');
  if (
    !out ||
    !parts?.length ||
    parts.length > 512 ||
    parts.some((v) => !v.trim() || !Number.isFinite(Number(v)) || Number(v) < 0)
  )
    throw new Error('expected-times-and-output');
  const { version } = await send({ type: 'project.inspect' });
  await mkdir(out, { recursive: true });
  const folder = await mkdtemp(join(out, 'frames-'));
  const frames = [];
  async function render(times) {
    let response;
    try {
      response = await send({ type: 'frames.render', version, times });
    } catch (error) {
      if (error.message !== 'frame-budget' || times.length === 1) throw error;
      const mid = Math.ceil(times.length / 2);
      await render(times.slice(0, mid));
      await render(times.slice(mid));
      return;
    }
    for (const { png, ...frame } of response.frames) {
      const file = join(folder, String(frames.length + 1).padStart(3, '0') + '.png');
      await writeFile(file, Buffer.from(png, 'base64'), { flag: 'wx' });
      frames.push({ ...frame, file });
    }
  }
  for (let i = 0; i < parts.length; i += 8) await render(parts.slice(i, i + 8).map(Number));
  return { version, frames };
}

// Project inspection calls these regions "focus". Both read commands use the document path.
function fieldPath(path) {
  return path?.replace(/^focus(?=\.|$)/, 'zoom.regions');
}

// Resolve one branch without sending the entire model to an agent.
export function describeFields(types, path = '') {
  function variants(ref) {
    const node = types[ref];
    if (node.items !== undefined) return variants(node.items);
    return node.variants?.flatMap(variants) ?? [node];
  }
  let nodes = variants(0);
  for (const key of path ? fieldPath(path).split('.') : []) {
    const refs = new Set(
      nodes.flatMap((node) => {
        if (node.fields && Object.hasOwn(node.fields, key)) return [node.fields[key].ref];
        return node.additional === undefined ? [] : [node.additional];
      })
    );
    if (!refs.size) {
      const names = new Set(nodes.flatMap((node) => Object.keys(node.fields ?? {})));
      throw new Error(
        'unknown-field:' + key + (names.size ? ' available: ' + [...names].join(', ') : ' (leaf)')
      );
    }
    nodes = [...refs].flatMap(variants);
  }
  return nodes.map(({ type, fields, values, additional }) => ({
    type,
    values,
    additional: types[additional]?.type,
    fields:
      fields &&
      Object.fromEntries(
        Object.entries(fields).map(([name, { ref, optional, description }]) => [
          name,
          {
            type: types[ref].type,
            optional,
            description: description || undefined,
            values: types[ref].values,
          },
        ])
      ),
  }));
}

export function trackReadRequest(arg, extra) {
  if (arg === 'transitions' && extra.length <= 1)
    return { type: 'tracks.read', catalog: { kind: arg, ...(extra[0] ? { name: extra[0] } : {}) } };
  if (arg === 'animations' && !extra.length) return { type: 'tracks.read', catalog: { kind: arg } };
  if (arg === 'animation' && extra.length === 2)
    return { type: 'tracks.read', catalog: { kind: arg, packId: extra[0], documentId: extra[1] } };
  if (extra.length) throw new Error('invalid-input');
  return {
    type: 'tracks.read',
    path:
      fieldPath(arg)
        ?.split('.')
        .map((k) => (/^\d+$/.test(k) ? Number(k) : k)) ?? [],
  };
}
