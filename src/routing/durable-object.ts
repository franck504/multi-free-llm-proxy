import { InMemoryQuotaStore, type QuotaSnapshot } from './in-memory-quota';
import type { GlobalQuotaLimits, QuotaAccount, QuotaHints, QuotaReservation } from './types';

type QuotaOperation =
  | { op: 'reserve'; accounts: QuotaAccount[]; model: string; estimatedTokens: number; excluded?: string[]; globalLimits?: GlobalQuotaLimits }
  | { op: 'mark_success'; reservation: QuotaReservation }
  | { op: 'mark_rate_limited'; reservation: QuotaReservation; cooldownMs: number }
  | { op: 'mark_failure'; reservation: QuotaReservation }
  | { op: 'mark_invalid'; reservation: QuotaReservation }
  | { op: 'recalibrate'; reservation: QuotaReservation; hints: QuotaHints }
  | { op: 'status'; accounts: QuotaAccount[]; model: string };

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
        const selected = store.reserve(operation.accounts, operation.model, operation.estimatedTokens, new Set(operation.excluded ?? []), operation.globalLimits);
        body = selected ? { accountId: selected.account.id, reservation: selected.reservation } : null;
      } else if (operation.op === 'mark_success') {
        store.markSuccess(operation.reservation);
        body = null;
      } else if (operation.op === 'mark_rate_limited') {
        store.markRateLimited(operation.reservation, operation.cooldownMs);
        body = null;
      } else if (operation.op === 'mark_failure') {
        store.markFailure(operation.reservation);
        body = null;
      } else if (operation.op === 'mark_invalid') {
        store.markInvalid(operation.reservation);
        body = null;
      } else if (operation.op === 'recalibrate') {
        store.recalibrate(operation.reservation, operation.hints);
        body = null;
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
