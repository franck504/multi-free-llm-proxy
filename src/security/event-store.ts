import type { D1DatabaseLike } from './d1';

export type EventType = 'cooldown' | 'key_invalid' | 'circuit_open' | 'account_created' | 'key_replaced' | 'account_status_changed' | 'account_deleted' | 'token_rotated';

export type SecurityEvent = {
  id: number;
  occurredAt: number;
  accountId: string | null;
  type: EventType;
  detail: Record<string, unknown> | null;
};

type EventRow = {
  id: number;
  occurred_at: number;
  account_id: string | null;
  type: EventType;
  detail_json: string | null;
};

function publicEvent(row: EventRow): SecurityEvent {
  let detail: Record<string, unknown> | null = null;
  if (row.detail_json) {
    try {
      const parsed = JSON.parse(row.detail_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) detail = parsed as Record<string, unknown>;
    } catch {
      detail = null;
    }
  }
  return { id: row.id, occurredAt: row.occurred_at, accountId: row.account_id, type: row.type, detail };
}

export class D1EventStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async record(accountId: string | null, type: EventType, detail: Record<string, unknown> = {}) {
    await this.db.prepare(
      'INSERT INTO events (occurred_at, account_id, type, detail_json) VALUES (?, ?, ?, ?)',
    ).bind(Date.now(), accountId, type, JSON.stringify(detail)).run();
  }

  async recent(limit = 100): Promise<SecurityEvent[]> {
    const safeLimit = Math.min(500, Math.max(1, Math.floor(limit)));
    const result = await this.db.prepare(
      'SELECT id, occurred_at, account_id, type, detail_json FROM events ORDER BY occurred_at DESC LIMIT ?',
    ).bind(safeLimit).all<EventRow>();
    return result.results.map(publicEvent);
  }

  async prune(retentionDays = 30) {
    const cutoff = Date.now() - Math.max(1, retentionDays) * 86_400_000;
    await this.db.prepare('DELETE FROM events WHERE occurred_at < ?').bind(cutoff).run();
  }
}
