import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { translate } from '../../../../platform/i18n';

const loggerDebugMock = vi.fn();
const loggerErrorMock = vi.fn();
const fetchMock = vi.fn();

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({
    debug: loggerDebugMock,
    error: loggerErrorMock,
    info: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  }),
}));

function createRecordedRequest(input: RequestInfo | URL, init?: RequestInit) {
  return {
    body: init?.body ? JSON.parse(String(init.body)) : null,
    method: init?.method ?? 'GET',
    url: String(input),
  };
}

function resetTransportMocks() {
  loggerDebugMock.mockReset();
  loggerErrorMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
}

function createMultimodalRequestArgs() {
  return {
    apiKey: 'secret-key',
    baseUrl: 'https://ollama.local',
    modelCode: 'gpt-4.1',
    userContent: [{ type: 'text' as const, text: 'Project snapshot' }],
  };
}

beforeEach(resetTransportMocks);
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('maps rate-limit and server failures onto translated transport errors', async () => {
  const { requestChatCompletion } = await import('./request');
  const requests: ReturnType<typeof createRecordedRequest>[] = [];

  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(createRecordedRequest(input, init));

    return new Response('{}', {
      headers: { 'Content-Type': 'application/json' },
      status: requests.length === 1 ? 429 : 500,
    });
  });

  await expect(
    requestChatCompletion({
      apiKey: 'secret-key',
      baseUrl: 'https://ollama.local',
      modelCode: 'llama3.2',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize this page',
    })
  ).rejects.toThrow(translate('background.runtime.llmRateLimitExceeded'));

  await expect(
    requestChatCompletion({
      apiKey: 'secret-key',
      baseUrl: 'https://ollama.local',
      modelCode: 'llama3.2',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize this page',
    })
  ).rejects.toThrow(translate('background.runtime.llmServerError'));
});

it('joins multimodal text parts from multimodal provider responses', async () => {
  const { requestMultimodalChatCompletion } = await import('./request');
  const requests: ReturnType<typeof createRecordedRequest>[] = [];

  fetchMock.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(createRecordedRequest(input, init));
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: '{"steps":[' },
                { type: 'image_url' },
                { type: 'text', text: ']}' },
              ],
            },
          },
        ],
      }),
      {
        headers: { 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  });

  await expect(
    requestMultimodalChatCompletion({
      ...createMultimodalRequestArgs(),
      providerErrorLabel: 'Ollama local',
      systemPrompt: 'Return JSON',
    })
  ).resolves.toBe('{"steps":[]}');
});

it('maps unknown provider error payloads without exposing provider body text', async () => {
  const { requestMultimodalChatCompletion } = await import('./request');
  const requests: ReturnType<typeof createRecordedRequest>[] = [];

  fetchMock.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(createRecordedRequest(input, init));
    return new Response(JSON.stringify({ error: { message: 'upstream body token=secret' } }), {
      headers: { 'Content-Type': 'application/json' },
      status: 418,
    });
  });

  let thrownError: unknown;
  try {
    await requestMultimodalChatCompletion({
      ...createMultimodalRequestArgs(),
      systemPrompt: 'Return JSON',
    });
  } catch (error) {
    thrownError = error;
  }

  expect(thrownError).toBeInstanceOf(Error);
  expect((thrownError as Error).message).toBe('API error (418): Unknown error');
  expect((thrownError as Error).message).not.toMatch(/upstream body|token=secret/);
});

it('maps aborted transport requests onto the translated timeout error', async () => {
  const { requestChatCompletion } = await import('./request');

  fetchMock.mockImplementation(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })
  );

  const pending = requestChatCompletion({
    apiKey: 'secret-key',
    baseUrl: 'https://ollama.local',
    modelCode: 'llama3.2',
    systemPrompt: 'Return JSON',
    userPrompt: 'Summarize this page',
  });
  const rejection = expect(pending).rejects.toThrow(
    translate('background.runtime.llmRequestTimeout')
  );

  await vi.advanceTimersByTimeAsync(30_000);

  await rejection;
});

it.each([
  [401, 'text/html', 'background.runtime.llmInvalidApiKey'],
  [429, 'text/plain', 'background.runtime.llmRateLimitExceeded'],
  [500, 'text/html', 'background.runtime.llmServerError'],
] as const)(
  'preserves HTTP %i errors when the provider body is not JSON',
  async (status, contentType, key) => {
    const { requestMultimodalChatCompletion } = await import('./request');
    fetchMock.mockResolvedValueOnce(
      new Response('upstream token=never-expose', {
        headers: { 'Content-Type': contentType },
        status,
      })
    );
    await expect(
      requestMultimodalChatCompletion({
        ...createMultimodalRequestArgs(),
        systemPrompt: 'Return JSON',
      })
    ).rejects.toThrow(translate(key));
    expect(JSON.stringify(loggerDebugMock.mock.calls)).not.toContain('never-expose');
    expect(JSON.stringify(loggerErrorMock.mock.calls)).not.toContain('never-expose');
  }
);

it('recognizes a Qwen context-window refusal without exposing provider message text', async () => {
  const { requestChatCompletion } = await import('./request');
  fetchMock.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          code: '400',
          type: 'invalid_request_error',
          message:
            'Слишком длинный запрос — не помещается в контекстное окно модели. Private synthetic detail.',
        },
      },
      { status: 400 }
    )
  );
  await expect(
    requestChatCompletion({
      apiKey: 'fixture',
      baseUrl: 'https://provider.test',
      modelCode: 'model',
      connectionType: 'neuraldeep',
      systemPrompt: 'Prompt',
      userPrompt: 'Synthetic input',
    })
  ).rejects.toMatchObject({
    requestFailureCode: 'context-window-exceeded',
    message: translate('background.runtime.llmContextWindowExceeded'),
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(loggerErrorMock.mock.calls)).not.toContain('Private synthetic detail');
});

it.each([
  [403, 'permission-denied', 'settings.aiProviders.providerStatusDenied'],
  [402, 'quota-exceeded', 'settings.aiProviders.providerStatusQuota'],
  [404, 'model-unavailable', 'settings.aiProviders.providerStatusModelUnavailable'],
] as const)(
  'explains HTTP %i with a fixed reason and localized description',
  async (status, reason, key) => {
    const { requestChatCompletion } = await import('./request');
    fetchMock.mockResolvedValueOnce(new Response('private-provider-message', { status }));
    await expect(
      requestChatCompletion({
        apiKey: 'fixture',
        baseUrl: 'https://provider.test',
        modelCode: 'model',
        systemPrompt: 'Prompt',
        userPrompt: 'Synthetic input',
      })
    ).rejects.toMatchObject({ reason, message: translate(key) });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(loggerErrorMock.mock.calls)).not.toContain('private-provider-message');
  }
);
