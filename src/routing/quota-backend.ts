import { InMemoryQuotaStore } from './in-memory-quota';
import type { GlobalQuotaLimits, QuotaAccount, QuotaHints, QuotaReservation, QuotaStatus } from './types';
import type { UsageRecord } from './usage';

export type QuotaBackend = {
  reserve(
    accounts: QuotaAccount[],
    model: string,
    estimatedTokens: number,
    excluded?: Set<string>,
    globalLimits?: GlobalQuotaLimits,
  ): Promise<{ accountId: string; reservation: QuotaReservation } | null>;
  markSuccess(reservation: QuotaReservation): Promise<void>;
  markRateLimited(reservation: QuotaReservation, cooldownMs: number): Promise<void>;
  markFailure(reservation: QuotaReservation): Promise<void>;
  markInvalid(reservation: QuotaReservation): Promise<void>;
  recalibrate(reservation: QuotaReservation, hints: QuotaHints): Promise<void>;
  status(accounts: QuotaAccount[], model: string): Promise<QuotaStatus[]>;
  recordUsage(record: UsageRecord): Promise<void>;
};

export class InMemoryQuotaBackend implements QuotaBackend {
  constructor(private readonly store = new InMemoryQuotaStore()) {}

  async reserve(accounts: QuotaAccount[], model: string, estimatedTokens: number, excluded = new Set<string>(), globalLimits?: GlobalQuotaLimits) {
    const selected = this.store.reserve(accounts, model, estimatedTokens, excluded, globalLimits);
    if (!selected) return null;
    return { accountId: selected.account.id, reservation: selected.reservation };
  }

  async markSuccess(reservation: QuotaReservation) {
    this.store.markSuccess(reservation);
  }

  async markRateLimited(reservation: QuotaReservation, cooldownMs: number) {
    this.store.markRateLimited(reservation, cooldownMs);
  }

  async markFailure(reservation: QuotaReservation) {
    this.store.markFailure(reservation);
  }

  async markInvalid(reservation: QuotaReservation) {
    this.store.markInvalid(reservation);
  }

  async recalibrate(reservation: QuotaReservation, hints: QuotaHints) {
    this.store.recalibrate(reservation, hints);
  }

  async status(accounts: QuotaAccount[], model: string) {
    return this.store.status(accounts, model);
  }

  async recordUsage(_record: UsageRecord) {
    // Local development has no durable flush target; production uses the DO below.
  }
}

type DurableOperation =
  | { op: 'reserve'; accounts: QuotaAccount[]; model: string; estimatedTokens: number; excluded: string[]; globalLimits?: GlobalQuotaLimits }
  | { op: 'mark_success'; reservation: QuotaReservation }
  | { op: 'mark_rate_limited'; reservation: QuotaReservation; cooldownMs: number }
  | { op: 'mark_failure'; reservation: QuotaReservation }
  | { op: 'mark_invalid'; reservation: QuotaReservation }
  | { op: 'recalibrate'; reservation: QuotaReservation; hints: QuotaHints }
  | { op: 'status'; accounts: QuotaAccount[]; model: string }
  | { op: 'record_usage'; record: UsageRecord };

export class DurableObjectQuotaBackend implements QuotaBackend {
  private readonly stub: DurableObjectStub;

  constructor(namespace: DurableObjectNamespace) {
    this.stub = namespace.get(namespace.idFromName('global-quota'));
  }

  private async call<T>(operation: DurableOperation): Promise<T> {
    const response = await this.stub.fetch('https://quota.internal/operation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation),
    });
    if (!response.ok) throw new Error(`Quota Durable Object returned HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  reserve(accounts: QuotaAccount[], model: string, estimatedTokens: number, excluded = new Set<string>(), globalLimits?: GlobalQuotaLimits) {
    return this.call<{ accountId: string; reservation: QuotaReservation } | null>({
      op: 'reserve',
      accounts,
      model,
      estimatedTokens,
      excluded: [...excluded],
      globalLimits,
    });
  }

  async markSuccess(reservation: QuotaReservation) {
    await this.call<null>({ op: 'mark_success', reservation });
  }

  async markRateLimited(reservation: QuotaReservation, cooldownMs: number) {
    await this.call<null>({ op: 'mark_rate_limited', reservation, cooldownMs });
  }

  async markFailure(reservation: QuotaReservation) {
    await this.call<null>({ op: 'mark_failure', reservation });
  }

  async markInvalid(reservation: QuotaReservation) {
    await this.call<null>({ op: 'mark_invalid', reservation });
  }

  async recalibrate(reservation: QuotaReservation, hints: QuotaHints) {
    await this.call<null>({ op: 'recalibrate', reservation, hints });
  }

  status(accounts: QuotaAccount[], model: string) {
    return this.call<QuotaStatus[]>({ op: 'status', accounts, model });
  }

  async recordUsage(record: UsageRecord) {
    await this.call<null>({ op: 'record_usage', record });
  }
}
