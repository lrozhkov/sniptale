import { bindReviewClient } from './wake.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export async function connectMcp(tools, version, call) {
  const enabled = process.env.SNIPTALE_CLAUDE_CHANNEL === '1';
  const server = new Server(
    { name: 'sniptale-editor', version },
    { capabilities: { tools: {}, ...(enabled ? { experimental: { 'claude/channel': {} } } : {}) } }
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
  server.onclose = client.close;
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      if (
        !tools.some((tool) => tool.name === params.name) ||
        Object.hasOwn(params.arguments ?? {}, 'type')
      )
        throw new Error('invalid-request');
      const value = await client.invoke({ ...params.arguments, type: params.name });
      if (params.name === 'frames.render')
        return {
          structuredContent: value,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ...value,
                frames: value.frames.map(({ time, width, height }) => ({ time, width, height })),
              }),
            },
            ...value.frames.map((frame) => ({
              type: 'image',
              mimeType: 'image/png',
              data: frame.png,
            })),
          ],
        };
      return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: error.code ? 'service-unavailable' : error.message }],
      };
    }
  });
  await server.connect(new StdioServerTransport());
}
