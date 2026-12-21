import { OpenAICompatibleProvider } from '../providers/openai-compatible';
import { capMaxTokens, resolveModelRoutes, sanitizeProviderParameters } from '../models/registry';
import type { OpenAIChatRequest } from '../types/openai';
import { DurableObjectQuotaBackend, InMemoryQuotaBackend, type QuotaBackend } from './quota-backend';
import type { PoolEnvironment, ProviderAccount, QuotaAccount, QuotaHints, RoutedResponse } from './types';

export class PoolExhaustedError extends Error {
  constructor(readonly retryAfterSeconds = 1) {
    super('All provider accounts are currently unavailable');
    this.name = 'PoolExhaustedError';
  }
}

export class FirstTokenTimeoutError extends Error {
  constructor() {
    super('The upstream provider did not send a first token before the TTFT limit');
    this.name = 'FirstTokenTimeoutError';
  }
}

function numberOr(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseAccounts(env: PoolEnvironment): ProviderAccount[] {
  if (env.ACCOUNT_POOL_JSON) {
    try {
      const parsed = JSON.parse(env.ACCOUNT_POOL_JSON) as Array<Partial<ProviderAccount>>;
      const accounts = parsed
        .filter((account) => typeof account.id === 'string' && typeof account.apiKey === 'string')
        .map((account) => ({
          id: account.id!,
          provider: account.provider ?? 'openai-compatible',
          email: account.email,
          apiKey: account.apiKey!,
          baseUrl: account.baseUrl ?? env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
          status: account.status ?? 'active',
          limits: account.limits,
        }));
      if (accounts.length > 0) return accounts;
    } catch {
      // Invalid pool configuration falls back to the single development account below.
    }
  }

  if (!env.OPENAI_API_KEY) return [];
  return [
    {
      id: 'default',
      provider: 'openai-compatible',
      apiKey: env.OPENAI_API_KEY,
      baseUrl: env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
      status: 'active',
    },
  ];
}

function estimateTokens(request: OpenAIChatRequest) {
  return Math.max(1, Math.ceil(JSON.stringify(request).length / 4));
}

function retryAfterSeconds(response: Response) {
  const value = response.headers.get('retry-after');
  if (!value) return 1;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
  const date = Date.parse(value);
  return Number.isNaN(date) ? 1 : Math.max(1, Math.ceil((date - Date.now()) / 1000));
}

function resetSeconds(value: string | null): number | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric > 1_000_000_000_000) return Math.max(0, (numeric - Date.now()) / 1_000);
    if (numeric > 1_000_000_000) return Math.max(0, numeric - Date.now() / 1_000);
    return Math.max(0, numeric);
  }
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, (date - Date.now()) / 1_000);
  const match = value.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (!match || (!match[1] && !match[2] && !match[3])) return undefined;
  return Number(match[1] ?? 0) * 3_600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

function firstHeader(response: Response, names: string[]) {
  for (const name of names) {
    const value = response.headers.get(name);
    if (value !== null) return value;
  }
  return null;
}

function quotaHints(response: Response): QuotaHints {
  const remainingRequests = firstHeader(response, ['x-ratelimit-remaining-requests', 'x-ratelimit-remaining']);
  const remainingTokens = firstHeader(response, ['x-ratelimit-remaining-tokens']);
  const resetRequests = firstHeader(response, ['x-ratelimit-reset-requests', 'x-ratelimit-reset']);
  const resetTokens = firstHeader(response, ['x-ratelimit-reset-tokens']);
  const hints: QuotaHints = {};
  if (remainingRequests !== null && Number.isFinite(Number(remainingRequests))) hints.remainingRequests = Math.max(0, Number(remainingRequests));
  if (remainingTokens !== null && Number.isFinite(Number(remainingTokens))) hints.remainingTokens = Math.max(0, Number(remainingTokens));
  hints.resetRequestsSeconds = resetSeconds(resetRequests);
  hints.resetTokensSeconds = resetSeconds(resetTokens);
  return hints;
}

async function needsModelRetry(response: Response) {
  try {
    const payload = (await response.clone().json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: { tool_calls?: Array<{ function?: { arguments?: string } }> };
      }>;
    };
    return Boolean(payload.choices?.some((choice) => {
      if (choice.finish_reason === 'length') return true;
      return choice.message?.tool_calls?.some((call) => {
        if (typeof call.function?.arguments !== 'string') return true;
        try {
          JSON.parse(call.function.arguments || '{}');
          return false;
        } catch {
          return true;
        }
      }) ?? false;
    }));
  } catch {
    return false;
  }
}

async function bufferFirstChunk(response: Response, timeoutMs: number): Promise<Response> {
  if (!response.body) throw new FirstTokenTimeoutError();
  const reader = response.body.getReader();
  let first: ReadableStreamReadResult<Uint8Array>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    first = await Promise.race([
      reader.read(),
      new Promise<ReadableStreamReadResult<Uint8Array>>((_, reject) => {
        timer = setTimeout(() => reject(new FirstTokenTimeoutError()), timeoutMs);
      }),
    ]);
  } catch (error) {
    await reader.cancel();
    reader.releaseLock();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (first.done || !first.value) {
    reader.releaseLock();
    throw new FirstTokenTimeoutError();
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first.value);
      void (async () => {
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (next.value) controller.enqueue(next.value);
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        } finally {
          reader.releaseLock();
        }
      })();
    },
    cancel() {
      void reader.cancel();
    },
  });
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export class AccountPoolRouter {
  private readonly localQuota = new InMemoryQuotaBackend();

  constructor(private readonly fetchImpl?: typeof fetch) {}

  async complete(
    request: OpenAIChatRequest,
    env: PoolEnvironment,
    signal?: AbortSignal,
  ): Promise<RoutedResponse> {
    const accounts = parseAccounts(env);
    const quota: QuotaBackend = env.QUOTA ? new DurableObjectQuotaBackend(env.QUOTA) : this.localQuota;
    const quotaAccounts: QuotaAccount[] = accounts.map(({ id, status, limits }) => ({ id, status, limits }));
    const routes = resolveModelRoutes(request.model, request);
    const maxAttempts = Math.min(accounts.length, Math.floor(numberOr(env.MAX_ATTEMPTS, 3)));
    const excluded = new Set<string>();
    const estimatedTokens = estimateTokens(request);
    let lastResponse: Response | undefined;
    let lastProvider = 'openai-compatible';
    let lastAccountId = 'none';
    let retryAfter = 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let selected: Awaited<ReturnType<QuotaBackend['reserve']>> = null;
      let route = routes[0];
      for (const candidateRoute of routes) {
        const eligibleAccounts = candidateRoute.provider
          ? quotaAccounts.filter((candidate) => {
            const provider = accounts.find((account) => account.id === candidate.id)?.provider;
            return provider === candidateRoute.provider || provider === 'openai-compatible';
          })
          : quotaAccounts;
        selected = await quota.reserve(eligibleAccounts, candidateRoute.upstreamModel, estimatedTokens, excluded);
        if (selected) {
          route = candidateRoute;
          break;
        }
      }
      if (!selected) throw new PoolExhaustedError(retryAfter);
      const account = accounts.find((candidate) => candidate.id === selected.accountId);
      if (!account) throw new PoolExhaustedError(retryAfter);
      excluded.add(account.id);
      const provider = new OpenAICompatibleProvider({
        baseUrl: account.baseUrl,
        apiKey: account.apiKey,
        fetchImpl: this.fetchImpl,
      });
      lastAccountId = account.id;
      lastProvider = account.provider;

      let result: Awaited<ReturnType<OpenAICompatibleProvider['complete']>>;
      try {
        const providerRequest = sanitizeProviderParameters(
          capMaxTokens({ ...request, model: route.upstreamModel }, route.capabilities),
          route.capabilities,
        );
        result = await provider.complete(providerRequest, signal);
      } catch (error) {
        await quota.markFailure(selected.reservation);
        if (attempt === maxAttempts) throw error;
        continue;
      }

      lastResponse = result.response;
      const hints = quotaHints(result.response);
      if (Object.keys(hints).length > 0) await quota.recalibrate(selected.reservation, hints);
      if (result.response.ok) {
        if (!request.stream && await needsModelRetry(result.response)) {
          await quota.markFailure(selected.reservation);
          if (attempt < maxAttempts) continue;
        }
        if (request.stream) {
          try {
            result = { ...result, response: await bufferFirstChunk(result.response, numberOr(env.TTFT_TIMEOUT_MS, 15_000)) };
          } catch (error) {
            await quota.markFailure(selected.reservation);
            if (attempt === maxAttempts) throw error;
            continue;
          }
        }
        await quota.markSuccess(selected.reservation);
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
      if (result.response.status === 401 || result.response.status === 403) {
        await quota.markInvalid(selected.reservation);
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
      if (result.response.status === 429) {
        retryAfter = retryAfterSeconds(result.response);
        await quota.markRateLimited(selected.reservation, retryAfter * 1_000);
      } else if (result.response.status >= 500) {
        await quota.markFailure(selected.reservation);
      } else {
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
    }

    if (lastResponse) return { response: lastResponse, provider: lastProvider, accountId: lastAccountId, attempts: maxAttempts };
    throw new PoolExhaustedError(retryAfter);
  }
}

export { parseAccounts, quotaHints, resetSeconds, retryAfterSeconds };
