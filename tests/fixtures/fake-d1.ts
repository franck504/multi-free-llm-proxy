type Row = Record<string, any>;

export class FakeD1 {
  readonly accounts = new Map<string, Row>();
  readonly settings = new Map<string, Row>();
  readonly events: Row[] = [];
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
        } else if (query.startsWith('INSERT INTO settings')) {
          database.settings.set(String(values[0]), { key: values[0], value_json: values[1], updated_at: values[2] });
        } else if (query.startsWith('INSERT INTO events')) {
          database.events.push({ id: database.events.length + 1, occurred_at: values[0], account_id: values[1], type: values[2], detail_json: values[3] });
        } else if (query.startsWith('DELETE FROM events')) {
          // No-op for the route tests; retention is covered by the SQL contract.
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
        if (query.includes('FROM settings')) return { results: [...database.settings.values()] as T[] };
        if (query.includes('FROM events')) return { results: [...database.events].reverse().slice(0, Number(values[0] ?? 100)) as T[] };
        return { results: [...database.accounts.values()] as T[] };
      },
    };
  }
}
