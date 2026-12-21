import { describe, expect, it } from 'vitest';
import { D1AccountStore } from '../src/security/account-store';
import { D1AccessTokenStore } from '../src/security/access-token';

const masterKey = btoa('01234567890123456789012345678901');

type AccountRow = Record<string, any>;

class FakeD1 {
  readonly accounts = new Map<string, AccountRow>();
  token: AccountRow | null = null;

  prepare(query: string) {
    const database = this;
    let values: unknown[] = [];
    return {
      bind(...bound: unknown[]) {
        values = bound;
        return this;
      },
      async run() {
        if (query.startsWith('INSERT INTO accounts')) {
          const [id, provider, email, baseUrl, ciphertext, nonce, keyUpdatedAt, rpm, rpd, tpm, createdAt] = values;
          database.accounts.set(String(id), {
            id, provider, email, base_url: baseUrl, key_ciphertext: ciphertext, key_nonce: nonce,
            key_updated_at: keyUpdatedAt, status: 'active', rpm_limit: rpm, rpd_limit: rpd, tpm_limit: tpm, created_at: createdAt,
          });
        } else if (query.startsWith('UPDATE accounts SET key_ciphertext')) {
          const [ciphertext, nonce, updatedAt, id] = values;
          const row = database.accounts.get(String(id));
          if (row) Object.assign(row, { key_ciphertext: ciphertext, key_nonce: nonce, key_updated_at: updatedAt });
        } else if (query.startsWith('UPDATE accounts SET status')) {
          const [status, id] = values;
          const row = database.accounts.get(String(id));
          if (row) row.status = status;
        } else if (query.startsWith('DELETE FROM accounts')) {
          database.accounts.delete(String(values[0]));
        } else if (query.startsWith('INSERT INTO access_token')) {
          database.token = { token_hash: values[0], created_at: values[1], previous_token_hash: null, grace_until: null };
        } else if (query.startsWith('UPDATE access_token')) {
          database.token = {
            token_hash: values[0], created_at: values[1], previous_token_hash: values[2], grace_until: values[3],
          };
        }
        return {};
      },
      async first<T>() {
        if (query.includes('FROM accounts WHERE id = ?')) return (database.accounts.get(String(values[0])) ?? null) as T | null;
        if (query.includes('FROM access_token')) {
          if (query.includes('SELECT token_hash FROM')) return database.token ? ({ token_hash: database.token.token_hash } as T) : null;
          return database.token as T | null;
        }
        return null;
      },
      async all<T>() {
        return { results: [...database.accounts.values()] as T[] };
      },
    };
  }
}

describe('D1 account and access-token services', () => {
  it('stores encrypted account keys and exposes only account metadata', async () => {
    const db = new FakeD1();
    const store = new D1AccountStore(db, masterKey);
    const created = await store.create({
      id: 'groq-1', provider: 'groq', email: 'owner@example.test', baseUrl: 'https://api.example/v1', apiKey: 'provider-secret', limits: { rpm: 10 },
    });

    expect(created).not.toHaveProperty('apiKey');
    expect(created).toMatchObject({ id: 'groq-1', provider: 'groq', email: 'owner@example.test', limits: { rpm: 10 } });
    expect(JSON.stringify(db.accounts.get('groq-1'))).not.toContain('provider-secret');
    expect((await store.list()).map((account) => account.id)).toEqual(['groq-1']);
    expect((await store.getProviderAccount('groq-1'))?.apiKey).toBe('provider-secret');
  });

  it('replaces a key while preserving account identity and limits', async () => {
    const db = new FakeD1();
    const store = new D1AccountStore(db, masterKey);
    await store.create({ id: 'account-1', provider: 'groq', baseUrl: 'https://api.example/v1', apiKey: 'old-key', limits: { rpm: 10 } });
    const updated = await store.replaceKey('account-1', 'new-key');

    expect(updated).toMatchObject({ id: 'account-1', limits: { rpm: 10 } });
    expect((await store.getProviderAccount('account-1'))?.apiKey).toBe('new-key');
    expect((await store.getProviderAccount('account-1'))?.limits).toEqual({ rpm: 10 });
  });

  it('rotates the access token and honors only the configured grace period', async () => {
    const db = new FakeD1();
    const store = new D1AccessTokenStore(db);
    await store.rotate('token-one');
    expect(await store.verify('token-one')).toBe(true);
    expect(await store.verify('wrong-token')).toBe(false);

    const rotation = await store.rotate('token-two', 60);
    expect(await store.verify('token-two')).toBe(true);
    expect(await store.verify('token-one')).toBe(true);
    expect(await store.verify('token-one', rotation.graceUntil! + 1)).toBe(false);
    expect(JSON.stringify(db.token)).not.toContain('token-one');
    expect(JSON.stringify(db.token)).not.toContain('token-two');
  });
});
