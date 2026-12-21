type Row = Record<string, any>;

export class FakeD1 {
  readonly accounts = new Map<string, Row>();
  token: Row | null = null;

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
          database.token = { token_hash: values[0], created_at: values[1], previous_token_hash: values[2], grace_until: values[3] };
        }
        return {};
      },
      async first<T>() {
        if (query.includes('FROM accounts WHERE id = ?')) return (database.accounts.get(String(values[0])) ?? null) as T | null;
        if (query.includes('FROM access_token')) {
          if (!database.token) return null;
          return (query.includes('SELECT token_hash FROM') ? { token_hash: database.token.token_hash } : database.token) as T;
        }
        return null;
      },
      async all<T>() {
        return { results: [...database.accounts.values()] as T[] };
      },
    };
  }
}
