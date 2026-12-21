import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { anthropicError, upstreamError } from './http/errors';
import { OpenAICompatibleProvider, type ProviderClient } from './providers/openai-compatible';
import { translateOpenAIStreamToAnthropic } from './streaming/openai-to-anthropic';
import { translateAnthropicToOpenAI } from './translator/anthropic-to-openai';
import { translateOpenAIToAnthropic } from './translator/openai-to-anthropic';
import type { AnthropicMessagesRequest, AnthropicResponse } from './types/anthropic';
import type { OpenAIChatResponse } from './types/openai';

export type Env = {
  ACCESS_TOKEN?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  DEFAULT_MODEL?: string;
};

export type AppOptions = {
  fetchImpl?: typeof fetch;
  providerFactory?: (env: Env, fetchImpl?: typeof fetch) => ProviderClient;
};

function bearerOrApiKey(request: Request): string | undefined {
  const direct = request.headers.get('x-api-key');
  if (direct) return direct;
  const authorization = request.headers.get('authorization');
  if (!authorization?.toLowerCase().startsWith('bearer ')) return undefined;
  return authorization.slice(7).trim();
}

function hasValidAccess(request: Request, env: Env): boolean {
  const configured = env.ACCESS_TOKEN;
  return Boolean(configured && bearerOrApiKey(request) === configured);
}

function defaultProvider(env: Env, fetchImpl?: typeof fetch): ProviderClient {
  return new OpenAICompatibleProvider({
    baseUrl: env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
    apiKey: env.OPENAI_API_KEY ?? '',
    fetchImpl,
  });
}

function jsonRequestBody(value: unknown): AnthropicMessagesRequest | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Partial<AnthropicMessagesRequest>;
  if (typeof body.model !== 'string' || !Array.isArray(body.messages) || typeof body.max_tokens !== 'number') return null;
  return body as AnthropicMessagesRequest;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.get('/health', (c) => c.json({ status: 'ok', service: 'multi-free-llm-proxy' }));

  app.use('/v1/*', async (c, next) => {
    if (!hasValidAccess(c.req.raw, c.env)) return c.json({ type: 'error', error: { type: 'authentication_error', message: 'Invalid access token' } }, 401);
    await next();
  });

  app.get('/v1/models', (c) => {
    const defaultModel = c.env.DEFAULT_MODEL ?? 'openai/gpt-4o-mini';
    const ids = ['opus', 'sonnet', 'haiku', defaultModel];
    return c.json({
      object: 'list',
      data: [...new Set(ids)].map((id) => ({
        id,
        object: 'model',
        display_name: id,
        created_at: new Date(0).toISOString(),
        type: 'model',
      })),
    });
  });

  app.post('/v1/messages/count_tokens', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<AnthropicMessagesRequest> | null;
    if (!body) return c.json({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid JSON body' } }, 400);
    const serialized = JSON.stringify(body);
    return c.json({ input_tokens: Math.max(1, Math.ceil(serialized.length / 4)) });
  });

  app.post('/v1/messages', async (c) => {
    const body = jsonRequestBody(await c.req.json().catch(() => null));
    if (!body) return anthropicError(400, 'Request must include model, messages, and max_tokens');

    const provider = (options.providerFactory ?? defaultProvider)(c.env, options.fetchImpl);
    const upstreamRequest = translateAnthropicToOpenAI(body);
    let providerResult: Awaited<ReturnType<ProviderClient['complete']>>;
    try {
      providerResult = await provider.complete(upstreamRequest, c.req.raw.signal);
    } catch {
      return anthropicError(502, 'Unable to reach the upstream provider');
    }

    const headers = new Headers({
      'x-proxy-provider': providerResult.provider,
      'x-proxy-attempts': '1',
    });
    if (!providerResult.response.ok) {
      const error = await upstreamError(providerResult.response);
      error.headers.forEach((value, key) => headers.set(key, value));
      return new Response(error.body, { status: error.status, headers });
    }

    if (body.stream) {
      if (!providerResult.response.body) return anthropicError(502, 'Provider returned an empty stream');
      c.header('x-proxy-provider', providerResult.provider);
      c.header('x-proxy-attempts', '1');
      return streamSSE(c, async (stream) => {
        for await (const event of translateOpenAIStreamToAnthropic(providerResult.response, body.model)) {
          await stream.writeSSE({ event: event.event, data: JSON.stringify(event.data) });
        }
      });
    }

    let openAIResponse: OpenAIChatResponse;
    try {
      openAIResponse = (await providerResult.response.json()) as OpenAIChatResponse;
    } catch {
      return anthropicError(502, 'Provider returned invalid JSON');
    }
    const response: AnthropicResponse = translateOpenAIToAnthropic(openAIResponse, body.model);
    headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(response), { status: 200, headers });
  });

  app.notFound((c) => c.json({ type: 'error', error: { type: 'not_found_error', message: 'Not found' } }, 404));
  return app;
}
