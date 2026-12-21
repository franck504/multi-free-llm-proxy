import { describe, expect, it } from 'vitest';
import { AccountPoolRouter, PoolExhaustedError } from '../src/routing/account-pool';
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
      { model: 'sonnet', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      env,
    );

    expect(calls).toBe(2);
    expect(urls).toEqual(['https://groq.example/v1/chat/completions', 'https://openrouter.example/v1/chat/completions']);
    expect(result.accountId).toBe('openrouter-a');
    expect(result.attempts).toBe(2);
    expect(result.response.ok).toBe(true);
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
      { model: 'sonnet', stream: true, messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
      { ...env, TTFT_TIMEOUT_MS: '5' },
    );
    expect(calls).toBe(2);
    expect(result.accountId).toBe('openrouter-a');
    expect((await result.response.text()).trim()).toBe('data: {"id":"ok"}');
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

  it('reports pool exhaustion instead of selecting a disabled account', async () => {
    const router = new AccountPoolRouter(async () => new Response(JSON.stringify(standardResponse)));
    await expect(
      router.complete(
        { model: 'sonnet', messages: [{ role: 'user', content: 'Bonjour' }], max_tokens: 10 },
        { ...env, ACCOUNT_POOL_JSON: JSON.stringify([{ ...accounts[0], status: 'disabled' }]) },
      ),
    ).rejects.toBeInstanceOf(PoolExhaustedError);
  });
});
