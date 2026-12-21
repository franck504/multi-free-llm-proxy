import { InMemoryQuotaStore, type QuotaSnapshot } from './in-memory-quota';
import type { ProviderAccount } from './types';

type QuotaOperation =
  | { op: 'reserve'; accounts: ProviderAccount[]; model: string; estimatedTokens: number; excluded?: string[] }
  | { op: 'status'; accounts: ProviderAccount[]; model: string };

export class QuotaDurableObject implements DurableObject {
  constructor(private readonly state: DurableObjectState) {
    this.state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS quota_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL)',
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
    const operation = (await request.json()) as QuotaOperation;
    const result = this.state.storage.transactionSync(() => {
      const row = this.state.storage.sql.exec<{ payload: string }>('SELECT payload FROM quota_snapshot WHERE id = 1').next();
      const snapshot = row.done ? {} : (JSON.parse(row.value.payload) as QuotaSnapshot);
      const store = new InMemoryQuotaStore(snapshot);
      let body: unknown;
      if (operation.op === 'reserve') {
        body = store.reserve(operation.accounts, operation.model, operation.estimatedTokens, new Set(operation.excluded ?? []));
      } else {
        body = store.status(operation.accounts, operation.model);
      }
      this.state.storage.sql.exec(
        'INSERT INTO quota_snapshot (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
        JSON.stringify(store.toJSON()),
      );
      return body;
    });
    return Response.json(result);
  }
}
