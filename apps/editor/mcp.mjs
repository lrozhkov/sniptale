import { newProjectTool } from '@sniptale/runtime-contracts/video/editing';
import { actionHelp, collectFrames, previewRequest } from './requests.mjs';
import { bindReviewClient } from './wake.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

export async function connectMcp(tools, version, call, createProject, desktop) {
  const enabled = process.env.SNIPTALE_CLAUDE_CHANNEL === '1';
  const server = new Server(
    { name: 'sniptale-editor', version },
    {
      capabilities: {
        tools: {},
        resources: {},
        ...(enabled ? { experimental: { 'claude/channel': {} } } : {}),
      },
    }
  );
  const client = bindReviewClient(
    call,
    process.env,
    enabled
      ? (content) =>
          server.notification({ method: 'notifications/claude/channel', params: { content } })
      : undefined,
    process.stdin
  );
  const index = actionHelp(tools, 'index');
  const resources = [
    { name: 'index', uri: 'sniptale://tools/index', value: index },
    ...index.flatMap(({ name, actions }) =>
      actions.map((action) => ({
        name: name + ' ' + action,
        uri: 'sniptale://tools/' + name + '/' + action,
        value: actionHelp(tools, name, action),
      }))
    ),
  ];
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: resources.map(({ name, uri }) => ({ name, uri, mimeType: 'application/json' })),
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    if (params.uri.startsWith('sniptale://preview/'))
      return { contents: [await call.preview(params.uri)] };
    const item = resources.find((entry) => entry.uri === params.uri);
    if (!item) throw new Error('unknown-resource');
    return {
      contents: [{ uri: item.uri, mimeType: 'application/json', text: JSON.stringify(item.value) }],
    };
  });
  server.onclose = client.close;
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      if (
        !tools.some((tool) => tool.name === params.name) ||
        Object.hasOwn(params.arguments ?? {}, 'type')
      )
        throw new Error('invalid-request');
      if (
        params.name === 'project.new' &&
        !newProjectTool.input.safeParse(params.arguments).success
      )
        throw new Error('invalid-request');
      if (
        params.arguments?.dryRun === true &&
        ['timeline.edit', 'edit.batch'].includes(params.name)
      )
        previewRequest({ ...params.arguments, type: params.name });
      const scoped = desktop?.(params, signal);
      const request = { ...params.arguments, type: params.name };
      const value = scoped
        ? await scoped
        : params.name === 'project.new'
          ? await createProject(params.arguments.version)
          : params.name === 'frames.render'
            ? await collectFrames(client.invoke, request)
            : params.name === 'preview.range'
              ? await call(request, signal)
              : await client.invoke(request);
      if ((params.name === 'export.status' || params.name === 'preview.range') && value.preview) {
        const { uri, mimeType, bytes: size } = value.preview;
        const content = [
          { type: 'text', text: JSON.stringify(value) },
          { type: 'resource_link', name: 'Preview', uri, mimeType, size },
        ];
        if (
          mimeType === 'image/png' ||
          (mimeType === 'audio/wav' && params.name === 'preview.range')
        ) {
          const { blob } = await call.preview(uri);
          content.push({
            type: mimeType === 'image/png' ? 'image' : 'audio',
            mimeType,
            data: blob,
          });
        }
        return { structuredContent: value, content };
      }
      if (params.name === 'frames.render') {
        const metadata = { ...value, frames: value.frames.map(({ png: _png, ...frame }) => frame) };
        return {
          structuredContent: metadata,
          content: [
            {
              type: 'text',
              text: JSON.stringify(metadata),
            },
            ...value.frames.map((frame) => ({
              type: 'image',
              mimeType: 'image/png',
              data: frame.png,
            })),
          ],
        };
      }
      return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: error.code
              ? 'service-unavailable'
              : error.message === 'closed'
                ? 'closed: check diagnostics.doctor, then session.show if offline. Inspect before retrying.'
                : error.message,
          },
        ],
      };
    }
  });
  await server.connect(new StdioServerTransport());
}
