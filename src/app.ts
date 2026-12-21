import { Hono } from 'hono';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { anthropicError, upstreamError } from './http/errors';
import { AccountPoolRouter, PoolExhaustedError } from './routing/account-pool';
import { AccountConfigError, parseAccounts } from './routing/account-config';
import { D1AccountStore } from './security/account-store';
import { D1AccessTokenStore } from './security/access-token';
import { D1EventStore, type EventType } from './security/event-store';
import { D1SettingsStore, type SettingValue } from './security/settings-store';
import {
  adminCookieName,
  clearAdminCookie,
  createAdminSession,
  setAdminCookie,
  verifyAdminPassword,
  verifyAdminSession,
} from './security/admin-auth';
import { translateOpenAIStreamToAnthropic } from './streaming/openai-to-anthropic';
import { translateAnthropicToOpenAI } from './translator/anthropic-to-openai';
import { translateOpenAIToAnthropic } from './translator/openai-to-anthropic';
import { MODEL_ALIASES, modelRegistry } from './models/registry';
import type { AnthropicMessagesRequest, AnthropicResponse } from './types/anthropic';
import type { OpenAIChatResponse } from './types/openai';
import type { PoolEnvironment, ProviderAccount } from './routing/types';
import { usageHourStart, type UsageRecord } from './routing/usage';

export type Env = PoolEnvironment & {
  ACCESS_TOKEN?: string;
};

export type AppOptions = {
  fetchImpl?: typeof fetch;
};

function envValue(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function positiveSeconds(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function settingNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(value) : typeof value === 'string' && Number(value) > 0 ? value : undefined;
}

function accountStore(env: Env) {
  return env.DB && env.MASTER_KEY ? new D1AccountStore(env.DB, env.MASTER_KEY) : null;
}

function eventStore(env: Env) {
  return env.DB ? new D1EventStore(env.DB) : null;
}

async function recordEvent(env: Env, accountId: string | null, type: EventType, detail: Record<string, unknown> = {}) {
  try {
    await eventStore(env)?.record(accountId, type, detail);
  } catch {
    // Observability must never make a proxy response fail.
  }
}

async function recordUsage(c: Context<{ Bindings: Env }>, router: AccountPoolRouter, env: Env, record: UsageRecord) {
  const task = router.recordUsage(env, record).catch(() => undefined);
  let executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
  try {
    executionCtx = c.executionCtx;
  } catch {
    executionCtx = undefined;
  }
  if (executionCtx) {
    executionCtx.waitUntil(task);
    return;
  }
  await task;
}

const ALLOWED_SETTINGS = new Set([
  'global_rpm_limit',
  'global_rpd_limit',
  'max_attempts',
  'ttft_timeout_ms',
  'emergency_stop',
  'provider_order',
  'rpd_reset_hour',
]);

function isSettingValue(value: unknown): value is SettingValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.every(isSettingValue);
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).every(isSettingValue);
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function normalizeAdminAccount(body: Record<string, unknown> | null): Pick<ProviderAccount, 'id' | 'provider' | 'email' | 'baseUrl' | 'apiKey' | 'limits'> {
  if (!body) throw new AccountConfigError('Invalid account payload');
  const pool = parseAccounts({ ACCOUNT_POOL_JSON: JSON.stringify([body]) });
  const account = pool[0];
  if (!account) throw new AccountConfigError('Invalid account payload');
  return account;
}

async function testProviderKey(account: Pick<ProviderAccount, 'baseUrl' | 'apiKey'>, fetchImpl?: typeof fetch) {
  try {
    const requester = fetchImpl ?? fetch;
    const response = await requester(`${account.baseUrl}/models`, {
      method: 'GET',
      headers: { authorization: `Bearer ${account.apiKey}` },
    });
    return response.ok;
  } catch {
    return false;
  }
}

function bearerOrApiKey(request: Request): string | undefined {
  const direct = request.headers.get('x-api-key');
  if (direct) return direct;
  const authorization = request.headers.get('authorization');
  if (!authorization?.toLowerCase().startsWith('bearer ')) return undefined;
  return authorization.slice(7).trim();
}

async function hasValidAccess(request: Request, env: Env): Promise<boolean> {
  const configured = env.ACCESS_TOKEN;
  const provided = bearerOrApiKey(request);
  if (!provided) return false;
  if (env.DB) {
    const tokenStore = new D1AccessTokenStore(env.DB);
    if (await tokenStore.isConfigured()) return tokenStore.verify(provided);
  }
  return Boolean(configured && provided === configured);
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

  const adminUi = (c: Context<{ Bindings: Env }>) => {
    if (!c.env.ASSETS) return c.text('Admin UI assets are not configured', 503);
    return c.env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url))).then((response) => {
      const headers = new Headers(response.headers);
      headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
      headers.set('x-content-type-options', 'nosniff');
      headers.set('referrer-policy', 'no-referrer');
      headers.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    });
  };
  app.get('/admin', adminUi);
  app.get('/admin/', adminUi);

  app.use('/v1/*', async (c, next) => {
    if (!await hasValidAccess(c.req.raw, c.env)) return c.json({ type: 'error', error: { type: 'authentication_error', message: 'Invalid access token' } }, 401);
    await next();
  });

  const cookieValue = (request: Request) => {
    const cookies = request.headers.get('cookie')?.split(';') ?? [];
    const prefix = `${adminCookieName()}=`;
    return cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(prefix))?.slice(prefix.length) ?? null;
  };

  const adminSession = async (request: Request, env: Env) => verifyAdminSession(cookieValue(request), env.SESSION_SECRET ?? '');

  app.post('/admin/login', async (c) => {
    c.header('cache-control', 'no-store');
    const body = await c.req.json().catch(() => null) as { password?: unknown } | null;
    if (!envValue(body?.password) || !c.env.ADMIN_PASSWORD_HASH || !c.env.SESSION_SECRET) {
      return c.json({ error: 'Invalid credentials' }, 401);
    }
    if (!await verifyAdminPassword(body!.password as string, c.env.ADMIN_PASSWORD_HASH)) {
      return c.json({ error: 'Invalid credentials' }, 401);
    }
    const ttl = positiveSeconds(c.env.ADMIN_SESSION_TTL_SECONDS, 3_600);
    const session = await createAdminSession(c.env.SESSION_SECRET, ttl);
    c.header('set-cookie', setAdminCookie(session.value, ttl));
    return c.json({ authenticated: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
  });

  app.use('/admin/*', async (c, next) => {
    c.header('cache-control', 'no-store');
    if (c.req.path === '/admin/login') return next();
    const session = await adminSession(c.req.raw, c.env);
    if (!session) return c.json({ error: 'Admin authentication required' }, 401);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.req.header('x-csrf-token') !== session.csrfToken) {
      return c.json({ error: 'Invalid CSRF token' }, 403);
    }
    await next();
  });

  app.post('/admin/logout', (c) => {
    c.header('set-cookie', clearAdminCookie());
    return c.json({ authenticated: false });
  });

  app.get('/admin/accounts', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    return c.json({ data: await store.list() });
  });

  app.get('/admin/status', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    const settings = c.env.DB ? await new D1SettingsStore(c.env.DB).list() : {};
    return c.json({ accounts: await store.list(), settings, emergencyStop: settings.emergency_stop === true });
  });

  app.get('/admin/models', (c) => c.json({ models: modelRegistry(), aliases: MODEL_ALIASES }));

  app.get('/admin/activity', async (c) => {
    const store = eventStore(c.env);
    if (!store) return c.json({ error: 'D1 event storage is not configured' }, 503);
    const limit = Number(c.req.query('limit') ?? 100);
    return c.json({ data: await store.recent(Number.isFinite(limit) ? limit : 100) });
  });

  app.get('/admin/settings', async (c) => {
    if (!c.env.DB) return c.json({ error: 'D1 settings storage is not configured' }, 503);
    return c.json({ data: await new D1SettingsStore(c.env.DB).list() });
  });

  app.put('/admin/settings', async (c) => {
    if (!c.env.DB) return c.json({ error: 'D1 settings storage is not configured' }, 503);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || Object.keys(body).some((key) => !ALLOWED_SETTINGS.has(key) || !isSettingValue(body[key]))) {
      return c.json({ error: 'Invalid settings payload' }, 400);
    }
    const store = new D1SettingsStore(c.env.DB);
    for (const [key, value] of Object.entries(body)) await store.put(key, value as SettingValue);
    return c.json({ data: await store.list() });
  });

  app.post('/admin/accounts', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    try {
      const account = normalizeAdminAccount(body);
      if (!await testProviderKey(account, options.fetchImpl)) return c.json({ error: 'Provider key test failed' }, 400);
      const created = await store.create(account);
      await recordEvent(c.env, created.id, 'account_created', { provider: created.provider });
      return c.json({ data: created }, 201);
    } catch (error) {
      if (error instanceof AccountConfigError) return c.json({ error: 'Invalid account payload' }, 400);
      return c.json({ error: 'Unable to create account' }, 500);
    }
  });

  app.put('/admin/accounts/:id/key', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    const body = await c.req.json().catch(() => null) as { apiKey?: unknown } | null;
    if (!envValue(body?.apiKey)) return c.json({ error: 'Invalid account payload' }, 400);
    const current = await store.getProviderAccount(c.req.param('id'));
    if (!current || !await testProviderKey({ ...current, apiKey: body!.apiKey as string }, options.fetchImpl)) {
      return c.json({ error: 'Provider key test failed' }, 400);
    }
    const updated = await store.replaceKey(current.id, body!.apiKey as string);
    if (updated) await recordEvent(c.env, updated.id, 'key_replaced');
    return updated ? c.json({ data: updated }) : c.json({ error: 'Account not found' }, 404);
  });

  app.patch('/admin/accounts/:id', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    const body = await c.req.json().catch(() => null) as { status?: unknown } | null;
    if (body?.status !== 'active' && body?.status !== 'disabled' && body?.status !== 'invalid') return c.json({ error: 'Invalid account status' }, 400);
    const updated = await store.setStatus(c.req.param('id'), body.status);
    if (updated) await recordEvent(c.env, updated.id, 'account_status_changed', { status: updated.status });
    return updated ? c.json({ data: updated }) : c.json({ error: 'Account not found' }, 404);
  });

  app.delete('/admin/accounts/:id', async (c) => {
    const store = accountStore(c.env);
    if (!store) return c.json({ error: 'D1 account storage is not configured' }, 503);
    await store.remove(c.req.param('id'));
    await recordEvent(c.env, c.req.param('id'), 'account_deleted');
    return c.body(null, 204);
  });

  app.post('/admin/token', async (c) => {
    if (!c.env.DB) return c.json({ error: 'D1 token storage is not configured' }, 503);
    const body = await c.req.json().catch(() => null) as { token?: unknown; graceSeconds?: unknown } | null;
    const token = envValue(body?.token) ? body!.token as string : randomToken();
    const graceSeconds = typeof body?.graceSeconds === 'number' && Number.isInteger(body.graceSeconds) && body.graceSeconds >= 0 ? body.graceSeconds : 0;
    const result = await new D1AccessTokenStore(c.env.DB).rotate(token, graceSeconds);
    await recordEvent(c.env, null, 'token_rotated', { graceSeconds });
    return c.json({ token, ...result });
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

    const settings = c.env.DB ? await new D1SettingsStore(c.env.DB).list() : {};
    if (settings.emergency_stop === true) return anthropicError(503, 'Proxy emergency stop is active', 'overloaded_error');

    const upstreamRequest = translateAnthropicToOpenAI(body);
    const inputTokens = Math.max(1, Math.ceil(JSON.stringify(body).length / 4));
    let providerResult: Awaited<ReturnType<AccountPoolRouter['complete']>>;
    try {
      const store = accountStore(c.env);
      const routingEnv = store
        ? { ...c.env, ACCOUNT_POOL: await store.listProviderAccounts(), GLOBAL_RPM_LIMIT: settingNumber(settings.global_rpm_limit), GLOBAL_RPD_LIMIT: settingNumber(settings.global_rpd_limit) }
        : { ...c.env, GLOBAL_RPM_LIMIT: settingNumber(settings.global_rpm_limit), GLOBAL_RPD_LIMIT: settingNumber(settings.global_rpd_limit) };
      providerResult = await poolRouter.complete(upstreamRequest, routingEnv, c.req.raw.signal);
      if (providerResult.response.status === 401 || providerResult.response.status === 403) {
        await recordEvent(c.env, providerResult.accountId, 'key_invalid', { status: providerResult.response.status });
      } else if (providerResult.response.status === 429) {
        await recordEvent(c.env, providerResult.accountId, 'cooldown', { status: providerResult.response.status, attempts: providerResult.attempts });
      }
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
      await recordUsage(c, poolRouter, c.env, {
        hourStart: usageHourStart(),
        accountId: providerResult.accountId,
        modelId: providerResult.modelId ?? body.model,
        requests: 1,
        inputTokens,
        outputTokens: 0,
        errors: 1,
        failovers: Math.max(0, providerResult.attempts - 1),
      });
      const error = await upstreamError(providerResult.response);
      error.headers.forEach((value, key) => headers.set(key, value));
      return new Response(error.body, { status: error.status, headers });
    }

    if (body.stream) {
      await recordUsage(c, poolRouter, c.env, {
        hourStart: usageHourStart(),
        accountId: providerResult.accountId,
        modelId: providerResult.modelId ?? body.model,
        requests: 1,
        inputTokens,
        outputTokens: 0,
        errors: 0,
        failovers: Math.max(0, providerResult.attempts - 1),
      });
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
      await recordUsage(c, poolRouter, c.env, {
        hourStart: usageHourStart(),
        accountId: providerResult.accountId,
        modelId: providerResult.modelId ?? body.model,
        requests: 1,
        inputTokens,
        outputTokens: 0,
        errors: 1,
        failovers: Math.max(0, providerResult.attempts - 1),
      });
      return anthropicError(502, 'Provider returned invalid JSON');
    }
    await recordUsage(c, poolRouter, c.env, {
      hourStart: usageHourStart(),
      accountId: providerResult.accountId,
      modelId: providerResult.modelId ?? body.model,
      requests: 1,
      inputTokens: openAIResponse.usage?.prompt_tokens ?? inputTokens,
      outputTokens: openAIResponse.usage?.completion_tokens ?? 0,
      errors: 0,
      failovers: Math.max(0, providerResult.attempts - 1),
    });
    const response: AnthropicResponse = translateOpenAIToAnthropic(openAIResponse, body.model);
    headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(response), { status: 200, headers });
  });

  app.notFound((c) => c.json({ type: 'error', error: { type: 'not_found_error', message: 'Not found' } }, 404));
  return app;
}
