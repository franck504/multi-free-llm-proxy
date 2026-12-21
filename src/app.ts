import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { anthropicError, upstreamError } from './http/errors';
import { AccountPoolRouter, PoolExhaustedError } from './routing/account-pool';
import { AccountConfigError } from './routing/account-config';
import { translateOpenAIStreamToAnthropic } from './streaming/openai-to-anthropic';
import { translateAnthropicToOpenAI } from './translator/anthropic-to-openai';
import { translateOpenAIToAnthropic } from './translator/openai-to-anthropic';
import type { AnthropicMessagesRequest, AnthropicResponse } from './types/anthropic';
import type { OpenAIChatResponse } from './types/openai';
import type { PoolEnvironment } from './routing/types';

export type Env = PoolEnvironment & {
  ACCESS_TOKEN?: string;
};

export type AppOptions = {
  fetchImpl?: typeof fetch;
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

function jsonRequestBody(value: unknown): AnthropicMessagesRequest | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Partial<AnthropicMessagesRequest>;
  if (typeof body.model !== 'string' || !Array.isArray(body.messages) || typeof body.max_tokens !== 'number') return null;
  return body as AnthropicMessagesRequest;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env }>();
  const poolRouter = new AccountPoolRouter(options.fetchImpl);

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

    const upstreamRequest = translateAnthropicToOpenAI(body);
    let providerResult: Awaited<ReturnType<AccountPoolRouter['complete']>>;
    try {
      providerResult = await poolRouter.complete(upstreamRequest, c.env, c.req.raw.signal);
    } catch (error) {
      if (error instanceof PoolExhaustedError) {
        return anthropicError(429, error.message, 'rate_limit_error', error.retryAfterSeconds);
      }
      if (error instanceof AccountConfigError) return anthropicError(500, 'Invalid account pool configuration');
      return anthropicError(502, 'Unable to reach the upstream provider');
    }

    const headers = new Headers({
      'x-proxy-provider': providerResult.provider,
      'x-proxy-account': providerResult.accountId,
      'x-proxy-attempts': String(providerResult.attempts),
    });
    if (!providerResult.response.ok) {
      const error = await upstreamError(providerResult.response);
      error.headers.forEach((value, key) => headers.set(key, value));
      return new Response(error.body, { status: error.status, headers });
    }

    if (body.stream) {
      if (!providerResult.response.body) return anthropicError(502, 'Provider returned an empty stream');
      c.header('x-proxy-provider', providerResult.provider);
      c.header('x-proxy-account', providerResult.accountId);
      c.header('x-proxy-attempts', String(providerResult.attempts));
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
