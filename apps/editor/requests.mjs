import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { editorTools, parseEditingRequest } from '@sniptale/runtime-contracts/video/editing';

// Examples use the installed operations. Only explicit help requests receive their payloads.
const recipes = new Map([
  [
    'return',
    {
      tool: 'edit.batch',
      actions: ['spatial.create'],
      use: 'Open on a detail. Pull back once. Disable entry only at the opening or a deliberate cut.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        operations: [
          {
            type: 'spatial.create',
            ref: 'reveal',
            timeDomain: 'result',
            start: 0,
            end: 4,
            preset: 'return',
            camera: {
              targetX: 0.37,
              targetY: 0.45,
              fov: 38,
              focusDistance: 1,
              focusRange: 0.12,
              blur: 0,
            },
          },
          {
            type: 'object.edit',
            id: '$reveal',
            action: 'update',
            changes: [
              { action: 'set', path: ['enter', 'type'], value: 'none' },
              { action: 'set', path: ['enter', 'duration'], value: 0 },
            ],
          },
        ],
      },
      check:
        'Set the target from a frame. Check 0, 0.8, 2, 3.2 and 4 seconds. Keep the edges covered.',
    },
  ],
  [
    'group',
    {
      tool: 'edit.batch',
      actions: ['shape.create', 'title.create', 'object.edit'],
      use: 'Move a badge and its label together. Duplicate the badge and change only the text.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        operations: [
          {
            type: 'shape.create',
            ref: 'badge',
            timeDomain: 'result',
            start: 1,
            end: 3,
            values: { x: 0.1, y: 0.72, width: 0.3, height: 0.14, fill: '#135466ff', radius: 16 },
            keys: [
              { at: 0, property: 'x', value: 0.1, transition: 'ease-in-out' },
              { at: 0.55, property: 'x', value: 0.155 },
            ],
          },
          {
            type: 'title.create',
            ref: 'name',
            timeDomain: 'result',
            start: 1,
            end: 3,
            text: 'STATUS',
            box: { x: 0.1, y: 0.72, width: 0.3, height: 0.14 },
            fontSize: 0.05,
            parent: { id: '$badge', at: 1 },
          },
          {
            type: 'object.edit',
            id: '$badge',
            action: 'duplicate',
            ref: 'second',
            group: { at: 6, titles: [{ id: '$name', text: 'READY' }] },
          },
        ],
      },
      check: 'Allow 8 seconds. Check both labels at the start, middle and end of their motion.',
    },
  ],
  [
    'budget',
    {
      tool: 'project.inspect',
      use: 'Compare a 5.25 s take with 5 s of footage at 1x. Replace the example times and TAKE_ID.',
      inspect: {
        type: 'project.inspect',
        scenes: [{ seconds: 5.25, source: [{ start: 1, end: 6 }] }],
      },
      check:
        'Read rhythm.budget and voiceover.resultSlices. Try more footage first. Preview alternatives separately.',
      alternatives: [
        {
          type: 'edit.batch',
          dryRun: true,
          timeline: [{ kind: 'speed', start: 5, end: 5.75, rate: 0.75, audio: 'speed' }],
          operations: [],
        },
        {
          type: 'edit.batch',
          dryRun: true,
          timeline: [{ kind: 'freeze', at: 5.9, duration: 0.25 }],
          operations: [],
        },
        {
          type: 'edit.batch',
          dryRun: true,
          operations: [
            {
              type: 'object.edit',
              id: 'audio/voiceover/@TAKE_ID',
              action: 'update',
              changes: [{ action: 'set', path: ['tempo'], value: 1.05 }],
            },
          ],
        },
      ],
      speech:
        'Do not change speech speed without approval. Never repeat paid synthesis to adjust timing.',
    },
  ],
]);

// Derive the action list from the same discriminated schemas exported by MCP.
function actionsOf(tools) {
  return tools.flatMap((tool) => {
    const fields = tool.inputSchema.properties ?? {};
    const groups = [
      ['operations', fields.operations?.items],
      ['timeline', fields.timeline?.items],
      ['edit', fields.edit],
    ];
    return groups.flatMap(([field, union]) =>
      (union?.oneOf ?? []).map((schema) => {
        const key = schema.properties.type?.const ?? schema.properties.kind?.const;
        const recipe = Array.from(recipes).find(
          ([, value]) => value.tool === tool.name && value.actions?.includes(key)
        );
        return {
          ...(recipe ? { recipe: recipe[0] } : {}),
          tool: tool.name,
          field,
          action: key,
          dryRun: !['animation', 'lottie'].includes(key),
          schema,
        };
      })
    );
  });
}

// The package builder extracts the literal union from Gallery's persisted speed type.
export function describeRates(tools, types) {
  const [{ values }] = describeFields(types, 'edits.rate');
  if (!values?.length || !values.every(Number.isFinite)) throw new Error('missing-speed-rates');
  for (const entry of actionsOf(tools)) {
    if (entry.action === 'speed') entry.schema.properties.rate.enum = values;
  }
  return tools;
}

export function previewRequest(raw) {
  if (!['timeline.edit', 'edit.batch'].includes(raw?.type))
    throw new Error('check-requires-timeline.edit-or-edit.batch');
  const definition = editorTools.find((tool) => tool.name === raw.type);
  const parsed = definition.request.safeParse({ ...raw, requestId: randomUUID(), dryRun: true });
  if (!parsed.success) {
    const errors = parsed.error.issues.slice(0, 32).map((issue) => {
      const path = issue.path
        .filter((part) => typeof part === 'number' || /^[a-zA-Z]{1,48}$/.test(part))
        .join('.');
      const expected =
        issue.minimum !== undefined
          ? 'min ' + issue.minimum
          : issue.maximum !== undefined
            ? 'max ' + issue.maximum
            : (issue.expected ?? issue.values?.join('|') ?? '');
      return [path || raw.type, issue.code, expected].filter(Boolean).join(' ');
    });
    throw new Error('invalid-request ' + errors.join(', ') + '; see tools ' + raw.type);
  }
  return parsed.data;
}

// Keep required fields, discriminators and bounds for quick lookup.
export function compactHelp(value) {
  return JSON.stringify(value, (key, v) =>
    ['$schema', 'additionalProperties', 'outputSchema', 'description', 'pattern'].includes(key)
      ? undefined
      : v
  );
}
export function actionHelp(tools, name, action) {
  const recipe = recipes.get(name);
  if (!action && recipe && tools.some((tool) => tool.name === recipe.tool))
    return structuredClone(recipe);
  const actions = actionsOf(tools);
  if (!action && name !== 'index') {
    const matches = actions.filter((item) => item.action === name);
    if (!matches.length) throw new Error('unknown-tool');
    return matches.length === 1 ? matches[0] : matches;
  }
  if (name === 'index')
    return tools.map((tool) => {
      const names = Array.from(recipes)
        .filter(([, recipe]) => recipe.tool === tool.name)
        .map(([name]) => name);
      return {
        name: tool.name,
        ...(names.length ? { recipes: names } : {}),
        ...(tool.name === 'voice.generate' ? { paid: true } : {}),
        actions: actions.filter((entry) => entry.tool === tool.name).map((entry) => entry.action),
      };
    });
  const detail = actions.find((item) => item.tool === name && item.action === action);
  if (!detail) throw new Error('unknown-action');
  return detail;
}

export async function bindLottieFile(request, file) {
  if (!file) return request;
  if (
    request?.type !== 'timeline.edit' ||
    request.edit?.kind !== 'lottie' ||
    Object.hasOwn(request.edit, 'json') ||
    !file.toLowerCase().endsWith('.json')
  )
    throw new Error('expected-lottie-edit');
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > 524288) throw new Error('lottie-too-large');
    chunks.push(chunk);
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const result = { ...request, edit: { ...request.edit, json } };
  if (Buffer.byteLength(JSON.stringify(result)) > 2 ** 20) throw new Error('lottie-too-large');
  return result;
}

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
      ![
        'timeline.edit',
        'tracks.switch',
        'edit.batch',
        'project.save',
        'audio.import',
        'media.import',
        'voice.generate',
      ].includes(step?.type) ||
      'review' in step ||
      'version' in step ||
      (step.type === 'voice.generate' ? !step.requestId : 'requestId' in step)
    )
      throw new Error('invalid-step:' + i);
    try {
      return parseEditingRequest({
        ...step,
        version: plan.version,
        requestId: step.requestId ?? randomUUID(),
      });
    } catch (error) {
      const hint = error.message.endsWith('font-size-fraction')
        ? ' Use fontSize as a fraction of canvas height, e.g. 0.05.'
        : '';
      throw new Error('step:' + i + ':' + error.message + hint + ' No steps applied.', {
        cause: error,
      });
    }
  });
  let version = plan.version;
  const results = [];
  for (const request of requests) {
    try {
      const result = await send({ ...request, version });
      if (result.issues?.length)
        throw new Error('preview-failed ' + JSON.stringify(result.issues.slice(0, 8)));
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

async function* frameBatches(send, request) {
  try {
    yield await send(request);
  } catch (error) {
    const { times } = request;
    if (error.message !== 'frame-budget' || request.sheet || times.length === 1) throw error;
    const mid = Math.ceil(times.length / 2);
    yield* frameBatches(send, { ...request, times: times.slice(0, mid) });
    yield* frameBatches(send, { ...request, times: times.slice(mid) });
  }
}

// Keep a single MCP reply within the service response budget even after splitting.
export async function collectFrames(send, request) {
  let result;
  let bytes = 0;
  for await (const response of frameBatches(send, parseEditingRequest(request))) {
    result ??= { ...response, frames: [] };
    if (
      response.version !== request.version ||
      response.fps !== result.fps ||
      response.sourceId !== result.sourceId
    )
      throw Error('stale');
    for (const frame of response.frames) {
      bytes += frame.png.length;
      if (bytes > 64 * 2 ** 20) throw Error('frame-budget');
      result.frames.push(frame);
    }
  }
  return result;
}

export async function saveFrames(
  send,
  arg,
  out,
  { sheet, sample, from, to, source, settings } = {}
) {
  let overrides;
  if (settings !== undefined) {
    if (source) throw Error('invalid-request');
    try {
      overrides = JSON.parse(settings);
    } catch {
      throw Error('invalid-frame-settings');
    }
  }
  const { version, duration, resultDuration, frameTimeline } = await send({
    type: 'project.inspect',
  });
  if (sample !== undefined && !source && frameTimeline?.error) throw Error(frameTimeline.error);
  const limit = source ? duration : (frameTimeline?.duration ?? resultDuration);
  let sourceId;
  let parts = arg?.split(',');
  if (sample !== undefined) {
    const count = Number(sample);
    const start = Number(from ?? 0);
    const end = Number(to ?? limit);
    if (
      arg !== undefined ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 512 ||
      !(start >= 0 && end > start && end <= limit)
    )
      throw new Error('expected-sample-count-and-range');
    parts = Array.from({ length: count }, (_, i) =>
      String(start + (end - start) * ((i + 0.5) / count))
    );
  } else if (from !== undefined || to !== undefined) throw new Error('expected-sample-count');
  if (
    !out ||
    !parts?.length ||
    parts.length > 512 ||
    parts.some((v) => !v.trim() || !Number.isFinite(Number(v)) || Number(v) < 0)
  )
    throw new Error('expected-times-and-output');
  await mkdir(out, { recursive: true });
  const folder = await mkdtemp(join(out, 'frames-'));
  const frames = [];
  for (let i = 0; i < parts.length; i += 8) {
    const request = {
      type: 'frames.render',
      version,
      times: parts.slice(i, i + 8).map(Number),
      sheet,
      ...(source ? { timeDomain: 'source' } : {}),
      ...(settings !== undefined ? { settings: overrides } : {}),
    };
    for await (const response of frameBatches(send, request)) {
      sourceId = response.sourceId;
      for (const { png, ...frame } of response.frames) {
        const file = join(folder, String(frames.length + 1).padStart(3, '0') + '.png');
        await writeFile(file, Buffer.from(png, 'base64'), { flag: 'wx' });
        frames.push({ ...frame, file });
      }
    }
  }
  return { version, frames, sourceId, timeDomain: source ? 'source' : 'result' };
}

// Project inspection calls these regions "focus". Both read commands use the document path.
function fieldPath(path) {
  return path?.replace(/^focus(?=\.|$)/, 'zoom.regions');
}

// Resolve one branch without sending the entire model to an agent.
export function describeFields(types, path = '', compact = false) {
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
    type: compact && values ? undefined : type,
    values,
    additional: types[additional]?.type,
    fields:
      fields &&
      Object.fromEntries(
        Object.entries(fields).map(([name, { ref, optional, description }]) => [
          name,
          {
            ...(compact
              ? {
                  type: types[ref].values
                    ? undefined
                    : types[ref].fields
                      ? 'object'
                      : types[ref].items !== undefined
                        ? 'array'
                        : types[ref].type,
                  optional: optional || undefined,
                }
              : {
                  type: types[ref].type,
                  optional,
                  description: description || undefined,
                }),
            values: types[ref].values,
          },
        ])
      ),
  }));
}

export function trackReadRequest(arg, extra) {
  if (!extra.length && /\/[@#]/.test(arg ?? ''))
    return { type: 'tracks.read', catalog: { kind: 'objects', id: arg } };
  if (arg === 'captured') {
    const start = Number(extra[0] ?? 0);
    if (
      extra.length > 1 ||
      (extra.length && !extra[0]?.trim()) ||
      !Number.isFinite(start) ||
      start < 0 ||
      start > 86400
    )
      throw Error('invalid-input');
    return { type: 'tracks.read', catalog: { kind: 'captured', start } };
  }
  if (arg === 'beats') {
    if (extra.length < 1 || extra.length > 2 || !extra[0]) throw Error('invalid-input');
    const start = extra.length === 2 ? Number(extra[1]) : undefined;
    if (
      start !== undefined &&
      (!Number.isFinite(start) || start < 0 || start > 86400 || !extra[1].trim())
    )
      throw Error('invalid-input');
    return {
      type: 'tracks.read',
      catalog: { kind: 'beats', id: extra[0], ...(start === undefined ? {} : { start }) },
    };
  }
  if (arg === 'objects') {
    const [id, seconds] = extra;
    if (extra.length > 2 || (extra.length && !id?.trim())) throw Error('invalid-input');
    const at = seconds === undefined ? undefined : Number(seconds);
    if (at !== undefined && (!seconds.trim() || !Number.isFinite(at) || at < 0))
      throw Error('invalid-input');
    return {
      type: 'tracks.read',
      catalog: { kind: 'objects', ...(id ? { id } : {}), ...(at === undefined ? {} : { at }) },
    };
  }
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

/** Only the local CLI chooses a path. Never expose a filesystem sink to MCP. */
export async function savePreview(send, job, out, signal) {
  if (job.state !== 'ready' || !job.preview)
    throw Error(
      job.error ??
        (job.state === 'running'
          ? 'preview-running: ' + job.jobId
          : job.state === 'cancelled'
            ? 'cancelled'
            : 'missing-preview')
    );
  signal?.throwIfAborted();
  const { blob, mimeType } = await send.preview(job.preview.uri);
  signal?.throwIfAborted();
  const data = Buffer.from(blob, 'base64');
  if (data.length !== job.preview.bytes || mimeType !== job.preview.mimeType)
    throw Error('invalid-preview');
  // Publish a complete file exclusively, including when another writer wins during the render.
  const folder = await mkdtemp(join(dirname(out), '.sniptale-preview-'));
  const temp = join(folder, 'media');
  try {
    await writeFile(temp, data, { flag: 'wx', mode: 0o600, signal });
    signal?.throwIfAborted();
    await link(temp, out);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return { ...job, file: out };
}

export async function previewFile(send, mode, out, options, signal) {
  if (
    !out ||
    !['audio', 'video', 'sheet'].includes(mode) ||
    !options.from?.trim() ||
    !options.to?.trim()
  )
    throw Error('expected-preview-mode-from-to-out');
  const start = Number(options.from),
    end = Number(options.to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end - start > 10
  )
    throw Error('invalid-range: select up to 10 seconds');
  if (options.source && mode !== 'audio') throw Error('source-requires-audio');
  const version = options.version ?? (await send({ type: 'project.inspect' })).version;
  const request = parseEditingRequest({
    type: 'preview.range',
    version,
    requestId: randomUUID(),
    mode,
    start,
    end,
    levels: mode !== 'sheet',
    timeDomain: options.source ? 'source' : 'result',
    waitMs: 30000,
  });
  const job = await send(request, signal);
  if (job.state === 'running') {
    await send({ type: 'export.cancel', jobId: job.jobId });
    throw Error('preview-timeout: select a shorter interval or use asynchronous preview.range');
  }
  return savePreview(send, job, out, signal);
}
