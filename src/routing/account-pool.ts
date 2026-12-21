import { OpenAICompatibleProvider } from '../providers/openai-compatible';
import type { OpenAIChatRequest } from '../types/openai';
import { InMemoryQuotaStore } from './in-memory-quota';
import type { PoolEnvironment, ProviderAccount, QuotaReservation, RoutedResponse } from './types';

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
  private readonly quota = new InMemoryQuotaStore();

  constructor(private readonly fetchImpl?: typeof fetch) {}

  async complete(
    request: OpenAIChatRequest,
    env: PoolEnvironment,
    signal?: AbortSignal,
  ): Promise<RoutedResponse> {
    const accounts = parseAccounts(env);
    const maxAttempts = Math.min(accounts.length, Math.floor(numberOr(env.MAX_ATTEMPTS, 3)));
    const excluded = new Set<string>();
    const estimatedTokens = estimateTokens(request);
    let lastResponse: Response | undefined;
    let lastProvider = 'openai-compatible';
    let lastAccountId = 'none';
    let retryAfter = 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const selected = this.quota.reserve(accounts, request.model, estimatedTokens, excluded);
      if (!selected) throw new PoolExhaustedError(retryAfter);
      excluded.add(selected.account.id);
      const provider = new OpenAICompatibleProvider({
        baseUrl: selected.account.baseUrl,
        apiKey: selected.account.apiKey,
        fetchImpl: this.fetchImpl,
      });
      lastAccountId = selected.account.id;
      lastProvider = selected.account.provider;

      let result: Awaited<ReturnType<OpenAICompatibleProvider['complete']>>;
      try {
        result = await provider.complete(request, signal);
      } catch (error) {
        this.quota.markFailure(selected.reservation);
        if (attempt === maxAttempts) throw error;
        continue;
      }

      lastResponse = result.response;
      if (result.response.ok) {
        if (request.stream) {
          try {
            result = { ...result, response: await bufferFirstChunk(result.response, numberOr(env.TTFT_TIMEOUT_MS, 15_000)) };
          } catch (error) {
            this.quota.markFailure(selected.reservation);
            if (attempt === maxAttempts) throw error;
            continue;
          }
        }
        this.quota.markSuccess(selected.reservation);
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
      if (result.response.status === 401 || result.response.status === 403) {
        this.quota.markInvalid(selected.reservation);
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
      if (result.response.status === 429) {
        retryAfter = retryAfterSeconds(result.response);
        this.quota.markRateLimited(selected.reservation, retryAfter * 1_000);
      } else if (result.response.status >= 500) {
        this.quota.markFailure(selected.reservation);
      } else {
        return { response: result.response, provider: lastProvider, accountId: lastAccountId, attempts: attempt };
      }
    }

    if (lastResponse) return { response: lastResponse, provider: lastProvider, accountId: lastAccountId, attempts: maxAttempts };
    throw new PoolExhaustedError(retryAfter);
  }
}

export { parseAccounts, retryAfterSeconds };
