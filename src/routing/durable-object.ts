import { InMemoryQuotaStore, type QuotaSnapshot } from './in-memory-quota';
import type { GlobalQuotaLimits, QuotaAccount, QuotaHints, QuotaReservation } from './types';
import type { UsageRecord } from './usage';

type QuotaOperation =
  | { op: 'reserve'; accounts: QuotaAccount[]; model: string; estimatedTokens: number; excluded?: string[]; globalLimits?: GlobalQuotaLimits }
  | { op: 'mark_success'; reservation: QuotaReservation }
  | { op: 'mark_rate_limited'; reservation: QuotaReservation; cooldownMs: number }
  | { op: 'mark_failure'; reservation: QuotaReservation }
  | { op: 'mark_invalid'; reservation: QuotaReservation }
  | { op: 'recalibrate'; reservation: QuotaReservation; hints: QuotaHints }
  | { op: 'status'; accounts: QuotaAccount[]; model: string }
  | { op: 'record_usage'; record: UsageRecord };

type UsageEnvironment = { DB?: D1Database };
type UsageBufferRow = UsageRecord;

export class QuotaDurableObject implements DurableObject {
  constructor(private readonly state: DurableObjectState, private readonly env: UsageEnvironment) {
    this.state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS quota_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL)',
    );
    this.state.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS usage_buffer (
        hour_start INTEGER NOT NULL,
        account_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (hour_start, account_id, model_id)
      )`,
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
      } else if (operation.op === 'record_usage') {
        const record = operation.record;
        this.state.storage.sql.exec(
          `INSERT INTO usage_buffer (hour_start, account_id, model_id, requests, input_tokens, output_tokens, errors, failovers)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(hour_start, account_id, model_id) DO UPDATE SET
             requests = requests + excluded.requests,
             input_tokens = input_tokens + excluded.input_tokens,
             output_tokens = output_tokens + excluded.output_tokens,
             errors = errors + excluded.errors,
             failovers = failovers + excluded.failovers`,
          record.hourStart,
          record.accountId,
          record.modelId,
          record.requests,
          record.inputTokens,
          record.outputTokens,
          record.errors,
          record.failovers,
        );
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
    if (operation.op === 'record_usage') {
      const currentAlarm = await this.state.storage.getAlarm();
      const nextAlarm = Date.now() + 60_000;
      if (currentAlarm === null || currentAlarm > nextAlarm) await this.state.storage.setAlarm(nextAlarm);
    }
    return Response.json(result);
  }

  async alarm() {
    if (!this.env.DB) return;
    const rows: UsageBufferRow[] = [];
    const iterator = this.state.storage.sql.exec<UsageBufferRow>(
      'SELECT hour_start AS hourStart, account_id AS accountId, model_id AS modelId, requests, input_tokens AS inputTokens, output_tokens AS outputTokens, errors, failovers FROM usage_buffer',
    );
    for (const row of iterator) rows.push(row);
    if (!rows.length) return;

    await this.env.DB.batch(rows.map((row) => this.env.DB!.prepare(
      `INSERT INTO usage_hourly (hour_start, account_id, model_id, requests, input_tokens, output_tokens, errors, failovers)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(hour_start, account_id, model_id) DO UPDATE SET
         requests = requests + excluded.requests,
         input_tokens = input_tokens + excluded.input_tokens,
         output_tokens = output_tokens + excluded.output_tokens,
         errors = errors + excluded.errors,
         failovers = failovers + excluded.failovers`,
    ).bind(row.hourStart, row.accountId, row.modelId, row.requests, row.inputTokens, row.outputTokens, row.errors, row.failovers)));

    this.state.storage.transactionSync(() => {
      for (const row of rows) this.state.storage.sql.exec(
        'DELETE FROM usage_buffer WHERE hour_start = ? AND account_id = ? AND model_id = ?',
        row.hourStart,
        row.accountId,
        row.modelId,
      );
    });
  }
}
