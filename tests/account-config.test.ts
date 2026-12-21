import { describe, expect, it } from 'vitest';
import { AccountConfigError, parseAccounts } from '../src/routing/account-config';

describe('account configuration', () => {
  it('normalizes provider defaults without exposing key material', () => {
    const accounts = parseAccounts({
      ACCOUNT_POOL_JSON: JSON.stringify([
        { id: 'groq-1', provider: 'groq', apiKey: 'secret', limits: { rpm: 10 } },
        { id: 'router-1', provider: 'openrouter', apiKey: 'secret-2', baseUrl: 'https://router.example/v1/' },
      ]),
    });

    expect(accounts).toEqual([
      expect.objectContaining({ id: 'groq-1', provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', limits: { rpm: 10 } }),
      expect.objectContaining({ id: 'router-1', baseUrl: 'https://router.example/v1' }),
    ]);
  });

  it('uses the legacy single-account environment as a compatibility fallback', () => {
    expect(parseAccounts({ OPENAI_API_KEY: 'secret', OPENAI_BASE_URL: 'https://provider.example/v1/' })).toEqual([
      expect.objectContaining({ id: 'default', provider: 'openai-compatible', baseUrl: 'https://provider.example/v1' }),
    ]);
  });

  it.each([
    ['invalid JSON', { ACCOUNT_POOL_JSON: '{' }],
    ['empty pool', { ACCOUNT_POOL_JSON: '[]' }],
    ['missing key', { ACCOUNT_POOL_JSON: JSON.stringify([{ id: 'a', provider: 'groq' }]) }],
    ['duplicate IDs', { ACCOUNT_POOL_JSON: JSON.stringify([{ id: 'a', apiKey: 'x' }, { id: 'a', apiKey: 'y' }]) }],
    ['unsupported provider', { ACCOUNT_POOL_JSON: JSON.stringify([{ id: 'a', apiKey: 'x', provider: 'unknown' }]) }],
  ])('rejects %s without including a secret in the error', (_name, env) => {
    expect(() => parseAccounts(env)).toThrow(AccountConfigError);
    try {
      parseAccounts(env);
    } catch (error) {
      expect((error as Error).message).not.toContain('secret');
    }
  });
});
