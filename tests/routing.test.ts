import { describe, expect, it } from 'vitest';
import { AccountPoolRouter, PoolExhaustedError, quotaHints } from '../src/routing/account-pool';
import { InMemoryQuotaStore } from '../src/routing/in-memory-quota';
import type { ProviderAccount } from '../src/routing/types';
import { standardResponse } from './fixtures/openai-responses';

const accounts: ProviderAccount[] = [
  {
    id: 'groq-a',
    provider: 'groq',
    email: 'a@example.test',
    apiKey: 'key-a',
    baseUrl: 'https://groq.example/v1',
  },
  {
    id: 'openrouter-a',
    provider: 'openrouter',
    email: 'b@example.test',
    apiKey: 'key-b',
    baseUrl: 'https://openrouter.example/v1',
  },
];

const env = {
  ACCESS_TOKEN: 'test-token',
  MAX_ATTEMPTS: '2',
  ACCOUNT_POOL_JSON: JSON.stringify(accounts),
};

describe('account pool routing', () => {
  it('fails over to the next account after a 429', async () => {
    const urls: string[] = [];
    let calls = 0;
    const router = new AccountPoolRouter(async (input) => {
      urls.push(String(input));
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429, headers: { 'retry-after': '3' } });
      return new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } });
    });

    const result = await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );

    expect(calls).toBe(2);
    expect(urls).toEqual(['https://groq.example/v1/chat/completions', 'https://openrouter.example/v1/chat/completions']);
    expect(result.accountId).toBe('openrouter-a');
    expect(result.attempts).toBe(2);
    expect(result.response.ok).toBe(true);
  });

  it('fails over to the next account after an upstream 5xx', async () => {
    let calls = 0;
    const router = new AccountPoolRouter(async () => {
      calls += 1;
      if (calls === 1) return new Response('upstream unavailable', { status: 503 });
      return new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } });
    });

    const result = await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );

    expect(calls).toBe(2);
    expect(result.accountId).toBe('openrouter-a');
    expect(result.response.ok).toBe(true);
  });

  it('moves to the next model in an alias chain after a model-level 5xx', async () => {
    const requests: string[] = [];
    let calls = 0;
    const router = new AccountPoolRouter(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      requests.push(body.model);
      calls += 1;
      if (calls === 1) return new Response('model overloaded', { status: 503 });
      return new Response(JSON.stringify(standardResponse));
    });
    const routedAccounts = [
      { ...accounts[0], id: 'gemini-a', provider: 'gemini-ai-studio', baseUrl: 'https://gemini.example/v1' },
      { ...accounts[0], id: 'groq-a', provider: 'groq' },
    ];

    const result = await router.complete(
      { model: 'opus', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      { ...env, MAX_ATTEMPTS: '2', ACCOUNT_POOL_JSON: JSON.stringify(routedAccounts) },
    );

    expect(result.accountId).toBe('groq-a');
    expect(requests).toEqual(['gemini-3.8-flash', 'openai/gpt-oss-120b']);
  });

  it('fails over on a slow first streaming fragment before returning the response', async () => {
    let calls = 0;
    const router = new AccountPoolRouter(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      return new Response(new TextEncoder().encode('data: {"id":"ok"}\n\n'), {
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const result = await router.complete(
      { model: 'haiku', stream: true, messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      { ...env, TTFT_TIMEOUT_MS: '5' },
    );
    expect(calls).toBe(2);
    expect(result.accountId).toBe('openrouter-a');
    expect((await result.response.text()).trim()).toBe('data: {"id":"ok"}');
  });

  it('retries a successful response with invalid tool JSON', async () => {
    let calls = 0;
    const router = new AccountPoolRouter(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({
          id: 'invalid-tool',
          choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { arguments: '{invalid' } }] } }],
        }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } });
    });

    const result = await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );
    expect(calls).toBe(2);
    expect(result.response.ok).toBe(true);
  });

  it('retries a truncated successful response', async () => {
    let calls = 0;
    const router = new AccountPoolRouter(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ id: 'truncated', choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } });
    });

    const result = await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );
    expect(calls).toBe(2);
    expect(result.response.ok).toBe(true);
  });

  it('rejects a second reservation when an RPM limit is reached', () => {
    const limited: ProviderAccount = { ...accounts[0], limits: { rpm: 1 } };
    const store = new InMemoryQuotaStore();
    expect(store.reserve([limited], 'sonnet', 5)).not.toBeNull();
    expect(store.reserve([limited], 'sonnet', 5)).toBeNull();
    expect(store.status([limited], 'sonnet')[0].rpmUsed).toBe(1);
  });

  it('enforces TPM using token counts inside the sliding minute', () => {
    const limited: ProviderAccount = { ...accounts[0], limits: { tpm: 10 } };
    const store = new InMemoryQuotaStore();
    expect(store.reserve([limited], 'sonnet', 8)).not.toBeNull();
    expect(store.reserve([limited], 'sonnet', 3)).toBeNull();
    expect(store.status([limited], 'sonnet')[0].tpmUsed).toBe(8);
  });

  it('enforces the global RPM cap across accounts and models', async () => {
    const router = new AccountPoolRouter(async () => new Response(JSON.stringify(standardResponse)));
    const cappedEnv = { ...env, GLOBAL_RPM_LIMIT: '1' };
    await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Premier appel' }], max_tokens: 10 },
      cappedEnv,
    );
    await expect(router.complete(
      { model: 'sonnet', messages: [{ role: 'user', content: 'Deuxième appel' }], max_tokens: 10 },
      cappedEnv,
    )).rejects.toBeInstanceOf(PoolExhaustedError);
  });

  it('reports pool exhaustion instead of selecting a disabled account', async () => {
    const router = new AccountPoolRouter(async () => new Response(JSON.stringify(standardResponse)));
    await expect(
      router.complete(
        { model: 'sonnet', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
        { ...env, ACCOUNT_POOL_JSON: JSON.stringify([{ ...accounts[0], status: 'disabled' }]) },
      ),
    ).rejects.toBeInstanceOf(PoolExhaustedError);
  });

  it('skips an account marked invalid', async () => {
    const router = new AccountPoolRouter(async () => new Response(JSON.stringify(standardResponse)));
    await expect(
      router.complete(
        { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
        { ...env, ACCOUNT_POOL_JSON: JSON.stringify([{ ...accounts[0], status: 'invalid' }]) },
      ),
    ).rejects.toBeInstanceOf(PoolExhaustedError);
  });

  it('falls back across providers in the alias chain', async () => {
    const calls: string[] = [];
    const multiProviderAccounts = [
      { ...accounts[0], id: 'groq-a', provider: 'groq' },
      { ...accounts[0], id: 'nvidia-a', provider: 'nvidia-nim', baseUrl: 'https://nvidia.example/v1' },
      { ...accounts[1], id: 'openrouter-a', provider: 'openrouter' },
    ];
    let count = 0;
    const router = new AccountPoolRouter(async (input, init) => {
      calls.push(`${String(input)}:${JSON.parse(String(init?.body)).model}`);
      count += 1;
      if (count === 1) return new Response('temporary failure', { status: 503 });
      return new Response(JSON.stringify(standardResponse));
    });

    const result = await router.complete(
      { model: 'haiku', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      { ...env, ACCOUNT_POOL_JSON: JSON.stringify(multiProviderAccounts) },
    );

    expect(result.accountId).toBe('nvidia-a');
    expect(calls).toEqual([
      'https://groq.example/v1/chat/completions:openai/gpt-oss-20b',
      'https://nvidia.example/v1/chat/completions:nvidia/nemotron-3.5-lightning-30b-a3b',
    ]);
  });

  it('routes explicit provider/model requests only to the selected provider', async () => {
    const urls: string[] = [];
    const router = new AccountPoolRouter(async (input, init) => {
      urls.push(`${String(input)}:${JSON.parse(String(init?.body)).model}`);
      return new Response(JSON.stringify(standardResponse));
    });

    const result = await router.complete(
      { model: 'openrouter/prime-intellect/intellect-4:free', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );

    expect(result.accountId).toBe('openrouter-a');
    expect(urls).toEqual(['https://openrouter.example/v1/chat/completions:prime-intellect/intellect-4:free']);
  });

  it('does not reserve the same account twice under concurrent load', async () => {
    const concurrentAccounts = accounts.map((account) => ({ ...account, limits: { rpm: 1 } }));
    let calls = 0;
    const router = new AccountPoolRouter(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } });
    });
    const request = { model: 'haiku', messages: [{ role: 'user' as const, content: 'Bonjour' }], max_tokens: 10 };
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => router.complete(request, { ...env, ACCOUNT_POOL_JSON: JSON.stringify(concurrentAccounts) })),
    );

    expect(calls).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')?.reason).toBeInstanceOf(PoolExhaustedError);
  });

  it('recalibrates a quota account from provider rate-limit headers', () => {
    const hints = quotaHints(new Response(null, {
      headers: {
        'x-ratelimit-remaining-requests': '0',
        'x-ratelimit-reset-requests': '2m59.5s',
        'x-ratelimit-remaining-tokens': '12',
      },
    }));
    expect(hints.remainingRequests).toBe(0);
    expect(hints.remainingTokens).toBe(12);
    expect(hints.resetRequestsSeconds).toBeCloseTo(179.5);
  });
});
